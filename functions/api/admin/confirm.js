function isAuthorized(request, env) {
  const auth = request.headers.get("Authorization") || "";
  const token = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
  const expected = env.ADMIN_TOKEN || env.ADMIN_PASSWORD;
  return Boolean(expected && token === expected);
}

function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

async function mongoAction(env, action, body) {
  const dbName = env.MONGODB_DB || "dcwifi";

  if (
    !env.MONGODB_DATA_API_URL ||
    !env.MONGODB_DATA_API_KEY ||
    !env.MONGODB_CLUSTER
  ) {
    throw new Error(
      "Set MONGODB_DATA_API_URL, MONGODB_DATA_API_KEY, and MONGODB_CLUSTER in Cloudflare runtime secrets/variables.",
    );
  }

  const res = await fetch(`${env.MONGODB_DATA_API_URL}/action/${action}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "api-key": env.MONGODB_DATA_API_KEY,
    },
    body: JSON.stringify({
      dataSource: env.MONGODB_CLUSTER,
      database: dbName,
      ...body,
    }),
  });

  const data = await res.json();
  if (!res.ok) {
    throw new Error(
      data.error || `MongoDB Data API ${action} failed (${res.status})`,
    );
  }
  return data;
}

async function verifyPaystackTransaction(reference, secretKey) {
  if (!secretKey) {
    throw new Error("PAYSTACK_SECRET_KEY is not configured on the server.");
  }

  const res = await fetch(
    `https://api.paystack.co/transaction/verify/${encodeURIComponent(reference)}`,
    {
      headers: {
        Authorization: `Bearer ${secretKey}`,
      },
    },
  );

  const data = await res.json();
  if (!res.ok || !data.status) {
    throw new Error(data.message || "Paystack verification failed.");
  }
  return data.data;
}

export async function onRequestPost({ request, env }) {
  if (!isAuthorized(request, env)) {
    return jsonResponse({ error: "Unauthorized" }, 401);
  }

  try {
    const { reference } = await request.json();
    const ref = String(reference || "").trim();

    if (!ref) {
      return jsonResponse({ error: "Transaction reference is required." }, 400);
    }

    // 1. Check existing transaction record in MongoDB
    const txResult = await mongoAction(env, "findOne", {
      collection: "transactions",
      filter: { reference: ref },
    });
    const tx = txResult.document;

    if (!tx) {
      return jsonResponse(
        { error: `No transaction found with reference "${ref}".` },
        404,
      );
    }

    // If already confirmed with a voucher, return it immediately
    if (tx.status === "success" && tx.voucherCode) {
      return jsonResponse({
        ok: true,
        status: "success",
        voucherCode: tx.voucherCode,
        message: "Transaction was already confirmed and voucher assigned.",
      });
    }

    // 2. Verify payment directly with Paystack
    const paystackTx = await verifyPaystackTransaction(
      ref,
      env.PAYSTACK_SECRET_KEY,
    );
    if (paystackTx.status !== "success") {
      return jsonResponse(
        {
          ok: false,
          status: paystackTx.status || "failed",
          voucherCode: null,
          message: `Paystack reports status: ${paystackTx.status}. Cannot assign a voucher.`,
        },
        400,
      );
    }

    // 3. Find and claim an available voucher matching the plan
    const voucherFilter = { status: "available" };
    if (tx.planId) {
      voucherFilter.planId = tx.planId;
    } else if (tx.planHours) {
      voucherFilter.planHours = Number(tx.planHours);
      if (tx.devices) voucherFilter.devices = Number(tx.devices);
    }

    const voucherResult = await mongoAction(env, "findOneAndUpdate", {
      collection: "vouchers",
      filter: voucherFilter,
      update: {
        $set: {
          status: "assigned",
          assignedToPhone: tx.phone || null,
          assignedReference: ref,
          assignedAt: new Date().toISOString(),
        },
      },
      returnNewDocument: true,
    });

    const voucher = voucherResult.document;
    if (!voucher || !voucher.code) {
      await mongoAction(env, "updateOne", {
        collection: "transactions",
        filter: { reference: ref },
        update: {
          $set: {
            status: "success",
            paidAt: tx.paidAt || new Date().toISOString(),
            needsManualVoucher: true,
          },
        },
      });

      return jsonResponse(
        {
          ok: false,
          status: "success_no_voucher",
          voucherCode: null,
          message:
            "Payment is verified on Paystack, but no available voucher was found for this plan in MongoDB.",
        },
        409,
      );
    }

    // 4. Mark transaction as confirmed with the assigned voucher
    await mongoAction(env, "updateOne", {
      collection: "transactions",
      filter: { reference: ref },
      update: {
        $set: {
          status: "success",
          voucherCode: voucher.code,
          paidAt: tx.paidAt || new Date().toISOString(),
          confirmedByAdmin: true,
          confirmedAt: new Date().toISOString(),
          needsManualVoucher: false,
        },
      },
    });

    return jsonResponse({
      ok: true,
      status: "success",
      voucherCode: voucher.code,
      message: `Transaction verified and voucher ${voucher.code} assigned.`,
    });
  } catch (err) {
    return jsonResponse(
      { error: err.message || "Failed to confirm transaction." },
      500,
    );
  }
}
