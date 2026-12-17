// functions/api/admin/_middleware.js
// /api/admin/ এর সব endpoint-এ অ্যাডমিন লগইন বাধ্যতামূলক করে।
// session যাচাইয়ের নিয়ম me.js থেকেই নেওয়া হয়।
import * as me from "./me.js";

const OPEN = ["/api/admin/login", "/api/admin/logout", "/api/admin/me"];

const deny = (error, status) =>
  new Response(JSON.stringify({ error }), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  });

export async function onRequest(context) {
  const { request } = context;
  const url = new URL(request.url);
  if (OPEN.includes(url.pathname.replace(/\/+$/, ""))) return context.next();

  try {
    const check = me.onRequestGet || me.onRequest;
    const res = await check({
      ...context,
      request: new Request(new URL("/api/admin/me", url), { headers: request.headers }),
    });
    if (!res.ok) return deny("Please log in as admin.", 401);
  } catch (err) {
    console.error("admin auth check failed:", err);
    return deny("Could not verify admin login.", 500);
  }
  return context.next();
}
