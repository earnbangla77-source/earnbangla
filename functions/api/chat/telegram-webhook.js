import { tg, webhookSecret, cleanup } from '../../_lib/chat.js';

export async function onRequestPost(context) {
  const { request, env } = context;
  if (request.headers.get('X-Telegram-Bot-Api-Secret-Token') !== await webhookSecret(env)) {
    return new Response('Forbidden', { status: 403 });
  }
  const msg = (await request.json()).message;
  if (!msg) return new Response('OK');

  const chatId = String(msg.chat.id);
  const say = text => tg(env, 'sendMessage', { chat_id: chatId, text });

  if (chatId !== String(env.TELEGRAM_CHAT_ID || '')) {
    // First-time setup: shows the chat ID to put in Cloudflare
    if (msg.text === '/start') await say(`Your chat ID: ${chatId}`);
    return new Response('OK');
  }

  const match = /^#u_([A-Za-z0-9]+)/.exec(msg.reply_to_message?.text || '');
  if (!match) { await say('Reply to a user’s message to answer them.'); return new Response('OK'); }
  if (!msg.text) { await say('Only text replies are supported.'); return new Response('OK'); }

  await env.DB.prepare(
    "INSERT OR IGNORE INTO chat_messages (user_key, sender, body, tg_id, created_at) VALUES (?, 'team', ?, ?, ?)"
  ).bind(match[1], msg.text, msg.message_id, Date.now()).run();
  context.waitUntil(cleanup(env));
  return new Response('OK');
}
