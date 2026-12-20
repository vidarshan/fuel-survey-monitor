import { json, err, readBody } from "../_shared.js";

const ALL = 0xFFFFFFF; // day_slots: 4-bit survey mask per day (Sunday = bits 0-3 .. Saturday = bits 24-27)
const DEFAULTS = { day_slots: ALL, on_open: 1, on_closing: 1 };
// Old clients sent one global days mask and one global slots mask; expand to per-day, and derive them back for old readers.
const fromLegacy = (days, slots) => { let m = 0; for (let d = 0; d < 7; d++) if (days & (1 << d)) m |= slots << (4 * d); return m; };
const toLegacy = (ds) => { let days = 0, slots = 0; for (let d = 0; d < 7; d++) { const n = (ds >> (4 * d)) & 15; if (n) days |= 1 << d; slots |= n; } return { days, slots }; };
const validEndpoint = (e) => typeof e === "string" && e.length < 1000 && /^https:\/\//.test(e);
const validKey = (k) => typeof k === "string" && /^[A-Za-z0-9_-]{16,200}$/.test(k);
const mask = (n, max) => Number.isInteger(n) && n >= 0 && n <= max;
const flag = (n) => n === 0 || n === 1;

// GET: public VAPID key + this user's preferences.
export async function onRequestGet({ env, data }) {
  const row = (await env.DB.prepare("SELECT day_slots, on_open, on_closing FROM notify_prefs WHERE user_id = ?").bind(data.user.id).first()) || DEFAULTS;
  return json({ key: env.VAPID_PUBLIC_KEY || null, prefs: { ...row, ...toLegacy(row.day_slots) } });
}

// POST {endpoint, keys:{p256dh, auth}}: save this device for the logged-in user.
export async function onRequestPost({ env, request, data }) {
  const { endpoint, keys } = await readBody(request);
  if (!validEndpoint(endpoint) || !validKey(keys?.p256dh) || !validKey(keys?.auth)) return err("Invalid subscription.");
  await env.DB.prepare(
    `INSERT INTO push_subscriptions (endpoint, user_id, p256dh, auth) VALUES (?, ?, ?, ?)
     ON CONFLICT(endpoint) DO UPDATE SET user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth`
  ).bind(endpoint, data.user.id, keys.p256dh, keys.auth).run();
  await env.DB.prepare("INSERT OR IGNORE INTO notify_prefs (user_id) VALUES (?)").bind(data.user.id).run();
  return json({ ok: true });
}

// PUT {day_slots, on_open, on_closing}: save preferences. (Old clients send {days, slots, ...} instead; still accepted.)
export async function onRequestPut({ env, request, data }) {
  const b = await readBody(request);
  let ds = b.day_slots;
  if (ds === undefined && mask(b.days, 127) && mask(b.slots, 15)) ds = fromLegacy(b.days, b.slots);
  if (!mask(ds, ALL) || !flag(b.on_open) || !flag(b.on_closing)) return err("Invalid settings.");
  const { days, slots } = toLegacy(ds);
  await env.DB.prepare(
    `INSERT INTO notify_prefs (user_id, days, slots, on_open, on_closing, day_slots) VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(user_id) DO UPDATE SET days = excluded.days, slots = excluded.slots, on_open = excluded.on_open, on_closing = excluded.on_closing, day_slots = excluded.day_slots`
  ).bind(data.user.id, days, slots, b.on_open, b.on_closing, ds).run();
  return json({ ok: true });
}

// DELETE {endpoint}: remove this device (only if it belongs to the caller).
export async function onRequestDelete({ env, request, data }) {
  const { endpoint } = await readBody(request);
  if (validEndpoint(endpoint)) await env.DB.prepare("DELETE FROM push_subscriptions WHERE endpoint = ? AND user_id = ?").bind(endpoint, data.user.id).run();
  return json({ ok: true });
}
