/**
 * Murmur · 管理后台接口：概览、邀请码、用户、站点设置
 */
import { add } from './router.js';
import { readSettings, writeSetting } from './common.js';
import {
  json, fail, nowSec, randomId, randomHex, randomCode, cleanText, cleanLine, hashPassword, clamp,
  userPublic, likePattern, clientIp,
} from '../lib.js';

let auditReady = false;
/** 管理操作审计：失败不影响主流程，但会写 console 方便排查 */
async function audit(env, actorId, action, target, detail, ip) {
  try {
    if (!auditReady) {
      await env.DB.prepare(
        `CREATE TABLE IF NOT EXISTS admin_events (
           id INTEGER PRIMARY KEY AUTOINCREMENT,
           actor TEXT NOT NULL DEFAULT '',
           action TEXT NOT NULL DEFAULT '',
           target TEXT NOT NULL DEFAULT '',
           detail TEXT NOT NULL DEFAULT '',
           ip TEXT NOT NULL DEFAULT '',
           created_at INTEGER NOT NULL
         )`,
      ).run();
      auditReady = true;
    }
    await env.DB.prepare(
      'INSERT INTO admin_events (actor, action, target, detail, ip, created_at) VALUES (?, ?, ?, ?, ?, ?)',
    ).bind(
      String(actorId || ''), cleanText(action, 40), cleanText(target, 80),
      cleanText(detail, 200), cleanText(ip, 46), nowSec(),
    ).run();
  } catch (e) {
    console.error('[audit]', action, e && e.message);
  }
}

add('GET', '/api/admin/overview', async ({ env }) => {
  const [users, conversations, messages, media, invites] = await Promise.all([
    env.DB.prepare('SELECT COUNT(*) AS n FROM users').first(),
    env.DB.prepare('SELECT COUNT(*) AS n FROM conversations').first(),
    env.DB.prepare('SELECT COUNT(*) AS n FROM messages WHERE revoked_at IS NULL').first(),
    env.DB.prepare('SELECT COUNT(*) AS n FROM media').first(),
    env.DB.prepare('SELECT COUNT(*) AS n FROM invites WHERE expires_at = 0 OR expires_at > ?').bind(nowSec()).first(),
  ]);

  const recent = await env.DB.prepare(
    'SELECT * FROM users ORDER BY created_at DESC LIMIT 8',
  ).all();

  return json({
    ok: true,
    stats: {
      users: (users && users.n) || 0,
      conversations: (conversations && conversations.n) || 0,
      messages: (messages && messages.n) || 0,
      media: (media && media.n) || 0,
      activeInvites: (invites && invites.n) || 0,
    },
    recentUsers: (recent.results || []).map(userPublic),
  });
}, { admin: true });

/* ------------------------------- 邀请码 ---------------------------------- */

add('GET', '/api/admin/invites', async ({ env }) => {
  const rows = await env.DB.prepare(
    `SELECT i.*, u.display_name AS creator_name
     FROM invites i LEFT JOIN users u ON u.id = i.created_by
     ORDER BY i.created_at DESC LIMIT 100`,
  ).all();

  const now = nowSec();
  return json({
    ok: true,
    invites: (rows.results || []).map((r) => ({
      id: r.id,
      code: r.code,
      note: r.note || '',
      maxUses: r.max_uses,
      usedCount: r.used_count,
      expiresAt: r.expires_at,
      createdAt: r.created_at,
      creator: r.creator_name || '',
      usable: r.used_count < r.max_uses && (r.expires_at === 0 || r.expires_at > now),
    })),
  });
}, { admin: true });

add('POST', '/api/admin/invites', async ({ request, env, user }) => {
  const body = await request.json().catch(() => ({}));
  const note = cleanText(body.note, 40);
  const maxUses = clamp(parseInt(body.maxUses, 10) || 1, 1, 50);
  const ttlDays = clamp(parseInt(body.ttlDays, 10) || 0, 0, 365);
  const now = nowSec();
  const expiresAt = ttlDays ? now + ttlDays * 86400 : 0;

  for (let i = 0; i < 5; i++) {
    const code = randomCode(8);
    const id = 'i' + randomId(16);
    try {
      await env.DB.prepare(
        `INSERT INTO invites (id, code, created_by, note, max_uses, used_count, expires_at, created_at)
         VALUES (?, ?, ?, ?, ?, 0, ?, ?)`,
      )
        .bind(id, code, user.id, note, maxUses, expiresAt, now)
        .run();
      await audit(env, user.id, 'invite.create', code, `maxUses=${maxUses}`, clientIp(request));
      return json({
        ok: true,
        invite: { id, code, note, maxUses, usedCount: 0, expiresAt, createdAt: now, creator: user.display_name, usable: true },
      });
    } catch (e) {
      if (!/UNIQUE/i.test(String(e && e.message))) return fail('生成邀请码失败', 500);
    }
  }
  return fail('生成邀请码失败，请重试', 500);
}, { admin: true });

add('DELETE', '/api/admin/invites/:id', async ({ env, user, params, request }) => {
  const res = await env.DB.prepare('DELETE FROM invites WHERE id = ?').bind(params.id).run();
  if (!res.meta || !res.meta.changes) return fail('邀请码不存在', 404);
  await audit(env, user.id, 'invite.delete', params.id, '', clientIp(request));
  return json({ ok: true });
}, { admin: true });

/* -------------------------------- 用户 ---------------------------------- */

add('GET', '/api/admin/users', async ({ env, url }) => {
  const q = cleanText(url.searchParams.get('q'), 40);
  const like = likePattern(q);
  const sql = q
    ? "SELECT * FROM users WHERE username LIKE ? ESCAPE '\\' OR display_name LIKE ? ESCAPE '\\' OR email LIKE ? ESCAPE '\\' OR number LIKE ? ESCAPE '\\' ORDER BY created_at DESC LIMIT 100"
    : 'SELECT * FROM users ORDER BY created_at DESC LIMIT 100';
  const stmt = env.DB.prepare(sql);
  const rows = q ? await stmt.bind(like, like, like, like).all() : await stmt.all();
  return json({ ok: true, users: (rows.results || []).map(userPublic) });
}, { admin: true });

add('PATCH', '/api/admin/users/:id', async ({ request, env, user, params }) => {
  const target = await env.DB.prepare('SELECT * FROM users WHERE id = ?').bind(params.id).first();
  if (!target) return fail('用户不存在', 404);

  const body = await request.json().catch(() => ({}));
  const targetId = target.id;
  const isSelf = targetId === user.id;
  const ip = clientIp(request);

  if (body.disabled !== undefined) {
    if (isSelf && body.disabled) return fail('不能禁用自己', 400);
    await env.DB.prepare('UPDATE users SET disabled = ? WHERE id = ?')
      .bind(body.disabled ? 1 : 0, targetId)
      .run();
    await audit(env, user.id, body.disabled ? 'user.disable' : 'user.enable', targetId, '', ip);
  }

  if (body.isAdmin !== undefined) {
    if (isSelf && !body.isAdmin) {
      const row = await env.DB.prepare('SELECT COUNT(*) AS n FROM users WHERE is_admin = 1 AND disabled = 0').first();
      if (row && row.n <= 1) return fail('至少保留一名管理员', 400);
    }
    await env.DB.prepare('UPDATE users SET is_admin = ? WHERE id = ?')
      .bind(body.isAdmin ? 1 : 0, targetId)
      .run();
    await audit(env, user.id, body.isAdmin ? 'user.promote' : 'user.demote', targetId, '', ip);
  }

  if (body.displayName !== undefined) {
    const name = cleanLine(body.displayName, 24);
    if (!name) return fail('昵称不能为空', 400);
    await env.DB.prepare('UPDATE users SET display_name = ? WHERE id = ?').bind(name, targetId).run();
    await audit(env, user.id, 'user.rename', targetId, name, ip);
  }

  if (body.password !== undefined) {
    const pwd = String(body.password || '');
    if (pwd.length < 8 || pwd.length > 32) return fail('密码需为 8-32 位', 400);
    const salt = randomHex(16);
    const hash = await hashPassword(pwd, salt);
    await env.DB.prepare('UPDATE users SET pw_salt = ?, pw_hash = ? WHERE id = ?')
      .bind(salt, hash, targetId)
      .run();
    // pw_hash 已变化：目标用户所有旧会话自动失效
    await audit(env, user.id, 'user.password.reset', targetId, 'sessions revoked', ip);
  }

  const fresh = await env.DB.prepare('SELECT * FROM users WHERE id = ?').bind(targetId).first();
  return json({ ok: true, user: userPublic(fresh) });
}, { admin: true });

/* ------------------------------- 站点设置 -------------------------------- */

function adminSettings(s, env) {
  const brand = s.brand || env.BRAND || 'Murmur';
  return {
    brand,
    title: s.title || brand,
    icon: s.icon || '',
    notice: s.notice || '',
    registration: s.registration || 'invite',
  };
}

add('GET', '/api/admin/settings', async ({ env }) => {
  const s = await readSettings(env);
  return json({ ok: true, settings: adminSettings(s, env) });
}, { admin: true });

add('PATCH', '/api/admin/settings', async ({ request, env, user }) => {
  const body = await request.json().catch(() => ({}));
  if (body.brand !== undefined) {
    const brand = cleanText(body.brand, 24);
    if (!brand) return fail('站点名称不能为空', 400);
    await writeSetting(env, 'brand', brand);
  }
  if (body.title !== undefined) {
    await writeSetting(env, 'title', cleanText(body.title, 60));
  }
  if (body.icon !== undefined) {
    const icon = String(body.icon || '').trim();
    if (icon && !/^(data:image\/(png|jpeg|jpg|webp|gif);base64,|\/(?!\/))/i.test(icon)) {
      return fail('图标需为站内路径或 png/jpeg/webp/gif data URL', 400);
    }
    if (icon.length > 200000) return fail('图标数据过大', 400);
    await writeSetting(env, 'icon', icon);
  }
  if (body.notice !== undefined) {
    await writeSetting(env, 'notice', cleanText(body.notice, 200));
  }
  if (body.registration !== undefined) {
    const mode = String(body.registration || '');
    if (['open', 'invite', 'closed'].indexOf(mode) < 0) return fail('注册模式不正确', 400);
    await writeSetting(env, 'registration', mode);
  }
  await audit(env, user.id, 'settings.update', '', JSON.stringify(body).slice(0, 180), clientIp(request));
  const s = await readSettings(env);
  return json({ ok: true, settings: adminSettings(s, env) });
}, { admin: true });
