// POST /api/admin/send-mail  { email, subject, message }
import * as me from "./me.js"; // Admin login is checked through me.js

const FROM = "EarnBangla Support <support@earn-bangla.com>";
const SITE = "https://earn-bangla.com";
const json = (d, status = 200) => Response.json(d, { status });
const esc = (s) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

export async function onRequestPost(context) {
  const { request, env } = context;
  const check = me.onRequestGet || me.onRequest;
  const auth = await check({ ...context, request: new Request(new URL("/api/admin/me", request.url), { headers: request.headers }) });
  if (!auth.ok) return json({ error: "Unauthorized" }, 401);

  const body = await request.json().catch(() => ({}));
  const email = String(body.email || "").trim();
  const subject = String(body.subject || "").trim().slice(0, 150);
  const message = String(body.message || "").trim().slice(0, 4000);
  const card = ["received", "approved", "processing", "patience", "rejected"].includes(body.card) ? body.card : "";
  if (!email || !subject || !message) return json({ error: "Subject and message are required." }, 400);
  if (!env.RESEND_API_KEY) return json({ error: "RESEND_API_KEY is not set." }, 500);

  // Only registered users can be emailed
  const user = await env.DB.prepare("SELECT email FROM users WHERE email = ? COLLATE NOCASE").bind(email).first();
  if (!user) return json({ error: "No user found with this email." }, 404);

  const html = `<!doctype html><html lang="en"><body style="margin:0;background:#f4f4f7;font-family:Arial,Helvetica,sans-serif">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border-radius:14px;overflow:hidden">
<tr><td style="background:#0A0A0F;padding:20px 28px;border-bottom:4px solid #FF7A1A">
<img src="${SITE}/favicon-96x96.png" width="40" height="40" alt="" style="vertical-align:middle;border-radius:8px">
<span style="color:#ffffff;font-size:20px;font-weight:bold;vertical-align:middle;margin-left:10px">Earn<span style="color:#FF7A1A">Bangla</span></span></td></tr>
${card ? `<tr><td><img src="${SITE}/images/mail/${card}.png" width="560" alt="" style="display:block;width:100%;height:auto"></td></tr>` : ""}
<tr><td style="padding:28px;color:#222230;font-size:15px;line-height:1.8">${esc(message).replace(/\n/g, "<br>")}</td></tr>
<tr><td style="padding:18px 28px;background:#fafafc;color:#777788;font-size:12px;line-height:1.7">EarnBangla Support Team<br>
<a href="mailto:support@earn-bangla.com" style="color:#FF7A1A">support@earn-bangla.com</a> · <a href="${SITE}" style="color:#FF7A1A">earn-bangla.com</a> · <a href="https://t.me/romanearn_bangla" style="color:#FF7A1A">Telegram</a></td></tr>
</table></td></tr></table></body></html>`;

  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({ from: FROM, to: [user.email], reply_to: "support@earn-bangla.com", subject, html, text: message }),
  });
  if (!res.ok) {
    console.log("send-mail resend error", res.status, await res.text());
    return json({ error: "Could not send the email (Resend " + res.status + ")." }, 502);
  }
  return json({ ok: true });
}
