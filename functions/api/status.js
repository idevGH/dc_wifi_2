import { MongoClient } from "mongodb";
import { sendVoucherSms } from "../_lib/sms.js";

function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

export async function onRequestGet({ request, env }) {
  const url = new URL(request.url);
  const reference = url.searchParams.get("reference");

  if (!reference) {
    return jsonResponse({ error: "Missing reference" }, 400);
  }

  let client;
  try {
    client = new MongoClient(env.MONGODB_URI);
    await client.connect();
    const db = client.db(env.MONGODB_DB || "dcwifi");

    const tx = await db.collection("transactions").findOne({ reference });
    if (!tx) {
      return jsonResponse({ error: "Transaction not found" }, 404);
    }

    // Fallback: if still pending, verify directly with Paystack
    if (tx.status === "pending" && env.PAYSTACK_SECRET_KEY) {
      const verifyRes = await fetch(
        `https://api.paystack.co/transaction/verify/${encodeURIComponent(reference)}`,
        {
          headers: {
            Authorization: `Bearer ${env.PAYSTACK_SECRET_KEY}`,
          },
        },
      );
      const verifyData = await verifyRes.json();

      if (verifyData.status && verifyData.data?.status === "success") {
        const voucher = await db.collection("vouchers").findOneAndUpdate(
          { planHours: Number(tx.planHours), sold: false },
          {
            $set: {
              sold: true,
              reference,
              soldTo: tx.name,
              soldAt: new Date(),
            },
          },
          { returnDocument: "after" },
        );

        const voucherCode = voucher?.value?.code || voucher?.code || null;
        const newStatus = voucherCode ? "success" : "no_voucher";

        await db.collection("transactions").updateOne(
          { reference, status: "pending" },
          {
            $set: {
              status: newStatus,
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

        return jsonResponse({
          status: newStatus,
          voucherCode,
          name: tx.name,
        });
      }
    }

    return jsonResponse({
      status: tx.status,
      voucherCode: tx.voucherCode,
      name: tx.name,
    });
  } catch (err) {
    return jsonResponse({ error: err.message }, 500);
  } finally {
    if (client) await client.close();
  }
}
