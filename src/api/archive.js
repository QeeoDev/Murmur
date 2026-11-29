/**
 * Murmur · 记录：按类型检索我参与会话里的内容 + 个人笔记
 * 对应界面左侧「全部 / 聊天记录 / 图片与视频 / 文件 / 链接 / 笔记 / 其他」
 */
import { add } from './router.js';
import {
  json, fail, nowSec, cleanText, cleanMultiline, randomId, likePattern, rateLimit, LIMITS,
} from '../lib.js';

const TYPES = ['all', 'chat', 'media', 'file', 'link', 'note', 'fav', 'other'];

const NOTE_TITLE_MAX = 60;
const NOTE_SUMMARY_MAX = 120;
const NOTE_IMG_RE = /!\[\]\(mm:([A-Za-z0-9_-]{1,40})\)/g;

function toLimit(raw) {
  return Math.min(Math.max(parseInt(raw, 10) || 30, 1), 60);
}

/** 笔记正文里的插图标记不参与标题/摘要的文字统计 */
function notePlain(raw) {
  return String(raw || '').replace(NOTE_IMG_RE, ' ').replace(/\s+/g, ' ').trim();
}

function noteImages(raw) {
  const out = [];
  const text = String(raw || '');
  NOTE_IMG_RE.lastIndex = 0;
  let hit;
  while ((hit = NOTE_IMG_RE.exec(text))) {
    if (out.indexOf(hit[1]) < 0 && out.length < 9) out.push(hit[1]);
  }
  NOTE_IMG_RE.lastIndex = 0;
  return out;
}

/** 摘要留空时按正文自动截取，正文改了摘要跟着变 */
function noteSummary(row) {
  const manual = String(row.summary || '').trim();
  if (manual) return manual;
  return notePlain(row.body).slice(0, 80);
}

function noteItem(row) {
  return {
    type: 'note',
    id: row.id,
    title: String(row.title || '').trim() || '新笔记',
    summary: noteSummary(row),
    summaryAuto: !String(row.summary || '').trim(),
    body: row.body || '',
    images: noteImages(row.body),
    createdAt: row.created_at,
    updatedAt: row.updated_at || 0,
  };
}

function msgItem(row) {
  return {
    type: 'message',
    id: row.id,
    seq: row.seq,
    kind: row.kind,
    body: row.body || '',
    createdAt: row.created_at,
    conversationId: row.conversation_id,
    convTitle: row.conv_title || '会话',
    senderId: row.sender_id,
    senderName: row.sender_name || '已注销用户',
    mediaId: row.media_id || '',
    mediaName: row.media_name || '',
    mediaMime: row.media_mime || '',
    mediaSize: row.media_size || 0,
  };
}

async function loadNotes(env, userId, q, limit) {
  const args = [userId];
  let sql = 'SELECT * FROM notes WHERE user_id = ?';
  if (q) {
    sql += " AND (title LIKE ? ESCAPE '\\' OR summary LIKE ? ESCAPE '\\' OR body LIKE ? ESCAPE '\\')";
    const pat = likePattern(q);
    args.push(pat, pat, pat);
  }
  sql += ` ORDER BY created_at DESC LIMIT ${limit}`;
  const res = await env.DB.prepare(sql).bind(...args).all();
  return (res.results || []).map(noteItem);
}

async function loadMessages(env, userId, type, q, limit, before) {
  const args = [userId, userId];
  let sql = `
    SELECT m.seq, m.id, m.kind, m.body, m.created_at, m.conversation_id, m.media_id, m.sender_id,
           md.name AS media_name, md.mime AS media_mime, md.size AS media_size,
           u.display_name AS sender_name,
           COALESCE(NULLIF(c.title, ''), (
             SELECT u2.display_name FROM members m2 JOIN users u2 ON u2.id = m2.user_id
             WHERE m2.conversation_id = c.id AND m2.user_id <> ? LIMIT 1
           ), '会话') AS conv_title
    FROM messages m
    JOIN members me ON me.conversation_id = m.conversation_id AND me.user_id = ?
    JOIN conversations c ON c.id = m.conversation_id
    LEFT JOIN media md ON md.id = m.media_id
    LEFT JOIN users u ON u.id = m.sender_id
    WHERE m.revoked_at IS NULL`;

  if (type === 'media') sql += " AND m.kind IN ('image','video')";
  else if (type === 'file') sql += " AND m.kind = 'file'";
  else if (type === 'other') sql += " AND m.kind IN ('voice','sticker','contact','system')";
  else if (type === 'link') sql += " AND m.body LIKE '%http%'";

  if (q) {
    sql += " AND m.body LIKE ? ESCAPE '\\'";
    args.push(likePattern(q));
  }
  if (before) {
    sql += ' AND m.seq < ?';
    args.push(before);
  }
  sql += ` ORDER BY m.seq DESC LIMIT ${limit}`;

  const res = await env.DB.prepare(sql).bind(...args).all();
  return (res.results || []).map(msgItem);
}

/** 收藏：消息右键「收藏」进来，按收藏时间倒序 */
async function loadFavorites(env, userId, q, limit) {
  const args = [userId, userId];
  let sql = `
    SELECT m.seq, m.id, m.kind, m.body, m.created_at, m.conversation_id, m.media_id, m.sender_id,
           md.name AS media_name, md.mime AS media_mime, md.size AS media_size,
           u.display_name AS sender_name,
           COALESCE(NULLIF(c.title, ''), (
             SELECT u2.display_name FROM members m2 JOIN users u2 ON u2.id = m2.user_id
             WHERE m2.conversation_id = c.id AND m2.user_id <> ? LIMIT 1
           ), '会话') AS conv_title
    FROM message_marks mk
    JOIN messages m ON m.id = mk.message_id AND m.revoked_at IS NULL
    JOIN conversations c ON c.id = m.conversation_id
    LEFT JOIN media md ON md.id = m.media_id
    LEFT JOIN users u ON u.id = m.sender_id
    WHERE mk.user_id = ? AND mk.kind = 'fav'`;
  if (q) {
    sql += " AND m.body LIKE ? ESCAPE '\\'";
    args.push(likePattern(q));
  }
  sql += ` ORDER BY mk.created_at DESC LIMIT ${limit}`;
  const res = await env.DB.prepare(sql).bind(...args).all();
  return (res.results || []).map((row) => ({ ...msgItem(row), fav: true }));
}

add('GET', '/api/archive', async ({ env, user, url }) => {
  const rawType = cleanText(url.searchParams.get('type'), 12) || 'all';
  const type = TYPES.indexOf(rawType) >= 0 ? rawType : 'all';
  const q = cleanText(url.searchParams.get('q'), 60);
  const limit = toLimit(url.searchParams.get('limit'));
  const before = parseInt(url.searchParams.get('before'), 10) || 0;

  if (type === 'note') {
    return json({ ok: true, items: await loadNotes(env, user.id, q, limit), hasMore: false });
  }
  if (type === 'fav') {
    return json({ ok: true, items: await loadFavorites(env, user.id, q, limit), hasMore: false });
  }

  const messages = await loadMessages(env, user.id, type, q, limit, before);
  if (type !== 'all') return json({ ok: true, items: messages, hasMore: messages.length >= limit });

  // 全部：消息 + 笔记按时间合并
  const notes = before ? [] : await loadNotes(env, user.id, q, limit);
  const merged = messages.concat(notes).sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  return json({
    ok: true,
    items: merged.slice(0, limit),
    hasMore: messages.length >= limit || (merged.length > limit),
  });
});

/* -------------------------------- 笔记 ---------------------------------- */

add('POST', '/api/notes', async ({ request, env, user }) => {
  const rl = await rateLimit(env, `note:${user.id}`, 30, 60);
  if (!rl.allowed) return fail('保存太频繁，请稍后再试', 429);
  const body = await request.json().catch(() => ({}));
  const text = cleanMultiline(body.body, LIMITS.maxNote);
  if (!text) return fail('笔记内容不能为空', 400);
  const title = cleanText(body.title, NOTE_TITLE_MAX);
  const summary = cleanText(body.summary, NOTE_SUMMARY_MAX);
  const id = 'n' + randomId(16);
  const now = nowSec();
  await env.DB.prepare(
    'INSERT INTO notes (id, user_id, title, summary, body, created_at) VALUES (?, ?, ?, ?, ?, ?)',
  ).bind(id, user.id, title, summary, text, now).run();
  return json({
    ok: true,
    note: noteItem({ id, title, summary, body: text, created_at: now, updated_at: 0 }),
  });
});

add('GET', '/api/notes/:id', async ({ env, user, params }) => {
  const row = await env.DB.prepare('SELECT * FROM notes WHERE id = ? AND user_id = ?')
    .bind(params.id, user.id).first();
  if (!row) return fail('笔记不存在', 404);
  return json({ ok: true, note: noteItem(row) });
});

add('PATCH', '/api/notes/:id', async ({ request, env, user, params }) => {
  const body = await request.json().catch(() => ({}));
  const text = cleanMultiline(body.body, LIMITS.maxNote);
  if (!text) return fail('笔记内容不能为空', 400);
  const row = await env.DB.prepare('SELECT * FROM notes WHERE id = ? AND user_id = ?')
    .bind(params.id, user.id).first();
  if (!row) return fail('笔记不存在', 404);
  const title = body.title === undefined ? (row.title || '') : cleanText(body.title, NOTE_TITLE_MAX);
  const summary = body.summary === undefined ? (row.summary || '') : cleanText(body.summary, NOTE_SUMMARY_MAX);
  const now = nowSec();
  await env.DB.prepare('UPDATE notes SET title = ?, summary = ?, body = ?, updated_at = ? WHERE id = ?')
    .bind(title, summary, text, now, row.id).run();
  return json({
    ok: true,
    note: noteItem({ id: row.id, title, summary, body: text, created_at: row.created_at, updated_at: now }),
  });
});

add('DELETE', '/api/notes/:id', async ({ env, user, params }) => {
  await env.DB.prepare('DELETE FROM notes WHERE id = ? AND user_id = ?')
    .bind(params.id, user.id).run();
  return json({ ok: true });
});
