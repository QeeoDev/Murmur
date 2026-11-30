/**
 * Murmur · 朋友圈：发布图文、好友时间线、点赞、评论
 */
import { add } from './router.js';
import {
  json, fail, nowSec, cleanText, cleanMultiline, randomId, rateLimit,
  resolveMime, LIMITS, chunkList,
} from '../lib.js';

const MAX_IMAGES = 9;
const MOMENT_MEDIA = 'moment';

function parseIds(raw) {
  try {
    const list = JSON.parse(raw || '[]');
    return Array.isArray(list) ? list.filter((x) => typeof x === 'string' && x) : [];
  } catch {
    return [];
  }
}

async function friendIds(env, userId) {
  const res = await env.DB.prepare('SELECT friend_id FROM friends WHERE user_id = ?')
    .bind(userId).all();
  return (res.results || []).map((r) => r.friend_id);
}

/** 补全一条朋友圈：作者、图片、点赞、评论 */
async function hydrate(env, rows, meId) {
  const list = rows || [];
  if (!list.length) return [];
  const ids = list.map((r) => r.id);
  const marks = ids.map(() => '?').join(',');

  const [likeRes, commentRes] = await Promise.all([
    env.DB.prepare(`SELECT moment_id, user_id FROM moment_likes WHERE moment_id IN (${marks})`)
      .bind(...ids).all().catch(() => ({ results: [] })),
    env.DB.prepare(
      `SELECT c.*, u.display_name, u.username, u.avatar_hue, u.avatar_key
       FROM moment_comments c LEFT JOIN users u ON u.id = c.user_id
       WHERE c.moment_id IN (${marks}) ORDER BY c.created_at ASC`,
    ).bind(...ids).all().catch(() => ({ results: [] })),
  ]);

  const mediaIds = [];
  list.forEach((r) => parseIds(r.media_ids).forEach((id) => {
    if (mediaIds.indexOf(id) < 0) mediaIds.push(id);
  }));
  const mediaMap = {};
  for (const part of chunkList(mediaIds, 90)) {
    const mmarks = part.map(() => '?').join(',');
    const mediaRes = await env.DB.prepare(
      `SELECT id, name, mime, size, width, height FROM media WHERE id IN (${mmarks})`,
    ).bind(...part).all().catch(() => ({ results: [] }));
    (mediaRes.results || []).forEach((m) => { mediaMap[m.id] = m; });
  }

  const likes = {};
  (likeRes.results || []).forEach((r) => {
    (likes[r.moment_id] = likes[r.moment_id] || []).push(r.user_id);
  });

  // 先把评论整理出来，replyToName 等所有涉及到的用户都查完再回填，
  // 否则「回复一个还没在结果里出现的人」会显示成空名字
  const comments = {};
  const nameIds = [];
  function wantName(id) {
    const uid = String(id || '');
    if (uid && nameIds.indexOf(uid) < 0) nameIds.push(uid);
  }
  list.forEach((r) => wantName(r.user_id));
  (commentRes.results || []).forEach((r) => {
    wantName(r.user_id);
    wantName(r.reply_to);
    (comments[r.moment_id] = comments[r.moment_id] || []).push({
      id: r.id,
      userId: r.user_id,
      name: r.display_name || r.username || '用户',
      avatarHue: r.avatar_hue,
      avatar: r.avatar_key ? '/api/avatar/' + r.user_id : '',
      body: r.body,
      replyTo: r.reply_to || '',
      replyToName: '',
      createdAt: r.created_at,
    });
  });
  Object.keys(likes).forEach((mid) => likes[mid].forEach(wantName));

  const userNameMap = {};
  const userRows = {};
  for (const part of chunkList(nameIds, 90)) {
    const nameMarks = part.map(() => '?').join(',');
    const nameRes = await env.DB.prepare(
      `SELECT id, display_name, username, number, avatar_hue, avatar_key FROM users WHERE id IN (${nameMarks})`,
    ).bind(...part).all().catch(() => ({ results: [] }));
    (nameRes.results || []).forEach((u) => {
      userRows[u.id] = u;
      userNameMap[u.id] = u.display_name || u.username || '用户';
    });
  }
  Object.keys(comments).forEach((mid) => {
    comments[mid].forEach((c) => {
      if (c.replyTo) c.replyToName = userNameMap[c.replyTo] || c.name || '';
    });
  });

  return list.map((r) => {
    const author = userRows[r.user_id] || {};
    const ids2 = parseIds(r.media_ids);
    const likeUsers = likes[r.id] || [];
    return {
      id: r.id,
      body: r.body || '',
      createdAt: r.created_at,
      mine: r.user_id === meId,
      author: {
        id: r.user_id,
        name: author.display_name || author.username || '用户',
        number: author.number || '',
        avatarHue: author.avatar_hue,
        avatar: author.avatar_key ? '/api/avatar/' + r.user_id : '',
      },
      images: ids2.map((id) => mediaMap[id]).filter(Boolean),
      likes: likeUsers.map((uid) => ({
        userId: uid,
        name: uid === meId ? '我' : (userNameMap[uid] || ''),
      })),
      liked: likeUsers.indexOf(meId) >= 0,
      comments: comments[r.id] || [],
    };
  });
}

add('GET', '/api/moments', async ({ env, user, url }) => {
  const limit = Math.min(Math.max(parseInt(url.searchParams.get('limit'), 10) || 20, 1), 40);
  const before = parseInt(url.searchParams.get('before'), 10) || 0;
  const beforeId = cleanText(url.searchParams.get('beforeId'), 40);

  const args = [user.id, user.id];
  let sql = `SELECT m.* FROM moments m
    WHERE (m.user_id = ? OR EXISTS (
      SELECT 1 FROM friends f WHERE f.user_id = ? AND f.friend_id = m.user_id
    ))`;
  if (before) {
    // 同一秒可能发多条：复合游标避免翻页重复 / 漏动态
    if (beforeId) {
      sql += ' AND (m.created_at < ? OR (m.created_at = ? AND m.id < ?))';
      args.push(before, before, beforeId);
    } else {
      sql += ' AND m.created_at < ?';
      args.push(before);
    }
  }
  sql += ` ORDER BY m.created_at DESC, m.id DESC LIMIT ${limit}`;
  const res = await env.DB.prepare(sql).bind(...args).all();
  const items = await hydrate(env, res.results || [], user.id);
  return json({
    ok: true,
    moments: items,
    hasMore: (res.results || []).length >= limit,
    now: nowSec(),
  });
});

add('POST', '/api/moments', async ({ request, env, user }) => {
  const rl = await rateLimit(env, `moment:${user.id}`, 30, 3600);
  if (!rl.allowed) return fail('发布太频繁了，稍后再试', 429);

  const body = await request.json().catch(() => ({}));
  const text = cleanMultiline(body.body, 2000);
  const wanted = [];
  (Array.isArray(body.mediaIds) ? body.mediaIds : []).forEach((raw) => {
    const id = cleanText(raw, 40);
    if (id && wanted.indexOf(id) < 0 && wanted.length < MAX_IMAGES) wanted.push(id);
  });
  if (!text && !wanted.length) return fail('写点内容或放张图片吧', 400);

  if (wanted.length) {
    const marks = wanted.map(() => '?').join(',');
    const found = await env.DB.prepare(
      `SELECT id FROM media WHERE conversation_id = ? AND uploader_id = ? AND id IN (${marks})`,
    ).bind(MOMENT_MEDIA, user.id, ...wanted).all();
    const ok = (found.results || []).map((r) => r.id);
    if (ok.length !== wanted.length) return fail('图片不存在或不属于你', 400);
  }

  const id = 'o' + randomId(16);
  const now = nowSec();
  await env.DB.prepare(
    'INSERT INTO moments (id, user_id, body, media_ids, created_at) VALUES (?, ?, ?, ?, ?)',
  ).bind(id, user.id, text, JSON.stringify(wanted), now).run();

  const row = await env.DB.prepare('SELECT * FROM moments WHERE id = ?').bind(id).first();
  const items = await hydrate(env, [row], user.id);
  return json({ ok: true, moment: items[0] });
});

add('DELETE', '/api/moments/:id', async ({ env, user, params }) => {
  const row = await env.DB.prepare('SELECT * FROM moments WHERE id = ?').bind(params.id).first();
  if (!row) return fail('朋友圈不存在', 404);
  if (row.user_id !== user.id) return fail('只能删除自己的朋友圈', 403);

  const ids = parseIds(row.media_ids);
  if (ids.length) {
    const marks = ids.map(() => '?').join(',');
    const mediaRows = await env.DB.prepare(`SELECT r2_key FROM media WHERE id IN (${marks})`)
      .bind(...ids).all().catch(() => ({ results: [] }));
    for (const m of mediaRows.results || []) {
      try { await env.MEDIA.delete(m.r2_key); } catch { /* 忽略 */ }
    }
    await env.DB.prepare(`DELETE FROM media WHERE id IN (${marks})`).bind(...ids).run();
  }
  await env.DB.prepare('DELETE FROM moment_likes WHERE moment_id = ?').bind(row.id).run();
  await env.DB.prepare('DELETE FROM moment_comments WHERE moment_id = ?').bind(row.id).run();
  await env.DB.prepare('DELETE FROM moments WHERE id = ?').bind(row.id).run();
  return json({ ok: true });
});

add('POST', '/api/moments/:id/like', async ({ env, user, params }) => {
  const row = await env.DB.prepare('SELECT * FROM moments WHERE id = ?').bind(params.id).first();
  if (!row) return fail('朋友圈不存在', 404);
  const friends = await friendIds(env, user.id);
  if (row.user_id !== user.id && friends.indexOf(row.user_id) < 0) {
    return fail('只能给好友的朋友圈点赞', 403);
  }
  const rl = await rateLimit(env, `mlike:${user.id}`, 60, 60);
  if (!rl.allowed) return fail('操作太频繁，请稍后再试', 429);

  const del = await env.DB.prepare(
    'DELETE FROM moment_likes WHERE moment_id = ? AND user_id = ?',
  ).bind(row.id, user.id).run();
  let liked = false;
  if (!(del.meta && del.meta.changes)) {
    await env.DB.prepare(
      'INSERT OR IGNORE INTO moment_likes (moment_id, user_id, created_at) VALUES (?, ?, ?)',
    ).bind(row.id, user.id, nowSec()).run();
    liked = true;
  }
  // 直接返回这条动态的最新状态，客户端不用再拉整页列表
  const items = await hydrate(env, [row], user.id);
  return json({ ok: true, liked, moment: items[0] || null });
});

add('POST', '/api/moments/:id/comments', async ({ request, env, user, params }) => {
  const row = await env.DB.prepare('SELECT * FROM moments WHERE id = ?').bind(params.id).first();
  if (!row) return fail('朋友圈不存在', 404);
  const friends = await friendIds(env, user.id);
  if (row.user_id !== user.id && friends.indexOf(row.user_id) < 0) {
    return fail('只能评论好友的朋友圈', 403);
  }
  const rl = await rateLimit(env, `mcomment:${user.id}`, 30, 60);
  if (!rl.allowed) return fail('评论太频繁，请稍后再试', 429);
  const body = await request.json().catch(() => ({}));
  const text = cleanMultiline(body.body, 500);
  if (!text) return fail('评论不能为空', 400);
  const replyTo = cleanText(body.replyTo, 40) || null;

  const id = 'c' + randomId(16);
  await env.DB.prepare(
    'INSERT INTO moment_comments (id, moment_id, user_id, body, reply_to, created_at) VALUES (?, ?, ?, ?, ?, ?)',
  ).bind(id, row.id, user.id, text, replyTo, nowSec()).run();
  const items = await hydrate(env, [row], user.id);
  return json({ ok: true, moment: items[0] || null });
});

add('DELETE', '/api/moments/comments/:id', async ({ env, user, params }) => {
  const row = await env.DB.prepare('SELECT * FROM moment_comments WHERE id = ?').bind(params.id).first();
  if (!row) return fail('评论不存在', 404);
  const moment = await env.DB.prepare('SELECT * FROM moments WHERE id = ?').bind(row.moment_id).first();
  const canDelete = row.user_id === user.id || (moment && moment.user_id === user.id);
  if (!canDelete) return fail('不能删除别人的评论', 403);
  await env.DB.prepare('DELETE FROM moment_comments WHERE id = ?').bind(row.id).run();
  if (!moment) return json({ ok: true, moment: null });
  const items = await hydrate(env, [moment], user.id);
  return json({ ok: true, moment: items[0] || null });
});

/** 朋友圈图片上传：media 表里用 conversation_id = 'moment' 标记 */
add('POST', '/api/moments/upload', async ({ request, env, user }) => {
  const rl = await rateLimit(env, `mup:${user.id}`, 40, 600);
  if (!rl.allowed) return fail('上传过于频繁，请稍后再试', 429);

  let form;
  try {
    form = await request.formData();
  } catch {
    return fail('请使用 multipart/form-data 上传', 400);
  }
  const file = form.get('file');
  if (!file || typeof file === 'string' || !file.size) return fail('没有收到文件', 400);
  if (file.size > LIMITS.maxUpload) return fail('图片太大了', 413);
  const usedRow = await env.DB.prepare(
    'SELECT COALESCE(SUM(size), 0) AS n FROM media WHERE uploader_id = ?',
  ).bind(user.id).first();
  const quotaMb = parseInt(env.USER_MEDIA_QUOTA_MB || '1024', 10);
  const quota = (Number.isFinite(quotaMb) ? Math.max(64, quotaMb) : 1024) * 1024 * 1024;
  if ((usedRow ? (usedRow.n || 0) : 0) + file.size > quota) {
    return fail('存储空间已满，请清理旧文件后再上传', 413);
  }

  const head = new Uint8Array(await file.slice(0, 16).arrayBuffer());
  const name = cleanText(file.name, 120) || '图片';
  const mime = resolveMime(name, file.type, head);
  if (!mime || !/^image\//.test(mime)) return fail('只支持图片', 415);

  const id = 'f' + randomId(17);
  const key = `o/${user.id}/${id}`;
  try {
    await env.MEDIA.put(key, file.stream(), {
      httpMetadata: { contentType: mime },
      customMetadata: { uploader: user.id, scope: MOMENT_MEDIA },
    });
  } catch (e) {
    console.error('[moment upload] r2', e && e.message);
    return fail('图片保存失败，请重试', 500);
  }

  const width = Math.min(10000, Math.max(0, parseInt(form.get('width'), 10) || 0));
  const height = Math.min(10000, Math.max(0, parseInt(form.get('height'), 10) || 0));
  await env.DB.prepare(
    `INSERT INTO media (id, conversation_id, uploader_id, r2_key, name, mime, size, width, height, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).bind(id, MOMENT_MEDIA, user.id, key, name, mime, file.size, width || null, height || null, nowSec()).run();

  return json({ ok: true, media: { id, name, mime, size: file.size, width, height } });
});

/** 未读（好友新发 + 新评论）数量，用于小红点 */
add('GET', '/api/moments/unread', async ({ env, user, url }) => {
  const since = parseInt(url.searchParams.get('since'), 10) || 0;
  const row = await env.DB.prepare(
    `SELECT COUNT(*) AS n FROM moments m
     WHERE m.created_at > ? AND EXISTS (
       SELECT 1 FROM friends f WHERE f.user_id = ? AND f.friend_id = m.user_id
     )`,
  ).bind(since, user.id).first();
  return json({ ok: true, count: row ? row.n : 0, now: nowSec() });
});
