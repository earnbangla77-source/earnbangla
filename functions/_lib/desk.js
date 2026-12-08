// functions/_lib/desk.js
// Shared helpers for Office Desk (/api/desk/* and /api/admin/desk-*).
// Does NOT modify auth.js / email.js — it only imports from them.

import {
  parseCookies,
  newId,
  hashPassword,
  verifyPassword,
  json,
} from "./auth.js";
import { sendEmail } from "./email.js";

export const DESK_COOKIE = "desk_session";
const DESK_SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days

// ---- limits (easy to tune) ----
export const MIN_PASSWORD_LENGTH = 8;
export const MAX_MEMBERS_PER_TEAM = 100;
const OTP_EXPIRY_MS = 10 * 60 * 1000; // 10 minutes
const OTP_WINDOW_MS = 60 * 60 * 1000; // per-email window: 1 hour
const OTP_MAX_PER_EMAIL = 3; // OTP emails per address per window
const OTP_MAX_PER_DAY_ALL = 40; // all Desk OTP emails per 24h (protects the shared Resend quota)
const OTP_MAX_ATTEMPTS = 5; // wrong guesses before an OTP dies

// ---------- responses (never cached: these carry account/money data) ----------

export function deskJson(data, status = 200, extraHeaders = {}) {
  return json(data, status, { "Cache-Control": "no-store", ...extraHeaders });
}

export function deskError(message, status = 400) {
  return deskJson({ error: message }, status);
}

// ---------- ids ----------

// 32 hex chars like users.id, but the FIRST char is always a-f.
// Why: offer_completions.user_id has INTEGER affinity, and SQLite converts
// number-looking text (all digits, or "12e5...") into a number, which would
// corrupt the id. A leading letter can never be read as a number.
export function newMemberId() {
  const first = "abcdef"[crypto.getRandomValues(new Uint8Array(1))[0] % 6];
  return first + newId().slice(1);
}

export const MEMBER_ID_RE = /^[a-f0-9]{32}$/;

// ---------- dates ----------

// offer_completions.created_at is TEXT 'YYYY-MM-DD HH:MM:SS' (UTC); other
// tables use unix milliseconds. Normalise both to ISO strings.
export function toIso(v) {
  if (typeof v === "number") return new Date(v).toISOString();
  if (typeof v === "string" && v) {
    const d = new Date(v.includes("T") ? v : v.replace(" ", "T") + "Z");
    return isNaN(d.getTime()) ? null : d.toISOString();
  }
  return null;
}

// ---------- cookie + session (separate from the main site's eb_session) ----------

export function deskCookieHeader(sessionId, expiresAt) {
  const expires = new Date(expiresAt).toUTCString();
  return `${DESK_COOKIE}=${sessionId}; Path=/; Expires=${expires}; HttpOnly; Secure; SameSite=Lax`;
}

export function clearDeskCookieHeader() {
  return `${DESK_COOKIE}=; Path=/; Expires=Thu, 01 Jan 1970 00:00:00 GMT; HttpOnly; Secure; SameSite=Lax`;
}

export async function createDeskSession(db, teamEmail) {
  const id = newId();
  const now = Date.now();
  const expiresAt = now + DESK_SESSION_TTL_MS;
  await db
    .prepare("INSERT INTO desk_sessions (id, team_email, created_at, expires_at) VALUES (?, ?, ?, ?)")
    .bind(id, teamEmail, now, expiresAt)
    .run();
  return { id, expiresAt };
}

export async function deleteDeskSession(db, sessionId) {
  if (!sessionId) return;
  await db.prepare("DELETE FROM desk_sessions WHERE id = ?").bind(sessionId).run();
}

export function getDeskSessionId(request) {
  try {
    const sid = parseCookies(request)[DESK_COOKIE];
    return sid && /^[a-f0-9]{32}$/.test(sid) ? sid : null;
  } catch {
    return null; // malformed cookie header
  }
}

// ---------- team approval status ----------
// desk_teams.status: 'pending' (just signed up, waiting for admin) | 'approved' | 'paused'.
// Only 'approved' teams can use the Desk. Pending/paused teams are blocked in ONE place
// (getTeamFromRequest below), so every /api/desk/* endpoint that uses it (earnings, tasks,
// members, withdraw, ...) is locked automatically — including teams that were already
// signed in when the admin paused them.
export const TEAM_STATUS_MESSAGES = {
  pending: "Your account is waiting for admin approval. You'll be able to sign in once it is approved.",
  paused: "Your account has been paused by the admin. Please contact support.",
};

// Returns { email, status } for the current request's desk session (ANY team status),
// or null if there is no valid session. Used by /api/desk/me so it can tell the page
// WHY a pending/paused team is locked out.
export async function getDeskSession(request, db) {
  const sid = getDeskSessionId(request);
  if (!sid) return null;
  const s = await db
    .prepare(
      `SELECT s.team_email, s.expires_at, t.status
       FROM desk_sessions s
       JOIN desk_teams t ON t.email = s.team_email
       WHERE s.id = ?`
    )
    .bind(sid)
    .first();
  if (!s) return null;
  if (s.expires_at < Date.now()) {
    await deleteDeskSession(db, sid);
    return null;
  }
  return { email: s.team_email, status: s.status || "approved" };
}

// Returns { email } for the current request's desk session ONLY if the team is approved,
// otherwise null (every endpoint then answers 401 "Not signed in").
// The team email ALWAYS comes from here — never from the client.
export async function getTeamFromRequest(request, db) {
  const s = await getDeskSession(request, db);
  if (!s || s.status !== "approved") return null;
  return { email: s.email };
}

// ---------- settings ----------

export async function getSettings(db) {
  const { results } = await db.prepare("SELECT key, value FROM desk_settings").all();
  const map = {};
  for (const r of results || []) map[r.key] = r.value;
  let coinsPerUsd = parseInt(map.coins_per_usd, 10);
  if (!(coinsPerUsd > 0)) coinsPerUsd = 1000;
  let minWithdrawUsd = parseFloat(map.min_withdraw_usd);
  if (!(minWithdrawUsd > 0)) minWithdrawUsd = 1;
  return { coinsPerUsd, minWithdrawUsd };
}

// Round DOWN to cents so a team is never shown (or paid) more than it earned.
export function coinsToUsd(coins, coinsPerUsd) {
  return Math.floor((coins / coinsPerUsd) * 100) / 100;
}

// ---------- earnings (computed live, never stored) ----------
//
// !! REVERSAL HANDLING IS PROVISIONAL until Step E (postback review).
// Current rule: net = SUM(credited coins) - SUM(|coins| of rows with status 'reversed').
// This is right if a provider INSERTS a new 'reversed' row and leaves the original
// 'credited'. If a provider instead UPDATES the original row to 'reversed', this
// would subtract twice. Step E checks each provider file and settles this.
// All balance maths lives HERE so it only has to change in one place.

// SQL fragment: net coins earned by one team. `ref` is the SQL expression that
// holds the team email ("?" for a bound parameter, or e.g. "t.email").
export function netEarnedSql(ref = "?") {
  return `(SELECT COALESCE(SUM(CASE
              WHEN oc.status = 'credited' THEN oc.coins_earned
              WHEN oc.status = 'reversed' THEN -ABS(oc.coins_earned)
              ELSE 0 END), 0)
           FROM offer_completions oc
           JOIN desk_members m ON m.id = oc.user_id
           WHERE m.team_email = ${ref})`;
}

// SQL fragment: coins already requested/paid out by one team.
export function withdrawnSql(ref = "?") {
  return `(SELECT COALESCE(SUM(coins_used), 0)
           FROM desk_withdrawals
           WHERE team_email = ${ref} AND status IN ('pending', 'completed'))`;
}

export async function getTeamTotals(db, email) {
  const earned = await db
    .prepare(
      `SELECT
         COALESCE(SUM(CASE WHEN oc.status = 'credited' THEN oc.coins_earned END), 0) AS credited,
         COALESCE(SUM(CASE WHEN oc.status = 'reversed' THEN ABS(oc.coins_earned) END), 0) AS reversed
       FROM offer_completions oc
       JOIN desk_members m ON m.id = oc.user_id
       WHERE m.team_email = ?`
    )
    .bind(email)
    .first();
  const w = await db
    .prepare(
      `SELECT COALESCE(SUM(coins_used), 0) AS c
       FROM desk_withdrawals
       WHERE team_email = ? AND status IN ('pending', 'completed')`
    )
    .bind(email)
    .first();
  const creditedCoins = earned ? earned.credited : 0;
  const reversedCoins = earned ? earned.reversed : 0;
  const withdrawnCoins = w ? w.c : 0;
  return {
    creditedCoins,
    reversedCoins,
    withdrawnCoins,
    balanceCoins: creditedCoins - reversedCoins - withdrawnCoins,
  };
}

// ---------- OTP (signup + reset) ----------

function generateOtp() {
  const arr = new Uint32Array(1);
  crypto.getRandomValues(arr);
  return String(100000 + (arr[0] % 900000));
}

export function isValidOtpFormat(otp) {
  return typeof otp === "string" && /^\d{6}$/.test(otp);
}

// Creates + emails an OTP. Returns { ok: true } or { error, status }.
export async function issueOtp(env, email, purpose) {
  const db = env.DB;
  const now = Date.now();

  // Housekeeping: drop OTP rows older than a day so this table stays tiny.
  await db.prepare("DELETE FROM desk_otps WHERE created_at < ?").bind(now - 24 * 60 * 60 * 1000).run();

  const perEmail = await db
    .prepare("SELECT COUNT(*) AS c FROM desk_otps WHERE email = ? AND created_at >= ?")
    .bind(email, now - OTP_WINDOW_MS)
    .first();
  if ((perEmail?.c || 0) >= OTP_MAX_PER_EMAIL) {
    return { error: "Too many code requests. Please try again in an hour.", status: 429 };
  }

  const all = await db
    .prepare("SELECT COUNT(*) AS c FROM desk_otps WHERE created_at >= ?")
    .bind(now - 24 * 60 * 60 * 1000)
    .first();
  if ((all?.c || 0) >= OTP_MAX_PER_DAY_ALL) {
    return { error: "Service is busy right now. Please try again later.", status: 429 };
  }

  // Old unused codes for this email+purpose stop working.
  await db
    .prepare("UPDATE desk_otps SET used = 1 WHERE email = ? AND purpose = ? AND used = 0")
    .bind(email, purpose)
    .run();

  const otp = generateOtp();
  const { hash, salt } = await hashPassword(otp);
  await db
    .prepare(
      `INSERT INTO desk_otps (id, email, purpose, otp_hash, otp_salt, created_at, expires_at, used, attempts)
       VALUES (?, ?, ?, ?, ?, ?, ?, 0, 0)`
    )
    .bind(newId(), email, purpose, hash, salt, now, now + OTP_EXPIRY_MS)
    .run();

  try {
    await sendEmail(env, {
      to: email,
      subject: "Your Office Desk verification code",
      html: deskOtpEmailHtml(otp, purpose),
    });
  } catch (ex) {
    console.error("desk otp email failed:", ex && ex.message);
    return { error: "Could not send the code right now. Please try again shortly.", status: 502 };
  }
  return { ok: true };
}

// Checks an OTP and burns it. Returns true only if it was valid.
export async function consumeOtp(db, email, purpose, otp) {
  if (!isValidOtpFormat(otp)) return false;
  const now = Date.now();
  const row = await db
    .prepare(
      `SELECT * FROM desk_otps
       WHERE email = ? AND purpose = ? AND used = 0 AND expires_at >= ?
       ORDER BY created_at DESC LIMIT 1`
    )
    .bind(email, purpose, now)
    .first();
  if (!row) return false;

  if (row.attempts >= OTP_MAX_ATTEMPTS) {
    await db.prepare("UPDATE desk_otps SET used = 1 WHERE id = ?").bind(row.id).run();
    return false;
  }

  const ok = await verifyPassword(otp, row.otp_salt, row.otp_hash);
  if (!ok) {
    await db.prepare("UPDATE desk_otps SET attempts = attempts + 1 WHERE id = ?").bind(row.id).run();
    return false;
  }

  // Atomic burn: only one request can flip used 0 -> 1.
  const res = await db
    .prepare("UPDATE desk_otps SET used = 1 WHERE id = ? AND used = 0")
    .bind(row.id)
    .run();
  return !!(res.meta && res.meta.changes === 1);
}

// Inline-CSS email (same look as the main site's OTP mail), with Desk wording.
export function deskOtpEmailHtml(otp, purpose) {
  const line =
    purpose === "reset"
      ? "Use this code to reset your Office Desk password. It expires in 10 minutes."
      : "Use this code to verify your email for Office Desk. It expires in 10 minutes.";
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

// ---------- small input helpers (added in Step B) ----------

export function normEmail(v) {
  return typeof v === "string" ? v.trim().toLowerCase() : "";
}

export function isValidEmail(e) {
  return typeof e === "string" && e.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e);
}

// Reads a JSON body safely; always returns an object.
export async function readBody(request) {
  try {
    const b = await request.json();
    return b && typeof b === "object" && !Array.isArray(b) ? b : {};
  } catch {
    return {};
  }
}

export function isValidPassword(p) {
  return typeof p === "string" && p.length >= MIN_PASSWORD_LENGTH && p.length <= 200;
}

// Wallet address checks (format only; admin still verifies before paying).
export function isValidWithdrawAddress(method, address) {
  if (typeof address !== "string") return false;
  if (method === "litecoin") {
    return /^(ltc1[a-z0-9]{20,90}|[LM3][a-km-zA-HJ-NP-Z1-9]{25,34})$/.test(address);
  }
  if (method === "binance") {
    return /^[A-Za-z0-9@._+\-]{4,64}$/.test(address);
  }
  return false;
}
