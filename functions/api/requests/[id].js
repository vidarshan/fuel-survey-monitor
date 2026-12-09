import { json, err, readBody, validRole, validPin, pinError, isManager, pinInUse, PIN_TAKEN } from "../../_shared.js";

// POST { role } - managers only: approve, creating the account with the passcode the person chose.
export async function onRequestPost({ env, request, params, data }) {
  if (!isManager(data.user)) return err("Only a manager can approve requests.", 403);
  const id = Number(params.id);
  const req = await env.DB.prepare("SELECT id, name, pin FROM account_requests WHERE id = ?").bind(id).first();
  if (!req) return err("That request no longer exists.", 404);
  const { role = "Employee" } = await readBody(request);
  if (!validRole(role)) return err("Unknown role.");
  if (!validPin(req.pin, role)) return err(pinError(req.pin, role));
  if (await pinInUse(env, req.pin, role)) return err("That passcode is already used by another account. Decline this request and ask them to pick a different one.", 409);
  const dup = await env.DB.prepare("SELECT 1 FROM users WHERE active = 1 AND lower(name) = lower(?)").bind(req.name).first();
  if (dup) return err("An account with that name already exists.", 409);
  await env.DB.batch([
    env.DB.prepare("INSERT INTO users (name, role, pin) VALUES (?, ?, ?)").bind(req.name, role, req.pin),
    env.DB.prepare("DELETE FROM account_requests WHERE id = ?").bind(id),
  ]);
  return json({ ok: true });
}

// DELETE - managers only: decline
export async function onRequestDelete({ env, params, data }) {
  if (!isManager(data.user)) return err("Only a manager can decline requests.", 403);
  await env.DB.prepare("DELETE FROM account_requests WHERE id = ?").bind(Number(params.id)).run();
  return json({ ok: true });
}
