import { json, err, isManager } from "../../_shared.js";

// Managers only. Soft delete: past confirmations keep showing the person's name.
export async function onRequestDelete({ env, params, data }) {
  if (!isManager(data.user)) return err("Only a manager can remove people.", 403);
  const id = Number(params.id);
  if (!Number.isInteger(id)) return err("Bad id.");
  if (id === data.user.id) return err("You can't remove your own account.", 400);
  await env.DB.batch([
    env.DB.prepare("UPDATE users SET active = 0 WHERE id = ?").bind(id),
    env.DB.prepare("DELETE FROM sessions WHERE user_id = ?").bind(id),
  ]);
  return json({ ok: true });
}
