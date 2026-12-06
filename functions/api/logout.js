import { json, sha256Hex, clearCookie, COOKIE } from "../_shared.js";

export async function onRequestPost({ env, request }) {
  const token = (request.headers.get("cookie") || "").split(/;\s*/).map((c) => c.split("=")).find(([k]) => k === COOKIE)?.[1];
  if (token) await env.DB.prepare("DELETE FROM sessions WHERE token_hash = ?").bind(await sha256Hex(token)).run();
  const res = json({ ok: true });
  res.headers.append("set-cookie", clearCookie(request));
  return res;
}
