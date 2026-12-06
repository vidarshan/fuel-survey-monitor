-- Adds per-station confirmations. Existing rows (which had no station) are kept as 'chevron'.
-- Run ONCE per database: wrangler d1 execute fuel-survey-db --local|--remote --file=migrate-001-stations.sql
ALTER TABLE confirmations RENAME TO confirmations_old;
CREATE TABLE confirmations (
  date         TEXT NOT NULL,
  slot         INTEGER NOT NULL CHECK (slot BETWEEN 1 AND 4),
  station      TEXT NOT NULL,
  user_id      INTEGER NOT NULL REFERENCES users(id),
  confirmed_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (date, slot, station)
);
INSERT INTO confirmations (date, slot, station, user_id, confirmed_at)
  SELECT date, slot, 'chevron', user_id, confirmed_at FROM confirmations_old;
DROP TABLE confirmations_old;
DROP INDEX IF EXISTS idx_confirmations_date;
CREATE INDEX idx_confirmations_date ON confirmations(date);
