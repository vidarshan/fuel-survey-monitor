-- Adds a role to accounts. Run ONCE per database.
ALTER TABLE users ADD COLUMN role TEXT NOT NULL DEFAULT 'Surveyor';
