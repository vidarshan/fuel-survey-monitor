-- Per-day survey choices for notifications.
-- day_slots packs a 4-bit survey mask per day: day d (0 = Sunday .. 6 = Saturday) uses bits 4d..4d+3,
-- bit k of a nibble = survey k+1. 268435455 = every survey on every day.
-- Run BEFORE deploying the new Worker and Pages build. The old days/slots columns are kept (not read any more)
-- so a rollback or a cached old app keeps working; the API converts old-style saves.
ALTER TABLE notify_prefs ADD COLUMN day_slots INTEGER NOT NULL DEFAULT 268435455;

-- Carry over everyone's existing choice: each enabled day gets their old survey mask, other days get none.
UPDATE notify_prefs SET day_slots =
    (((days      ) & 1) * slots)
  | ((((days >> 1) & 1) * slots) << 4)
  | ((((days >> 2) & 1) * slots) << 8)
  | ((((days >> 3) & 1) * slots) << 12)
  | ((((days >> 4) & 1) * slots) << 16)
  | ((((days >> 5) & 1) * slots) << 20)
  | ((((days >> 6) & 1) * slots) << 24);
