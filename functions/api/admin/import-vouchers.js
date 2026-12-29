import { callBackend, isAuthorized, jsonResponse } from "../../_lib/backend.js";

export async function onRequestPost({ request, env }) {
  if (!isAuthorized(request, env)) {
    return jsonResponse({ error: "Unauthorized" }, 401);
  }

  try {
    const body = await request.json();
    const planID = String(body?.planID || body?.planId || "").trim();
    const planId = planID;
    const fileBase64 = String(body?.fileBase64 || "").trim();
    const batchLabel = body?.batchLabel ? String(body.batchLabel).trim() : null;

    if (!planID) {
      return jsonResponse({ error: "planId is required." }, 400);
    }

    if (!fileBase64 && !Array.isArray(body?.codes)) {
      return jsonResponse({ error: "fileBase64 or codes is required." }, 400);
    }

    const normalizedCodes = Array.isArray(body?.codes)
      ? body.codes.map((item) => {
          if (typeof item === "string") {
            return {
              code: item.trim().toUpperCase(),
              planID,
              planId,
              sold: false,
              status: "available",
            };
          }
          return {
            ...item,
            code: String(item?.code || "")
              .trim()
              .toUpperCase(),
            planID,
            planId,
            sold: false,
            status: "available",
          };
        })
      : undefined;

    const data = await callBackend(env, "import-vouchers", {
      planID,
      planId,
      planName: body?.planName,
      planHours: body?.planHours,
      devices: body?.devices,
      amount: body?.amount,
      routerProfile: body?.routerProfile || null,
      batchLabel,
      sold: false,
      status: "available",
      fileBase64: fileBase64 || undefined,
      codes: normalizedCodes,
      dbName: env.MONGODB_DB || "dcwifi",
      collectionName: env.MONGODB_COLLECTION || "vouchers",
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
