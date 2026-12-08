// POST /api/desk/task-open { task_id } -> { url }
// Every call creates a brand-new user ID (stored in desk_members, tied to the
// signed-in team only) and puts it in the task link. Postbacks/chargebacks
// for that ID are credited to the team through the existing desk_members join.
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

  // Fresh ID for this tap. The member cap is intentionally not applied here.
  const id = newMemberId();
  await db
    .prepare("INSERT INTO desk_members (id, team_email, label, created_at) VALUES (?, ?, ?, ?)")
    .bind(id, team.email, "tap:" + taskId.slice(0, 40), Date.now())
    .run();

  return deskJson({ url: tpl.split("{user_id}").join(id) });
}
