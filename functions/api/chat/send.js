import { json, getUser, userKey, tg, cleanup } from '../../_lib/chat.js';

export async function onRequestPost(context) {
  const { request, env } = context;
  const user = await getUser(context);
  if (!user) return json({ error: 'Please sign in first.' }, 401);
  if (!env.TELEGRAM_BOT_TOKEN || !env.TELEGRAM_CHAT_ID) return json({ error: 'Live chat is not set up yet.' }, 503);

  const { text } = await request.json().catch(() => ({}));
  const body = String(text || '').trim().slice(0, 1000);
  if (!body) return json({ error: 'Type a message first.' }, 400);

  const key = userKey(user.id);
  const recent = await env.DB.prepare(
    "SELECT COUNT(*) AS n FROM chat_messages WHERE user_key = ? AND sender = 'user' AND created_at > ?"
  ).bind(key, Date.now() - 60000).first();
  if (recent.n >= 8) return json({ error: 'Too many messages. Wait a minute.' }, 429);

  const name = String(user.username || 'User').replace(/#/g, '');
  const sent = await tg(env, 'sendMessage', { chat_id: env.TELEGRAM_CHAT_ID, text: `#u_${key} · ${name}\n\n${body}` });
  if (!sent.ok) return json({ error: 'Message not sent. Try again.' }, 502);

  // Empty row, only used for the rate limit (the text lives in Telegram)
  await env.DB.prepare("INSERT INTO chat_messages (user_key, sender, body, created_at) VALUES (?, 'user', '', ?)")
    .bind(key, Date.now()).run();
  context.waitUntil(cleanup(env));
  return json({ ok: true });
}
