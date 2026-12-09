import { json, err, readBody, safeEqual, createSession, loginGroup, MASTER_PIN } from "../_shared.js";

const BUILTIN_MANAGER = "Wasantha";

// POST { type: "staff" | "manager", pin } - log in by account type + passcode (no name).
// (Older clients may still send { name, pin }; that keeps working.)
export async function onRequestPost({ env, request }) {
  const body = await readBody(request);
  const { name, pin, type } = body;
  if (typeof pin !== "string" || !/^\d{4}$/.test(pin)) return err("Enter your 4-digit PIN.");
  const bad = () => err("Wrong PIN.", 401);
  let u = null;

  if (typeof name === "string" && name.trim()) {
    u = await env.DB.prepare("SELECT id, name, role, pin FROM users WHERE active = 1 AND lower(name) = lower(?)").bind(name.trim()).first();
    const ok = u && ((pin === MASTER_PIN && u.role === "Manager") || (u.pin && safeEqual(pin, u.pin)));
    if (!ok) return err("Wrong name or passcode.", 401);
  } else {
    if (type !== "staff" && type !== "manager") return err("Choose Staff or Manager.");
    const roles = loginGroup(type === "manager" ? "Manager" : "Employee");
    const { results } = await env.DB.prepare(
      `SELECT id, name, role, pin FROM users WHERE active = 1 AND pin = ? AND role IN (${roles.map(() => "?").join(",")}) LIMIT 2`
    ).bind(pin, ...roles).all();
    if (results.length > 1) return err("This PIN is shared by more than one account. Ask a manager to reset it.", 409);
    u = results[0] || null;
    // Master passcode: opens the built-in manager "Wasantha" (created on first use).
    if (!u && type === "manager" && pin === MASTER_PIN) {
      u = await env.DB.prepare("SELECT id, name, role, pin FROM users WHERE active = 1 AND lower(name) = lower(?) AND role = 'Manager'").bind(BUILTIN_MANAGER).first();
      if (!u) {
        const any = await env.DB.prepare("SELECT 1 FROM users WHERE active = 1 AND role = 'Manager' LIMIT 1").first();
        if (any) return bad();
        await env.DB.prepare("INSERT INTO users (name, role, pin) VALUES (?, 'Manager', ?)").bind(BUILTIN_MANAGER, MASTER_PIN).run();
        u = await env.DB.prepare("SELECT id, name, role, pin FROM users WHERE active = 1 AND lower(name) = lower(?)").bind(BUILTIN_MANAGER).first();
      }
    }
    if (!u) return bad();
  }

  const cookie = await createSession(env, u.id, request);
  const res = json({ id: u.id, name: u.name, role: u.role });
  res.headers.append("set-cookie", cookie);
  return res;
}
