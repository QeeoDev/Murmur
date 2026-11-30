/**
 * Murmur · 邮箱接口：收件箱 / 已发送 / 草稿 / 星标 / 带附件 / 已删除
 * 收信走 Email Routing（src/mail.js），发信走 Brevo HTTPS API（src/brevo.js）。
 */
import { add } from './router.js';
import {
  json, fail, cleanText, cleanLine, likePattern, nowSec, randomId, rateLimit, chunkList,
} from '../lib.js';
import {
  ensureMailbox, mailboxAliases, mailboxDisabled, mailboxDefault, addressList,
  mailDomain, normalizeLocal, addressTaken, claimAddress, releaseAddress,
} from '../mailbox.js';
import { syncMailRoutes } from '../mail-routing.js';
import { sanitizeHtml } from '../mail.js';
import { sendViaBrevo } from '../brevo.js';

const FOLDERS = {
  inbox: "deleted_at = 0 AND direction = 'in'",
  sent: "deleted_at = 0 AND direction = 'out'",
  draft: "deleted_at = 0 AND direction = 'draft'",
  star: "deleted_at = 0 AND starred = 1 AND direction != 'draft'",
  attach: "deleted_at = 0 AND attach_count > 0 AND direction != 'draft'",
  trash: 'deleted_at > 0',
};

/* 发信限制：与 Brevo 免费额度（300/天）相比留出余量 */
const MAX_RCPT = 20;
const MAX_SUBJECT = 300;
const MAX_BODY = 200 * 1024;
const MAX_ATTACH_COUNT = 5;
const MAX_ATTACH_BYTES = 10 * 1024 * 1024;      // 单件 10MB
const MAX_ATTACH_TOTAL = 28 * 1024 * 1024;      // base64 长度（≈21MB 原文件）
const DAY_LIMIT = 50;
const MINUTE_LIMIT = 5;

function listItem(row) {
  return {
    id: row.id,
    fromName: row.from_name || '',
    fromAddr: row.from_addr || '',
    toAddr: row.to_addr || '',
    subject: row.subject || '(无主题)',
    snippet: row.snippet || '',
    attachCount: row.attach_count || 0,
    isRead: !!row.is_read,
    starred: !!row.starred,
    deletedAt: row.deleted_at || 0,
    receivedAt: row.received_at,
    direction: row.direction || 'in',
    status: row.status || '',
  };
}

function unreadCount(env, userId) {  return env.DB.prepare("SELECT COUNT(*) AS n FROM mails WHERE user_id = ? AND is_read = 0 AND deleted_at = 0 AND direction = 'in'")
    .bind(userId).first().then((r) => (r ? r.n : 0));
}

/* ------------------------------ 发信工具 ------------------------------ */

/** 发件人是不是本站邮箱域（内部互发不该提示「外部邮件」） */
function isInternalSender(env, addr) {
  const domain = String(addr || '').split('@')[1] || '';
  return !!domain && domain.toLowerCase() === String(mailDomain(env) || '').toLowerCase();
}

const EMAIL_RE = /^[^\s@,;:<>"'\\]+@[^\s@,;:<>"'\\]+\.[^\s@,;:<>"'\\]{2,}$/;

/** 支持 "张三 <a@b.com>" 或 "a@b.com" */
function addrOf(value) {
  const raw = String(value || '').trim();
  const hit = /<([^>]+)>/.exec(raw);
  const addr = (hit ? hit[1] : raw).trim().toLowerCase();
  if (!addr || addr.length > 120 || !EMAIL_RE.test(addr)) return '';
  return addr;
}

function addrList(value, max) {
  const raw = Array.isArray(value) ? value : String(value || '').split(/[,;\n]/);
  const out = [];
  raw.forEach((x) => {
    const a = addrOf(x);
    if (a && out.indexOf(a) < 0 && out.length < max) out.push(a);
  });
  return out;
}

function snippetOfText(value) {
  return String(value || '').replace(/\s+/g, ' ').trim().slice(0, 160);
}

/** 附件：{name, mime, content(base64)}，限制单件 10MB、合计约 21MB */
function parseAttachments(input) {
  const list = Array.isArray(input) ? input.slice(0, MAX_ATTACH_COUNT) : [];
  const out = [];
  let total = 0;
  for (const raw of list) {
    const name = cleanText(raw && raw.name, 120) || '附件';
    let content = String((raw && raw.content) || '');
    const cut = content.indexOf('base64,');
    if (cut >= 0) content = content.slice(cut + 7);
    content = content.replace(/\s+/g, '');
    if (!content) continue;
    if (!/^[A-Za-z0-9+/]+={0,2}$/.test(content.slice(0, 400))) {
      return { error: '附件「' + name + '」的内容无法识别' };
    }
    const size = Math.floor((content.length * 3) / 4);
    if (size > MAX_ATTACH_BYTES) return { error: '附件「' + name + '」超过 10MB，请压缩后再发' };
    if (total + content.length > MAX_ATTACH_TOTAL) return { error: '附件总大小超过 20MB，请分开发送' };
    total += content.length;
    out.push({
      name,
      mime: cleanText(raw.mime, 120) || 'application/octet-stream',
      content,
      size,
    });
  }
  return { list: out };
}

function base64ToBytes(content) {
  const bin = atob(content);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

function bytesToBase64(bytes) {
  const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let bin = '';
  const chunk = 0x8000;
  for (let i = 0; i < view.length; i += chunk) {
    bin += String.fromCharCode.apply(null, view.subarray(i, i + chunk));
  }
  return btoa(bin);
}

function headerValue(rawHeaders, key) {
  try {
    const list = JSON.parse(rawHeaders || '[]');
    for (const pair of list) {
      if (Array.isArray(pair) && String(pair[0]).toLowerCase() === key) return String(pair[1] || '');
    }
  } catch { /* 忽略 */ }
  return '';
}

async function relatedMail(env, userId, id) {
  const clean = cleanText(id, 40);
  if (!clean) return null;
  return env.DB.prepare('SELECT * FROM mails WHERE id = ? AND user_id = ?').bind(clean, userId).first();
}

function myAddresses(box) {
  const disabled = mailboxDisabled(box);
  return [box.address].concat(mailboxAliases(box))
    .map((a) => String(a || '').toLowerCase())
    .filter((a) => a && disabled.indexOf(a) < 0);
}

/** 把未读数同步到 mailboxes.unread（角标用） */
async function syncUnread(env, userId) {
  // 用子查询一次性写入，避免“先 COUNT 再 UPDATE”与入站邮件的 +1 竞态
  await env.DB.prepare(
    `UPDATE mailboxes SET unread = (
       SELECT COUNT(*) FROM mails
       WHERE user_id = ? AND is_read = 0 AND deleted_at = 0 AND direction = 'in'
     ) WHERE user_id = ?`,
  ).bind(userId, userId).run().catch(() => {});
}

function parseIds(body) {
  const ids = Array.isArray(body.ids) ? body.ids : (body.id ? [body.id] : []);
  const out = [];
  ids.forEach((raw) => {
    const id = cleanText(raw, 40);
    if (id && out.indexOf(id) < 0 && out.length < 100) out.push(id);
  });
  return out;
}

add('GET', '/api/mail/me', async ({ env, user }) => {
  const box = await ensureMailbox(env, user);
  const unread = await unreadCount(env, user.id);
  const list = addressList(box);
  return json({
    ok: true,
    address: box ? box.address : '',
    defaultAddress: box ? mailboxDefault(box) : '',
    addresses: list,
    aliases: mailboxAliases(box),
    domain: mailDomain(env),
    unread,
    canAdd: mailboxAliases(box).length < 1,
  });
});

/** 切换默认邮箱地址 */
add('POST', '/api/mail/default', async ({ request, env, user }) => {
  const box = await ensureMailbox(env, user);
  if (!box) return fail('邮箱不存在', 404);
  const body = await request.json().catch(() => ({}));
  const address = cleanText(body.address, 80).toLowerCase();
  const mine = myAddresses(box);
  if (!address || mine.indexOf(address) < 0) return fail('这不是你的可用邮箱地址', 400);
  await env.DB.prepare('UPDATE mailboxes SET default_address = ? WHERE user_id = ?')
    .bind(address, user.id).run();
  const fresh = await env.DB.prepare('SELECT * FROM mailboxes WHERE user_id = ?').bind(user.id).first();
  return json({ ok: true, defaultAddress: mailboxDefault(fresh), addresses: addressList(fresh) });
});

/** 启用 / 停用邮箱地址（停用后发到这个地址的邮件会被退回） */
add('POST', '/api/mail/addresses/toggle', async ({ request, env, user, ctx }) => {
  const rl = await rateLimit(env, `aliastoggle:${user.id}`, 30, 3600);
  if (!rl.allowed) return fail('操作过于频繁，请稍后再试', 429);
  const box = await ensureMailbox(env, user);
  if (!box) return fail('邮箱不存在', 404);
  const body = await request.json().catch(() => ({}));
  const address = cleanText(body.address, 80).toLowerCase();
  const mine = [box.address].concat(mailboxAliases(box));
  if (!address || mine.indexOf(address) < 0) return fail('这不是你的邮箱地址', 400);
  const enabled = body.enabled !== false;
  const disabled = mailboxDisabled(box).filter((a) => a !== address);
  if (!enabled) disabled.push(address);
  await env.DB.prepare('UPDATE mailboxes SET disabled = ? WHERE user_id = ?')
    .bind(JSON.stringify(disabled), user.id).run();
  if (ctx && ctx.waitUntil) {
    ctx.waitUntil(syncMailRoutes(env).catch((e) => console.error('[mail-routing] toggle', e && e.message)));
  }
  const fresh = await env.DB.prepare('SELECT * FROM mailboxes WHERE user_id = ?').bind(user.id).first();
  return json({ ok: true, addresses: addressList(fresh) });
});

/** 创建英文邮箱地址（自己起名，全局唯一） */
add('POST', '/api/mail/addresses', async ({ request, env, user, ctx }) => {
  const rl = await rateLimit(env, `alias:${user.id}`, 10, 3600);
  if (!rl.allowed) return fail('操作过于频繁，请稍后再试', 429);
  const box = await ensureMailbox(env, user);
  if (!box) return fail('邮箱还没准备好，请稍后重试', 500);
  const body = await request.json().catch(() => ({}));
  const local = normalizeLocal(body.local);
  if (!local) {
    return fail('英文地址只能是 3-24 位字母、数字或 . _ -，至少含一个字母，不能用保留字', 400);
  }
  const aliases = mailboxAliases(box);
  if (aliases.length >= 1) return fail('英文地址只能创建一个，想换请先删除原来的', 400);
  const address = local + '@' + mailDomain(env);
  if (aliases.indexOf(address) >= 0) return fail('这个地址你已经有了', 400);
  if (await addressTaken(env, address, user.id)) return fail('这个地址已经被占用了，换一个吧', 409);
  if (!(await claimAddress(env, address, user.id))) {
    return fail('这个地址已经被占用了，换一个吧', 409);
  }

  aliases.push(address);
  try {
    // 条件更新：并发请求只允许一个成功，避免写入第二个不可见的地址
    const res = await env.DB.prepare(
      "UPDATE mailboxes SET aliases = ? WHERE user_id = ? AND aliases = '[]'",
    ).bind(JSON.stringify(aliases), user.id).run();
    if (!res.meta || !res.meta.changes) {
      await releaseAddress(env, address, user.id);
      return fail('英文地址只能创建一个，想换请先删除原来的', 400);
    }
  } catch (e) {
    await releaseAddress(env, address, user.id);
    return fail('地址保存失败，请稍后重试', 500);
  }
  // 立刻给这个地址建一条收信路由（没配 token 时由 cron 兜底）
  if (ctx && ctx.waitUntil) {
    ctx.waitUntil(syncMailRoutes(env).catch((e) => console.error('[mail-routing] add', e && e.message)));
  }
  const fresh = await env.DB.prepare('SELECT * FROM mailboxes WHERE user_id = ?').bind(user.id).first();
  return json({ ok: true, address, aliases, addresses: addressList(fresh) });
});

/** 删除英文邮箱地址（默认的 ID 地址不能删） */
add('DELETE', '/api/mail/addresses', async ({ request, env, user, ctx }) => {
  const rl = await rateLimit(env, `alias:${user.id}`, 10, 3600);
  if (!rl.allowed) return fail('操作过于频繁，请稍后再试', 429);
  const box = await ensureMailbox(env, user);
  if (!box) return fail('邮箱不存在', 404);
  const body = await request.json().catch(() => ({}));
  const address = cleanText(body.address, 80).toLowerCase();
  if (!address) return fail('请指定要删除的地址', 400);
  if (address === box.address) return fail('默认地址不能删除', 400);
  const aliases = mailboxAliases(box).filter((a) => a !== address);
  const disabled = mailboxDisabled(box).filter((a) => a !== address);
  const def = mailboxDefault(box) === address ? box.address : mailboxDefault(box);
  await env.DB.prepare('UPDATE mailboxes SET aliases = ?, disabled = ?, default_address = ? WHERE user_id = ?')
    .bind(JSON.stringify(aliases), JSON.stringify(disabled), def, user.id).run();
  await releaseAddress(env, address, user.id);
  if (ctx && ctx.waitUntil) {
    ctx.waitUntil(syncMailRoutes(env).catch((e) => console.error('[mail-routing] remove', e && e.message)));
  }
  const fresh = await env.DB.prepare('SELECT * FROM mailboxes WHERE user_id = ?').bind(user.id).first();
  return json({ ok: true, aliases, addresses: addressList(fresh) });
});

/** 各文件夹数量：角标、侧栏计数 */
add('GET', '/api/mail/counts', async ({ env, user }) => {
  await ensureMailbox(env, user);
  const row = await env.DB.prepare(
    `SELECT
       SUM(CASE WHEN deleted_at = 0 AND direction = 'in' THEN 1 ELSE 0 END) AS inbox,
       SUM(CASE WHEN deleted_at = 0 AND direction = 'in' AND is_read = 0 THEN 1 ELSE 0 END) AS unread,
       SUM(CASE WHEN deleted_at = 0 AND direction = 'out' THEN 1 ELSE 0 END) AS sent,
       SUM(CASE WHEN deleted_at = 0 AND direction = 'draft' THEN 1 ELSE 0 END) AS draft,
       SUM(CASE WHEN deleted_at = 0 AND starred = 1 AND direction != 'draft' THEN 1 ELSE 0 END) AS star,
       SUM(CASE WHEN deleted_at = 0 AND attach_count > 0 AND direction != 'draft' THEN 1 ELSE 0 END) AS attach,
       SUM(CASE WHEN deleted_at > 0 THEN 1 ELSE 0 END) AS trash
     FROM mails WHERE user_id = ?`,
  ).bind(user.id).first();
  const r = row || {};
  const counts = {
    inbox: r.inbox || 0,
    unread: r.unread || 0,
    sent: r.sent || 0,
    draft: r.draft || 0,
    star: r.star || 0,
    attach: r.attach || 0,
    trash: r.trash || 0,
  };
  await env.DB.prepare('UPDATE mailboxes SET unread = ? WHERE user_id = ?')
    .bind(counts.unread, user.id).run().catch(() => {});
  return json({ ok: true, counts });
});

add('GET', '/api/mail', async ({ env, user, url }) => {
  await ensureMailbox(env, user);
  const folder = FOLDERS[cleanText(url.searchParams.get('folder'), 12)] ? cleanText(url.searchParams.get('folder'), 12) : 'inbox';
  const limit = Math.min(Math.max(parseInt(url.searchParams.get('limit'), 10) || 40, 1), 80);
  const before = parseInt(url.searchParams.get('before'), 10) || 0;
  const beforeId = cleanText(url.searchParams.get('beforeId'), 40);
  const q = cleanText(url.searchParams.get('q'), 60);

  const args = [user.id];
  let sql = `SELECT * FROM mails WHERE user_id = ? AND ${FOLDERS[folder]}`;
  if (q) {
    sql += " AND (subject LIKE ? ESCAPE '\\' OR from_addr LIKE ? ESCAPE '\\' OR from_name LIKE ? ESCAPE '\\' OR to_addr LIKE ? ESCAPE '\\' OR snippet LIKE ? ESCAPE '\\')";
    const like = likePattern(q);
    args.push(like, like, like, like, like);
  }
  if (before) {
    // 同一秒可能收到多封邮件：用 (received_at, id) 做复合游标，避免翻页丢信 / 重复
    if (beforeId) {
      sql += ' AND (received_at < ? OR (received_at = ? AND id < ?))';
      args.push(before, before, beforeId);
    } else {
      sql += ' AND received_at < ?';
      args.push(before);
    }
  }
  sql += ` ORDER BY received_at DESC, id DESC LIMIT ${limit}`;
  const res = await env.DB.prepare(sql).bind(...args).all();
  const rows = res.results || [];
  return json({ ok: true, mails: rows.map(listItem), hasMore: rows.length >= limit, folder });
});

add('GET', '/api/mail/unread', async ({ env, user }) => {
  return json({ ok: true, unread: await unreadCount(env, user.id) });
});

/** 收件人联想：最近给我发过信的人（按时间倒序，最多 8 个） */
add('GET', '/api/mail/contacts', async ({ env, user, url }) => {
  const q = cleanText(url.searchParams.get('q'), 60).toLowerCase();
  const rows = await env.DB.prepare(
    `SELECT from_addr, from_name, MAX(received_at) AS t FROM mails
      WHERE user_id = ? AND direction = 'in' AND from_addr != ''
      GROUP BY from_addr ORDER BY t DESC LIMIT 200`,
  ).bind(user.id).all().catch(() => ({ results: [] }));
  const out = [];
  for (const r of rows.results || []) {
    const addr = String(r.from_addr || '');
    const name = String(r.from_name || '');
    if (q && addr.toLowerCase().indexOf(q) < 0 && name.toLowerCase().indexOf(q) < 0) continue;
    out.push({ address: addr, name });
    if (out.length >= 8) break;
  }
  return json({ ok: true, contacts: out });
});

add('GET', '/api/mail/:id', async ({ env, user, params, url }) => {
  const row = await env.DB.prepare('SELECT * FROM mails WHERE id = ? AND user_id = ?')
    .bind(params.id, user.id).first();
  if (!row) return fail('邮件不存在', 404);

  // 预览（按方向键上下浏览）不改变已读状态，真正点开才标记已读；已发送/草稿不算未读
  const keep = url.searchParams.get('keep') === '1';
  const inbound = (row.direction || 'in') === 'in';
  if (inbound && !row.is_read && !keep && !row.deleted_at) {
    await env.DB.prepare('UPDATE mails SET is_read = 1 WHERE id = ?').bind(row.id).run();
    row.is_read = 1;
    await syncUnread(env, user.id);
  }

  let attachments = [];
  if (row.attach_count) {
    // 草稿要能接着编辑附件：从 R2 读回 base64；其他方向只给元信息
    const draft = (row.direction || 'in') === 'draft';
    const cols = draft
      ? 'id, filename, mime, size, r2_key, content, content_id' : 'id, filename, mime, size, content_id';
    const att = await env.DB.prepare(
      `SELECT ${cols} FROM mail_attachments WHERE mail_id = ? ORDER BY rowid ASC`,
    ).bind(row.id).all().catch(() => ({ results: [] }));
    const list = att.results || [];
    attachments = draft
      ? await Promise.all(list.map(async (a) => {
        let content = a.content || '';
        if (a.r2_key) {
          const obj = await env.MEDIA.get(a.r2_key).catch(() => null);
          if (obj) content = bytesToBase64(await obj.arrayBuffer());
        }
        return { id: a.id, filename: a.filename, mime: a.mime, size: a.size, content };
      }))
      : list;
  }

  // 老邮件里的 cid: 内嵌图，按附件 content_id 换成可访问的附件地址
  let bodyHtml = row.body_html || '';
  if (bodyHtml && bodyHtml.indexOf('cid:') >= 0 && attachments.length) {
    attachments.forEach((a) => {
      if (!a.content_id) return;
      const cid = String(a.content_id).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      bodyHtml = bodyHtml.split(new RegExp('cid:' + cid, 'gi')).join('/api/mail/attachment/' + a.id);
    });
  }

  return json({
    ok: true,
    mail: {
      id: row.id,
      fromName: row.from_name || '',
      fromAddr: row.from_addr || '',
      toAddr: row.to_addr || '',
      ccAddr: row.cc_addr || (inbound ? headerValue(row.headers, 'cc') : ''),
      bccAddr: row.bcc_addr || '',
      direction: row.direction || 'in',
      status: row.status || '',
      replyToId: row.reply_to_id || '',
      subject: row.subject || '(无主题)',
      bodyText: row.body_text || '',
      bodyHtml,
      receivedAt: row.received_at,
      updatedAt: row.updated_at || 0,
      isRead: !!row.is_read,
      starred: !!row.starred,
      deletedAt: row.deleted_at || 0,
      // 只有真正来自站外的来信才提示「外部邮件」
      external: inbound && !isInternalSender(env, row.from_addr),
      attachments,
    },
  });
});

/** 单封：星标 / 已读状态 */
add('PATCH', '/api/mail/:id', async ({ request, env, user, params }) => {
  const row = await env.DB.prepare('SELECT * FROM mails WHERE id = ? AND user_id = ?')
    .bind(params.id, user.id).first();
  if (!row) return fail('邮件不存在', 404);
  const body = await request.json().catch(() => ({}));
  if (body.starred !== undefined) {
    await env.DB.prepare('UPDATE mails SET starred = ? WHERE id = ?')
      .bind(body.starred ? 1 : 0, row.id).run();
  }
  if (body.isRead !== undefined) {
    await env.DB.prepare('UPDATE mails SET is_read = ? WHERE id = ?')
      .bind(body.isRead ? 1 : 0, row.id).run();
    await syncUnread(env, user.id);
  }
  return json({ ok: true });
});

/** 批量：read / unread / star / unstar / trash / restore / delete */
add('POST', '/api/mail/batch', async ({ request, env, user }) => {
  const body = await request.json().catch(() => ({}));
  const ids = parseIds(body);
  const action = cleanText(body.action, 12);
  if (!ids.length) return fail('请先选择邮件', 400);

  const actions = ['read', 'unread', 'star', 'unstar', 'trash', 'restore', 'delete'];
  if (actions.indexOf(action) < 0) return fail('未知操作', 400);
  const now = Math.floor(Date.now() / 1000);

  for (const part of chunkList(ids, 90)) {
    const marks = part.map(() => '?').join(',');
    if (action === 'read' || action === 'unread') {
      await env.DB.prepare(`UPDATE mails SET is_read = ? WHERE user_id = ? AND id IN (${marks})`)
        .bind(action === 'read' ? 1 : 0, user.id, ...part).run();
    } else if (action === 'star' || action === 'unstar') {
      await env.DB.prepare(`UPDATE mails SET starred = ? WHERE user_id = ? AND id IN (${marks})`)
        .bind(action === 'star' ? 1 : 0, user.id, ...part).run();
    } else if (action === 'trash') {
      await env.DB.prepare(`UPDATE mails SET deleted_at = ?, starred = 0 WHERE user_id = ? AND id IN (${marks}) AND deleted_at = 0`)
        .bind(now, user.id, ...part).run();
    } else if (action === 'restore') {
      await env.DB.prepare(`UPDATE mails SET deleted_at = 0 WHERE user_id = ? AND id IN (${marks})`)
        .bind(user.id, ...part).run();
    } else if (action === 'delete') {
      await deleteMailAttachments(env, user.id, part);
      await env.DB.prepare(`DELETE FROM mails WHERE user_id = ? AND id IN (${marks})`)
        .bind(user.id, ...part).run();
    }
  }
  await syncUnread(env, user.id);
  return json({ ok: true });
});

/** 全部已读（只作用于收件箱里的未读） */
add('POST', '/api/mail/read-all', async ({ env, user }) => {
  await env.DB.prepare("UPDATE mails SET is_read = 1 WHERE user_id = ? AND is_read = 0 AND deleted_at = 0 AND direction = 'in'")
    .bind(user.id).run();
  await syncUnread(env, user.id);
  return json({ ok: true });
});

/* ------------------------------- 发信 ------------------------------- */

function senderNameOf(user, from) {
  return cleanLine(user.display_name || user.username || '', 60) || String(from).split('@')[0];
}

async function uploadAttachments(env, userId, list) {
  const out = [];
  for (const a of list || []) {
    const id = 't' + randomId(17);
    const key = `at/${userId}/${id}`;
    try {
      await env.MEDIA.put(key, base64ToBytes(a.content), {
        httpMetadata: { contentType: a.mime },
        customMetadata: { uploader: userId, scope: 'mail' },
      });
    } catch (e) {
      await deleteAttachmentKeys(env, out.map((x) => x.r2_key));
      throw e;
    }
    out.push({ ...a, id, r2_key: key });
  }
  return out;
}

function attachmentStmts(env, mailId, userId, list) {
  return (list || []).map((a) => env.DB.prepare(
    `INSERT INTO mail_attachments (id, mail_id, user_id, filename, mime, size, r2_key, content_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, NULL)`,
  ).bind(a.id, mailId, userId, a.name, a.mime, a.size, a.r2_key));
}

async function deleteAttachmentKeys(env, keys) {
  for (const key of new Set((keys || []).filter(Boolean))) {
    try { await env.MEDIA.delete(key); } catch (e) {
      console.error('[mail] attachment r2 delete', key, e && e.message);
    }
  }
}

async function oldAttachmentKeys(env, userId, mailId) {
  const rows = await env.DB.prepare(
    'SELECT r2_key FROM mail_attachments WHERE user_id = ? AND mail_id = ? AND r2_key IS NOT NULL',
  ).bind(userId, mailId).all().catch(() => ({ results: [] }));
  return (rows.results || []).map((r) => r.r2_key).filter(Boolean);
}

/** 删除指定邮件的附件：先删元数据，再删 R2 对象，避免留下可见的半删除状态 */
async function deleteMailAttachments(env, userId, mailIds) {
  const keys = [];
  for (const part of chunkList(mailIds || [], 90)) {
    const marks = part.map(() => '?').join(',');
    const rows = await env.DB.prepare(
      `SELECT r2_key FROM mail_attachments WHERE user_id = ? AND mail_id IN (${marks}) AND r2_key IS NOT NULL`,
    ).bind(userId, ...part).all().catch(() => ({ results: [] }));
    (rows.results || []).forEach((r) => { if (r.r2_key) keys.push(r.r2_key); });
    await env.DB.prepare(
      `DELETE FROM mail_attachments WHERE user_id = ? AND mail_id IN (${marks})`,
    ).bind(userId, ...part).run();
  }
  await deleteAttachmentKeys(env, keys);
}

/** 发信 */
add('POST', '/api/mail/send', async ({ request, env, user }) => {
  const box = await ensureMailbox(env, user);
  if (!box) return fail('邮箱还没准备好，请稍后重试', 500);
  const body = await request.json().catch(() => ({}));

  const mine = myAddresses(box);
  const from = addrOf(body.from) || mine[0];
  if (mine.indexOf(from) < 0) return fail('只能用自己的邮箱地址发信', 400);

  const to = addrList(body.to, MAX_RCPT);
  if (!to.length) return fail('请先填写收件人', 400);
  const cc = addrList(body.cc, MAX_RCPT).filter((a) => to.indexOf(a) < 0);
  const bcc = addrList(body.bcc, MAX_RCPT).filter((a) => to.indexOf(a) < 0 && cc.indexOf(a) < 0);
  if (to.length + cc.length + bcc.length > MAX_RCPT) {
    return fail('收件人（含抄送、密送）最多 ' + MAX_RCPT + ' 个', 400);
  }

  const subject = cleanLine(body.subject, MAX_SUBJECT) || '(无主题)';
  const text = String(body.text || '').slice(0, MAX_BODY);
  let html = String(body.html || '').slice(0, MAX_BODY * 2);
  if (html) html = await sanitizeHtml(html);
  if (!text.trim() && !html.trim()) return fail('正文不能为空', 400);

  const att = parseAttachments(body.attachments);
  if (att.error) return fail(att.error, 400);

  const now = nowSec();
  const day = await env.DB.prepare(
    "SELECT COUNT(*) AS n FROM mails WHERE user_id = ? AND direction = 'out' AND received_at > ?",
  ).bind(user.id, now - 86400).first();
  if ((day ? day.n : 0) >= DAY_LIMIT) return fail('今天发信已达 ' + DAY_LIMIT + ' 封上限，请明天再试', 429);
  const minute = await env.DB.prepare(
    "SELECT COUNT(*) AS n FROM mails WHERE user_id = ? AND direction = 'out' AND received_at > ?",
  ).bind(user.id, now - 60).first();
  if ((minute ? minute.n : 0) >= MINUTE_LIMIT) return fail('发得太快了，歇一会儿再试', 429);

  // 全站 Brevo 额度保护：避免单个用户耗尽所有账号的发信额度
  const globalLimitRaw = parseInt(env.GLOBAL_MAIL_DAILY_LIMIT || '280', 10);
  const globalLimit = Number.isFinite(globalLimitRaw) ? Math.max(1, globalLimitRaw) : 280;
  const globalDay = await env.DB.prepare(
    "SELECT COUNT(*) AS n FROM mails WHERE direction = 'out' AND received_at > ?",
  ).bind(now - 86400).first();
  if ((globalDay ? globalDay.n : 0) >= globalLimit) return fail('站点今日发信额度已用完，请明天再试', 429);

  const quotaMb = parseInt(env.USER_MAIL_QUOTA_MB || '500', 10);
  const quota = (Number.isFinite(quotaMb) ? Math.max(1, quotaMb) : 500) * 1024 * 1024;
  const usedRow = await env.DB.prepare(
    'SELECT COALESCE(SUM(size), 0) AS n FROM mail_attachments WHERE user_id = ?',
  ).bind(user.id).first();
  const used = usedRow ? (usedRow.n || 0) : 0;
  const attachSize = att.list.reduce((sum, a) => sum + (a.size || 0), 0);
  if (used + attachSize > quota) return fail('邮箱附件空间已用完，请清理后再发', 413);

  // 回复时带上 In-Reply-To，方便对方客户端把邮件串成会话
  let uploaded = [];
  try {
    uploaded = await uploadAttachments(env, user.id, att.list);
  } catch (e) {
    console.error('[mail] send attachment r2', e && e.message);
    return fail('附件保存失败，请重试', 500);
  }

  // 回复时带上 In-Reply-To，方便对方客户端把邮件串成会话
  const src = await relatedMail(env, user.id, body.replyToId);
  const srcMid = src ? cleanLine(headerValue(src.headers, 'message-id'), 800) : '';
  const headers = {};
  if (srcMid) {
    headers['In-Reply-To'] = srcMid;
    headers['References'] = srcMid;
  }

  const name = senderNameOf(user, from);
  const sent = await sendViaBrevo(env, {
    from: { email: from, name },
    to: to.map((email) => ({ email })),
    cc: cc.map((email) => ({ email })),
    bcc: bcc.map((email) => ({ email })),
    replyTo: { email: from, name },
    subject,
    text,
    html,
    attachments: uploaded.map((a) => ({ name: a.name, content: a.content })),
    headers,
  });
  if (!sent.ok) {
    await deleteAttachmentKeys(env, uploaded.map((a) => a.r2_key));
    return fail(sent.error || '发送失败，请稍后再试', 502);
  }

  const id = 'o' + randomId(18);
  const snippet = snippetOfText(text) || snippetOfText(html.replace(/<[^>]+>/g, ' '));
  // 客户端历史上只传 id；draftId 才是明确语义，两个都接受，避免发完信草稿还在
  const draftId = cleanText(body.draftId || body.id, 40);
  const stmts = [
    env.DB.prepare(
      `INSERT INTO mails (id, user_id, from_name, from_addr, to_addr, subject, snippet, body_text,
         body_html, headers, attach_count, raw_size, is_read, starred, deleted_at, received_at,
         direction, status, cc_addr, bcc_addr, reply_to_id, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 0, 0, ?, 'out', 'sent', ?, ?, ?, ?)`,
    ).bind(
      id, user.id, name, from, to.concat(cc, bcc).join(', '), subject, snippet, text,
      html || null, JSON.stringify(sent.messageId ? [['message-id', sent.messageId]] : []),
      uploaded.length, text.length + html.length, now, cc.join(', '), bcc.join(', '),
      src ? src.id : '', now,
    ),
  ];
  attachmentStmts(env, id, user.id, uploaded).forEach((s) => stmts.push(s));
  if (draftId) {
    stmts.push(env.DB.prepare("DELETE FROM mails WHERE id = ? AND user_id = ? AND direction = 'draft'").bind(draftId, user.id));
  }
  try {
    await env.DB.batch(stmts);
  } catch (e) {
    await deleteAttachmentKeys(env, uploaded.map((a) => a.r2_key));
    throw e;
  }
  if (draftId) {
    await deleteMailAttachments(env, user.id, [draftId]);
  }

  return json({ ok: true, id, messageId: sent.messageId });
});

/** 存草稿（有 id 就更新，没有就新建） */
add('POST', '/api/mail/drafts', async ({ request, env, user }) => {
  const box = await ensureMailbox(env, user);
  if (!box) return fail('邮箱还没准备好，请稍后重试', 500);
  const body = await request.json().catch(() => ({}));

  const mine = myAddresses(box);
  const from = addrOf(body.from) || mine[0];
  if (mine.indexOf(from) < 0) return fail('发件地址不合法', 400);

  const to = addrList(body.to, 40);
  const cc = addrList(body.cc, 40).filter((a) => to.indexOf(a) < 0);
  const bcc = addrList(body.bcc, 40).filter((a) => to.indexOf(a) < 0 && cc.indexOf(a) < 0);
  const rawSubject = cleanLine(body.subject, MAX_SUBJECT);
  const text = String(body.text || '').slice(0, MAX_BODY);
  let html = String(body.html || '').slice(0, MAX_BODY * 2);
  if (html) html = await sanitizeHtml(html);

  const att = parseAttachments(body.attachments);
  if (att.error) return fail(att.error, 400);

  const quotaMb = parseInt(env.USER_MAIL_QUOTA_MB || '500', 10);
  const quota = (Number.isFinite(quotaMb) ? Math.max(1, quotaMb) : 500) * 1024 * 1024;
  const usedRow = await env.DB.prepare(
    'SELECT COALESCE(SUM(size), 0) AS n FROM mail_attachments WHERE user_id = ?',
  ).bind(user.id).first();
  const attachSize = att.list.reduce((sum, a) => sum + (a.size || 0), 0);
  if ((usedRow ? (usedRow.n || 0) : 0) + attachSize > quota) {
    return fail('邮箱附件空间已用完，请清理后再保存', 413);
  }

  // 什么都不填就别落库，免得点一下「写信」就多一条空草稿
  if (!to.length && !cc.length && !bcc.length && !rawSubject && !text.trim() && !html.trim() && !att.list.length) {
    return json({ ok: true, id: cleanText(body.id, 40), empty: true });
  }

  const now = nowSec();
  const name = senderNameOf(user, from);
  const snippet = snippetOfText(text) || snippetOfText(html.replace(/<[^>]+>/g, ' '));
  let id = cleanText(body.id, 40);
  let existing = null;
  if (id) {
    existing = await env.DB.prepare("SELECT id FROM mails WHERE id = ? AND user_id = ? AND direction = 'draft'")
      .bind(id, user.id).first();
  }
  if (!existing) id = 'd' + randomId(17);

  const oldKeys = existing ? await oldAttachmentKeys(env, user.id, id) : [];
  let uploaded = [];
  try {
    uploaded = await uploadAttachments(env, user.id, att.list);
  } catch (e) {
    console.error('[mail] draft attachment r2', e && e.message);
    return fail('附件保存失败，请重试', 500);
  }

  const stmts = [];
  if (existing) {
    stmts.push(env.DB.prepare(
      `UPDATE mails SET from_name = ?, from_addr = ?, to_addr = ?, cc_addr = ?, bcc_addr = ?,
         subject = ?, snippet = ?, body_text = ?, body_html = ?, attach_count = ?,
         reply_to_id = ?, received_at = ?, updated_at = ? WHERE id = ? AND user_id = ?`,
    ).bind(
      name, from, to.concat(cc, bcc).join(', '), cc.join(', '), bcc.join(', '),
      rawSubject, snippet, text, html || null, uploaded.length,
      cleanText(body.replyToId, 40), now, now, id, user.id,
    ));
    stmts.push(env.DB.prepare('DELETE FROM mail_attachments WHERE mail_id = ? AND user_id = ?').bind(id, user.id));
  } else {
    stmts.push(env.DB.prepare(
      `INSERT INTO mails (id, user_id, from_name, from_addr, to_addr, subject, snippet, body_text,
         body_html, headers, attach_count, raw_size, is_read, starred, deleted_at, received_at,
         direction, status, cc_addr, bcc_addr, reply_to_id, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, '[]', ?, 0, 1, 0, 0, ?, 'draft', '', ?, ?, ?, ?)`,
    ).bind(
      id, user.id, name, from, to.concat(cc, bcc).join(', '), rawSubject, snippet, text,
      html || null, uploaded.length, now, cc.join(', '), bcc.join(', '), cleanText(body.replyToId, 40), now,
    ));
  }
  attachmentStmts(env, id, user.id, uploaded).forEach((s) => stmts.push(s));
  try {
    await env.DB.batch(stmts);
  } catch (e) {
    await deleteAttachmentKeys(env, uploaded.map((a) => a.r2_key));
    throw e;
  }
  await deleteAttachmentKeys(env, oldKeys);
  return json({ ok: true, id, updatedAt: now });
});

/** 丢弃草稿（真删） */
add('DELETE', '/api/mail/drafts/:id', async ({ env, user, params }) => {
  const row = await env.DB.prepare("SELECT id FROM mails WHERE id = ? AND user_id = ? AND direction = 'draft'")
    .bind(params.id, user.id).first();
  if (!row) return json({ ok: true });
  await deleteMailAttachments(env, user.id, [row.id]);
  await env.DB.prepare('DELETE FROM mails WHERE id = ? AND user_id = ?').bind(row.id, user.id).run();
  return json({ ok: true });
});

/** 删除：默认进已删除（软删），hard=1 或在已删除里删除才是真删 */
add('DELETE', '/api/mail/:id', async ({ env, user, params, url }) => {
  const row = await env.DB.prepare('SELECT * FROM mails WHERE id = ? AND user_id = ?')
    .bind(params.id, user.id).first();
  if (!row) return fail('邮件不存在', 404);
  const hard = url.searchParams.get('hard') === '1' || row.deleted_at > 0;
  if (hard) {
    await deleteMailAttachments(env, user.id, [row.id]);
    await env.DB.prepare('DELETE FROM mails WHERE id = ?').bind(row.id).run();
  } else {
    await env.DB.prepare('UPDATE mails SET deleted_at = ?, starred = 0 WHERE id = ?')
      .bind(Math.floor(Date.now() / 1000), row.id).run();
  }
  await syncUnread(env, user.id);
  return json({ ok: true, hard });
});

add('GET', '/api/mail/attachment/:id', async ({ env, user, params }) => {
  const row = await env.DB.prepare('SELECT * FROM mail_attachments WHERE id = ? AND user_id = ?')
    .bind(params.id, user.id).first();
  if (!row || (!row.r2_key && !row.content)) return fail('附件不存在', 404);

  const mime = String(row.mime || 'application/octet-stream');
  const inline = /^image\/(png|jpeg|gif|webp)$/i.test(mime);
  const headers = new Headers();
  headers.set('content-type', inline ? mime : 'application/octet-stream');
  headers.set('x-content-type-options', 'nosniff');
  headers.set('content-security-policy', "default-src 'none'; sandbox");
  headers.set('content-disposition',
    `${inline ? 'attachment' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(row.filename || 'attachment')}`);

  if (row.r2_key) {
    const obj = await env.MEDIA.get(row.r2_key).catch(() => null);
    if (!obj) return fail('附件不存在', 404);
    headers.set('content-length', String(row.size || obj.size || 0));
    return new Response(obj.body, { status: 200, headers });
  }

  // 兼容极老的 D1 base64 附件；新附件只写 R2
  let bytes;
  try {
    const bin = atob(row.content);
    bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  } catch {
    return fail('附件已损坏', 500);
  }
  headers.set('content-length', String(bytes.length));
  return new Response(bytes, { status: 200, headers });
});
