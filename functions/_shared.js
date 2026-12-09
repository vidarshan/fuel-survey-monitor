export function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  });
}

export const err = (message, status = 400) => json({ error: message }, status);

export async function readBody(request) {
  try {
    return await request.json();
  } catch {
    return {};
  }
}

export function validDate(s) {
  if (typeof s !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(s + "T00:00:00Z");
  return !isNaN(d) && d.toISOString().slice(0, 10) === s;
}

export const validSlot = (n) => Number.isInteger(n) && n >= 1 && n <= 4;

// Stations and the survey slots each one is surveyed in.
export const STATIONS = {
  chevron: { slots: [1, 2, 3, 4] },
  petrocanada: { slots: [1, 2, 3] },
  esso: { slots: [1, 2, 3] },
};
export const validStationSlot = (station, slot) =>
  Object.hasOwn(STATIONS, station) && STATIONS[station].slots.includes(slot);

export const ROLES = ["Employee", "Supervisor", "Manager"];
export const validRole = (r) => ROLES.includes(r);

// ---- British Columbia time ----
// BC ended seasonal clock changes: the last change was spring-forward on 2026-03-08 02:00 PST
// (= 10:00 UTC); after that the province stays on UTC-7 permanently. Many runtimes still ship
// older tz data (they would report UTC-8 after Nov 1, 2026), so we hard-code the new rule for
// instants on/after the switch and only use Intl (America/Vancouver) for earlier instants.
const BC_SWITCH_MS = Date.UTC(2026, 2, 8, 10, 0, 0);
export function bcOffsetMin(ms) {
  if (ms >= BC_SWITCH_MS) return -420;
  const v = new Intl.DateTimeFormat("en-US", { timeZone: "America/Vancouver", timeZoneName: "longOffset" })
    .formatToParts(new Date(ms)).find((p) => p.type === "timeZoneName")?.value || "";
  const m = /GMT([+-])(\d\d):(\d\d)/.exec(v);
  return m ? (m[1] === "-" ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3])) : -480;
}
export function bcClock(ms = Date.now()) {
  const d = new Date(ms + bcOffsetMin(ms) * 60000);
  const p = (n) => String(n).padStart(2, "0");
  return {
    date: `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())}`,
    min: d.getUTCHours() * 60 + d.getUTCMinutes(),
    dow: d.getUTCDay(),
  };
}

// ---- Auth ----
// Every account uses a 4-digit passcode. MASTER_PIN logs in as a manager (see login.js), so nobody else may use it.
export const PIN_LEN = { Employee: 4, Supervisor: 4, Manager: 4 };
export const MASTER_PIN = "1717";
export const pinError = (pin, role) =>
  role !== "Manager" && pin === MASTER_PIN ? "That passcode is reserved. Pick another 4-digit code." : `${role} passcode must be exactly 4 digits.`;
export const validPin = (pin, role) =>
  typeof pin === "string" && /^\d{4}$/.test(pin) && (role === "Manager" || pin !== MASTER_PIN);
// Login is by account type + passcode (no name), so a passcode must be unique within its type:
// "staff" = Employee + Supervisor, "manager" = Manager.
export const loginGroup = (role) => (role === "Manager" ? ["Manager"] : ["Employee", "Supervisor"]);
export async function pinInUse(env, pin, role, excludeId = 0) {
  const g = loginGroup(role);
  const row = await env.DB.prepare(
    `SELECT 1 FROM users WHERE active = 1 AND pin = ? AND id != ? AND role IN (${g.map(() => "?").join(",")}) LIMIT 1`
  ).bind(pin, excludeId, ...g).first();
  return !!row;
}
export const PIN_TAKEN = "That passcode is already used by someone else. Pick a different 4-digit code.";
export const MAX_ATTEMPTS = 5;
export const LOCK_MINUTES = 15;
const SESSION_MAX_AGE = 400 * 86400; // browsers cap cookie lifetime at ~400 days; effectively "stay logged in"
export const COOKIE = "fsm_session";

const enc = new TextEncoder();
const toHex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
const fromHex = (h) => new Uint8Array(h.match(/../g).map((x) => parseInt(x, 16)));
export const sqlTime = (ms = Date.now()) => new Date(ms).toISOString().slice(0, 19).replace("T", " ");
export const newSalt = () => toHex(crypto.getRandomValues(new Uint8Array(16)));
export async function sha256Hex(s) { return toHex(await crypto.subtle.digest("SHA-256", enc.encode(s))); }
// PBKDF2-SHA256, 100k iterations (the Workers runtime maximum).
export async function hashPin(pin, saltHex) {
  const key = await crypto.subtle.importKey("raw", enc.encode(pin), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", hash: "SHA-256", salt: fromHex(saltHex), iterations: 100000 }, key, 256);
  return toHex(bits);
}
export function safeEqual(a, b) {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}
const readCookie = (request, name) =>
  (request.headers.get("cookie") || "").split(/;\s*/).map((c) => c.split("=")).find(([k]) => k === name)?.[1] || "";

export async function createSession(env, userId, request) {
  const token = toHex(crypto.getRandomValues(new Uint8Array(32)));
  const exp = "9999-12-31 00:00:00"; // sessions never expire server-side; they end on logout or when removed
  await env.DB.prepare("INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)")
    .bind(await sha256Hex(token), userId, exp).run();
  const secure = new URL(request.url).protocol === "https:" ? "; Secure" : "";
  return `${COOKIE}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${SESSION_MAX_AGE}${secure}`;
}
export const clearCookie = (request) =>
  `${COOKIE}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0${new URL(request.url).protocol === "https:" ? "; Secure" : ""}`;

export async function getUser(env, request) {
  const token = readCookie(request, COOKIE);
  if (!/^[0-9a-f]{64}$/.test(token)) return null;
  return await env.DB.prepare(
    `SELECT u.id, u.name, u.role FROM sessions s JOIN users u ON u.id = s.user_id
      WHERE s.token_hash = ? AND s.expires_at > datetime('now') AND u.active = 1`
  ).bind(await sha256Hex(token)).first();
}
export const isManager = (u) => u?.role === "Manager";
export const isSupervisor = (u) => u?.role === "Supervisor";
// Managers and Supervisors may override other people's confirmations (undo / confirm on their behalf).
export const canOverride = (u) => isManager(u) || isSupervisor(u);

// Weeks run Sunday-Saturday. Date strings are YYYY-MM-DD (BC dates).
export function weekStartOf(date) {
  const d = new Date(date + "T12:00:00Z");
  return new Date(d.getTime() - d.getUTCDay() * 86400000).toISOString().slice(0, 10);
}
// Which dates a user may change records on (BC dates):
//   Employee   - today only (and only their own confirmations; see surveys.js)
//   Supervisor - today plus earlier days of the current Sun-Sat week
//   Manager    - today plus any past day
// Nobody can edit the future.
export function canEditDate(user, date) {
  const today = bcClock().date;
  if (date > today) return false;
  if (date === today) return true;
  if (isManager(user)) return true;
  if (isSupervisor(user)) return date >= weekStartOf(today);
  return false;
}
export const editDateError = (user) =>
  isSupervisor(user)
    ? "Supervisors can edit records from the current week (Sunday-Saturday) only."
    : isManager(user) ? "Surveys in the future can't be edited."
    : `Only today's surveys (BC date ${bcClock().date}) can be edited.`;
