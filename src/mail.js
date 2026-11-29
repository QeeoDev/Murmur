/**
 * Murmur · 收信入口（Cloudflare Email Routing → 本 Worker）
 * 收信在这里解析入 D1（附件 base64 也存 D1）；发信走 src/brevo.js。
 */
import PostalMime from 'postal-mime';
import { nowSec, randomId, cleanText, cleanLine } from './lib.js';
import { findMailboxByAddress } from './mailbox.js';

const MAX_RAW = 6 * 1024 * 1024; // 免费版 CPU 下限制解析成本
const MAX_ATTACH = 450 * 1024;
const MAX_ATTACH_TOTAL = 800 * 1024;
const MAX_ATTACH_COUNT = 50;
const MAX_HTML = 380 * 1024;
const MAX_TEXT = 180 * 1024;

const KEEP_HEADERS = ['message-id', 'date', 'from', 'to', 'cc', 'reply-to', 'subject', 'in-reply-to', 'references'];

const UTF8 = new TextEncoder();

/** 按 UTF-8 字节截断，避免 D1 单行限制把整封信写失败 */
function fitBytes(value, max) {
  const str = typeof value === 'string' ? value : '';
  if (UTF8.encode(str).length <= max) return str;
  let out = '';
  let bytes = 0;
  for (const ch of str) {
    const size = UTF8.encode(ch).length;
    if (bytes + size > max) break;
    out += ch;
    bytes += size;
  }
  return out;
}

function snippetOf(value) {
  return String(value || '').replace(/\s+/g, ' ').trim().slice(0, 160);
}

function base64ToBytes(content) {
  const bin = atob(content);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

function bytesToBase64(bytes) {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function attachmentBase64(content) {
  if (!content) return '';
  if (typeof content === 'string') return content;
  if (content instanceof ArrayBuffer) return bytesToBase64(new Uint8Array(content));
  if (ArrayBuffer.isView(content)) {
    return bytesToBase64(new Uint8Array(content.buffer, content.byteOffset, content.byteLength));
  }
  return '';
}

const DROP_TAGS = [
  'script', 'iframe', 'frame', 'frameset', 'object', 'embed', 'applet', 'link', 'meta',
  'base', 'form', 'input', 'button', 'select', 'option', 'textarea', 'svg', 'math',
  'template', 'noscript', 'portal', 'style',
];

/** Node/本地没有 HTMLRewriter 时的兜底；生产环境走白名单解析器 */
function sanitizeFallback(html) {
  let out = String(html || '');
  out = out.replace(/<\s*(script|iframe|object|embed|link|meta|base|form|svg|math|template|noscript|style)[\s\S]*?<\s*\/\s*\1\s*>/gi, '');
  out = out.replace(/<\s*(script|iframe|object|embed|link|meta|base|form|svg|math|template|noscript|style)[^>]*>/gi, '');
  out = out.replace(/[\s/]+on[a-z]{3,}\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '');
  out = out.replace(/javascript:/gi, '');
  return out;
}

/**
 * 基于 HTMLRewriter 的白名单净化：
 * - 删除脚本/表单/嵌入类标签；
 * - 属性白名单 + href/src 协议校验；
 * - 去掉 style，避免 CSS 覆盖/钓鱼 UI。
 */
async function sanitizeWithRewriter(html) {
  let rw = new HTMLRewriter();
  for (const tag of DROP_TAGS) {
    rw = rw.on(tag, { element(el) { el.remove(); } });
  }
  rw = rw.on('*', {
    element(el) {
      const tag = String(el.tagName || '').toLowerCase();
      const attrs = [];
      for (const pair of el.attributes) attrs.push(pair);
      for (const pair of attrs) {
        const name = String(pair[0] || '');
        const lower = name.toLowerCase();
        const value = String(pair[1] || '').trim();
        if (lower.startsWith('on')
          || ['style', 'srcdoc', 'formaction', 'xlink:href', 'ping'].indexOf(lower) >= 0) {
          el.removeAttribute(name);
          continue;
        }
        if (lower === 'href') {
          if (!/^(https?:|mailto:|#)/i.test(value)) el.removeAttribute(name);
          continue;
        }
        if (lower === 'src') {
          if (!/^(https?:|\/|data:image\/(?:png|jpe?g|gif|webp);base64,)/i.test(value)) {
            el.removeAttribute(name);
          }
          continue;
        }
        if (['alt', 'title', 'width', 'height', 'colspan', 'rowspan', 'class'].indexOf(lower) < 0) {
          el.removeAttribute(name);
        }
      }
      if (tag === 'a') {
        el.setAttribute('target', '_blank');
        el.setAttribute('rel', 'noopener noreferrer nofollow');
      }
    },
  });
  return rw.transform(new Response(String(html || ''), {
    headers: { 'content-type': 'text/html; charset=utf-8' },
  })).text();
}

/** 邮件 HTML 净化入口：优先白名单解析，失败时回退正则并靠外层 sandbox 兜底 */
export async function sanitizeHtml(html) {
  const raw = String(html || '');
  let out;
  if (typeof HTMLRewriter !== 'undefined') {
    try {
      out = await sanitizeWithRewriter(raw);
    } catch (e) {
      console.error('[mail] sanitize rewriter failed', e && e.message);
      out = sanitizeFallback(raw);
    }
  } else {
    out = sanitizeFallback(raw);
  }
  return fitBytes(out, MAX_HTML);
}

export async function handleMail(message, env) {
  const to = String(message.to || '').toLowerCase().trim();
  const mailbox = await findMailboxByAddress(env, to);
  // 不存在/停用的地址静默丢弃，避免退信被用来枚举邮箱是否存在
  if (!mailbox) return;
  if (message.rawSize > MAX_RAW) {
    try { message.setReject('邮件过大'); } catch { /* 忽略 */ }
    return;
  }

  let raw;
  try {
    raw = await new Response(message.raw).arrayBuffer();
  } catch (e) {
    console.error('[mail] read raw', e && e.message);
    return;
  }

  let parsed;
  try {
    parsed = await PostalMime.parse(raw, { attachmentEncoding: 'base64' });
  } catch (e) {
    console.error('[mail] parse', e && e.message);
    return;
  }

  const from = parsed.from || {};
  const fromAddr = String(from.address || '').slice(0, 200);
  const fromName = cleanLine(from.name, 200);
  const subject = cleanLine(parsed.subject, 300) || '(无主题)';
  const text = fitBytes(String(parsed.text || '').replace(/\r\n/g, '\n'), MAX_TEXT);
  let htmlSource = parsed.html || '';
  const headers = (parsed.headers || [])
    .filter((h) => KEEP_HEADERS.indexOf(String(h.key || '').toLowerCase()) >= 0)
    .slice(0, 20)
    .map((h) => [cleanText(h.key, 60), cleanLine(h.value, 800)]);

  const id = 'e' + randomId(18);
  const now = nowSec();
  const snippet = snippetOf(text) || snippetOf(String(parsed.html || '').replace(/<[^>]+>/g, ' '));

  const attachments = (parsed.attachments || []).slice(0, MAX_ATTACH_COUNT);
  const rows = [];
  let total = 0;
  const quotaMb = parseInt(env.USER_MAIL_QUOTA_MB || '500', 10);
  const quota = (Number.isFinite(quotaMb) ? Math.max(1, quotaMb) : 500) * 1024 * 1024;
  const usedRow = await env.DB.prepare(
    'SELECT COALESCE(SUM(size), 0) AS n FROM mail_attachments WHERE user_id = ?',
  ).bind(mailbox.user_id).first();
  let used = usedRow ? (usedRow.n || 0) : 0;
  attachments.forEach((att) => {
    if (used >= quota) return;
    const content = attachmentBase64(att.content);
    const size = Math.floor((content.length * 3) / 4);
    if (!content || size > MAX_ATTACH) return;
    if (total + size > MAX_ATTACH_TOTAL || used + size > quota) return;
    total += size;
    used += size;
    rows.push({
      id: 't' + randomId(17),
      filename: fitBytes(String(att.filename || '附件'), 200),
      mime: cleanText(att.mimeType, 120) || 'application/octet-stream',
      size,
      content,
      contentId: String(att.contentId || '').replace(/^<|>$/g, '').slice(0, 120),
    });
  });

  // 正文里的 cid: 内嵌图 → 换成我们自己的附件地址，收件箱里才看得到图
  if (htmlSource && rows.length) {
    for (const att of rows) {
      if (!att.contentId) continue;
      const cid = att.contentId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const rx = new RegExp('cid:' + cid, 'gi');
      htmlSource = htmlSource.split(rx).join('/api/mail/attachment/' + att.id);
    }
  }
  const html = htmlSource ? await sanitizeHtml(htmlSource) : '';

  // 附件内容只进 R2，D1 只保存元数据和 r2_key
  const storedRows = [];
  for (const att of rows) {
    const key = `at/${mailbox.user_id}/${att.id}`;
    try {
      await env.MEDIA.put(key, base64ToBytes(att.content), {
        httpMetadata: { contentType: att.mime },
        customMetadata: { uploader: mailbox.user_id, scope: 'mail' },
      });
      storedRows.push({ ...att, r2_key: key });
    } catch (e) {
      console.error('[mail] attachment r2', att.filename, e && e.message);
    }
  }

  const stmts = [
    env.DB.prepare(
      `INSERT INTO mails (id, user_id, from_name, from_addr, to_addr, subject, snippet, body_text,
         body_html, headers, attach_count, raw_size, is_read, received_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)`,
    ).bind(
      id, mailbox.user_id, fromName, fromAddr, to, subject, snippet, text,
      html || null, JSON.stringify(headers), storedRows.length, message.rawSize || 0, now,
    ),
  ];
  storedRows.forEach((att) => {
    stmts.push(env.DB.prepare(
      `INSERT INTO mail_attachments (id, mail_id, user_id, filename, mime, size, r2_key, content_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(att.id, id, mailbox.user_id, att.filename, att.mime, att.size, att.r2_key, att.contentId || null));
  });
  stmts.push(env.DB.prepare('UPDATE mailboxes SET unread = unread + 1 WHERE user_id = ?')
    .bind(mailbox.user_id));

  try {
    await env.DB.batch(stmts);
  } catch (e) {
    console.error('[mail] store', e && e.message);
    for (const att of storedRows) {
      try { await env.MEDIA.delete(att.r2_key); } catch { /* 忽略 */ }
    }
    // 降级：只保留摘要，至少让用户看到这封信
    try {
      await env.DB.prepare(
        `INSERT INTO mails (id, user_id, from_name, from_addr, to_addr, subject, snippet, body_text,
           body_html, headers, attach_count, raw_size, is_read, received_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, '[]', 0, ?, 0, ?)`,
      ).bind(id, mailbox.user_id, fromName, fromAddr, to, subject, snippet, text.slice(0, 4000), message.rawSize || 0, now).run();
      await env.DB.prepare('UPDATE mailboxes SET unread = unread + 1 WHERE user_id = ?')
        .bind(mailbox.user_id).run();
    } catch (err) {
      console.error('[mail] fallback', err && err.message);
    }
  }
}
