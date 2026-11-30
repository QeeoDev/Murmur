/**
 * Murmur · API 入口：CSRF 校验、鉴权、分发、错误兜底
 */
import './auth.js';
import './conversations.js';
import './messages.js';
import './media.js';
import './users.js';
import './friends.js';
import './discover.js';
import './admin.js';
import './archive.js';
import './stickers.js';
import './moments.js';
import './mail.js';
import './ws.js';

import { match } from './router.js';
import { currentUser } from './common.js';
import { json, fail } from '../lib.js';

let schemaReady = false;

/** 老库兼容：CREATE TABLE IF NOT EXISTS 不会补列，这里按需补 media_ids */
export async function ensureSchema(env) {
  if (schemaReady) return;
  try {
    const row = await env.DB.prepare(
      "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'messages'",
    ).first();
    if (row && row.sql && row.sql.indexOf('media_ids') < 0) {
      await env.DB.prepare('ALTER TABLE messages ADD COLUMN media_ids TEXT').run();
    }
    const att = await env.DB.prepare(
      "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'mail_attachments'",
    ).first();
    if (att && att.sql && att.sql.indexOf('r2_key') < 0) {
      await env.DB.prepare('ALTER TABLE mail_attachments ADD COLUMN r2_key TEXT').run();
    }
    // 朋友圈封面：图片 key 与纯色（后加的两列）
    const userTable = await env.DB.prepare(
      "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'users'",
    ).first();
    if (userTable && userTable.sql && userTable.sql.indexOf('cover_key') < 0) {
      await env.DB.prepare("ALTER TABLE users ADD COLUMN cover_key TEXT NOT NULL DEFAULT ''").run();
      await env.DB.prepare("ALTER TABLE users ADD COLUMN cover_color TEXT NOT NULL DEFAULT ''").run();
    }
    // 生日 / 发现隐私 / 好友申请策略（2026-11-29）
    if (userTable && userTable.sql) {
      if (userTable.sql.indexOf('birthday') < 0) {
        await env.DB.prepare("ALTER TABLE users ADD COLUMN birthday TEXT NOT NULL DEFAULT ''").run();
      }
      if (userTable.sql.indexOf('discover_by') < 0) {
        await env.DB.prepare("ALTER TABLE users ADD COLUMN discover_by TEXT NOT NULL DEFAULT 'email,id,username'").run();
      }
      if (userTable.sql.indexOf('friend_policy') < 0) {
        await env.DB.prepare("ALTER TABLE users ADD COLUMN friend_policy TEXT NOT NULL DEFAULT 'verify'").run();
      }
      if (userTable.sql.indexOf('status_emoji') < 0) {
        await env.DB.prepare("ALTER TABLE users ADD COLUMN status_emoji TEXT NOT NULL DEFAULT ''").run();
      }
      if (userTable.sql.indexOf('status_text') < 0) {
        await env.DB.prepare("ALTER TABLE users ADD COLUMN status_text TEXT NOT NULL DEFAULT ''").run();
      }
    }
    // 群头像
    const convTable = await env.DB.prepare(
      "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'conversations'",
    ).first();
    if (convTable && convTable.sql && convTable.sql.indexOf('avatar_key') < 0) {
      await env.DB.prepare("ALTER TABLE conversations ADD COLUMN avatar_key TEXT NOT NULL DEFAULT ''").run();
    }
    // 笔记标题 / 摘要（后者留空时按正文自动截取）
    const noteTable = await env.DB.prepare(
      "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'notes'",
    ).first();
    if (noteTable && noteTable.sql) {
      if (noteTable.sql.indexOf('title') < 0) {
        await env.DB.prepare("ALTER TABLE notes ADD COLUMN title TEXT NOT NULL DEFAULT ''").run();
      }
      if (noteTable.sql.indexOf('summary') < 0) {
        await env.DB.prepare("ALTER TABLE notes ADD COLUMN summary TEXT NOT NULL DEFAULT ''").run();
      }
    }
    // 好友火花：老库也要能建起来（不依赖重新执行 schema.sql）
    await env.DB.prepare(
      `CREATE TABLE IF NOT EXISTS chat_days (
         conversation_id TEXT NOT NULL,
         user_id TEXT NOT NULL,
         day TEXT NOT NULL,
         created_at INTEGER NOT NULL,
         PRIMARY KEY (conversation_id, user_id, day)
       )`,
    ).run();
    await env.DB.prepare(
      'CREATE INDEX IF NOT EXISTS idx_chat_days_conv ON chat_days(conversation_id, day)',
    ).run();
    schemaReady = true;
  } catch (e) {
    console.error('[schema] ensure failed', e && e.message);
  }
}

export async function handleApi(request, env, ctx, url) {
  const method = request.method.toUpperCase();
  const pathname = url.pathname.length > 1 ? url.pathname.replace(/\/+$/, '') : url.pathname;

  if (method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: { allow: 'GET,POST,PATCH,DELETE,OPTIONS' } });
  }

  await ensureSchema(env);

  if (method !== 'GET' && method !== 'HEAD'
    && /application\/json/i.test(request.headers.get('content-type') || '')) {
    const len = parseInt(request.headers.get('content-length') || '0', 10);
    // 发信/存草稿带 base64 附件（单件 10MB、合计 20MB），放宽到 40MB；其它接口维持 8MB
    const bigBody = /^\/api\/mail\/(send|drafts)/.test(pathname);
    const maxBody = bigBody ? 40 * 1024 * 1024 : 8 * 1024 * 1024;
    if (Number.isFinite(len) && len > maxBody) return fail('请求体过大', 413);
  }

  const hit = match(method, pathname);
  if (!hit) return fail('接口不存在', 404);

  // CSRF：同源 + 自定义请求头，双条件
  if (method !== 'GET' && method !== 'HEAD') {
    const origin = request.headers.get('origin');
    if (origin && origin !== url.origin) return fail('来源校验失败', 403);
    if (request.headers.get('x-mm-csrf') !== '1') return fail('缺少请求校验头', 403);
  }

  let user = null;
  if (!hit.opts.public) {
    user = await currentUser(request, env, ctx);
    if (!user) return fail('请先登录', 401);
  }
  if (hit.opts.admin && !(user && user.is_admin)) return fail('需要管理员权限', 403);

  try {
    return await hit.handler({ request, env, ctx, url, params: hit.params, user });
  } catch (e) {
    console.error('[api]', pathname, e && e.stack ? e.stack : e);
    return fail('服务器开小差了，请稍后再试', 500);
  }
}

export { json };
