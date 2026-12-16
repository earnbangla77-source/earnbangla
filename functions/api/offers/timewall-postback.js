// functions/api/offers/timewall-postback.js
//
// TimeWall server-to-server postback (GET).
//
// TimeWall dashboard -> Placement -> Postback URL:
// https://earn-bangla.com/api/offers/timewall-postback?userid={userID}&txid={transactionID}&revenue={revenue}&currency={currencyAmount}&ip={ip}&type={type}&withdrawid={withdrawid}&reason={reason}&offername={offername}&offerdetail={offerdetail}&signature={signature}
//
// Signature: HMAC-SHA256(SECRET_KEY) of the URL up to "?" followed by every
// query parameter except "signature", sorted by name, as name+value.
//
// Secret (never write it in this file):
//   wrangler pages secret put TIMEWALL_SECRET_KEY --project-name=earnbangla
//   wrangler pages secret put TIMEWALL_SECRET_KEY --project-name=earnbangla --env preview
//
// The completion is always saved in offer_completions, even if the user id
// does not exist in users. Coins change only when the user exists.

// IPs shown on the TimeWall placement page
const TIMEWALL_IPS = ["18.156.132.55", "51.81.120.73", "142.111.248.18"];

function reply(body, status = 200) {
  if (status !== 200) console.error("timewall-postback:", body);
  return new Response(body, { status, headers: { "content-type": "text/plain" } });
}

// crypto.subtle.verify compares in constant time
async function validSignature(url, secret) {
  const signature = url.searchParams.get("signature") || "";
  if (!/^[0-9a-f]{64}$/.test(signature)) return false;

  const data =
    url.origin + url.pathname +
    [...url.searchParams]
      .filter(([name]) => name !== "signature")
      .sort(([x], [y]) => (x < y ? -1 : x > y ? 1 : 0))
      .map(([name, value]) => name + value)
      .join("");

  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["verify"]
  );
  const bytes = new Uint8Array(signature.match(/../g).map((h) => parseInt(h, 16)));
  return crypto.subtle.verify("HMAC", key, bytes, enc.encode(data));
}

async function handlePostback(request, env) {
  // For a manual test only: set TIMEWALL_SKIP_IP_CHECK = "1", then remove it.
  const sourceIp = request.headers.get("CF-Connecting-IP") || "";
  if (env.TIMEWALL_SKIP_IP_CHECK !== "1" && !TIMEWALL_IPS.includes(sourceIp)) {
    return reply("IP not allowed: " + sourceIp, 403);
  }

  const url = new URL(request.url);
  const params = url.searchParams;
  const userId = params.get("userid") || "";
  const transId = params.get("txid") || "";
  const revenueRaw = params.get("revenue") || "";
  const currency = parseFloat(params.get("currency"));
  const type = (params.get("type") || "").toLowerCase();
  const offerName = (params.get("offername") || "timewall").slice(0, 100);

  const secret = env.TIMEWALL_SECRET_KEY || "";
  if (!secret) return reply("Missing TIMEWALL_SECRET_KEY", 500);

  if (!userId || !transId || !revenueRaw || !Number.isFinite(currency)) {
    return reply("Missing or invalid parameters", 400);
  }

  if (!(await validSignature(url, secret))) {
    return reply("Signature doesn't match", 403);
  }

  const coins = Math.round(Math.abs(currency));
  const payout = Math.abs(parseFloat(revenueRaw)) || 0;
  console.log("timewall-postback:", {
    userId, transId, type, coins, offerName, reason: params.get("reason"),
  });

  const insert = (status) =>
    env.DB.prepare(
      `INSERT INTO offer_completions (provider, user_id, offer_id, transaction_id, payout, coins_earned, status, created_at)
       VALUES ('timewall', ?, ?, ?, ?, ?, ?, datetime('now'))`
    ).bind(userId, offerName, transId, payout, coins, status);

  const deduct = (id, amount) =>
    env.DB.prepare(
      `UPDATE users
       SET coins = MAX(coins - ?, 0),
           completed_offers = MAX(completed_offers - 1, 0),
           total_earning = MAX(total_earning - ?, 0)
       WHERE id = ?`
    ).bind(amount, amount, id);

  const rows = (
    await env.DB.prepare(
      `SELECT id, user_id, coins_earned, status FROM offer_completions
       WHERE provider = 'timewall' AND transaction_id = ?`
    ).bind(transId).all()
  ).results;

  // ---- Chargeback ----
  if (type === "chargeback") {
    if (rows.some((r) => r.status === "chargeback")) return reply("OK");

    const original = rows.find((r) => r.status === "credited");
    if (original) {
      // Same transaction id: reverse exactly what was stored
      await env.DB.batch([
        deduct(original.user_id, original.coins_earned),
        env.DB.prepare(`UPDATE offer_completions SET status = 'chargeback' WHERE id = ?`)
          .bind(original.id),
      ]);
    } else {
      // New transaction id: deduct the amount TimeWall sent
      await env.DB.batch([insert("chargeback"), deduct(userId, coins)]);
    }
    return reply("OK");
  }

  if (type !== "credit") return reply("Unknown type: " + type, 400);

  // ---- Credit ----
  if (rows.length) return reply("OK"); // already processed

  const [, update] = await env.DB.batch([
    insert("credited"),
    env.DB.prepare(
      `UPDATE users
       SET coins = coins + ?,
           completed_offers = completed_offers + 1,
           total_earning = total_earning + ?
       WHERE id = ?`
    ).bind(coins, coins, userId),
  ]);

  if (!update.meta.changes) {
    console.log("timewall-postback: no matching user, recorded anyway", { userId, transId });
  }
  return reply("OK");
}

export async function onRequestGet(context) {
  try {
    return await handlePostback(context.request, context.env);
  } catch (err) {
    return reply(err.message || "Server error", 500);
  }
}
