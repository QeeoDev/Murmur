/**
 * Murmur · 消息存取：写入、联表补全、广播
 */
import { nowSec, randomId, formatPreview, likePattern, chunkList } from './lib.js';
import { broadcast } from './realtime.js';

const MSG_SELECT = `
  SELECT m.*, u.display_name, u.username, u.avatar_hue, u.avatar_key,
         md.name AS media_name, md.mime AS media_mime, md.size AS media_size,
         md.width AS media_width, md.height AS media_height
  FROM messages m
  LEFT JOIN users u ON u.id = m.sender_id
  LEFT JOIN media md ON md.id = m.media_id
`;

function toPublic(row) {
  const revoked = !!row.revoked_at;
  return {
    seq: row.seq,
    id: row.id,
    conversationId: row.conversation_id,
    senderId: row.sender_id,
    kind: row.kind,
    body: revoked ? '' : row.body || '',
    media: !revoked && row.media_id
      ? {
          id: row.media_id,
          name: row.media_name || '文件',
          mime: row.media_mime || 'application/octet-stream',
          size: row.media_size || 0,
          width: row.media_width || 0,
          height: row.media_height || 0,
        }
      : null,
    replyTo: row.reply_to || '',
    clientMsgId: row.client_msg_id || '',
    editedAt: row.edited_at || 0,
    essence: false,
    essenceBy: '',
    createdAt: row.created_at,
    revokedAt: row.revoked_at || 0,
    sender: {
      id: row.sender_id,
      displayName: row.display_name || '已注销用户',
      username: row.username || '',
      avatarHue: row.avatar_hue === undefined || row.avatar_hue === null ? 210 : row.avatar_hue,
      avatar: row.avatar_key ? '/api/avatar/' + row.sender_id + '?v=' + encodeURIComponent(String(row.avatar_key).slice(-10)) : '',
    },
    reactions: [],
  };
}

/** 解析 messages.media_ids（JSON 数组），旧数据/脏数据一律当空 */
export function parseMediaIds(raw) {
  if (!raw) return [];
  try {
    const list = JSON.parse(raw);
    if (!Array.isArray(list)) return [];
    return list.filter((x) => typeof x === 'string' && x);
  } catch {
    return [];
  }
}

/** 批量补全消息（发送者、媒体、多图、表情回应） */
export async function hydrateMessages(env, rows) {
  const source = rows || [];
  const list = source.map(toPublic);
  if (!list.length) return list;

  const ids = list.map((m) => m.id);
  const marks = ids.map(() => '?').join(',');
  let reactRows = [];
  try {
    const stmt = env.DB.prepare(
      `SELECT message_id, user_id, emoji FROM reactions WHERE message_id IN (${marks})`,
    );
    const res = await stmt.bind(...ids).all();
    reactRows = res.results || [];
  } catch {
    reactRows = [];
  }

  const byId = {};
  list.forEach((m) => { byId[m.id] = m; });
  reactRows.forEach((r) => {
    const m = byId[r.message_id];
    if (!m) return;
    m.reactions.push({ emoji: r.emoji, userId: r.user_id });
  });

  // 设为精华：全会话可见，任何人打开会话都能看到标记
  try {
    const res = await env.DB.prepare(
      `SELECT message_id, user_id FROM message_marks
       WHERE kind = 'essence' AND message_id IN (${marks})`,
    ).bind(...ids).all();
    (res.results || []).forEach((r) => {
      const m = byId[r.message_id];
      if (!m) return;
      m.essence = true;
      m.essenceBy = r.user_id;
    });
  } catch (e) {
    // 旧库还没建 message_marks：当作没有精华，不影响聊天
  }

  // 多图消息：media_ids 存完整列表，media 仍指向第一张
  const extraIds = {};
  const wanted = [];
  list.forEach((m, i) => {
    const ids2 = parseMediaIds(source[i] && source[i].media_ids);
    if (ids2.length < 2 || m.revokedAt) return;
    extraIds[m.id] = ids2;
    ids2.forEach((id) => { if (wanted.indexOf(id) < 0) wanted.push(id); });
  });
  if (wanted.length) {
    let mediaRows = [];
    for (const part of chunkList(wanted, 90)) {
      const marks2 = part.map(() => '?').join(',');
      try {
        const res = await env.DB.prepare(
          `SELECT id, name, mime, size, width, height FROM media WHERE id IN (${marks2})`,
        ).bind(...part).all();
        mediaRows = mediaRows.concat(res.results || []);
      } catch (e) {
        console.error('[store] hydrate media', e && e.message);
      }
    }
    const mediaMap = {};
    mediaRows.forEach((r) => {
      mediaMap[r.id] = {
        id: r.id,
        name: r.name || '图片',
        mime: r.mime || 'application/octet-stream',
        size: r.size || 0,
        width: r.width || 0,
        height: r.height || 0,
      };
    });
    Object.keys(extraIds).forEach((mid) => {
      const m = byId[mid];
      const arr = extraIds[mid].map((id) => mediaMap[id]).filter(Boolean);
      if (m && arr.length > 1) m.mediaList = arr;
    });
  }
  return list;
}

/** 写入一条消息、更新会话摘要、广播。返回公开消息对象 */
export async function insertMessage(env, opts) {
  const now = nowSec();
  const clientMsgId = String(opts.clientMsgId || '').slice(0, 64);

  // 幂等：同一个 client_msg_id 重复提交时直接返回原消息
  if (clientMsgId) {
    const old = await env.DB.prepare(
      'SELECT * FROM messages WHERE conversation_id = ? AND client_msg_id = ?',
    ).bind(opts.conversationId, clientMsgId).first();
    if (old) {
      const rows = await env.DB.prepare(`${MSG_SELECT} WHERE m.seq = ?`).bind(old.seq).all();
      const list = await hydrateMessages(env, rows.results);
      return list[0] || null;
    }
  }

  const id = 'm' + randomId(17);
  const extraMedia = Array.isArray(opts.mediaIds) && opts.mediaIds.length > 1
    ? JSON.stringify(opts.mediaIds.slice(0, 9))
    : null;
  const info = await env.DB.prepare(
    `INSERT INTO messages (id, conversation_id, sender_id, kind, body, media_id, media_ids, reply_to, client_msg_id, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(
      id,
      opts.conversationId,
      opts.senderId,
      opts.kind || 'text',
      opts.body || '',
      opts.mediaId || null,
      extraMedia,
      opts.replyTo || null,
      clientMsgId,
      now,
    )
    .run();

  const seq = (info.meta && info.meta.last_row_id) || 0;
  const rows = await env.DB.prepare(`${MSG_SELECT} WHERE m.seq = ?`).bind(seq).all();
  const list = await hydrateMessages(env, rows.results);
  const msg = list[0] || null;

  // 先单调推进 last_seq，再只在当前消息仍是最新时更新摘要，
  // 避免并发写入时旧消息把新消息的摘要/序号覆盖回去。
  await env.DB.batch([
    env.DB.prepare('UPDATE conversations SET last_seq = MAX(last_seq, ?) WHERE id = ?')
      .bind(seq, opts.conversationId),
    env.DB.prepare(
      `UPDATE conversations
       SET last_preview = ?, last_at = ?, last_sender_id = ?, last_kind = ?, last_sender_name = ?
       WHERE id = ? AND last_seq = ?`,
    ).bind(
      formatPreview(opts.kind || 'text', opts.body),
      now,
      opts.senderId,
      opts.kind || 'text',
      msg && msg.sender ? msg.sender.displayName : '',
      opts.conversationId,
      seq,
    ),
  ]);

  if (msg) await broadcast(env, opts.conversationId, { t: 'msg', m: msg });
  return msg;
}

/** 系统消息：居中的灰色提示，不参与未读计数 */
export async function systemMessage(env, conversationId, actorId, text) {
  return insertMessage(env, {
    conversationId,
    senderId: actorId,
    kind: 'system',
    body: text,
  });
}

export async function loadMessages(env, conversationId, { before, after, limit, q, viewerId, type } = {}) {
  const args = [conversationId];
  let where = 'WHERE m.conversation_id = ?';
  // 「删除」只是单方面隐藏：同一条消息对别人照常可见
  if (viewerId) {
    where += ' AND m.id NOT IN (SELECT message_id FROM message_hides WHERE user_id = ?)';
    args.push(viewerId);
  }
  // 聊天记录面板的分类筛选
  if (type && type !== 'all') {
    if (type === 'media') where += " AND m.kind IN ('image', 'video', 'mix')";
    else if (type === 'sticker') where += " AND m.kind = 'sticker'";
    else if (type === 'file') where += " AND m.kind = 'file'";
    else if (type === 'link') where += " AND m.body LIKE '%http%'";
    else if (type === 'voice') where += " AND m.kind = 'voice'";
  }
  if (before) {
    where += ' AND m.seq < ?';
    args.push(before);
  }
  if (after) {
    where += ' AND m.seq > ?';
    args.push(after);
  }
  if (q) {
    where += " AND m.revoked_at IS NULL AND m.body LIKE ? ESCAPE '\\'";
    args.push(likePattern(q));
  }
  const n = Math.min(Math.max(parseInt(limit, 10) || 30, 1), 60);
  // after 用于增量拉取，必须升序取最早的一批，否则高并发时会跳过中间消息
  const order = after ? 'ASC' : 'DESC';
  const sql = `${MSG_SELECT} ${where} ORDER BY m.seq ${order} LIMIT ${n}`;
  const rows = await env.DB.prepare(sql).bind(...args).all();
  const list = await hydrateMessages(env, rows.results);
  return after ? list : list.reverse();
}

export async function messageBySeq(env, seq) {
  const rows = await env.DB.prepare(`${MSG_SELECT} WHERE m.seq = ?`).bind(seq).all();
  const list = await hydrateMessages(env, rows.results);
  return list[0] || null;
}
