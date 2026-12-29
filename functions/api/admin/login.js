function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function timingSafeEqual(a = "", b = "") {
  const enc = new TextEncoder();
  const bufA = enc.encode(String(a));
  const bufB = enc.encode(String(b));
  const len = Math.max(bufA.length, bufB.length);
  let diff = bufA.length ^ bufB.length;
  for (let i = 0; i < len; i++) {
    diff |= (bufA[i] || 0) ^ (bufB[i] || 0);
  }
  return diff === 0;
}

export async function onRequestPost({ request, env }) {
  try {
    const body = await request.json();
    const password = String(body?.password || "").trim();

    if (!env.ADMIN_PASSWORD) {
      return jsonResponse(
        { error: "ADMIN_PASSWORD is not configured on the server." },
        500,
      );
    }

    if (!password || !timingSafeEqual(password, env.ADMIN_PASSWORD)) {
      return jsonResponse({ error: "Invalid admin password." }, 401);
    }

    // Use ADMIN_TOKEN if set; otherwise fall back to ADMIN_PASSWORD for Bearer auth
    const token = env.ADMIN_TOKEN || env.ADMIN_PASSWORD;

    return jsonResponse({ ok: true, token }, 200);
  } catch (_) {
    return jsonResponse({ error: "Invalid request body." }, 400);
  }
}
