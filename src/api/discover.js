/**
 * Murmur · 发现新朋友
 * 随机推荐（支持排除已看过的人）+ 统一搜索（用户 / 群聊）。
 * 用户搜索会遵守每个人的「发现方式」隐私设置。
 */
import { add } from './router.js';
import { json, fail, rateLimit, likePattern } from '../lib.js';
import { relations } from './friends.js';

function brief(u) {
  return {
    id: u.id,
    number: u.number || '',
    username: u.username,
    displayName: u.display_name,
    avatarHue: u.avatar_hue,
    avatar: u.avatar_key ? '/api/avatar/' + u.id + '?v=' + encodeURIComponent(String(u.avatar_key).slice(-10)) : '',
    gender: u.gender || '',
    location: u.location || '',
    bio: u.bio || '',
    birthday: u.birthday || '',
    statusEmoji: u.status_emoji || '',
    statusText: u.status_text || '',
    friendPolicy: u.friend_policy || 'verify',
    lastSeenAt: u.last_seen_at || 0,
  };
}

// 发现页只展示愿意被找到的人；拉黑关系、已加好友都不再出现
const VISIBLE = `
  u.disabled = 0 AND u.id != ?
  AND COALESCE(u.discover_by, 'email,id,username') <> 'none'
  AND NOT EXISTS (SELECT 1 FROM friends f WHERE f.user_id = ? AND f.friend_id = u.id)
  AND NOT EXISTS (
    SELECT 1 FROM blocks b
    WHERE (b.user_id = ? AND b.blocked_id = u.id) OR (b.user_id = u.id AND b.blocked_id = ?)
  )`;

add('GET', '/api/discover', async ({ env, user, url }) => {
  const rl = await rateLimit(env, `discover:${user.id}`, 120, 3600);
  if (!rl.allowed) return fail('刷新太频繁了，稍后再试', 429);

  const limit = Math.min(Math.max(parseInt(url.searchParams.get('limit'), 10) || 5, 1), 10);
  // 客户端把已经看过的人带上来，保证「下一批」真的换人
  const exclude = String(url.searchParams.get('exclude') || '')
    .split(',')
    .map((s) => s.trim())
    .filter((id) => /^[A-Za-z0-9_-]{1,40}$/.test(id))
    .slice(0, 60);
  const args = [user.id, user.id, user.id, user.id].concat(exclude);
  let sql = `SELECT u.* FROM users u WHERE ${VISIBLE}`;
  if (exclude.length) sql += ` AND u.id NOT IN (${exclude.map(() => '?').join(',')})`;
  sql += ` ORDER BY RANDOM() LIMIT ${limit}`;

  const rows = await env.DB.prepare(sql).bind(...args).all();
  const users = rows.results || [];
  const rel = await relations(env, user.id, users.map((u) => u.id));
  return json({
    ok: true,
    users: users.map((u) => ({ ...brief(u), relation: rel[u.id] || 'none' })),
  });
});

add('GET', '/api/discover/search', async ({ env, user, url }) => {
  const rl = await rateLimit(env, `discover-search:${user.id}`, 120, 3600);
  if (!rl.allowed) return fail('搜索太频繁了，稍后再试', 429);

  const q = String(url.searchParams.get('q') || '').trim().slice(0, 40);
  if (!q) return json({ ok: true, users: [], groups: [] });

  const like = likePattern(q);
  const numeric = /^\d+$/.test(q);
  const numLike = numeric ? q + '%' : like;

  // 用户：自己 / 好友按全字段搜；陌生人按对方的「发现方式」限制
  const userRows = await env.DB.prepare(
    `SELECT u.* FROM users u
     WHERE u.disabled = 0
       AND NOT EXISTS (
         SELECT 1 FROM blocks b
         WHERE (b.user_id = ? AND b.blocked_id = u.id) OR (b.user_id = u.id AND b.blocked_id = ?)
       )
       AND (
         (
           (u.id = ? OR EXISTS (SELECT 1 FROM friends f WHERE f.user_id = ? AND f.friend_id = u.id))
           AND (
             u.username LIKE ? ESCAPE '\\' OR u.display_name LIKE ? ESCAPE '\\'
             OR u.number LIKE ? ESCAPE '\\' OR LOWER(u.email) = LOWER(?)
             OR (u.location <> '' AND u.location LIKE ? ESCAPE '\\')
           )
         )
         OR (
           COALESCE(u.discover_by, 'email,id,username') <> 'none' AND (
             (COALESCE(u.discover_by, '') LIKE '%username%'
               AND (u.username LIKE ? ESCAPE '\\' OR u.display_name LIKE ? ESCAPE '\\'))
             OR (COALESCE(u.discover_by, '') LIKE '%id%' AND u.number LIKE ? ESCAPE '\\')
             OR (COALESCE(u.discover_by, '') LIKE '%email%' AND LOWER(u.email) = LOWER(?))
             OR (u.location <> '' AND u.location LIKE ? ESCAPE '\\')
           )
         )
       )
     ORDER BY
       CASE WHEN u.id = ? THEN 0
         WHEN EXISTS (SELECT 1 FROM friends f2 WHERE f2.user_id = ? AND f2.friend_id = u.id) THEN 1
         ELSE 2 END,
       u.last_seen_at DESC
     LIMIT 30`,
  ).bind(
    user.id, user.id,
    user.id, user.id,
    like, like, numLike, q, like,
    like, like, numLike, q, like,
    user.id, user.id,
  ).all();

  const users = userRows.results || [];
  const rel = await relations(env, user.id, users.map((u) => u.id));
  users.forEach((u) => { if (u.id === user.id) rel[u.id] = 'self'; });

  // 群聊：公开群，或自己已经在的群；按群名 / 群号搜
  const groupRows = await env.DB.prepare(
    `SELECT c.id, c.number, c.title, c.avatar_key,
       (SELECT COUNT(*) FROM members m WHERE m.conversation_id = c.id) AS member_count,
       EXISTS(SELECT 1 FROM members m WHERE m.conversation_id = c.id AND m.user_id = ?) AS joined
     FROM conversations c
     WHERE c.kind = 'group'
       AND (c.searchable = 1 OR EXISTS(
         SELECT 1 FROM members mm WHERE mm.conversation_id = c.id AND mm.user_id = ?
       ))
       AND (c.title LIKE ? ESCAPE '\\' OR c.number LIKE ? ESCAPE '\\')
     ORDER BY joined DESC, member_count DESC
     LIMIT 20`,
  ).bind(user.id, user.id, like, numLike).all();

  return json({
    ok: true,
    users: users.map((u) => ({ ...brief(u), relation: rel[u.id] || 'none' })),
    groups: (groupRows.results || []).map((g) => ({
      id: g.id,
      number: g.number || '',
      title: g.title || '未命名群聊',
      avatar: g.avatar_key
        ? '/api/group-avatar/' + g.id + '?v=' + encodeURIComponent(String(g.avatar_key).slice(-10))
        : '',
      memberCount: g.member_count || 0,
      joined: !!g.joined,
    })),
  });
});
