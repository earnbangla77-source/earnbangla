// POST /api/desk/task-open { task_id } -> { url, userId }
// Creates a new unique ID per tap and registers it to the team. Team email comes from the session only.
import { deskJson, deskError, readBody, getTeamFromRequest, newMemberId } from "../../_lib/desk.js";

export async function onRequestPost({ request, env }) {
  const db = env.DB;
  const team = await getTeamFromRequest(request, db);
  if (!team) return deskError("Not signed in.", 401);

  const body = await readBody(request);
  const taskId = typeof body.task_id === "string" ? body.task_id.trim() : "";
  if (!taskId || taskId.length > 100) return deskError("Task not found.", 404);

  const task = await db
    .prepare("SELECT link_template FROM desk_tasks WHERE id = ? AND status = 'active'")
    .bind(taskId)
    .first();
  if (!task) return deskError("This task is not available.", 404);

  const tpl = task.link_template || "";
  if (!tpl.startsWith("https://") || !tpl.includes("{user_id}")) {
    return deskError("This task link is not set up correctly.", 500);
  }

  // Every tap gets a fresh unique ID, saved under this team BEFORE the link is
  // returned, so the postback (offer_completions.user_id) always matches a member
  // of this team and the earnings show up in Activity / Earn / Profile.
  const id = newMemberId();
  await db
    .prepare("INSERT INTO desk_members (id, team_email, label, created_at) VALUES (?, ?, ?, ?)")
    .bind(id, team.email, "tap", Date.now())
    .run();

  return deskJson({ url: tpl.split("{user_id}").join(id), userId: id });
}
