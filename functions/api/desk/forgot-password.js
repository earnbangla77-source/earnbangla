// POST /api/desk/forgot-password  { email }
import { deskJson, deskError, readBody, normEmail, isValidEmail, issueOtp } from "../../_lib/desk.js";

export async function onRequestPost({ request, env }) {
  const body = await readBody(request);
  const email = normEmail(body.email);
  if (!isValidEmail(email)) return deskError("Please enter a valid email address.");

  const team = await env.DB.prepare("SELECT 1 AS x FROM desk_teams WHERE email = ?").bind(email).first();
  if (team) {
    const r = await issueOtp(env, email, "reset");
    if (r.error) console.error("desk forgot-password:", r.error);
  }
  // Always the same answer, so nobody can test which emails have accounts.
  return deskJson({ ok: true, message: "If an account exists for this email, a 6-digit code has been sent." });
}
