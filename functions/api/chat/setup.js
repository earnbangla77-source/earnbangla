import { json, tg, webhookSecret } from '../../_lib/chat.js';

// Open this once in the browser after adding the bot token
export async function onRequestGet({ request, env }) {
  if (!env.TELEGRAM_BOT_TOKEN) return json({ error: 'TELEGRAM_BOT_TOKEN is missing' }, 500);
  const result = await tg(env, 'setWebhook', {
    url: new URL('/api/chat/telegram-webhook', request.url).href,
    secret_token: await webhookSecret(env),
    allowed_updates: ['message']
  });
  return json(result);
}
