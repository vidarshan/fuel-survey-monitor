-- Passcodes are stored as plain text in users.pin (no hashing). Run ONCE per database, after migrate-004-auth.sql.
ALTER TABLE users ADD COLUMN pin TEXT;
