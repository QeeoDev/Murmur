-- Murmur · 聊天服务数据库结构（全部 IF NOT EXISTS，可重复执行）

CREATE TABLE IF NOT EXISTS users (
  id            TEXT PRIMARY KEY,
  number        TEXT NOT NULL DEFAULT '',
  email         TEXT NOT NULL DEFAULT '',
  username      TEXT NOT NULL UNIQUE,
  display_name  TEXT NOT NULL,
  avatar_hue    INTEGER NOT NULL DEFAULT 210,
  avatar_key    TEXT NOT NULL DEFAULT '',
  cover_key     TEXT NOT NULL DEFAULT '',
  cover_color   TEXT NOT NULL DEFAULT '',
  gender        TEXT NOT NULL DEFAULT '',
  location      TEXT NOT NULL DEFAULT '',
  bio           TEXT NOT NULL DEFAULT '',
  birthday      TEXT NOT NULL DEFAULT '',
  status_emoji  TEXT NOT NULL DEFAULT '',
  status_text   TEXT NOT NULL DEFAULT '',
  -- 别人可以通过哪些方式找到我：email,id,username 的逗号组合；none = 禁止
  discover_by   TEXT NOT NULL DEFAULT 'email,id,username',
  -- 好友申请策略：none 禁止 / verify 需要验证 / open 全部通过
  friend_policy TEXT NOT NULL DEFAULT 'verify',
  pw_salt       TEXT NOT NULL,
  pw_hash       TEXT NOT NULL,
  is_admin      INTEGER NOT NULL DEFAULT 0,
  disabled      INTEGER NOT NULL DEFAULT 0,
  created_at    INTEGER NOT NULL,
  last_seen_at  INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_users_seen ON users(last_seen_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS idx_users_number ON users(number) WHERE number <> '';
CREATE UNIQUE INDEX IF NOT EXISTS idx_users_email ON users(email) WHERE email <> '';

CREATE TABLE IF NOT EXISTS invites (
  id          TEXT PRIMARY KEY,
  code        TEXT NOT NULL UNIQUE,
  created_by  TEXT NOT NULL,
  note        TEXT NOT NULL DEFAULT '',
  max_uses    INTEGER NOT NULL DEFAULT 1,
  used_count  INTEGER NOT NULL DEFAULT 0,
  expires_at  INTEGER NOT NULL DEFAULT 0,
  created_at  INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_invites_code ON invites(code);

CREATE TABLE IF NOT EXISTS conversations (
  id              TEXT PRIMARY KEY,
  number          TEXT NOT NULL DEFAULT '',
  kind            TEXT NOT NULL DEFAULT 'dm',
  title           TEXT NOT NULL DEFAULT '',
  avatar_key      TEXT NOT NULL DEFAULT '',
  owner_id        TEXT NOT NULL DEFAULT '',
  dm_key          TEXT UNIQUE,
  last_seq        INTEGER NOT NULL DEFAULT 0,
  last_preview    TEXT NOT NULL DEFAULT '',
  last_at         INTEGER NOT NULL DEFAULT 0,
  last_sender_id  TEXT NOT NULL DEFAULT '',
  last_kind       TEXT NOT NULL DEFAULT '',
  last_sender_name TEXT NOT NULL DEFAULT '',
  mute_all        INTEGER NOT NULL DEFAULT 0,
  slow_mode       INTEGER NOT NULL DEFAULT 0,
  join_mode       TEXT NOT NULL DEFAULT 'free',
  auto_approve    INTEGER NOT NULL DEFAULT 0,
  searchable      INTEGER NOT NULL DEFAULT 1,
  announcement    TEXT NOT NULL DEFAULT '',
  created_at      INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_conv_last ON conversations(last_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS idx_conv_number ON conversations(number) WHERE number <> '';

CREATE TABLE IF NOT EXISTS members (
  conversation_id  TEXT NOT NULL,
  user_id          TEXT NOT NULL,
  role             TEXT NOT NULL DEFAULT 'member',
  joined_at        INTEGER NOT NULL,
  last_read_seq    INTEGER NOT NULL DEFAULT 0,
  muted            INTEGER NOT NULL DEFAULT 0,
  pinned           INTEGER NOT NULL DEFAULT 0,
  archived         INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (conversation_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_members_user ON members(user_id, archived, pinned);
CREATE INDEX IF NOT EXISTS idx_members_conv ON members(conversation_id);

CREATE TABLE IF NOT EXISTS messages (
  seq              INTEGER PRIMARY KEY AUTOINCREMENT,
  id               TEXT NOT NULL UNIQUE,
  conversation_id  TEXT NOT NULL,
  sender_id        TEXT NOT NULL,
  kind             TEXT NOT NULL DEFAULT 'text',
  body             TEXT NOT NULL DEFAULT '',
  media_id         TEXT,
  media_ids        TEXT,
  reply_to         TEXT,
  client_msg_id    TEXT NOT NULL DEFAULT '',
  edited_at        INTEGER,
  created_at       INTEGER NOT NULL,
  revoked_at       INTEGER
);
CREATE INDEX IF NOT EXISTS idx_messages_conv ON messages(conversation_id, seq DESC);
CREATE INDEX IF NOT EXISTS idx_messages_sender ON messages(conversation_id, sender_id, seq DESC);
CREATE UNIQUE INDEX IF NOT EXISTS idx_messages_client
  ON messages(conversation_id, client_msg_id) WHERE client_msg_id <> '';

CREATE TABLE IF NOT EXISTS reactions (
  message_id  TEXT NOT NULL,
  user_id     TEXT NOT NULL,
  emoji       TEXT NOT NULL,
  created_at  INTEGER NOT NULL,
  PRIMARY KEY (message_id, user_id, emoji)
);
CREATE INDEX IF NOT EXISTS idx_reactions_msg ON reactions(message_id);

/* ---------------------- 好友火花：每天是否聊过天（2026-11-30） ---------------------- */
/* 私聊里每天每人只记一行，用于计算连续聊天天数（按东八区自然日） */
CREATE TABLE IF NOT EXISTS chat_days (
  conversation_id TEXT NOT NULL,
  user_id         TEXT NOT NULL,
  day             TEXT NOT NULL,
  created_at      INTEGER NOT NULL,
  PRIMARY KEY (conversation_id, user_id, day)
);
CREATE INDEX IF NOT EXISTS idx_chat_days_conv ON chat_days(conversation_id, day);

/* ---------------------- 单方面删除：只对自己隐藏（2026-11-28） ---------------------- */
CREATE TABLE IF NOT EXISTS message_hides (
  message_id  TEXT NOT NULL,
  user_id     TEXT NOT NULL,
  created_at  INTEGER NOT NULL,
  PRIMARY KEY (message_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_message_hides_user ON message_hides(user_id, created_at DESC);

/* ---------------------- 表情包：自己添加的图片表情（2026-11-28） ---------------------- */
CREATE TABLE IF NOT EXISTS stickers (
  id          TEXT PRIMARY KEY,
  user_id     TEXT NOT NULL,
  media_id    TEXT NOT NULL,
  name        TEXT NOT NULL DEFAULT '',
  created_at  INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_stickers_user ON stickers(user_id, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS idx_stickers_media ON stickers(user_id, media_id);

/* ---------------------- 消息标记：收藏 / 精华（2026-11-28） ---------------------- */
CREATE TABLE IF NOT EXISTS message_marks (
  message_id  TEXT NOT NULL,
  user_id     TEXT NOT NULL,
  kind        TEXT NOT NULL,            -- fav 收藏 / essence 精华
  created_at  INTEGER NOT NULL,
  PRIMARY KEY (message_id, user_id, kind)
);
CREATE INDEX IF NOT EXISTS idx_message_marks_kind ON message_marks(kind, message_id);
CREATE INDEX IF NOT EXISTS idx_message_marks_user ON message_marks(user_id, kind, created_at DESC);

CREATE TABLE IF NOT EXISTS media (
  id               TEXT PRIMARY KEY,
  conversation_id  TEXT NOT NULL,
  uploader_id      TEXT NOT NULL,
  r2_key           TEXT NOT NULL,
  name             TEXT NOT NULL DEFAULT '',
  mime             TEXT NOT NULL DEFAULT 'application/octet-stream',
  size             INTEGER NOT NULL DEFAULT 0,
  width            INTEGER,
  height           INTEGER,
  created_at       INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_media_conv ON media(conversation_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_media_created ON media(created_at);
CREATE INDEX IF NOT EXISTS idx_media_uploader ON media(uploader_id);

CREATE TABLE IF NOT EXISTS rate_limits (
  k             TEXT PRIMARY KEY,
  window_start  INTEGER NOT NULL,
  count         INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS join_requests (
  conversation_id  TEXT NOT NULL,
  user_id          TEXT NOT NULL,
  status           TEXT NOT NULL DEFAULT 'pending',
  created_at       INTEGER NOT NULL,
  PRIMARY KEY (conversation_id, user_id)
);

CREATE TABLE IF NOT EXISTS settings (
  k           TEXT PRIMARY KEY,
  v           TEXT NOT NULL DEFAULT '',
  updated_at  INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS friends (
  user_id     TEXT NOT NULL,
  friend_id   TEXT NOT NULL,
  created_at  INTEGER NOT NULL,
  PRIMARY KEY (user_id, friend_id)
);
CREATE INDEX IF NOT EXISTS idx_friends_user ON friends(user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS friend_requests (
  from_id     TEXT NOT NULL,
  to_id       TEXT NOT NULL,
  status      TEXT NOT NULL DEFAULT 'pending',
  created_at  INTEGER NOT NULL,
  updated_at  INTEGER NOT NULL,
  PRIMARY KEY (from_id, to_id)
);
CREATE INDEX IF NOT EXISTS idx_freq_to ON friend_requests(to_id, status, updated_at DESC);

CREATE TABLE IF NOT EXISTS blocks (
  user_id     TEXT NOT NULL,
  blocked_id  TEXT NOT NULL,
  created_at  INTEGER NOT NULL,
  PRIMARY KEY (user_id, blocked_id)
);
CREATE INDEX IF NOT EXISTS idx_blocks_user ON blocks(user_id);

/* --------------------------- 记录 / 笔记（收藏） --------------------------- */
CREATE TABLE IF NOT EXISTS notes (
  id          TEXT PRIMARY KEY,
  user_id     TEXT NOT NULL,
  title       TEXT NOT NULL DEFAULT '',
  summary     TEXT NOT NULL DEFAULT '',
  body        TEXT NOT NULL DEFAULT '',
  created_at  INTEGER NOT NULL,
  updated_at  INTEGER
);
CREATE INDEX IF NOT EXISTS idx_notes_user ON notes(user_id, created_at DESC);

/* -------------------------------- 邮箱 ---------------------------------- */
CREATE TABLE IF NOT EXISTS mailboxes (
  user_id     TEXT PRIMARY KEY,
  address     TEXT NOT NULL UNIQUE,
  local_part  TEXT NOT NULL,
  aliases     TEXT NOT NULL DEFAULT '[]',
  disabled    TEXT NOT NULL DEFAULT '[]',
  default_address TEXT,
  unread      INTEGER NOT NULL DEFAULT 0,
  created_at  INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_mailboxes_user ON mailboxes(user_id);

-- 收信地址唯一索引：主地址 + 英文别名都落在这里，避免并发撞名与全表扫描
CREATE TABLE IF NOT EXISTS mailbox_addresses (
  address     TEXT PRIMARY KEY,
  user_id     TEXT NOT NULL,
  created_at  INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_mailbox_addresses_user ON mailbox_addresses(user_id);

CREATE TABLE IF NOT EXISTS mails (
  id            TEXT PRIMARY KEY,
  user_id       TEXT NOT NULL,
  from_name     TEXT NOT NULL DEFAULT '',
  from_addr     TEXT NOT NULL,
  to_addr       TEXT NOT NULL,
  subject       TEXT NOT NULL DEFAULT '',
  snippet       TEXT NOT NULL DEFAULT '',
  body_text     TEXT NOT NULL DEFAULT '',
  body_html     TEXT,
  headers       TEXT NOT NULL DEFAULT '[]',
  attach_count  INTEGER NOT NULL DEFAULT 0,
  raw_size      INTEGER NOT NULL DEFAULT 0,
  is_read       INTEGER NOT NULL DEFAULT 0,
  starred       INTEGER NOT NULL DEFAULT 0,
  deleted_at    INTEGER NOT NULL DEFAULT 0,
  received_at   INTEGER NOT NULL,
  -- 发信相关（2026-11-28）：in 收到 / out 已发送 / draft 草稿
  direction     TEXT NOT NULL DEFAULT 'in',
  status        TEXT NOT NULL DEFAULT '',
  cc_addr       TEXT NOT NULL DEFAULT '',
  bcc_addr      TEXT NOT NULL DEFAULT '',
  reply_to_id   TEXT NOT NULL DEFAULT '',
  updated_at    INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_mails_user ON mails(user_id, received_at DESC);
CREATE INDEX IF NOT EXISTS idx_mails_dir ON mails(user_id, direction, received_at DESC);

CREATE TABLE IF NOT EXISTS mail_attachments (
  id          TEXT PRIMARY KEY,
  mail_id     TEXT NOT NULL,
  user_id     TEXT NOT NULL,
  filename    TEXT NOT NULL DEFAULT '',
  mime        TEXT NOT NULL DEFAULT 'application/octet-stream',
  size        INTEGER NOT NULL DEFAULT 0,
  content     TEXT,
  r2_key      TEXT,
  content_id  TEXT
);
CREATE INDEX IF NOT EXISTS idx_mail_attachments ON mail_attachments(mail_id);
CREATE INDEX IF NOT EXISTS idx_mail_attachments_user ON mail_attachments(user_id);

/* ------------------------------- 朋友圈 --------------------------------- */
CREATE TABLE IF NOT EXISTS moments (
  id          TEXT PRIMARY KEY,
  user_id     TEXT NOT NULL,
  body        TEXT NOT NULL DEFAULT '',
  media_ids   TEXT NOT NULL DEFAULT '[]',
  created_at  INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_moments_created ON moments(created_at DESC);

CREATE TABLE IF NOT EXISTS moment_likes (
  moment_id   TEXT NOT NULL,
  user_id     TEXT NOT NULL,
  created_at  INTEGER NOT NULL,
  PRIMARY KEY (moment_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_moment_likes ON moment_likes(moment_id);

CREATE TABLE IF NOT EXISTS moment_comments (
  id          TEXT PRIMARY KEY,
  moment_id   TEXT NOT NULL,
  user_id     TEXT NOT NULL,
  body        TEXT NOT NULL,
  reply_to    TEXT,
  created_at  INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_moment_comments ON moment_comments(moment_id, created_at);

/* ------------------------------- 管理审计 -------------------------------- */
CREATE TABLE IF NOT EXISTS admin_events (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  actor       TEXT NOT NULL DEFAULT '',
  action      TEXT NOT NULL DEFAULT '',
  target      TEXT NOT NULL DEFAULT '',
  detail      TEXT NOT NULL DEFAULT '',
  ip          TEXT NOT NULL DEFAULT '',
  created_at  INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_admin_events_created ON admin_events(created_at DESC);
