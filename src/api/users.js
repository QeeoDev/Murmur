/**
 * Murmur · 用户搜索与资料
 */
import { add } from './router.js';
import { json, fail, cleanText, rateLimit, likePattern, nowSec } from '../lib.js';
import { relation, relations } from './friends.js';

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
    lastSeenAt: u.last_seen_at,
    online: nowSec() - (u.last_seen_at || 0) < 120,
  };
}

add('GET', '/api/users/search', async ({ env, user, url }) => {
  const rl = await rateLimit(env, `search:${user.id}`, 60, 60);
  if (!rl.allowed) return fail('搜索过于频繁，请稍后再试', 429);

  const q = cleanText(url.searchParams.get('q'), 40);
  if (!q) return json({ ok: true, users: [] });

  // 纯数字是 ID / 编号：至少 3 位，且只按前缀匹配。
  // 否则输入一个「1」就会把 10001、10002… 全搜出来，等于搜到所有人。
  const numeric = /^\d+$/.test(q);
  if (numeric && q.length < 3) return json({ ok: true, users: [] });
  const like = likePattern(q);
  const numLike = numeric ? q + '%' : like;
  // 隐私：只有对方允许的方式才能被搜到；已经是好友的照常能搜到（方便拉群、发消息）
  const rows = await env.DB.prepare(
    `SELECT * FROM users
     WHERE disabled = 0 AND id != ?
       AND (
         EXISTS (SELECT 1 FROM friends f WHERE f.user_id = ? AND f.friend_id = users.id)
         OR (
           COALESCE(discover_by, 'email,id,username') <> 'none' AND (
             (COALESCE(discover_by, '') LIKE '%username%'
               AND (username LIKE ? ESCAPE '\\' OR display_name LIKE ? ESCAPE '\\'))
             OR (COALESCE(discover_by, '') LIKE '%id%' AND number LIKE ? ESCAPE '\\')
             OR (COALESCE(discover_by, '') LIKE '%email%' AND LOWER(email) = LOWER(?))
           )
         )
       )
     ORDER BY last_seen_at DESC LIMIT 20`,
  )
    .bind(user.id, user.id, like, like, numLike, q)
    .all();

  const users = rows.results || [];
  const rel = await relations(env, user.id, users.map((u) => u.id));
  const list = users.map((u) => ({ ...brief(u), relation: rel[u.id] || 'none' }));
  return json({ ok: true, users: list });
});

add('GET', '/api/users/:id', async ({ env, user, params }) => {
  const u = await env.DB.prepare('SELECT * FROM users WHERE id = ? AND disabled = 0').bind(params.id).first();
  if (!u) return fail('用户不存在', 404);
  return json({ ok: true, user: { ...brief(u), relation: await relation(env, user.id, u.id) } });
});
