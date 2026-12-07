// POST /api/desk/logout
import { deskJson, getDeskSessionId, deleteDeskSession, clearDeskCookieHeader } from "../../_lib/desk.js";

export async function onRequestPost({ request, env }) {
  await deleteDeskSession(env.DB, getDeskSessionId(request));
  return deskJson({ ok: true }, 200, { "Set-Cookie": clearDeskCookieHeader() });
}
