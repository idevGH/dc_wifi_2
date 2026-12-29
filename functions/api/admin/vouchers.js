import { callBackend, isAuthorized, jsonResponse } from "../../_lib/backend.js";

export async function onRequestGet({ request, env }) {
  if (!isAuthorized(request, env)) {
    return jsonResponse({ error: "Unauthorized" }, 401);
  }

  try {
    const data = await callBackend(env, "vouchers", {
      dbName: env.MONGODB_DB || "dcwifi",
    });

    return jsonResponse({
      ok: true,
      totalAvailable: data.totalAvailable ?? 0,
      soldToday: data.soldToday ?? 0,
      pendingIssues: data.pendingIssues ?? 0,
      byPlan: Array.isArray(data.byPlan) ? data.byPlan : [],
    });
  } catch (err) {
    return jsonResponse(
      { error: err.message || "Failed to load voucher inventory." },
      500,
    );
  }
}
