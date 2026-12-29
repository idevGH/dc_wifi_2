import { onRequestPost as payPost } from "../../functions/api/pay.js";
import { onRequestGet as statusGet } from "../../functions/api/status.js";
import { onRequestPost as webhookPost } from "../../functions/api/webhook.js";
import { onRequestPost as adminLogin } from "../../functions/api/admin/login.js";
import { onRequestGet as adminVouchers } from "../../functions/api/admin/vouchers.js";
import { onRequestGet as adminClient } from "../../functions/api/admin/client.js";
import { onRequestPost as adminConfirm } from "../../functions/api/admin/confirm.js";
import { onRequestPost as adminImportVouchers } from "../../functions/api/admin/import-vouchers.js";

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

    if (url.pathname === "/api/admin/login") {
      if (request.method === "POST") return adminLogin(context);
      return new Response("Method Not Allowed", { status: 405 });
    }

    if (url.pathname === "/api/admin/vouchers") {
      if (request.method === "GET") return adminVouchers(context);
      return new Response("Method Not Allowed", { status: 405 });
    }

    if (url.pathname === "/api/admin/client") {
      if (request.method === "GET") return adminClient(context);
      return new Response("Method Not Allowed", { status: 405 });
    }

    if (url.pathname === "/api/admin/confirm") {
      if (request.method === "POST") return adminConfirm(context);
      return new Response("Method Not Allowed", { status: 405 });
    }

    if (url.pathname === "/api/admin/import-vouchers") {
      if (request.method === "POST") return adminImportVouchers(context);
      return new Response("Method Not Allowed", { status: 405 });
    }

    return env.ASSETS.fetch(request);
  },
};
