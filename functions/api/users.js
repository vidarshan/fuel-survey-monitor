import { json, err, readBody, validRole, validPin, pinError, isManager } from "../_shared.js";

export async function onRequestGet({ env }) {
  const { results } = await env.DB.prepare(
    "SELECT id, name, role, (pin IS NOT NULL) AS has_pin FROM users WHERE active = 1 ORDER BY name COLLATE NOCASE"
  ).all();
  return json(results);
}

// Managers only: create an account with a passcode (4 digits; role Employee, Supervisor or Manager).
export async function onRequestPost({ env, request, data }) {
  if (!isManager(data.user)) return err("Only a manager can add people.", 403);
  const body = await readBody(request);
  const name = typeof body.name === "string" ? body.name.trim() : "";
  if (!name || name.length > 60) return err("Name must be 1-60 characters.");
  const role = body.role ?? "Employee";
  if (!validRole(role)) return err("Unknown role.");
  if (!validPin(body.pin, role)) return err(pinError(body.pin, role));

  const dup = await env.DB.prepare(
    "SELECT id FROM users WHERE active = 1 AND lower(name) = lower(?)"
  ).bind(name).first();
  if (dup) return err("An account with that name already exists.", 409);

  const row = await env.DB.prepare(
    "INSERT INTO users (name, role, pin) VALUES (?, ?, ?) RETURNING id, name, role"
  ).bind(name, role, body.pin).first();
  return json(row, 201);
}
