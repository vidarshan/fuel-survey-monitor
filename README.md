# Fuel Survey Monitor

PWA for confirming the 4 daily fuel-price surveys. Cloudflare Pages + Pages Functions + D1. No framework, no build step.

- Login: choose Staff or Manager, then enter your personal 4-digit PIN (no name; PINs must be unique within Staff and within Manager). People request their own account on the login screen (name + 4-digit passcode of their choice); a manager approves it (choosing the role) or declines it in the Accounts tab. Managers can also add people directly, reset passcodes, remove accounts and export data.
- Three roles: **Employee** (confirms today's surveys, undoes only their own), **Supervisor** (also overrides anyone's record, back to the start of the current Sun–Sat week), **Manager** (overrides any past record and manages accounts/export). Nobody can edit future days.
- Today: confirm or undo each of the 4 surveys. History: last 21 days (3 weeks). Export: JSON download.

## Run locally
    npm install
    npm run db:init:local
    changes to             # http://localhost:8788

## Deploy (one time)
    npx wrangler login
    npx wrangler d1 create fuel-survey-db      # paste the database_id into wrangler.toml
    npm run db:init:remote
    npx wrangler pages project create fuel-survey-monitor --production-branch main
    npm run deploy
Then: Cloudflare dashboard > Pages > fuel-survey-monitor > Settings > Bindings, confirm DB -> fuel-survey-db
(wrangler.toml normally handles this).

## Notes
- Anyone with the URL can use it (no auth by design). Don't share the link publicly.
- Dates use each device's local date. Backups: D1 Time Travel only (about 7 days on free).

## Auth setup (one time per database)
    npx wrangler d1 execute fuel-survey-db --remote --file=migrate-004-auth.sql
    npx wrangler d1 execute fuel-survey-db --remote --file=migrate-005-plain-pin.sql
Then log in as Manager with the master passcode `1717` (creates the Manager account on first use).
The master passcode opens any manager account. Employees cannot use 1717 as their own code.

## Account requests (one time per database)
    npx wrangler d1 execute fuel-survey-db --remote --file=migrate-006-account-requests.sql

## Notifications (one time per database)
Staff choose their own notifications in the Account menu (top right): which surveys they want on each day of the week (e.g. Sunday evening only, Thursday morning only), and whether to be told when a window opens and/or when it is about to close with stations unconfirmed.
A small cron Worker (`worker/`) sends the pushes; it runs every 5 minutes and is free at this scale.

    npx wrangler d1 execute fuel-survey-db --remote --file=migrate-007-push.sql
    node scripts/gen-vapid.mjs              # only once; rewrites the public key in both wrangler.toml files
    # edit VAPID_SUBJECT in worker/wrangler.toml to a real mailto: address
    cd worker && npx wrangler deploy
    npx wrangler secret put VAPID_PRIVATE_JWK < ../.vapid-private.json
    cd .. && npm run deploy

**Already have notifications on?** Per-day surveys need one more migration. Run it *before* deploying the Worker and the site; it carries everyone's current days/surveys over unchanged:

    npx wrangler d1 execute fuel-survey-db --remote --file=migrate-008-notify-per-day.sql
    cd worker && npx wrangler deploy && cd .. && npm run deploy

iPhone/iPad: push only works after the app is added to the Home Screen. Survey window times are duplicated in `worker/reminders.js`; keep them in sync with `SCHEDULE` in `public/app.js`.
