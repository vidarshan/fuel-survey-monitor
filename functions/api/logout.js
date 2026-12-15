import { json, sha256Hex, clearCookie, COOKIE } from "../_shared.js";

export async function onRequestPost({ env, request, data }) {
  // Drop this device's push subscription so a shared phone stops getting the previous user's notifications.
  const endpoint = (await request.json().catch(() => ({}))).endpoint;
  if (typeof endpoint === "string") await env.DB.prepare("DELETE FROM push_subscriptions WHERE endpoint = ? AND user_id = ?").bind(endpoint, data.user.id).run();
  const token = (request.headers.get("cookie") || "").split(/;\s*/).map((c) => c.split("=")).find(([k]) => k === COOKIE)?.[1];
  if (token) await env.DB.prepare("DELETE FROM sessions WHERE token_hash = ?").bind(await sha256Hex(token)).run();
  const res = json({ ok: true });
  res.headers.append("set-cookie", clearCookie(request));
  return res;
}
