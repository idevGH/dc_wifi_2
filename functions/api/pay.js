import { MongoClient } from "mongodb";

function randomHex(byteLength = 3) {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  return [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

export async function onRequestPost({ request, env }) {
  let client;
  try {
    const { name, phone, amount, planHours, planId } = await request.json();
    if (!name || !phone || !amount || !planHours) {
      return jsonResponse({ error: "Missing required fields" }, 400);
    }

    const reference = `DCWIFI_${Date.now()}_${randomHex(3)}`;

    client = new MongoClient(env.MONGODB_URI);
    await client.connect();
    const db = client.db(env.MONGODB_DB || "dcwifi");

    // 1. Check if an unused voucher exists for this plan before charging
    const available = await db.collection("vouchers").findOne({
      planId: Number(planHours),
      sold: false,
    });
    if (!available) {
      return jsonResponse(
        { error: "Out of vouchers for this plan. Please try another plan." },
        400,
      );
    }

    const email = `${phone.replace(/\D/g, "")}@dcwifi.com`;

    // 2. Save pending transaction
    await db.collection("transactions").insertOne({
      reference,
      name: name.trim(),
      phone: phone.trim(),
      provider: "paystack_ui",
      amount: Number(amount),
      currency: "GHS",
      planHours: Number(planHours),
      status: "pending",
      voucherCode: null,
      gateway: "paystack",
      createdAt: new Date(),
    });

    // 3. Initialize Paystack transaction
    const paystackRes = await fetch(
      "https://api.paystack.co/transaction/initialize",
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${env.PAYSTACK_SECRET_KEY}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          email,
          amount: Number(amount), // in pesewas (e.g. 200 = GHS 2.00)
          currency: "GHS",
          reference,
          channels: ["mobile_money"],
          metadata: {
            customer_name: name.trim(),
            customer_phone: phone.trim(),
            plan_hours: Number(planHours),
          },
        }),
      },
    );

    const data = await paystackRes.json();
    if (!data.status) {
      return jsonResponse(
        { error: data.message || "Could not initialize payment" },
        400,
      );
    }

    return jsonResponse({
      reference,
      email,
      amount: Number(amount),
      accessCode: data.data.access_code,
      authorizationUrl: data.data.authorization_url,
    });
  } catch (err) {
    return jsonResponse({ error: err.message }, 500);
  } finally {
    if (client) await client.close();
  }
}
