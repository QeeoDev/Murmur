/**
 * Murmur · 关系链：好友、好友申请、拉黑
 */
import { add } from './router.js';
import {
  json, fail, nowSec, cleanText, rateLimit, avatarUrl, chunkList,
} from '../lib.js';

/** 在线判定窗口：与客户端 fmtLastSeen 的 120 秒保持一致 */
const ONLINE_WINDOW = 120;

function brief(u) {
  return {
    id: u.id,
    number: u.number || '',
    username: u.username,
    displayName: u.display_name,
    avatarHue: u.avatar_hue,
    avatar: avatarUrl(u),
    gender: u.gender || '',
    location: u.location || '',
    bio: u.bio || '',
    birthday: u.birthday || '',
    statusEmoji: u.status_emoji || '',
    statusText: u.status_text || '',
    lastSeenAt: u.last_seen_at || 0,
    online: nowSec() - (u.last_seen_at || 0) < ONLINE_WINDOW,
  };
}

async function relation(env, me, other) {
  const friend = await env.DB.prepare(
    'SELECT 1 AS x FROM friends WHERE user_id = ? AND friend_id = ?',
  ).bind(me, other).first();
  if (friend) return 'friend';
  const blocked = await env.DB.prepare(
    `SELECT 1 AS x FROM blocks
     WHERE (user_id = ? AND blocked_id = ?) OR (user_id = ? AND blocked_id = ?)`,
  ).bind(me, other, other, me).first();
  if (blocked) return 'blocked';
  const out = await env.DB.prepare(
    "SELECT 1 AS x FROM friend_requests WHERE from_id = ? AND to_id = ? AND status = 'pending'",
  ).bind(me, other).first();
  if (out) return 'outgoing';
  const inc = await env.DB.prepare(
    "SELECT 1 AS x FROM friend_requests WHERE from_id = ? AND to_id = ? AND status = 'pending'",
  ).bind(other, me).first();
  if (inc) return 'incoming';
  return 'none';
}

/** 批量关系查询：把 N+1 收敛为固定几次查询（供用户搜索使用） */
export async function relations(env, me, ids) {
  const list = Array.from(new Set((ids || []).filter(Boolean)));
  const out = {};
  list.forEach((id) => { out[id] = 'none'; });
  for (const part of chunkList(list, 90)) {
    const marks = part.map(() => '?').join(',');
    const friends = await env.DB.prepare(
      `SELECT friend_id FROM friends WHERE user_id = ? AND friend_id IN (${marks})`,
    ).bind(me, ...part).all();
    (friends.results || []).forEach((r) => { out[r.friend_id] = 'friend'; });

    const blockedOut = await env.DB.prepare(
      `SELECT blocked_id FROM blocks WHERE user_id = ? AND blocked_id IN (${marks})`,
    ).bind(me, ...part).all();
    (blockedOut.results || []).forEach((r) => {
      if (out[r.blocked_id] === 'none') out[r.blocked_id] = 'blocked';
    });

    const blockedIn = await env.DB.prepare(
      `SELECT user_id FROM blocks WHERE user_id IN (${marks}) AND blocked_id = ?`,
    ).bind(...part, me).all();
    (blockedIn.results || []).forEach((r) => {
      if (out[r.user_id] === 'none') out[r.user_id] = 'blocked';
    });

    const outgoing = await env.DB.prepare(
      `SELECT to_id FROM friend_requests
       WHERE from_id = ? AND to_id IN (${marks}) AND status = 'pending'`,
    ).bind(me, ...part).all();
    (outgoing.results || []).forEach((r) => {
      if (out[r.to_id] === 'none') out[r.to_id] = 'outgoing';
    });

    const incoming = await env.DB.prepare(
      `SELECT from_id FROM friend_requests
       WHERE to_id = ? AND from_id IN (${marks}) AND status = 'pending'`,
    ).bind(me, ...part).all();
    (incoming.results || []).forEach((r) => {
      if (out[r.from_id] === 'none') out[r.from_id] = 'incoming';
    });
  }
  return out;
}

async function makeFriends(env, a, b) {
  const now = nowSec();
  await env.DB.batch([
    env.DB.prepare('INSERT OR IGNORE INTO friends (user_id, friend_id, created_at) VALUES (?, ?, ?)')
      .bind(a, b, now),
    env.DB.prepare('INSERT OR IGNORE INTO friends (user_id, friend_id, created_at) VALUES (?, ?, ?)')
      .bind(b, a, now),
    env.DB.prepare('DELETE FROM friend_requests WHERE (from_id = ? AND to_id = ?) OR (from_id = ? AND to_id = ?)')
      .bind(a, b, b, a),
  ]);
}

async function targetUser(env, id) {
  return env.DB.prepare('SELECT * FROM users WHERE id = ? AND disabled = 0').bind(id).first();
}

add('GET', '/api/friends', async ({ env, user }) => {
  const rows = await env.DB.prepare(
    `SELECT u.*, f.created_at AS friend_at
     FROM friends f JOIN users u ON u.id = f.friend_id
     WHERE f.user_id = ? AND u.disabled = 0
     ORDER BY f.created_at DESC LIMIT 300`,
  ).bind(user.id).all();

  return json({
    ok: true,
    friends: (rows.results || []).map((u) => ({ ...brief(u), friendAt: u.friend_at })),
  });
});

add('GET', '/api/friends/requests', async ({ env, user }) => {
  const incoming = await env.DB.prepare(
    `SELECT u.*, r.created_at AS request_at
     FROM friend_requests r JOIN users u ON u.id = r.from_id
     WHERE r.to_id = ? AND r.status = 'pending' AND u.disabled = 0
     ORDER BY r.created_at DESC LIMIT 100`,
  ).bind(user.id).all();
  const outgoing = await env.DB.prepare(
    `SELECT u.*, r.created_at AS request_at
     FROM friend_requests r JOIN users u ON u.id = r.to_id
     WHERE r.from_id = ? AND r.status = 'pending' AND u.disabled = 0
     ORDER BY r.created_at DESC LIMIT 100`,
  ).bind(user.id).all();

  return json({
    ok: true,
    incoming: (incoming.results || []).map((u) => ({ ...brief(u), requestAt: u.request_at })),
    outgoing: (outgoing.results || []).map((u) => ({ ...brief(u), requestAt: u.request_at })),
  });
});

add('GET', '/api/friends/status/:userId', async ({ env, user, params }) => {
  if (!(await targetUser(env, params.userId))) return fail('用户不存在', 404);
  return json({ ok: true, relation: await relation(env, user.id, params.userId) });
});

add('POST', '/api/friends/requests', async ({ request, env, user }) => {
  const rl = await rateLimit(env, `friendreq:${user.id}`, 20, 3600);
  if (!rl.allowed) return fail('操作过于频繁，请稍后再试', 429);

  const body = await request.json().catch(() => ({}));
  const targetId = cleanText(body.userId, 40);
  if (!targetId || targetId === user.id) return fail('请选择要添加的用户', 400);
  const target = await targetUser(env, targetId);
  if (!target) return fail('用户不存在', 404);

  const rel = await relation(env, user.id, targetId);
  if (rel === 'friend') return fail('你们已经是好友', 400);
  if (rel === 'blocked') return fail('暂不能添加该用户', 403);
  if (rel === 'outgoing') return json({ ok: true, pending: true });
  if (rel === 'incoming') {
    await makeFriends(env, user.id, targetId);
    return json({ ok: true, accepted: true });
  }

  // 对方的好友申请策略：禁止 / 需要验证 / 全部通过
  const policy = String(target.friend_policy || 'verify');
  if (policy === 'none') return fail('对方暂时不接受好友申请', 403);
  if (policy === 'open') {
    await makeFriends(env, user.id, targetId);
    return json({ ok: true, accepted: true });
  }

  await env.DB.prepare(
    `INSERT INTO friend_requests (from_id, to_id, status, created_at, updated_at)
     VALUES (?, ?, 'pending', ?, ?)
     ON CONFLICT(from_id, to_id) DO UPDATE SET status = 'pending', updated_at = excluded.updated_at`,
  ).bind(user.id, targetId, nowSec(), nowSec()).run();

  return json({ ok: true, pending: true });
});

add('POST', '/api/friends/requests/:userId', async ({ request, env, user, params }) => {
  const body = await request.json().catch(() => ({}));
  const action = String(body.action || 'accept');
  const fromId = params.userId;
  const req = await env.DB.prepare(
    "SELECT * FROM friend_requests WHERE from_id = ? AND to_id = ? AND status = 'pending'",
  ).bind(fromId, user.id).first();
  if (!req) return fail('好友申请不存在或已处理', 404);

  if (action === 'reject') {
    await env.DB.prepare(
      "UPDATE friend_requests SET status = 'rejected', updated_at = ? WHERE from_id = ? AND to_id = ?",
    ).bind(nowSec(), fromId, user.id).run();
    return json({ ok: true, rejected: true });
  }

  await makeFriends(env, user.id, fromId);
  return json({ ok: true, accepted: true });
});

add('DELETE', '/api/friends/:userId', async ({ env, user, params }) => {
  const target = params.userId;
  await env.DB.prepare(
    'DELETE FROM friends WHERE (user_id = ? AND friend_id = ?) OR (user_id = ? AND friend_id = ?)',
  ).bind(user.id, target, target, user.id).run();
  return json({ ok: true });
});

add('POST', '/api/blocks/:userId', async ({ env, user, params }) => {
  const target = params.userId;
  if (!target || target === user.id) return fail('不能拉黑自己', 400);
  if (!(await targetUser(env, target))) return fail('用户不存在', 404);

  await env.DB.batch([
    env.DB.prepare('INSERT OR IGNORE INTO blocks (user_id, blocked_id, created_at) VALUES (?, ?, ?)')
      .bind(user.id, target, nowSec()),
    env.DB.prepare(
      'DELETE FROM friends WHERE (user_id = ? AND friend_id = ?) OR (user_id = ? AND friend_id = ?)',
    ).bind(user.id, target, target, user.id),
    env.DB.prepare(
      'DELETE FROM friend_requests WHERE (from_id = ? AND to_id = ?) OR (from_id = ? AND to_id = ?)',
    ).bind(user.id, target, target, user.id),
  ]);
  return json({ ok: true });
});

add('DELETE', '/api/blocks/:userId', async ({ env, user, params }) => {
  await env.DB.prepare('DELETE FROM blocks WHERE user_id = ? AND blocked_id = ?')
    .bind(user.id, params.userId).run();
  return json({ ok: true });
});

add('GET', '/api/blocks', async ({ env, user }) => {
  const rows = await env.DB.prepare(
    `SELECT u.* FROM blocks b JOIN users u ON u.id = b.blocked_id
     WHERE b.user_id = ? ORDER BY b.created_at DESC LIMIT 200`,
  ).bind(user.id).all();
  return json({ ok: true, users: (rows.results || []).map(brief) });
});

export { relation };
