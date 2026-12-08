// GET /api/desk/me  -> { email } or 401
// A pending/paused team gets 401 too (so the page sends them to the sign-in screen),
// with `status` + a message so the page can say why.
import { deskJson, deskError, getDeskSession, TEAM_STATUS_MESSAGES } from "../../_lib/desk.js";

export async function onRequestGet({ request, env }) {
  const s = await getDeskSession(request, env.DB);
  if (!s) return deskError("Not signed in.", 401);
  if (s.status !== "approved") {
    return deskJson({ error: TEAM_STATUS_MESSAGES[s.status] || TEAM_STATUS_MESSAGES.pending, status: s.status }, 401);
  }
  return deskJson({ email: s.email });
}
