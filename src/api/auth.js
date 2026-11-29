/**
 * Murmur · 账号：邀请制注册、登录、会话 Cookie、个人资料
 */
import { add } from './router.js';
import { readSettings, countUsers, currentUser } from './common.js';
import { ensureMailbox } from '../mailbox.js';
import {
  json, fail, nowSec, randomId, randomHex, rateLimit, clientIp, cleanText, cleanLine, cleanMultiline,
  hashPassword, safeEqual, signSession, serializeCookie, SESSION_COOKIE, userPublic,
  USERNAME_RE, EMAIL_RE, clamp, uniqueNumber, randomDigits,
} from '../lib.js';

const COOKIE_TTL = 30 * 86400;

async function sessionCookie(env, uid, factor, url) {
  const token = await signSession(env, uid, factor, COOKIE_TTL);
  return serializeCookie(SESSION_COOKIE, token, {
    maxAge: COOKIE_TTL,
    httpOnly: true,
    secure: url.protocol === 'https:',
    sameSite: 'Lax',
  });
}

function clearedCookie(url) {
  return serializeCookie(SESSION_COOKIE, '', {
    maxAge: 0,
    httpOnly: true,
    secure: url.protocol === 'https:',
    sameSite: 'Lax',
  });
}

function normalizeUsername(v) {
  return cleanText(v, 32).toLowerCase().replace(/\s+/g, '');
}

function normalizeEmail(v) {
  return cleanText(v, 80).toLowerCase();
}

async function findUser(env, username) {
  return env.DB.prepare('SELECT * FROM users WHERE username = ?').bind(username).first();
}

async function bumpInvite(env, code) {
  const now = nowSec();
  const res = await env.DB.prepare(
    `UPDATE invites SET used_count = used_count + 1
     WHERE code = ? AND used_count < max_uses AND (expires_at = 0 OR expires_at > ?)`,
  )
    .bind(code, now)
    .run();
  return !!(res.meta && res.meta.changes);
}

/** 首次管理员只允许一个并发注册者获得，避免双管理员竞态 */
async function claimBootstrap(env, id) {
  const res = await env.DB.prepare(
    "INSERT OR IGNORE INTO settings (k, v, updated_at) VALUES ('bootstrap_owner', ?, ?)",
  ).bind(id, nowSec()).run();
  return !!(res.meta && res.meta.changes);
}

async function rollbackInvite(env, code) {
  try {
    await env.DB.prepare(
      'UPDATE invites SET used_count = CASE WHEN used_count > 0 THEN used_count - 1 ELSE 0 END WHERE code = ?',
    )
      .bind(code)
      .run();
  } catch { /* 忽略 */ }
}

/* ------------------------------- 站点状态 -------------------------------- */

add('POST', '/api/auth/state', async ({ request, env }) => {
  const rl = await rateLimit(env, `state:${clientIp(request)}`, 120, 60);
  if (!rl.allowed) return fail('请求过于频繁，请稍后再试', 429);
  const settings = await readSettings(env);
  const total = await countUsers(env);
  const brand = settings.brand || env.BRAND || 'Murmur';
  return json({
    ok: true,
    needsBootstrap: total === 0,
    brand,
    title: settings.title || brand,
    icon: settings.icon || '',
    notice: settings.notice || '',
    registration: settings.registration || 'invite',
  });
}, { public: true });

/* -------------------------------- 注册 ---------------------------------- */

add('POST', '/api/auth/register', async ({ request, env, url }) => {
  const ip = clientIp(request);
  // IP 限流放在解析请求体之前，避免用超大 JSON 消耗 CPU
  const rl = await rateLimit(env, `reg:${ip}`, 5, 300);
  if (!rl.allowed) return fail('注册过于频繁，请 5 分钟后再试', 429);

  const body = await request.json().catch(() => ({}));
  const email = normalizeEmail(body.email);
  const username = normalizeUsername(body.username);
  const password = String(body.password || '');
  const displayName = cleanLine(body.displayName, 24) || username;
  const invite = cleanText(body.invite, 32).toLowerCase();

  if (email.length > 64 || !EMAIL_RE.test(email)) return fail('请输入有效的邮箱地址（最多 64 位）', 400);
  if (!USERNAME_RE.test(username)) return fail('用户名需为 1-32 位中文、字母、数字或下划线', 400);
  if (password.length < 8 || password.length > 32) return fail('密码需为 8-32 位', 400);
  if (displayName.length > 24) return fail('昵称最多 24 个字符', 400);
  if (invite && !/^[a-z0-9]{8}$/.test(invite)) return fail('邀请码为 8 位字母或数字', 400);

  // 计数失败时不能把请求当成“首个管理员”，必须 fail closed
  const totalRow = await env.DB.prepare('SELECT COUNT(*) AS n FROM users').first();
  if (!totalRow) return fail('服务暂时不可用，请稍后再试', 503);
  const total = totalRow.n || 0;
  const bootstrap = total === 0;
  const settings = await readSettings(env);
  const mode = settings.registration || 'invite';
  let isAdmin = bootstrap ? 1 : 0;
  let usedInvite = '';

  if (!bootstrap) {
    if (mode === 'closed') return fail('当前站点未开放注册', 403);
    if (mode === 'invite') {
      if (!invite) return fail('需要邀请码才能注册', 400);
      const ok = await bumpInvite(env, invite);
      if (!ok) return fail('邀请码无效、已用完或已过期', 400);
      usedInvite = invite;
    }
  }

  const salt = randomHex(16);
  const hash = await hashPassword(password, salt);
  const id = 'u' + randomId(16);
  const number = await uniqueNumber(env, 'users');
  const now = nowSec();
  const hue = Math.floor(Math.random() * 360);

  try {
    await env.DB.prepare(
      `INSERT INTO users (id, number, email, username, display_name, avatar_hue, avatar_key, gender, location, bio, pw_salt, pw_hash, is_admin, disabled, created_at, last_seen_at)
       VALUES (?, ?, ?, ?, ?, ?, '', '', '', '', ?, ?, ?, 0, ?, ?)`,
    )
      .bind(id, number, email, username, displayName, hue, salt, hash, isAdmin, now, now)
      .run();
    if (bootstrap && !(await claimBootstrap(env, id))) {
      await env.DB.prepare('UPDATE users SET is_admin = 0 WHERE id = ?').bind(id).run();
    }
    // 邀请码用完后自动删除，列表只保留还有剩余次数的
    if (usedInvite) {
      await env.DB.prepare('DELETE FROM invites WHERE code = ? AND used_count >= max_uses')
        .bind(usedInvite)
        .run();
    }
  } catch (e) {
    if (usedInvite) await rollbackInvite(env, usedInvite);
    const msg = String(e && e.message ? e.message : e);
    if (/UNIQUE/i.test(msg)) {
      // 不区分邮箱/用户名，避免注册接口被当作账号枚举器
      return fail('用户名或邮箱已被使用', 409);
    }
    return fail('注册失败，请稍后再试', 500);
  }

  const row = await env.DB.prepare('SELECT * FROM users WHERE id = ?').bind(id).first();
  // 每个新用户自动开一个收件邮箱（id@mail.domain）
  if (row) {
    await ensureMailbox(env, row).catch((e) => console.error('[mailbox] create', e && e.message));
  }
  const cookie = await sessionCookie(env, id, row && row.pw_hash, url);
  return json({
    ok: true,
    bootstrap,
    user: userPublic(row),
  }, 200, { 'set-cookie': cookie });
}, { public: true });

/* -------------------------------- 登录 ---------------------------------- */

add('POST', '/api/auth/login', async ({ request, env, url }) => {
  const ip = clientIp(request);
  const ipLimit = await rateLimit(env, `login:${ip}`, 10, 600);
  if (!ipLimit.allowed) return fail('尝试过于频繁，请 10 分钟后再试', 429);

  const body = await request.json().catch(() => ({}));
  const identifier = cleanText(body.identifier || body.email || body.username, 80)
    .toLowerCase()
    .replace(/\s+/g, '');
  const password = String(body.password || '');

  if (!identifier || !password) return fail('请输入邮箱/ID 和密码', 400);
  if (identifier.indexOf('@') < 0 && !/^\d{6,12}$/.test(identifier)) {
    return fail('请使用邮箱或数字 ID 登录', 400);
  }

  const userLimit = await rateLimit(env, `login:u:${identifier}`, 20, 600);
  if (!userLimit.allowed) return fail('该账号尝试过于频繁，请稍后再试', 429);

  const user = identifier.indexOf('@') >= 0
    ? await env.DB.prepare('SELECT * FROM users WHERE email = ?').bind(identifier).first()
    : await env.DB.prepare('SELECT * FROM users WHERE number = ?').bind(identifier).first();

  // 用户不存在也做一次 PBKDF2，避免通过响应时间枚举账号
  const salt = user && user.pw_salt ? user.pw_salt : '00000000000000000000000000000000';
  const hash = await hashPassword(password, salt);
  if (!user || !safeEqual(hash, user.pw_hash)) return fail('邮箱/ID 或密码不正确', 401);
  if (user.disabled) return fail('该账号已被禁用', 403);

  await env.DB.prepare('UPDATE users SET last_seen_at = ? WHERE id = ?').bind(nowSec(), user.id).run();
  const cookie = await sessionCookie(env, user.id, user.pw_hash, url);
  return json({ ok: true, user: userPublic(user) }, 200, { 'set-cookie': cookie });
}, { public: true });

add('POST', '/api/auth/logout', async ({ env, user, url }) => {
  return json({ ok: true }, 200, { 'set-cookie': clearedCookie(url) });
});

/* ------------------------------- 当前用户 -------------------------------- */

add('GET', '/api/me', async ({ env, user }) => {
  const settings = await readSettings(env);
  return json({
    ok: true,
    user: userPublic(user),
    brand: settings.brand || env.BRAND || 'Murmur',
    title: settings.title || settings.brand || env.BRAND || 'Murmur',
    icon: settings.icon || '',
    notice: settings.notice || '',
    registration: settings.registration || 'invite',
  });
});

add('PATCH', '/api/me', async ({ request, env, user }) => {
  const body = await request.json().catch(() => ({}));
  const sets = [];
  const args = [];

  if (body.username !== undefined) {
    const username = normalizeUsername(body.username);
    if (!USERNAME_RE.test(username)) return fail('用户名需为 1-32 位中文、字母、数字或下划线', 400);
    sets.push('username = ?');
    args.push(username);
  }
  if (body.email !== undefined) {
    const email = normalizeEmail(body.email);
    if (email.length > 64 || !EMAIL_RE.test(email)) return fail('请输入有效的邮箱地址（最多 64 位）', 400);
    if (email !== String(user.email || '').toLowerCase()) {
      // 邮箱是登录标识，修改前必须验证当前密码，防止只拿到会话就改绑
      const current = String(body.currentPassword || '');
      if (!current) return fail('修改邮箱需要验证当前密码', 403);
      const currentHash = await hashPassword(current, user.pw_salt);
      if (!safeEqual(currentHash, user.pw_hash)) return fail('当前密码不正确', 403);
    }
    sets.push('email = ?');
    args.push(email);
  }
  if (body.displayName !== undefined) {
    const displayName = cleanLine(body.displayName, 24);
    if (!displayName) return fail('昵称不能为空', 400);
    sets.push('display_name = ?');
    args.push(displayName);
  }
  if (body.bio !== undefined) {
    sets.push('bio = ?');
    args.push(cleanMultiline(body.bio, 120));
  }
  if (body.gender !== undefined) {
    const gender = cleanText(body.gender, 10);
    if (gender && ['male', 'female'].indexOf(gender) < 0) return fail('性别只有男、女或未设置', 400);
    sets.push('gender = ?');
    args.push(gender);
  }
  if (body.location !== undefined) {
    sets.push('location = ?');
    args.push(cleanText(body.location, 40));
  }
  if (body.birthday !== undefined) {
    const birthday = cleanText(body.birthday, 10);
    if (birthday && !/^\d{4}-\d{2}-\d{2}$/.test(birthday)) return fail('生日格式应为 YYYY-MM-DD', 400);
    if (birthday) {
      const parsed = new Date(birthday + 'T00:00:00Z');
      if (Number.isNaN(parsed.getTime()) || parsed.getUTCFullYear() < 1900 || parsed.getTime() > Date.now()) {
        return fail('请填写有效的生日', 400);
      }
    }
    sets.push('birthday = ?');
    args.push(birthday);
  }
  if (body.statusEmoji !== undefined || body.statusText !== undefined) {
    const emoji = cleanText(body.statusEmoji, 16);
    const text = cleanText(body.statusText, 20);
    sets.push('status_emoji = ?', 'status_text = ?');
    args.push(emoji, text);
  }
  if (body.discoverBy !== undefined) {
    // 允许用数组或逗号字符串提交；none 或空数组 = 禁止被找到
    const raw = Array.isArray(body.discoverBy) ? body.discoverBy.join(',') : String(body.discoverBy || '');
    const allowed = ['email', 'id', 'username'];
    const list = [];
    raw.split(',').forEach(function (v) {
      const key = String(v || '').trim();
      if (allowed.indexOf(key) >= 0 && list.indexOf(key) < 0) list.push(key);
    });
    sets.push('discover_by = ?');
    args.push(list.length ? list.join(',') : 'none');
  }
  if (body.friendPolicy !== undefined) {
    const policy = String(body.friendPolicy || 'verify');
    if (['none', 'verify', 'open'].indexOf(policy) < 0) return fail('好友申请策略不支持', 400);
    sets.push('friend_policy = ?');
    args.push(policy);
  }
  if (body.avatarHue !== undefined) {
    const n = parseInt(body.avatarHue, 10);
    if (Number.isFinite(n)) {
      sets.push('avatar_hue = ?');
      args.push(clamp(n, 0, 359));
    }
  }

  if (!sets.length) return fail('没有需要更新的内容', 400);

  try {
    args.push(user.id);
    await env.DB.prepare(`UPDATE users SET ${sets.join(', ')} WHERE id = ?`).bind(...args).run();
  } catch (e) {
    const msg = String(e && e.message ? e.message : e);
    if (/UNIQUE/i.test(msg)) return fail('用户名或邮箱已被占用', 409);
    return fail('保存失败，请稍后再试', 500);
  }

  const fresh = await env.DB.prepare('SELECT * FROM users WHERE id = ?').bind(user.id).first();
  return json({ ok: true, user: userPublic(fresh) });
});

add('POST', '/api/me/password', async ({ request, env, user, url }) => {
  const rl = await rateLimit(env, `pwd:${user.id}`, 10, 3600);
  if (!rl.allowed) return fail('操作过于频繁，请稍后再试', 429);

  const body = await request.json().catch(() => ({}));
  const oldPassword = String(body.oldPassword || '');
  const newPassword = String(body.newPassword || '');
  if (newPassword.length < 8 || newPassword.length > 32) return fail('新密码需为 8-32 位', 400);

  const hash = await hashPassword(oldPassword, user.pw_salt);
  if (!safeEqual(hash, user.pw_hash)) return fail('当前密码不正确', 401);

  const salt = randomHex(16);
  const next = await hashPassword(newPassword, salt);
  await env.DB.prepare('UPDATE users SET pw_salt = ?, pw_hash = ? WHERE id = ?')
    .bind(salt, next, user.id)
    .run();
  // pw_hash 变化会让所有旧会话失效；给当前浏览器换发一枚新 Cookie
  const cookie = await sessionCookie(env, user.id, next, url);
  return json({ ok: true }, 200, { 'set-cookie': cookie });
});
