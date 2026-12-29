import { callBackend, isAuthorized, jsonResponse } from "../../_lib/backend.js";

function normalizePhone(raw = "") {
  const digits = String(raw).replace(/\D/g, "");
  if (digits.startsWith("233") && digits.length === 12) {
    return "0" + digits.slice(3);
  }
  return digits;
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
    const data = await callBackend(env, "client", {
      q,
      normalizedPhone: normalizePhone(q),
      dbName: env.MONGODB_DB || "dcwifi",
    });

    return jsonResponse({
      ok: true,
      results: Array.isArray(data.results) ? data.results : [],
    });
  } catch (err) {
    return jsonResponse(
      { error: err.message || "Failed to look up client." },
      500,
    );
  }
}
