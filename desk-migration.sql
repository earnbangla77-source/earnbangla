-- Office Desk migration (Step A)
-- Run once:
--   wrangler d1 execute earnbangla-db --remote --file=desk-migration.sql
-- Safe to re-run: every statement uses IF NOT EXISTS / INSERT OR IGNORE.
-- Does NOT touch users, sessions, withdrawals, offer_completions or any existing table.

CREATE TABLE IF NOT EXISTS desk_teams (
  email          TEXT PRIMARY KEY,              -- lowercase + trimmed
  password_hash  TEXT NOT NULL,
  salt           TEXT NOT NULL,
  email_verified INTEGER NOT NULL DEFAULT 1,
  created_at     INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS desk_members (
  id          TEXT PRIMARY KEY,                 -- permanent; this is the user_id sent to offerwalls
  team_email  TEXT NOT NULL REFERENCES desk_teams(email) ON DELETE CASCADE,
  label       TEXT,
  created_at  INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_desk_members_team_email ON desk_members(team_email);

-- Keyed by email (not FK) because the OTP is needed before the account exists.
-- 'attempts' = wrong-guess counter (small addition to the spec, stops OTP brute force).
CREATE TABLE IF NOT EXISTS desk_otps (
  id          TEXT PRIMARY KEY,
  email       TEXT NOT NULL,
  purpose     TEXT NOT NULL,                    -- 'signup' | 'reset'
  otp_hash    TEXT NOT NULL,
  otp_salt    TEXT NOT NULL,
  created_at  INTEGER NOT NULL,
  expires_at  INTEGER NOT NULL,
  used        INTEGER NOT NULL DEFAULT 0,
  attempts    INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_desk_otps_email ON desk_otps(email);

CREATE TABLE IF NOT EXISTS desk_sessions (
  id          TEXT PRIMARY KEY,
  team_email  TEXT NOT NULL REFERENCES desk_teams(email) ON DELETE CASCADE,
  created_at  INTEGER NOT NULL,
  expires_at  INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_desk_sessions_team_email ON desk_sessions(team_email);

CREATE TABLE IF NOT EXISTS desk_tasks (
  id             TEXT PRIMARY KEY,
  title          TEXT NOT NULL,
  description    TEXT,                          -- e.g. "Each worker must use a separate phone"
  link_template  TEXT NOT NULL,                 -- contains {user_id}
  reward_coins   INTEGER,                       -- display only
  status         TEXT NOT NULL DEFAULT 'active',-- 'active' | 'paused'
  sort_order     INTEGER NOT NULL DEFAULT 0,
  created_at     INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS desk_settings (
  key    TEXT PRIMARY KEY,
  value  TEXT NOT NULL
);
INSERT OR IGNORE INTO desk_settings (key, value) VALUES ('coins_per_usd', '1000');
INSERT OR IGNORE INTO desk_settings (key, value) VALUES ('min_withdraw_usd', '1');

CREATE TABLE IF NOT EXISTS desk_withdrawals (
  id          TEXT PRIMARY KEY,
  team_email  TEXT NOT NULL REFERENCES desk_teams(email) ON DELETE CASCADE,
  method      TEXT NOT NULL,                    -- 'binance' | 'litecoin'
  address     TEXT NOT NULL,
  amount_usd  REAL NOT NULL,
  coins_used  INTEGER NOT NULL,
  status      TEXT NOT NULL DEFAULT 'pending',  -- 'pending' | 'completed' | 'rejected'
  created_at  INTEGER NOT NULL,
  updated_at  INTEGER
);
CREATE INDEX IF NOT EXISTS idx_desk_withdrawals_team_email ON desk_withdrawals(team_email);

-- Only change to an existing table: an index (no data change).
-- Without it every "earnings by user_id" query scans the whole offer_completions table.
-- Also speeds up the existing earnings_30d query in me.js.
CREATE INDEX IF NOT EXISTS idx_offer_completions_user_id ON offer_completions(user_id);
