import { json, err, isManager } from "../_shared.js";

export async function onRequestGet({ env, data }) {
  if (!isManager(data.user)) return err("Only a manager can export data.", 403);
  const users = (await env.DB.prepare("SELECT id, name, role, active, created_at FROM users ORDER BY id").all()).results;
  const confirmations = (
    await env.DB.prepare("SELECT * FROM confirmations ORDER BY date, slot, station").all()
  ).results;
  const res = json({ exported_at: new Date().toISOString(), users, confirmations });
  res.headers.set("content-disposition", 'attachment; filename="fuel-survey-export.json"');
  return res;
}
