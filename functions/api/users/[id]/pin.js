import { json, err, readBody, isManager, validPin, pinError, pinInUse, PIN_TAKEN } from "../../../_shared.js";

// POST { pin } - a manager sets/resets someone's passcode. Clears any lockout and logs them out.
export async function onRequestPost({ env, request, params, data }) {
  if (!isManager(data.user)) return err("Only a manager can reset passcodes.", 403);
  const id = Number(params.id);
  const target = await env.DB.prepare("SELECT id, role FROM users WHERE id = ? AND active = 1").bind(id).first();
  if (!target) return err("Unknown account.", 404);
  const { pin } = await readBody(request);
  if (!validPin(pin, target.role)) return err(pinError(pin, target.role));
  if (await pinInUse(env, pin, target.role, id)) return err(PIN_TAKEN, 409);
  await env.DB.batch([
    env.DB.prepare("UPDATE users SET pin = ? WHERE id = ?").bind(pin, id),
    env.DB.prepare("DELETE FROM sessions WHERE user_id = ?").bind(id),
  ]);
  return json({ ok: true });
}
