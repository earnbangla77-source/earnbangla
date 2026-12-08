// functions/api/admin/desk-team-status.js
// POST { email, status: 'approved' | 'paused' }
//   pending -> approved   (admin approves a new signup)
//   approved -> paused    (admin locks a team out; its sessions are deleted too)
//   paused -> approved    (admin resumes it)
import { requireAdmin } from "../../_lib/admin-auth.js";
import { deskJson, deskError, readBody, normEmail } from "../../_lib/desk.js";

export async function onRequestPost(context) {
  const denied = await requireAdmin(context);
  if (denied) return denied;
  try {
    const db = context.env.DB;
    const body = await readBody(context.request);
    const email = normEmail(body.email);
    const status = body.status;

    if (!email) return deskError("Team email is required.", 400);
    if (status !== "approved" && status !== "paused") {
      return deskError("Status must be 'approved' or 'paused'.", 400);
    }

    const res = await db.prepare("UPDATE desk_teams SET status = ? WHERE email = ?").bind(status, email).run();
    if (!res.meta || res.meta.changes === 0) return deskError("Team not found.", 404);

    // Pausing also signs the team out everywhere right now. (Even without this, the
    // status check in getTeamFromRequest already blocks every Desk API call.)
    if (status === "paused") {
      await db.prepare("DELETE FROM desk_sessions WHERE team_email = ?").bind(email).run();
    }

    return deskJson({ ok: true, email, status });
  } catch (err) {
    console.error("admin/desk-team-status POST error:", err);
    return deskError("Server error", 500);
  }
}
