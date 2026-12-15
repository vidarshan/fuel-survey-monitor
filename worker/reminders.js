import { STATIONS, bcClock } from "../functions/_shared.js";

// Survey windows (minutes from midnight, BC time). Keep in sync with SCHEDULE in public/app.js.
const WINDOW = { 1: [5 * 60, 8 * 60 + 5], 2: [9 * 60 + 55, 12 * 60 + 5], 3: [13 * 60 + 55, 16 * 60 + 5], 4: [17 * 60 + 55, 20 * 60 + 5] };
const CLOSING_LEAD = 40; // minutes before a window ends
const OPEN_CATCHUP = 15; // still announce "opened" up to this many minutes late (missed cron tick)
const fmt12 = (m) => { const h = Math.floor(m / 60), mm = String(m % 60).padStart(2, "0"); return `${h % 12 || 12}:${mm} ${h < 12 ? "AM" : "PM"}`; };

// ---------- base64url / bytes ----------
const enc = new TextEncoder();
const b64u = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const unb64u = (s) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
const concat = (...a) => { const o = new Uint8Array(a.reduce((n, x) => n + x.length, 0)); let i = 0; for (const x of a) { o.set(x, i); i += x.length; } return o; };

// ---------- VAPID (RFC 8292) ----------
async function vapidHeader(env, endpoint) {
  const key = await crypto.subtle.importKey("jwk", JSON.parse(env.VAPID_PRIVATE_JWK), { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  const head = b64u(enc.encode(JSON.stringify({ typ: "JWT", alg: "ES256" })));
  const body = b64u(enc.encode(JSON.stringify({ aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: env.VAPID_SUBJECT })));
  const sig = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, enc.encode(`${head}.${body}`));
  return `vapid t=${head}.${body}.${b64u(sig)}, k=${env.VAPID_PUBLIC_KEY}`;
}

// ---------- Payload encryption (RFC 8291, aes128gcm) ----------
async function hkdf(salt, ikm, info, len) {
  const k = await crypto.subtle.importKey("raw", ikm, "HKDF", false, ["deriveBits"]);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt, info }, k, len * 8));
}
async function encrypt(sub, text) {
  const uaPub = unb64u(sub.p256dh), authSecret = unb64u(sub.auth);
  const eph = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
  const asPub = new Uint8Array(await crypto.subtle.exportKey("raw", eph.publicKey));
  const uaKey = await crypto.subtle.importKey("raw", uaPub, { name: "ECDH", namedCurve: "P-256" }, false, []);
  const ecdh = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: uaKey }, eph.privateKey, 256));
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const ikm = await hkdf(authSecret, ecdh, concat(enc.encode("WebPush: info\0"), uaPub, asPub), 32);
  const cek = await hkdf(salt, ikm, enc.encode("Content-Encoding: aes128gcm\0"), 16);
  const nonce = await hkdf(salt, ikm, enc.encode("Content-Encoding: nonce\0"), 12);
  const aes = await crypto.subtle.importKey("raw", cek, "AES-GCM", false, ["encrypt"]);
  const cipher = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce }, aes, concat(enc.encode(text), new Uint8Array([2]))));
  return concat(salt, new Uint8Array([0, 0, 16, 0, asPub.length]), asPub, cipher); // rs = 4096
}

async function sendPush(env, sub, payload, ttl) {
  const res = await fetch(sub.endpoint, {
    method: "POST",
    headers: {
      Authorization: await vapidHeader(env, sub.endpoint),
      "Content-Encoding": "aes128gcm", "Content-Type": "application/octet-stream",
      TTL: String(Math.max(60, ttl)), Urgency: "high", // no Topic header: Apple rejects topics whose length is not valid base64url (e.g. 13 chars)
    },
    body: await encrypt(sub, JSON.stringify(payload)),
  });
  if (res.status === 404 || res.status === 410) await env.DB.prepare("DELETE FROM push_subscriptions WHERE endpoint = ?").bind(sub.endpoint).run();
  if (!res.ok) console.log(`push failed ${res.status} ${new URL(sub.endpoint).host}: ${(await res.text()).slice(0, 200)}`);
  return res.ok;
}

// ---------- Scheduler ----------
async function run(env) {
  const { date, min, dow } = bcClock();
  // Work out which (slot, kind) events are due right now.
  const due = [];
  for (const slot of [1, 2, 3, 4]) {
    const [start, end] = WINDOW[slot];
    if (min >= start && min < Math.min(end, start + OPEN_CATCHUP)) due.push({ slot, kind: "open" });
    if (min >= end - CLOSING_LEAD && min < end) due.push({ slot, kind: "closing" });
  }
  if (!due.length) return;

  const { results: counts } = await env.DB.prepare("SELECT slot, COUNT(*) AS n FROM confirmations WHERE date = ? GROUP BY slot").bind(date).all();
  const done = Object.fromEntries(counts.map((r) => [r.slot, r.n]));
  const { results: subs } = await env.DB.prepare(
    `SELECT s.endpoint, s.p256dh, s.auth, s.user_id,
            COALESCE(p.days, 127) AS days, COALESCE(p.slots, 15) AS slots, COALESCE(p.on_open, 1) AS on_open, COALESCE(p.on_closing, 1) AS on_closing
       FROM push_subscriptions s JOIN users u ON u.id = s.user_id AND u.active = 1
       LEFT JOIN notify_prefs p ON p.user_id = s.user_id`
  ).all();
  const { results: sent } = await env.DB.prepare("SELECT slot, kind, user_id FROM push_log WHERE date = ?").bind(date).all();
  const already = new Set(sent.map((r) => `${r.slot}|${r.kind}|${r.user_id}`));

  for (const { slot, kind } of due) {
    const need = Object.values(STATIONS).filter((s) => s.slots.includes(slot)).length;
    const left = need - (done[slot] || 0);
    if (kind === "closing" && left <= 0) continue; // everything confirmed
    const end = WINDOW[slot][1];
    const payload = kind === "open"
      ? { slot, kind, title: `Survey ${slot} is open`, body: `Window closes at ${fmt12(end)}.` }
      : { slot, kind, title: `Survey ${slot} closing soon`, body: `${left} of ${need} station${need === 1 ? "" : "s"} still need confirming. Closes at ${fmt12(end)}.` };

    // Group devices by user; each user is notified once per (date, slot, kind), on all their devices.
    const byUser = new Map();
    for (const s of subs) {
      if (!(s.days & (1 << dow)) || !(s.slots & (1 << (slot - 1))) || !(kind === "open" ? s.on_open : s.on_closing)) continue;
      if (already.has(`${slot}|${kind}|${s.user_id}`)) continue;
      (byUser.get(s.user_id) || byUser.set(s.user_id, []).get(s.user_id)).push(s);
    }
    for (const [userId, devices] of byUser) {
      const claim = await env.DB.prepare("INSERT OR IGNORE INTO push_log (date, slot, kind, user_id) VALUES (?, ?, ?, ?)").bind(date, slot, kind, userId).run();
      if (!claim.meta.changes) continue;
      const oks = await Promise.all(devices.map((d) => sendPush(env, d, payload, (end - min) * 60).catch((e) => (console.log("push error", String(e)), false))));
      // Nothing delivered (and no device was dropped as gone): release the claim so the next 5-minute tick retries.
      if (!oks.some(Boolean)) await env.DB.prepare("DELETE FROM push_log WHERE date = ? AND slot = ? AND kind = ? AND user_id = ?").bind(date, slot, kind, userId).run();
    }
  }
}

export default {
  scheduled: (_evt, env, ctx) => ctx.waitUntil(run(env)),
};
