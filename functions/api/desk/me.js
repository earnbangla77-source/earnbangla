// GET /api/desk/me  -> { email } or 401
import { deskJson, deskError, getTeamFromRequest } from "../../_lib/desk.js";

export async function onRequestGet({ request, env }) {
  const team = await getTeamFromRequest(request, env.DB);
  if (!team) return deskError("Not signed in.", 401);
  return deskJson({ email: team.email });
}
