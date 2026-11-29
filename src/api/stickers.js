/**
 * Murmur · 表情包：自己添加的图片表情
 * 图片本身还是走 /api/upload?scope=sticker 存进 R2，这里只维护「谁收藏了哪张图」
 */
import { add } from './router.js';
import { json, fail, nowSec, cleanText, randomId, rateLimit } from '../lib.js';

const MAX_STICKERS = 120;

function stickerOut(row) {
  return {
    id: row.id,
    mediaId: row.media_id,
    name: row.name || '',
    media: {
      id: row.media_id,
      name: row.name || '表情',
      mime: row.mime || 'image/png',
      width: row.width || 0,
      height: row.height || 0,
    },
    createdAt: row.created_at,
  };
}

add('GET', '/api/stickers', async ({ env, user }) => {
  const rows = await env.DB.prepare(
    `SELECT s.*, m.mime, m.width, m.height FROM stickers s
     LEFT JOIN media m ON m.id = s.media_id
     WHERE s.user_id = ? ORDER BY s.created_at DESC LIMIT 300`,
  ).bind(user.id).all();
  return json({ ok: true, stickers: (rows.results || []).map(stickerOut) });
});

add('POST', '/api/stickers', async ({ request, env, user }) => {
  const rl = await rateLimit(env, `sticker:${user.id}`, 60, 600);
  if (!rl.allowed) return fail('添加得太频繁了，歇一下再试', 429);

  const body = await request.json().catch(() => ({}));
  const mediaId = cleanText(body.mediaId, 40);
  if (!mediaId) return fail('缺少表情图片', 400);

  const media = await env.DB.prepare('SELECT * FROM media WHERE id = ?').bind(mediaId).first();
  if (!media) return fail('图片不存在', 404);
  if (media.uploader_id !== user.id) return fail('只能把自己的图片加为表情', 403);
  if (!/^image\//.test(media.mime || '')) return fail('表情包必须是图片', 400);

  const old = await env.DB.prepare('SELECT id FROM stickers WHERE user_id = ? AND media_id = ?')
    .bind(user.id, mediaId).first();
  if (old) return json({ ok: true, sticker: null, duplicate: true });

  const count = await env.DB.prepare('SELECT COUNT(*) AS n FROM stickers WHERE user_id = ?')
    .bind(user.id).first();
  if ((count && count.n ? count.n : 0) >= MAX_STICKERS) {
    return fail('表情包已经有 ' + MAX_STICKERS + ' 个了，先删掉一些', 413);
  }

  const id = 's' + randomId(17);
  await env.DB.prepare(
    'INSERT INTO stickers (id, user_id, media_id, name, created_at) VALUES (?, ?, ?, ?, ?)',
  ).bind(id, user.id, mediaId, cleanText(body.name, 24), nowSec()).run();

  const row = await env.DB.prepare(
    'SELECT s.*, m.mime, m.width, m.height FROM stickers s LEFT JOIN media m ON m.id = s.media_id WHERE s.id = ?',
  ).bind(id).first();
  return json({ ok: true, sticker: stickerOut(row) });
});

add('DELETE', '/api/stickers/:id', async ({ env, user, params }) => {
  const row = await env.DB.prepare('SELECT * FROM stickers WHERE id = ? AND user_id = ?')
    .bind(params.id, user.id).first();
  if (!row) return fail('表情不存在', 404);
  await env.DB.prepare('DELETE FROM stickers WHERE id = ?').bind(row.id).run();
  return json({ ok: true });
});
