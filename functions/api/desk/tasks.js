// GET /api/desk/tasks -> active tasks (the link template is NOT sent to the browser)
import { deskJson, deskError, getTeamFromRequest } from "../../_lib/desk.js";

export async function onRequestGet({ request, env }) {
  const team = await getTeamFromRequest(request, env.DB);
  if (!team) return deskError("Not signed in.", 401);

  const { results } = await env.DB
    .prepare(
      `SELECT id, title, description, reward_coins
       FROM desk_tasks WHERE status = 'active'
       ORDER BY sort_order ASC, created_at DESC`
    )
    .all();
  return deskJson({
    tasks: (results || []).map((t) => ({
      id: t.id,
      title: t.title,
      description: t.description,
      rewardCoins: t.reward_coins,
    })),
  });
}
