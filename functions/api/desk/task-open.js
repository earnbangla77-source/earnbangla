// POST /api/desk/task-open { task_id } -> { url, userId }
// Uses the team's one permanent ID (created automatically the first time).
// The ID never changes between taps. Team email comes from the session only.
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

  // Reuse the team's existing ID (oldest one); create it only if none exists.
  let row = await db
    .prepare("SELECT id FROM desk_members WHERE team_email = ? ORDER BY rowid ASC LIMIT 1")
    .bind(team.email)
    .first();
  if (!row) {
    const id = newMemberId();
    await db
      .prepare("INSERT INTO desk_members (id, team_email, label, created_at) VALUES (?, ?, ?, ?)")
      .bind(id, team.email, "Team", Date.now())
      .run();
    row = { id };
  }

  return deskJson({ url: tpl.split("{user_id}").join(row.id), userId: row.id });
}
