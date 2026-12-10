// functions/api/offers/pikowall-postback.js
//
// ⚠️ Place this file at functions/api/offers/pikowall-postback.js
//    (sibling to offery-postback.js)
//
// Receives server-to-server postbacks (HTTP GET) from PikoWall when a
// conversion is approved or reversed.
//
// Postback URL to paste in PikoWall > My Placements > Global Postback URL
// (the field already prefixes https://earn-bangla.com, so paste only the path):
//
//   /api/offers/pikowall-postback?uid={user-id}&offer_id={offer-id}&offer_name={offer-name}&trx={trx-id}&payout={payout-in-dollar}&coins={reward-currency}&status={status}&ip={offer-click-ip}&key=YOUR_SECRET_KEY
//
// Params received:
//   uid         - the earnbangla user's id (same value passed as the user id
//                 into the PikoWall offerwall link)
//   offer_id    - PikoWall offer id
//   offer_name  - URL-encoded offer title (logged only)
//   trx         - unique transaction id (used for duplicate protection)
//   payout      - publisher revenue in USD (stored for reference)
//   coins       - ALREADY converted: payout x "Dollar Ratio" set on the
//                 PikoWall placement. Keep these in sync:
//                   Virtual Currency Name = Coins
//                   Dollar Ratio          = 1000.00  (1000 coins = $1, same as
//                                                     your other providers)
//   status      - "1" = approved (credit), "2" = chargeback (reverse credit)
//   ip          - click IP of the user (logged only)
//   key         - OUR OWN shared secret appended to the URL (PikoWall's docs
//                 show no signature/hash, so this is how we reject fake calls)
//
// PikoWall expects HTTP 200 and the text "OK".
//
// ⚠️ Requires env.PIKOWALL_SECRET_KEY — the same value you put after &key= in
//    the postback URL above:
//
//   wrangler pages secret put PIKOWALL_SECRET_KEY --project-name=earnbangla
//   wrangler pages secret put PIKOWALL_SECRET_KEY --project-name=earnbangla --env preview
//
// Uses the shared offer_completions table (provider, user_id, offer_id,
// transaction_id, payout, coins_earned, status, created_at) — no migration needed.
//
// Behavior matches the other providers: the completion is ALWAYS saved to
// offer_completions under whatever uid was sent, even if no matching user
// exists. Crediting bumps users.coins, users.completed_offers and
// users.total_earning; chargebacks reverse all three.

function ok() {
  return new Response("OK", { status: 200, headers: { "content-type": "text/plain" } });
}

function fail(message, status = 400) {
  console.error("pikowall-postback:", message);
  return new Response(message, { status, headers: { "content-type": "text/plain" } });
}

// Constant-time string comparison (avoid leaking the key via timing).
function safeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string") return false;
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

async function handlePostback(request, env) {
  const url = new URL(request.url);
  let params = Object.fromEntries(url.searchParams.entries());

  // PikoWall sends GET, but accept POST too just in case.
  if (request.method === "POST") {
    const contentType = request.headers.get("content-type") || "";
    let bodyParams = {};
    try {
      if (contentType.includes("application/json")) {
        bodyParams = await request.json();
      } else {
        const formData = await request.formData();
        bodyParams = Object.fromEntries(formData.entries());
      }
    } catch (_) { /* ignore body parse errors, fall back to query string */ }
    params = { ...params, ...bodyParams };
  }

  const secret = env.PIKOWALL_SECRET_KEY || "";
  if (!secret) return fail("Server not configured (missing PIKOWALL_SECRET_KEY).", 500);

  // 1. Verify our shared secret
  if (!safeEqual(String(params.key || ""), secret)) {
    return fail("Invalid key.", 403);
  }

  const userId = String(params.uid || "");
  const offerId = String(params.offer_id || "");
  const offerName = String(params.offer_name || "");
  const trxId = String(params.trx || "");
  const payout = parseFloat(params.payout) || 0;
  const reward = parseFloat(params.coins);
  const status = String(params.status || "1");
  const ip = String(params.ip || "");

  // 2. Validate required fields
  if (!userId || !trxId || !Number.isFinite(reward)) {
    return fail("Missing or invalid parameters.", 400);
  }

  const coins = Math.round(Math.abs(reward)); // coins column is INTEGER
  console.log("pikowall-postback:", { userId, trxId, offerId, offerName, coins, payout, status, ip });

  if (status === "2") {
    // ---- Chargeback: reverse a previous credit, if one exists ----
    const existing = await env.DB.prepare(
      `SELECT id, coins_earned FROM offer_completions WHERE provider = 'pikowall' AND transaction_id = ? AND status = 'credited'`
    ).bind(trxId).first();

    if (!existing) {
      // Never credited, or already reversed — still OK.
      return ok();
    }

    await env.DB.prepare(
      `UPDATE users
       SET coins = MAX(coins - ?, 0),
           completed_offers = MAX(completed_offers - 1, 0),
           total_earning = MAX(total_earning - ?, 0)
       WHERE id = ?`
    ).bind(existing.coins_earned, existing.coins_earned, userId).run();

    await env.DB.prepare(`UPDATE offer_completions SET status = 'chargeback' WHERE id = ?`)
      .bind(existing.id).run();

    return ok();
  }

  // ---- Credit (status "1") ----
  const dup = await env.DB.prepare(
    `SELECT id FROM offer_completions WHERE provider = 'pikowall' AND transaction_id = ?`
  ).bind(trxId).first();

  if (dup) {
    return ok(); // already processed — idempotent, don't double-credit
  }

  const update = await env.DB.prepare(
    `UPDATE users
     SET coins = coins + ?,
         completed_offers = completed_offers + 1,
         total_earning = total_earning + ?
     WHERE id = ?`
  ).bind(coins, coins, userId).run();

  const matched = update.success && update.meta.changes > 0;
  if (!matched) {
    console.log("pikowall-postback: no matching user, recorded anyway", { userId, trxId });
  }

  // Always record the completion, even if the user wasn't found.
  await env.DB.prepare(
    `INSERT INTO offer_completions (provider, user_id, offer_id, transaction_id, payout, coins_earned, status, created_at)
     VALUES ('pikowall', ?, ?, ?, ?, ?, 'credited', datetime('now'))`
  ).bind(userId, offerId, trxId, payout, coins).run();

  return ok();
}

export async function onRequestGet(context) {
  try { return await handlePostback(context.request, context.env); }
  catch (err) { return fail(err.message || "Server error", 500); }
}

export async function onRequestPost(context) {
  try { return await handlePostback(context.request, context.env); }
  catch (err) { return fail(err.message || "Server error", 500); }
}
