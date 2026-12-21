import * as me from '../api/auth/me.js';

export const DAY = 24 * 60 * 60 * 1000;
export const json = (data, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });

// Reuses the site's own /api/auth/me logic to find the signed-in user
export async function getUser(context) {
  const handler = me.onRequestGet || me.onRequest;
  const request = new Request(new URL('/api/auth/me', context.request.url), { headers: context.request.headers });
  const res = await handler({ ...context, request });
  if (!res.ok) return null;
  const data = await res.json();
  return data.user && data.user.id != null ? data.user : null;
}

export const userKey = id => String(id).replace(/[^A-Za-z0-9]/g, '');

export async function tg(env, method, body) {
  const res = await fetch(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/${method}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
  });
  return res.json();
}

export async function webhookSecret(env) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode('hook:' + env.TELEGRAM_BOT_TOKEN));
  return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
}

export const cleanup = env =>
  env.DB.prepare('DELETE FROM chat_messages WHERE created_at < ?').bind(Date.now() - DAY).run();
