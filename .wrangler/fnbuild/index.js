var __defProp = Object.defineProperty;
var __name = (target, value) => __defProp(target, "name", { value, configurable: true });

// api/admin/activity-log.js
var TZ = "+6 hours";
var PAGE = 50;
var RANGES = {
  "24h": "oc.created_at >= datetime('now','-24 hours')",
  "today": `date(oc.created_at,'${TZ}') = date('now','${TZ}')`,
  "yesterday": `date(oc.created_at,'${TZ}') = date('now','${TZ}','-1 day')`,
  "7d": "oc.created_at >= datetime('now','-7 days')",
  "month": `strftime('%Y-%m',oc.created_at,'${TZ}') = strftime('%Y-%m','now','${TZ}')`
};
var json = /* @__PURE__ */ __name((obj, status = 200) => new Response(JSON.stringify(obj), {
  status,
  headers: { "Content-Type": "application/json", "Cache-Control": "no-store" }
}), "json");
async function onRequestGet({ request, env }) {
  try {
    const me = await fetch(new URL("/api/admin/me", request.url), {
      headers: { cookie: request.headers.get("cookie") || "" }
    });
    if (!me.ok) return json({ error: "Unauthorized" }, 401);
  } catch (e) {
    return json({ error: "Auth check failed" }, 401);
  }
  const url = new URL(request.url);
  const range = RANGES[url.searchParams.get("range")] ? url.searchParams.get("range") : "today";
  const provider = (url.searchParams.get("provider") || "").trim();
  const q = (url.searchParams.get("q") || "").trim();
  const page = Math.max(1, parseInt(url.searchParams.get("page") || "1", 10) || 1);
  const nameCandidates = ["oc.offer_name", "oc.offer_id", "NULL"];
  let lastErr = null;
  for (const nameExpr of nameCandidates) {
    try {
      const base = "oc.status = 'credited' AND oc.coins_earned > 0";
      const stat = /* @__PURE__ */ __name((cond) => env.DB.prepare(
        `SELECT COALESCE(SUM(oc.coins_earned),0) AS coins, COUNT(*) AS cnt,
                  COUNT(DISTINCT oc.user_id) AS users,
                  MAX(CAST(strftime('%s',oc.created_at) AS INTEGER)) AS last_ts
             FROM offer_completions oc WHERE ${base} AND ${cond}`
      ), "stat");
      let where = `${base} AND ${RANGES[range]}`;
      const binds = [];
      if (provider) {
        where += " AND oc.provider = ?";
        binds.push(provider);
      }
      if (q) {
        where += ` AND (u.username LIKE ? OR oc.user_id LIKE ? OR ${nameExpr} LIKE ?)`;
        const like = `%${q}%`;
        binds.push(like, like, like);
      }
      const [h24, today, yesterday, month, hourly, provs, tot, list, lastAny] = await env.DB.batch([
        stat(RANGES["24h"]),
        stat(RANGES["today"]),
        stat(RANGES["yesterday"]),
        stat(RANGES["month"]),
        env.DB.prepare(
          `SELECT strftime('%Y-%m-%d %H',oc.created_at,'${TZ}') AS h,
                  SUM(oc.coins_earned) AS coins, COUNT(*) AS cnt
             FROM offer_completions oc
            WHERE ${base} AND ${RANGES["today"]} GROUP BY h`
        ),
        env.DB.prepare(
          `SELECT DISTINCT provider FROM offer_completions oc WHERE ${base} AND ${RANGES["month"]} ORDER BY provider`
        ),
        env.DB.prepare(
          `SELECT COALESCE(SUM(oc.coins_earned),0) AS coins, COUNT(*) AS cnt
             FROM offer_completions oc LEFT JOIN users u ON u.id = oc.user_id WHERE ${where}`
        ).bind(...binds),
        env.DB.prepare(
          `SELECT oc.id AS id, ${nameExpr} AS offer, oc.provider AS provider,
                  COALESCE(u.username, oc.user_id) AS username, oc.coins_earned AS coins,
                  strftime('%d/%m/%Y',oc.created_at,'${TZ}') AS d,
                  strftime('%H:%M:%S',oc.created_at,'${TZ}') AS t,
                  CAST(strftime('%s',oc.created_at) AS INTEGER) AS ts
             FROM offer_completions oc LEFT JOIN users u ON u.id = oc.user_id
            WHERE ${where} ORDER BY oc.id DESC LIMIT ? OFFSET ?`
        ).bind(...binds, PAGE + 1, (page - 1) * PAGE),
        // সবচেয়ে শেষ ইনকাম (যেকোনো দিনের) — "শেষ ইনকাম" দেখানোর জন্য
        env.DB.prepare(
          `SELECT MAX(CAST(strftime('%s',oc.created_at) AS INTEGER)) AS last_ts
             FROM offer_completions oc WHERE ${base}`
        )
      ]);
      const map = {};
      (hourly.results || []).forEach((r) => map[r.h] = r);
      const now = Date.now() + 6 * 3600 * 1e3;
      const buckets = [];
      const bd = new Date(now);
      const dayStr = bd.toISOString().slice(0, 10);
      for (let h = 0; h <= bd.getUTCHours(); h++) {
        const key = dayStr + " " + String(h).padStart(2, "0");
        const r = map[key];
        buckets.push({ hour: h, coins: r ? Math.round(r.coins) : 0, count: r ? r.cnt : 0 });
      }
      const fix = /* @__PURE__ */ __name((r) => ({
        coins: Math.round(r.results[0].coins),
        count: r.results[0].cnt,
        users: r.results[0].users,
        lastTs: r.results[0].last_ts || null
      }), "fix");
      const rows = list.results || [];
      return json({
        nowTs: Math.floor(Date.now() / 1e3),
        summary: {
          h24: fix(h24),
          today: fix(today),
          yesterday: fix(yesterday),
          month: fix(month),
          lastTs: lastAny.results[0] && lastAny.results[0].last_ts || null
        },
        hourlyToday: buckets,
        providers: (provs.results || []).map((r) => r.provider),
        range: { coins: Math.round(tot.results[0].coins), count: tot.results[0].cnt },
        hasMore: rows.length > PAGE,
        list: rows.slice(0, PAGE).map((r) => ({
          id: r.id,
          offer: r.offer,
          provider: r.provider,
          username: String(r.username || "User"),
          coins: Math.round(r.coins),
          date: r.d,
          time: r.t,
          ts: r.ts
        }))
      });
    } catch (e) {
      lastErr = e;
      if (!/no such column/i.test(String(e && e.message || e))) break;
    }
  }
  console.log("activity-log error", lastErr && lastErr.message);
  return json({ error: String(lastErr && lastErr.message || lastErr) }, 500);
}
__name(onRequestGet, "onRequestGet");

// _lib/auth.js
var SESSION_COOKIE = "eb_session";
var SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1e3;
var PBKDF2_ITERATIONS = 1e5;
function newId() {
  return crypto.randomUUID().replace(/-/g, "");
}
__name(newId, "newId");
function toHex(buf) {
  return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, "0")).join("");
}
__name(toHex, "toHex");
function fromHex(hex) {
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < bytes.length; i++) {
    bytes[i] = parseInt(hex.substr(i * 2, 2), 16);
  }
  return bytes;
}
__name(fromHex, "fromHex");
async function pbkdf2(password, saltBytes, iterations = PBKDF2_ITERATIONS) {
  const enc2 = new TextEncoder();
  const keyMaterial = await crypto.subtle.importKey(
    "raw",
    enc2.encode(password),
    { name: "PBKDF2" },
    false,
    ["deriveBits"]
  );
  const bits = await crypto.subtle.deriveBits(
    {
      name: "PBKDF2",
      salt: saltBytes,
      iterations,
      hash: "SHA-256"
    },
    keyMaterial,
    256
  );
  return toHex(bits);
}
__name(pbkdf2, "pbkdf2");
async function hashPassword(password) {
  const saltBytes = crypto.getRandomValues(new Uint8Array(16));
  const salt = toHex(saltBytes);
  const hash = await pbkdf2(password, saltBytes);
  return { hash, salt };
}
__name(hashPassword, "hashPassword");
async function verifyPassword(password, salt, expectedHash) {
  const hash = await pbkdf2(password, fromHex(salt));
  if (hash.length !== expectedHash.length) return false;
  let diff = 0;
  for (let i = 0; i < hash.length; i++) {
    diff |= hash.charCodeAt(i) ^ expectedHash.charCodeAt(i);
  }
  return diff === 0;
}
__name(verifyPassword, "verifyPassword");
function parseCookies(request) {
  const header = request.headers.get("Cookie") || "";
  const out = {};
  header.split(";").forEach((pair) => {
    const idx = pair.indexOf("=");
    if (idx === -1) return;
    const key = pair.slice(0, idx).trim();
    const val = pair.slice(idx + 1).trim();
    if (key) out[key] = decodeURIComponent(val);
  });
  return out;
}
__name(parseCookies, "parseCookies");
function sessionCookieHeader(sessionId, expiresAt) {
  const expires = new Date(expiresAt).toUTCString();
  return `${SESSION_COOKIE}=${sessionId}; Path=/; Expires=${expires}; HttpOnly; Secure; SameSite=Lax`;
}
__name(sessionCookieHeader, "sessionCookieHeader");
function clearSessionCookieHeader() {
  return `${SESSION_COOKIE}=; Path=/; Expires=Thu, 01 Jan 1970 00:00:00 GMT; HttpOnly; Secure; SameSite=Lax`;
}
__name(clearSessionCookieHeader, "clearSessionCookieHeader");
async function createSession(db, userId) {
  const id = newId();
  const now = Date.now();
  const expiresAt = now + SESSION_TTL_MS;
  await db.prepare(
    "INSERT INTO sessions (id, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)"
  ).bind(id, userId, now, expiresAt).run();
  return { id, expiresAt };
}
__name(createSession, "createSession");
async function deleteSession(db, sessionId) {
  if (!sessionId) return;
  await db.prepare("DELETE FROM sessions WHERE id = ?").bind(sessionId).run();
}
__name(deleteSession, "deleteSession");
async function getUserFromRequest(request, db) {
  const cookies = parseCookies(request);
  const sessionId = cookies[SESSION_COOKIE];
  if (!sessionId) return null;
  const session = await db.prepare("SELECT * FROM sessions WHERE id = ?").bind(sessionId).first();
  if (!session) return null;
  if (session.expires_at < Date.now()) {
    await deleteSession(db, sessionId);
    return null;
  }
  const user = await db.prepare("SELECT * FROM users WHERE id = ?").bind(session.user_id).first();
  return user || null;
}
__name(getUserFromRequest, "getUserFromRequest");
function publicUser(row) {
  return {
    id: row.id,
    username: row.username,
    email: row.email,
    avatar: row.avatar,
    level: row.level,
    isPrivate: !!row.is_private,
    emailVerified: !!row.email_verified,
    completedOffers: row.completed_offers,
    usersReferred: row.users_referred,
    totalEarning: row.total_earning,
    earnings30d: row.earnings_30d,
    coins: row.coins,
    createdAt: row.created_at
  };
}
__name(publicUser, "publicUser");
function json2(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json", ...extraHeaders }
  });
}
__name(json2, "json");
function errorJson(message, status = 400) {
  return json2({ error: message }, status);
}
__name(errorJson, "errorJson");
function isValidEmail(email) {
  return typeof email === "string" && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}
__name(isValidEmail, "isValidEmail");
function normalizeEmail(email) {
  return typeof email === "string" ? email.trim().toLowerCase() : "";
}
__name(normalizeEmail, "normalizeEmail");

// api/admin/dashboard-stats.js
var COINS_PER_DOLLAR = 1e3;
async function onRequestGet2({ env }) {
  try {
    const db = env.DB;
    const pendingRow = await db.prepare(
      "SELECT COALESCE(SUM(coins_used), 0) AS coins, COUNT(*) AS cnt FROM withdrawals WHERE status = 'pending'"
    ).first();
    const totalUsersRow = await db.prepare("SELECT COUNT(*) AS cnt FROM users").first();
    const paidOutRow = await db.prepare(
      "SELECT COALESCE(SUM(amount_usd), 0) AS total FROM withdrawals WHERE status = 'completed'"
    ).first();
    const topEarnerRow = await db.prepare(
      "SELECT username, total_earning FROM users ORDER BY total_earning DESC LIMIT 1"
    ).first();
    const { results: recentRows } = await db.prepare(
      `SELECT w.id, w.method, w.address, w.amount_usd, w.coins_used, w.status, w.created_at,
                u.username, u.email
         FROM withdrawals w
         JOIN users u ON w.user_id = u.id
         ORDER BY w.created_at DESC
         LIMIT 10`
    ).all();
    const recentWithdrawals = recentRows.map((row) => ({
      id: row.id,
      username: row.username,
      email: row.email,
      method: row.method,
      address: row.address,
      amountUsd: row.amount_usd,
      coinsUsed: row.coins_used,
      status: row.status,
      createdAt: row.created_at
    }));
    return json2({
      pendingPayoutUsd: pendingRow.coins / COINS_PER_DOLLAR,
      pendingCount: pendingRow.cnt,
      totalUsers: totalUsersRow.cnt,
      totalPaidOutUsd: paidOutRow.total,
      topEarner: topEarnerRow ? { username: topEarnerRow.username, totalEarning: topEarnerRow.total_earning } : null,
      recentWithdrawals
    });
  } catch (err) {
    console.error("admin/dashboard-stats GET error:", err);
    return errorJson("Server error: " + (err && err.message ? err.message : String(err)), 500);
  }
}
__name(onRequestGet2, "onRequestGet");

// _lib/admin-auth.js
var enc = new TextEncoder();
var ADMIN_EMAIL = "support@earn-bangla.com";
var COOKIE_NAME = "admin_session";
var SESSION_SECONDS = 60 * 60 * 24;
async function hmacHex(key, msg) {
  const k = await crypto.subtle.importKey(
    "raw",
    enc.encode(key),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sig = await crypto.subtle.sign("HMAC", k, enc.encode(msg));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
__name(hmacHex, "hmacHex");
function safeEqual(a, b) {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}
__name(safeEqual, "safeEqual");
function getCookie(request, name) {
  const header = request.headers.get("Cookie") || "";
  for (const part of header.split(";")) {
    const i = part.indexOf("=");
    if (i === -1) continue;
    if (part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return "";
}
__name(getCookie, "getCookie");
function json3(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...extraHeaders }
  });
}
__name(json3, "json");
async function checkPassword(env, input) {
  const secret = String(env.ADMIN_PASSWORD || "");
  if (!secret) return false;
  const a = await hmacHex("admin-pw-check", String(input || ""));
  const b = await hmacHex("admin-pw-check", secret);
  return safeEqual(a, b);
}
__name(checkPassword, "checkPassword");
async function makeToken(env) {
  const exp = Math.floor(Date.now() / 1e3) + SESSION_SECONDS;
  const sig = await hmacHex(String(env.ADMIN_PASSWORD), "admin|" + exp);
  return exp + "." + sig;
}
__name(makeToken, "makeToken");
function sessionCookie(token, maxAge = SESSION_SECONDS) {
  return `${COOKIE_NAME}=${token}; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=${maxAge}`;
}
__name(sessionCookie, "sessionCookie");
async function isAdmin(request, env) {
  if (!env.ADMIN_PASSWORD) return false;
  const token = getCookie(request, COOKIE_NAME);
  if (!token) return false;
  const [expStr, sig] = token.split(".");
  const exp = parseInt(expStr, 10);
  if (!exp || !sig || exp < Math.floor(Date.now() / 1e3)) return false;
  const expected = await hmacHex(String(env.ADMIN_PASSWORD), "admin|" + exp);
  return safeEqual(sig, expected);
}
__name(isAdmin, "isAdmin");

// api/admin/login.js
async function onRequestPost(context) {
  const { request, env } = context;
  try {
    if (!env.ADMIN_PASSWORD) {
      return json3({ error: "ADMIN_PASSWORD is not set in Cloudflare variables." }, 500);
    }
    let body = {};
    try {
      body = await request.json();
    } catch (e) {
    }
    const email = String(body.email || "").trim().toLowerCase();
    const okPass = await checkPassword(env, body.password);
    const okEmail = email === ADMIN_EMAIL;
    if (!(okPass && okEmail)) {
      await new Promise((r) => setTimeout(r, 1e3));
      return json3({ error: "Wrong email or password." }, 401);
    }
    const token = await makeToken(env);
    return json3({ ok: true }, 200, { "Set-Cookie": sessionCookie(token) });
  } catch (e) {
    console.log("admin login error", e && e.message);
    return json3({ error: "Server error." }, 500);
  }
}
__name(onRequestPost, "onRequestPost");

// api/admin/logout.js
async function onRequestPost2() {
  return json3({ ok: true }, 200, { "Set-Cookie": sessionCookie("", 0) });
}
__name(onRequestPost2, "onRequestPost");

// api/admin/me.js
async function onRequestGet3(context) {
  if (await isAdmin(context.request, context.env)) return json3({ ok: true, email: ADMIN_EMAIL });
  return json3({ error: "Unauthorized" }, 401);
}
__name(onRequestGet3, "onRequestGet");

// api/admin/users.js
async function onRequestGet4({ request, env }) {
  try {
    const db = env.DB;
    const url = new URL(request.url);
    const search = (url.searchParams.get("search") || "").trim();
    const limit = Math.min(Math.max(parseInt(url.searchParams.get("limit") || "25", 10) || 25, 1), 100);
    const offset = Math.max(parseInt(url.searchParams.get("offset") || "0", 10) || 0, 0);
    let where = "";
    const binds = [];
    if (search) {
      where = "WHERE (email LIKE ? OR username LIKE ?)";
      const like = `%${search}%`;
      binds.push(like, like);
    }
    const countRow = await db.prepare(`SELECT COUNT(*) AS cnt FROM users ${where}`).bind(...binds).first();
    const { results } = await db.prepare(`SELECT * FROM users ${where} ORDER BY created_at DESC LIMIT ? OFFSET ?`).bind(...binds, limit, offset).all();
    const users = results.map(publicUser);
    return json2({ users, total: countRow.cnt, limit, offset });
  } catch (err) {
    console.error("admin/users GET error:", err);
    return errorJson("Server error: " + (err && err.message ? err.message : String(err)), 500);
  }
}
__name(onRequestGet4, "onRequestGet");

// api/admin/withdrawals.js
var VALID_STATUSES = ["pending", "completed", "rejected"];
async function onRequestGet5({ request, env }) {
  try {
    const db = env.DB;
    const url = new URL(request.url);
    const statusParam = (url.searchParams.get("status") || "all").toLowerCase();
    const search = (url.searchParams.get("search") || "").trim();
    const limit = Math.min(Math.max(parseInt(url.searchParams.get("limit") || "100", 10) || 100, 1), 200);
    let where = "";
    const binds = [];
    if (statusParam !== "all") {
      if (!VALID_STATUSES.includes(statusParam)) {
        return errorJson("Invalid status filter.");
      }
      where += " AND w.status = ?";
      binds.push(statusParam);
    }
    if (search) {
      where += " AND (u.email LIKE ? OR u.username LIKE ?)";
      const like = `%${search}%`;
      binds.push(like, like);
    }
    const query = `
      SELECT w.id, w.user_id, w.method, w.address, w.amount_usd, w.coins_used, w.status,
             w.created_at, w.updated_at,
             u.username, u.email
      FROM withdrawals w
      JOIN users u ON w.user_id = u.id
      WHERE 1=1 ${where}
      ORDER BY w.created_at DESC
      LIMIT ?
    `;
    binds.push(limit);
    const { results } = await db.prepare(query).bind(...binds).all();
    const withdrawals = results.map((row) => ({
      id: row.id,
      userId: row.user_id,
      username: row.username,
      email: row.email,
      method: row.method,
      address: row.address,
      amountUsd: row.amount_usd,
      coinsUsed: row.coins_used,
      status: row.status,
      createdAt: row.created_at,
      updatedAt: row.updated_at || null
    }));
    return json2({ withdrawals });
  } catch (err) {
    console.error("admin/withdrawals GET error:", err);
    return errorJson("Server error: " + (err && err.message ? err.message : String(err)), 500);
  }
}
__name(onRequestGet5, "onRequestGet");

// api/admin/withdrawals-update.js
var VALID_STATUSES2 = ["completed", "rejected"];
async function onRequestPost3({ request, env }) {
  try {
    const db = env.DB;
    let body;
    try {
      body = await request.json();
    } catch {
      return errorJson("Invalid request body.");
    }
    const { id, status } = body;
    if (typeof id !== "string" || !id) {
      return errorJson("Missing withdrawal id.");
    }
    if (!VALID_STATUSES2.includes(status)) {
      return errorJson("Invalid status \u2014 must be 'completed' or 'rejected'.");
    }
    const withdrawal = await db.prepare("SELECT * FROM withdrawals WHERE id = ?").bind(id).first();
    if (!withdrawal) {
      return errorJson("Withdrawal request not found.", 404);
    }
    if (withdrawal.status !== "pending") {
      return errorJson(`This request is already ${withdrawal.status}.`);
    }
    const now = Date.now();
    if (status === "rejected") {
      await db.prepare("UPDATE users SET coins = coins + ? WHERE id = ?").bind(withdrawal.coins_used, withdrawal.user_id).run();
    }
    const updateResult = await db.prepare(
      "UPDATE withdrawals SET status = ?, updated_at = ? WHERE id = ? AND status = 'pending'"
    ).bind(status, now, id).run();
    if (!updateResult.meta || updateResult.meta.changes === 0) {
      return errorJson("This request was already updated by someone else. Please refresh.");
    }
    const userRow = await db.prepare("SELECT username, email FROM users WHERE id = ?").bind(withdrawal.user_id).first();
    return json2({
      withdrawal: {
        id: withdrawal.id,
        userId: withdrawal.user_id,
        username: userRow ? userRow.username : null,
        email: userRow ? userRow.email : null,
        method: withdrawal.method,
        address: withdrawal.address,
        amountUsd: withdrawal.amount_usd,
        coinsUsed: withdrawal.coins_used,
        status,
        createdAt: withdrawal.created_at,
        updatedAt: now
      }
    });
  } catch (err) {
    console.error("admin/withdrawals-update POST error:", err);
    return errorJson("Server error: " + (err && err.message ? err.message : String(err)), 500);
  }
}
__name(onRequestPost3, "onRequestPost");

// _lib/email.js
async function sendEmail(env, { to, subject, html }) {
  const apiKey = env.RESEND_API_KEY;
  if (!apiKey) {
    throw new Error("RESEND_API_KEY is not configured.");
  }
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({
      from: env.RESEND_FROM_EMAIL || "earnbangla <support@earn-bangla.com>",
      to,
      subject,
      html
    })
  });
  if (!res.ok) {
    const errBody = await res.text().catch(() => "");
    throw new Error(`Resend API error (${res.status}): ${errBody}`);
  }
  return res.json();
}
__name(sendEmail, "sendEmail");
function otpEmailHtml(otp) {
  return `<div style="font-family:Arial,Helvetica,sans-serif;background:#0A0A0F;padding:32px 0;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:420px;margin:0 auto;background:#14141F;border-radius:16px;overflow:hidden;">
    <tr>
      <td style="padding:28px 28px 8px;text-align:center;">
        <div style="font-family:Arial,Helvetica,sans-serif;font-weight:800;font-size:20px;color:#F4F4F8;">
          earn<span style="color:#FF7A1A;">bangla</span>
        </div>
      </td>
    </tr>
    <tr>
      <td style="padding:8px 28px 4px;text-align:center;">
        <p style="color:#9A9AAD;font-size:14px;margin:0 0 20px;">Use this code to reset your password. It expires in 10 minutes.</p>
        <div style="display:inline-block;background:#0A0A0F;border:1px solid #232333;border-radius:12px;padding:16px 28px;">
          <span style="font-family:Arial,Helvetica,sans-serif;font-size:32px;font-weight:800;letter-spacing:8px;color:#FF7A1A;">${otp}</span>
        </div>
      </td>
    </tr>
    <tr>
      <td style="padding:20px 28px 28px;text-align:center;">
        <p style="color:#67677A;font-size:12px;margin:0;">If you didn't request this, you can safely ignore this email \u2014 your password won't change.</p>
      </td>
    </tr>
  </table>
</div>`;
}
__name(otpEmailHtml, "otpEmailHtml");

// api/auth/forgot-password.js
var OTP_MAX_PER_WINDOW = 2;
var OTP_WINDOW_MS = 24 * 60 * 60 * 1e3;
var OTP_EXPIRY_MS = 10 * 60 * 1e3;
var GENERIC_SUCCESS = { message: "If that email exists, we've sent a code." };
function generateOtp() {
  const arr = new Uint32Array(1);
  crypto.getRandomValues(arr);
  const num = 1e5 + arr[0] % 9e5;
  return String(num);
}
__name(generateOtp, "generateOtp");
async function onRequestPost4({ request, env }) {
  const db = env.DB;
  let body;
  try {
    body = await request.json();
  } catch {
    return errorJson("Invalid request body.");
  }
  const email = normalizeEmail(body.email);
  if (!email) {
    return errorJson("Please enter your email address.");
  }
  const user = await db.prepare("SELECT id FROM users WHERE email = ?").bind(email).first();
  if (!user) {
    return json2(GENERIC_SUCCESS);
  }
  const windowStart = Date.now() - OTP_WINDOW_MS;
  const row = await db.prepare("SELECT COUNT(*) as count FROM password_resets WHERE user_id = ? AND created_at >= ?").bind(user.id, windowStart).first();
  if ((row?.count || 0) >= OTP_MAX_PER_WINDOW) {
    return errorJson(
      "You've reached the OTP request limit. Please try again in a few hours.",
      429
    );
  }
  await db.prepare("UPDATE password_resets SET used = 1 WHERE user_id = ? AND used = 0").bind(user.id).run();
  const otp = generateOtp();
  const { hash, salt } = await hashPassword(otp);
  const now = Date.now();
  await db.prepare(
    `INSERT INTO password_resets (id, user_id, otp_hash, otp_salt, created_at, expires_at, used)
       VALUES (?, ?, ?, ?, ?, ?, 0)`
  ).bind(newId(), user.id, hash, salt, now, now + OTP_EXPIRY_MS).run();
  try {
    await sendEmail(env, {
      to: email,
      subject: "Your earnbangla verification code",
      html: otpEmailHtml(otp)
    });
  } catch (ex) {
    return errorJson("Could not send the code right now. Please try again shortly.", 502);
  }
  return json2(GENERIC_SUCCESS);
}
__name(onRequestPost4, "onRequestPost");

// api/auth/login.js
async function onRequestPost5({ request, env }) {
  const db = env.DB;
  let body;
  try {
    body = await request.json();
  } catch {
    return errorJson("Invalid request body.");
  }
  const email = (body.email || "").trim().toLowerCase();
  const password = body.password || "";
  if (!email || !password) {
    return errorJson("Please enter your email and password.");
  }
  const user = await db.prepare("SELECT * FROM users WHERE email = ?").bind(email).first();
  if (!user) {
    return errorJson("Invalid email or password.", 401);
  }
  const ok10 = await verifyPassword(password, user.salt, user.password_hash);
  if (!ok10) {
    return errorJson("Invalid email or password.", 401);
  }
  const { id: sessionId, expiresAt } = await createSession(db, user.id);
  return json2(
    { user: publicUser(user) },
    200,
    { "Set-Cookie": sessionCookieHeader(sessionId, expiresAt) }
  );
}
__name(onRequestPost5, "onRequestPost");

// api/auth/logout.js
async function onRequestPost6({ request, env }) {
  const db = env.DB;
  const cookies = parseCookies(request);
  const sessionId = cookies[SESSION_COOKIE];
  if (sessionId) {
    await deleteSession(db, sessionId);
  }
  return json2({ ok: true }, 200, { "Set-Cookie": clearSessionCookieHeader() });
}
__name(onRequestPost6, "onRequestPost");

// api/auth/me.js
async function onRequestGet6({ request, env }) {
  const db = env.DB;
  const user = await getUserFromRequest(request, db);
  if (!user) {
    return errorJson("Not signed in.", 401);
  }
  const shaped = publicUser(user);
  const row = await db.prepare(
    `SELECT COALESCE(SUM(coins_earned), 0) AS total
       FROM offer_completions
       WHERE user_id = ?
         AND status = 'credited'
         AND created_at >= datetime('now', '-30 days')`
  ).bind(user.id).first();
  shaped.earnings30d = row ? row.total : 0;
  return json2({ user: shaped });
}
__name(onRequestGet6, "onRequestGet");

// api/auth/register.js
async function onRequestPost7({ request, env }) {
  const db = env.DB;
  let body;
  try {
    body = await request.json();
  } catch {
    return errorJson("Invalid request body.");
  }
  const username = (body.username || "").trim();
  const email = (body.email || "").trim().toLowerCase();
  const password = body.password || "";
  if (!username || username.length < 3 || username.length > 24) {
    return errorJson("Username must be 3-24 characters.");
  }
  if (!isValidEmail(email)) {
    return errorJson("Please enter a valid email address.");
  }
  if (!password || password.length < 6) {
    return errorJson("Password must be at least 6 characters.");
  }
  const existing = await db.prepare("SELECT id FROM users WHERE email = ? OR username = ?").bind(email, username).first();
  if (existing) {
    return errorJson("An account with that email or username already exists.");
  }
  const { hash, salt } = await hashPassword(password);
  const id = newId();
  const now = Date.now();
  await db.prepare(
    `INSERT INTO users
        (id, username, email, password_hash, salt, avatar, level, is_private,
         email_verified, completed_offers, users_referred, total_earning,
         earnings_30d, coins, created_at)
       VALUES (?, ?, ?, ?, ?, 'avc1', 1, 0, 0, 0, 0, 0, 0, 0, ?)`
  ).bind(id, username, email, hash, salt, now).run();
  const { id: sessionId, expiresAt } = await createSession(db, id);
  const userRow = await db.prepare("SELECT * FROM users WHERE id = ?").bind(id).first();
  return json2(
    { user: publicUser(userRow) },
    200,
    { "Set-Cookie": sessionCookieHeader(sessionId, expiresAt) }
  );
}
__name(onRequestPost7, "onRequestPost");

// api/auth/reset-password.js
var GENERIC_ERROR = "Invalid or expired code.";
async function onRequestPost8({ request, env }) {
  const db = env.DB;
  let body;
  try {
    body = await request.json();
  } catch {
    return errorJson("Invalid request body.");
  }
  const email = normalizeEmail(body.email);
  const otp = (body.otp || "").trim();
  const newPassword = body.newPassword || "";
  if (!email || !otp) {
    return errorJson(GENERIC_ERROR);
  }
  if (!newPassword || newPassword.length < 6) {
    return errorJson("Password must be at least 6 characters.");
  }
  const user = await db.prepare("SELECT * FROM users WHERE email = ?").bind(email).first();
  if (!user) {
    return errorJson(GENERIC_ERROR);
  }
  const now = Date.now();
  const reset = await db.prepare(
    `SELECT * FROM password_resets
       WHERE user_id = ? AND used = 0 AND expires_at >= ?
       ORDER BY created_at DESC LIMIT 1`
  ).bind(user.id, now).first();
  if (!reset) {
    return errorJson(GENERIC_ERROR);
  }
  const ok10 = await verifyPassword(otp, reset.otp_salt, reset.otp_hash);
  if (!ok10) {
    return errorJson(GENERIC_ERROR);
  }
  const { hash, salt } = await hashPassword(newPassword);
  await db.prepare("UPDATE users SET password_hash = ?, salt = ? WHERE id = ?").bind(hash, salt, user.id).run();
  await db.prepare("UPDATE password_resets SET used = 1 WHERE id = ?").bind(reset.id).run();
  await db.prepare("DELETE FROM sessions WHERE user_id = ?").bind(user.id).run();
  return json2({ message: "Password reset. Please sign in with your new password." });
}
__name(onRequestPost8, "onRequestPost");

// _lib/desk.js
var DESK_COOKIE = "desk_session";
var DESK_SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1e3;
var MIN_PASSWORD_LENGTH = 8;
var MAX_MEMBERS_PER_TEAM = 100;
var OTP_EXPIRY_MS2 = 10 * 60 * 1e3;
var OTP_WINDOW_MS2 = 60 * 60 * 1e3;
var OTP_MAX_PER_EMAIL = 3;
var OTP_MAX_PER_DAY_ALL = 40;
var OTP_MAX_ATTEMPTS = 5;
function deskJson(data, status = 200, extraHeaders = {}) {
  return json2(data, status, { "Cache-Control": "no-store", ...extraHeaders });
}
__name(deskJson, "deskJson");
function deskError(message, status = 400) {
  return deskJson({ error: message }, status);
}
__name(deskError, "deskError");
function newMemberId() {
  const first = "abcdef"[crypto.getRandomValues(new Uint8Array(1))[0] % 6];
  return first + newId().slice(1);
}
__name(newMemberId, "newMemberId");
var MEMBER_ID_RE = /^[a-f0-9]{32}$/;
function toIso(v) {
  if (typeof v === "number") return new Date(v).toISOString();
  if (typeof v === "string" && v) {
    const d = new Date(v.includes("T") ? v : v.replace(" ", "T") + "Z");
    return isNaN(d.getTime()) ? null : d.toISOString();
  }
  return null;
}
__name(toIso, "toIso");
function deskCookieHeader(sessionId, expiresAt) {
  const expires = new Date(expiresAt).toUTCString();
  return `${DESK_COOKIE}=${sessionId}; Path=/; Expires=${expires}; HttpOnly; Secure; SameSite=Lax`;
}
__name(deskCookieHeader, "deskCookieHeader");
function clearDeskCookieHeader() {
  return `${DESK_COOKIE}=; Path=/; Expires=Thu, 01 Jan 1970 00:00:00 GMT; HttpOnly; Secure; SameSite=Lax`;
}
__name(clearDeskCookieHeader, "clearDeskCookieHeader");
async function createDeskSession(db, teamEmail) {
  const id = newId();
  const now = Date.now();
  const expiresAt = now + DESK_SESSION_TTL_MS;
  await db.prepare("INSERT INTO desk_sessions (id, team_email, created_at, expires_at) VALUES (?, ?, ?, ?)").bind(id, teamEmail, now, expiresAt).run();
  return { id, expiresAt };
}
__name(createDeskSession, "createDeskSession");
async function deleteDeskSession(db, sessionId) {
  if (!sessionId) return;
  await db.prepare("DELETE FROM desk_sessions WHERE id = ?").bind(sessionId).run();
}
__name(deleteDeskSession, "deleteDeskSession");
function getDeskSessionId(request) {
  try {
    const sid = parseCookies(request)[DESK_COOKIE];
    return sid && /^[a-f0-9]{32}$/.test(sid) ? sid : null;
  } catch {
    return null;
  }
}
__name(getDeskSessionId, "getDeskSessionId");
async function getTeamFromRequest(request, db) {
  const sid = getDeskSessionId(request);
  if (!sid) return null;
  const s = await db.prepare("SELECT team_email, expires_at FROM desk_sessions WHERE id = ?").bind(sid).first();
  if (!s) return null;
  if (s.expires_at < Date.now()) {
    await deleteDeskSession(db, sid);
    return null;
  }
  return { email: s.team_email };
}
__name(getTeamFromRequest, "getTeamFromRequest");
async function getSettings(db) {
  const { results } = await db.prepare("SELECT key, value FROM desk_settings").all();
  const map = {};
  for (const r of results || []) map[r.key] = r.value;
  let coinsPerUsd = parseInt(map.coins_per_usd, 10);
  if (!(coinsPerUsd > 0)) coinsPerUsd = 1e3;
  let minWithdrawUsd = parseFloat(map.min_withdraw_usd);
  if (!(minWithdrawUsd > 0)) minWithdrawUsd = 1;
  return { coinsPerUsd, minWithdrawUsd };
}
__name(getSettings, "getSettings");
function coinsToUsd(coins, coinsPerUsd) {
  return Math.floor(coins / coinsPerUsd * 100) / 100;
}
__name(coinsToUsd, "coinsToUsd");
function netEarnedSql(ref = "?") {
  return `(SELECT COALESCE(SUM(CASE
              WHEN oc.status = 'credited' THEN oc.coins_earned
              WHEN oc.status = 'reversed' THEN -ABS(oc.coins_earned)
              ELSE 0 END), 0)
           FROM offer_completions oc
           JOIN desk_members m ON m.id = oc.user_id
           WHERE m.team_email = ${ref})`;
}
__name(netEarnedSql, "netEarnedSql");
function withdrawnSql(ref = "?") {
  return `(SELECT COALESCE(SUM(coins_used), 0)
           FROM desk_withdrawals
           WHERE team_email = ${ref} AND status IN ('pending', 'completed'))`;
}
__name(withdrawnSql, "withdrawnSql");
async function getTeamTotals(db, email) {
  const earned = await db.prepare(
    `SELECT
         COALESCE(SUM(CASE WHEN oc.status = 'credited' THEN oc.coins_earned END), 0) AS credited,
         COALESCE(SUM(CASE WHEN oc.status = 'reversed' THEN ABS(oc.coins_earned) END), 0) AS reversed
       FROM offer_completions oc
       JOIN desk_members m ON m.id = oc.user_id
       WHERE m.team_email = ?`
  ).bind(email).first();
  const w = await db.prepare(
    `SELECT COALESCE(SUM(coins_used), 0) AS c
       FROM desk_withdrawals
       WHERE team_email = ? AND status IN ('pending', 'completed')`
  ).bind(email).first();
  const creditedCoins = earned ? earned.credited : 0;
  const reversedCoins = earned ? earned.reversed : 0;
  const withdrawnCoins = w ? w.c : 0;
  return {
    creditedCoins,
    reversedCoins,
    withdrawnCoins,
    balanceCoins: creditedCoins - reversedCoins - withdrawnCoins
  };
}
__name(getTeamTotals, "getTeamTotals");
function generateOtp2() {
  const arr = new Uint32Array(1);
  crypto.getRandomValues(arr);
  return String(1e5 + arr[0] % 9e5);
}
__name(generateOtp2, "generateOtp");
function isValidOtpFormat(otp) {
  return typeof otp === "string" && /^\d{6}$/.test(otp);
}
__name(isValidOtpFormat, "isValidOtpFormat");
async function issueOtp(env, email, purpose) {
  const db = env.DB;
  const now = Date.now();
  await db.prepare("DELETE FROM desk_otps WHERE created_at < ?").bind(now - 24 * 60 * 60 * 1e3).run();
  const perEmail = await db.prepare("SELECT COUNT(*) AS c FROM desk_otps WHERE email = ? AND created_at >= ?").bind(email, now - OTP_WINDOW_MS2).first();
  if ((perEmail?.c || 0) >= OTP_MAX_PER_EMAIL) {
    return { error: "Too many code requests. Please try again in an hour.", status: 429 };
  }
  const all = await db.prepare("SELECT COUNT(*) AS c FROM desk_otps WHERE created_at >= ?").bind(now - 24 * 60 * 60 * 1e3).first();
  if ((all?.c || 0) >= OTP_MAX_PER_DAY_ALL) {
    return { error: "Service is busy right now. Please try again later.", status: 429 };
  }
  await db.prepare("UPDATE desk_otps SET used = 1 WHERE email = ? AND purpose = ? AND used = 0").bind(email, purpose).run();
  const otp = generateOtp2();
  const { hash, salt } = await hashPassword(otp);
  await db.prepare(
    `INSERT INTO desk_otps (id, email, purpose, otp_hash, otp_salt, created_at, expires_at, used, attempts)
       VALUES (?, ?, ?, ?, ?, ?, ?, 0, 0)`
  ).bind(newId(), email, purpose, hash, salt, now, now + OTP_EXPIRY_MS2).run();
  try {
    await sendEmail(env, {
      to: email,
      subject: "Your Office Desk verification code",
      html: deskOtpEmailHtml(otp, purpose)
    });
  } catch (ex) {
    console.error("desk otp email failed:", ex && ex.message);
    return { error: "Could not send the code right now. Please try again shortly.", status: 502 };
  }
  return { ok: true };
}
__name(issueOtp, "issueOtp");
async function consumeOtp(db, email, purpose, otp) {
  if (!isValidOtpFormat(otp)) return false;
  const now = Date.now();
  const row = await db.prepare(
    `SELECT * FROM desk_otps
       WHERE email = ? AND purpose = ? AND used = 0 AND expires_at >= ?
       ORDER BY created_at DESC LIMIT 1`
  ).bind(email, purpose, now).first();
  if (!row) return false;
  if (row.attempts >= OTP_MAX_ATTEMPTS) {
    await db.prepare("UPDATE desk_otps SET used = 1 WHERE id = ?").bind(row.id).run();
    return false;
  }
  const ok10 = await verifyPassword(otp, row.otp_salt, row.otp_hash);
  if (!ok10) {
    await db.prepare("UPDATE desk_otps SET attempts = attempts + 1 WHERE id = ?").bind(row.id).run();
    return false;
  }
  const res = await db.prepare("UPDATE desk_otps SET used = 1 WHERE id = ? AND used = 0").bind(row.id).run();
  return !!(res.meta && res.meta.changes === 1);
}
__name(consumeOtp, "consumeOtp");
function deskOtpEmailHtml(otp, purpose) {
  const line = purpose === "reset" ? "Use this code to reset your Office Desk password. It expires in 10 minutes." : "Use this code to verify your email for Office Desk. It expires in 10 minutes.";
  return `<div style="font-family:Arial,Helvetica,sans-serif;background:#0A0A0F;padding:32px 0;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:420px;margin:0 auto;background:#14141F;border-radius:16px;overflow:hidden;">
    <tr>
      <td style="padding:28px 28px 8px;text-align:center;">
        <div style="font-family:Arial,Helvetica,sans-serif;font-weight:800;font-size:20px;color:#F4F4F8;">
          earn<span style="color:#FF7A1A;">bangla</span> <span style="color:#9A9AAD;font-weight:600;">Office Desk</span>
        </div>
      </td>
    </tr>
    <tr>
      <td style="padding:8px 28px 4px;text-align:center;">
        <p style="color:#9A9AAD;font-size:14px;margin:0 0 20px;">${line}</p>
        <div style="display:inline-block;background:#0A0A0F;border:1px solid #232333;border-radius:12px;padding:16px 28px;">
          <span style="font-family:Arial,Helvetica,sans-serif;font-size:32px;font-weight:800;letter-spacing:8px;color:#FF7A1A;">${otp}</span>
        </div>
      </td>
    </tr>
    <tr>
      <td style="padding:20px 28px 28px;text-align:center;">
        <p style="color:#67677A;font-size:12px;margin:0;">If you didn't request this, you can safely ignore this email.</p>
      </td>
    </tr>
  </table>
</div>`;
}
__name(deskOtpEmailHtml, "deskOtpEmailHtml");
function normEmail(v) {
  return typeof v === "string" ? v.trim().toLowerCase() : "";
}
__name(normEmail, "normEmail");
function isValidEmail2(e) {
  return typeof e === "string" && e.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e);
}
__name(isValidEmail2, "isValidEmail");
async function readBody(request) {
  try {
    const b = await request.json();
    return b && typeof b === "object" && !Array.isArray(b) ? b : {};
  } catch {
    return {};
  }
}
__name(readBody, "readBody");
function isValidPassword(p) {
  return typeof p === "string" && p.length >= MIN_PASSWORD_LENGTH && p.length <= 200;
}
__name(isValidPassword, "isValidPassword");
function isValidWithdrawAddress(method, address) {
  if (typeof address !== "string") return false;
  if (method === "litecoin") {
    return /^(ltc1[a-z0-9]{20,90}|[LM3][a-km-zA-HJ-NP-Z1-9]{25,34})$/.test(address);
  }
  if (method === "binance") {
    return /^[A-Za-z0-9@._+\-]{4,64}$/.test(address);
  }
  return false;
}
__name(isValidWithdrawAddress, "isValidWithdrawAddress");

// api/desk/earnings.js
async function onRequestGet7({ request, env }) {
  const db = env.DB;
  const team = await getTeamFromRequest(request, db);
  if (!team) return deskError("Not signed in.", 401);
  const settings = await getSettings(db);
  const t = await getTeamTotals(db, team.email);
  const { results } = await db.prepare(
    `SELECT oc.provider, oc.offer_id, oc.coins_earned, oc.status, oc.created_at,
              m.label, m.id AS member_id
       FROM offer_completions oc
       JOIN desk_members m ON m.id = oc.user_id
       WHERE m.team_email = ?
       ORDER BY oc.created_at DESC
       LIMIT 100`
  ).bind(team.email).all();
  const netCoins = t.creditedCoins - t.reversedCoins;
  const usd = /* @__PURE__ */ __name((c) => coinsToUsd(c, settings.coinsPerUsd), "usd");
  return deskJson({
    coinsPerUsd: settings.coinsPerUsd,
    minWithdrawUsd: settings.minWithdrawUsd,
    totals: {
      earnedCoins: netCoins,
      earnedUsd: usd(netCoins),
      reversedCoins: t.reversedCoins,
      withdrawnCoins: t.withdrawnCoins,
      withdrawnUsd: usd(t.withdrawnCoins),
      balanceCoins: t.balanceCoins,
      balanceUsd: usd(t.balanceCoins)
    },
    completions: (results || []).map((r) => ({
      provider: r.provider,
      offerId: r.offer_id,
      coins: r.coins_earned,
      status: r.status,
      createdAt: toIso(r.created_at),
      memberLabel: r.label,
      memberId: r.member_id
    }))
  });
}
__name(onRequestGet7, "onRequestGet");

// api/desk/forgot-password.js
async function onRequestPost9({ request, env }) {
  const body = await readBody(request);
  const email = normEmail(body.email);
  if (!isValidEmail2(email)) return deskError("Please enter a valid email address.");
  const team = await env.DB.prepare("SELECT 1 AS x FROM desk_teams WHERE email = ?").bind(email).first();
  if (team) {
    const r = await issueOtp(env, email, "reset");
    if (r.error) console.error("desk forgot-password:", r.error);
  }
  return deskJson({ ok: true, message: "If an account exists for this email, a 6-digit code has been sent." });
}
__name(onRequestPost9, "onRequestPost");

// api/desk/login.js
async function onRequestPost10({ request, env }) {
  const db = env.DB;
  const body = await readBody(request);
  const email = normEmail(body.email);
  const password = typeof body.password === "string" ? body.password : "";
  if (!email || !password || password.length > 200) return deskError("Invalid email or password.", 401);
  const team = await db.prepare("SELECT email, password_hash, salt FROM desk_teams WHERE email = ?").bind(email).first();
  const ok10 = team ? await verifyPassword(password, team.salt, team.password_hash) : false;
  if (!ok10) return deskError("Invalid email or password.", 401);
  const s = await createDeskSession(db, team.email);
  return deskJson({ ok: true, email: team.email }, 200, { "Set-Cookie": deskCookieHeader(s.id, s.expiresAt) });
}
__name(onRequestPost10, "onRequestPost");

// api/desk/logout.js
async function onRequestPost11({ request, env }) {
  await deleteDeskSession(env.DB, getDeskSessionId(request));
  return deskJson({ ok: true }, 200, { "Set-Cookie": clearDeskCookieHeader() });
}
__name(onRequestPost11, "onRequestPost");

// api/desk/me.js
async function onRequestGet8({ request, env }) {
  const team = await getTeamFromRequest(request, env.DB);
  if (!team) return deskError("Not signed in.", 401);
  return deskJson({ email: team.email });
}
__name(onRequestGet8, "onRequestGet");

// api/desk/members.js
async function onRequestGet9({ request, env }) {
  const team = await getTeamFromRequest(request, env.DB);
  if (!team) return deskError("Not signed in.", 401);
  const { results } = await env.DB.prepare(
    `SELECT m.id, m.label, m.created_at,
              COALESCE(SUM(CASE WHEN oc.status = 'credited' THEN 1 ELSE 0 END), 0) AS completions,
              COALESCE(SUM(CASE
                WHEN oc.status = 'credited' THEN oc.coins_earned
                WHEN oc.status = 'reversed' THEN -ABS(oc.coins_earned)
                ELSE 0 END), 0) AS coins
       FROM desk_members m
       LEFT JOIN offer_completions oc ON oc.user_id = m.id
       WHERE m.team_email = ?
       GROUP BY m.id
       ORDER BY m.created_at ASC`
  ).bind(team.email).all();
  return deskJson({
    members: (results || []).map((r) => ({
      id: r.id,
      label: r.label,
      completions: r.completions,
      coins: r.coins,
      createdAt: toIso(r.created_at)
    })),
    max: MAX_MEMBERS_PER_TEAM
  });
}
__name(onRequestGet9, "onRequestGet");
async function onRequestPost12({ request, env }) {
  const db = env.DB;
  const team = await getTeamFromRequest(request, db);
  if (!team) return deskError("Not signed in.", 401);
  const body = await readBody(request);
  const label = typeof body.label === "string" ? body.label.trim().replace(/\s+/g, " ") : "";
  if (!label) return deskError("Please enter a name for this member.");
  if (label.length > 60) return deskError("Name is too long (max 60 characters).");
  const cnt = await db.prepare("SELECT COUNT(*) AS c FROM desk_members WHERE team_email = ?").bind(team.email).first();
  if ((cnt?.c || 0) >= MAX_MEMBERS_PER_TEAM) {
    return deskError(`A team can have at most ${MAX_MEMBERS_PER_TEAM} members.`, 400);
  }
  const id = newMemberId();
  await db.prepare("INSERT INTO desk_members (id, team_email, label, created_at) VALUES (?, ?, ?, ?)").bind(id, team.email, label, Date.now()).run();
  return deskJson({ ok: true, member: { id, label, completions: 0, coins: 0 } }, 201);
}
__name(onRequestPost12, "onRequestPost");

// api/desk/reset-password.js
async function onRequestPost13({ request, env }) {
  const db = env.DB;
  const body = await readBody(request);
  const email = normEmail(body.email);
  const otp = typeof body.otp === "string" ? body.otp.trim() : "";
  const password = body.password;
  if (!isValidEmail2(email)) return deskError("Please enter a valid email address.");
  if (!isValidPassword(password)) return deskError(`Password must be at least ${MIN_PASSWORD_LENGTH} characters.`);
  const ok10 = await consumeOtp(db, email, "reset", otp);
  if (!ok10) return deskError("Invalid or expired code.", 400);
  const team = await db.prepare("SELECT 1 AS x FROM desk_teams WHERE email = ?").bind(email).first();
  if (!team) return deskError("Invalid or expired code.", 400);
  const { hash, salt } = await hashPassword(password);
  await db.prepare("UPDATE desk_teams SET password_hash = ?, salt = ? WHERE email = ?").bind(hash, salt, email).run();
  await db.prepare("DELETE FROM desk_sessions WHERE team_email = ?").bind(email).run();
  return deskJson({ ok: true });
}
__name(onRequestPost13, "onRequestPost");

// api/desk/signup-request.js
async function onRequestPost14({ request, env }) {
  const body = await readBody(request);
  const email = normEmail(body.email);
  if (!isValidEmail2(email)) return deskError("Please enter a valid email address.");
  const exists = await env.DB.prepare("SELECT 1 AS x FROM desk_teams WHERE email = ?").bind(email).first();
  if (!exists) {
    const r = await issueOtp(env, email, "signup");
    if (r.error) return deskError(r.error, r.status);
  }
  return deskJson({ ok: true, message: "If this email can be used, a 6-digit code has been sent." });
}
__name(onRequestPost14, "onRequestPost");

// api/desk/signup-verify.js
async function onRequestPost15({ request, env }) {
  const db = env.DB;
  const body = await readBody(request);
  const email = normEmail(body.email);
  const otp = typeof body.otp === "string" ? body.otp.trim() : "";
  const password = body.password;
  if (!isValidEmail2(email)) return deskError("Please enter a valid email address.");
  if (!isValidPassword(password)) return deskError(`Password must be at least ${MIN_PASSWORD_LENGTH} characters.`);
  const ok10 = await consumeOtp(db, email, "signup", otp);
  if (!ok10) return deskError("Invalid or expired code.", 400);
  const exists = await db.prepare("SELECT 1 AS x FROM desk_teams WHERE email = ?").bind(email).first();
  if (exists) return deskError("This email already has an account. Please sign in.", 409);
  const { hash, salt } = await hashPassword(password);
  try {
    await db.prepare("INSERT INTO desk_teams (email, password_hash, salt, email_verified, created_at) VALUES (?, ?, ?, 1, ?)").bind(email, hash, salt, Date.now()).run();
  } catch (ex) {
    return deskError("This email already has an account. Please sign in.", 409);
  }
  const s = await createDeskSession(db, email);
  return deskJson({ ok: true, email }, 200, { "Set-Cookie": deskCookieHeader(s.id, s.expiresAt) });
}
__name(onRequestPost15, "onRequestPost");

// api/desk/task-open.js
async function onRequestPost16({ request, env }) {
  const db = env.DB;
  const team = await getTeamFromRequest(request, db);
  if (!team) return deskError("Not signed in.", 401);
  const body = await readBody(request);
  const taskId = typeof body.task_id === "string" ? body.task_id.trim() : "";
  const memberId = typeof body.member_id === "string" ? body.member_id.trim().toLowerCase() : "";
  if (!taskId || taskId.length > 100) return deskError("Task not found.", 404);
  if (!MEMBER_ID_RE.test(memberId)) return deskError("This ID is not in your team.", 403);
  const member = await db.prepare("SELECT id FROM desk_members WHERE id = ? AND team_email = ?").bind(memberId, team.email).first();
  if (!member) return deskError("This ID is not in your team.", 403);
  const task = await db.prepare("SELECT link_template FROM desk_tasks WHERE id = ? AND status = 'active'").bind(taskId).first();
  if (!task) return deskError("This task is not available.", 404);
  const tpl = task.link_template || "";
  if (!tpl.startsWith("https://") || !tpl.includes("{user_id}")) {
    return deskError("This task link is not set up correctly.", 500);
  }
  const url = tpl.split("{user_id}").join(memberId);
  return deskJson({ url });
}
__name(onRequestPost16, "onRequestPost");

// api/desk/tasks.js
async function onRequestGet10({ request, env }) {
  const team = await getTeamFromRequest(request, env.DB);
  if (!team) return deskError("Not signed in.", 401);
  const { results } = await env.DB.prepare(
    `SELECT id, title, description, reward_coins
       FROM desk_tasks WHERE status = 'active'
       ORDER BY sort_order ASC, created_at DESC`
  ).all();
  return deskJson({
    tasks: (results || []).map((t) => ({
      id: t.id,
      title: t.title,
      description: t.description,
      rewardCoins: t.reward_coins
    }))
  });
}
__name(onRequestGet10, "onRequestGet");

// api/desk/withdraw.js
async function onRequestGet11({ request, env }) {
  const team = await getTeamFromRequest(request, env.DB);
  if (!team) return deskError("Not signed in.", 401);
  const { results } = await env.DB.prepare(
    `SELECT id, method, address, amount_usd, coins_used, status, created_at
       FROM desk_withdrawals WHERE team_email = ?
       ORDER BY created_at DESC LIMIT 50`
  ).bind(team.email).all();
  return deskJson({
    withdrawals: (results || []).map((w) => ({
      id: w.id,
      method: w.method,
      address: w.address,
      amountUsd: w.amount_usd,
      coins: w.coins_used,
      status: w.status,
      createdAt: toIso(w.created_at)
    }))
  });
}
__name(onRequestGet11, "onRequestGet");
async function onRequestPost17({ request, env }) {
  const db = env.DB;
  const team = await getTeamFromRequest(request, db);
  if (!team) return deskError("Not signed in.", 401);
  const body = await readBody(request);
  const method = typeof body.method === "string" ? body.method.trim().toLowerCase() : "";
  const address = typeof body.address === "string" ? body.address.trim() : "";
  const amount = Math.round(Number(body.amount_usd) * 100) / 100;
  if (method !== "binance" && method !== "litecoin") return deskError("Choose Binance or Litecoin.");
  if (!isValidWithdrawAddress(method, address)) {
    return deskError(method === "litecoin" ? "That does not look like a valid Litecoin address." : "That does not look like a valid Binance ID.");
  }
  if (!Number.isFinite(amount) || amount <= 0 || amount > 1e6) return deskError("Enter a valid amount.");
  const settings = await getSettings(db);
  if (amount < settings.minWithdrawUsd) {
    return deskError(`Minimum withdrawal is $${settings.minWithdrawUsd}.`);
  }
  const coins = Math.ceil(amount * settings.coinsPerUsd - 1e-9);
  const totals = await getTeamTotals(db, team.email);
  if (coins > totals.balanceCoins) {
    return deskError(`Not enough balance. Available: $${coinsToUsd(totals.balanceCoins, settings.coinsPerUsd).toFixed(2)}.`);
  }
  const now = Date.now();
  const res = await db.prepare(
    `INSERT INTO desk_withdrawals (id, team_email, method, address, amount_usd, coins_used, status, created_at, updated_at)
       SELECT ?, ?, ?, ?, ?, ?, 'pending', ?, ?
       WHERE (${netEarnedSql("?")} - ${withdrawnSql("?")}) >= ?`
  ).bind(newMemberId(), team.email, method, address, amount, coins, now, now, team.email, team.email, coins).run();
  if (!res.meta || res.meta.changes !== 1) return deskError("Not enough balance.");
  return deskJson({ ok: true, amountUsd: amount, coins }, 201);
}
__name(onRequestPost17, "onRequestPost");

// api/offers/adbreakmedia-postback.js
var DEBUG = true;
var ENFORCE_IP_WHITELIST = false;
var ALLOWED_IPS = ["139.144.178.218"];
function dbg(label, data) {
  if (!DEBUG) return;
  try {
    console.log("adbreak-debug [" + label + "]", data === void 0 ? "" : JSON.stringify(data));
  } catch (e) {
    console.log("adbreak-debug [" + label + "]", String(data));
  }
}
__name(dbg, "dbg");
function ok(tag) {
  dbg("RESPOND ok", tag || "");
  return new Response("ok", { status: 200, headers: { "content-type": "text/plain" } });
}
__name(ok, "ok");
function reject(message, status = 400) {
  console.error("adbreakmedia-postback:", message);
  dbg("RESPOND " + status, message);
  return new Response(message, { status, headers: { "content-type": "text/plain" } });
}
__name(reject, "reject");
async function sha256Hex(input) {
  const data = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, "0")).join("");
}
__name(sha256Hex, "sha256Hex");
async function handlePostback(request, env) {
  const url = new URL(request.url);
  let params = Object.fromEntries(url.searchParams.entries());
  dbg("1 received", {
    method: request.method,
    path: url.pathname,
    paramKeys: Object.keys(params),
    params,
    // full query (hash included; secret is never in the request)
    cfIp: request.headers.get("cf-connecting-ip")
  });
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
    dbg("1b POST body merged", { contentType, bodyKeys: Object.keys(bodyParams) });
  }
  if (ENFORCE_IP_WHITELIST) {
    const ip = request.headers.get("cf-connecting-ip") || (request.headers.get("x-forwarded-for") || "").split(",")[0].trim();
    if (!ALLOWED_IPS.includes(ip)) {
      return reject("Access Denied", 403);
    }
  }
  const userId = String(params.user || "");
  const offerId = String(params.offerId || "");
  const offerName = String(params.offerName || "");
  const transId = String(params.transaction_id || params.txid || "");
  const reward = parseFloat(params.reward ?? params.coins);
  const status = String(params.status || "completed").toLowerCase();
  const receivedHash = String(params.hash || "").toLowerCase();
  dbg("2 parsed", {
    userId,
    offerId,
    transId,
    offerName,
    reward,
    status,
    receivedHash,
    missing: {
      user: !userId,
      offerId: !offerId,
      transId: !transId,
      hash: !receivedHash,
      reward: !Number.isFinite(reward)
    }
  });
  const secret = env.ADBREAK_SECRET_KEY || "";
  dbg("3 secret", {
    present: !!secret,
    length: secret.length,
    // should be 64
    hasWhitespace: /\s/.test(secret),
    // should be false
    trimmedLength: secret.trim().length
  });
  if (!secret) return reject("Server not configured (missing ADBREAK_SECRET_KEY).", 500);
  const expected = await sha256Hex(userId + offerId + transId + secret);
  const trimmed = secret.trim();
  const variants = {
    exact: expected,
    trimmedSecret: await sha256Hex(userId + offerId + transId + trimmed),
    altOfferIdParam: await sha256Hex(userId + String(params.offer_id || "") + transId + trimmed),
    noOfferId: await sha256Hex(userId + transId + trimmed),
    withPayout: await sha256Hex(userId + offerId + transId + String(params.payout || "") + trimmed)
  };
  const matchedVariants = Object.keys(variants).filter((k) => variants[k] === receivedHash);
  dbg("4 hash check", {
    inputShape: "user + offerId + txid + secret",
    inputLengthWithoutSecret: (userId + offerId + transId).length,
    receivedHash,
    expected,
    exactMatch: receivedHash === expected,
    matchedVariants
    // e.g. ["trimmedSecret"] → secret in wrangler has stray whitespace
  });
  if (!receivedHash || receivedHash !== expected) {
    return reject("Unauthorized", 403);
  }
  dbg("4b hash OK");
  if (!userId || !transId || !Number.isFinite(reward)) {
    return reject("Missing or invalid parameters.", 400);
  }
  const coins = Math.round(Math.abs(reward));
  dbg("5 validated", { userId, transId, offerId, coins, status });
  console.log("adbreakmedia-postback:", {
    userId,
    transId,
    offerId,
    offerName,
    coins,
    status,
    country: params.country,
    ip: params.ip,
    multi: params.is_multi,
    event: params.ename
  });
  if (status === "rejected") {
    const existing = await env.DB.prepare(
      `SELECT id, user_id, coins_earned FROM offer_completions
       WHERE provider = 'adbreakmedia' AND transaction_id = ? AND status = 'credited'`
    ).bind(transId).first();
    dbg("6 chargeback lookup", { found: !!existing, existing });
    if (!existing) {
      return ok("chargeback: nothing to reverse");
    }
    const upd = await env.DB.prepare(
      `UPDATE users
       SET coins = MAX(coins - ?, 0),
           completed_offers = MAX(completed_offers - 1, 0),
           total_earning = MAX(total_earning - ?, 0)
       WHERE id = ?`
    ).bind(existing.coins_earned, existing.coins_earned, existing.user_id).run();
    dbg("7 chargeback user update", { changes: upd.meta && upd.meta.changes, userId: existing.user_id });
    await env.DB.prepare(`UPDATE offer_completions SET status = 'chargeback' WHERE id = ?`).bind(existing.id).run();
    dbg("8 chargeback row marked", { id: existing.id });
    return ok("chargeback done");
  }
  if (status !== "completed") {
    dbg("6 unknown status ignored", { transId, status });
    return ok("unknown status ignored");
  }
  const dup3 = await env.DB.prepare(
    `SELECT id FROM offer_completions WHERE provider = 'adbreakmedia' AND transaction_id = ?`
  ).bind(transId).first();
  dbg("6 duplicate check", { duplicate: !!dup3 });
  if (dup3) {
    return ok("duplicate, already processed");
  }
  const update = await env.DB.prepare(
    `UPDATE users
     SET coins = coins + ?,
         completed_offers = completed_offers + 1,
         total_earning = total_earning + ?
     WHERE id = ?`
  ).bind(coins, coins, userId).run();
  const matched = update.success && update.meta.changes > 0;
  dbg("7 user update", { success: update.success, changes: update.meta && update.meta.changes, matched });
  if (!matched) {
    console.log("adbreakmedia-postback: no matching user, recorded anyway", { userId, transId });
  }
  await env.DB.prepare(
    `INSERT INTO offer_completions (provider, user_id, offer_id, transaction_id, payout, coins_earned, status, created_at)
     VALUES ('adbreakmedia', ?, ?, ?, ?, ?, 'credited', datetime('now'))`
  ).bind(userId, offerId, transId, parseFloat(params.payout) || 0, coins).run();
  dbg("8 completion row inserted", { userId, transId, coins, payout: parseFloat(params.payout) || 0 });
  return ok(matched ? "credited" : "recorded (no matching user)");
}
__name(handlePostback, "handlePostback");
async function onRequestPost18(context) {
  try {
    return await handlePostback(context.request, context.env);
  } catch (err) {
    dbg("EXCEPTION", { message: err && err.message, stack: err && err.stack });
    return reject(err.message || "Server error", 500);
  }
}
__name(onRequestPost18, "onRequestPost");
async function onRequestGet12(context) {
  try {
    return await handlePostback(context.request, context.env);
  } catch (err) {
    dbg("EXCEPTION", { message: err && err.message, stack: err && err.stack });
    return reject(err.message || "Server error", 500);
  }
}
__name(onRequestGet12, "onRequestGet");

// api/offers/adloot-postback.js
function respond(message, status = 200) {
  const ok10 = status >= 200 && status < 300;
  if (!ok10) console.error("adloot-postback:", message);
  else console.log("adloot-postback:", message);
  return new Response(ok10 ? "1" : "0", {
    status,
    headers: { "content-type": "text/plain", "x-adloot-message": encodeURIComponent(message) }
  });
}
__name(respond, "respond");
async function readParams(request) {
  const url = new URL(request.url);
  let params = Object.fromEntries(url.searchParams.entries());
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
__name(readParams, "readParams");
async function handlePostback2(request, env) {
  if (!env.ADLOOT_SKIP_IP_CHECK) {
    const allowed = (env.ADLOOT_ALLOWED_IPS || "162.0.225.34").split(",").map((s) => s.trim()).filter(Boolean);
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
  if (!userId || !transactionId || !Number.isFinite(reward)) {
    return respond("Missing or invalid parameters.", 400);
  }
  const coins = Math.round(Math.abs(reward));
  console.log("adloot-postback:", { userId, transactionId, offerId, offerName, coins, status });
  if (status === "chargeback") {
    const existing = await env.DB.prepare(
      `SELECT id, user_id, coins_earned FROM offer_completions
       WHERE provider = 'adloot' AND transaction_id = ? AND status = 'credited'`
    ).bind(transactionId).first();
    if (!existing) {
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
      env.DB.prepare(`UPDATE offer_completions SET status = 'chargeback' WHERE id = ?`).bind(existing.id)
    ]);
    return respond("Chargeback processed.");
  }
  if (status !== "completed" && status !== "approved") {
    return respond(`Status "${status}" ignored (no credit).`);
  }
  const dup3 = await env.DB.prepare(
    `SELECT id FROM offer_completions WHERE provider = 'adloot' AND transaction_id = ?`
  ).bind(transactionId).first();
  if (dup3) {
    return respond("Duplicate transaction (already processed).");
  }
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
    ).bind(coins, coins, userId)
  ]);
  return respond("Reward added successfully");
}
__name(handlePostback2, "handlePostback");
async function onRequestGet13(context) {
  try {
    return await handlePostback2(context.request, context.env);
  } catch (err) {
    return respond(err.message || "Server error", 500);
  }
}
__name(onRequestGet13, "onRequestGet");
async function onRequestPost19(context) {
  try {
    return await handlePostback2(context.request, context.env);
  } catch (err) {
    return respond(err.message || "Server error", 500);
  }
}
__name(onRequestPost19, "onRequestPost");

// api/offers/admantum-feed.js
var ADMANTUM_APP_ID = "52189";
async function onRequestGet14(context) {
  const { request, env } = context;
  const me = await getUserFromRequest(request, env.DB);
  if (!me) {
    return errorJson("Not signed in.", 401);
  }
  const ip = request.headers.get("CF-Connecting-IP") || "";
  const device = detectDevice(request.headers.get("User-Agent") || "");
  const feedUrl = `https://admantum.com/api/v3/offers/?appid=${encodeURIComponent(ADMANTUM_APP_ID)}&uid=${encodeURIComponent(me.id)}&device=${encodeURIComponent(device)}` + (ip ? `&ip=${encodeURIComponent(ip)}` : "");
  try {
    const res = await fetch(feedUrl, {
      headers: {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36 earnbangla-offerwall-proxy"
      }
    });
    if (!res.ok) {
      console.error("admantum-feed: upstream status", res.status);
      return errorJson("Admantum feed request failed.", 502);
    }
    const raw = await res.text();
    let data;
    try {
      data = JSON.parse(raw);
    } catch {
      console.error("admantum-feed: non-JSON response:", raw.slice(0, 300));
      return errorJson("Admantum returned an unexpected response.", 502);
    }
    if (data.success !== true) {
      console.error("admantum-feed: upstream error:", raw.slice(0, 300));
      return errorJson(data.message || "Admantum feed error.", 502);
    }
    const offers = (Array.isArray(data.offers) ? data.offers : []).map(normalizeAdmantumOffer);
    return json2({ offers, raw: data });
  } catch (err) {
    console.error("admantum-feed error:", err);
    return errorJson("Could not reach Admantum.", 502);
  }
}
__name(onRequestGet14, "onRequestGet");
function normalizeAdmantumOffer(o) {
  return {
    id: o.offer_id,
    title: o.offer_title,
    description: o.offer_description,
    image: o.offer_image,
    link: o.offer_link,
    reward: o.offer_virtual_currency
  };
}
__name(normalizeAdmantumOffer, "normalizeAdmantumOffer");
function detectDevice(ua) {
  const s = ua.toLowerCase();
  if (/ipad|tablet(?!.*mobile)/.test(s)) return "tablet";
  if (/mobi|android|iphone/.test(s)) return "mobile";
  return "desktop";
}
__name(detectDevice, "detectDevice");

// api/offers/admantum-postback.js
function ok2() {
  return new Response("OK", { status: 200, headers: { "content-type": "text/plain" } });
}
__name(ok2, "ok");
function fail(message, status = 400) {
  console.error("admantum-postback:", message);
  return new Response(message, { status, headers: { "content-type": "text/plain" } });
}
__name(fail, "fail");
function md5(input) {
  function rotl(x, c) {
    return x << c | x >>> 32 - c;
  }
  __name(rotl, "rotl");
  function toHex2(num) {
    let s = "";
    for (let i = 0; i < 4; i++) s += (num >> i * 8 & 255).toString(16).padStart(2, "0");
    return s;
  }
  __name(toHex2, "toHex");
  const K = new Array(64);
  for (let i = 0; i < 64; i++) K[i] = Math.floor(Math.abs(Math.sin(i + 1)) * 4294967296) | 0;
  const S = [
    7,
    12,
    17,
    22,
    7,
    12,
    17,
    22,
    7,
    12,
    17,
    22,
    7,
    12,
    17,
    22,
    5,
    9,
    14,
    20,
    5,
    9,
    14,
    20,
    5,
    9,
    14,
    20,
    5,
    9,
    14,
    20,
    4,
    11,
    16,
    23,
    4,
    11,
    16,
    23,
    4,
    11,
    16,
    23,
    4,
    11,
    16,
    23,
    6,
    10,
    15,
    21,
    6,
    10,
    15,
    21,
    6,
    10,
    15,
    21,
    6,
    10,
    15,
    21
  ];
  const utf8 = new TextEncoder().encode(input);
  const bitLen = utf8.length * 8;
  const bytes = Array.from(utf8);
  bytes.push(128);
  while (bytes.length % 64 !== 56) bytes.push(0);
  for (let i = 0; i < 8; i++) bytes.push(Math.floor(bitLen / Math.pow(2, i * 8)) & 255);
  let a0 = 1732584193, b0 = 4023233417, c0 = 2562383102, d0 = 271733878;
  for (let chunk = 0; chunk < bytes.length; chunk += 64) {
    const M = new Array(16);
    for (let j = 0; j < 16; j++) {
      const o = chunk + j * 4;
      M[j] = bytes[o] | bytes[o + 1] << 8 | bytes[o + 2] << 16 | bytes[o + 3] << 24;
    }
    let A = a0, B = b0, C = c0, D = d0;
    for (let i = 0; i < 64; i++) {
      let F, g;
      if (i < 16) {
        F = B & C | ~B & D;
        g = i;
      } else if (i < 32) {
        F = D & B | ~D & C;
        g = (5 * i + 1) % 16;
      } else if (i < 48) {
        F = B ^ C ^ D;
        g = (3 * i + 5) % 16;
      } else {
        F = C ^ (B | ~D);
        g = 7 * i % 16;
      }
      F = F + A + K[i] + M[g] | 0;
      A = D;
      D = C;
      C = B;
      B = B + rotl(F, S[i]) | 0;
    }
    a0 = a0 + A | 0;
    b0 = b0 + B | 0;
    c0 = c0 + C | 0;
    d0 = d0 + D | 0;
  }
  return toHex2(a0) + toHex2(b0) + toHex2(c0) + toHex2(d0);
}
__name(md5, "md5");
async function handlePostback3(request, env) {
  const url = new URL(request.url);
  let params = Object.fromEntries(url.searchParams.entries());
  if (request.method === "POST" && Object.keys(params).length === 0) {
    const contentType = request.headers.get("content-type") || "";
    try {
      let bodyParams = {};
      if (contentType.includes("application/json")) {
        bodyParams = await request.json();
      } else if (contentType.includes("form")) {
        const formData = await request.formData();
        bodyParams = Object.fromEntries(formData.entries());
      }
      params = { ...params, ...bodyParams };
    } catch {
    }
  }
  const uid = String(params.uid || "");
  const offerId = String(params.of_id || "");
  const amountRaw = params.virtual_currency;
  const amount = parseFloat(amountRaw);
  const status = String(params.status || "1");
  const hash = String(params.hash || "");
  const secret = env.ADMANTUM_SECRET_KEY || "";
  if (!secret) return fail("Server not configured (missing ADMANTUM_SECRET_KEY).", 500);
  const expected = md5(uid + offerId + amountRaw + secret);
  if (!hash || hash.toLowerCase() !== expected.toLowerCase()) {
    return fail("Signature doesn't match.", 403);
  }
  if (!uid || !Number.isFinite(amount)) {
    return fail("Missing or invalid parameters.", 400);
  }
  const userId = uid;
  const coins = Math.round(Math.abs(amount));
  const transId = `admantum-${uid}-${offerId}`;
  console.log("admantum-postback:", { userId, transId, offerId, coins, status });
  if (status === "0") {
    const existing = await env.DB.prepare(
      `SELECT id, coins_earned FROM offer_completions WHERE provider = 'admantum' AND transaction_id = ? AND status = 'credited'`
    ).bind(transId).first();
    if (!existing) {
      return ok2();
    }
    await env.DB.prepare(
      `UPDATE users
       SET coins = MAX(coins - ?, 0),
           completed_offers = MAX(completed_offers - 1, 0),
           total_earning = MAX(total_earning - ?, 0)
       WHERE id = ?`
    ).bind(existing.coins_earned, existing.coins_earned, userId).run();
    await env.DB.prepare(`UPDATE offer_completions SET status = 'chargeback' WHERE id = ?`).bind(existing.id).run();
    return ok2();
  }
  const dup3 = await env.DB.prepare(
    `SELECT id FROM offer_completions WHERE provider = 'admantum' AND transaction_id = ?`
  ).bind(transId).first();
  if (dup3) {
    return ok2();
  }
  const update = await env.DB.prepare(
    `UPDATE users
     SET coins = coins + ?,
         completed_offers = completed_offers + 1,
         total_earning = total_earning + ?
     WHERE id = ?`
  ).bind(coins, coins, userId).run();
  if (!update.success || update.meta.changes === 0) {
    return fail("User not found.", 404);
  }
  await env.DB.prepare(
    `INSERT INTO offer_completions (provider, user_id, offer_id, transaction_id, payout, coins_earned, status, created_at)
     VALUES ('admantum', ?, ?, ?, ?, ?, 'credited', datetime('now'))`
  ).bind(userId, offerId, transId, 0, coins).run();
  return ok2();
}
__name(handlePostback3, "handlePostback");
async function onRequestPost20(context) {
  try {
    return await handlePostback3(context.request, context.env);
  } catch (err) {
    return fail(err.message || "Server error", 500);
  }
}
__name(onRequestPost20, "onRequestPost");
async function onRequestGet15(context) {
  try {
    return await handlePostback3(context.request, context.env);
  } catch (err) {
    return fail(err.message || "Server error", 500);
  }
}
__name(onRequestGet15, "onRequestGet");

// api/offers/adswedmedia-postback.js
function md52(input) {
  function rotateLeft(x2, c2) {
    return x2 << c2 | x2 >>> 32 - c2;
  }
  __name(rotateLeft, "rotateLeft");
  function addUnsigned(x2, y) {
    const x4 = x2 & 1073741824, y4 = y & 1073741824;
    const x8 = x2 & 2147483648, y8 = y & 2147483648;
    const result = (x2 & 1073741823) + (y & 1073741823);
    if (x4 & y4) return result ^ 2147483648 ^ x8 ^ y8;
    if (x4 | y4) {
      if (result & 1073741824) return result ^ 3221225472 ^ x8 ^ y8;
      return result ^ 1073741824 ^ x8 ^ y8;
    }
    return result ^ x8 ^ y8;
  }
  __name(addUnsigned, "addUnsigned");
  function F(x2, y, z) {
    return x2 & y | ~x2 & z;
  }
  __name(F, "F");
  function G(x2, y, z) {
    return x2 & z | y & ~z;
  }
  __name(G, "G");
  function H(x2, y, z) {
    return x2 ^ y ^ z;
  }
  __name(H, "H");
  function I(x2, y, z) {
    return y ^ (x2 | ~z);
  }
  __name(I, "I");
  function FF(a2, b2, c2, d2, x2, s, ac) {
    a2 = addUnsigned(a2, addUnsigned(addUnsigned(F(b2, c2, d2), x2), ac));
    return addUnsigned(rotateLeft(a2, s), b2);
  }
  __name(FF, "FF");
  function GG(a2, b2, c2, d2, x2, s, ac) {
    a2 = addUnsigned(a2, addUnsigned(addUnsigned(G(b2, c2, d2), x2), ac));
    return addUnsigned(rotateLeft(a2, s), b2);
  }
  __name(GG, "GG");
  function HH(a2, b2, c2, d2, x2, s, ac) {
    a2 = addUnsigned(a2, addUnsigned(addUnsigned(H(b2, c2, d2), x2), ac));
    return addUnsigned(rotateLeft(a2, s), b2);
  }
  __name(HH, "HH");
  function II(a2, b2, c2, d2, x2, s, ac) {
    a2 = addUnsigned(a2, addUnsigned(addUnsigned(I(b2, c2, d2), x2), ac));
    return addUnsigned(rotateLeft(a2, s), b2);
  }
  __name(II, "II");
  function convertToWordArray(str) {
    let wordCount;
    const messageLength = str.length;
    const numberOfWordsTemp1 = messageLength + 8;
    const numberOfWordsTemp2 = (numberOfWordsTemp1 - numberOfWordsTemp1 % 64) / 64;
    const numberOfWords = (numberOfWordsTemp2 + 1) * 16;
    const wordArray = new Array(numberOfWords - 1);
    let bytePosition = 0, byteCount = 0;
    while (byteCount < messageLength) {
      wordCount = (byteCount - byteCount % 4) / 4;
      bytePosition = byteCount % 4 * 8;
      wordArray[wordCount] = wordArray[wordCount] | str.charCodeAt(byteCount) << bytePosition;
      byteCount++;
    }
    wordCount = (byteCount - byteCount % 4) / 4;
    bytePosition = byteCount % 4 * 8;
    wordArray[wordCount] = wordArray[wordCount] | 128 << bytePosition;
    wordArray[numberOfWords - 2] = messageLength << 3;
    wordArray[numberOfWords - 1] = messageLength >>> 29;
    return wordArray;
  }
  __name(convertToWordArray, "convertToWordArray");
  function wordToHex(value) {
    let hex = "", byte, count;
    for (count = 0; count <= 3; count++) {
      byte = value >>> count * 8 & 255;
      hex += ("0" + byte.toString(16)).slice(-2);
    }
    return hex;
  }
  __name(wordToHex, "wordToHex");
  function utf8Encode(str) {
    return unescape(encodeURIComponent(str));
  }
  __name(utf8Encode, "utf8Encode");
  let x = [];
  let k, AA, BB, CC, DD, a, b, c, d;
  const S11 = 7, S12 = 12, S13 = 17, S14 = 22;
  const S21 = 5, S22 = 9, S23 = 14, S24 = 20;
  const S31 = 4, S32 = 11, S33 = 16, S34 = 23;
  const S41 = 6, S42 = 10, S43 = 15, S44 = 21;
  const utfInput = utf8Encode(input);
  x = convertToWordArray(utfInput);
  a = 1732584193;
  b = 4023233417;
  c = 2562383102;
  d = 271733878;
  for (k = 0; k < x.length; k += 16) {
    AA = a;
    BB = b;
    CC = c;
    DD = d;
    a = FF(a, b, c, d, x[k + 0], S11, 3614090360);
    d = FF(d, a, b, c, x[k + 1], S12, 3905402710);
    c = FF(c, d, a, b, x[k + 2], S13, 606105819);
    b = FF(b, c, d, a, x[k + 3], S14, 3250441966);
    a = FF(a, b, c, d, x[k + 4], S11, 4118548399);
    d = FF(d, a, b, c, x[k + 5], S12, 1200080426);
    c = FF(c, d, a, b, x[k + 6], S13, 2821735955);
    b = FF(b, c, d, a, x[k + 7], S14, 4249261313);
    a = FF(a, b, c, d, x[k + 8], S11, 1770035416);
    d = FF(d, a, b, c, x[k + 9], S12, 2336552879);
    c = FF(c, d, a, b, x[k + 10], S13, 4294925233);
    b = FF(b, c, d, a, x[k + 11], S14, 2304563134);
    a = FF(a, b, c, d, x[k + 12], S11, 1804603682);
    d = FF(d, a, b, c, x[k + 13], S12, 4254626195);
    c = FF(c, d, a, b, x[k + 14], S13, 2792965006);
    b = FF(b, c, d, a, x[k + 15], S14, 1236535329);
    a = GG(a, b, c, d, x[k + 1], S21, 4129170786);
    d = GG(d, a, b, c, x[k + 6], S22, 3225465664);
    c = GG(c, d, a, b, x[k + 11], S23, 643717713);
    b = GG(b, c, d, a, x[k + 0], S24, 3921069994);
    a = GG(a, b, c, d, x[k + 5], S21, 3593408605);
    d = GG(d, a, b, c, x[k + 10], S22, 38016083);
    c = GG(c, d, a, b, x[k + 15], S23, 3634488961);
    b = GG(b, c, d, a, x[k + 4], S24, 3889429448);
    a = GG(a, b, c, d, x[k + 9], S21, 568446438);
    d = GG(d, a, b, c, x[k + 14], S22, 3275163606);
    c = GG(c, d, a, b, x[k + 3], S23, 4107603335);
    b = GG(b, c, d, a, x[k + 8], S24, 1163531501);
    a = GG(a, b, c, d, x[k + 13], S21, 2850285829);
    d = GG(d, a, b, c, x[k + 2], S22, 4243563512);
    c = GG(c, d, a, b, x[k + 7], S23, 1735328473);
    b = GG(b, c, d, a, x[k + 12], S24, 2368359562);
    a = HH(a, b, c, d, x[k + 5], S31, 4294588738);
    d = HH(d, a, b, c, x[k + 8], S32, 2272392833);
    c = HH(c, d, a, b, x[k + 11], S33, 1839030562);
    b = HH(b, c, d, a, x[k + 14], S34, 4259657740);
    a = HH(a, b, c, d, x[k + 1], S31, 2763975236);
    d = HH(d, a, b, c, x[k + 4], S32, 1272893353);
    c = HH(c, d, a, b, x[k + 7], S33, 4139469664);
    b = HH(b, c, d, a, x[k + 10], S34, 3200236656);
    a = HH(a, b, c, d, x[k + 13], S31, 681279174);
    d = HH(d, a, b, c, x[k + 0], S32, 3936430074);
    c = HH(c, d, a, b, x[k + 3], S33, 3572445317);
    b = HH(b, c, d, a, x[k + 6], S34, 76029189);
    a = HH(a, b, c, d, x[k + 9], S31, 3654602809);
    d = HH(d, a, b, c, x[k + 12], S32, 3873151461);
    c = HH(c, d, a, b, x[k + 15], S33, 530742520);
    b = HH(b, c, d, a, x[k + 2], S34, 3299628645);
    a = II(a, b, c, d, x[k + 0], S41, 4096336452);
    d = II(d, a, b, c, x[k + 7], S42, 1126891415);
    c = II(c, d, a, b, x[k + 14], S43, 2878612391);
    b = II(b, c, d, a, x[k + 5], S44, 4237533241);
    a = II(a, b, c, d, x[k + 12], S41, 1700485571);
    d = II(d, a, b, c, x[k + 3], S42, 2399980690);
    c = II(c, d, a, b, x[k + 10], S43, 4293915773);
    b = II(b, c, d, a, x[k + 1], S44, 2240044497);
    a = II(a, b, c, d, x[k + 8], S41, 1873313359);
    d = II(d, a, b, c, x[k + 15], S42, 4264355552);
    c = II(c, d, a, b, x[k + 6], S43, 2734768916);
    b = II(b, c, d, a, x[k + 13], S44, 1309151649);
    a = II(a, b, c, d, x[k + 4], S41, 4149444226);
    d = II(d, a, b, c, x[k + 11], S42, 3174756917);
    c = II(c, d, a, b, x[k + 2], S43, 718787259);
    b = II(b, c, d, a, x[k + 9], S44, 3951481745);
    a = addUnsigned(a, AA);
    b = addUnsigned(b, BB);
    c = addUnsigned(c, CC);
    d = addUnsigned(d, DD);
  }
  return (wordToHex(a) + wordToHex(b) + wordToHex(c) + wordToHex(d)).toLowerCase();
}
__name(md52, "md5");
function respond2(text, status = 200) {
  return new Response(text, { status, headers: { "content-type": "text/plain" } });
}
__name(respond2, "respond");
function fail2(message, status = 400) {
  console.error("adswedmedia-postback:", message);
  return new Response(message, { status, headers: { "content-type": "text/plain" } });
}
__name(fail2, "fail");
async function readParams2(request) {
  const url = new URL(request.url);
  const params = Object.fromEntries(url.searchParams.entries());
  if (Object.keys(params).length > 0) {
    return params;
  }
  if (request.method === "POST") {
    try {
      const contentType = request.headers.get("content-type") || "";
      if (contentType.includes("application/json")) {
        return await request.json();
      }
      if (contentType.includes("form")) {
        const formData = await request.formData();
        return Object.fromEntries(formData.entries());
      }
    } catch {
    }
  }
  return params;
}
__name(readParams2, "readParams");
async function handlePostback4(request, env) {
  const params = await readParams2(request);
  console.log("adswedmedia-postback: DEBUG raw params", params);
  const subId = String(params.subId || params.user_id || "");
  const transId = String(params.transId || params.transid || "");
  const rewardRaw = params.reward;
  const reward = parseFloat(rewardRaw);
  const payout = parseFloat(params.payout) || 0;
  const signature = String(params.signature || params.sign || params.hash || "");
  let status = String(params.status || "");
  const type = String(params.type || "").toLowerCase();
  if (!status && type) {
    status = type === "reversal" || type === "chargeback" ? "2" : "1";
  }
  const offerId = String(params.offer_id || "");
  const offerName = String(params.offer_name || "");
  const secret = env.ADSWEDMEDIA_SECRET_KEY || "";
  if (!secret) {
    return fail2("Server not configured (missing ADSWEDMEDIA_SECRET_KEY).", 500);
  }
  if (!subId || !transId || !Number.isFinite(reward) || !signature) {
    return fail2("Missing or invalid parameters.", 400);
  }
  const expectedSignature = md52(String(subId) + String(transId) + String(rewardRaw) + secret);
  if (!signature || expectedSignature !== signature.toLowerCase()) {
    console.log("adswedmedia-postback: DEBUG signature mismatch", {
      received: signature || "(none)",
      expected: expectedSignature,
      signedString: `${subId}${transId}${rewardRaw}<secret>`
    });
    return fail2("Invalid signature.", 403);
  }
  const coins = Math.round(Math.abs(reward));
  const dup3 = await env.DB.prepare(
    `SELECT id FROM offer_completions WHERE provider = 'adswedmedia' AND transaction_id = ?`
  ).bind(transId).first();
  if (dup3) {
    return respond2("DUP");
  }
  if (status === "2") {
    await env.DB.prepare(
      `UPDATE users
       SET coins = MAX(coins - ?, 0),
           completed_offers = MAX(completed_offers - 1, 0),
           total_earning = MAX(total_earning - ?, 0)
       WHERE id = ?`
    ).bind(coins, coins, subId).run();
    await env.DB.prepare(
      `INSERT INTO offer_completions (provider, user_id, offer_id, transaction_id, payout, coins_earned, status, created_at)
       VALUES ('adswedmedia', ?, ?, ?, ?, ?, 'reversed', datetime('now'))`
    ).bind(subId, offerId, transId, payout, coins).run();
    return respond2("OK");
  }
  if (status !== "1") {
    console.error("adswedmedia-postback: unexpected status value", { status, subId, transId, offerId, offerName });
    return fail2("Unexpected status value.", 400);
  }
  const update = await env.DB.prepare(
    `UPDATE users
     SET coins = coins + ?,
         completed_offers = completed_offers + 1,
         total_earning = total_earning + ?
     WHERE id = ?`
  ).bind(coins, coins, subId).run();
  if (!update.success || update.meta.changes === 0) {
    return fail2("User not found.", 404);
  }
  await env.DB.prepare(
    `INSERT INTO offer_completions (provider, user_id, offer_id, transaction_id, payout, coins_earned, status, created_at)
     VALUES ('adswedmedia', ?, ?, ?, ?, ?, 'credited', datetime('now'))`
  ).bind(subId, offerId, transId, payout, coins).run();
  return respond2("OK");
}
__name(handlePostback4, "handlePostback");
async function onRequestGet16(context) {
  try {
    return await handlePostback4(context.request, context.env);
  } catch (err) {
    return fail2(err.message || "Server error", 500);
  }
}
__name(onRequestGet16, "onRequestGet");
async function onRequestPost21(context) {
  try {
    return await handlePostback4(context.request, context.env);
  } catch (err) {
    return fail2(err.message || "Server error", 500);
  }
}
__name(onRequestPost21, "onRequestPost");

// api/offers/buckswall-postback.js
function ok3() {
  return new Response("OK", { status: 200, headers: { "content-type": "text/plain" } });
}
__name(ok3, "ok");
function fail3(message, status = 400) {
  console.error("buckswall-postback:", message);
  return new Response(message, { status, headers: { "content-type": "text/plain" } });
}
__name(fail3, "fail");
async function readParams3(request) {
  const url = new URL(request.url);
  const params = Object.fromEntries(url.searchParams.entries());
  if (Object.keys(params).length > 0) {
    return params;
  }
  if (request.method === "POST") {
    try {
      const contentType = request.headers.get("content-type") || "";
      if (contentType.includes("application/json")) {
        return await request.json();
      }
      if (contentType.includes("form")) {
        const formData = await request.formData();
        return Object.fromEntries(formData.entries());
      }
    } catch {
    }
  }
  return params;
}
__name(readParams3, "readParams");
async function handleApproved(env, { userId, transId, offerLabel, coins, payout }) {
  const dup3 = await env.DB.prepare(
    `SELECT id FROM offer_completions WHERE provider = 'buckswall' AND transaction_id = ? AND status = 'credited'`
  ).bind(transId).first();
  if (dup3) {
    return ok3();
  }
  const update = await env.DB.prepare(
    `UPDATE users
     SET coins = coins + ?,
         completed_offers = completed_offers + 1,
         total_earning = total_earning + ?
     WHERE id = ?`
  ).bind(coins, coins, userId).run();
  if (!update.success || update.meta.changes === 0) {
    return fail3("User not found.", 404);
  }
  await env.DB.prepare(
    `INSERT INTO offer_completions (provider, user_id, offer_id, transaction_id, payout, coins_earned, status, created_at)
     VALUES ('buckswall', ?, ?, ?, ?, ?, 'credited', datetime('now'))`
  ).bind(userId, offerLabel, transId, payout, coins).run();
  return ok3();
}
__name(handleApproved, "handleApproved");
async function handleReversal(env, { userId, transId, status }) {
  const original = await env.DB.prepare(
    `SELECT user_id, coins_earned, payout FROM offer_completions
     WHERE provider = 'buckswall' AND transaction_id = ? AND status = 'credited'`
  ).bind(transId).first();
  if (!original) {
    console.log(`buckswall-postback: reversal ignored, no matching credit for transId=${transId} (status="${status}")`);
    return ok3();
  }
  if (String(original.user_id) !== userId) {
    console.error(`buckswall-postback: reversal user mismatch \u2014 credited row user_id=${original.user_id}, postback userId=${userId}, transId=${transId}`);
    return ok3();
  }
  const alreadyReversed = await env.DB.prepare(
    `SELECT id FROM offer_completions WHERE provider = 'buckswall' AND transaction_id = ? AND status = 'reversed'`
  ).bind(transId).first();
  if (alreadyReversed) {
    return ok3();
  }
  const coins = Math.abs(original.coins_earned);
  await env.DB.prepare(
    `UPDATE users
     SET coins = MAX(coins - ?, 0),
         completed_offers = MAX(completed_offers - 1, 0),
         total_earning = MAX(total_earning - ?, 0)
     WHERE id = ?`
  ).bind(coins, coins, userId).run();
  await env.DB.prepare(
    `INSERT INTO offer_completions (provider, user_id, offer_id, transaction_id, payout, coins_earned, status, created_at)
     VALUES ('buckswall', ?, '', ?, ?, ?, 'reversed', datetime('now'))`
  ).bind(userId, transId, original.payout, -coins).run();
  console.log(`buckswall-postback: reversed transId=${transId} coins=${coins} (status="${status}")`);
  return ok3();
}
__name(handleReversal, "handleReversal");
async function handlePostback5(request, env) {
  const debugRawBody = await request.clone().text().catch(() => "<unreadable>");
  console.log("buckswall-postback: DEBUG incoming request", {
    method: request.method,
    contentType: request.headers.get("content-type"),
    url: request.url,
    rawBody: debugRawBody
  });
  const params = await readParams3(request);
  const secret = String(params.secret || "");
  const userId = String(params.subid1 || "");
  const offerName = String(params.offer_name || "").trim();
  const eventId = String(params.event_id || "").trim();
  const eventName = String(params.event_name || "").trim();
  const status = String(params.status || "").trim().toLowerCase();
  const currencyAmount = parseFloat(params.currency_amount);
  const payout = parseFloat(params.payout) || 0;
  const ipAddress = String(params.ip_address || "");
  const currencyName = String(params.currency_name || "");
  const placementId = String(params.subid2 || "");
  const expectedSecret = env.BUCKSWALL_POSTBACK_SECRET || "";
  if (!expectedSecret) {
    return fail3("Server not configured (missing BUCKSWALL_POSTBACK_SECRET).", 500);
  }
  if (!secret || secret !== expectedSecret) {
    return fail3("Invalid or missing secret.", 403);
  }
  if (!userId || !offerName) {
    return fail3("Missing or invalid parameters.", 400);
  }
  console.log("buckswall-postback:", {
    userId,
    offerName,
    eventId,
    eventName,
    status,
    currencyAmount,
    payout,
    ipAddress,
    currencyName,
    placementId
  });
  const transId = `buckswall-${userId}-${offerName}-${eventId || "single"}`;
  if (status === "approved") {
    if (!Number.isFinite(currencyAmount)) {
      return fail3("Missing or invalid currency_amount.", 400);
    }
    const coins = Math.round(Math.abs(currencyAmount));
    const offerLabel = eventName ? `${offerName} [${eventName}]` : offerName;
    return handleApproved(env, { userId, transId, offerLabel, coins, payout });
  }
  if (status) {
    return handleReversal(env, { userId, transId, status });
  }
  console.log(`buckswall-postback: ignored (status is empty/missing)`);
  return ok3();
}
__name(handlePostback5, "handlePostback");
async function onRequestPost22(context) {
  try {
    return await handlePostback5(context.request, context.env);
  } catch (err) {
    return fail3(err.message || "Server error", 500);
  }
}
__name(onRequestPost22, "onRequestPost");
async function onRequestGet17(context) {
  try {
    return await handlePostback5(context.request, context.env);
  } catch (err) {
    return fail3(err.message || "Server error", 500);
  }
}
__name(onRequestGet17, "onRequestGet");

// api/offers/cpalead-postback.js
var PROVIDER = "cpalead";
var COINS_PER_DOLLAR2 = 1e3;
function timingSafeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) {
    return false;
  }
  let mismatch = 0;
  for (let i = 0; i < a.length; i++) {
    mismatch |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return mismatch === 0;
}
__name(timingSafeEqual, "timingSafeEqual");
function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" }
  });
}
__name(jsonResponse, "jsonResponse");
async function readParams4(request) {
  const url = new URL(request.url);
  const q = url.searchParams;
  const params = {
    subid: q.get("subid") || "",
    leadId: q.get("lead_id") || q.get("transaction_id") || "",
    campaignId: q.get("campaign_id") || q.get("offer_id") || "",
    campaignName: q.get("campaign_name") || q.get("offer_name") || "",
    payout: q.get("payout") || q.get("amount") || "0",
    password: q.get("password") || ""
  };
  const hasCore = params.subid && params.leadId;
  if (hasCore || request.method !== "POST") {
    return params;
  }
  try {
    const contentType = request.headers.get("content-type") || "";
    if (contentType.includes("application/x-www-form-urlencoded")) {
      const body = new URLSearchParams(await request.text());
      params.subid = params.subid || body.get("subid") || "";
      params.leadId = params.leadId || body.get("lead_id") || body.get("transaction_id") || "";
      params.campaignId = params.campaignId || body.get("campaign_id") || body.get("offer_id") || "";
      params.campaignName = params.campaignName || body.get("campaign_name") || body.get("offer_name") || "";
      params.payout = params.payout !== "0" ? params.payout : body.get("payout") || body.get("amount") || "0";
      params.password = params.password || body.get("password") || "";
    }
  } catch {
  }
  return params;
}
__name(readParams4, "readParams");
async function handlePostback6(request, env) {
  const params = await readParams4(request);
  const expected = env.CPALEAD_POSTBACK_PASSWORD || "";
  if (!expected || !timingSafeEqual(params.password, expected)) {
    return jsonResponse({ status: "error", message: "Invalid password." }, 403);
  }
  const userId = params.subid;
  const leadId = params.leadId;
  if (!userId || !leadId) {
    return jsonResponse(
      { status: "error", message: "Missing subid or lead_id." },
      400
    );
  }
  const payout = Number.parseFloat(params.payout) || 0;
  const coinsEarned = Math.max(0, Math.round(payout * COINS_PER_DOLLAR2));
  const existing = await env.DB.prepare(
    "SELECT id FROM offer_completions WHERE provider = ? AND transaction_id = ?"
  ).bind(PROVIDER, leadId).first();
  if (existing) {
    return jsonResponse({ status: "duplicate" }, 200);
  }
  const update = await env.DB.prepare(
    `UPDATE users
     SET coins = coins + ?,
         completed_offers = completed_offers + 1,
         total_earning = total_earning + ?
     WHERE id = ?`
  ).bind(coinsEarned, payout, userId).run();
  if (!update.meta || update.meta.changes === 0) {
    return jsonResponse({ status: "error", message: "User not found." }, 404);
  }
  await env.DB.prepare(
    `INSERT INTO offer_completions
       (provider, user_id, offer_id, transaction_id, payout, coins_earned, status, created_at)
     VALUES (?, ?, ?, ?, ?, ?, 'credited', datetime('now'))`
  ).bind(PROVIDER, userId, params.campaignId || null, leadId, payout, coinsEarned).run();
  return jsonResponse({ status: "credited", coins: coinsEarned }, 200);
}
__name(handlePostback6, "handlePostback");
async function onRequestGet18(context) {
  return handlePostback6(context.request, context.env);
}
__name(onRequestGet18, "onRequestGet");
async function onRequestPost23(context) {
  return handlePostback6(context.request, context.env);
}
__name(onRequestPost23, "onRequestPost");

// api/offers/earnings.js
var PROVIDER_LABELS = {
  admantum: "Admantum",
  cpagrip: "CPAGrip",
  cpalead: "Cpalead",
  gamwall: "Gamwall",
  gemiad: "Gemiad",
  nexowall: "Nexowall",
  offery: "Offery",
  paidbucksy: "Paidbucksy",
  primewall: "Primewall",
  radientwall: "Radientwall",
  revtoo: "Revtoo",
  taskwall: "Taskwall",
  vortexwall: "Vortexwall"
};
function labelFor(row) {
  const provider = PROVIDER_LABELS[row.provider] || row.provider || "Offer";
  return row.offer_id ? `${provider} Offer #${row.offer_id}` : provider;
}
__name(labelFor, "labelFor");
async function onRequestGet19({ request, env }) {
  const db = env.DB;
  const user = await getUserFromRequest(request, db);
  if (!user) {
    return errorJson("Not signed in.", 401);
  }
  const url = new URL(request.url);
  const view = (url.searchParams.get("view") || "credited").toLowerCase();
  const statusFilter = view === "chargebacks" ? "chargeback" : "credited";
  const { results } = await db.prepare(
    `SELECT provider, offer_id, coins_earned, status, created_at
       FROM offer_completions
       WHERE user_id = ? AND status = ?
       ORDER BY created_at DESC
       LIMIT 100`
  ).bind(user.id, statusFilter).all();
  const key = view === "chargebacks" ? "chargebacks" : "earnings";
  const items = (results || []).map((row) => ({
    name: labelFor(row),
    coins: row.coins_earned,
    createdAt: row.created_at
  }));
  return json2({ [key]: items });
}
__name(onRequestGet19, "onRequestGet");

// api/offers/gamwall-postback.js
function respond3(success, message, status = 200) {
  if (!success) console.error("gamwall-postback:", message);
  return new Response(JSON.stringify({ success, message }), {
    status,
    headers: { "content-type": "application/json" }
  });
}
__name(respond3, "respond");
async function handlePostback7(request, env) {
  const url = new URL(request.url);
  let params = Object.fromEntries(url.searchParams.entries());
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
  const get = /* @__PURE__ */ __name((name) => params[name] ?? params[name.toLowerCase()] ?? params[name.toUpperCase()], "get");
  const subId = String(get("subid1") || "");
  const conversionId = String(get("conversion_id") || "");
  const offerId = String(get("offer_id") || "");
  const offerName = String(get("offer_name") || "");
  const currencyAmount = parseFloat(get("currency_amount"));
  const payout = parseFloat(get("payout")) || 0;
  const status = String(get("status") || "").toLowerCase();
  const key = String(get("key") || "");
  const expectedKey = env.GAMWALL_POSTBACK_KEY || "";
  if (expectedKey && key !== expectedKey) {
    return respond3(false, "Invalid or missing key.", 403);
  }
  if (!subId || !conversionId || !Number.isFinite(currencyAmount)) {
    return respond3(false, "Missing or invalid parameters.", 400);
  }
  const userId = subId;
  const coins = Math.round(Math.abs(currencyAmount));
  console.log("gamwall-postback:", { userId, conversionId, offerId, offerName, coins, status });
  if (status === "chargeback") {
    const existing = await env.DB.prepare(
      `SELECT id, coins_earned FROM offer_completions WHERE provider = 'gamwall' AND transaction_id = ? AND status = 'credited'`
    ).bind(conversionId).first();
    if (!existing) {
      return respond3(true, "No matching credited transaction to reverse.");
    }
    await env.DB.prepare(
      `UPDATE users
       SET coins = MAX(coins - ?, 0),
           completed_offers = MAX(completed_offers - 1, 0),
           total_earning = MAX(total_earning - ?, 0)
       WHERE id = ?`
    ).bind(existing.coins_earned, existing.coins_earned, userId).run();
    await env.DB.prepare(`UPDATE offer_completions SET status = 'chargeback' WHERE id = ?`).bind(existing.id).run();
    return respond3(true, "Chargeback processed.");
  }
  if (status !== "approved") {
    return respond3(true, `Status "${status}" ignored (no credit).`);
  }
  const dup3 = await env.DB.prepare(
    `SELECT id FROM offer_completions WHERE provider = 'gamwall' AND transaction_id = ?`
  ).bind(conversionId).first();
  if (dup3) {
    return respond3(false, "Duplicate transaction");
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
    console.log("gamwall-postback: no matching user, recorded anyway", { userId, conversionId });
  }
  await env.DB.prepare(
    `INSERT INTO offer_completions (provider, user_id, offer_id, transaction_id, payout, coins_earned, status, created_at)
     VALUES ('gamwall', ?, ?, ?, ?, ?, 'credited', datetime('now'))`
  ).bind(userId, offerId, conversionId, payout, coins).run();
  return respond3(true, "Reward added successfully");
}
__name(handlePostback7, "handlePostback");
async function onRequestPost24(context) {
  try {
    return await handlePostback7(context.request, context.env);
  } catch (err) {
    return respond3(false, err.message || "Server error", 500);
  }
}
__name(onRequestPost24, "onRequestPost");
async function onRequestGet20(context) {
  try {
    return await handlePostback7(context.request, context.env);
  } catch (err) {
    return respond3(false, err.message || "Server error", 500);
  }
}
__name(onRequestGet20, "onRequestGet");

// api/offers/gemiad-postback.js
function approved() {
  return new Response("Approved", { status: 200, headers: { "content-type": "text/plain" } });
}
__name(approved, "approved");
function fail4(message, status = 400) {
  console.error("gemiad-postback:", message);
  return new Response(message, { status, headers: { "content-type": "text/plain" } });
}
__name(fail4, "fail");
async function sha256Hex2(text) {
  const data = new TextEncoder().encode(text);
  const hashBuffer = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(hashBuffer)).map((b) => b.toString(16).padStart(2, "0")).join("");
}
__name(sha256Hex2, "sha256Hex");
async function handlePostback8(request, env) {
  const url = new URL(request.url);
  const params = Object.fromEntries(url.searchParams.entries());
  const userId = String(params.userId || "");
  const offerId = String(params.offerId || "");
  const offerName = String(params.offerName || "");
  const eventId = String(params.eventId || "");
  const eventName = String(params.eventName || "");
  const payout = parseFloat(params.payout) || 0;
  const reward = parseFloat(params.reward);
  const txId = String(params.txId || "");
  const status = String(params.status || "");
  const hash = String(params.hash || "");
  const secretKey = env.GEMIAD_SECRET_KEY || "";
  if (!secretKey) {
    return fail4("Server not configured (missing GEMIAD_SECRET_KEY).", 500);
  }
  if (!hash || !userId || !offerId || !txId) {
    return fail4("Missing required parameters.", 400);
  }
  if (!Number.isFinite(reward)) {
    return fail4("Missing or invalid parameters.", 400);
  }
  const expectedHash = await sha256Hex2(userId + offerId + txId + secretKey);
  if (hash !== expectedHash) {
    return fail4("Invalid hash.", 403);
  }
  const coins = Math.round(reward);
  console.log("gemiad-postback:", { userId, txId, offerId, offerName, eventId, eventName, status, coins, payout });
  if (status === "completed") {
    const dup3 = await env.DB.prepare(
      `SELECT id FROM offer_completions WHERE provider = 'gemiad' AND transaction_id = ? AND status = 'credited'`
    ).bind(txId).first();
    if (dup3) {
      return approved();
    }
    const update = await env.DB.prepare(
      `UPDATE users
       SET coins = coins + ?,
           completed_offers = completed_offers + 1,
           total_earning = total_earning + ?
       WHERE id = ?`
    ).bind(coins, coins, userId).run();
    if (!update.success || update.meta.changes === 0) {
      return fail4("User not found.", 404);
    }
    await env.DB.prepare(
      `INSERT INTO offer_completions (provider, user_id, offer_id, transaction_id, payout, coins_earned, status, created_at)
       VALUES ('gemiad', ?, ?, ?, ?, ?, 'credited', datetime('now'))`
    ).bind(userId, offerId, txId, payout, coins).run();
    return approved();
  }
  if (status === "rejected") {
    const original = await env.DB.prepare(
      `SELECT id FROM offer_completions WHERE provider = 'gemiad' AND transaction_id = ? AND status = 'credited'`
    ).bind(txId).first();
    if (!original) {
      return approved();
    }
    const deductAmount = Math.abs(coins);
    await env.DB.prepare(
      `UPDATE users
       SET coins = MAX(coins - ?, 0),
           completed_offers = MAX(completed_offers - 1, 0),
           total_earning = MAX(total_earning - ?, 0)
       WHERE id = ?`
    ).bind(deductAmount, deductAmount, userId).run();
    await env.DB.prepare(`UPDATE offer_completions SET status = 'reversed' WHERE id = ?`).bind(original.id).run();
    return approved();
  }
  return fail4(`Unknown status: ${status}`, 400);
}
__name(handlePostback8, "handlePostback");
async function onRequestGet21(context) {
  try {
    return await handlePostback8(context.request, context.env);
  } catch (err) {
    return fail4(err.message || "Server error", 500);
  }
}
__name(onRequestGet21, "onRequestGet");
async function onRequestPost25(context) {
  try {
    return await handlePostback8(context.request, context.env);
  } catch (err) {
    return fail4(err.message || "Server error", 500);
  }
}
__name(onRequestPost25, "onRequestPost");

// api/offers/nexowall-postback.js
function ok4() {
  return new Response("OK", { status: 200, headers: { "content-type": "text/plain" } });
}
__name(ok4, "ok");
function fail5(message, status = 400) {
  console.error("nexowall-postback:", message);
  return new Response(message, { status, headers: { "content-type": "text/plain" } });
}
__name(fail5, "fail");
async function readParams5(request) {
  const url = new URL(request.url);
  const params = Object.fromEntries(url.searchParams.entries());
  if (Object.keys(params).length > 0) {
    return params;
  }
  if (request.method === "POST") {
    try {
      const contentType = request.headers.get("content-type") || "";
      if (contentType.includes("application/json")) {
        return await request.json();
      }
      if (contentType.includes("form")) {
        const formData = await request.formData();
        return Object.fromEntries(formData.entries());
      }
    } catch {
    }
  }
  return params;
}
__name(readParams5, "readParams");
async function handlePostback9(request, env) {
  const debugRawBody = await request.clone().text().catch(() => "<unreadable>");
  console.log("nexowall-postback: DEBUG incoming request", {
    method: request.method,
    contentType: request.headers.get("content-type"),
    url: request.url,
    rawBody: debugRawBody
  });
  const params = await readParams5(request);
  const userId = String(params.userid || "");
  const password = String(params.password || "");
  const offerId = String(params.offer_id || "");
  const offerName = String(params.offer_name || "");
  const amount = parseFloat(params.user_amount);
  const payout = parseFloat(params.payout) || 0;
  const expectedPassword = env.NEXOWALL_POSTBACK_PASSWORD || "";
  if (!expectedPassword) {
    return fail5("Server not configured (missing NEXOWALL_POSTBACK_PASSWORD).", 500);
  }
  if (!password || password !== expectedPassword) {
    return fail5("Invalid password.", 403);
  }
  if (!userId || !Number.isFinite(amount)) {
    return fail5("Missing or invalid parameters.", 400);
  }
  const coins = Math.round(Math.abs(amount));
  const transId = `nexowall-${userId}-${offerId}`;
  console.log("nexowall-postback:", { userId, transId, offerId, offerName, coins, payout });
  const dup3 = await env.DB.prepare(
    `SELECT id FROM offer_completions WHERE provider = 'nexowall' AND transaction_id = ?`
  ).bind(transId).first();
  if (dup3) {
    return ok4();
  }
  const update = await env.DB.prepare(
    `UPDATE users
     SET coins = coins + ?,
         completed_offers = completed_offers + 1,
         total_earning = total_earning + ?
     WHERE id = ?`
  ).bind(coins, coins, userId).run();
  if (!update.success || update.meta.changes === 0) {
    return fail5("User not found.", 404);
  }
  await env.DB.prepare(
    `INSERT INTO offer_completions (provider, user_id, offer_id, transaction_id, payout, coins_earned, status, created_at)
     VALUES ('nexowall', ?, ?, ?, ?, ?, 'credited', datetime('now'))`
  ).bind(userId, offerId, transId, payout, coins).run();
  return ok4();
}
__name(handlePostback9, "handlePostback");
async function onRequestPost26(context) {
  try {
    return await handlePostback9(context.request, context.env);
  } catch (err) {
    return fail5(err.message || "Server error", 500);
  }
}
__name(onRequestPost26, "onRequestPost");
async function onRequestGet22(context) {
  try {
    return await handlePostback9(context.request, context.env);
  } catch (err) {
    return fail5(err.message || "Server error", 500);
  }
}
__name(onRequestGet22, "onRequestGet");

// api/offers/offery-feed.js
var OFFERY_API_KEY_FALLBACK = "8qb2kq6axoev42a70fz01b44chpx6q";
var UNKNOWN_COUNTRIES = ["", "XX", "T1"];
function offerAllowedIn(row, country) {
  const geo = row && row.geo_targeting;
  if (!geo) return true;
  const allowed = (Array.isArray(geo.allowed_countries) ? geo.allowed_countries : []).map((c) => String(c).toUpperCase());
  const excluded = (Array.isArray(geo.excluded_countries) ? geo.excluded_countries : []).map((c) => String(c).toUpperCase());
  if (excluded.includes(country)) return false;
  if (allowed.length > 0 && !allowed.includes(country)) return false;
  return true;
}
__name(offerAllowedIn, "offerAllowedIn");
async function onRequestGet23(context) {
  const { request, env } = context;
  const me = await getUserFromRequest(request, env.DB);
  if (!me) {
    return errorJson("Not signed in.", 401);
  }
  const apiKey = env.OFFERY_API_KEY || OFFERY_API_KEY_FALLBACK;
  const country = String(
    request.headers.get("CF-IPCountry") || request.cf && request.cf.country || ""
  ).toUpperCase();
  const hasCountry = !UNKNOWN_COUNTRIES.includes(country);
  let feedUrl = `https://offery.io/api/?apiKey=${encodeURIComponent(apiKey)}`;
  if (hasCountry) {
    feedUrl += `&countries=${encodeURIComponent(country.toLowerCase())}`;
  }
  try {
    const res = await fetch(feedUrl, {
      headers: {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36 earnbangla-offerwall-proxy"
      }
    });
    if (!res.ok) {
      console.error("offery-feed: upstream status", res.status);
      return errorJson("Offery feed request failed.", 502);
    }
    const raw = await res.text();
    let data;
    try {
      data = JSON.parse(raw);
    } catch {
      console.error("offery-feed: non-JSON response:", raw.slice(0, 300));
      return errorJson("Offery returned an unexpected response.", 502);
    }
    let rows = Array.isArray(data.data) ? data.data : [];
    if (hasCountry) {
      rows = rows.filter((row) => offerAllowedIn(row, country));
    }
    const offers = rows.map((row) => ({
      ...row,
      url: String(row.url || "").replace("USER_ID", encodeURIComponent(me.id))
    }));
    return json2({ offers, country: hasCountry ? country : null, raw: data });
  } catch (err) {
    console.error("offery-feed error:", err);
    return errorJson("Could not reach Offery.", 502);
  }
}
__name(onRequestGet23, "onRequestGet");

// api/offers/offery-postback.js
function ok5() {
  return new Response("ok", { status: 200, headers: { "content-type": "text/plain" } });
}
__name(ok5, "ok");
function fail6(message, status = 400) {
  console.error("offery-postback:", message);
  return new Response(message, { status, headers: { "content-type": "text/plain" } });
}
__name(fail6, "fail");
function md53(input) {
  function rotl(x, c) {
    return x << c | x >>> 32 - c;
  }
  __name(rotl, "rotl");
  function toHex2(num) {
    let s = "";
    for (let i = 0; i < 4; i++) s += (num >> i * 8 & 255).toString(16).padStart(2, "0");
    return s;
  }
  __name(toHex2, "toHex");
  const K = new Array(64);
  for (let i = 0; i < 64; i++) K[i] = Math.floor(Math.abs(Math.sin(i + 1)) * 4294967296) | 0;
  const S = [
    7,
    12,
    17,
    22,
    7,
    12,
    17,
    22,
    7,
    12,
    17,
    22,
    7,
    12,
    17,
    22,
    5,
    9,
    14,
    20,
    5,
    9,
    14,
    20,
    5,
    9,
    14,
    20,
    5,
    9,
    14,
    20,
    4,
    11,
    16,
    23,
    4,
    11,
    16,
    23,
    4,
    11,
    16,
    23,
    4,
    11,
    16,
    23,
    6,
    10,
    15,
    21,
    6,
    10,
    15,
    21,
    6,
    10,
    15,
    21,
    6,
    10,
    15,
    21
  ];
  const utf8 = new TextEncoder().encode(input);
  const bitLen = utf8.length * 8;
  const bytes = Array.from(utf8);
  bytes.push(128);
  while (bytes.length % 64 !== 56) bytes.push(0);
  for (let i = 0; i < 8; i++) bytes.push(Math.floor(bitLen / Math.pow(2, i * 8)) & 255);
  let a0 = 1732584193, b0 = 4023233417, c0 = 2562383102, d0 = 271733878;
  for (let chunk = 0; chunk < bytes.length; chunk += 64) {
    const M = new Array(16);
    for (let j = 0; j < 16; j++) {
      const o = chunk + j * 4;
      M[j] = bytes[o] | bytes[o + 1] << 8 | bytes[o + 2] << 16 | bytes[o + 3] << 24;
    }
    let A = a0, B = b0, C = c0, D = d0;
    for (let i = 0; i < 64; i++) {
      let F, g;
      if (i < 16) {
        F = B & C | ~B & D;
        g = i;
      } else if (i < 32) {
        F = D & B | ~D & C;
        g = (5 * i + 1) % 16;
      } else if (i < 48) {
        F = B ^ C ^ D;
        g = (3 * i + 5) % 16;
      } else {
        F = C ^ (B | ~D);
        g = 7 * i % 16;
      }
      F = F + A + K[i] + M[g] | 0;
      A = D;
      D = C;
      C = B;
      B = B + rotl(F, S[i]) | 0;
    }
    a0 = a0 + A | 0;
    b0 = b0 + B | 0;
    c0 = c0 + C | 0;
    d0 = d0 + D | 0;
  }
  return toHex2(a0) + toHex2(b0) + toHex2(c0) + toHex2(d0);
}
__name(md53, "md5");
async function handlePostback10(request, env) {
  const url = new URL(request.url);
  let params = Object.fromEntries(url.searchParams.entries());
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
  const subId = String(params.subId || "");
  const transId = String(params.transId || "");
  const offerId = String(params.offer_id || "");
  const offerName = String(params.offer_name || "");
  const rewardRaw = params.reward;
  const reward = parseFloat(rewardRaw);
  const status = String(params.status || "1");
  const signature = String(params.signature || "");
  const secret = env.OFFERY_SECRET_KEY || "";
  if (!secret) return fail6("Server not configured (missing OFFERY_SECRET_KEY).", 500);
  const expected = md53(subId + transId + rewardRaw + secret);
  if (!signature || signature !== expected) {
    return fail6("Signature doesn't match.", 403);
  }
  if (!subId || !transId || !Number.isFinite(reward)) {
    return fail6("Missing or invalid parameters.", 400);
  }
  const userId = subId;
  const coins = Math.round(Math.abs(reward));
  console.log("offery-postback:", { userId, transId, offerId, offerName, coins, status });
  if (status === "2") {
    const existing = await env.DB.prepare(
      `SELECT id, coins_earned FROM offer_completions WHERE provider = 'offery' AND transaction_id = ? AND status = 'credited'`
    ).bind(transId).first();
    if (!existing) {
      return ok5();
    }
    await env.DB.prepare(
      `UPDATE users
       SET coins = MAX(coins - ?, 0),
           completed_offers = MAX(completed_offers - 1, 0),
           total_earning = MAX(total_earning - ?, 0)
       WHERE id = ?`
    ).bind(existing.coins_earned, existing.coins_earned, userId).run();
    await env.DB.prepare(`UPDATE offer_completions SET status = 'chargeback' WHERE id = ?`).bind(existing.id).run();
    return ok5();
  }
  const dup3 = await env.DB.prepare(
    `SELECT id FROM offer_completions WHERE provider = 'offery' AND transaction_id = ?`
  ).bind(transId).first();
  if (dup3) {
    return ok5();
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
    console.log("offery-postback: no matching user, recorded anyway", { userId, transId });
  }
  await env.DB.prepare(
    `INSERT INTO offer_completions (provider, user_id, offer_id, transaction_id, payout, coins_earned, status, created_at)
     VALUES ('offery', ?, ?, ?, ?, ?, 'credited', datetime('now'))`
  ).bind(userId, offerId, transId, parseFloat(params.payout) || 0, coins).run();
  return ok5();
}
__name(handlePostback10, "handlePostback");
async function onRequestPost27(context) {
  try {
    return await handlePostback10(context.request, context.env);
  } catch (err) {
    return fail6(err.message || "Server error", 500);
  }
}
__name(onRequestPost27, "onRequestPost");
async function onRequestGet24(context) {
  try {
    return await handlePostback10(context.request, context.env);
  } catch (err) {
    return fail6(err.message || "Server error", 500);
  }
}
__name(onRequestGet24, "onRequestGet");

// api/offers/paidbucksy-postback.js
function ok6() {
  return new Response("OK", { status: 200, headers: { "content-type": "text/plain" } });
}
__name(ok6, "ok");
function dup() {
  return new Response("DUP", { status: 200, headers: { "content-type": "text/plain" } });
}
__name(dup, "dup");
function fail7(message, status = 400) {
  console.error("paidbucksy-postback:", message);
  return new Response(message, { status, headers: { "content-type": "text/plain" } });
}
__name(fail7, "fail");
function md54(input) {
  function rotl(x, c) {
    return x << c | x >>> 32 - c;
  }
  __name(rotl, "rotl");
  function toHex2(num) {
    let s = "";
    for (let i = 0; i < 4; i++) s += (num >> i * 8 & 255).toString(16).padStart(2, "0");
    return s;
  }
  __name(toHex2, "toHex");
  const K = new Array(64);
  for (let i = 0; i < 64; i++) K[i] = Math.floor(Math.abs(Math.sin(i + 1)) * 4294967296) | 0;
  const S = [
    7,
    12,
    17,
    22,
    7,
    12,
    17,
    22,
    7,
    12,
    17,
    22,
    7,
    12,
    17,
    22,
    5,
    9,
    14,
    20,
    5,
    9,
    14,
    20,
    5,
    9,
    14,
    20,
    5,
    9,
    14,
    20,
    4,
    11,
    16,
    23,
    4,
    11,
    16,
    23,
    4,
    11,
    16,
    23,
    4,
    11,
    16,
    23,
    6,
    10,
    15,
    21,
    6,
    10,
    15,
    21,
    6,
    10,
    15,
    21,
    6,
    10,
    15,
    21
  ];
  const utf8 = new TextEncoder().encode(input);
  const bitLen = utf8.length * 8;
  const bytes = Array.from(utf8);
  bytes.push(128);
  while (bytes.length % 64 !== 56) bytes.push(0);
  for (let i = 0; i < 8; i++) bytes.push(Math.floor(bitLen / Math.pow(2, i * 8)) & 255);
  let a0 = 1732584193, b0 = 4023233417, c0 = 2562383102, d0 = 271733878;
  for (let chunk = 0; chunk < bytes.length; chunk += 64) {
    const M = new Array(16);
    for (let j = 0; j < 16; j++) {
      const o = chunk + j * 4;
      M[j] = bytes[o] | bytes[o + 1] << 8 | bytes[o + 2] << 16 | bytes[o + 3] << 24;
    }
    let A = a0, B = b0, C = c0, D = d0;
    for (let i = 0; i < 64; i++) {
      let F, g;
      if (i < 16) {
        F = B & C | ~B & D;
        g = i;
      } else if (i < 32) {
        F = D & B | ~D & C;
        g = (5 * i + 1) % 16;
      } else if (i < 48) {
        F = B ^ C ^ D;
        g = (3 * i + 5) % 16;
      } else {
        F = C ^ (B | ~D);
        g = 7 * i % 16;
      }
      F = F + A + K[i] + M[g] | 0;
      A = D;
      D = C;
      C = B;
      B = B + rotl(F, S[i]) | 0;
    }
    a0 = a0 + A | 0;
    b0 = b0 + B | 0;
    c0 = c0 + C | 0;
    d0 = d0 + D | 0;
  }
  return toHex2(a0) + toHex2(b0) + toHex2(c0) + toHex2(d0);
}
__name(md54, "md5");
async function handlePostback11(request, env) {
  const url = new URL(request.url);
  const params = Object.fromEntries(url.searchParams.entries());
  const userId = String(params.user_id || "");
  const transactionId = String(params.transaction_id || "");
  const campaignId = String(params.campaign_id || "");
  const offerName = String(params.offer_name || "");
  const rewardRaw = String(params.reward ?? "");
  const reward = parseFloat(rewardRaw);
  const status = String(params.status || "1");
  const signature = String(params.signature || "").toLowerCase();
  const secret = env.PAIDBUCKSY_SECRET_KEY || "";
  if (!secret) return fail7("Server not configured (missing PAIDBUCKSY_SECRET_KEY).", 500);
  const expected = md54(userId + transactionId + rewardRaw + secret);
  if (!signature || signature !== expected) {
    return fail7("Signature doesn't match.", 403);
  }
  if (!userId || !transactionId || !Number.isFinite(reward)) {
    return fail7("Missing or invalid parameters.", 400);
  }
  const coins = Math.round(Math.abs(reward));
  console.log("paidbucksy-postback:", { userId, transactionId, campaignId, offerName, coins, status });
  if (status === "2") {
    const existing2 = await env.DB.prepare(
      `SELECT id, user_id, coins_earned FROM offer_completions
       WHERE provider = 'paidbucksy' AND transaction_id = ? AND status = 'credited'`
    ).bind(transactionId).first();
    if (!existing2) {
      return ok6();
    }
    await env.DB.batch([
      env.DB.prepare(
        `UPDATE users
         SET coins = MAX(coins - ?, 0),
             completed_offers = MAX(completed_offers - 1, 0),
             total_earning = MAX(total_earning - ?, 0)
         WHERE id = ?`
      ).bind(existing2.coins_earned, existing2.coins_earned, existing2.user_id),
      env.DB.prepare(`UPDATE offer_completions SET status = 'chargeback' WHERE id = ?`).bind(existing2.id)
    ]);
    return ok6();
  }
  const existing = await env.DB.prepare(
    `SELECT id FROM offer_completions WHERE provider = 'paidbucksy' AND transaction_id = ?`
  ).bind(transactionId).first();
  if (existing) return dup();
  try {
    await env.DB.batch([
      env.DB.prepare(
        `INSERT INTO offer_completions (provider, user_id, offer_id, transaction_id, payout, coins_earned, status, created_at)
         VALUES ('paidbucksy', ?, ?, ?, ?, ?, 'credited', datetime('now'))`
      ).bind(userId, campaignId, transactionId, parseFloat(params.payout) || 0, coins),
      env.DB.prepare(
        `UPDATE users
         SET coins = coins + ?,
             completed_offers = completed_offers + 1,
             total_earning = total_earning + ?
         WHERE id = ?`
      ).bind(coins, coins, userId)
    ]);
  } catch (err) {
    const again = await env.DB.prepare(
      `SELECT id FROM offer_completions WHERE provider = 'paidbucksy' AND transaction_id = ?`
    ).bind(transactionId).first();
    if (again) return dup();
    throw err;
  }
  return ok6();
}
__name(handlePostback11, "handlePostback");
async function onRequestGet25(context) {
  try {
    return await handlePostback11(context.request, context.env);
  } catch (err) {
    return fail7(err.message || "Server error", 500);
  }
}
__name(onRequestGet25, "onRequestGet");
async function onRequestPost28(context) {
  try {
    return await handlePostback11(context.request, context.env);
  } catch (err) {
    return fail7(err.message || "Server error", 500);
  }
}
__name(onRequestPost28, "onRequestPost");

// api/offers/radientwall-postback.js
function textResponse(body, status = 200) {
  return new Response(body, { status, headers: { "content-type": "text/plain" } });
}
__name(textResponse, "textResponse");
function ok7() {
  return textResponse("OK", 200);
}
__name(ok7, "ok");
function dup2() {
  return textResponse("DUP", 200);
}
__name(dup2, "dup");
function fail8(message, status = 400) {
  console.error("radientwall-postback:", message);
  return textResponse(message, status);
}
__name(fail8, "fail");
function md55(input) {
  function rotl(x, c) {
    return x << c | x >>> 32 - c;
  }
  __name(rotl, "rotl");
  function toHex2(num) {
    let s = "";
    for (let i = 0; i < 4; i++) s += (num >> i * 8 & 255).toString(16).padStart(2, "0");
    return s;
  }
  __name(toHex2, "toHex");
  const K = new Array(64);
  for (let i = 0; i < 64; i++) K[i] = Math.floor(Math.abs(Math.sin(i + 1)) * 4294967296) | 0;
  const S = [
    7,
    12,
    17,
    22,
    7,
    12,
    17,
    22,
    7,
    12,
    17,
    22,
    7,
    12,
    17,
    22,
    5,
    9,
    14,
    20,
    5,
    9,
    14,
    20,
    5,
    9,
    14,
    20,
    5,
    9,
    14,
    20,
    4,
    11,
    16,
    23,
    4,
    11,
    16,
    23,
    4,
    11,
    16,
    23,
    4,
    11,
    16,
    23,
    6,
    10,
    15,
    21,
    6,
    10,
    15,
    21,
    6,
    10,
    15,
    21,
    6,
    10,
    15,
    21
  ];
  const utf8 = new TextEncoder().encode(input);
  const bitLen = utf8.length * 8;
  const bytes = Array.from(utf8);
  bytes.push(128);
  while (bytes.length % 64 !== 56) bytes.push(0);
  for (let i = 0; i < 8; i++) bytes.push(Math.floor(bitLen / Math.pow(2, i * 8)) & 255);
  let a0 = 1732584193, b0 = 4023233417, c0 = 2562383102, d0 = 271733878;
  for (let chunk = 0; chunk < bytes.length; chunk += 64) {
    const M = new Array(16);
    for (let j = 0; j < 16; j++) {
      const o = chunk + j * 4;
      M[j] = bytes[o] | bytes[o + 1] << 8 | bytes[o + 2] << 16 | bytes[o + 3] << 24;
    }
    let A = a0, B = b0, C = c0, D = d0;
    for (let i = 0; i < 64; i++) {
      let F, g;
      if (i < 16) {
        F = B & C | ~B & D;
        g = i;
      } else if (i < 32) {
        F = D & B | ~D & C;
        g = (5 * i + 1) % 16;
      } else if (i < 48) {
        F = B ^ C ^ D;
        g = (3 * i + 5) % 16;
      } else {
        F = C ^ (B | ~D);
        g = 7 * i % 16;
      }
      F = F + A + K[i] + M[g] | 0;
      A = D;
      D = C;
      C = B;
      B = B + rotl(F, S[i]) | 0;
    }
    a0 = a0 + A | 0;
    b0 = b0 + B | 0;
    c0 = c0 + C | 0;
    d0 = d0 + D | 0;
  }
  return toHex2(a0) + toHex2(b0) + toHex2(c0) + toHex2(d0);
}
__name(md55, "md5");
async function handlePostback12(request, env) {
  const url = new URL(request.url);
  let params = Object.fromEntries(url.searchParams.entries());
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
  const subId = String(params.subId || "");
  const transId = String(params.transId || "");
  const offerName = String(params.offer_name || "");
  const userIp = String(params.userIp || "");
  const country = String(params.country || "");
  const rewardRaw = params.reward;
  const reward = parseFloat(rewardRaw);
  const status = String(params.status || "1");
  const signature = String(params.signature || "");
  const secret = env.RADIENTWALL_SECRET_KEY || "";
  if (!secret) return fail8("Server not configured (missing RADIENTWALL_SECRET_KEY).", 500);
  const expected = md55(subId + transId + rewardRaw + secret);
  if (!signature || signature !== expected) {
    return fail8("Signature doesn't match.", 403);
  }
  if (!subId || !transId || !Number.isFinite(reward)) {
    return fail8("Missing or invalid parameters.", 400);
  }
  const userId = subId;
  const coins = Math.round(Math.abs(reward));
  console.log("radientwall-postback:", { userId, transId, offerName, userIp, country, coins, status });
  if (status === "2") {
    const existing = await env.DB.prepare(
      `SELECT id, coins_earned FROM offer_completions WHERE provider = 'radientwall' AND transaction_id = ? AND status = 'credited'`
    ).bind(transId).first();
    if (!existing) {
      return dup2();
    }
    await env.DB.prepare(
      `UPDATE users
       SET coins = MAX(coins - ?, 0),
           completed_offers = MAX(completed_offers - 1, 0),
           total_earning = MAX(total_earning - ?, 0)
       WHERE id = ?`
    ).bind(existing.coins_earned, existing.coins_earned, userId).run();
    await env.DB.prepare(`UPDATE offer_completions SET status = 'chargeback' WHERE id = ?`).bind(existing.id).run();
    return ok7();
  }
  const dupRow = await env.DB.prepare(
    `SELECT id FROM offer_completions WHERE provider = 'radientwall' AND transaction_id = ?`
  ).bind(transId).first();
  if (dupRow) {
    return dup2();
  }
  const update = await env.DB.prepare(
    `UPDATE users
     SET coins = coins + ?,
         completed_offers = completed_offers + 1,
         total_earning = total_earning + ?
     WHERE id = ?`
  ).bind(coins, coins, userId).run();
  if (!update.success || update.meta.changes === 0) {
    return fail8("User not found.", 404);
  }
  await env.DB.prepare(
    `INSERT INTO offer_completions (provider, user_id, offer_id, transaction_id, payout, coins_earned, status, created_at)
     VALUES ('radientwall', ?, ?, ?, ?, ?, 'credited', datetime('now'))`
  ).bind(userId, offerName || null, transId, parseFloat(params.payout) || 0, coins).run();
  return ok7();
}
__name(handlePostback12, "handlePostback");
async function onRequestPost29(context) {
  try {
    return await handlePostback12(context.request, context.env);
  } catch (err) {
    return fail8(err.message || "Server error", 500);
  }
}
__name(onRequestPost29, "onRequestPost");
async function onRequestGet26(context) {
  try {
    return await handlePostback12(context.request, context.env);
  } catch (err) {
    return fail8(err.message || "Server error", 500);
  }
}
__name(onRequestGet26, "onRequestGet");

// api/offers/revtoo-feed.js
var REVTOO_API_KEY = "8euee083znhqu99d3y17gzed8fqxc8";
async function onRequestGet27(context) {
  const { request, env } = context;
  const me = await getUserFromRequest(request, env.DB);
  if (!me) {
    return errorJson("Not signed in.", 401);
  }
  const feedUrl = `https://revtoo.com/api/offers/?api_key=${encodeURIComponent(REVTOO_API_KEY)}&user_id=${encodeURIComponent(me.id)}`;
  try {
    const res = await fetch(feedUrl, {
      headers: {
        // Some offerwall feeds reject requests with no browser-like UA.
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36 earnbangla-offerwall-proxy"
      }
    });
    if (!res.ok) {
      console.error("revtoo-feed: upstream status", res.status);
      return errorJson("Revtoo feed request failed.", 502);
    }
    const raw = await res.text();
    let data;
    try {
      data = JSON.parse(raw);
    } catch {
      console.error("revtoo-feed: non-JSON response:", raw.slice(0, 300));
      return errorJson("Revtoo returned an unexpected response.", 502);
    }
    if (data.success === false) {
      console.error("revtoo-feed: API error", data.status, data.message);
      return errorJson(data.message || "Revtoo API error.", 502);
    }
    const rows = Array.isArray(data.offers) ? data.offers : [];
    const offers = rows.map((row) => ({
      ...row,
      url: String(row.url || "").replace(/\[?USER_ID\]?/g, encodeURIComponent(me.id))
    }));
    return json2({ offers, raw: data });
  } catch (err) {
    console.error("revtoo-feed error:", err);
    return errorJson("Could not reach Revtoo.", 502);
  }
}
__name(onRequestGet27, "onRequestGet");

// api/offers/revtoo-postback.js
function ok8() {
  return new Response("ok", { status: 200, headers: { "content-type": "text/plain" } });
}
__name(ok8, "ok");
function fail9(message, status = 400) {
  console.error("revtoo-postback:", message);
  return new Response(message, { status, headers: { "content-type": "text/plain" } });
}
__name(fail9, "fail");
function md56(input) {
  function rotl(x, c) {
    return x << c | x >>> 32 - c;
  }
  __name(rotl, "rotl");
  function toHex2(num) {
    let s = "";
    for (let i = 0; i < 4; i++) s += (num >> i * 8 & 255).toString(16).padStart(2, "0");
    return s;
  }
  __name(toHex2, "toHex");
  const K = new Array(64);
  for (let i = 0; i < 64; i++) K[i] = Math.floor(Math.abs(Math.sin(i + 1)) * 4294967296) | 0;
  const S = [
    7,
    12,
    17,
    22,
    7,
    12,
    17,
    22,
    7,
    12,
    17,
    22,
    7,
    12,
    17,
    22,
    5,
    9,
    14,
    20,
    5,
    9,
    14,
    20,
    5,
    9,
    14,
    20,
    5,
    9,
    14,
    20,
    4,
    11,
    16,
    23,
    4,
    11,
    16,
    23,
    4,
    11,
    16,
    23,
    4,
    11,
    16,
    23,
    6,
    10,
    15,
    21,
    6,
    10,
    15,
    21,
    6,
    10,
    15,
    21,
    6,
    10,
    15,
    21
  ];
  const utf8 = new TextEncoder().encode(input);
  const bitLen = utf8.length * 8;
  const bytes = Array.from(utf8);
  bytes.push(128);
  while (bytes.length % 64 !== 56) bytes.push(0);
  for (let i = 0; i < 8; i++) bytes.push(Math.floor(bitLen / Math.pow(2, i * 8)) & 255);
  let a0 = 1732584193, b0 = 4023233417, c0 = 2562383102, d0 = 271733878;
  for (let chunk = 0; chunk < bytes.length; chunk += 64) {
    const M = new Array(16);
    for (let j = 0; j < 16; j++) {
      const o = chunk + j * 4;
      M[j] = bytes[o] | bytes[o + 1] << 8 | bytes[o + 2] << 16 | bytes[o + 3] << 24;
    }
    let A = a0, B = b0, C = c0, D = d0;
    for (let i = 0; i < 64; i++) {
      let F, g;
      if (i < 16) {
        F = B & C | ~B & D;
        g = i;
      } else if (i < 32) {
        F = D & B | ~D & C;
        g = (5 * i + 1) % 16;
      } else if (i < 48) {
        F = B ^ C ^ D;
        g = (3 * i + 5) % 16;
      } else {
        F = C ^ (B | ~D);
        g = 7 * i % 16;
      }
      F = F + A + K[i] + M[g] | 0;
      A = D;
      D = C;
      C = B;
      B = B + rotl(F, S[i]) | 0;
    }
    a0 = a0 + A | 0;
    b0 = b0 + B | 0;
    c0 = c0 + C | 0;
    d0 = d0 + D | 0;
  }
  return toHex2(a0) + toHex2(b0) + toHex2(c0) + toHex2(d0);
}
__name(md56, "md5");
async function handlePostback13(request, env) {
  const url = new URL(request.url);
  let params = Object.fromEntries(url.searchParams.entries());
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
  const subId = String(params.subId || "");
  const transId = String(params.transId || "");
  const offerId = String(params.offer_id || "");
  const offerName = String(params.offer_name || "");
  const rewardRaw = params.reward;
  const reward = parseFloat(rewardRaw);
  const status = String(params.status || "1");
  const signature = String(params.signature || "");
  const secret = env.REVTOO_SECRET_KEY || "";
  if (!secret) return fail9("Server not configured (missing REVTOO_SECRET_KEY).", 500);
  const expected = md56(subId + transId + rewardRaw + secret);
  if (!signature || signature !== expected) {
    return fail9("Signature doesn't match.", 403);
  }
  if (!subId || !transId || !Number.isFinite(reward)) {
    return fail9("Missing or invalid parameters.", 400);
  }
  const userId = subId;
  const coins = Math.round(Math.abs(reward));
  console.log("revtoo-postback:", { userId, transId, offerId, offerName, coins, status });
  if (status === "2") {
    const existing = await env.DB.prepare(
      `SELECT id, coins_earned FROM offer_completions WHERE provider = 'revtoo' AND transaction_id = ? AND status = 'credited'`
    ).bind(transId).first();
    if (!existing) {
      return ok8();
    }
    await env.DB.prepare(
      `UPDATE users
       SET coins = MAX(coins - ?, 0),
           completed_offers = MAX(completed_offers - 1, 0),
           total_earning = MAX(total_earning - ?, 0)
       WHERE id = ?`
    ).bind(existing.coins_earned, existing.coins_earned, userId).run();
    await env.DB.prepare(`UPDATE offer_completions SET status = 'chargeback' WHERE id = ?`).bind(existing.id).run();
    return ok8();
  }
  const dup3 = await env.DB.prepare(
    `SELECT id FROM offer_completions WHERE provider = 'revtoo' AND transaction_id = ?`
  ).bind(transId).first();
  if (dup3) {
    return ok8();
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
    console.log("revtoo-postback: no matching user, recorded anyway", { userId, transId });
  }
  await env.DB.prepare(
    `INSERT INTO offer_completions (provider, user_id, offer_id, transaction_id, payout, coins_earned, status, created_at)
     VALUES ('revtoo', ?, ?, ?, ?, ?, 'credited', datetime('now'))`
  ).bind(userId, offerId, transId, parseFloat(params.payout) || 0, coins).run();
  return ok8();
}
__name(handlePostback13, "handlePostback");
async function onRequestPost30(context) {
  try {
    return await handlePostback13(context.request, context.env);
  } catch (err) {
    return fail9(err.message || "Server error", 500);
  }
}
__name(onRequestPost30, "onRequestPost");
async function onRequestGet28(context) {
  try {
    return await handlePostback13(context.request, context.env);
  } catch (err) {
    return fail9(err.message || "Server error", 500);
  }
}
__name(onRequestGet28, "onRequestGet");

// api/offers/taskwall-feed.js
var TASKWALL_APP_KEY = "35e67766abe0e8b9a6aa0ae5ff0cd090";
async function onRequestGet29(context) {
  const { request, env } = context;
  const me = await getUserFromRequest(request, env.DB);
  if (!me) {
    return errorJson("Not signed in.", 401);
  }
  const country = request.headers.get("CF-IPCountry") || "";
  const os = detectOs(request.headers.get("User-Agent") || "");
  const feedUrl = `https://wall.taskwall.io/api/?app_id=${encodeURIComponent(TASKWALL_APP_KEY)}&userid=${encodeURIComponent(me.id)}` + (os ? `&os=${encodeURIComponent(os)}` : "") + (country ? `&country=${encodeURIComponent(country)}` : "");
  try {
    const res = await fetch(feedUrl, {
      headers: {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36 earnbangla-offerwall-proxy"
      }
    });
    if (!res.ok) {
      console.error("taskwall-feed: upstream status", res.status);
      return errorJson("TaskWall feed request failed.", 502);
    }
    const raw = await res.text();
    let data;
    try {
      data = JSON.parse(raw);
    } catch {
      console.error("taskwall-feed: non-JSON response:", raw.slice(0, 300));
      return errorJson("TaskWall returned an unexpected response.", 502);
    }
    if (data.success !== true) {
      console.error("taskwall-feed: upstream error:", raw.slice(0, 300));
      return errorJson(data.message || "TaskWall feed error.", 502);
    }
    const offers = (Array.isArray(data.offers) ? data.offers : []).map(normalizeTaskwallOffer);
    return json2({ offers, raw: data });
  } catch (err) {
    console.error("taskwall-feed error:", err);
    return errorJson("Could not reach TaskWall.", 502);
  }
}
__name(onRequestGet29, "onRequestGet");
function normalizeTaskwallOffer(o) {
  const amount = o.user_amount != null && o.user_amount !== "" ? parseFloat(o.user_amount) : parseFloat(o.payout || 0) * 1e3;
  let description = o.description || "";
  if (o.multi_event && Array.isArray(o.events) && o.events.length) {
    description += ` (${o.events.length}\u099F\u09BE \u09A7\u09BE\u09AA\u09C7 \u09B8\u09AE\u09CD\u09AA\u09C2\u09B0\u09CD\u09A3 \u0995\u09B0\u09A4\u09C7 \u09B9\u09AC\u09C7)`;
  }
  return {
    id: o.offer_id,
    title: o.title,
    description,
    image: o.icon,
    link: o.link,
    reward: amount
  };
}
__name(normalizeTaskwallOffer, "normalizeTaskwallOffer");
function detectOs(ua) {
  const s = ua.toLowerCase();
  if (/android/.test(s)) return "android";
  if (/iphone|ipad|ipod/.test(s)) return "ios";
  return "desktop";
}
__name(detectOs, "detectOs");

// api/offers/taskwall-postback.js
function ok9() {
  return new Response("OK", { status: 200, headers: { "content-type": "text/plain" } });
}
__name(ok9, "ok");
function fail10(message, status = 400) {
  console.error("taskwall-postback:", message);
  return new Response(message, { status, headers: { "content-type": "text/plain" } });
}
__name(fail10, "fail");
async function readParams6(request) {
  const url = new URL(request.url);
  const params = Object.fromEntries(url.searchParams.entries());
  if (Object.keys(params).length > 0) {
    return params;
  }
  if (request.method === "POST") {
    try {
      const contentType = request.headers.get("content-type") || "";
      if (contentType.includes("application/json")) {
        return await request.json();
      }
      if (contentType.includes("form")) {
        const formData = await request.formData();
        return Object.fromEntries(formData.entries());
      }
    } catch {
    }
  }
  return params;
}
__name(readParams6, "readParams");
async function handlePostback14(request, env) {
  const debugRawBody = await request.clone().text().catch(() => "<unreadable>");
  console.log("taskwall-postback: DEBUG incoming request", {
    method: request.method,
    contentType: request.headers.get("content-type"),
    url: request.url,
    rawBody: debugRawBody
  });
  const params = await readParams6(request);
  const userId = String(params.userid || "");
  const password = String(params.password || "");
  const offerId = String(params.offer_id || "");
  const offerName = String(params.offer_name || "");
  const amount = parseFloat(params.user_amount);
  const payout = parseFloat(params.payout) || 0;
  const expectedPassword = env.TASKWALL_POSTBACK_PASSWORD || "";
  if (!expectedPassword) {
    return fail10("Server not configured (missing TASKWALL_POSTBACK_PASSWORD).", 500);
  }
  if (!password || password !== expectedPassword) {
    return fail10("Invalid password.", 403);
  }
  if (!userId || !Number.isFinite(amount)) {
    return fail10("Missing or invalid parameters.", 400);
  }
  const coins = Math.round(Math.abs(amount));
  const transId = `taskwall-${userId}-${offerId}`;
  console.log("taskwall-postback:", { userId, transId, offerId, offerName, coins, payout });
  const dup3 = await env.DB.prepare(
    `SELECT id FROM offer_completions WHERE provider = 'taskwall' AND transaction_id = ?`
  ).bind(transId).first();
  if (dup3) {
    return ok9();
  }
  const update = await env.DB.prepare(
    `UPDATE users
     SET coins = coins + ?,
         completed_offers = completed_offers + 1,
         total_earning = total_earning + ?
     WHERE id = ?`
  ).bind(coins, coins, userId).run();
  if (!update.success || update.meta.changes === 0) {
    return fail10("User not found.", 404);
  }
  await env.DB.prepare(
    `INSERT INTO offer_completions (provider, user_id, offer_id, transaction_id, payout, coins_earned, status, created_at)
     VALUES ('taskwall', ?, ?, ?, ?, ?, 'credited', datetime('now'))`
  ).bind(userId, offerId, transId, payout, coins).run();
  return ok9();
}
__name(handlePostback14, "handlePostback");
async function onRequestPost31(context) {
  try {
    return await handlePostback14(context.request, context.env);
  } catch (err) {
    return fail10(err.message || "Server error", 500);
  }
}
__name(onRequestPost31, "onRequestPost");
async function onRequestGet30(context) {
  try {
    return await handlePostback14(context.request, context.env);
  } catch (err) {
    return fail10(err.message || "Server error", 500);
  }
}
__name(onRequestGet30, "onRequestGet");

// api/offers/vortexwall-postback.js
var PROVIDER2 = "vortexwall";
function timingSafeEqual2(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) {
    return false;
  }
  let mismatch = 0;
  for (let i = 0; i < a.length; i++) {
    mismatch |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return mismatch === 0;
}
__name(timingSafeEqual2, "timingSafeEqual");
async function sha256Hex3(input) {
  const data = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, "0")).join("");
}
__name(sha256Hex3, "sha256Hex");
function jsonResponse2(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" }
  });
}
__name(jsonResponse2, "jsonResponse");
function readParams7(request) {
  const url = new URL(request.url);
  const q = url.searchParams;
  return {
    userId: q.get("identity_id") || "",
    campaignId: q.get("campaign_id") || "",
    campaignName: q.get("campaign_name") || "",
    payout: q.get("payout") || "0",
    points: q.get("points") || "0",
    txid: q.get("txid") || "",
    result: q.get("result") || "",
    hash: (q.get("hash") || "").trim().toLowerCase()
  };
}
__name(readParams7, "readParams");
async function handleCompleted(p, env) {
  const points = Math.max(0, Math.round(Number.parseFloat(p.points) || 0));
  const payout = Number.parseFloat(p.payout) || 0;
  const existing = await env.DB.prepare(
    "SELECT id FROM offer_completions WHERE provider = ? AND transaction_id = ? AND status = 'credited'"
  ).bind(PROVIDER2, p.txid).first();
  if (existing) {
    console.log("VW DUPLICATE", p.txid);
    return jsonResponse2({ status: "duplicate" }, 200);
  }
  const update = await env.DB.prepare(
    `UPDATE users
     SET coins = coins + ?,
         completed_offers = completed_offers + 1,
         total_earning = total_earning + ?
     WHERE id = ?`
  ).bind(points, payout, p.userId).run();
  const matched = !!(update.meta && update.meta.changes > 0);
  if (!matched) {
    console.log("VW no_matching_user, recorded anyway | id:", p.userId, "| tx:", p.txid);
  }
  await env.DB.prepare(
    `INSERT INTO offer_completions
       (provider, user_id, offer_id, transaction_id, payout, coins_earned, status, created_at)
     VALUES (?, ?, ?, ?, ?, ?, 'credited', datetime('now'))`
  ).bind(PROVIDER2, p.userId, p.campaignId, p.txid, payout, points).run();
  console.log("VW CREDITED | user:", p.userId, "| coins:", points, "| matched:", matched);
  return jsonResponse2({ status: "credited", coins: points, user_matched: matched }, 200);
}
__name(handleCompleted, "handleCompleted");
async function handleRejected(p, env) {
  const original = await env.DB.prepare(
    "SELECT id, user_id, payout, coins_earned FROM offer_completions WHERE provider = ? AND transaction_id = ? AND status = 'credited'"
  ).bind(PROVIDER2, p.txid).first();
  if (!original) {
    console.log("VW rejected_no_matching_credit | tx:", p.txid, "| user:", p.userId);
    return jsonResponse2({ status: "ignored", reason: "no matching credited txn" }, 200);
  }
  const alreadyReversed = await env.DB.prepare(
    "SELECT id FROM offer_completions WHERE provider = ? AND transaction_id = ? AND status = 'reversed'"
  ).bind(PROVIDER2, p.txid).first();
  if (alreadyReversed) {
    console.log("VW rejected_already_reversed | tx:", p.txid);
    return jsonResponse2({ status: "duplicate" }, 200);
  }
  if (original.user_id !== p.userId) {
    console.log(
      "VW rejected_user_mismatch | tx:",
      p.txid,
      "| original:",
      original.user_id,
      "| postback:",
      p.userId
    );
    return jsonResponse2({ status: "ignored", reason: "user mismatch" }, 200);
  }
  await env.DB.prepare(
    `UPDATE users
     SET coins = MAX(0, coins - ?),
         completed_offers = MAX(0, completed_offers - 1),
         total_earning = MAX(0, total_earning - ?)
     WHERE id = ?`
  ).bind(original.coins_earned, original.payout, p.userId).run();
  await env.DB.prepare(
    `INSERT INTO offer_completions
       (provider, user_id, offer_id, transaction_id, payout, coins_earned, status, created_at)
     VALUES (?, ?, ?, ?, ?, ?, 'reversed', datetime('now'))`
  ).bind(PROVIDER2, p.userId, p.campaignId, p.txid, -original.payout, -original.coins_earned).run();
  console.log("VW REVERSED | user:", p.userId, "| coins:", original.coins_earned, "| tx:", p.txid);
  return jsonResponse2({ status: "reversed" }, 200);
}
__name(handleRejected, "handleRejected");
async function handlePostback15(request, env) {
  const p = readParams7(request);
  console.log(
    "VW received | result:",
    p.result,
    "| user:",
    p.userId,
    "| camp:",
    p.campaignId,
    "| tx:",
    p.txid,
    "| hasHash:",
    !!p.hash
  );
  if (!p.userId || !p.campaignId || !p.txid) {
    console.log("VW FAIL missing_params");
    return jsonResponse2(
      { status: "error", message: "Missing identity_id, campaign_id, or txid." },
      400
    );
  }
  const secret = (env.VORTEXWALL_SECRET_KEY || "").trim();
  if (!secret) {
    console.log("VW FAIL no_secret_configured");
    return jsonResponse2({ status: "error", message: "Server not configured." }, 500);
  }
  const expectedHash = await sha256Hex3(p.userId + p.campaignId + p.txid + secret);
  if (!timingSafeEqual2(p.hash, expectedHash)) {
    console.log(
      "VW FAIL bad_signature | got:",
      p.hash.slice(0, 8),
      "| expected:",
      expectedHash.slice(0, 8),
      "| secretLen:",
      secret.length
    );
    return jsonResponse2({ status: "error", message: "Invalid signature." }, 403);
  }
  console.log("VW signature_ok");
  if (p.result === "completed") {
    return handleCompleted(p, env);
  }
  if (p.result === "rejected") {
    return handleRejected(p, env);
  }
  console.log("VW IGNORED unrecognized_result:", p.result, "| tx:", p.txid);
  return jsonResponse2({ status: "ignored", result: p.result }, 200);
}
__name(handlePostback15, "handlePostback");
async function safeHandle(context) {
  try {
    return await handlePostback15(context.request, context.env);
  } catch (err) {
    console.log("VW EXCEPTION", err && err.message ? err.message : String(err));
    return jsonResponse2({ status: "error", message: "Server error." }, 500);
  }
}
__name(safeHandle, "safeHandle");
async function onRequestGet31(context) {
  return safeHandle(context);
}
__name(onRequestGet31, "onRequestGet");
async function onRequestPost32(context) {
  return safeHandle(context);
}
__name(onRequestPost32, "onRequestPost");

// api/profile/update.js
var VALID_AVATARS = ["avc1", "avc2", "avc3", "avc4", "avc5", "avc6"];
async function onRequestPost33({ request, env }) {
  const db = env.DB;
  const user = await getUserFromRequest(request, db);
  if (!user) {
    return errorJson("Not signed in.", 401);
  }
  let body;
  try {
    body = await request.json();
  } catch {
    return errorJson("Invalid request body.");
  }
  const updates = [];
  const values = [];
  if (typeof body.username === "string") {
    const username = body.username.trim();
    if (username.length < 3 || username.length > 24) {
      return errorJson("Username must be 3-24 characters.");
    }
    if (username !== user.username) {
      const clash = await db.prepare("SELECT id FROM users WHERE username = ? AND id != ?").bind(username, user.id).first();
      if (clash) {
        return errorJson("That username is already taken.");
      }
    }
    updates.push("username = ?");
    values.push(username);
  }
  if (typeof body.avatar === "string") {
    if (!VALID_AVATARS.includes(body.avatar)) {
      return errorJson("Invalid avatar.");
    }
    updates.push("avatar = ?");
    values.push(body.avatar);
  }
  if (typeof body.isPrivate === "boolean") {
    updates.push("is_private = ?");
    values.push(body.isPrivate ? 1 : 0);
  }
  if (updates.length === 0) {
    return errorJson("Nothing to update.");
  }
  values.push(user.id);
  await db.prepare(`UPDATE users SET ${updates.join(", ")} WHERE id = ?`).bind(...values).run();
  const updated = await db.prepare("SELECT * FROM users WHERE id = ?").bind(user.id).first();
  return json2({ user: publicUser(updated) });
}
__name(onRequestPost33, "onRequestPost");

// api/withdraw/request.js
var VALID_METHODS = ["litecoin", "binance"];
var MIN_COINS = 200;
var COINS_PER_DOLLAR3 = 1e3;
async function onRequestPost34({ request, env }) {
  try {
    const db = env.DB;
    const user = await getUserFromRequest(request, db);
    if (!user) {
      return errorJson("Not signed in.", 401);
    }
    let body;
    try {
      body = await request.json();
    } catch {
      return errorJson("Invalid request body.");
    }
    const { method, address } = body;
    if (!VALID_METHODS.includes(method)) {
      return errorJson("Invalid withdrawal method.");
    }
    const addressTrimmed = typeof address === "string" ? address.trim() : "";
    if (addressTrimmed.length < 4) {
      return errorJson("Please enter a valid withdrawal address.");
    }
    const coinsRequested = Math.round(Number(body.coinsUsed));
    if (!Number.isFinite(coinsRequested) || coinsRequested < MIN_COINS) {
      return errorJson(
        `Minimum withdrawal is ${MIN_COINS} coins ($${(MIN_COINS / COINS_PER_DOLLAR3).toFixed(2)}).`
      );
    }
    if (coinsRequested > user.coins) {
      return errorJson("You don't have enough coins for this withdrawal.");
    }
    const amountUsd = coinsRequested / COINS_PER_DOLLAR3;
    const id = newId();
    const now = Date.now();
    const updateResult = await db.prepare("UPDATE users SET coins = coins - ? WHERE id = ? AND coins >= ?").bind(coinsRequested, user.id, coinsRequested).run();
    if (!updateResult.meta || updateResult.meta.changes === 0) {
      return errorJson("You don't have enough coins for this withdrawal.");
    }
    await db.prepare(
      "INSERT INTO withdrawals (id, user_id, method, address, amount_usd, coins_used, status, created_at) VALUES (?, ?, ?, ?, ?, ?, 'pending', ?)"
    ).bind(id, user.id, method, addressTrimmed, amountUsd, coinsRequested, now).run();
    const updatedUser = await db.prepare("SELECT * FROM users WHERE id = ?").bind(user.id).first();
    return json2({
      user: publicUser(updatedUser),
      withdrawal: {
        id,
        method,
        address: addressTrimmed,
        amountUsd,
        coinsUsed: coinsRequested,
        status: "pending",
        createdAt: now
      }
    });
  } catch (err) {
    console.error("withdraw/request POST error:", err);
    return errorJson("Server error: " + (err && err.message ? err.message : String(err)), 500);
  }
}
__name(onRequestPost34, "onRequestPost");
async function onRequestGet32({ request, env }) {
  try {
    const db = env.DB;
    const user = await getUserFromRequest(request, db);
    if (!user) {
      return errorJson("Not signed in.", 401);
    }
    const { results } = await db.prepare(
      "SELECT id, method, address, amount_usd, coins_used, status, created_at FROM withdrawals WHERE user_id = ? ORDER BY created_at DESC LIMIT 50"
    ).bind(user.id).all();
    const withdrawals = results.map((row) => ({
      id: row.id,
      method: row.method,
      address: row.address,
      amountUsd: row.amount_usd,
      coinsUsed: row.coins_used,
      status: row.status,
      createdAt: row.created_at
    }));
    return json2({ withdrawals });
  } catch (err) {
    console.error("withdraw/request GET error:", err);
    return errorJson("Server error: " + (err && err.message ? err.message : String(err)), 500);
  }
}
__name(onRequestGet32, "onRequestGet");

// api/offers/primewall-postback.js
var REQUIRE_SIGNATURE = false;
function verifySignature(params, secret) {
  return true;
}
__name(verifySignature, "verifySignature");
async function onRequest(context) {
  const { request, env } = context;
  let params;
  if (request.method === "GET") {
    params = Object.fromEntries(new URL(request.url).searchParams.entries());
  } else {
    try {
      const body = await request.json().catch(() => null);
      params = body || Object.fromEntries(new URL(request.url).searchParams.entries());
    } catch {
      params = Object.fromEntries(new URL(request.url).searchParams.entries());
    }
  }
  console.log("===== Prime Wall postback =====");
  console.log("method:", request.method);
  console.log("params:", JSON.stringify(params));
  console.log("================================");
  const userId = params.subId ?? null;
  const transId = params.transId ?? null;
  const rewardCoins = Math.round(parseFloat(params.reward ?? 0)) || 0;
  const payoutUsd = parseFloat(params.payout ?? 0) || 0;
  const statusRaw = params.status ?? "1";
  const type = (params.type ?? "").toLowerCase();
  if (!userId || !transId) {
    return new Response("missing subId or transId", { status: 400 });
  }
  if (REQUIRE_SIGNATURE) {
    const secret = env.PRIMEWALL_SECRET_KEY;
    if (!secret || !verifySignature(params, secret)) {
      return new Response("invalid signature", { status: 403 });
    }
  }
  const coins = rewardCoins;
  const isChargeback = type === "reversal" || type === "chargeback" || statusRaw === "0";
  const db = env.DB;
  try {
    const existing = await db.prepare("SELECT id, status, coins_earned FROM offer_completions WHERE provider = ? AND transaction_id = ?").bind("primewall", transId).first();
    if (isChargeback) {
      if (!existing || existing.status === "chargeback") {
        return new Response("ok");
      }
      const refund = existing.coins_earned || 0;
      await db.batch([
        db.prepare(
          `UPDATE users
           SET coins = MAX(0, coins - ?),
               completed_offers = MAX(0, completed_offers - 1),
               total_earning = MAX(0, total_earning - ?)
           WHERE id = ?`
        ).bind(refund, refund, userId),
        db.prepare("UPDATE offer_completions SET status = ? WHERE id = ?").bind("chargeback", existing.id)
      ]);
      return new Response("ok");
    }
    if (existing) {
      return new Response("ok");
    }
    await db.batch([
      db.prepare(
        `UPDATE users
         SET coins = coins + ?,
             completed_offers = completed_offers + 1,
             total_earning = total_earning + ?
         WHERE id = ?`
      ).bind(coins, coins, userId),
      db.prepare(
        `INSERT INTO offer_completions
           (provider, user_id, offer_id, transaction_id, payout, coins_earned, status, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now'))`
      ).bind("primewall", userId, params.uuid ?? "", transId, payoutUsd, coins, "credited")
    ]);
    return new Response("ok");
  } catch (err) {
    console.error("Prime Wall postback error:", err);
    return new Response("ok");
  }
}
__name(onRequest, "onRequest");

// api/activity.js
var LIMIT = 0;
var TZ2 = "+6 hours";
async function onRequestGet33(context) {
  const { env } = context;
  try {
    const { results } = await env.DB.prepare(
      `SELECT u.username AS username,
              oc.user_id AS user_id,
              oc.provider AS provider,
              oc.coins_earned AS coins,
              strftime('%m/%d/%Y', oc.created_at, '${TZ2}') AS day
         FROM offer_completions oc
         LEFT JOIN users u ON u.id = oc.user_id
        WHERE oc.status = 'credited'
          AND oc.coins_earned > 0
          AND date(oc.created_at, '${TZ2}') = date('now', '${TZ2}')
        ORDER BY oc.id DESC
        LIMIT ?`
    ).bind(LIMIT).all();
    const activity = (results || []).map((r) => ({
      username: r.username || String(r.user_id || "User"),
      // username না মিললে offer_completions-এর user_id দেখাবে
      provider: r.provider,
      coinsEarned: Math.round(r.coins),
      date: r.day
      // MM/DD/YYYY
    }));
    return new Response(JSON.stringify({ activity }), {
      headers: {
        "Content-Type": "application/json",
        "Cache-Control": "no-store"
      }
    });
  } catch (e) {
    console.log("activity error", e && e.message);
    return new Response(
      JSON.stringify({ activity: [], error: String(e && e.message || e) }),
      { headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } }
    );
  }
}
__name(onRequestGet33, "onRequestGet");

// api/leaderboard.js
var RANK_PRIZES = {
  1: 2e3,
  2: 1700,
  3: 1500,
  4: 1300,
  5: 1e3,
  6: 900,
  7: 700,
  8: 500,
  9: 300,
  10: 100
};
var LIMIT2 = 50;
function prizeFor(rank) {
  return RANK_PRIZES[rank] || 0;
}
__name(prizeFor, "prizeFor");
async function onRequestGet34(context) {
  const { env, request } = context;
  try {
    const { results } = await env.DB.prepare(
      `SELECT id, username, avatar, coins
       FROM users
       WHERE is_private = 0
       ORDER BY coins DESC, created_at ASC
       LIMIT ?`
    ).bind(LIMIT2).all();
    const entries = results.map((u, i) => ({
      rank: i + 1,
      username: u.username,
      avatar: u.avatar,
      coins: u.coins,
      prize: prizeFor(i + 1)
    }));
    let your_rank = null;
    const me = await getUserFromRequest(request, env.DB);
    if (me && me.is_private === 0) {
      const higherRow = await env.DB.prepare(
        `SELECT COUNT(*) as higher
         FROM users
         WHERE is_private = 0
           AND (coins > ? OR (coins = ? AND created_at < ?))`
      ).bind(me.coins, me.coins, me.created_at).first();
      your_rank = higherRow.higher + 1;
    }
    return json2({ your_rank, entries });
  } catch (err) {
    return errorJson("Failed to load leaderboard", 500);
  }
}
__name(onRequestGet34, "onRequestGet");

// ../.wrangler/tmp/pages-6XMtOW/functionsRoutes-0.609934068187671.mjs
var routes = [
  {
    routePath: "/api/admin/activity-log",
    mountPath: "/api/admin",
    method: "GET",
    middlewares: [],
    modules: [onRequestGet]
  },
  {
    routePath: "/api/admin/dashboard-stats",
    mountPath: "/api/admin",
    method: "GET",
    middlewares: [],
    modules: [onRequestGet2]
  },
  {
    routePath: "/api/admin/login",
    mountPath: "/api/admin",
    method: "POST",
    middlewares: [],
    modules: [onRequestPost]
  },
  {
    routePath: "/api/admin/logout",
    mountPath: "/api/admin",
    method: "POST",
    middlewares: [],
    modules: [onRequestPost2]
  },
  {
    routePath: "/api/admin/me",
    mountPath: "/api/admin",
    method: "GET",
    middlewares: [],
    modules: [onRequestGet3]
  },
  {
    routePath: "/api/admin/users",
    mountPath: "/api/admin",
    method: "GET",
    middlewares: [],
    modules: [onRequestGet4]
  },
  {
    routePath: "/api/admin/withdrawals",
    mountPath: "/api/admin",
    method: "GET",
    middlewares: [],
    modules: [onRequestGet5]
  },
  {
    routePath: "/api/admin/withdrawals-update",
    mountPath: "/api/admin",
    method: "POST",
    middlewares: [],
    modules: [onRequestPost3]
  },
  {
    routePath: "/api/auth/forgot-password",
    mountPath: "/api/auth",
    method: "POST",
    middlewares: [],
    modules: [onRequestPost4]
  },
  {
    routePath: "/api/auth/login",
    mountPath: "/api/auth",
    method: "POST",
    middlewares: [],
    modules: [onRequestPost5]
  },
  {
    routePath: "/api/auth/logout",
    mountPath: "/api/auth",
    method: "POST",
    middlewares: [],
    modules: [onRequestPost6]
  },
  {
    routePath: "/api/auth/me",
    mountPath: "/api/auth",
    method: "GET",
    middlewares: [],
    modules: [onRequestGet6]
  },
  {
    routePath: "/api/auth/register",
    mountPath: "/api/auth",
    method: "POST",
    middlewares: [],
    modules: [onRequestPost7]
  },
  {
    routePath: "/api/auth/reset-password",
    mountPath: "/api/auth",
    method: "POST",
    middlewares: [],
    modules: [onRequestPost8]
  },
  {
    routePath: "/api/desk/earnings",
    mountPath: "/api/desk",
    method: "GET",
    middlewares: [],
    modules: [onRequestGet7]
  },
  {
    routePath: "/api/desk/forgot-password",
    mountPath: "/api/desk",
    method: "POST",
    middlewares: [],
    modules: [onRequestPost9]
  },
  {
    routePath: "/api/desk/login",
    mountPath: "/api/desk",
    method: "POST",
    middlewares: [],
    modules: [onRequestPost10]
  },
  {
    routePath: "/api/desk/logout",
    mountPath: "/api/desk",
    method: "POST",
    middlewares: [],
    modules: [onRequestPost11]
  },
  {
    routePath: "/api/desk/me",
    mountPath: "/api/desk",
    method: "GET",
    middlewares: [],
    modules: [onRequestGet8]
  },
  {
    routePath: "/api/desk/members",
    mountPath: "/api/desk",
    method: "GET",
    middlewares: [],
    modules: [onRequestGet9]
  },
  {
    routePath: "/api/desk/members",
    mountPath: "/api/desk",
    method: "POST",
    middlewares: [],
    modules: [onRequestPost12]
  },
  {
    routePath: "/api/desk/reset-password",
    mountPath: "/api/desk",
    method: "POST",
    middlewares: [],
    modules: [onRequestPost13]
  },
  {
    routePath: "/api/desk/signup-request",
    mountPath: "/api/desk",
    method: "POST",
    middlewares: [],
    modules: [onRequestPost14]
  },
  {
    routePath: "/api/desk/signup-verify",
    mountPath: "/api/desk",
    method: "POST",
    middlewares: [],
    modules: [onRequestPost15]
  },
  {
    routePath: "/api/desk/task-open",
    mountPath: "/api/desk",
    method: "POST",
    middlewares: [],
    modules: [onRequestPost16]
  },
  {
    routePath: "/api/desk/tasks",
    mountPath: "/api/desk",
    method: "GET",
    middlewares: [],
    modules: [onRequestGet10]
  },
  {
    routePath: "/api/desk/withdraw",
    mountPath: "/api/desk",
    method: "GET",
    middlewares: [],
    modules: [onRequestGet11]
  },
  {
    routePath: "/api/desk/withdraw",
    mountPath: "/api/desk",
    method: "POST",
    middlewares: [],
    modules: [onRequestPost17]
  },
  {
    routePath: "/api/offers/adbreakmedia-postback",
    mountPath: "/api/offers",
    method: "GET",
    middlewares: [],
    modules: [onRequestGet12]
  },
  {
    routePath: "/api/offers/adbreakmedia-postback",
    mountPath: "/api/offers",
    method: "POST",
    middlewares: [],
    modules: [onRequestPost18]
  },
  {
    routePath: "/api/offers/adloot-postback",
    mountPath: "/api/offers",
    method: "GET",
    middlewares: [],
    modules: [onRequestGet13]
  },
  {
    routePath: "/api/offers/adloot-postback",
    mountPath: "/api/offers",
    method: "POST",
    middlewares: [],
    modules: [onRequestPost19]
  },
  {
    routePath: "/api/offers/admantum-feed",
    mountPath: "/api/offers",
    method: "GET",
    middlewares: [],
    modules: [onRequestGet14]
  },
  {
    routePath: "/api/offers/admantum-postback",
    mountPath: "/api/offers",
    method: "GET",
    middlewares: [],
    modules: [onRequestGet15]
  },
  {
    routePath: "/api/offers/admantum-postback",
    mountPath: "/api/offers",
    method: "POST",
    middlewares: [],
    modules: [onRequestPost20]
  },
  {
    routePath: "/api/offers/adswedmedia-postback",
    mountPath: "/api/offers",
    method: "GET",
    middlewares: [],
    modules: [onRequestGet16]
  },
  {
    routePath: "/api/offers/adswedmedia-postback",
    mountPath: "/api/offers",
    method: "POST",
    middlewares: [],
    modules: [onRequestPost21]
  },
  {
    routePath: "/api/offers/buckswall-postback",
    mountPath: "/api/offers",
    method: "GET",
    middlewares: [],
    modules: [onRequestGet17]
  },
  {
    routePath: "/api/offers/buckswall-postback",
    mountPath: "/api/offers",
    method: "POST",
    middlewares: [],
    modules: [onRequestPost22]
  },
  {
    routePath: "/api/offers/cpalead-postback",
    mountPath: "/api/offers",
    method: "GET",
    middlewares: [],
    modules: [onRequestGet18]
  },
  {
    routePath: "/api/offers/cpalead-postback",
    mountPath: "/api/offers",
    method: "POST",
    middlewares: [],
    modules: [onRequestPost23]
  },
  {
    routePath: "/api/offers/earnings",
    mountPath: "/api/offers",
    method: "GET",
    middlewares: [],
    modules: [onRequestGet19]
  },
  {
    routePath: "/api/offers/gamwall-postback",
    mountPath: "/api/offers",
    method: "GET",
    middlewares: [],
    modules: [onRequestGet20]
  },
  {
    routePath: "/api/offers/gamwall-postback",
    mountPath: "/api/offers",
    method: "POST",
    middlewares: [],
    modules: [onRequestPost24]
  },
  {
    routePath: "/api/offers/gemiad-postback",
    mountPath: "/api/offers",
    method: "GET",
    middlewares: [],
    modules: [onRequestGet21]
  },
  {
    routePath: "/api/offers/gemiad-postback",
    mountPath: "/api/offers",
    method: "POST",
    middlewares: [],
    modules: [onRequestPost25]
  },
  {
    routePath: "/api/offers/nexowall-postback",
    mountPath: "/api/offers",
    method: "GET",
    middlewares: [],
    modules: [onRequestGet22]
  },
  {
    routePath: "/api/offers/nexowall-postback",
    mountPath: "/api/offers",
    method: "POST",
    middlewares: [],
    modules: [onRequestPost26]
  },
  {
    routePath: "/api/offers/offery-feed",
    mountPath: "/api/offers",
    method: "GET",
    middlewares: [],
    modules: [onRequestGet23]
  },
  {
    routePath: "/api/offers/offery-postback",
    mountPath: "/api/offers",
    method: "GET",
    middlewares: [],
    modules: [onRequestGet24]
  },
  {
    routePath: "/api/offers/offery-postback",
    mountPath: "/api/offers",
    method: "POST",
    middlewares: [],
    modules: [onRequestPost27]
  },
  {
    routePath: "/api/offers/paidbucksy-postback",
    mountPath: "/api/offers",
    method: "GET",
    middlewares: [],
    modules: [onRequestGet25]
  },
  {
    routePath: "/api/offers/paidbucksy-postback",
    mountPath: "/api/offers",
    method: "POST",
    middlewares: [],
    modules: [onRequestPost28]
  },
  {
    routePath: "/api/offers/radientwall-postback",
    mountPath: "/api/offers",
    method: "GET",
    middlewares: [],
    modules: [onRequestGet26]
  },
  {
    routePath: "/api/offers/radientwall-postback",
    mountPath: "/api/offers",
    method: "POST",
    middlewares: [],
    modules: [onRequestPost29]
  },
  {
    routePath: "/api/offers/revtoo-feed",
    mountPath: "/api/offers",
    method: "GET",
    middlewares: [],
    modules: [onRequestGet27]
  },
  {
    routePath: "/api/offers/revtoo-postback",
    mountPath: "/api/offers",
    method: "GET",
    middlewares: [],
    modules: [onRequestGet28]
  },
  {
    routePath: "/api/offers/revtoo-postback",
    mountPath: "/api/offers",
    method: "POST",
    middlewares: [],
    modules: [onRequestPost30]
  },
  {
    routePath: "/api/offers/taskwall-feed",
    mountPath: "/api/offers",
    method: "GET",
    middlewares: [],
    modules: [onRequestGet29]
  },
  {
    routePath: "/api/offers/taskwall-postback",
    mountPath: "/api/offers",
    method: "GET",
    middlewares: [],
    modules: [onRequestGet30]
  },
  {
    routePath: "/api/offers/taskwall-postback",
    mountPath: "/api/offers",
    method: "POST",
    middlewares: [],
    modules: [onRequestPost31]
  },
  {
    routePath: "/api/offers/vortexwall-postback",
    mountPath: "/api/offers",
    method: "GET",
    middlewares: [],
    modules: [onRequestGet31]
  },
  {
    routePath: "/api/offers/vortexwall-postback",
    mountPath: "/api/offers",
    method: "POST",
    middlewares: [],
    modules: [onRequestPost32]
  },
  {
    routePath: "/api/profile/update",
    mountPath: "/api/profile",
    method: "POST",
    middlewares: [],
    modules: [onRequestPost33]
  },
  {
    routePath: "/api/withdraw/request",
    mountPath: "/api/withdraw",
    method: "GET",
    middlewares: [],
    modules: [onRequestGet32]
  },
  {
    routePath: "/api/withdraw/request",
    mountPath: "/api/withdraw",
    method: "POST",
    middlewares: [],
    modules: [onRequestPost34]
  },
  {
    routePath: "/api/offers/primewall-postback",
    mountPath: "/api/offers",
    method: "",
    middlewares: [],
    modules: [onRequest]
  },
  {
    routePath: "/api/activity",
    mountPath: "/api",
    method: "GET",
    middlewares: [],
    modules: [onRequestGet33]
  },
  {
    routePath: "/api/leaderboard",
    mountPath: "/api",
    method: "GET",
    middlewares: [],
    modules: [onRequestGet34]
  }
];

// ../../../../AppData/Roaming/npm/node_modules/wrangler/node_modules/path-to-regexp/dist.es2015/index.js
function lexer(str) {
  var tokens = [];
  var i = 0;
  while (i < str.length) {
    var char = str[i];
    if (char === "*" || char === "+" || char === "?") {
      tokens.push({ type: "MODIFIER", index: i, value: str[i++] });
      continue;
    }
    if (char === "\\") {
      tokens.push({ type: "ESCAPED_CHAR", index: i++, value: str[i++] });
      continue;
    }
    if (char === "{") {
      tokens.push({ type: "OPEN", index: i, value: str[i++] });
      continue;
    }
    if (char === "}") {
      tokens.push({ type: "CLOSE", index: i, value: str[i++] });
      continue;
    }
    if (char === ":") {
      var name = "";
      var j = i + 1;
      while (j < str.length) {
        var code = str.charCodeAt(j);
        if (
          // `0-9`
          code >= 48 && code <= 57 || // `A-Z`
          code >= 65 && code <= 90 || // `a-z`
          code >= 97 && code <= 122 || // `_`
          code === 95
        ) {
          name += str[j++];
          continue;
        }
        break;
      }
      if (!name)
        throw new TypeError("Missing parameter name at ".concat(i));
      tokens.push({ type: "NAME", index: i, value: name });
      i = j;
      continue;
    }
    if (char === "(") {
      var count = 1;
      var pattern = "";
      var j = i + 1;
      if (str[j] === "?") {
        throw new TypeError('Pattern cannot start with "?" at '.concat(j));
      }
      while (j < str.length) {
        if (str[j] === "\\") {
          pattern += str[j++] + str[j++];
          continue;
        }
        if (str[j] === ")") {
          count--;
          if (count === 0) {
            j++;
            break;
          }
        } else if (str[j] === "(") {
          count++;
          if (str[j + 1] !== "?") {
            throw new TypeError("Capturing groups are not allowed at ".concat(j));
          }
        }
        pattern += str[j++];
      }
      if (count)
        throw new TypeError("Unbalanced pattern at ".concat(i));
      if (!pattern)
        throw new TypeError("Missing pattern at ".concat(i));
      tokens.push({ type: "PATTERN", index: i, value: pattern });
      i = j;
      continue;
    }
    tokens.push({ type: "CHAR", index: i, value: str[i++] });
  }
  tokens.push({ type: "END", index: i, value: "" });
  return tokens;
}
__name(lexer, "lexer");
function parse(str, options) {
  if (options === void 0) {
    options = {};
  }
  var tokens = lexer(str);
  var _a = options.prefixes, prefixes = _a === void 0 ? "./" : _a, _b = options.delimiter, delimiter = _b === void 0 ? "/#?" : _b;
  var result = [];
  var key = 0;
  var i = 0;
  var path = "";
  var tryConsume = /* @__PURE__ */ __name(function(type) {
    if (i < tokens.length && tokens[i].type === type)
      return tokens[i++].value;
  }, "tryConsume");
  var mustConsume = /* @__PURE__ */ __name(function(type) {
    var value2 = tryConsume(type);
    if (value2 !== void 0)
      return value2;
    var _a2 = tokens[i], nextType = _a2.type, index = _a2.index;
    throw new TypeError("Unexpected ".concat(nextType, " at ").concat(index, ", expected ").concat(type));
  }, "mustConsume");
  var consumeText = /* @__PURE__ */ __name(function() {
    var result2 = "";
    var value2;
    while (value2 = tryConsume("CHAR") || tryConsume("ESCAPED_CHAR")) {
      result2 += value2;
    }
    return result2;
  }, "consumeText");
  var isSafe = /* @__PURE__ */ __name(function(value2) {
    for (var _i = 0, delimiter_1 = delimiter; _i < delimiter_1.length; _i++) {
      var char2 = delimiter_1[_i];
      if (value2.indexOf(char2) > -1)
        return true;
    }
    return false;
  }, "isSafe");
  var safePattern = /* @__PURE__ */ __name(function(prefix2) {
    var prev = result[result.length - 1];
    var prevText = prefix2 || (prev && typeof prev === "string" ? prev : "");
    if (prev && !prevText) {
      throw new TypeError('Must have text between two parameters, missing text after "'.concat(prev.name, '"'));
    }
    if (!prevText || isSafe(prevText))
      return "[^".concat(escapeString(delimiter), "]+?");
    return "(?:(?!".concat(escapeString(prevText), ")[^").concat(escapeString(delimiter), "])+?");
  }, "safePattern");
  while (i < tokens.length) {
    var char = tryConsume("CHAR");
    var name = tryConsume("NAME");
    var pattern = tryConsume("PATTERN");
    if (name || pattern) {
      var prefix = char || "";
      if (prefixes.indexOf(prefix) === -1) {
        path += prefix;
        prefix = "";
      }
      if (path) {
        result.push(path);
        path = "";
      }
      result.push({
        name: name || key++,
        prefix,
        suffix: "",
        pattern: pattern || safePattern(prefix),
        modifier: tryConsume("MODIFIER") || ""
      });
      continue;
    }
    var value = char || tryConsume("ESCAPED_CHAR");
    if (value) {
      path += value;
      continue;
    }
    if (path) {
      result.push(path);
      path = "";
    }
    var open = tryConsume("OPEN");
    if (open) {
      var prefix = consumeText();
      var name_1 = tryConsume("NAME") || "";
      var pattern_1 = tryConsume("PATTERN") || "";
      var suffix = consumeText();
      mustConsume("CLOSE");
      result.push({
        name: name_1 || (pattern_1 ? key++ : ""),
        pattern: name_1 && !pattern_1 ? safePattern(prefix) : pattern_1,
        prefix,
        suffix,
        modifier: tryConsume("MODIFIER") || ""
      });
      continue;
    }
    mustConsume("END");
  }
  return result;
}
__name(parse, "parse");
function match(str, options) {
  var keys = [];
  var re = pathToRegexp(str, keys, options);
  return regexpToFunction(re, keys, options);
}
__name(match, "match");
function regexpToFunction(re, keys, options) {
  if (options === void 0) {
    options = {};
  }
  var _a = options.decode, decode = _a === void 0 ? function(x) {
    return x;
  } : _a;
  return function(pathname) {
    var m = re.exec(pathname);
    if (!m)
      return false;
    var path = m[0], index = m.index;
    var params = /* @__PURE__ */ Object.create(null);
    var _loop_1 = /* @__PURE__ */ __name(function(i2) {
      if (m[i2] === void 0)
        return "continue";
      var key = keys[i2 - 1];
      if (key.modifier === "*" || key.modifier === "+") {
        params[key.name] = m[i2].split(key.prefix + key.suffix).map(function(value) {
          return decode(value, key);
        });
      } else {
        params[key.name] = decode(m[i2], key);
      }
    }, "_loop_1");
    for (var i = 1; i < m.length; i++) {
      _loop_1(i);
    }
    return { path, index, params };
  };
}
__name(regexpToFunction, "regexpToFunction");
function escapeString(str) {
  return str.replace(/([.+*?=^!:${}()[\]|/\\])/g, "\\$1");
}
__name(escapeString, "escapeString");
function flags(options) {
  return options && options.sensitive ? "" : "i";
}
__name(flags, "flags");
function regexpToRegexp(path, keys) {
  if (!keys)
    return path;
  var groupsRegex = /\((?:\?<(.*?)>)?(?!\?)/g;
  var index = 0;
  var execResult = groupsRegex.exec(path.source);
  while (execResult) {
    keys.push({
      // Use parenthesized substring match if available, index otherwise
      name: execResult[1] || index++,
      prefix: "",
      suffix: "",
      modifier: "",
      pattern: ""
    });
    execResult = groupsRegex.exec(path.source);
  }
  return path;
}
__name(regexpToRegexp, "regexpToRegexp");
function arrayToRegexp(paths, keys, options) {
  var parts = paths.map(function(path) {
    return pathToRegexp(path, keys, options).source;
  });
  return new RegExp("(?:".concat(parts.join("|"), ")"), flags(options));
}
__name(arrayToRegexp, "arrayToRegexp");
function stringToRegexp(path, keys, options) {
  return tokensToRegexp(parse(path, options), keys, options);
}
__name(stringToRegexp, "stringToRegexp");
function tokensToRegexp(tokens, keys, options) {
  if (options === void 0) {
    options = {};
  }
  var _a = options.strict, strict = _a === void 0 ? false : _a, _b = options.start, start = _b === void 0 ? true : _b, _c = options.end, end = _c === void 0 ? true : _c, _d = options.encode, encode = _d === void 0 ? function(x) {
    return x;
  } : _d, _e = options.delimiter, delimiter = _e === void 0 ? "/#?" : _e, _f = options.endsWith, endsWith = _f === void 0 ? "" : _f;
  var endsWithRe = "[".concat(escapeString(endsWith), "]|$");
  var delimiterRe = "[".concat(escapeString(delimiter), "]");
  var route = start ? "^" : "";
  for (var _i = 0, tokens_1 = tokens; _i < tokens_1.length; _i++) {
    var token = tokens_1[_i];
    if (typeof token === "string") {
      route += escapeString(encode(token));
    } else {
      var prefix = escapeString(encode(token.prefix));
      var suffix = escapeString(encode(token.suffix));
      if (token.pattern) {
        if (keys)
          keys.push(token);
        if (prefix || suffix) {
          if (token.modifier === "+" || token.modifier === "*") {
            var mod = token.modifier === "*" ? "?" : "";
            route += "(?:".concat(prefix, "((?:").concat(token.pattern, ")(?:").concat(suffix).concat(prefix, "(?:").concat(token.pattern, "))*)").concat(suffix, ")").concat(mod);
          } else {
            route += "(?:".concat(prefix, "(").concat(token.pattern, ")").concat(suffix, ")").concat(token.modifier);
          }
        } else {
          if (token.modifier === "+" || token.modifier === "*") {
            throw new TypeError('Can not repeat "'.concat(token.name, '" without a prefix and suffix'));
          }
          route += "(".concat(token.pattern, ")").concat(token.modifier);
        }
      } else {
        route += "(?:".concat(prefix).concat(suffix, ")").concat(token.modifier);
      }
    }
  }
  if (end) {
    if (!strict)
      route += "".concat(delimiterRe, "?");
    route += !options.endsWith ? "$" : "(?=".concat(endsWithRe, ")");
  } else {
    var endToken = tokens[tokens.length - 1];
    var isEndDelimited = typeof endToken === "string" ? delimiterRe.indexOf(endToken[endToken.length - 1]) > -1 : endToken === void 0;
    if (!strict) {
      route += "(?:".concat(delimiterRe, "(?=").concat(endsWithRe, "))?");
    }
    if (!isEndDelimited) {
      route += "(?=".concat(delimiterRe, "|").concat(endsWithRe, ")");
    }
  }
  return new RegExp(route, flags(options));
}
__name(tokensToRegexp, "tokensToRegexp");
function pathToRegexp(path, keys, options) {
  if (path instanceof RegExp)
    return regexpToRegexp(path, keys);
  if (Array.isArray(path))
    return arrayToRegexp(path, keys, options);
  return stringToRegexp(path, keys, options);
}
__name(pathToRegexp, "pathToRegexp");

// ../../../../AppData/Roaming/npm/node_modules/wrangler/templates/pages-template-worker.ts
var escapeRegex = /[.+?^${}()|[\]\\]/g;
function* executeRequest(request) {
  const requestPath = new URL(request.url).pathname;
  for (const route of [...routes].reverse()) {
    if (route.method && route.method !== request.method) {
      continue;
    }
    const routeMatcher = match(route.routePath.replace(escapeRegex, "\\$&"), {
      end: false
    });
    const mountMatcher = match(route.mountPath.replace(escapeRegex, "\\$&"), {
      end: false
    });
    const matchResult = routeMatcher(requestPath);
    const mountMatchResult = mountMatcher(requestPath);
    if (matchResult && mountMatchResult) {
      for (const handler of route.middlewares.flat()) {
        yield {
          handler,
          params: matchResult.params,
          path: mountMatchResult.path
        };
      }
    }
  }
  for (const route of routes) {
    if (route.method && route.method !== request.method) {
      continue;
    }
    const routeMatcher = match(route.routePath.replace(escapeRegex, "\\$&"), {
      end: true
    });
    const mountMatcher = match(route.mountPath.replace(escapeRegex, "\\$&"), {
      end: false
    });
    const matchResult = routeMatcher(requestPath);
    const mountMatchResult = mountMatcher(requestPath);
    if (matchResult && mountMatchResult && route.modules.length) {
      for (const handler of route.modules.flat()) {
        yield {
          handler,
          params: matchResult.params,
          path: matchResult.path
        };
      }
      break;
    }
  }
}
__name(executeRequest, "executeRequest");
var pages_template_worker_default = {
  async fetch(originalRequest, env, workerContext) {
    let request = originalRequest;
    const handlerIterator = executeRequest(request);
    let data = {};
    let isFailOpen = false;
    const next = /* @__PURE__ */ __name(async (input, init) => {
      if (input !== void 0) {
        let url = input;
        if (typeof input === "string") {
          url = new URL(input, request.url).toString();
        }
        request = new Request(url, init);
      }
      const result = handlerIterator.next();
      if (result.done === false) {
        const { handler, params, path } = result.value;
        const context = {
          request: new Request(request.clone()),
          functionPath: path,
          next,
          params,
          get data() {
            return data;
          },
          set data(value) {
            if (typeof value !== "object" || value === null) {
              throw new Error("context.data must be an object");
            }
            data = value;
          },
          env,
          waitUntil: workerContext.waitUntil.bind(workerContext),
          passThroughOnException: /* @__PURE__ */ __name(() => {
            isFailOpen = true;
          }, "passThroughOnException")
        };
        const response = await handler(context);
        if (!(response instanceof Response)) {
          throw new Error("Your Pages function should return a Response");
        }
        return cloneResponse(response);
      } else if ("ASSETS") {
        const response = await env["ASSETS"].fetch(request);
        return cloneResponse(response);
      } else {
        const response = await fetch(request);
        return cloneResponse(response);
      }
    }, "next");
    try {
      return await next();
    } catch (error) {
      if (isFailOpen) {
        const response = await env["ASSETS"].fetch(request);
        return cloneResponse(response);
      }
      throw error;
    }
  }
};
var cloneResponse = /* @__PURE__ */ __name((response) => (
  // https://fetch.spec.whatwg.org/#null-body-status
  new Response(
    [101, 204, 205, 304].includes(response.status) ? null : response.body,
    response
  )
), "cloneResponse");
export {
  pages_template_worker_default as default
};
