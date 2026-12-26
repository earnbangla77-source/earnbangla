// functions/api/offers/buckswall-postback.js
//
// BucksWall server-to-server postback.
//
// BucksWall dashboard -> Placement -> Postback URL (one single line):
//   https://earn-bangla.com/api/offers/buckswall-postback?secret=YOUR_SECRET&subid1={subid1}&currency_amount={currency_amount}&payout={payout}&offer_name={offer_name}&ip_address={ip_address}&status={status}&event_id={event_id}&event_name={event_name}
//
// Secret (BucksWall has no signature macro, so the URL carries a secret):
//   wrangler pages secret put BUCKSWALL_POSTBACK_SECRET --project-name=earnbangla
//   wrangler pages secret put BUCKSWALL_POSTBACK_SECRET --project-name=earnbangla --env preview
//
// Every approved completion is saved in offer_completions, even when the
// user id is empty or unknown. User coins change only if the user exists.
//
// BucksWall sends no transaction id, so the dedupe key is built from
// user + offer name + event id (+ IP when there is no user id).
// Limit: the same user completing the same offer/event again is not paid twice.

const CREDIT = ["approved", "completed"];
const REVERSE = ["rejected", "reversed", "chargeback", "chargedback", "declined", "cancelled"];

function reply(text, status = 200) {
  return new Response(text, { status, headers: { "content-type": "text/plain" } });
}

// An unreplaced macro such as "{event_id}" counts as empty.
function clean(value) {
  const s = String(value ?? "").trim();
  return /^\{.*\}$/.test(s) ? "" : s;
}

async function handlePostback(request, env) {
  const url = new URL(request.url);
  let params = Object.fromEntries(url.searchParams.entries());

  if (request.method === "POST") {
    const type = request.headers.get("content-type") || "";
    if (type.includes("application/json")) {
      params = { ...params, ...(await request.json()) };
    } else if (type.includes("form")) {
      params = { ...params, ...Object.fromEntries((await request.formData()).entries()) };
    }
  }

  const secret = env.BUCKSWALL_POSTBACK_SECRET || "";
  if (!secret) {
    console.error("buckswall-postback: BUCKSWALL_POSTBACK_SECRET missing");
    return reply("Server not configured", 500);
  }
  if (String(params.secret || "") !== secret) return reply("Forbidden", 403);

  const userId = clean(params.subid1);
  const offerName = clean(params.offer_name);
  const eventId = clean(params.event_id);
  const ip = clean(params.ip_address);
  const status = clean(params.status).toLowerCase();
  const payout = Math.abs(parseFloat(clean(params.payout))) || 0;
  let amount = Math.abs(parseFloat(clean(params.currency_amount)));
  if (!Number.isFinite(amount)) amount = payout * 1000; // 1000 coins = $1
  const coins = Math.round(amount);

  if (!offerName) return reply("Missing offer_name", 400);

  let transId = `buckswall-${userId}-${offerName}-${eventId || "single"}`;
  if (!userId) transId += `-${ip || "noip"}`;

  console.log("buckswall-postback:", { userId, offerName, eventId, coins, payout, status });

  if (REVERSE.includes(status)) {
    const row = await env.DB.prepare(
      `SELECT id, user_id, coins_earned FROM offer_completions
       WHERE provider = 'buckswall' AND transaction_id = ? AND status = 'credited'`
    ).bind(transId).first();

    if (!row) return reply("OK"); // nothing to reverse

    // batch() runs as one transaction, so a repeated call cannot deduct twice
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
    return reply("OK");
  }

  if (!CREDIT.includes(status)) {
    console.log("buckswall-postback: ignored status", status);
    return reply("OK");
  }

  const notSaved = `NOT EXISTS (SELECT 1 FROM offer_completions
                    WHERE provider = 'buckswall' AND transaction_id = ?)`;

  await env.DB.batch([
    env.DB.prepare(
      `UPDATE users
       SET coins = coins + ?,
           completed_offers = completed_offers + 1,
           total_earning = total_earning + ?
       WHERE id = ? AND ${notSaved}`
    ).bind(coins, coins, userId, transId),
    env.DB.prepare(
      `INSERT INTO offer_completions (provider, user_id, offer_id, transaction_id, payout, coins_earned, status, created_at)
       SELECT 'buckswall', ?, ?, ?, ?, ?, 'credited', datetime('now')
       WHERE ${notSaved}`
    ).bind(userId, offerName, transId, payout, coins, transId),
  ]);

  return reply("OK");
}

async function run(context) {
  try {
    return await handlePostback(context.request, context.env);
  } catch (err) {
    console.error("buckswall-postback:", err.message);
    return reply("Server error", 500);
  }
}

export const onRequestGet = run;
export const onRequestPost = run;
