// functions/api/offers/cpx-postback.js
//
// CPX Research server-to-server postback (app id 36113).
//   status        "1" = credit, "2" = chargeback
//   trans_id      CPX's unique transaction id
//   user_id       earnbangla user id (the ext_user_id in the iframe link)
//   amount_local  coins (Reward Settings must be 1000 coins = $1)
//   amount_usd    USD amount (stored for reference)
//   hash          MD5(trans_id + "-" + CPX_SECURE_HASH)
//
// Secret: wrangler pages secret put CPX_SECURE_HASH --project-name=earnbangla
// Same as Offery: the row is always saved in offer_completions, even when no
// user matches; coins change only when the user exists.

const CPX_IPS = ["157.90.97.92", "2a01:4f8:d0a:30ff::2"];

function ok() {
  return new Response("ok", { status: 200, headers: { "content-type": "text/plain" } });
}

function fail(message, status = 400) {
  console.error("cpx-postback:", message);
  return new Response(message, { status, headers: { "content-type": "text/plain" } });
}

// Minimal, dependency-free MD5 (hex output). Needed because Cloudflare's
// Web Crypto API only supports SHA-1/256/384/512, not MD5, and CPX's
// postback hash is MD5-based. Verified against known test vectors.
function md5(input) {
  function rotl(x, c) { return (x << c) | (x >>> (32 - c)); }
  function toHex(num) {
    let s = "";
    for (let i = 0; i < 4; i++) s += ((num >> (i * 8)) & 0xff).toString(16).padStart(2, "0");
    return s;
  }
  const K = new Array(64);
  for (let i = 0; i < 64; i++) K[i] = Math.floor(Math.abs(Math.sin(i + 1)) * 4294967296) | 0;
  const S = [
    7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22,
    5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20,
    4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23,
    6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21,
  ];
  const utf8 = new TextEncoder().encode(input);
  const bitLen = utf8.length * 8;
  const bytes = Array.from(utf8);
  bytes.push(0x80);
  while (bytes.length % 64 !== 56) bytes.push(0);
  for (let i = 0; i < 8; i++) bytes.push(Math.floor(bitLen / Math.pow(2, i * 8)) & 0xff);

  let a0 = 0x67452301, b0 = 0xefcdab89, c0 = 0x98badcfe, d0 = 0x10325476;
  for (let chunk = 0; chunk < bytes.length; chunk += 64) {
    const M = new Array(16);
    for (let j = 0; j < 16; j++) {
      const o = chunk + j * 4;
      M[j] = bytes[o] | (bytes[o + 1] << 8) | (bytes[o + 2] << 16) | (bytes[o + 3] << 24);
    }
    let A = a0, B = b0, C = c0, D = d0;
    for (let i = 0; i < 64; i++) {
      let F, g;
      if (i < 16) { F = (B & C) | (~B & D); g = i; }
      else if (i < 32) { F = (D & B) | (~D & C); g = (5 * i + 1) % 16; }
      else if (i < 48) { F = B ^ C ^ D; g = (3 * i + 5) % 16; }
      else { F = C ^ (B | ~D); g = (7 * i) % 16; }
      F = (F + A + K[i] + M[g]) | 0;
      A = D; D = C; C = B;
      B = (B + rotl(F, S[i])) | 0;
    }
    a0 = (a0 + A) | 0; b0 = (b0 + B) | 0; c0 = (c0 + C) | 0; d0 = (d0 + D) | 0;
  }
  return toHex(a0) + toHex(b0) + toHex(c0) + toHex(d0);
}

async function handlePostback(request, env) {
  const url = new URL(request.url);
  let params = Object.fromEntries(url.searchParams.entries());
  if (request.method === "POST") {
    const type = request.headers.get("content-type") || "";
    const body = type.includes("application/json")
      ? await request.json()
      : Object.fromEntries((await request.formData()).entries());
    params = { ...params, ...body };
  }

  const ip = request.headers.get("cf-connecting-ip") || "";
  if (!CPX_IPS.includes(ip)) return fail("IP not allowed: " + ip, 403);

  const secret = env.CPX_SECURE_HASH || "";
  if (!secret) return fail("Server not configured (missing CPX_SECURE_HASH).", 500);

  const transId = String(params.trans_id || "");
  const userId = String(params.user_id || "");
  const status = String(params.status || "");
  const amount = parseFloat(params.amount_local);

  if (String(params.hash || "").toLowerCase() !== md5(transId + "-" + secret)) {
    return fail("Hash doesn't match.", 403);
  }
  if (!transId || !userId || !["1", "2"].includes(status)) {
    return fail("Missing or invalid parameters.", 400);
  }
  console.log("cpx-postback:", { userId, transId, status, amount, type: params.type });

  if (status === "2") {
    // Chargeback: reverse the stored credit, using the stored user and coins.
    const row = await env.DB.prepare(
      `SELECT id, user_id, coins_earned FROM offer_completions
       WHERE provider = 'cpx' AND transaction_id = ? AND status = 'credited'`
    ).bind(transId).first();
    if (!row) return ok();

    await env.DB.batch([
      env.DB.prepare(
        `UPDATE users
         SET coins = MAX(coins - ?1, 0),
             completed_offers = MAX(completed_offers - ?2, 0),
             total_earning = MAX(total_earning - ?1, 0)
         WHERE id = ?3 AND EXISTS
           (SELECT 1 FROM offer_completions WHERE id = ?4 AND status = 'credited')`
      ).bind(row.coins_earned, row.coins_earned > 0 ? 1 : 0, row.user_id, row.id),
      env.DB.prepare(
        `UPDATE offer_completions SET status = 'chargeback' WHERE id = ? AND status = 'credited'`
      ).bind(row.id),
    ]);
    return ok();
  }

  if (!Number.isFinite(amount)) return fail("Missing amount_local.", 400);
  const coins = Math.round(Math.abs(amount));

  // Batch = one transaction; NOT EXISTS stops a repeated trans_id crediting twice.
  await env.DB.batch([
    env.DB.prepare(
      `UPDATE users
       SET coins = coins + ?1,
           completed_offers = completed_offers + ?2,
           total_earning = total_earning + ?1
       WHERE id = ?3 AND NOT EXISTS
         (SELECT 1 FROM offer_completions WHERE provider = 'cpx' AND transaction_id = ?4)`
    ).bind(coins, coins > 0 ? 1 : 0, userId, transId),
    env.DB.prepare(
      `INSERT INTO offer_completions (provider, user_id, offer_id, transaction_id, payout, coins_earned, status, created_at)
       SELECT 'cpx', ?1, ?2, ?3, ?4, ?5, 'credited', datetime('now')
       WHERE NOT EXISTS
         (SELECT 1 FROM offer_completions WHERE provider = 'cpx' AND transaction_id = ?3)`
    ).bind(userId, String(params.offer_id || ""), transId, parseFloat(params.amount_usd) || 0, coins),
  ]);
  return ok();
}

export async function onRequestPost(context) {
  try { return await handlePostback(context.request, context.env); }
  catch (err) { return fail(err.message || "Server error", 500); }
}

export async function onRequestGet(context) {
  try { return await handlePostback(context.request, context.env); }
  catch (err) { return fail(err.message || "Server error", 500); }
}
