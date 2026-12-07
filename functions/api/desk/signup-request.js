// POST /api/desk/signup-request  { email }
import { deskJson, deskError, readBody, normEmail, isValidEmail, issueOtp } from "../../_lib/desk.js";

export async function onRequestPost({ request, env }) {
  const body = await readBody(request);
  const email = normEmail(body.email);
  if (!isValidEmail(email)) return deskError("Please enter a valid email address.");

  const exists = await env.DB.prepare("SELECT 1 AS x FROM desk_teams WHERE email = ?").bind(email).first();
  if (!exists) {
    const r = await issueOtp(env, email, "signup");
    if (r.error) return deskError(r.error, r.status);
  }
  // Same answer whether or not the email already has an account.
  return deskJson({ ok: true, message: "If this email can be used, a 6-digit code has been sent." });
}
