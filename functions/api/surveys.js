import { json, err, readBody, validDate, validSlot, validStationSlot, canEditDate, editDateError, canOverride } from "../_shared.js";

// GET /api/surveys?from=YYYY-MM-DD&to=YYYY-MM-DD  (max 62 days)
export async function onRequestGet({ env, request }) {
  const url = new URL(request.url);
  const from = url.searchParams.get("from");
  const to = url.searchParams.get("to");
  if (!validDate(from) || !validDate(to)) return err("from/to must be YYYY-MM-DD.");
  const days = (Date.parse(to) - Date.parse(from)) / 86400000;
  if (days < 0 || days > 62) return err("Range must be 0-62 days.");

  const { results } = await env.DB.prepare(
    `SELECT c.date, c.slot, c.station, c.user_id, u.name AS user_name, u.role AS user_role, c.confirmed_at
       FROM confirmations c JOIN users u ON u.id = c.user_id
      WHERE c.date BETWEEN ? AND ?
      ORDER BY c.date, c.slot, c.station`
  ).bind(from, to).all();
  return json(results);
}

// POST { date, slot, station } -> confirm (as the logged-in user) a survey as done
export async function onRequestPost({ env, request, data }) {
  const { date, slot, station } = await readBody(request);
  const user_id = data.user.id; // always the logged-in person
  if (!validDate(date)) return err("Bad date.");
  if (!canEditDate(data.user, date)) return err(editDateError(data.user), 403);
  if (!validSlot(slot)) return err("Slot must be 1-4.");
  if (!validStationSlot(station, slot)) return err("That station is not surveyed in this slot.");

  const res = await env.DB.prepare(
    "INSERT INTO confirmations (date, slot, station, user_id) VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING"
  ).bind(date, slot, station, user_id).run();
  if (!res.meta.changes) return err("Already confirmed by someone else.", 409);
  return json({ ok: true }, 201);
}

// DELETE ?date=...&slot=n&station=... -> undo a confirmation
export async function onRequestDelete({ env, request, data }) {
  const url = new URL(request.url);
  const date = url.searchParams.get("date");
  const slot = Number(url.searchParams.get("slot"));
  const station = url.searchParams.get("station");
  if (!validDate(date) || !validSlot(slot) || !validStationSlot(station, slot)) return err("Bad date/slot/station.");
  if (!canEditDate(data.user, date)) return err(editDateError(data.user), 403);
  const row = await env.DB.prepare(
    "SELECT user_id FROM confirmations WHERE date = ? AND slot = ? AND station = ?"
  ).bind(date, slot, station).first();
  if (row && row.user_id !== data.user.id && !canOverride(data.user)) {
    return err("Only the person who confirmed it, or a supervisor/manager, can undo this.", 403);
  }
  await env.DB.prepare(
    "DELETE FROM confirmations WHERE date = ? AND slot = ? AND station = ?"
  ).bind(date, slot, station).run();
  return json({ ok: true });
}
