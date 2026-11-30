/**
 * Murmur · 消息：拉取、发送、撤回、表情回应、已读、输入中
 */
import { add } from './router.js';
import { loadMember, loadConv } from './common.js';
import { insertMessage, loadMessages, messageBySeq, parseMediaIds } from '../store.js';
import { broadcast } from '../realtime.js';
import { recordChatDay } from '../spark.js';
import {
  json, fail, nowSec, rateLimit, cleanText, cleanMultiline, clamp, EMOJIS, LIMITS, randomId, formatPreview,
} from '../lib.js';

const KINDS = ['text', 'image', 'file', 'video', 'voice', 'sticker', 'contact', 'mix'];

add('GET', '/api/conversations/:id/messages', async ({ env, user, params, url }) => {
  const member = await loadMember(env, params.id, user.id);
  if (!member) return fail('你不在该会话中', 403);

  const before = parseInt(url.searchParams.get('before'), 10) || 0;
  const after = parseInt(url.searchParams.get('after'), 10) || 0;
  const q = cleanText(url.searchParams.get('q'), 60);
  const type = cleanText(url.searchParams.get('type'), 12) || 'all';
  const limit = clamp(parseInt(url.searchParams.get('limit'), 10) || 30, 1, 60);

  const messages = await loadMessages(env, params.id, { before, after, limit, q, type, viewerId: user.id });
  return json({
    ok: true,
    messages,
    hasMore: messages.length >= limit,
  });
});

/** 统一的发言策略：DM 拉黑、群全员禁言、慢速模式 */
async function postDenied(env, conv, member, userId) {
  if (!conv || !member) return { error: '你不在该会话中', status: 403 };
  if (conv.kind === 'dm') {
    const peerRow = await env.DB.prepare(
      'SELECT user_id FROM members WHERE conversation_id = ? AND user_id != ? LIMIT 1',
    ).bind(conv.id, userId).first();
    if (peerRow) {
      const blocked = await env.DB.prepare(
        `SELECT 1 AS x FROM blocks
         WHERE (user_id = ? AND blocked_id = ?) OR (user_id = ? AND blocked_id = ?)`,
      ).bind(userId, peerRow.user_id, peerRow.user_id, userId).first();
      if (blocked) return { error: '你们已互相拉黑，无法发送消息', status: 403 };
    }
  }
  const privileged = member.role === 'owner' || member.role === 'admin';
  if (conv.kind === 'group' && !privileged) {
    if (conv.mute_all) return { error: '全员禁言中，暂时不能发言', status: 403 };
    if (conv.slow_mode > 0) {
      const last = await env.DB.prepare(
        'SELECT created_at FROM messages WHERE conversation_id = ? AND sender_id = ? ORDER BY seq DESC LIMIT 1',
      ).bind(conv.id, userId).first();
      if (last) {
        const wait = conv.slow_mode - (nowSec() - last.created_at);
        if (wait > 0) return { error: '发言过于频繁，请 ' + wait + ' 秒后再试', status: 429 };
      }
    }
  }
  return null;
}

add('POST', '/api/conversations/:id/messages', async ({ request, env, user, params }) => {
  const member = await loadMember(env, params.id, user.id);
  if (!member) return fail('你不在该会话中', 403);

  const body = await request.json().catch(() => ({}));
  const clientMsgId = cleanText(body.clientMsgId, 64);

  // 网络重试的幂等返回：不重复写库，也不消耗限流
  if (clientMsgId) {
    const old = await env.DB.prepare(
      'SELECT seq FROM messages WHERE conversation_id = ? AND client_msg_id = ?',
    ).bind(params.id, clientMsgId).first();
    if (old) {
      const existing = await messageBySeq(env, old.seq);
      return json({ ok: true, message: existing, duplicate: true });
    }
  }

  const conv = await loadConv(env, params.id);
  const denied = await postDenied(env, conv, member, user.id);
  if (denied) return fail(denied.error, denied.status);

  const rl = await rateLimit(env, `msg:${user.id}`, 30, 10);
  if (!rl.allowed) return fail('发送太快了，歇一下再发', 429);

  const kind = KINDS.indexOf(body.kind) >= 0 ? body.kind : 'text';
  let text = cleanMultiline(body.body, LIMITS.maxText);
  let mediaId = null;
  let mediaIds = null;

  if (kind === 'text') {
    if (!text) return fail('消息不能为空', 400);
  } else if (kind === 'sticker') {
    // 内置表情只存表情文本；自定义表情包带一张自己上传的图片
    text = cleanText(body.body, 16);
    const rawId = cleanText(body.mediaId, 40);
    if (rawId) {
      const media = await env.DB.prepare('SELECT * FROM media WHERE id = ?').bind(rawId).first();
      if (!media) return fail('表情图片不存在', 404);
      if (media.uploader_id !== user.id) return fail('只能发送自己的表情包', 403);
      if (!/^image\//.test(media.mime || '')) return fail('表情包必须是图片', 400);
      mediaId = media.id;
    } else if (!text) {
      return fail('表情不能为空', 400);
    }
  } else if (kind === 'contact') {
    let card = null;
    try { card = JSON.parse(text); } catch (e) { card = null; }
    if (!card || !card.id) return fail('名片数据无效', 400);
    text = JSON.stringify({
      id: cleanText(card.id, 40),
      displayName: cleanText(card.displayName, 24),
      username: cleanText(card.username, 32),
      number: cleanText(card.number, 12),
      avatar: /^\/api\/avatar\//.test(String(card.avatar || '')) ? cleanText(card.avatar, 300) : '',
      avatarHue: Math.max(0, Math.min(360, Number(card.avatarHue) || 210)),
    });
  } else if (kind === 'mix') {
    // 混合消息：body 是有序块（文字 / 图片 / 表情）。
    // 图片必须在 mediaIds 里，表情包图片是上传者自己的图片（不属于任何会话）。
    let blocks = null;
    try {
      blocks = JSON.parse(String(body.body || '[]'));
    } catch {
      blocks = null;
    }
    if (!Array.isArray(blocks)) return fail('消息内容无效', 400);

    const declared = [];
    (Array.isArray(body.mediaIds) ? body.mediaIds : []).forEach((raw) => {
      const id = cleanText(raw, 40);
      if (id && declared.indexOf(id) < 0 && declared.length < 9) declared.push(id);
    });
    const single = cleanText(body.mediaId, 40);
    if (single && declared.indexOf(single) < 0 && declared.length < 9) declared.push(single);

    const cleaned = [];
    const imgIds = [];
    const stickerIds = [];
    for (const b of blocks) {
      if (!b || typeof b !== 'object') continue;
      if (b.t === 'img') {
        const id = cleanText(b.id, 40);
        if (declared.indexOf(id) < 0) return fail('图片不属于这条消息', 400);
        if (imgIds.indexOf(id) < 0) imgIds.push(id);
        const last = cleaned[cleaned.length - 1];
        if (!last || last.t !== 'img' || last.id !== id) cleaned.push({ t: 'img', id });
      } else if (b.t === 'sticker') {
        const sid = cleanText(b.id, 40);
        if (sid) {
          if (stickerIds.indexOf(sid) < 0) {
            if (stickerIds.length >= 9) return fail('一次最多 9 个表情', 400);
            stickerIds.push(sid);
          }
          cleaned.push({ t: 'sticker', id: sid });
        } else {
          const emoji = cleanText(b.v, 8);
          if (!emoji) continue;
          cleaned.push({ t: 'sticker', v: emoji });
        }
      } else if (b.t === 'text') {
        const v = cleanMultiline(b.v, 2000);
        if (!v) continue;
        const last = cleaned[cleaned.length - 1];
        if (last && last.t === 'text') last.v = (last.v + '\n' + v).slice(0, 2000);
        else cleaned.push({ t: 'text', v });
      }
      if (cleaned.length >= 30) break;
    }
    if (!cleaned.length) return fail('消息不能为空', 400);

    if (imgIds.length) {
      const marks = imgIds.map(() => '?').join(',');
      const found = await env.DB.prepare(
        `SELECT * FROM media WHERE conversation_id = ? AND id IN (${marks})`,
      ).bind(params.id, ...imgIds).all();
      const byId = {};
      (found.results || []).forEach((row) => { byId[row.id] = row; });
      for (const id of imgIds) {
        const media = byId[id];
        if (!media) return fail('附件不存在或不属于该会话', 404);
        if (media.uploader_id !== user.id) return fail('只能发送自己上传的附件', 403);
        if (!/^image\//.test(media.mime)) return fail('图片类型不匹配', 400);
      }
    }
    if (stickerIds.length) {
      const marks = stickerIds.map(() => '?').join(',');
      const found = await env.DB.prepare(
        `SELECT * FROM media WHERE uploader_id = ? AND id IN (${marks})`,
      ).bind(user.id, ...stickerIds).all();
      const byId = {};
      (found.results || []).forEach((row) => { byId[row.id] = row; });
      for (const id of stickerIds) {
        const media = byId[id];
        if (!media) return fail('表情图片不存在', 404);
        if (!/^image\//.test(media.mime)) return fail('表情包必须是图片', 400);
      }
    }

    text = JSON.stringify(cleaned);
    if (text.length > 8000) return fail('内容太长了', 400);
    mediaIds = imgIds.length > 1 ? imgIds : null;
    mediaId = imgIds[0] || stickerIds[0] || null;
  } else {
    // 多图消息：mediaIds 一次带多张，只有图片支持；其余附件仍然一条一个
    const wanted = [];
    (Array.isArray(body.mediaIds) ? body.mediaIds : []).forEach((raw) => {
      const id = cleanText(raw, 40);
      if (id && wanted.indexOf(id) < 0 && wanted.length < 9) wanted.push(id);
    });

    if (wanted.length > 1) {
      if (kind !== 'image' && kind !== 'mix') return fail('只有图片可以一次发送多张', 400);
      const marks = wanted.map(() => '?').join(',');
      const found = await env.DB.prepare(
        `SELECT * FROM media WHERE conversation_id = ? AND id IN (${marks})`,
      ).bind(params.id, ...wanted).all();
      const byId = {};
      (found.results || []).forEach((row) => { byId[row.id] = row; });
      for (const id of wanted) {
        const media = byId[id];
        if (!media) return fail('附件不存在或不属于该会话', 404);
        if (media.uploader_id !== user.id) return fail('只能发送自己上传的附件', 403);
        if (!/^image\//.test(media.mime)) return fail('图片类型不匹配', 400);
      }
      mediaId = wanted[0];
      mediaIds = wanted;
    } else {
      const media = await env.DB.prepare('SELECT * FROM media WHERE id = ? AND conversation_id = ?')
        .bind(cleanText(wanted[0] || body.mediaId, 40), params.id)
        .first();
      if (!media) return fail('附件不存在或不属于该会话', 404);
      if (media.uploader_id !== user.id) return fail('只能发送自己上传的附件', 403);
      if (kind === 'image' && !/^image\//.test(media.mime)) return fail('图片类型不匹配', 400);
      if (kind === 'video' && !/^video\//.test(media.mime)) return fail('视频类型不匹配', 400);
      if (kind === 'voice' && !/^audio\//.test(media.mime)) return fail('语音类型不匹配', 400);
      mediaId = media.id;
    }
  }

  let replyTo = null;
  if (body.replyTo) {
    const target = await env.DB.prepare('SELECT id FROM messages WHERE id = ? AND conversation_id = ?')
      .bind(cleanText(body.replyTo, 40), params.id)
      .first();
    if (target) replyTo = target.id;
  }

  const message = await insertMessage(env, {
    conversationId: params.id,
    senderId: user.id,
    kind,
    body: text,
    mediaId,
    mediaIds,
    replyTo,
    clientMsgId,
  });

  // 私聊火花：记录今天发过言（系统消息不计）
  if (message && conv && conv.kind === 'dm' && kind !== 'system') {
    await recordChatDay(env, conv.id, user.id, message.createdAt || nowSec());
  }

  await env.DB.prepare(
    'UPDATE members SET last_read_seq = CASE WHEN last_read_seq < ? THEN ? ELSE last_read_seq END WHERE conversation_id = ? AND user_id = ?',
  )
    .bind(message.seq, message.seq, params.id, user.id)
    .run();

  return json({ ok: true, message });
});

add('GET', '/api/conversations/:id/media', async ({ env, user, params, url }) => {
  const member = await loadMember(env, params.id, user.id);
  if (!member) return fail('你不在该会话中', 403);

  const type = cleanText(url.searchParams.get('type'), 12);
  // 多图消息的 media_id 只是第一张，media_ids 里的其余图片也要算进相册
  const rows = await env.DB.prepare(
    `SELECT m.kind, m.created_at, md.id, md.name, md.mime, md.size, md.width, md.height
     FROM messages m
     JOIN media md ON md.conversation_id = m.conversation_id
     WHERE m.conversation_id = ? AND m.revoked_at IS NULL
       AND (md.id = m.media_id OR m.media_ids LIKE '%"' || md.id || '"%')
     ORDER BY m.seq DESC LIMIT 300`,
  ).bind(params.id).all();

  let list = rows.results || [];
  if (type === 'image') list = list.filter((r) => /^image\//.test(r.mime));
  else if (type === 'file') list = list.filter((r) => !/^(image|video|audio)\//.test(r.mime));
  else if (type === 'video') list = list.filter((r) => /^video\//.test(r.mime));
  else if (type === 'voice') list = list.filter((r) => /^audio\//.test(r.mime));

  return json({
    ok: true,
    media: list.map((r) => ({
      id: r.id,
      kind: r.kind,
      name: r.name,
      mime: r.mime,
      size: r.size,
      width: r.width || 0,
      height: r.height || 0,
      createdAt: r.created_at,
    })),
  });
});

add('PATCH', '/api/messages/:id', async ({ request, env, user, params }) => {
  const msg = await env.DB.prepare('SELECT * FROM messages WHERE id = ?').bind(params.id).first();
  if (!msg) return fail('消息不存在', 404);
  const member = await loadMember(env, msg.conversation_id, user.id);
  if (!member) return fail('你不在该会话中', 403);
  if (msg.sender_id !== user.id) return fail('只能编辑自己的消息', 403);
  if (msg.revoked_at) return fail('消息已撤回', 400);
  if (msg.kind !== 'text') {
    // 媒体消息只允许编辑说明文字（caption），不是媒体本身
    if (msg.kind === 'sticker' || msg.kind === 'contact' || msg.kind === 'system' ||
      msg.kind === 'mix' || !msg.media_id) {
      return fail('这种消息不能编辑', 400);
    }
  }

  const body = await request.json().catch(() => ({}));
  const text = cleanMultiline(body.body, LIMITS.maxText);
  if (!text && msg.kind === 'text') return fail('消息不能为空', 400);
  // 媒体消息允许清空说明文字；没变化就不写 edited_at，免得空显示“已编辑”
  if (text === String(msg.body || '')) {
    return json({ ok: true, message: await messageBySeq(env, msg.seq), unchanged: true });
  }

  const now = nowSec();
  await env.DB.prepare('UPDATE messages SET body = ?, edited_at = ? WHERE id = ?')
    .bind(text, now, msg.id).run();
  await env.DB.prepare(
    'UPDATE conversations SET last_preview = ? WHERE id = ? AND last_seq = ?',
  ).bind(formatPreview(msg.kind, text), msg.conversation_id, msg.seq).run();

  const fresh = await messageBySeq(env, msg.seq);
  await broadcast(env, msg.conversation_id, { t: 'edit', id: msg.id, seq: msg.seq, body: text, editedAt: now });
  return json({ ok: true, message: fresh });
});

add('POST', '/api/messages/:id/forward', async ({ request, env, user, params }) => {
  const src = await env.DB.prepare('SELECT * FROM messages WHERE id = ?').bind(params.id).first();
  if (!src || src.revoked_at) return fail('消息不存在或已撤回', 404);
  const fromMember = await loadMember(env, src.conversation_id, user.id);
  if (!fromMember) return fail('你不在原会话中', 403);

  const body = await request.json().catch(() => ({}));
  const targetId = cleanText(body.conversationId, 40);
  const target = await loadMember(env, targetId, user.id);
  if (!target) return fail('你不在目标会话中', 403);
  const targetConv = await loadConv(env, targetId);
  const denied = await postDenied(env, targetConv, target, user.id);
  if (denied) return fail(denied.error, denied.status);

  const rl = await rateLimit(env, `forward:${user.id}`, 30, 60);
  if (!rl.allowed) return fail('转发太频繁，请稍后再试', 429);

  let mediaId = null;
  let mediaIds = null;
  const idMap = {};
  if (src.media_id) {
    const srcIds = parseMediaIds(src.media_ids);
    const list = srcIds.length > 1 ? srcIds : [src.media_id];
    const copied = [];
    for (const sid of list) {
      const md = await env.DB.prepare('SELECT * FROM media WHERE id = ?').bind(sid).first();
      if (!md) {
        if (list.length === 1) return fail('原附件不存在', 404);
        continue;
      }
      const newId = 'f' + randomId(17);
      await env.DB.prepare(
        `INSERT INTO media (id, conversation_id, uploader_id, r2_key, name, mime, size, width, height, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).bind(newId, targetId, user.id, md.r2_key, md.name, md.mime, md.size, md.width, md.height, nowSec()).run();
      copied.push(newId);
      idMap[sid] = newId;
    }
    if (!copied.length) return fail('原附件不存在', 404);
    mediaId = copied[0];
    if (copied.length > 1) mediaIds = copied;
  }

  // 混合消息的文字块里存的是图片 id，转发时要换成复制后的新 id
  let forwardBody = src.body || '';
  if (src.kind === 'mix') {
    try {
      const blocks = JSON.parse(src.body || '[]');
      if (Array.isArray(blocks)) {
        const mapped = [];
        blocks.forEach((b) => {
          if (b && b.t === 'img') {
            const id = idMap[b.id];
            if (id) mapped.push({ t: 'img', id });
          } else if (b && b.t === 'text' && b.v) {
            mapped.push({ t: 'text', v: b.v });
          }
        });
        forwardBody = JSON.stringify(mapped);
      }
    } catch {
      forwardBody = '';
    }
    if (!forwardBody) return fail('消息内容异常', 400);
  }

  const message = await insertMessage(env, {
    conversationId: targetId,
    senderId: user.id,
    kind: src.kind === 'system' ? 'text' : src.kind,
    body: forwardBody,
    mediaId,
    mediaIds,
    replyTo: null,
  });
  if (message && targetConv && targetConv.kind === 'dm' && src.kind !== 'system') {
    await recordChatDay(env, targetId, user.id, message.createdAt || nowSec());
  }
  await env.DB.prepare(
    'UPDATE members SET last_read_seq = CASE WHEN last_read_seq < ? THEN ? ELSE last_read_seq END WHERE conversation_id = ? AND user_id = ?',
  ).bind(message.seq, message.seq, targetId, user.id).run();
  return json({ ok: true, message });
});

/** 撤回后：如果媒体没有被其他消息/朋友圈/转发副本引用，立即删 R2 与 media 行 */
async function purgeMediaIfUnreferenced(env, mediaId, excludeMessageId) {
  const md = await env.DB.prepare('SELECT * FROM media WHERE id = ?').bind(mediaId).first();
  if (!md) return;
  const like = '%"' + mediaId + '"%';
  const ref = await env.DB.prepare(
    `SELECT 1 AS x FROM messages
     WHERE id <> ? AND revoked_at IS NULL
       AND (media_id = ? OR media_ids LIKE ?) LIMIT 1`,
  ).bind(excludeMessageId || '', mediaId, like).first();
  if (ref) return;
  const sameKey = await env.DB.prepare(
    `SELECT 1 AS x FROM media other
     JOIN messages m ON m.revoked_at IS NULL
       AND (m.media_id = other.id OR m.media_ids LIKE '%"' || other.id || '"%')
     WHERE other.r2_key = ? AND other.id <> ? LIMIT 1`,
  ).bind(md.r2_key, md.id).first();
  if (sameKey) return;
  const moment = await env.DB.prepare(
    'SELECT 1 AS x FROM moments WHERE media_ids LIKE ? LIMIT 1',
  ).bind(like).first();
  if (moment) return;
  try {
    await env.MEDIA.delete(md.r2_key);
  } catch (e) {
    console.error('[media] revoke delete r2', e && e.message);
    return;
  }
  await env.DB.prepare('DELETE FROM media WHERE id = ?').bind(md.id).run().catch(() => {});
}

add('POST', '/api/messages/:id/revoke', async ({ env, user, params }) => {
  const msg = await env.DB.prepare('SELECT * FROM messages WHERE id = ?').bind(params.id).first();
  if (!msg) return fail('消息不存在', 404);
  const member = await loadMember(env, msg.conversation_id, user.id);
  if (!member) return fail('你不在该会话中', 403);
  if (msg.revoked_at) return json({ ok: true });

  // 撤回不再限时：自己的消息随时可撤，群主/管理员可以撤任何人的
  const privileged = member.role === 'owner' || member.role === 'admin';
  const mine = msg.sender_id === user.id;
  if (!(privileged || mine)) return fail('只能撤回自己的消息', 403);

  const mediaIds = parseMediaIds(msg.media_ids);
  if (msg.media_id && mediaIds.indexOf(msg.media_id) < 0) mediaIds.unshift(msg.media_id);

  await env.DB.prepare('UPDATE messages SET revoked_at = ?, body = \'\', media_id = NULL, media_ids = NULL WHERE id = ?')
    .bind(nowSec(), msg.id)
    .run();
  await env.DB.prepare(
    "UPDATE conversations SET last_preview = '消息已撤回' WHERE id = ? AND last_seq = ?",
  )
    .bind(msg.conversation_id, msg.seq)
    .run();

  for (const id of mediaIds) {
    await purgeMediaIfUnreferenced(env, id, msg.id);
  }

  await broadcast(env, msg.conversation_id, { t: 'revoke', id: msg.id, seq: msg.seq });
  return json({ ok: true });
});

add('POST', '/api/messages/:id/reactions', async ({ request, env, user, params }) => {
  const msg = await env.DB.prepare('SELECT * FROM messages WHERE id = ?').bind(params.id).first();
  if (!msg) return fail('消息不存在', 404);
  const member = await loadMember(env, msg.conversation_id, user.id);
  if (!member) return fail('你不在该会话中', 403);
  if (msg.revoked_at) return fail('消息已撤回', 400);

  const rl = await rateLimit(env, `react:${user.id}`, 60, 60);
  if (!rl.allowed) return fail('操作太频繁，请稍后再试', 429);

  const body = await request.json().catch(() => ({}));
  const emoji = cleanText(body.emoji, 8);
  if (EMOJIS.indexOf(emoji) < 0) return fail('不支持的表情', 400);

  const del = await env.DB.prepare(
    'DELETE FROM reactions WHERE message_id = ? AND user_id = ? AND emoji = ?',
  )
    .bind(msg.id, user.id, emoji)
    .run();

  let add = 0;
  if (!(del.meta && del.meta.changes)) {
    await env.DB.prepare(
      'INSERT OR IGNORE INTO reactions (message_id, user_id, emoji, created_at) VALUES (?, ?, ?, ?)',
    )
      .bind(msg.id, user.id, emoji, nowSec())
      .run();
    add = 1;
  }

  await broadcast(env, msg.conversation_id, { t: 'react', id: msg.id, u: user.id, e: emoji, add });
  return json({ ok: true, add });
});

/**
 * 单方面删除：只对自己隐藏，不动别人的消息记录。
 * 同一个接口也用于「恢复」：undo=true 时撤销隐藏。
 */
add('POST', '/api/conversations/:id/messages/hide', async ({ request, env, user, params }) => {
  const member = await loadMember(env, params.id, user.id);
  if (!member) return fail('你不在该会话中', 403);

  const body = await request.json().catch(() => ({}));
  const raw = Array.isArray(body.ids) ? body.ids : [];
  const ids = [];
  raw.forEach((v) => {
    const id = cleanText(v, 40);
    if (id && ids.indexOf(id) < 0 && ids.length < 90) ids.push(id);
  });
  if (!ids.length) return fail('没有要删除的消息', 400);

  const marks = ids.map(() => '?').join(',');
  const found = await env.DB.prepare(
    `SELECT id FROM messages WHERE conversation_id = ? AND id IN (${marks})`,
  ).bind(params.id, ...ids).all();
  const valid = (found.results || []).map((r) => r.id);
  if (!valid.length) return json({ ok: true, hidden: 0 });

  const now = nowSec();
  if (body.undo) {
    const q = valid.map(() => '?').join(',');
    await env.DB.prepare(
      `DELETE FROM message_hides WHERE user_id = ? AND message_id IN (${q})`,
    ).bind(user.id, ...valid).run();
    return json({ ok: true, hidden: 0 });
  }

  const stmts = valid.map((id) => env.DB.prepare(
    'INSERT OR IGNORE INTO message_hides (message_id, user_id, created_at) VALUES (?, ?, ?)',
  ).bind(id, user.id, now));
  await env.DB.batch(stmts);
  return json({ ok: true, hidden: valid.length });
});

/** 收藏 / 设为精华：同一个入口，重复调用即取消 */
add('POST', '/api/messages/:id/mark', async ({ request, env, user, params }) => {
  const msg = await env.DB.prepare('SELECT * FROM messages WHERE id = ?').bind(params.id).first();
  if (!msg) return fail('消息不存在', 404);
  const member = await loadMember(env, msg.conversation_id, user.id);
  if (!member) return fail('你不在该会话中', 403);
  if (msg.revoked_at) return fail('消息已撤回', 400);

  const body = await request.json().catch(() => ({}));
  const kind = cleanText(body.kind, 12);
  if (kind !== 'fav' && kind !== 'essence') return fail('未知操作', 400);

  const rl = await rateLimit(env, `mark:${user.id}`, 60, 60);
  if (!rl.allowed) return fail('操作太频繁，请稍后再试', 429);

  // 精华是群聊功能：单聊没有「精华」概念；群聊里只有群主/管理员能改
  if (kind === 'essence') {
    const conv = await loadConv(env, msg.conversation_id);
    if (!conv || conv.kind !== 'group') return fail('只有群聊才能设置精华', 400);
    const privileged = member.role === 'owner' || member.role === 'admin';
    if (!privileged) return fail('只有群主或管理员可以设为精华', 403);
  }

  let on = 0;
  try {
    if (kind === 'essence') {
      // 精华是会话级状态：有人设过就整体取消，避免多人各标一次取消不掉
      const existing = await env.DB.prepare(
        "SELECT user_id FROM message_marks WHERE message_id = ? AND kind = 'essence' LIMIT 1",
      ).bind(msg.id).first();
      if (existing) {
        await env.DB.prepare("DELETE FROM message_marks WHERE message_id = ? AND kind = 'essence'")
          .bind(msg.id).run();
      } else {
        await env.DB.prepare(
          'INSERT OR IGNORE INTO message_marks (message_id, user_id, kind, created_at) VALUES (?, ?, ?, ?)',
        ).bind(msg.id, user.id, kind, nowSec()).run();
        on = 1;
      }
    } else {
      const del = await env.DB.prepare(
        'DELETE FROM message_marks WHERE message_id = ? AND user_id = ? AND kind = ?',
      ).bind(msg.id, user.id, kind).run();
      if (!(del.meta && del.meta.changes)) {
        await env.DB.prepare(
          'INSERT OR IGNORE INTO message_marks (message_id, user_id, kind, created_at) VALUES (?, ?, ?, ?)',
        ).bind(msg.id, user.id, kind, nowSec()).run();
        on = 1;
      }
    }
  } catch (e) {
    console.error('[mark]', e && e.message);
    return fail('收藏功能还没准备好，请稍后再试', 500);
  }

  if (kind === 'essence') {
    await broadcast(env, msg.conversation_id, { t: 'mark', kind, id: msg.id, on, by: user.id });
  }
  return json({ ok: true, on });
});

add('POST', '/api/conversations/:id/read', async ({ request, env, user, params }) => {
  const member = await loadMember(env, params.id, user.id);
  if (!member) return fail('你不在该会话中', 403);

  const body = await request.json().catch(() => ({}));
  const conv = await loadConv(env, params.id);
  const requested = parseInt(body.seq, 10) || 0;
  // 不允许把“已读”标记到未来，避免伪造已读回执
  const seq = conv ? Math.max(0, Math.min(requested, conv.last_seq)) : 0;
  if (!seq) return fail('缺少消息位置', 400);

  await env.DB.prepare(
    'UPDATE members SET last_read_seq = CASE WHEN last_read_seq < ? THEN ? ELSE last_read_seq END WHERE conversation_id = ? AND user_id = ?',
  )
    .bind(seq, seq, params.id, user.id)
    .run();

  await broadcast(env, params.id, { t: 'read', u: user.id, seq }, user.id);
  return json({ ok: true });
});

add('POST', '/api/conversations/:id/typing', async ({ env, user, params }) => {
  const member = await loadMember(env, params.id, user.id);
  if (!member) return fail('你不在该会话中', 403);

  const rl = await rateLimit(env, `typing:${params.id}:${user.id}`, 30, 60);
  if (!rl.allowed) return json({ ok: true, throttled: true });

  await broadcast(env, params.id, { t: 'typing', u: user.id, n: user.display_name }, user.id);
  return json({ ok: true });
});

/**
 * 拍一拍：一条系统消息，广播走普通消息通道。
 * 私聊默认拍对方，群聊用 body.userId 指定拍谁；不传或拍自己就是「拍了拍自己」。
 */
add('POST', '/api/conversations/:id/poke', async ({ request, env, user, params }) => {
  const member = await loadMember(env, params.id, user.id);
  if (!member) return fail('你不在该会话中', 403);
  const conv = await loadConv(env, params.id);
  if (!conv) return fail('会话不存在', 404);

  const rl = await rateLimit(env, `poke:${user.id}`, 20, 60);
  if (!rl.allowed) return fail('拍得太频繁了，歇一下再拍', 429);

  const body = await request.json().catch(() => ({}));
  let targetId = cleanText(body.userId, 40);
  if (!targetId && conv.kind === 'dm') {
    const peer = await env.DB.prepare(
      'SELECT user_id FROM members WHERE conversation_id = ? AND user_id != ? LIMIT 1',
    ).bind(conv.id, user.id).first();
    targetId = peer ? peer.user_id : '';
  }

  let target = null;
  if (targetId && targetId !== user.id) {
    const targetMember = await loadMember(env, conv.id, targetId);
    if (!targetMember) return fail('对方不在这个会话里', 400);
    target = await env.DB.prepare('SELECT id, display_name FROM users WHERE id = ? AND disabled = 0')
      .bind(targetId).first();
    if (!target) return fail('对方账号不可用', 400);
  }

  // 私聊拉黑、群全员禁言等规则和发消息一致
  const denied = await postDenied(env, conv, member, user.id);
  if (denied) return fail(denied.error, denied.status);

  const actor = String(user.display_name || user.username || '有人');
  const text = target
    ? actor + ' 拍了拍 ' + String(target.display_name || '对方')
    : actor + ' 拍了拍自己';

  const message = await insertMessage(env, {
    conversationId: conv.id,
    senderId: user.id,
    kind: 'system',
    body: text,
  });
  if (message && message.seq) {
    await env.DB.prepare(
      'UPDATE members SET last_read_seq = CASE WHEN last_read_seq < ? THEN ? ELSE last_read_seq END WHERE conversation_id = ? AND user_id = ?',
    ).bind(message.seq, message.seq, conv.id, user.id).run();
  }
  return json({ ok: true, message });
});
