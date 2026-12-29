import { callBackend, isAuthorized, jsonResponse } from "../../_lib/backend.js";

export async function onRequestPost({ request, env }) {
  if (!isAuthorized(request, env)) {
    return jsonResponse({ error: "Unauthorized" }, 401);
  }

  try {
    const body = await request.json();
    const planId = String(body?.planId || "").trim();
    const fileBase64 = String(body?.fileBase64 || "").trim();
    const batchLabel = body?.batchLabel ? String(body.batchLabel).trim() : null;

    if (!planId) {
      return jsonResponse({ error: "planId is required." }, 400);
    }

    if (!fileBase64 && !Array.isArray(body?.codes)) {
      return jsonResponse({ error: "fileBase64 or codes is required." }, 400);
    }

    const data = await callBackend(env, "import-vouchers", {
      planId,
      planName: body?.planName,
      planHours: body?.planHours,
      devices: body?.devices,
      amount: body?.amount,
      batchLabel,
      sold: Boolean(body?.sold) || false,
      fileBase64: fileBase64 || undefined,
      codes: Array.isArray(body?.codes) ? body.codes : undefined,
      dbName: env.MONGODB_DB || "dcwifi",
    });

    const statusCode =
      typeof data.statusCode === "number"
        ? data.statusCode
        : data.ok === false
          ? 400
          : 200;

    return jsonResponse(data, statusCode);
  } catch (err) {
    return jsonResponse(
      { error: err.message || "Failed to import vouchers." },
      500,
    );
  }
}
