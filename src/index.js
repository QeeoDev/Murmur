import { handleApi, ensureSchema } from './api/index.js';
import { nowSec } from './lib.js';
import { handleMail } from './mail.js';
import { syncMailRoutes } from './mail-routing.js';

// Durable Object 类必须从入口文件导出，wrangler 才能绑定
export { ChatRoom } from './chat-room.js';

const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https:",
  "font-src 'self' data:",
  "connect-src 'self' wss:",
  "media-src 'self' blob:",
  "frame-src 'none'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
  'upgrade-insecure-requests',
].join('; ');

const SECURITY_HEADERS = {
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'strict-origin-when-cross-origin',
  'x-frame-options': 'DENY',
  'permissions-policy': 'camera=(), microphone=(self), geolocation=(), payment=(), usb=()',
  'cross-origin-opener-policy': 'same-origin-allow-popups',
  'content-security-policy': CSP,
};

function harden(res, url) {
  // 101 是 WebSocket 升级响应，重新包装会丢掉 webSocket 句柄
  if (res.status === 101) return res;

  const headers = new Headers(res.headers);
  Object.keys(SECURITY_HEADERS).forEach((k) => {
    // 媒体接口对非内联文件给了更严格的 sandbox CSP，不要被默认值覆盖
    if (k === 'content-security-policy' && headers.has(k)) return;
    headers.set(k, SECURITY_HEADERS[k]);
  });
  if (url.protocol === 'https:') {
    headers.set('strict-transport-security', 'max-age=31536000; includeSubDomains');
  }
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
}

/** 静态资源：目录路径显式映射到具体文件，其余回落单页入口 */
async function serveAsset(request, env, url) {
  const path = url.pathname;
  const wantAdmin = path === '/admin' || path === '/admin/';
  let assetPath = path === '/' ? '/index.html' : path;
  if (wantAdmin) assetPath = '/admin.html';

  const assetUrl = new URL(assetPath + url.search, url);
  let res = await env.ASSETS.fetch(new Request(assetUrl.toString(), request));

  if (!wantAdmin && res.status === 404 && !/\.[a-z0-9]{1,8}$/i.test(path)) {
    const indexRes = await env.ASSETS.fetch(new Request(new URL('/index.html' + url.search, url).toString(), request));
    res = new Response(indexRes.body, { status: 200, headers: indexRes.headers });
  }

  const headers = new Headers(res.headers);
  if (path === '/manifest.webmanifest') {
    headers.set('content-type', 'application/manifest+json; charset=utf-8');
  }
  if (path === '/sw.js') {
    // Service Worker 必须有这一步才能接管根路径
    headers.set('service-worker-allowed', '/');
  }
  const isHtml = /text\/html/i.test(headers.get('content-type') || '');
  if (isHtml) {
    headers.set('cache-control', 'no-store');
    headers.set('x-robots-tag', 'noindex, nofollow');
  } else {
    headers.set('cache-control', 'public, max-age=0, must-revalidate');
  }
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
}

/** 定时清理：限流记录、过期邀请码、7 天前的孤儿附件 */
async function cleanup(env) {
  const now = nowSec();
  await env.DB.prepare('DELETE FROM rate_limits WHERE window_start < ?').bind(now - 86400).run();
  await env.DB.prepare(
    'DELETE FROM invites WHERE expires_at > 0 AND expires_at < ?',
  )
    .bind(now - 7 * 86400)
    .run();
  // 火花记录只需要保留一年左右，旧日期及时清掉，避免无限增长
  await env.DB.prepare(
    "DELETE FROM chat_days WHERE day < date('now', '+8 hours', '-400 days')",
  ).run().catch(() => {});
  await env.DB.prepare('DELETE FROM admin_events WHERE created_at < ?')
    .bind(now - 365 * 86400)
    .run()
    .catch(() => {});

  // 只清理“确实没有任何引用”的媒体：
  // - 消息 media_id / media_ids（多图）
  // - 朋友圈 media_ids
  // - 共享同一 r2_key 的转发副本
  // 每批 90 条，避免 D1 100 个绑定参数上限。
  const orphans = await env.DB.prepare(
    `SELECT md.id, md.r2_key FROM media md
     WHERE md.created_at < ?
       AND NOT EXISTS (
         SELECT 1 FROM messages m
         WHERE m.revoked_at IS NULL
           AND (m.media_id = md.id OR m.media_ids LIKE '%"' || md.id || '"%')
       )
       AND NOT EXISTS (
         SELECT 1 FROM moments o WHERE o.media_ids LIKE '%"' || md.id || '"%'
       )
       AND NOT EXISTS (
         SELECT 1 FROM media other
         JOIN messages m2 ON m2.revoked_at IS NULL
           AND (m2.media_id = other.id OR m2.media_ids LIKE '%"' || other.id || '"%')
         WHERE other.r2_key = md.r2_key AND other.id <> md.id
       )
     LIMIT 90`,
  )
    .bind(now - 7 * 86400)
    .all();

  const rows = orphans.results || [];
  const removed = [];
  for (let i = 0; i < rows.length; i++) {
    try {
      await env.MEDIA.delete(rows[i].r2_key);
      removed.push(rows[i].id);
    } catch { /* 保留 DB 行，下一轮重试 */ }
  }
  if (removed.length) {
    const marks = removed.map(() => '?').join(',');
    await env.DB.prepare(`DELETE FROM media WHERE id IN (${marks})`).bind(...removed).run();
  }
  return { media: removed.length };
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);

    if (url.pathname === '/api' || url.pathname.startsWith('/api/')) {
      const res = await handleApi(request, env, ctx, url);
      return harden(res, url);
    }

    const res = await serveAsset(request, env, url);
    return harden(res, url);
  },

  // Cloudflare Email Routing → 本 Worker：收信入库（必须处理完再返回）
  async email(message, env) {
    try {
      await handleMail(message, env);
    } catch (e) {
      console.error('[mail] failed', e && e.message);
    }
  },

  async scheduled(event, env, ctx) {
    ctx.waitUntil(
      ensureSchema(env)
        .then(() => cleanup(env))
        .then((r) => console.log('[cron] cleaned', JSON.stringify(r)))
        .catch((e) => console.error('[cron] failed', e && e.message)),
    );
    // 邮箱地址 ↔ Email Routing 规则对账（没配 token 自动跳过）
    ctx.waitUntil(
      syncMailRoutes(env)
        .then((r) => console.log('[cron] mail routes', JSON.stringify(r)))
        .catch((e) => console.error('[cron] mail routes failed', e && e.message)),
    );
  },
};
