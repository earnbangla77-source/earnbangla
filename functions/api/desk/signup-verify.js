// POST /api/desk/signup-verify  { email, otp, password }
import {
  deskJson, deskError, readBody, normEmail, isValidEmail, isValidPassword,
  MIN_PASSWORD_LENGTH, consumeOtp, createDeskSession, deskCookieHeader,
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
      .prepare("INSERT INTO desk_teams (email, password_hash, salt, email_verified, created_at) VALUES (?, ?, ?, 1, ?)")
      .bind(email, hash, salt, Date.now())
      .run();
  } catch (ex) {
    return deskError("This email already has an account. Please sign in.", 409);
  }

  const s = await createDeskSession(db, email);
  return deskJson({ ok: true, email }, 200, { "Set-Cookie": deskCookieHeader(s.id, s.expiresAt) });
}
