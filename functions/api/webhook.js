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

  return computedHex === signature;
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

  const payload = JSON.parse(rawBody);
  if (payload.event !== "charge.success") {
    return new Response("Ignored", { status: 200 });
  }

  const reference = payload.data?.reference;
  if (!reference) {
    return new Response("No reference", { status: 200 });
  }

  const client = new MongoClient(env.MONGODB_URI);
  try {
    await client.connect();
    const db = client.db("dcwifi");

    const tx = await db.collection("transactions").findOne({ reference });
    if (!tx) {
      console.warn("Transaction not found:", reference);
      return new Response("Transaction not found", { status: 200 });
    }

    if (tx.status === "success" && tx.voucherCode) {
      return new Response("Already processed", { status: 200 });
    }

    const voucher = await db
      .collection("vouchers")
      .findOneAndUpdate(
        { planHours: Number(tx.planHours), sold: false },
        {
          $set: { sold: true, reference, soldTo: tx.name, soldAt: new Date() },
        },
        { returnDocument: "after" },
      );

    const voucherCode = voucher?.value?.code || voucher?.code || null;

    await db.collection("transactions").updateOne(
      { reference },
      {
        $set: {
          status: voucherCode ? "success" : "no_voucher",
          voucherCode,
          paidAt: new Date(),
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
          planHours: tx.planHours,
        });

        await db.collection("transactions").updateOne(
          { reference },
          {
            $set: {
              smsSent: smsResult.sent,
              smsSentAt: smsResult.sent ? new Date() : null,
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
