// functions/api/admin/desk-teams.js
// Office Desk teams: list with earnings, or ?email=... for one team's members.
import { requireAdmin } from "../../_lib/admin-auth.js";
import {
  deskJson,
  deskError,
  getSettings,
  coinsToUsd,
  netEarnedSql,
  withdrawnSql,
} from "../../_lib/desk.js";

export async function onRequestGet(context) {
  const denied = await requireAdmin(context);
  if (denied) return denied;
  try {
    const db = context.env.DB;
    const url = new URL(context.request.url);
    const { coinsPerUsd } = await getSettings(db);

    // ---- one team's members ----
    const email = (url.searchParams.get("email") || "").trim().toLowerCase();
    if (email) {
      const { results } = await db
        .prepare(
          `SELECT m.id, m.label, m.created_at,
             (SELECT COALESCE(SUM(CASE
                WHEN oc.status = 'credited' THEN oc.coins_earned
                WHEN oc.status = 'reversed' THEN -ABS(oc.coins_earned)
                ELSE 0 END), 0)
              FROM offer_completions oc WHERE oc.user_id = m.id) AS net_coins
           FROM desk_members m WHERE m.team_email = ?
           ORDER BY m.created_at ASC`
        )
        .bind(email)
        .all();
      return deskJson({
        members: (results || []).map((r) => ({
          id: r.id,
          label: r.label || "",
          createdAt: r.created_at,
          netCoins: r.net_coins,
          netUsd: coinsToUsd(Math.max(r.net_coins, 0), coinsPerUsd),
        })),
      });
    }

    // ---- team list ----
    const search = (url.searchParams.get("search") || "").trim().slice(0, 100);
    const limit = Math.min(Math.max(parseInt(url.searchParams.get("limit") || "100", 10) || 100, 1), 200);
    const binds = [];
    let where = "";
    if (search) {
      where = "WHERE t.email LIKE ?";
      binds.push(`%${search}%`);
    }
    binds.push(limit);

    const { results } = await db
      .prepare(
        `SELECT t.email, t.created_at, t.status,
           (SELECT COUNT(*) FROM desk_members m WHERE m.team_email = t.email) AS member_count,
           ${netEarnedSql("t.email")} AS net_coins,
           ${withdrawnSql("t.email")} AS withdrawn_coins
         FROM desk_teams t ${where}
         ORDER BY t.created_at DESC LIMIT ?`
      )
      .bind(...binds)
      .all();

    return deskJson({
      teams: (results || []).map((r) => {
        const balance = r.net_coins - r.withdrawn_coins;
        return {
          email: r.email,
          status: r.status || "approved",
          createdAt: r.created_at,
          memberCount: r.member_count,
          netCoins: r.net_coins,
          withdrawnCoins: r.withdrawn_coins,
          balanceCoins: balance,
          balanceUsd: coinsToUsd(Math.max(balance, 0), coinsPerUsd),
        };
      }),
    });
  } catch (err) {
    console.error("admin/desk-teams GET error:", err);
    return deskError("Server error", 500);
  }
}
