import { MongoClient } from "mongodb";

const PLAN_CATALOG = {
  "1h-1d": { planHours: 1, devices: 1, amountGhs: 2 },
  "1h-2d": { planHours: 1, devices: 2, amountGhs: 3 },
  "24h-1d": { planHours: 24, devices: 1, amountGhs: 8 },
  "24h-2d": { planHours: 24, devices: 2, amountGhs: 15 },
  "720h-1d": { planHours: 720, devices: 1, amountGhs: 120 },
  "720h-2d": { planHours: 720, devices: 2, amountGhs: 200 },
};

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
    const {
      name,
      phone,
      amount,
      amountGhs,
      planHours,
      planId,
      planID,
      planName,
      devices,
      routerProfile,
    } = await request.json();

    console.log(planID, planId);

    const resolvedPlanId = String(planID || planId || "").trim();
    const catalogPlan = resolvedPlanId ? PLAN_CATALOG[resolvedPlanId] : null;
    const resolvedHours = Number(planHours ?? catalogPlan?.planHours);
    const resolvedDevices = Number(devices ?? catalogPlan?.devices ?? 1);
    const resolvedAmountGhs = Number(
      catalogPlan?.amountGhs ?? amountGhs ?? amount,
    );

    if (!name || !phone || !resolvedAmountGhs || !resolvedHours) {
      return jsonResponse({ error: "Missing required fields" }, 400);
    }

    const amountPesewas = Math.round(resolvedAmountGhs * 100);
    const reference = `DCWIFI_${Date.now()}_${randomHex(3)}`;
    const collectionName = env.MONGODB_COLLECTION || "vouchers";

    client = new MongoClient(env.MONGODB_URI);
    await client.connect();
    const db = client.db(env.MONGODB_DB || "dcwifi");

    // 1. Check if an unused voucher exists for this plan before charging
    const voucherQuery = {
      sold: false,
      $and: [
        { $or: [{ status: "available" }, { status: { $exists: false } }] },
        resolvedPlanId
          ? {
              $or: [{ planID: resolvedPlanId }, { planId: resolvedPlanId }],
            }
          : { planHours: resolvedHours },
      ],
    };

    const available = await db.collection(collectionName).findOne(voucherQuery);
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
      amountGhs: resolvedAmountGhs,
      amountPesewas,
      currency: "GHS",
      planID: resolvedPlanId || available.planID || available.planId || null,
      planId: resolvedPlanId || available.planId || available.planID || null,
      planName: planName ? String(planName).trim() : null,
      planHours: resolvedHours,
      devices: resolvedDevices,
      routerProfile: routerProfile || available.routerProfile || null,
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
          amount: amountPesewas,
          currency: "GHS",
          reference,
          channels: ["mobile_money"],
          metadata: {
            customer_name: name.trim(),
            customer_phone: phone.trim(),
            plan_id:
              resolvedPlanId || available.planId || available.planID || null,
            plan_hours: resolvedHours,
            devices: resolvedDevices,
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
      amount: amountPesewas,
      amountPesewas,
      amountGhs: resolvedAmountGhs,
      currency: "GHS",
      accessCode: data.data.access_code,
      authorizationUrl: data.data.authorization_url,
    });
  } catch (err) {
    return jsonResponse({ error: err.message }, 500);
  } finally {
    if (client) await client.close();
  }
}
