/**
 * Murmur · API 公共层：站点设置、成员校验、会话读取
 */
import {
  nowSec, parseCookies, parseSessionToken, verifySession, SESSION_COOKIE,
} from '../lib.js';

/** 从 Cookie 解析当前用户；签名混入 pw_hash，改密后旧会话自动失效 */
export async function currentUser(request, env, ctx) {
  const cookies = parseCookies(request);
  const token = cookies[SESSION_COOKIE];
  const parsed = parseSessionToken(token);
  if (!parsed) return null;

  const user = await env.DB.prepare('SELECT * FROM users WHERE id = ?').bind(parsed.uid).first();
  if (!user || user.disabled) return null;

  const uid = await verifySession(env, token, user.pw_hash);
  if (!uid || uid !== user.id) return null;

  // 在线时间低频回写，避免每个请求都写 D1
  const now = nowSec();
  if (!user.last_seen_at || now - user.last_seen_at > 60) {
    const p = env.DB.prepare('UPDATE users SET last_seen_at = ? WHERE id = ?').bind(now, uid).run();
    if (ctx && ctx.waitUntil) ctx.waitUntil(p.catch(() => {}));
    else p.catch(() => {});
    user.last_seen_at = now;
  }
  return user;
}

const SETTING_KEYS = ['brand', 'notice', 'title', 'icon', 'registration'];

export async function readSettings(env) {
  try {
    const rows = await env.DB.prepare('SELECT k, v FROM settings').all();
    const out = {};
    (rows.results || []).forEach((r) => {
      if (SETTING_KEYS.indexOf(r.k) >= 0) out[r.k] = r.v;
    });
    return out;
  } catch {
    return {};
  }
}

export async function writeSetting(env, k, v) {
  await env.DB.prepare(
    `INSERT INTO settings (k, v, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(k) DO UPDATE SET v = excluded.v, updated_at = excluded.updated_at`,
  )
    .bind(k, String(v), nowSec())
    .run();
}

export async function loadConv(env, id) {
  if (!id) return null;
  return env.DB.prepare('SELECT * FROM conversations WHERE id = ?').bind(id).first();
}

export async function loadMember(env, convId, userId) {
  if (!convId || !userId) return null;
  return env.DB.prepare(
    'SELECT * FROM members WHERE conversation_id = ? AND user_id = ?',
  )
    .bind(convId, userId)
    .first();
}

export async function isAdminMember(env, convId, userId) {
  const m = await loadMember(env, convId, userId);
  return !!m && (m.role === 'owner' || m.role === 'admin');
}

export async function countUsers(env) {
  try {
    const row = await env.DB.prepare('SELECT COUNT(*) AS n FROM users').first();
    return row && row.n ? row.n : 0;
  } catch {
    return 0;
  }
}
