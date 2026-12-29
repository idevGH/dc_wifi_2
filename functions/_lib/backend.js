export function isAuthorized(request, env) {
  const auth = request.headers.get("Authorization") || "";
  const token = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
  const expected = env.ADMIN_TOKEN || env.ADMIN_PASSWORD;
  return Boolean(expected && token === expected);
}

export function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

export async function callBackend(env, route, payload = {}) {
  if (!env.BACKEND_API_URL || !env.BACKEND_API_KEY) {
    throw new Error(
      "Set BACKEND_API_URL and BACKEND_API_KEY in Cloudflare secrets/variables.",
    );
  }

  const baseUrl = env.BACKEND_API_URL.replace(/\/+$/, "");
  const res = await fetch(`${baseUrl}/admin/${route}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-api-key": env.BACKEND_API_KEY,
    },
    body: JSON.stringify(payload),
  });

  const text = await res.text();
  let data = {};
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    throw new Error(`Backend returned non-JSON (${res.status})`);
  }

  if (!res.ok) {
    throw new Error(data.error || `Backend ${route} failed (${res.status})`);
  }
  return data;
}
