// POST /api/desk/task-open { task_id, member_id } -> { url }
import { deskJson, deskError, readBody, getTeamFromRequest, MEMBER_ID_RE } from "../../_lib/desk.js";

export async function onRequestPost({ request, env }) {
  const db = env.DB;
  const team = await getTeamFromRequest(request, db);
  if (!team) return deskError("Not signed in.", 401);

  const body = await readBody(request);
  const taskId = typeof body.task_id === "string" ? body.task_id.trim() : "";
  const memberId = typeof body.member_id === "string" ? body.member_id.trim().toLowerCase() : "";
  if (!taskId || taskId.length > 100) return deskError("Task not found.", 404);
  if (!MEMBER_ID_RE.test(memberId)) return deskError("This ID is not in your team.", 403);

  // Team email comes from the session only.
  const member = await db
    .prepare("SELECT id FROM desk_members WHERE id = ? AND team_email = ?")
    .bind(memberId, team.email)
    .first();
  if (!member) return deskError("This ID is not in your team.", 403);

  const task = await db
    .prepare("SELECT link_template FROM desk_tasks WHERE id = ? AND status = 'active'")
    .bind(taskId)
    .first();
  if (!task) return deskError("This task is not available.", 404);

  const tpl = task.link_template || "";
  if (!tpl.startsWith("https://") || !tpl.includes("{user_id}")) {
    return deskError("This task link is not set up correctly.", 500);
  }
  const url = tpl.split("{user_id}").join(memberId);
  return deskJson({ url });
}
