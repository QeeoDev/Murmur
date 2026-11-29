/**
 * Murmur · 附件：上传到 R2、按成员身份回源
 */
import { add } from './router.js';
import { loadMember } from './common.js';
import {
  json, fail, nowSec, randomId, rateLimit, cleanText, userPublic,
  resolveMime, isInlineMedia, sniffMime, LIMITS,
} from '../lib.js';

async function mediaUsed(env, userId) {
  const row = await env.DB.prepare(
    'SELECT COALESCE(SUM(size), 0) AS n FROM media WHERE uploader_id = ?',
  ).bind(userId).first();
  return row ? (row.n || 0) : 0;
}

function mediaQuota(env) {
  const mb = parseInt(env.USER_MEDIA_QUOTA_MB || '1024', 10);
  return (Number.isFinite(mb) ? Math.max(64, mb) : 1024) * 1024 * 1024;
}

add('POST', '/api/upload', async ({ request, env, user, url }) => {
  // scope=sticker：表情包图片不属于任何会话，只归上传者本人
  // scope=note：笔记里的插图同理，只有作者能看到
  const scope = cleanText(url.searchParams.get('scope'), 20);
  const sticker = scope === 'sticker';
  const notePic = scope === 'note';
  let convId = cleanText(url.searchParams.get('conv'), 40);
  if (sticker) {
    convId = 'sticker';
  } else if (notePic) {
    convId = 'note';
  } else if (!convId) {
    return fail('缺少会话参数', 400);
  }

  if (!sticker && !notePic) {
    const member = await loadMember(env, convId, user.id);
    if (!member) return fail('你不在该会话中', 403);
  }

  const rl = await rateLimit(env, `up:${user.id}`, 30, 600);
  if (!rl.allowed) return fail('上传过于频繁，请稍后再试', 429);

  let form;
  try {
    form = await request.formData();
  } catch {
    return fail('请使用 multipart/form-data 上传', 400);
  }

  const file = form.get('file');
  if (!file || typeof file === 'string' || !file.size) return fail('没有收到文件', 400);
  if (file.size > LIMITS.maxUpload) {
    return fail(`文件不能超过 ${Math.round(LIMITS.maxUpload / 1024 / 1024)}MB`, 413);
  }
  const used = await mediaUsed(env, user.id);
  if (used + file.size > mediaQuota(env)) {
    return fail('存储空间已满，请清理旧文件后再上传', 413);
  }

  const head = new Uint8Array(await file.slice(0, 16).arrayBuffer());
  const name = cleanText(file.name, 120) || '未命名文件';
  const mime = resolveMime(name, file.type, head);

  const id = 'f' + randomId(17);
  const key = `m/${convId}/${id}`;
  try {
    await env.MEDIA.put(key, file.stream(), {
      httpMetadata: { contentType: mime },
      customMetadata: { uploader: user.id, conversation: convId },
    });
  } catch (e) {
    console.error('[upload] r2', e && e.message);
    return fail('文件保存失败，请重试', 500);
  }

  const width = Math.min(10000, Math.max(0, parseInt(form.get('width'), 10) || 0));
  const height = Math.min(10000, Math.max(0, parseInt(form.get('height'), 10) || 0));

  await env.DB.prepare(
    `INSERT INTO media (id, conversation_id, uploader_id, r2_key, name, mime, size, width, height, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(id, convId, user.id, key, name, mime, file.size, width || null, height || null, nowSec())
    .run();

  return json({
    ok: true,
    media: { id, name, mime, size: file.size, width, height },
  });
});

function includesId(raw, id) {
  try {
    const list = JSON.parse(raw || '[]');
    return Array.isArray(list) && list.indexOf(id) >= 0;
  } catch {
    return false;
  }
}

add('GET', '/api/media/:id', async ({ request, env, user, params }) => {
  const row = await env.DB.prepare('SELECT * FROM media WHERE id = ?').bind(params.id).first();
  if (!row) return fail('文件不存在', 404);

  if (row.conversation_id === 'moment') {
    // 朋友圈图片：必须动态仍存在，且请求者是作者或作者的好友
    const list = await env.DB.prepare(
      'SELECT user_id, media_ids FROM moments WHERE media_ids LIKE ?',
    ).bind('%' + row.id + '%').all();
    let ownerId = '';
    for (const item of list.results || []) {
      if (includesId(item.media_ids, row.id)) { ownerId = item.user_id; break; }
    }
    if (!ownerId) return fail('文件不存在', 404);
    if (ownerId !== user.id) {
      const friend = await env.DB.prepare(
        'SELECT 1 AS x FROM friends WHERE user_id = ? AND friend_id = ?',
      ).bind(ownerId, user.id).first();
      if (!friend) return fail('无权查看该图片', 403);
    }
  } else if (row.conversation_id === 'sticker') {
    // 表情包：上传者本人随时可看；别人只有在这条表情被发进自己所在会话后才能看
    if (row.uploader_id !== user.id) {
      const ref = await env.DB.prepare(
        `SELECT conversation_id FROM messages
         WHERE revoked_at IS NULL AND (media_id = ? OR body LIKE ?) LIMIT 1`,
      ).bind(row.id, '%"id":"' + row.id + '"%').first();
      if (!ref) return fail('文件不存在', 404);
      const member = await loadMember(env, ref.conversation_id, user.id);
      if (!member) return fail('你不在该会话中', 403);
    }
  } else if (row.conversation_id === 'note') {
    // 笔记插图：只有作者本人能看
    if (row.uploader_id !== user.id) return fail('文件不存在', 404);
  } else {
    const member = await loadMember(env, row.conversation_id, user.id);
    if (!member) return fail('你不在该会话中', 403);
    // 撤回/未发送的媒体：只允许上传者自己预览，其他成员一律 404
    const ref = await env.DB.prepare(
      `SELECT 1 AS x FROM messages
       WHERE revoked_at IS NULL AND (media_id = ? OR media_ids LIKE ?) LIMIT 1`,
    ).bind(row.id, '%"' + row.id + '"%').first();
    if (!ref && row.uploader_id !== user.id) return fail('文件不存在', 404);
  }

  const range = request.headers.get('range') || '';
  const m = /^bytes=(\d+)-(\d*)$/.exec(range);
  let obj;
  let status = 200;
  let start = 0;
  let end = 0;
  if (m) {
    start = parseInt(m[1], 10);
    const total = row.size || 0;
    end = m[2] ? parseInt(m[2], 10) : total - 1;
    if (!total || start >= total || end < start) return fail('范围无效', 416);
    end = Math.min(end, total - 1);
    obj = await env.MEDIA.get(row.r2_key, { range: { offset: start, length: end - start + 1 } });
    status = 206;
  } else {
    obj = await env.MEDIA.get(row.r2_key);
  }
  if (!obj) return fail('文件已被清理', 404);

  const headers = new Headers();
  headers.set('content-type', row.mime || 'application/octet-stream');
  headers.set('content-length', String(status === 206 ? end - start + 1 : (row.size || obj.size || 0)));
  headers.set('accept-ranges', 'bytes');
  if (status === 206) {
    headers.set('content-range', `bytes ${start}-${end}/${row.size}`);
  }
  // 不做一年 immutable：撤回/删除后避免浏览器长期缓存旧图
  headers.set('cache-control', 'private, max-age=3600');
  headers.set('x-content-type-options', 'nosniff');
  headers.set('cross-origin-resource-policy', 'same-origin');

  const inline = isInlineMedia(row.mime);
  const encoded = encodeURIComponent(row.name || 'file')
    .replace(/'/g, '%27')
    .replace(/\(/g, '%28')
    .replace(/\)/g, '%29');
  headers.set(
    'content-disposition',
    `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encoded}`,
  );
  // 非内联文件一律按附件下载，再加一层 sandbox：即使有人直接打开地址，
  // 也拿不到同源权限（HTML/SVG 之类不会被当成页面执行）。
  if (!inline) headers.set('content-security-policy', "default-src 'none'; sandbox");

  return new Response(obj.body, { status, headers });
});

/* --------------------------------- 头像 ---------------------------------- */

add('POST', '/api/me/avatar', async ({ request, env, user }) => {
  const rl = await rateLimit(env, `avatar:${user.id}`, 10, 3600);
  if (!rl.allowed) return fail('头像更换过于频繁，请稍后再试', 429);

  const form = await request.formData().catch(() => null);
  const file = form && form.get('file');
  if (!file || typeof file === 'string') return fail('请选择头像图片', 400);
  if (file.size > 2 * 1024 * 1024) return fail('头像不能超过 2MB', 400);
  if (['image/jpeg', 'image/png', 'image/webp'].indexOf(file.type) < 0) {
    return fail('头像只支持 JPG / PNG / WebP', 415);
  }
  const head = new Uint8Array(await file.slice(0, 16).arrayBuffer());
  const sniffed = sniffMime(head);
  if (['image/jpeg', 'image/png', 'image/webp'].indexOf(sniffed) < 0) {
    return fail('头像内容与图片格式不匹配', 415);
  }

  const key = 'a/' + user.id + '/' + randomId(16);
  try {
    await env.MEDIA.put(key, file.stream(), {
      httpMetadata: { contentType: sniffed },
      customMetadata: { uploader: user.id },
    });
  } catch (e) {
    console.error('[avatar] r2', e && e.message);
    return fail('头像保存失败，请重试', 500);
  }

  const oldKey = user.avatar_key || '';
  await env.DB.prepare('UPDATE users SET avatar_key = ? WHERE id = ?').bind(key, user.id).run();
  if (oldKey) {
    try { await env.MEDIA.delete(oldKey); } catch { /* 忽略 */ }
  }

  const fresh = await env.DB.prepare('SELECT * FROM users WHERE id = ?').bind(user.id).first();
  return json({ ok: true, user: userPublic(fresh) });
});

/* ------------------------------ 朋友圈封面 ------------------------------- */

const COVER_COLOR_RE = /^#[0-9a-f]{6}$/i;

/** 设置封面：传图片用 multipart，传颜色用 JSON {color:'#aabbcc'}；color 为空表示恢复默认 */
add('POST', '/api/me/cover', async ({ request, env, user }) => {
  const rl = await rateLimit(env, `cover:${user.id}`, 20, 3600);
  if (!rl.allowed) return fail('更换封面过于频繁，请稍后再试', 429);

  const type = String(request.headers.get('content-type') || '');
  if (type.indexOf('application/json') === 0) {
    const body = await request.json().catch(() => ({}));
    const color = cleanText(body.color, 9);
    if (color && !COVER_COLOR_RE.test(color)) return fail('颜色格式不正确', 400);
    await env.DB.prepare('UPDATE users SET cover_color = ?, cover_key = \'\' WHERE id = ?')
      .bind(color ? color.toLowerCase() : '', user.id).run();
    const fresh = await env.DB.prepare('SELECT * FROM users WHERE id = ?').bind(user.id).first();
    return json({ ok: true, user: userPublic(fresh) });
  }

  const form = await request.formData().catch(() => null);
  const file = form && form.get('file');
  if (!file || typeof file === 'string') return fail('请选择封面图片', 400);
  if (file.size > 6 * 1024 * 1024) return fail('封面图片不能超过 6MB', 400);
  if (['image/jpeg', 'image/png', 'image/webp', 'image/gif'].indexOf(file.type) < 0) {
    return fail('封面只支持 JPG / PNG / WebP / GIF', 415);
  }
  const head = new Uint8Array(await file.slice(0, 16).arrayBuffer());
  const sniffed = sniffMime(head);
  if (['image/jpeg', 'image/png', 'image/webp', 'image/gif'].indexOf(sniffed) < 0) {
    return fail('图片内容与格式不匹配', 415);
  }

  const key = 'c/' + user.id + '/' + randomId(16);
  try {
    await env.MEDIA.put(key, file.stream(), {
      httpMetadata: { contentType: sniffed },
      customMetadata: { uploader: user.id },
    });
  } catch (e) {
    console.error('[cover] r2', e && e.message);
    return fail('封面保存失败，请重试', 500);
  }

  const oldKey = user.cover_key || '';
  await env.DB.prepare('UPDATE users SET cover_key = ?, cover_color = \'\' WHERE id = ?')
    .bind(key, user.id).run();
  if (oldKey) {
    try { await env.MEDIA.delete(oldKey); } catch { /* 忽略 */ }
  }

  const fresh = await env.DB.prepare('SELECT * FROM users WHERE id = ?').bind(user.id).first();
  return json({ ok: true, user: userPublic(fresh) });
});

/** 恢复默认渐变封面 */
add('DELETE', '/api/me/cover', async ({ env, user }) => {
  const oldKey = user.cover_key || '';
  await env.DB.prepare('UPDATE users SET cover_key = \'\', cover_color = \'\' WHERE id = ?')
    .bind(user.id).run();
  if (oldKey) {
    try { await env.MEDIA.delete(oldKey); } catch { /* 忽略 */ }
  }
  const fresh = await env.DB.prepare('SELECT * FROM users WHERE id = ?').bind(user.id).first();
  return json({ ok: true, user: userPublic(fresh) });
});

add('GET', '/api/cover/:id', async ({ env, params }) => {
  const u = await env.DB.prepare('SELECT cover_key FROM users WHERE id = ?').bind(params.id).first();
  if (!u || !u.cover_key) return fail('封面不存在', 404);
  const obj = await env.MEDIA.get(u.cover_key);
  if (!obj) return fail('封面不存在', 404);
  const headers = new Headers();
  headers.set('content-type', (obj.httpMetadata && obj.httpMetadata.contentType) || 'image/jpeg');
  headers.set('cache-control', 'public, max-age=86400');
  headers.set('x-content-type-options', 'nosniff');
  return new Response(obj.body, { status: 200, headers });
}, { public: true });

add('GET', '/api/avatar/:id', async ({ env, params }) => {
  const u = await env.DB.prepare('SELECT avatar_key FROM users WHERE id = ?').bind(params.id).first();
  if (!u || !u.avatar_key) return fail('头像不存在', 404);
  const obj = await env.MEDIA.get(u.avatar_key);
  if (!obj) return fail('头像不存在', 404);
  const headers = new Headers();
  headers.set('content-type', (obj.httpMetadata && obj.httpMetadata.contentType) || 'image/jpeg');
  headers.set('cache-control', 'public, max-age=86400');
  headers.set('x-content-type-options', 'nosniff');
  return new Response(obj.body, { status: 200, headers });
}, { public: true });

/* ------------------------------- 站点图标 -------------------------------- */
/* 站点图标固定放在 R2 的 site/icon.png，设置里把 icon 指到 /api/site-icon 即可 */
add('GET', '/api/site-icon', async ({ env }) => {
  const obj = await env.MEDIA.get('site/icon.png');
  if (!obj) return fail('图标不存在', 404);
  const headers = new Headers();
  headers.set('content-type', (obj.httpMetadata && obj.httpMetadata.contentType) || 'image/png');
  headers.set('cache-control', 'public, max-age=86400');
  headers.set('x-content-type-options', 'nosniff');
  return new Response(obj.body, { status: 200, headers });
}, { public: true });

/* ------------------------------- 群头像 ---------------------------------- */

add('GET', '/api/group-avatar/:id', async ({ env, params }) => {
  const c = await env.DB.prepare(
    "SELECT avatar_key FROM conversations WHERE id = ? AND kind = 'group'",
  ).bind(params.id).first();
  if (!c || !c.avatar_key) return fail('群头像不存在', 404);
  const obj = await env.MEDIA.get(c.avatar_key);
  if (!obj) return fail('群头像不存在', 404);
  const headers = new Headers();
  headers.set('content-type', (obj.httpMetadata && obj.httpMetadata.contentType) || 'image/jpeg');
  headers.set('cache-control', 'public, max-age=86400');
  headers.set('x-content-type-options', 'nosniff');
  return new Response(obj.body, { status: 200, headers });
}, { public: true });
