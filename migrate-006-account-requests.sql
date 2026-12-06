-- People request their own account; a manager approves or declines. Run ONCE per database.
CREATE TABLE IF NOT EXISTS account_requests (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  name       TEXT NOT NULL,
  pin        TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
