import { callBackend, isAuthorized, jsonResponse } from "../../_lib/backend.js";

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

    const data = await callBackend(env, "confirm", {
      reference: ref,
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
      { error: err.message || "Failed to confirm transaction." },
      500,
    );
  }
}
