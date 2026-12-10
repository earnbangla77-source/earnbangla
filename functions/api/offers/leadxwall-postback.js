// functions/api/offers/leadxwall-postback.js
//
// ⚠️ Place this file at functions/api/offers/leadxwall-postback.js
//    (sibling to pikowall-postback.js / offery-postback.js)
//
// Receives server-to-server postbacks (HTTP GET) from LeadXWall when a
// conversion is approved or reversed.
//
// Postback URL to paste in LeadXWall > Placements > Postback URL:
//
//   https://earn-bangla.com/api/offers/leadxwall-postback?click_id={click_id}&transaction_id={transaction_id}&payout={payout}&status={status}&offer_id={offer_id}&user_id={user_id}&key=YOUR_SECRET_KEY
//
// Params:
//   click_id        - LeadXWall click id
//   transaction_id  - unique transaction id (duplicate protection). If it
//                     isn't sent, click_id is used instead.
//   payout          - payout in USD
//   status          - approved / chargeback (see the status lists below)
//   offer_id        - offer id (stored for reference)
//   user_id         - OUR user's id (the value we pass as user_id in the
//                     iframe URL). ⚠️ LeadXWall's docs don't list a user_id
//                     macro — test it with LeadXWall's Postback Tester. If
//                     the literal text "{user_id}" arrives, the macro isn't
//                     supported and we have to find another way to map
//                     click_id -> user.
//   key             - OUR OWN shared secret appended to the URL (LeadXWall has
//                     no signature), so we can reject fake calls.
//
// LeadXWall expects HTTP 200 + "OK".
//
// ⚠️ Requires env.LEADXWALL_SECRET_KEY (same value as &key= above):
//   wrangler pages secret put LEADXWALL_SECRET_KEY --project-name=earnbangla
//   wrangler pages secret put LEADXWALL_SECRET_KEY --project-name=earnbangla --env preview
//
// Uses the shared offer_completions table — no migration needed. Same
// behavior as the other providers: the completion is ALWAYS saved even if no
// matching user exists; credit bumps users.coins / completed_offers /
// total_earning, chargeback reverses all three.

// 1000 coins = $1.00 (same rate as the other providers).
const COINS_PER_USD = 1000;

const CREDIT_STATUSES = ["1", "approved", "approve", "completed", "complete", "credited", "success", "conversion"];
const REVERSE_STATUSES = ["2", "chargeback", "reversed", "reversal", "rejected", "reject", "declined", "refunded"];

function ok() {
  return new Response("OK", { status: 200, headers: { "content-type": "text/plain" } });
}

function fail(message, status = 400) {
  console.error("leadxwall-postback:", message);
  return new Response(message, { status, headers: { "content-type": "text/plain" } });
}

function safeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string") return false;
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

// A macro that was never replaced arrives as literal "{user_id}" — treat as empty.
function clean(v) {
  const s = String(v ?? "").trim();
  return /^\{.*\}$/.test(s) ? "" : s;
}

async function handlePostback(request, env) {
  const url = new URL(request.url);
  let params = Object.fromEntries(url.searchParams.entries());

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
    } catch (_) { /* fall back to query string */ }
    params = { ...params, ...bodyParams };
  }

  const secret = env.LEADXWALL_SECRET_KEY || "";
  if (!secret) return fail("Server not configured (missing LEADXWALL_SECRET_KEY).", 500);

  // 1. Verify our shared secret
  if (!safeEqual(String(params.key || ""), secret)) {
    return fail("Invalid key.", 403);
  }

  const clickId = clean(params.click_id);
  const transId = clean(params.transaction_id) || clickId;
  const offerId = clean(params.offer_id);
  const userId = clean(params.user_id) || clean(params.uid) || clean(params.sub_id);
  const payout = parseFloat(clean(params.payout)) || 0;
  const status = clean(params.status).toLowerCase() || "1";

  console.log("leadxwall-postback: raw", JSON.stringify({ ...params, key: "***" }));

  // 2. Validate required fields
  if (!transId) return fail("Missing click_id / transaction_id.", 400);
  if (!userId) return fail("Missing user_id (is the {user_id} macro supported?).", 400);

  const coins = Math.round(Math.abs(payout) * COINS_PER_USD);

  if (REVERSE_STATUSES.includes(status)) {
    // ---- Chargeback: reverse a previous credit, if one exists ----
    const existing = await env.DB.prepare(
      `SELECT id, user_id, coins_earned FROM offer_completions WHERE provider = 'leadxwall' AND transaction_id = ? AND status = 'credited'`
    ).bind(transId).first();

    if (!existing) return ok(); // never credited or already reversed

    await env.DB.prepare(
      `UPDATE users
       SET coins = MAX(coins - ?, 0),
           completed_offers = MAX(completed_offers - 1, 0),
           total_earning = MAX(total_earning - ?, 0)
       WHERE id = ?`
    ).bind(existing.coins_earned, existing.coins_earned, existing.user_id).run();

    await env.DB.prepare(`UPDATE offer_completions SET status = 'chargeback' WHERE id = ?`)
      .bind(existing.id).run();

    return ok();
  }

  if (!CREDIT_STATUSES.includes(status)) {
    return fail("Unknown status: " + status, 400);
  }

  // ---- Credit ----
  const dup = await env.DB.prepare(
    `SELECT id FROM offer_completions WHERE provider = 'leadxwall' AND transaction_id = ?`
  ).bind(transId).first();

  if (dup) return ok(); // already processed — don't double-credit

  const update = await env.DB.prepare(
    `UPDATE users
     SET coins = coins + ?,
         completed_offers = completed_offers + 1,
         total_earning = total_earning + ?
     WHERE id = ?`
  ).bind(coins, coins, userId).run();

  const matched = update.success && update.meta.changes > 0;
  if (!matched) {
    console.log("leadxwall-postback: no matching user, recorded anyway", { userId, transId });
  }

  // Always record the completion, even if the user wasn't found.
  await env.DB.prepare(
    `INSERT INTO offer_completions (provider, user_id, offer_id, transaction_id, payout, coins_earned, status, created_at)
     VALUES ('leadxwall', ?, ?, ?, ?, ?, 'credited', datetime('now'))`
  ).bind(userId, offerId, transId, payout, coins).run();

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
