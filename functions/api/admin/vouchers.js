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

const PLAN_LABELS = {
  "1h-1d": { plan: "1 Hour", devices: 1 },
  "1h-2d": { plan: "1 Hour Duo", devices: 2 },
  "24h-1d": { plan: "1 Day (24 Hours)", devices: 1 },
  "24h-2d": { plan: "1 Day Duo", devices: 2 },
  "720h-1d": { plan: "1 Month (30 Days)", devices: 1 },
  "720h-2d": { plan: "1 Month Duo", devices: 2 },
};

export async function onRequestGet({ request, env }) {
  if (!isAuthorized(request, env)) {
    return jsonResponse({ error: "Unauthorized" }, 401);
  }

  try {
    // 1. Fetch available vouchers
    const voucherRes = await mongoAction(env, "find", {
      collection: "vouchers",
      filter: { status: "available" },
      limit: 5000,
    });
    const availableDocs = voucherRes.documents || [];

    const countsByPlan = new Map();
    for (const doc of availableDocs) {
      const key =
        doc.planId || `${doc.planHours || "unknown"}h-${doc.devices || 1}d`;
      const meta = PLAN_LABELS[key] || {
        plan: doc.planName || key,
        devices: Number(doc.devices) || 1,
      };
      const current = countsByPlan.get(key) || {
        planId: key,
        plan: meta.plan,
        devices: meta.devices,
        available: 0,
      };
      current.available += 1;
      countsByPlan.set(key, current);
    }

    const byPlan = Array.from(countsByPlan.values()).sort((a, b) =>
      a.plan.localeCompare(b.plan),
    );

    // 2. Fetch recent transactions to calculate Sold Today & Pending Issues
    const startOfToday = new Date();
    startOfToday.setUTCHours(0, 0, 0, 0);

    const txRes = await mongoAction(env, "find", {
      collection: "transactions",
      filter: {},
      sort: { createdAt: -1 },
      limit: 500,
    });
    const txDocs = txRes.documents || [];

    let soldToday = 0;
    let pendingIssues = 0;

    for (const tx of txDocs) {
      const createdAt = tx.createdAt ? new Date(tx.createdAt) : null;
      const isToday =
        createdAt &&
        !Number.isNaN(createdAt.getTime()) &&
        createdAt >= startOfToday;

      if (tx.status === "success" && isToday) {
        soldToday += 1;
      }

      if (
        tx.status === "pending" ||
        tx.status === "failed" ||
        tx.needsManualVoucher ||
        (tx.status === "success" && !tx.voucherCode)
      ) {
        pendingIssues += 1;
      }
    }

    return jsonResponse({
      ok: true,
      totalAvailable: availableDocs.length,
      soldToday,
      pendingIssues,
      byPlan,
    });
  } catch (err) {
    return jsonResponse(
      { error: err.message || "Failed to load voucher inventory." },
      500,
    );
  }
}
