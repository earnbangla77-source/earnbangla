// POST /api/desk/login  { email, password }
import {
  deskJson, deskError, readBody, normEmail, createDeskSession, deskCookieHeader, TEAM_STATUS_MESSAGES,
} from "../../_lib/desk.js";
import { verifyPassword } from "../../_lib/auth.js";

export async function onRequestPost({ request, env }) {
  const db = env.DB;
  const body = await readBody(request);
  const email = normEmail(body.email);
  const password = typeof body.password === "string" ? body.password : "";
  if (!email || !password || password.length > 200) return deskError("Invalid email or password.", 401);

  const team = await db
    .prepare("SELECT email, password_hash, salt, status FROM desk_teams WHERE email = ?")
    .bind(email)
    .first();
  const ok = team ? await verifyPassword(password, team.salt, team.password_hash) : false;
  if (!ok) return deskError("Invalid email or password.", 401);

  // Password is correct — now check admin approval. (Checked AFTER the password so
  // nobody can probe which emails exist/are pending without knowing the password.)
  const status = team.status || "approved";
  if (status !== "approved") {
    return deskJson({ error: TEAM_STATUS_MESSAGES[status] || TEAM_STATUS_MESSAGES.pending, status }, 403);
  }

  const s = await createDeskSession(db, team.email);
  return deskJson({ ok: true, email: team.email }, 200, { "Set-Cookie": deskCookieHeader(s.id, s.expiresAt) });
}
