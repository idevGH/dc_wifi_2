import { onRequestPost as payPost } from "../../functions/api/pay.js";
import { onRequestGet as statusGet } from "../../functions/api/status.js";
import { onRequestPost as webhookPost } from "../../functions/api/webhook.js";

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const context = { request, env, ctx };

    // Temporary check — remove once fixed
    if (url.pathname === "/api/debug-env") {
      return new Response(
        JSON.stringify({
          keys: Object.keys(env || {}),
          hasPaystack: Boolean(env?.PAYSTACK_SECRET_KEY),
          hasMongoUri: Boolean(env?.MONGODB_URI),
          hasMongoDb: Boolean(env?.MONGODB_DB),
          hasSmsUser: Boolean(env?.GIANTSMS_USERNAME),
        }),
        { headers: { "Content-Type": "application/json" } },
      );
    }

    if (url.pathname === "/api/pay") {
      if (request.method === "POST") return payPost(context);
      return new Response("Method Not Allowed", { status: 405 });
    }

    if (url.pathname === "/api/status") {
      if (request.method === "GET") return statusGet(context);
      return new Response("Method Not Allowed", { status: 405 });
    }

    if (url.pathname === "/api/webhook") {
      if (request.method === "POST") return webhookPost(context);
      return new Response("Method Not Allowed", { status: 405 });
    }

    return env.ASSETS.fetch(request);
  },
};
