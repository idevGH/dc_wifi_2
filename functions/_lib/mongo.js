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

function escapeRegex(value = "") {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function buildPhoneVariants(raw = "") {
  const digits = String(raw).replace(/\D/g, "");
  const variants = new Set();
  if (digits.length >= 9) {
    variants.add(digits);
    if (digits.startsWith("233") && digits.length === 12) {
      variants.add("0" + digits.slice(3));
      variants.add(digits.slice(3));
    } else if (digits.startsWith("0") && digits.length === 10) {
      variants.add("233" + digits.slice(1));
      variants.add(digits.slice(1));
    }
  }
  return Array.from(variants);
}

async function queryMongoCollection(
  env,
  { collection, filter = {}, sort = { createdAt: -1 }, limit = 20 },
) {
  const dbName = env.MONGODB_DB || "dcwifi";

  if (
    env.MONGODB_DATA_API_URL &&
    env.MONGODB_DATA_API_KEY &&
    env.MONGODB_CLUSTER
  ) {
    const res = await fetch(`${env.MONGODB_DATA_API_URL}/action/find`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "api-key": env.MONGODB_DATA_API_KEY,
      },
      body: JSON.stringify({
        dataSource: env.MONGODB_CLUSTER,
        database: dbName,
        collection,
        filter,
        sort,
        limit,
      }),
    });

    const text = await res.text();
    let data = {};
    try {
      data = text ? JSON.parse(text) : {};
    } catch {
      throw new Error(`MongoDB Data API returned non-JSON (${res.status})`);
    }

    if (!res.ok) {
      throw new Error(data.error || `MongoDB Data API error (${res.status})`);
    }
    return data.documents || [];
  }

  throw new Error(
    "Set MONGODB_DATA_API_URL, MONGODB_DATA_API_KEY, and MONGODB_CLUSTER in Cloudflare runtime secrets/variables.",
  );
}

export async function onRequestGet({ request, env }) {
  if (!isAuthorized(request, env)) {
    return jsonResponse({ error: "Unauthorized" }, 401);
  }

  const url = new URL(request.url);
  const q = (url.searchParams.get("q") || "").trim();

  if (!q) {
    return jsonResponse({ error: "Query parameter 'q' is required." }, 400);
  }

  try {
    const safeQ = escapeRegex(q);
    const phoneVariants = buildPhoneVariants(q);

    const orConditions = [
      { name: { $regex: safeQ, $options: "i" } },
      { reference: { $regex: safeQ, $options: "i" } },
    ];

    for (const variant of phoneVariants) {
      orConditions.push({
        phone: { $regex: escapeRegex(variant), $options: "i" },
      });
    }

    const docs = await queryMongoCollection(env, {
      collection: "transactions",
      filter: { $or: orConditions },
      sort: { createdAt: -1 },
      limit: 20,
    });

    const results = docs.map((doc) => {
      const hasIssue =
        (doc.status === "success" && !doc.voucherCode) ||
        doc.status === "failed" ||
        doc.status === "pending";

      return {
        reference: doc.reference || "-",
        name: doc.name || "-",
        phone: doc.phone || "-",
        planId: doc.planId || `${doc.planHours || "?"}h`,
        amount: doc.amount ?? "-",
        status: doc.status || "unknown",
        voucherCode: doc.voucherCode || null,
        smsSent: Boolean(doc.smsSent),
        hasIssue,
        issueReason:
          doc.status === "success" && !doc.voucherCode
            ? "Paid but no voucher assigned"
            : doc.status === "failed"
              ? "Payment failed"
              : doc.status === "pending"
                ? "Payment pending / unconfirmed"
                : null,
        createdAt: doc.createdAt || null,
      };
    });

    return jsonResponse({ ok: true, results });
  } catch (err) {
    return jsonResponse(
      { error: err.message || "Failed to look up client." },
      500,
    );
  }
}
