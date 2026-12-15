import { json, err, readBody } from "../_shared.js";

const DEFAULTS = { days: 127, slots: 15, on_open: 1, on_closing: 1 };
const validEndpoint = (e) => typeof e === "string" && e.length < 1000 && /^https:\/\//.test(e);
const validKey = (k) => typeof k === "string" && /^[A-Za-z0-9_-]{16,200}$/.test(k);
const mask = (n, max) => Number.isInteger(n) && n >= 0 && n <= max;
const flag = (n) => n === 0 || n === 1;

// GET: public VAPID key + this user's preferences.
export async function onRequestGet({ env, data }) {
  const row = await env.DB.prepare("SELECT days, slots, on_open, on_closing FROM notify_prefs WHERE user_id = ?").bind(data.user.id).first();
  return json({ key: env.VAPID_PUBLIC_KEY || null, prefs: row || DEFAULTS });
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

// PUT {days, slots, on_open, on_closing}: save preferences.
export async function onRequestPut({ env, request, data }) {
  const b = await readBody(request);
  if (!mask(b.days, 127) || !mask(b.slots, 15) || !flag(b.on_open) || !flag(b.on_closing)) return err("Invalid settings.");
  await env.DB.prepare(
    `INSERT INTO notify_prefs (user_id, days, slots, on_open, on_closing) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(user_id) DO UPDATE SET days = excluded.days, slots = excluded.slots, on_open = excluded.on_open, on_closing = excluded.on_closing`
  ).bind(data.user.id, b.days, b.slots, b.on_open, b.on_closing).run();
  return json({ ok: true });
}

// DELETE {endpoint}: remove this device (only if it belongs to the caller).
export async function onRequestDelete({ env, request, data }) {
  const { endpoint } = await readBody(request);
  if (validEndpoint(endpoint)) await env.DB.prepare("DELETE FROM push_subscriptions WHERE endpoint = ? AND user_id = ?").bind(endpoint, data.user.id).run();
  return json({ ok: true });
}
