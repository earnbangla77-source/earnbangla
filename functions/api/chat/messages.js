import { json, getUser, userKey, DAY } from '../../_lib/chat.js';

export async function onRequestGet(context) {
  const user = await getUser(context);
  if (!user) return json({ error: 'Please sign in first.' }, 401);
  const after = Number(new URL(context.request.url).searchParams.get('after')) || 0;
  const { results } = await context.env.DB.prepare(
    "SELECT id, body, created_at FROM chat_messages WHERE user_key = ? AND sender = 'team' AND id > ? AND created_at > ? ORDER BY id LIMIT 50"
  ).bind(userKey(user.id), after, Date.now() - DAY).all();
  return json({ messages: results });
}
