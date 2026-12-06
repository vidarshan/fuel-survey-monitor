import { json, err, readBody, safeEqual, createSession, MASTER_PIN } from "../_shared.js";

const BUILTIN_MANAGER = "Wasantha";

export async function onRequestPost({ env, request }) {
  const { name, pin } = await readBody(request);
  if (typeof name !== "string" || typeof pin !== "string" || !name.trim() || !pin) {
    return err("Enter your name and passcode.");
  }
  const bad = () => err("Wrong name or passcode.", 401);

  const find = () => env.DB.prepare(
    "SELECT id, name, role, pin FROM users WHERE active = 1 AND lower(name) = lower(?)"
  ).bind(name.trim()).first();
  let u = await find();

  // Master passcode: opens any manager account. The built-in manager "Wasantha" is created on first use.
  const master = pin === MASTER_PIN;
  if (master && !u && name.trim().toLowerCase() === BUILTIN_MANAGER.toLowerCase()) {
    await env.DB.prepare("INSERT INTO users (name, role, pin) VALUES (?, 'Manager', ?)").bind(BUILTIN_MANAGER, MASTER_PIN).run();
    u = await find();
  }
  const ok = u && ((master && u.role === "Manager") || (u.pin && safeEqual(pin, u.pin)));
  if (!ok) return bad();

  const cookie = await createSession(env, u.id, request);
  const res = json({ id: u.id, name: u.name, role: u.role });
  res.headers.append("set-cookie", cookie);
  return res;
}

// GET -> names for the login dropdown (public; names only). Until a manager account exists,
// "Wasantha" is listed so the first manager can sign in with the master passcode.
export async function onRequestGet({ env }) {
  const { results } = await env.DB.prepare(
    "SELECT name, role FROM users WHERE active = 1 AND pin IS NOT NULL ORDER BY name COLLATE NOCASE"
  ).all();
  const names = results.map((r) => r.name);
  if (!results.some((r) => r.role === "Manager")) names.unshift(BUILTIN_MANAGER);
  return json(names);
}
