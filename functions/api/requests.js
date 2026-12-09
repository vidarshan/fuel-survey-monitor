import { json, err, readBody, validPin, pinError, isManager, pinInUse, PIN_TAKEN } from "../_shared.js";

const MAX_PENDING = 50;

// POST { name, pin } - PUBLIC (no login): ask for an account. A manager must approve it.
export async function onRequestPost({ env, request }) {
  const body = await readBody(request);
  const name = typeof body.name === "string" ? body.name.trim().replace(/\s+/g, " ") : "";
  if (!name || name.length > 60) return err("Name must be 1-60 characters.");
  if (!validPin(body.pin, "Employee")) return err(pinError(body.pin, "Employee"));

  if (await pinInUse(env, body.pin, "Employee")) return err(PIN_TAKEN, 409);
  const dup = await env.DB.prepare("SELECT 1 FROM users WHERE active = 1 AND lower(name) = lower(?)").bind(name).first();
  if (dup) return err("An account with that name already exists.", 409);
  const pend = await env.DB.prepare("SELECT 1 FROM account_requests WHERE lower(name) = lower(?)").bind(name).first();
  if (pend) return err("A request for that name is already waiting for a manager.", 409);
  const { n } = await env.DB.prepare("SELECT COUNT(*) AS n FROM account_requests").first();
  if (n >= MAX_PENDING) return err("Too many pending requests. Ask a manager to clear them.", 429);

  await env.DB.prepare("INSERT INTO account_requests (name, pin) VALUES (?, ?)").bind(name, body.pin).run();
  return json({ ok: true }, 201);
}

// GET - managers only: pending requests
export async function onRequestGet({ env, data }) {
  if (!isManager(data.user)) return err("Only a manager can see account requests.", 403);
  const { results } = await env.DB.prepare("SELECT id, name, pin, created_at FROM account_requests ORDER BY id").all();
  return json(results);
}
