// functions/api/admin/desk-settings.js
// Office Desk coin rate + minimum withdraw.
import { requireAdmin } from "../../_lib/admin-auth.js";
import { deskJson, deskError, readBody, getSettings } from "../../_lib/desk.js";

export async function onRequestGet(context) {
  const denied = await requireAdmin(context);
  if (denied) return denied;
  try {
    return deskJson(await getSettings(context.env.DB));
  } catch (err) {
    console.error("admin/desk-settings GET error:", err);
    return deskError("Server error", 500);
  }
}

export async function onRequestPost(context) {
  const denied = await requireAdmin(context);
  if (denied) return denied;
  try {
    const db = context.env.DB;
    const b = await readBody(context.request);

    const coinsPerUsd = Number(b.coinsPerUsd);
    if (!Number.isInteger(coinsPerUsd) || coinsPerUsd < 1 || coinsPerUsd > 1000000) {
      return deskError("Coins per $1 must be a whole number between 1 and 1,000,000.");
    }
    const minWithdrawUsd = Number(b.minWithdrawUsd);
    if (!(minWithdrawUsd >= 0.01) || minWithdrawUsd > 10000) {
      return deskError("Minimum withdraw must be between $0.01 and $10,000.");
    }

    const upsert = `INSERT INTO desk_settings (key, value) VALUES (?, ?)
                    ON CONFLICT(key) DO UPDATE SET value = excluded.value`;
    await db.batch([
      db.prepare(upsert).bind("coins_per_usd", String(coinsPerUsd)),
      db.prepare(upsert).bind("min_withdraw_usd", String(minWithdrawUsd)),
    ]);
    return deskJson(await getSettings(db));
  } catch (err) {
    console.error("admin/desk-settings POST error:", err);
    return deskError("Server error", 500);
  }
}
