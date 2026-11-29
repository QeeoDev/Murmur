/**
 * Murmur · 通用工具：响应、随机、哈希、会话、限流、上传校验
 */

const JSON_CT = 'application/json; charset=utf-8';

export const nowSec = () => Math.floor(Date.now() / 1000);

export const LIMITS = {
  maxText: 4000,
  maxNote: 20000,
  maxUpload: 25 * 1024 * 1024,
  maxGroupMembers: 100,
  revokeWindow: 120,
  dmPerUser: 200,
};

export function json(data, status = 200, extra = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'content-type': JSON_CT,
      'cache-control': 'no-store',
      ...extra,
    },
  });
}

export function fail(message, status = 400, extra = {}) {
  return json({ ok: false, error: message }, status, extra);
}

/* ------------------------------- 随机 / 哈希 ------------------------------- */

/** 邀请码字母表：去掉 0/O/1/I/l 等易混字符 */
const CODE_ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';
const ID_ALPHABET = 'abcdefghijklmnopqrstuvwxyz0123456789';

function randomFrom(alphabet, len) {
  const bytes = crypto.getRandomValues(new Uint8Array(len));
  let out = '';
  for (let i = 0; i < len; i++) out += alphabet[bytes[i] % alphabet.length];
  return out;
}

export const randomCode = (len = 8) => randomFrom(CODE_ALPHABET, len);
export const randomId = (len = 18) => randomFrom(ID_ALPHABET, len);

/** 真正的十六进制随机串：用于 PBKDF2 盐 */
export function randomHex(byteLen = 16) {
  const bytes = crypto.getRandomValues(new Uint8Array(byteLen));
  return bytesToHex(bytes);
}

/** 纯数字编号：首位非 0，默认 9 位 */
export function randomDigits(len = 9) {
  const bytes = crypto.getRandomValues(new Uint8Array(len));
  let out = String(1 + (bytes[0] % 9));
  for (let i = 1; i < len; i++) out += String(bytes[i] % 10);
  return out;
}

/** 为 users / conversations 生成不重复的数字编号 */
export async function uniqueNumber(env, table) {
  for (let i = 0; i < 30; i++) {
    const n = randomDigits(9);
    const row = await env.DB.prepare(`SELECT 1 AS x FROM ${table} WHERE number = ?`).bind(n).first();
    if (!row) return n;
  }
  return randomDigits(10);
}

export const bytesToHex = (buf) =>
  [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');

export const hexToBytes = (hex) =>
  new Uint8Array((hex.match(/.{1,2}/g) || []).map((h) => parseInt(h, 16)));

export async function hmacHex(secret, message) {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  return bytesToHex(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(message)));
}

/** PBKDF2-SHA256，迭代数控制在免费版 CPU 限制内 */
export async function hashPassword(password, saltHex) {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(password),
    'PBKDF2',
    false,
    ['deriveBits'],
  );
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt: hexToBytes(saltHex), iterations: 15000, hash: 'SHA-256' },
    key,
    256,
  );
  return bytesToHex(bits);
}

export function safeEqual(a = '', b = '') {
  const x = String(a);
  const y = String(b);
  if (x.length !== y.length) return false;
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x.charCodeAt(i) ^ y.charCodeAt(i);
  return diff === 0;
}

/* --------------------------------- 会话 ---------------------------------- */

export const SESSION_COOKIE = 'mm_sid';
const SESSION_TTL = 30 * 86400;

function sessionSecret(env) {
  const s = env.SESSION_SECRET ? String(env.SESSION_SECRET) : '';
  return s.length >= 16 ? s : '';
}

/** 解析会话 token；只做结构/过期检查，签名需结合用户因子再校验 */
export function parseSessionToken(token) {
  const parts = String(token || '').split('.');
  if (parts.length !== 3) return null;
  const uid = parts[0];
  const exp = parseInt(parts[1], 10);
  if (!uid || !Number.isFinite(exp) || exp <= nowSec()) return null;
  return { uid, exp, sig: parts[2] };
}

/**
 * factor 传入用户当前 pw_hash：改密/管理员重置后旧会话自动失效。
 */
export async function signSession(env, uid, factor, ttlSec = SESSION_TTL) {
  const secret = sessionSecret(env);
  if (!secret) throw new Error('SESSION_SECRET 未配置');
  const exp = nowSec() + ttlSec;
  const sig = (await hmacHex(secret, `sess:${uid}:${exp}:${String(factor || '')}`)).slice(0, 40);
  return `${uid}.${exp}.${sig}`;
}

/** 校验通过返回 uid，否则返回空串 */
export async function verifySession(env, token, factor) {
  const secret = sessionSecret(env);
  if (!secret || !token) return '';
  const parts = String(token).split('.');
  if (parts.length !== 3) return '';
  const uid = parts[0];
  const exp = parseInt(parts[1], 10);
  if (!uid || !Number.isFinite(exp) || exp <= nowSec()) return '';
  const want = (await hmacHex(secret, `sess:${uid}:${exp}:${String(factor || '')}`)).slice(0, 40);
  return safeEqual(parts[2], want) ? uid : '';
}

export function parseCookies(request) {
  const out = {};
  const raw = request.headers.get('cookie') || '';
  raw.split(';').forEach((pair) => {
    const i = pair.indexOf('=');
    if (i < 0) return;
    const k = pair.slice(0, i).trim();
    if (!k) return;
    try { out[k] = decodeURIComponent(pair.slice(i + 1).trim()); } catch { out[k] = pair.slice(i + 1).trim(); }
  });
  return out;
}

export function serializeCookie(name, value, opts = {}) {
  const parts = [`${name}=${encodeURIComponent(value)}`];
  parts.push(`Path=${opts.path || '/'}`);
  if (opts.maxAge !== undefined) parts.push(`Max-Age=${opts.maxAge}`);
  if (opts.httpOnly !== false) parts.push('HttpOnly');
  if (opts.secure) parts.push('Secure');
  parts.push(`SameSite=${opts.sameSite || 'Lax'}`);
  return parts.join('; ');
}

/* --------------------------------- 限流 ---------------------------------- */

export function clientIp(request) {
  // 只信任 Cloudflare 注入的 cf-connecting-ip，其余头客户端可伪造
  return request.headers.get('cf-connecting-ip') || '0.0.0.0';
}

/**
 * 固定窗口计数器。返回 { allowed, remaining, resetAt }
 */
export async function rateLimit(env, key, limit, windowSec) {
  const now = nowSec();
  const bucket = now - (now % windowSec);
  try {
    const row = await env.DB.prepare(
      `INSERT INTO rate_limits (k, window_start, count) VALUES (?, ?, 1)
       ON CONFLICT(k) DO UPDATE SET
         count = CASE WHEN window_start = ? THEN count + 1 ELSE 1 END,
         window_start = ?
       RETURNING count`,
    )
      .bind(key, bucket, bucket, bucket)
      .first();
    const count = row && row.count ? row.count : 1;
    return { allowed: count <= limit, remaining: Math.max(0, limit - count), resetAt: bucket + windowSec };
  } catch {
    // 限流存储异常时 fail closed
    return { allowed: false, remaining: 0, resetAt: now + 60 };
  }
}

/* ------------------------------- 输入校验 -------------------------------- */

export const clamp = (n, min, max) => Math.min(max, Math.max(min, n));

export function cleanText(v, max = 200) {
  if (typeof v !== 'string') return '';
  return v.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').trim().slice(0, max);
}

/** 单行字段：额外去掉 CR/LF，避免邮件头/主题注入 */
export function cleanLine(v, max = 300) {
  return cleanText(v, max).replace(/[\r\n]+/g, ' ').trim();
}

/** 按 UTF-8 字节截断（LIKE 模式上限 50 字节） */
export function truncateBytes(value, maxBytes) {
  const text = String(value == null ? '' : value);
  const enc = new TextEncoder();
  if (enc.encode(text).length <= maxBytes) return text;
  let out = '';
  let used = 0;
  for (const ch of text) {
    const n = enc.encode(ch).length;
    if (used + n > maxBytes) break;
    out += ch;
    used += n;
  }
  return out;
}

/** 按固定大小切分数组，避免 D1 单条查询超过 100 个绑定参数 */
export function chunkList(list, size = 90) {
  const out = [];
  const src = Array.isArray(list) ? list : [];
  for (let i = 0; i < src.length; i += size) out.push(src.slice(i, i + size));
  return out;
}

export function cleanMultiline(v, max = 4000) {
  if (typeof v !== 'string') return '';
  return v
    .replace(/\r\n/g, '\n')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '')
    .replace(/\n{4,}/g, '\n\n\n')
    .trim()
    .slice(0, max);
}

// 用户名不再用于登录，允许中文、字母、数字与下划线，1-32 个字符
export const USERNAME_RE = /^[\u4e00-\u9fa5A-Za-z0-9_]{1,32}$/;
export const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export function avatarUrl(u) {
  return u && u.avatar_key
    ? '/api/avatar/' + u.id + '?v=' + encodeURIComponent(String(u.avatar_key).slice(-10))
    : '';
}
export const EMOJIS = ['👍', '❤️', '😂', '😮', '😢', '🙏'];

/* ------------------------------ 上传类型校验 ------------------------------ */

const EXT_MIME = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp',
  bmp: 'image/bmp', svg: 'image/svg+xml', ico: 'image/x-icon', avif: 'image/avif', heic: 'image/heic',
  pdf: 'application/pdf', zip: 'application/zip', rar: 'application/vnd.rar',
  '7z': 'application/x-7z-compressed', gz: 'application/gzip', tar: 'application/x-tar',
  apk: 'application/vnd.android.package-archive',
  // 文本 / 代码：这些只按附件下载，不会在页面里当 HTML 渲染
  txt: 'text/plain', log: 'text/plain', md: 'text/markdown', markdown: 'text/markdown',
  csv: 'text/csv', tsv: 'text/tab-separated-values', srt: 'text/plain', vtt: 'text/vtt',
  json: 'application/json', jsonc: 'application/json', map: 'application/json',
  xml: 'application/xml', yml: 'text/yaml', yaml: 'text/yaml', toml: 'text/plain',
  ini: 'text/plain', conf: 'text/plain', env: 'text/plain', properties: 'text/plain',
  html: 'text/html', htm: 'text/html', css: 'text/css', scss: 'text/plain', less: 'text/plain',
  js: 'text/javascript', mjs: 'text/javascript', cjs: 'text/javascript', jsx: 'text/plain',
  ts: 'text/plain', tsx: 'text/plain', vue: 'text/plain', svelte: 'text/plain',
  py: 'text/x-python', java: 'text/x-java', c: 'text/x-c', h: 'text/x-c',
  cpp: 'text/x-c++', cc: 'text/x-c++', hpp: 'text/x-c++', cs: 'text/plain',
  go: 'text/plain', rs: 'text/plain', rb: 'text/plain', php: 'text/plain',
  sh: 'application/x-sh', bash: 'application/x-sh', zsh: 'application/x-sh',
  ps1: 'text/plain', bat: 'text/plain', cmd: 'text/plain',
  sql: 'application/sql', kt: 'text/plain', swift: 'text/plain', lua: 'text/plain', r: 'text/plain',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  ppt: 'application/vnd.ms-powerpoint',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  mp3: 'audio/mpeg', m4a: 'audio/mp4', aac: 'audio/aac', wav: 'audio/wav',
  ogg: 'audio/ogg', oga: 'audio/ogg', opus: 'audio/ogg', flac: 'audio/flac', weba: 'audio/webm',
  mp4: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime', m4v: 'video/mp4',
  avi: 'video/x-msvideo', mkv: 'video/x-matroska', ogv: 'video/ogg',
  woff: 'font/woff', woff2: 'font/woff2', ttf: 'font/ttf', otf: 'font/otf',
};

/** 按前 16 字节魔数判断真实类型；文本类返回 text/plain */
export function sniffMime(bytes) {
  const b = bytes;
  const at = (i) => (b[i] === undefined ? -1 : b[i]);
  if (at(0) === 0x89 && at(1) === 0x50 && at(2) === 0x4e && at(3) === 0x47) return 'image/png';
  if (at(0) === 0xff && at(1) === 0xd8 && at(2) === 0xff) return 'image/jpeg';
  if (at(0) === 0x47 && at(1) === 0x49 && at(2) === 0x46 && at(3) === 0x38) return 'image/gif';
  if (at(0) === 0x52 && at(1) === 0x49 && at(2) === 0x46 && at(3) === 0x46 &&
      at(8) === 0x57 && at(9) === 0x45 && at(10) === 0x42 && at(11) === 0x50) return 'image/webp';
  if (at(0) === 0x25 && at(1) === 0x50 && at(2) === 0x44 && at(3) === 0x46) return 'application/pdf';
  if (at(0) === 0x50 && at(1) === 0x4b && (at(2) === 0x03 || at(2) === 0x05)) return 'application/zip';
  if (at(0) === 0x49 && at(1) === 0x44 && at(2) === 0x33) return 'audio/mpeg';
  if (at(0) === 0x4f && at(1) === 0x67 && at(2) === 0x67 && at(3) === 0x53) return 'audio/ogg';
  if (at(0) === 0x66 && at(1) === 0x74 && at(2) === 0x79 && at(3) === 0x70) return 'video/mp4';
  if (at(4) === 0x66 && at(5) === 0x74 && at(6) === 0x79 && at(7) === 0x70) return 'video/mp4';
  if (at(0) === 0x1a && at(1) === 0x45 && at(2) === 0xdf && at(3) === 0xa3) return 'video/webm';
  return '';
}

export function extOf(name) {
  const s = String(name || '');
  const i = s.lastIndexOf('.');
  return i < 0 ? '' : s.slice(i + 1).toLowerCase();
}

/** 决定最终 mime：魔数优先，扩展名兜底；不限制类型，只保证取值安全 */
export function resolveMime(name, declared, head) {
  const sniffed = sniffMime(head);
  const ext = extOf(name);
  const byExt = EXT_MIME[ext] || '';
  const declaredSafe = safeMime(declared);
  let mime = sniffed || byExt || declaredSafe || 'application/octet-stream';

  // office 文件本质是 zip：扩展名优先于魔数
  if (sniffed === 'application/zip' && byExt && byExt !== 'application/zip') mime = byExt;
  // 浏览器录音默认 audio/webm 或 audio/mp4，扩展名不能强行判成视频
  if (ext === 'webm' && /^audio\//i.test(declaredSafe)) mime = 'audio/webm';
  if (ext === 'mp4' && /^audio\//i.test(declaredSafe)) mime = 'audio/mp4';
  // 文本/代码没有魔数，按扩展名判定
  if (!sniffed && byExt) mime = byExt;
  // 不做类型白名单：任何文件都能分享。只有图片/音视频会内联展示，
  // 其余一律按附件下载（见 isInlineMedia），不会在页面里被当成 HTML 执行。
  return safeMime(mime) || 'application/octet-stream';
}

/** 只接受 `type/subtype` 形式，挡掉带参数/换行的取值，避免污染响应头 */
function safeMime(raw) {
  const v = String(raw || '').split(';')[0].trim().toLowerCase();
  return /^[a-z0-9][a-z0-9.+-]{0,40}\/[a-z0-9][a-z0-9.+-]{0,60}$/.test(v) ? v : '';
}

export function isInlineSafeImage(mime) {
  return /^image\/(png|jpeg|gif|webp)$/i.test(String(mime || ''));
}

export function isInlineMedia(mime) {
  return /^(image\/(png|jpeg|gif|webp)|audio\/|video\/)/i.test(String(mime || ''));
}

/** LIKE 查询转义，避免用户输入的 % 与 _ 被当成通配符；D1 限制模式 50 字节 */
export function likePattern(q) {
  const safe = truncateBytes(String(q || ''), 40);
  return '%' + safe.replace(/[\\%_]/g, '\\$&') + '%';
}

export function formatPreview(kind, body) {
  const text = String(body || '').replace(/\s+/g, ' ').trim();
  // 图片/视频/语音/文件可以附带一段说明文字，摘要里要一起显示
  const withCaption = (base) => (text ? `${base} ${text.slice(0, 60)}` : base);
  if (kind === 'mix') {
    // 混合消息的 body 是有序块：[{t:'text',v}|{t:'img',id}]
    let blocks = [];
    try {
      blocks = JSON.parse(body || '[]');
    } catch {
      blocks = [];
    }
    if (!Array.isArray(blocks)) blocks = [];
    let images = 0;
    let stickers = 0;
    const parts = [];
    blocks.forEach((b) => {
      if (!b) return;
      if (b.t === 'img') images++;
      else if (b.t === 'sticker') stickers++;
      else if (b.t === 'text' && b.v) parts.push(String(b.v).replace(/\s+/g, ' ').trim());
    });
    let base = images ? `[图片${images > 1 ? '×' + images : ''}]` : '';
    if (stickers) base += `[表情${stickers > 1 ? '×' + stickers : ''}]`;
    if (!base) base = '[图文]';
    const caption = parts.join(' ').slice(0, 60);
    return caption ? `${base} ${caption}` : base;
  }
  if (kind === 'image') return withCaption('[图片]');
  if (kind === 'video') return withCaption('[视频]');
  if (kind === 'voice') return withCaption('[语音]');
  if (kind === 'sticker') return '[表情]';
  if (kind === 'file') return withCaption('[文件]');
  if (kind === 'contact') {
    try {
      const card = JSON.parse(body || '{}');
      return '[名片] ' + String(card.displayName || '用户').slice(0, 24);
    } catch {
      return '[名片]';
    }
  }
  if (kind === 'system') return text.slice(0, 60);
  return text.slice(0, 60);
}

export function userPublic(u) {
  if (!u) return null;
  return {
    id: u.id,
    number: u.number || '',
    email: u.email || '',
    username: u.username,
    displayName: u.display_name,
    avatarHue: u.avatar_hue,
    avatar: avatarUrl(u),
    // 朋友圈封面：纯色或图片（二选一，图片优先）
    coverColor: u.cover_color || '',
    coverImage: u.cover_key
      ? '/api/cover/' + u.id + '?v=' + encodeURIComponent(String(u.cover_key).slice(-10))
      : '',
    gender: u.gender || '',
    location: u.location || '',
    bio: u.bio || '',
    birthday: u.birthday || '',
    statusEmoji: u.status_emoji || '',
    statusText: u.status_text || '',
    discoverBy: u.discover_by || 'email,id,username',
    friendPolicy: u.friend_policy || 'verify',
    isAdmin: !!u.is_admin,
    disabled: !!u.disabled,
    createdAt: u.created_at,
    lastSeenAt: u.last_seen_at,
  };
}
