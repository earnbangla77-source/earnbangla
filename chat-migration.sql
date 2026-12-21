CREATE TABLE IF NOT EXISTS chat_messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_key TEXT NOT NULL,
  sender TEXT NOT NULL,
  body TEXT NOT NULL,
  tg_id INTEGER UNIQUE,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_chat_user ON chat_messages (user_key, id);
