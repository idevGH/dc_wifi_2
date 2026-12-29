export async function sendVoucherSms({
  env,
  phone,
  name,
  voucherCode,
  planHours,
}) {
  const safeEnv = env || {};
  const sender = safeEnv.GIANTSMS_SENDER_ID || "D.C WIFI";
  const username = safeEnv.GIANTSMS_USERNAME;
  const password = safeEnv.GIANTSMS_PASSWORD;
  const token = safeEnv.GIANTSMS_TOKEN;

  if (!phone || !voucherCode) {
    console.warn("GiantSMS skipped: missing phone or voucher code");
    return { sent: false, reason: "missing_params" };
  }

  // Normalize Ghana phone number to 233XXXXXXXXX format
  const digits = String(phone ?? "").replace(/\D/g, "");
  if (!digits) {
    console.warn("GiantSMS skipped: invalid phone number");
    return { sent: false, reason: "invalid_phone" };
  }

  const formattedPhone = digits.startsWith("0")
    ? `233${digits.slice(1)}`
    : digits.startsWith("233")
      ? digits
      : `233${digits}`;

  const msg = `Hello ${name || "Customer"}, payment confirmed! Your D.C WIFI (${planHours}h) voucher code is: ${voucherCode}. Enjoy fast internet!`;

  const headers = {
    Accept: "application/json",
    "Content-Type": "application/json",
  };

  // Send Basic Auth (username:password) if provided
  if (username && password) {
    headers.Authorization = `Basic ${btoa(`${username}:${password}`)}`;
  }

  // Include token in body (and Authorization Bearer if no username/password is set)
  const payload = {
    from: sender,
    to: formattedPhone,
    msg,
  };

  if (token) {
    payload.token = token;
    if (!headers.Authorization) {
      headers.Authorization = `Bearer ${token}`;
    }
  }

  const response = await fetch("https://api.giantsms.com/api/v1/send", {
    method: "POST",
    headers,
    body: JSON.stringify(payload),
  });

  const text = await response.text();
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    data = { raw: text };
  }
  console.log("GiantSMS response:", data);

  if (!response.ok || data.status === false) {
    return { sent: false, response: data };
  }

  return { sent: true, response: data };
}
