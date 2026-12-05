// functions/api/offers/adloot-postback.js
//
// Place at functions/api/offers/adloot-postback.js
// (sibling to offery-postback.js, gamwall-postback.js, ...)
//
// Receives server-to-server postbacks from AdLoot (adloot.io). AdLoot makes a
// plain HTTP GET to the Postback URL set on the app, replacing each {macro}.
// Parameter NAMES are ours to choose. This file expects:
//
//   user_id        {user_id}        earnbangla user id (the `sid` we pass when opening the wall)
//   reward         {reward}         coins to credit, ALREADY converted by the app's rate.
//                                   NEGATIVE on a chargeback.
//   transaction_id {transaction_id} unique per paid event. Multi-event offers send one
//                                   postback per event, each with its own id.
//   offer_id       {offer_id}
//   status         {status}         "completed" = credit, "chargeback" = reverse an earlier
//                                   credit for the same transaction_id
//   payout         {payout}         (optional) what the site earns, USD. Negative on chargeback.
//   offer_name     {offer_name}     (optional) logged only
//
// POSTBACK URL to paste into the AdLoot app > Postback tab (all macros are from
// AdLoot's allowed lists, so it saves without error):
//
//   https://earn-bangla.com/api/offers/adloot-postback?user_id={user_id}&reward={reward}&transaction_id={transaction_id}&offer_id={offer_id}&status={status}&payout={payout}&offer_name={offer_name}
//
// AdLoot app > Currency tab must be: Currency Name = Coins, Rate = 1000
// (1000 coins = $1, same as every other provider).
//
// SECURITY: per AdLoot's docs there is NO signature on the postback - the only
// documented control is the caller IP (162.0.225.34). We check CF-Connecting-IP.
//   - Override / extend with a comma-separated secret:
//       wrangler pages secret put ADLOOT_ALLOWED_IPS --project-name=earnbangla
//     (e.g. "162.0.225.34,1.2.3.4"). If unset, 162.0.225.34 is used.
//   - ADLOOT_SKIP_IP_CHECK=1 disables the check; temporary debugging only.
//   - The dashboard's "Postback Secret" field is not described in the postback
//     docs (no hash parameter is sent), so this file does not use it.
//
// RESPONSE: AdLoot only looks at the HTTP status (any 2xx = recorded, body not
// read); the dashboard text asks for body "1"/"0". We do both: 2xx + "1" on
// success, non-2xx + "0" on failure. A timeout (15s) or non-2xx marks the
// postback FAILED and the conversion is held until AdLoot's team re-sends it,
// so everything that is "handled" - duplicates, ignored statuses, chargebacks
// with nothing to reverse - returns 200. Only a bad caller IP (403), missing
// params (400) or a real server error (500) return non-2xx.
//
// Same behavior as offery-postback.js / PrimeWall: a completion is ALWAYS saved
// to offer_completions under whatever user_id AdLoot sent, status 'credited',
// even if no such user exists in the users table (then no user's coins change,
// but the row is still recorded - this is what offerwall approval relies on).
//
// Crediting bumps users.coins, users.completed_offers and users.total_earning
// together; a chargeback reverses all three (floored at 0) using the amounts
// stored on the ORIGINAL credited row, not the amount in the chargeback request.
// users.earnings_30d is computed live in functions/api/auth/me.js - left alone.

function respond(message, status = 200) {
  const ok = status >= 200 && status < 300;
  if (!ok) console.error("adloot-postback:", message);
  else console.log("adloot-postback:", message);
  return new Response(ok ? "1" : "0", {
    status,
    headers: { "content-type": "text/plain", "x-adloot-message": encodeURIComponent(message) },
  });
}

async function readParams(request) {
  const url = new URL(request.url);
  let params = Object.fromEntries(url.searchParams.entries());

  // AdLoot uses GET; POST is wired up defensively in case that ever changes.
  if (request.method === "POST") {
    const contentType = request.headers.get("content-type") || "";
    let bodyParams = {};
    if (contentType.includes("application/json")) {
      bodyParams = await request.json();
    } else {
      const formData = await request.formData();
      bodyParams = Object.fromEntries(formData.entries());
    }
    params = { ...params, ...bodyParams };
  }
  return params;
}

async function handlePostback(request, env) {
  // 1. Caller IP check (AdLoot has no signature; IP is their documented control)
  if (!env.ADLOOT_SKIP_IP_CHECK) {
    const allowed = (env.ADLOOT_ALLOWED_IPS || "162.0.225.34")
      .split(",").map((s) => s.trim()).filter(Boolean);
    const callerIp = request.headers.get("CF-Connecting-IP") || "";
    if (!allowed.includes(callerIp)) {
      return respond(`Forbidden IP: ${callerIp || "unknown"}`, 403);
    }
  }

  const params = await readParams(request);

  const userId = String(params.user_id || "").trim();
  const transactionId = String(params.transaction_id || "").trim();
  const offerId = String(params.offer_id || "").trim();
  const offerName = String(params.offer_name || "").trim();
  const reward = parseFloat(params.reward);
  const payout = Math.abs(parseFloat(params.payout)) || 0;
  const status = String(params.status || "").trim().toLowerCase();

  // 2. Validate required fields
  if (!userId || !transactionId || !Number.isFinite(reward)) {
    return respond("Missing or invalid parameters.", 400);
  }

  // reward is negative on a chargeback, so always work with the absolute value
  const coins = Math.round(Math.abs(reward));
  console.log("adloot-postback:", { userId, transactionId, offerId, offerName, coins, status });

  // 3. Chargeback: reverse the earlier credit for this transaction, if any
  if (status === "chargeback") {
    const existing = await env.DB.prepare(
      `SELECT id, user_id, coins_earned FROM offer_completions
       WHERE provider = 'adloot' AND transaction_id = ? AND status = 'credited'`
    ).bind(transactionId).first();

    if (!existing) {
      // Never credited, or already reversed - nothing to do, still 200.
      return respond("No matching credited transaction to reverse.");
    }

    await env.DB.batch([
      env.DB.prepare(
        `UPDATE users
         SET coins = MAX(coins - ?, 0),
             completed_offers = MAX(completed_offers - 1, 0),
             total_earning = MAX(total_earning - ?, 0)
         WHERE id = ?`
      ).bind(existing.coins_earned, existing.coins_earned, existing.user_id),
      env.DB.prepare(`UPDATE offer_completions SET status = 'chargeback' WHERE id = ?`)
        .bind(existing.id),
    ]);

    return respond("Chargeback processed.");
  }

  // Docs say "completed"; the dashboard's macro help text says "approved" or
  // "completed". Accept both as a credit.
  if (status !== "completed" && status !== "approved") {
    // Unknown status - acknowledge so AdLoot doesn't mark it failed.
    return respond(`Status "${status}" ignored (no credit).`);
  }

  // 4. Credit. Duplicate check on transaction_id (any status, so a reversed
  //    transaction can never be credited again if AdLoot re-sends it).
  const dup = await env.DB.prepare(
    `SELECT id FROM offer_completions WHERE provider = 'adloot' AND transaction_id = ?`
  ).bind(transactionId).first();

  if (dup) {
    return respond("Duplicate transaction (already processed).");
  }

  // Record + credit in one atomic batch. If the user doesn't exist the UPDATE
  // simply changes 0 rows, but the completion row is still stored.
  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO offer_completions (provider, user_id, offer_id, transaction_id, payout, coins_earned, status, created_at)
       VALUES ('adloot', ?, ?, ?, ?, ?, 'credited', datetime('now'))`
    ).bind(userId, offerId, transactionId, payout, coins),
    env.DB.prepare(
      `UPDATE users
       SET coins = coins + ?,
           completed_offers = completed_offers + 1,
           total_earning = total_earning + ?
       WHERE id = ?`
    ).bind(coins, coins, userId),
  ]);

  return respond("Reward added successfully");
}

export async function onRequestGet(context) {
  try { return await handlePostback(context.request, context.env); }
  catch (err) { return respond(err.message || "Server error", 500); }
}

export async function onRequestPost(context) {
  try { return await handlePostback(context.request, context.env); }
  catch (err) { return respond(err.message || "Server error", 500); }
}
