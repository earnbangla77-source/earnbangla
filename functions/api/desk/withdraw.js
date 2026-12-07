// GET  /api/desk/withdraw                                  -> history
// POST /api/desk/withdraw { method, address, amount_usd }  -> creates a pending request
import {
  deskJson, deskError, readBody, getTeamFromRequest, getSettings, getTeamTotals,
  coinsToUsd, toIso, netEarnedSql, withdrawnSql, newMemberId, isValidWithdrawAddress,
} from "../../_lib/desk.js";

export async function onRequestGet({ request, env }) {
  const team = await getTeamFromRequest(request, env.DB);
  if (!team) return deskError("Not signed in.", 401);
  const { results } = await env.DB
    .prepare(
      `SELECT id, method, address, amount_usd, coins_used, status, created_at
       FROM desk_withdrawals WHERE team_email = ?
       ORDER BY created_at DESC LIMIT 50`
    )
    .bind(team.email)
    .all();
  return deskJson({
    withdrawals: (results || []).map((w) => ({
      id: w.id, method: w.method, address: w.address, amountUsd: w.amount_usd,
      coins: w.coins_used, status: w.status, createdAt: toIso(w.created_at),
    })),
  });
}

export async function onRequestPost({ request, env }) {
  const db = env.DB;
  const team = await getTeamFromRequest(request, db);
  if (!team) return deskError("Not signed in.", 401);

  const body = await readBody(request);
  const method = typeof body.method === "string" ? body.method.trim().toLowerCase() : "";
  const address = typeof body.address === "string" ? body.address.trim() : "";
  const amount = Math.round(Number(body.amount_usd) * 100) / 100;

  if (method !== "binance" && method !== "litecoin") return deskError("Choose Binance or Litecoin.");
  if (!isValidWithdrawAddress(method, address)) {
    return deskError(method === "litecoin" ? "That does not look like a valid Litecoin address." : "That does not look like a valid Binance ID.");
  }
  if (!Number.isFinite(amount) || amount <= 0 || amount > 1000000) return deskError("Enter a valid amount.");

  const settings = await getSettings(db);
  if (amount < settings.minWithdrawUsd) {
    return deskError(`Minimum withdrawal is $${settings.minWithdrawUsd}.`);
  }
  const coins = Math.ceil(amount * settings.coinsPerUsd - 1e-9);

  const totals = await getTeamTotals(db, team.email);
  if (coins > totals.balanceCoins) {
    return deskError(`Not enough balance. Available: $${coinsToUsd(totals.balanceCoins, settings.coinsPerUsd).toFixed(2)}.`);
  }

  // Atomic: the row is inserted only if the balance still covers it at this instant,
  // so two requests sent at the same time cannot overdraw the team.
  const now = Date.now();
  const res = await db
    .prepare(
      `INSERT INTO desk_withdrawals (id, team_email, method, address, amount_usd, coins_used, status, created_at, updated_at)
       SELECT ?, ?, ?, ?, ?, ?, 'pending', ?, ?
       WHERE (${netEarnedSql("?")} - ${withdrawnSql("?")}) >= ?`
    )
    .bind(newMemberId(), team.email, method, address, amount, coins, now, now, team.email, team.email, coins)
    .run();
  if (!res.meta || res.meta.changes !== 1) return deskError("Not enough balance.");

  return deskJson({ ok: true, amountUsd: amount, coins }, 201);
}
