// GET /api/desk/earnings -> totals + latest 100 completions
import { deskJson, deskError, getTeamFromRequest, getSettings, getTeamTotals, coinsToUsd, toIso } from "../../_lib/desk.js";

export async function onRequestGet({ request, env }) {
  const db = env.DB;
  const team = await getTeamFromRequest(request, db);
  if (!team) return deskError("Not signed in.", 401);

  const settings = await getSettings(db);
  const t = await getTeamTotals(db, team.email);

  const { results } = await db
    .prepare(
      `SELECT oc.provider, oc.offer_id, oc.coins_earned, oc.status, oc.created_at,
              m.label, m.id AS member_id
       FROM offer_completions oc
       JOIN desk_members m ON m.id = oc.user_id
       WHERE m.team_email = ?
       ORDER BY oc.created_at DESC
       LIMIT 100`
    )
    .bind(team.email)
    .all();

  const netCoins = t.creditedCoins - t.reversedCoins;
  const usd = (c) => coinsToUsd(c, settings.coinsPerUsd);
  return deskJson({
    coinsPerUsd: settings.coinsPerUsd,
    minWithdrawUsd: settings.minWithdrawUsd,
    totals: {
      earnedCoins: netCoins,
      earnedUsd: usd(netCoins),
      reversedCoins: t.reversedCoins,
      withdrawnCoins: t.withdrawnCoins,
      withdrawnUsd: usd(t.withdrawnCoins),
      balanceCoins: t.balanceCoins,
      balanceUsd: usd(t.balanceCoins),
    },
    completions: (results || []).map((r) => ({
      provider: r.provider,
      offerId: r.offer_id,
      coins: r.coins_earned,
      status: r.status,
      createdAt: toIso(r.created_at),
      memberLabel: r.label,
      memberId: r.member_id,
    })),
  });
}
