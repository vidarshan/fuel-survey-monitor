import { err, getUser } from "../_shared.js";

// Every /api route except login needs a valid session.
export async function onRequest({ request, env, next, data }) {
  const path = new URL(request.url).pathname;
  if (path === "/api/login") return next();
  if (path === "/api/requests" && request.method === "POST") return next(); // sign-up request is public
  const user = await getUser(env, request);
  if (!user) return err("Please log in.", 401);
  data.user = user;
  return next();
}
