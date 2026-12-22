// functions/api/offers/mooffers-postback.js
//
// Mooffers postback (GET). Offer আর Survey দুটোই এই ফাইলে আসে।
//
// Callback URL:
//   https://earn-bangla.com/api/offers/mooffers-postback?secret=YOUR_URL_SECRET
//
// Parameter Mapping (বামে Developer Parameter Name):
//   conversion_id, uid, event_type, reward  (এই চারটা লাগবেই)
//   status, offer_id, payout                (থাকলে যোগ করবেন)
//
// যাচাই: URL-এর secret === env.MOOFFERS_URL_SECRET
// (Mooffers-এর সিগনেচার এখানে যাচাই করা হয় না, কারণ নিয়মটা জানা নেই।)

function reply(message, status = 200) {
  if (status !== 200) console.error("mooffers-postback:", message);
  return new Response(message, { status, headers: { "content-type": "text/plain" } });
}

async function handle({ request, env }) {
  const p = Object.fromEntries(new URL(request.url).searchParams);

  if (!env.MOOFFERS_URL_SECRET) return reply("Missing MOOFFERS_URL_SECRET", 500);
  if (p.secret !== env.MOOFFERS_URL_SECRET) return reply("Forbidden", 403);

  const userId = p.uid || "";
  const transId = p.conversion_id || "";
  const eventType = p.event_type || "";
  const reward = Number(p.reward);

  if (!userId || !transId || p.reward === undefined || !Number.isFinite(reward)) {
    return reply("Missing or invalid parameters", 400);
  }

  const coins = Math.round(Math.abs(reward));
  console.log("mooffers-postback:", { userId, transId, eventType, reward });

  const status = (p.status || "").toLowerCase();
  const isReversal = reward < 0 || /revers|chargeback|refund|reject|cancel|invalid/i.test(eventType + " " + status);

  if (isReversal) {
    const row = await env.DB.prepare(
      `SELECT id, user_id, coins_earned FROM offer_completions
       WHERE provider = 'mooffers' AND transaction_id = ? AND status = 'credited'`
    ).bind(transId).first();

    if (!row) {
      console.log("mooffers-postback: nothing to reverse", { transId });
      return reply("ok");
    }

    await env.DB.batch([
      env.DB.prepare(
        `UPDATE users
         SET coins = MAX(coins - ?, 0),
             completed_offers = MAX(completed_offers - 1, 0),
             total_earning = MAX(total_earning - ?, 0)
         WHERE id = ?
           AND EXISTS (SELECT 1 FROM offer_completions WHERE id = ? AND status = 'credited')`
      ).bind(row.coins_earned, row.coins_earned, row.user_id, row.id),
      env.DB.prepare(`UPDATE offer_completions SET status = 'chargeback' WHERE id = ?`).bind(row.id),
    ]);
    return reply("ok");
  }

  // approved ছাড়া অন্য status (যেমন pending) ক্রেডিট হবে না
  if (status && status !== "approved") return reply("ok");

  // কয়েন নেই (যেমন সার্ভে screenout), কিছু রেকর্ড হবে না
  if (coins === 0) return reply("ok");

  // দুটো কুয়েরি একই ট্রানজেকশনে চলে, তাই একই conversion দুবার ক্রেডিট হয় না।
  // ইউজার না পাওয়া গেলেও completion রেকর্ড হয়।
  const notSeen = `NOT EXISTS (SELECT 1 FROM offer_completions
                   WHERE provider = 'mooffers' AND transaction_id = ?)`;

  await env.DB.batch([
    env.DB.prepare(
      `UPDATE users
       SET coins = coins + ?,
           completed_offers = completed_offers + 1,
           total_earning = total_earning + ?
       WHERE id = ? AND ${notSeen}`
    ).bind(coins, coins, userId, transId),
    env.DB.prepare(
      `INSERT INTO offer_completions
         (provider, user_id, offer_id, transaction_id, payout, coins_earned, status, created_at)
       SELECT 'mooffers', ?, ?, ?, ?, ?, 'credited', datetime('now')
       WHERE ${notSeen}`
    ).bind(userId, p.offer_id || "", transId, Number(p.payout) || 0, coins, transId),
  ]);

  return reply("ok");
}

async function safe(context) {
  try { return await handle(context); }
  catch (err) { return reply(err.message || "Server error", 500); }
}

export const onRequestGet = safe;
