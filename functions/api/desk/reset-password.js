// POST /api/desk/reset-password  { email, otp, password }
import {
  deskJson, deskError, readBody, normEmail, isValidEmail, isValidPassword,
  MIN_PASSWORD_LENGTH, consumeOtp,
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

  const ok = await consumeOtp(db, email, "reset", otp);
  if (!ok) return deskError("Invalid or expired code.", 400);

  const team = await db.prepare("SELECT 1 AS x FROM desk_teams WHERE email = ?").bind(email).first();
  if (!team) return deskError("Invalid or expired code.", 400);

  const { hash, salt } = await hashPassword(password);
  await db.prepare("UPDATE desk_teams SET password_hash = ?, salt = ? WHERE email = ?").bind(hash, salt, email).run();
  // Sign the team out everywhere.
  await db.prepare("DELETE FROM desk_sessions WHERE team_email = ?").bind(email).run();

  return deskJson({ ok: true });
}
