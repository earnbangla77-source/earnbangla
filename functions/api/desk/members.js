// GET  /api/desk/members            -> list with per-member totals
// POST /api/desk/members { label }  -> create a member with a permanent id
import {
  deskJson, deskError, readBody, getTeamFromRequest, newMemberId, toIso, MAX_MEMBERS_PER_TEAM,
} from "../../_lib/desk.js";

export async function onRequestGet({ request, env }) {
  const team = await getTeamFromRequest(request, env.DB);
  if (!team) return deskError("Not signed in.", 401);

  // Same reversal rule as desk.js (provisional until Step E).
  const { results } = await env.DB
    .prepare(
      `SELECT m.id, m.label, m.created_at,
              COALESCE(SUM(CASE WHEN oc.status = 'credited' THEN 1 ELSE 0 END), 0) AS completions,
              COALESCE(SUM(CASE
                WHEN oc.status = 'credited' THEN oc.coins_earned
                WHEN oc.status = 'reversed' THEN -ABS(oc.coins_earned)
                ELSE 0 END), 0) AS coins
       FROM desk_members m
       LEFT JOIN offer_completions oc ON oc.user_id = m.id
       WHERE m.team_email = ?
       GROUP BY m.id
       ORDER BY m.created_at ASC`
    )
    .bind(team.email)
    .all();

  return deskJson({
    members: (results || []).map((r) => ({
      id: r.id,
      label: r.label,
      completions: r.completions,
      coins: r.coins,
      createdAt: toIso(r.created_at),
    })),
    max: MAX_MEMBERS_PER_TEAM,
  });
}

export async function onRequestPost({ request, env }) {
  const db = env.DB;
  const team = await getTeamFromRequest(request, db);
  if (!team) return deskError("Not signed in.", 401);

  const body = await readBody(request);
  const label = typeof body.label === "string" ? body.label.trim().replace(/\s+/g, " ") : "";
  if (!label) return deskError("Please enter a name for this member.");
  if (label.length > 60) return deskError("Name is too long (max 60 characters).");

  const cnt = await db.prepare("SELECT COUNT(*) AS c FROM desk_members WHERE team_email = ?").bind(team.email).first();
  if ((cnt?.c || 0) >= MAX_MEMBERS_PER_TEAM) {
    return deskError(`A team can have at most ${MAX_MEMBERS_PER_TEAM} members.`, 400);
  }

  const id = newMemberId();
  await db
    .prepare("INSERT INTO desk_members (id, team_email, label, created_at) VALUES (?, ?, ?, ?)")
    .bind(id, team.email, label, Date.now())
    .run();
  return deskJson({ ok: true, member: { id, label, completions: 0, coins: 0 } }, 201);
}
