// functions/api/admin/desk-withdrawals-update.js
// Approve ('completed') or reject ('rejected') a pending Office Desk withdrawal.
//
// NOTE: unlike the main site's withdrawals-update.js, there is NO coin refund here.
// Desk balance is computed live: earned - SUM(coins_used of 'pending' + 'completed').
// Moving a request to 'rejected' automatically frees those coins.
import { requireAdmin } from "../../_lib/admin-auth.js";
import { deskJson, deskError, readBody } from "../../_lib/desk.js";

const VALID_STATUSES = ["completed", "rejected"];

export async function onRequestPost(context) {
  const denied = await requireAdmin(context);
  if (denied) return denied;
  try {
    const db = context.env.DB;
    const { id, status } = await readBody(context.request);

    if (typeof id !== "string" || !id) return deskError("Missing withdrawal id.");
    if (!VALID_STATUSES.includes(status)) return deskError("Status must be 'completed' or 'rejected'.");

    const w = await db.prepare("SELECT * FROM desk_withdrawals WHERE id = ?").bind(id).first();
    if (!w) return deskError("Withdrawal request not found.", 404);
    if (w.status !== "pending") return deskError(`This request is already ${w.status}.`);

    const now = Date.now();
    const r = await db
      .prepare("UPDATE desk_withdrawals SET status = ?, updated_at = ? WHERE id = ? AND status = 'pending'")
      .bind(status, now, id)
      .run();
    if (!r.meta || r.meta.changes === 0) {
      return deskError("This request was already updated. Please refresh.");
    }

    return deskJson({
      withdrawal: {
        id: w.id,
        teamEmail: w.team_email,
        method: w.method,
        address: w.address,
        amountUsd: w.amount_usd,
        coinsUsed: w.coins_used,
        status,
        createdAt: w.created_at,
        updatedAt: now,
      },
    });
  } catch (err) {
    console.error("admin/desk-withdrawals-update POST error:", err);
    return deskError("Server error", 500);
  }
}
