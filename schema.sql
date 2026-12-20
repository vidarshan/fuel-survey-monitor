CREATE TABLE IF NOT EXISTS users (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  name       TEXT NOT NULL,
  role       TEXT NOT NULL DEFAULT 'Employee',
  active     INTEGER NOT NULL DEFAULT 1,
  pin             TEXT,
  pin_salt        TEXT, -- unused
  pin_hash        TEXT, -- unused
  failed_attempts INTEGER NOT NULL DEFAULT 0,
  locked_until    TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- One row per (date, slot, station). Slots are 1..4; stations: chevron, petrocanada, esso.
CREATE TABLE IF NOT EXISTS confirmations (
  date         TEXT NOT NULL,
  slot         INTEGER NOT NULL CHECK (slot BETWEEN 1 AND 4),
  station      TEXT NOT NULL,
  user_id      INTEGER NOT NULL REFERENCES users(id),
  confirmed_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (date, slot, station)
);

CREATE INDEX IF NOT EXISTS idx_confirmations_date ON confirmations(date);

-- Login sessions. Only a SHA-256 of the cookie token is stored.
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id    INTEGER NOT NULL REFERENCES users(id),
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);

-- Pending sign-up requests (name + chosen passcode). A manager approves (creates the user) or declines (deletes).
CREATE TABLE IF NOT EXISTS account_requests (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  name       TEXT NOT NULL,
  pin        TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Web Push (see migrate-007-push.sql)
CREATE TABLE IF NOT EXISTS push_subscriptions (
  endpoint   TEXT PRIMARY KEY,
  user_id    INTEGER NOT NULL REFERENCES users(id),
  p256dh     TEXT NOT NULL,
  auth       TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_push_subs_user ON push_subscriptions(user_id);
-- day_slots: 4-bit survey mask per day, day d (0 = Sunday .. 6 = Saturday) in bits 4d..4d+3, bit k = survey k+1
-- (268435455 = all). days/slots are the legacy global masks (see migrate-008-notify-per-day.sql); no longer read.
CREATE TABLE IF NOT EXISTS notify_prefs (
  user_id    INTEGER PRIMARY KEY REFERENCES users(id),
  days       INTEGER NOT NULL DEFAULT 127,
  slots      INTEGER NOT NULL DEFAULT 15,
  on_open    INTEGER NOT NULL DEFAULT 1,
  on_closing INTEGER NOT NULL DEFAULT 1,
  day_slots  INTEGER NOT NULL DEFAULT 268435455
);
CREATE TABLE IF NOT EXISTS push_log (
  date    TEXT NOT NULL,
  slot    INTEGER NOT NULL,
  kind    TEXT NOT NULL,
  user_id INTEGER NOT NULL,
  sent_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (date, slot, kind, user_id)
);
