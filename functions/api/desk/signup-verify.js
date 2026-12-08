// POST /api/desk/signup-verify  { email, otp, password }
import {
  deskJson, readBody, normEmail, isValidEmail, isValidPassword,
  MIN_PASSWORD_LENGTH, consumeOtp, TEAM_STATUS_MESSAGES, deskError,
} from "../../_lib/desk.js";
import { hashPassword } from "../../_lib/auth.js";

export async function onRequestPost({ request, env }) {
  const db = env.DB;
  const body = await readBody(request);
  const email = normEmail(body.email);
  const otp = typeof body.otp === "string" ? body.otp.trim() : "";
  const password = body.password;

  if (!isValidEmail(email)) return deskError("Please enter a valid email address.");
  if (!isValidPassword(password)) return deskError(`Password must be at least ${MIN_PASSWORD_LENGTH} characters.`);

  const ok = await consumeOtp(db, email, "signup", otp);
  if (!ok) return deskError("Invalid or expired code.", 400);

  const exists = await db.prepare("SELECT 1 AS x FROM desk_teams WHERE email = ?").bind(email).first();
  if (exists) return deskError("This email already has an account. Please sign in.", 409);

  const { hash, salt } = await hashPassword(password);
  try {
    await db
      .prepare("INSERT INTO desk_teams (email, password_hash, salt, email_verified, status, created_at) VALUES (?, ?, ?, 1, 'pending', ?)")
      .bind(email, hash, salt, Date.now())
      .run();
  } catch (ex) {
    return deskError("This email already has an account. Please sign in.", 409);
  }

  // New teams are 'pending': NO session/cookie is created, so they can't get in until the
  // admin approves them (admin panel -> Office Desk -> Teams). The account itself IS saved.
  // Sent as 403 with a clear message so the existing signup form shows it as the notice.
  return deskJson({ ok: false, pending: true, email, error: TEAM_STATUS_MESSAGES.pending }, 403);
}
