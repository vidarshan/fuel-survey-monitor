-- Clean wipe: removes ALL survey data, logins and accounts. Tables/schema stay.
-- After this, log in with name "Manager" and the master passcode to start again.
DELETE FROM confirmations;
DELETE FROM sessions;
DELETE FROM users;
DELETE FROM sqlite_sequence WHERE name = 'users';
