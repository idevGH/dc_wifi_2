import { onRequestPost as payPost } from "../../functions/api/pay.js";
import { onRequestGet as statusGet } from "../../functions/api/status.js";
import { onRequestPost as webhookPost } from "../../functions/api/webhook.js";

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const context = { request, env, ctx };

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
