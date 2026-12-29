import { MongoClient } from "mongodb";
import { sendVoucherSms } from "../_lib/sms.js";

// Web Crypto API helper for HMAC-SHA512 (replaces Node crypto.createHmac)
async function verifyPaystackSignature(rawBody, signature, secretKey) {
  if (!signature || !secretKey) return false;

  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secretKey),
    { name: "HMAC", hash: "SHA-512" },
    false,
    ["sign"],
  );

  const signed = await crypto.subtle.sign("HMAC", key, encoder.encode(rawBody));
  const computedHex = [...new Uint8Array(signed)]
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");

  const sig = String(signature).trim().toLowerCase();
  if (computedHex.length !== sig.length) return false;

  let diff = 0;
  for (let i = 0; i < computedHex.length; i++) {
    diff |= computedHex.charCodeAt(i) ^ sig.charCodeAt(i);
  }
  return diff === 0;
}

export async function onRequestPost({ request, env }) {
  const secretKey = env.PAYSTACK_SECRET_KEY;
  if (!secretKey) {
    console.error("Missing PAYSTACK_SECRET_KEY");
    return new Response("Server configuration error", { status: 500 });
  }

  const rawBody = await request.text();
  const signature = request.headers.get("x-paystack-signature");

  const isValid = await verifyPaystackSignature(rawBody, signature, secretKey);
  if (!isValid) {
    console.warn("Invalid Paystack webhook signature");
    return new Response("Invalid signature", { status: 401 });
  }

  let payload;
  try {
    payload = JSON.parse(rawBody);
  } catch {
    return new Response("Invalid JSON", { status: 400 });
  }

  if (payload.event !== "charge.success") {
    return new Response("Ignored", { status: 200 });
  }

  const data = payload.data || {};
  const reference = data.reference;
  if (!reference) {
    return new Response("No reference", { status: 200 });
  }

  const dbName = env.MONGODB_DB || "dcwifi";
  const voucherCollection = env.MONGODB_COLLECTION || "vouchers";
  const txCollection = "transactions";

  const client = new MongoClient(env.MONGODB_URI);
  try {
    await client.connect();
    const db = client.db(dbName);

    const tx = await db.collection(txCollection).findOne({ reference });
    if (!tx) {
      console.warn("Transaction not found:", reference);
      // Record orphan webhook event so you can inspect it in MongoDB
      await db.collection("webhook_events").updateOne(
        { reference },
        {
          $setOnInsert: {
            reference,
            event: payload.event,
            amountPesewas: Number(data.amount || 0),
            currency: data.currency || "GHS",
            metadata: data.metadata || null,
            receivedAt: new Date(),
          },
        },
        { upsert: true },
      );
      return new Response("Transaction not found", { status: 200 });
    }

    if (tx.status === "success" && tx.voucherCode) {
      return new Response("Already processed", { status: 200 });
    }

    const planID = String(
      tx.planID ||
        tx.planId ||
        data.metadata?.planID ||
        data.metadata?.plan_id ||
        "",
    ).trim();
    const planHours = Number(tx.planHours ?? data.metadata?.plan_hours ?? 0);

    const voucherFilter = {
      sold: false,
      $and: [
        { $or: [{ status: "available" }, { status: { $exists: false } }] },
        planID ? { $or: [{ planID }, { planId: planID }] } : { planHours },
      ],
    };

    const now = new Date();
    const voucherResult = await db
      .collection(voucherCollection)
      .findOneAndUpdate(
        voucherFilter,
        {
          $set: {
            sold: true,
            status: "sold",
            paymentStatus: "paid",
            soldTo: tx.name,
            customerPhone: tx.phone,
            reference,
            soldAt: now,
          },
        },
        { returnDocument: "after" },
      );

    const voucherDoc = voucherResult?.value || voucherResult;
    const voucherCode = voucherDoc?.code || voucherDoc?.voucherCode || null;

    const amountPesewas = Number(data.amount ?? tx.amountPesewas ?? 0);
    const amountGhs =
      tx.amountGhs ?? (amountPesewas ? amountPesewas / 100 : null);

    await db.collection(txCollection).updateOne(
      { reference },
      {
        $set: {
          status: voucherCode ? "success" : "no_voucher",
          voucherCode,
          planID: planID || voucherDoc?.planID || null,
          planId: planID || voucherDoc?.planId || null,
          amountPesewas,
          amountGhs,
          paidAt: now,
          paystackPaidAt: data.paid_at || null,
        },
      },
    );

    if (voucherCode) {
      try {
        const smsResult = await sendVoucherSms({
          env,
          phone: tx.phone,
          name: tx.name,
          voucherCode,
          planHours: planHours || voucherDoc?.planHours,
        });

        await db.collection(txCollection).updateOne(
          { reference },
          {
            $set: {
              smsSent: Boolean(smsResult?.sent),
              smsSentAt: smsResult?.sent ? new Date() : null,
            },
          },
        );
      } catch (smsErr) {
        console.error("SMS send failed:", smsErr.message);
      }
    }

    return new Response("OK", { status: 200 });
  } finally {
    await client.close();
  }
}
