-- Web Push: one row per device, per-user preferences, and a per-user send-once log.
CREATE TABLE IF NOT EXISTS push_subscriptions (
  endpoint   TEXT PRIMARY KEY,
  user_id    INTEGER NOT NULL REFERENCES users(id),
  p256dh     TEXT NOT NULL,
  auth       TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_push_subs_user ON push_subscriptions(user_id);
-- days: bit0 = Sunday .. bit6 = Saturday (127 = all). slots: bit0..bit3 = surveys 1..4 (15 = all).
CREATE TABLE IF NOT EXISTS notify_prefs (
  user_id    INTEGER PRIMARY KEY REFERENCES users(id),
  days       INTEGER NOT NULL DEFAULT 127,
  slots      INTEGER NOT NULL DEFAULT 15,
  on_open    INTEGER NOT NULL DEFAULT 1,
  on_closing INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS push_log (
  date    TEXT NOT NULL,
  slot    INTEGER NOT NULL,
  kind    TEXT NOT NULL,
  user_id INTEGER NOT NULL,
  sent_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (date, slot, kind, user_id)
);
