// functions/api/admin/desk-withdrawals.js
// Office Desk withdraw requests (list).
import { requireAdmin } from "../../_lib/admin-auth.js";
import { deskJson, deskError } from "../../_lib/desk.js";

const VALID_STATUSES = ["pending", "completed", "rejected"];

export async function onRequestGet(context) {
  const denied = await requireAdmin(context);
  if (denied) return denied;
  try {
    const url = new URL(context.request.url);
    const status = (url.searchParams.get("status") || "all").toLowerCase();
    const search = (url.searchParams.get("search") || "").trim().slice(0, 100);
    const limit = Math.min(Math.max(parseInt(url.searchParams.get("limit") || "100", 10) || 100, 1), 200);

    let where = "";
    const binds = [];
    if (status !== "all") {
      if (!VALID_STATUSES.includes(status)) return deskError("Invalid status filter.");
      where += " AND status = ?";
      binds.push(status);
    }
    if (search) {
      where += " AND (team_email LIKE ? OR address LIKE ?)";
      const like = `%${search}%`;
      binds.push(like, like);
    }
    binds.push(limit);

    const { results } = await context.env.DB
      .prepare(
        `SELECT id, team_email, method, address, amount_usd, coins_used, status, created_at, updated_at
         FROM desk_withdrawals WHERE 1=1 ${where}
         ORDER BY created_at DESC LIMIT ?`
      )
      .bind(...binds)
      .all();

    return deskJson({
      withdrawals: (results || []).map((r) => ({
        id: r.id,
        teamEmail: r.team_email,
        method: r.method,
        address: r.address,
        amountUsd: r.amount_usd,
        coinsUsed: r.coins_used,
        status: r.status,
        createdAt: r.created_at,
        updatedAt: r.updated_at || null,
      })),
    });
  } catch (err) {
    console.error("admin/desk-withdrawals GET error:", err);
    return deskError("Server error", 500);
  }
}
