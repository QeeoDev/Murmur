/**
 * Murmur · 会话：列表、创建（1v1 / 群聊）、成员、置顶/静音/归档
 */
import { add } from './router.js';
import { loadConv, loadMember, isAdminMember } from './common.js';
import { systemMessage } from '../store.js';
import { broadcast } from '../realtime.js';
import { sparkFor, sparkSummaries } from '../spark.js';
import {
  json, fail, nowSec, randomId, cleanText, LIMITS, rateLimit, uniqueNumber, likePattern,
  chunkList, sniffMime,
} from '../lib.js';

const MAX_MEMBERS = LIMITS.maxGroupMembers;

function convPublic(row) {
  return {
    id: row.id,
    number: row.number || '',
    kind: row.kind,
    title: row.title || '',
    avatar: row.avatar_key
      ? '/api/group-avatar/' + row.id + '?v=' + encodeURIComponent(String(row.avatar_key).slice(-10))
      : '',
    ownerId: row.owner_id || '',
    lastSeq: row.last_seq || 0,
    lastPreview: row.last_preview || '',
    lastAt: row.last_at || 0,
    lastSenderId: row.last_sender_id || '',
    lastKind: row.last_kind || '',
    lastSenderName: row.last_sender_name || '',
    createdAt: row.created_at,
    pinned: !!row.pinned,
    muted: !!row.muted,
    archived: !!row.archived,
    lastReadSeq: row.last_read_seq || 0,
    role: row.role || 'member',
    unread: row.unread || 0,
    memberCount: row.member_count || 0,
    muteAll: !!row.mute_all,
    slowMode: row.slow_mode || 0,
    joinMode: row.join_mode || 'free',
    autoApprove: !!row.auto_approve,
    searchable: row.searchable === undefined ? true : !!row.searchable,
    announcement: row.announcement || '',
    peer: null,
  };
}

/** 读取会话列表（含未读数、DM 对方资料、成员数） */
export async function listConversations(env, uid) {
  const res = await env.DB.prepare(
    `SELECT c.*, m.pinned, m.muted, m.archived, m.last_read_seq, m.role,
       (SELECT COUNT(*) FROM messages x
         WHERE x.conversation_id = c.id AND x.seq > m.last_read_seq
           AND x.sender_id != m.user_id AND x.kind != 'system' AND x.revoked_at IS NULL) AS unread,
       (SELECT COUNT(*) FROM members mm WHERE mm.conversation_id = c.id) AS member_count
     FROM members m
     JOIN conversations c ON c.id = m.conversation_id
     WHERE m.user_id = ?
     ORDER BY m.pinned DESC, c.last_at DESC
     LIMIT 200`,
  )
    .bind(uid)
    .all();

  const list = (res.results || []).map(convPublic);
  const dmIds = list.filter((c) => c.kind === 'dm').map((c) => c.id);
  if (dmIds.length) {
    const peerMap = {};
    for (const part of chunkList(dmIds, 90)) {
      const marks = part.map(() => '?').join(',');
      const stmt = env.DB.prepare(
        `SELECT mb.conversation_id, u.id, u.number, u.username, u.display_name, u.avatar_hue, u.avatar_key, u.gender, u.location, u.status_emoji, u.status_text, u.last_seen_at
         FROM members mb JOIN users u ON u.id = mb.user_id
         WHERE mb.conversation_id IN (${marks}) AND mb.user_id != ?`,
      );
      const peers = await stmt.bind(...part, uid).all();
      (peers.results || []).forEach((p) => {
      peerMap[p.conversation_id] = {
        id: p.id,
        number: p.number || '',
        username: p.username,
        displayName: p.display_name,
        avatarHue: p.avatar_hue,
        avatar: p.avatar_key ? '/api/avatar/' + p.id + '?v=' + encodeURIComponent(String(p.avatar_key).slice(-10)) : '',
        gender: p.gender || '',
        location: p.location || '',
        statusEmoji: p.status_emoji || '',
        statusText: p.status_text || '',
        lastSeenAt: p.last_seen_at,
      };
      });
    }
    list.forEach((c) => {
      if (c.kind === 'dm' && peerMap[c.id]) {
        c.peer = peerMap[c.id];
        if (!c.title) c.title = peerMap[c.id].displayName;
      }
    });
    // 私聊火花：只给「今天或昨天双方都聊过」的会话补完整天数，开销很小
    const sparkTargets = list
      .filter((c) => c.kind === 'dm' && c.peer)
      .map((c) => ({ id: c.id, peerId: c.peer.id }));
    if (sparkTargets.length) {
      const sparks = await sparkSummaries(env, sparkTargets, uid).catch(() => ({}));
      list.forEach((c) => {
        if (c.kind === 'dm' && sparks[c.id]) c.spark = sparks[c.id];
      });
    }
  }
  return list;
}

async function convDetail(env, conv, member) {
  const members = await env.DB.prepare(
    `SELECT mb.user_id, mb.role, mb.joined_at, mb.last_read_seq, u.number, u.username, u.display_name, u.avatar_hue, u.avatar_key, u.gender, u.location, u.bio, u.status_emoji, u.status_text, u.last_seen_at
     FROM members mb JOIN users u ON u.id = mb.user_id
     WHERE mb.conversation_id = ?
     ORDER BY CASE mb.role WHEN 'owner' THEN 0 WHEN 'admin' THEN 1 ELSE 2 END, mb.joined_at ASC`,
  )
    .bind(conv.id)
    .all();

  const data = convPublic({ ...conv, pinned: member.pinned, muted: member.muted, archived: member.archived, last_read_seq: member.last_read_seq, role: member.role });
  data.members = (members.results || []).map((m) => ({
    id: m.user_id,
    number: m.number || '',
    username: m.username,
    displayName: m.display_name,
    avatarHue: m.avatar_hue,
    avatar: m.avatar_key ? '/api/avatar/' + m.user_id + '?v=' + encodeURIComponent(String(m.avatar_key).slice(-10)) : '',
    gender: m.gender || '',
    location: m.location || '',
    bio: m.bio || '',
    statusEmoji: m.status_emoji || '',
    statusText: m.status_text || '',
    role: m.role,
    joinedAt: m.joined_at,
    lastReadSeq: m.last_read_seq || 0,
    lastSeenAt: m.last_seen_at,
  }));
  data.memberCount = data.members.length;
  if (conv.kind === 'dm') {
    const peer = data.members.filter((m) => m.id !== member.user_id)[0] || null;
    data.peer = peer;
    if (peer && !data.title) data.title = peer.displayName;
    if (peer) {
      data.spark = await sparkFor(env, conv.id, member.user_id, peer.id).catch(() => null);
    }
  }
  return data;
}

/* -------------------------------- 列表 ---------------------------------- */

add('GET', '/api/conversations', async ({ env, user }) => {
  const list = await listConversations(env, user.id);
  return json({ ok: true, conversations: list });
});

add('POST', '/api/conversations', async ({ request, env, user }) => {
  const rl = await rateLimit(env, `conv:${user.id}`, 20, 3600);
  if (!rl.allowed) return fail('创建过于频繁，请稍后再试', 429);

  const body = await request.json().catch(() => ({}));
  const kind = body.kind === 'group' ? 'group' : 'dm';
  const now = nowSec();

  if (kind === 'dm') {
    const otherId = cleanText(body.userId, 40);
    if (!otherId || otherId === user.id) return fail('请选择要聊天的对象', 400);
    const other = await env.DB.prepare('SELECT * FROM users WHERE id = ? AND disabled = 0').bind(otherId).first();
    if (!other) return fail('用户不存在', 404);

    const dmKey = [user.id, otherId].sort().join('|');
    const exists = await env.DB.prepare('SELECT * FROM conversations WHERE dm_key = ?').bind(dmKey).first();
    if (exists) {
      const list = await listConversations(env, user.id);
      const found = list.find((c) => c.id === exists.id);
      if (found) return json({ ok: true, conversation: found, existed: true });
      return fail('会话读取失败', 500);
    }

    const friend = await env.DB.prepare(
      'SELECT 1 AS x FROM friends WHERE user_id = ? AND friend_id = ?',
    ).bind(user.id, otherId).first();
    if (!friend) return fail('请先添加对方为好友', 403);

    const id = 'c' + randomId(16);
    try {
      await env.DB.batch([
        env.DB.prepare(
          `INSERT INTO conversations (id, kind, title, owner_id, dm_key, last_seq, last_preview, last_at, last_sender_id, created_at)
           VALUES (?, 'dm', '', ?, ?, 0, '', 0, '', ?)`,
        ).bind(id, user.id, dmKey, now),
        env.DB.prepare(
          `INSERT INTO members (conversation_id, user_id, role, joined_at, last_read_seq)
           VALUES (?, ?, 'member', ?, 0), (?, ?, 'member', ?, 0)`,
        ).bind(id, user.id, now, id, otherId, now),
      ]);
    } catch (e) {
      const again = await env.DB.prepare('SELECT * FROM conversations WHERE dm_key = ?').bind(dmKey).first();
      if (!again) return fail('创建会话失败', 500);
      const list = await listConversations(env, user.id);
      const found = list.find((c) => c.id === again.id);
      if (found) return json({ ok: true, conversation: found, existed: true });
      return fail('创建会话失败', 500);
    }

    const conv = await loadConv(env, id);
    const member = await loadMember(env, id, user.id);
    return json({ ok: true, conversation: await convDetail(env, conv, member) });
  }

  // 群聊
  let title = cleanText(body.title, 40);
  let ids = Array.isArray(body.memberIds) ? body.memberIds : [];
  ids = ids.map((v) => cleanText(v, 40)).filter((v) => v && v !== user.id);
  ids = ids.filter((v, i) => ids.indexOf(v) === i).slice(0, MAX_MEMBERS - 1);
  if (!ids.length) return fail('至少邀请一位成员', 400);

  const marks = ids.map(() => '?').join(',');
  const valid = await env.DB.prepare(`SELECT id FROM users WHERE id IN (${marks}) AND disabled = 0`)
    .bind(...ids)
    .all();
  const validIds = (valid.results || []).map((r) => r.id);
  if (!validIds.length) return fail('邀请的成员不存在', 400);

  // 只能拉自己的好友进群，避免任意用户被陌生人批量拉群
  const validMarks = validIds.map(() => '?').join(',');
  const friendRows = await env.DB.prepare(
    `SELECT friend_id FROM friends WHERE user_id = ? AND friend_id IN (${validMarks})`,
  ).bind(user.id, ...validIds).all();
  const friendSet = new Set((friendRows.results || []).map((r) => r.friend_id));
  const memberIds = validIds.filter((id) => friendSet.has(id));
  if (!memberIds.length) return fail('只能邀请好友加入群聊', 403);

  // 没填群名就按「创建人、邀请人（多了加“等”）」自动生成
  if (!title) {
    const names = [user.username || user.display_name || '我'];
    const picked = await env.DB.prepare(
      `SELECT username FROM users WHERE id IN (${memberIds.map(() => '?').join(',')}) ORDER BY rowid LIMIT 1`,
    ).bind(...memberIds).first();
    if (picked && picked.username) names.push(picked.username);
    title = (names.length > 1 && memberIds.length > 1
      ? `${names.slice(0, 2).join('、')}等`
      : names.join('、')).slice(0, 40);
  }

  const id = 'c' + randomId(16);
  const number = await uniqueNumber(env, 'conversations');
  const stmts = [
    env.DB.prepare(
      `INSERT INTO conversations (id, number, kind, title, owner_id, dm_key, last_seq, last_preview, last_at, last_sender_id, created_at)
       VALUES (?, ?, 'group', ?, ?, NULL, 0, '', 0, '', ?)`,
    ).bind(id, number, title, user.id, now),
    env.DB.prepare(
      `INSERT INTO members (conversation_id, user_id, role, joined_at, last_read_seq)
       VALUES (?, ?, 'owner', ?, 0)`,
    ).bind(id, user.id, now),
  ];
  memberIds.forEach((uid) => {
    stmts.push(
      env.DB.prepare(
        `INSERT INTO members (conversation_id, user_id, role, joined_at, last_read_seq)
         VALUES (?, ?, 'member', ?, 0)`,
      ).bind(id, uid, now),
    );
  });
  await env.DB.batch(stmts);

  await systemMessage(env, id, user.id, `${user.display_name} 创建了群聊「${title}」`);

  const conv = await loadConv(env, id);
  const member = await loadMember(env, id, user.id);
  return json({ ok: true, conversation: await convDetail(env, conv, member) });
});

/* -------------------------------- 详情 ---------------------------------- */

add('GET', '/api/conversations/:id', async ({ env, user, params }) => {
  const conv = await loadConv(env, params.id);
  if (!conv) return fail('会话不存在', 404);
  const member = await loadMember(env, conv.id, user.id);
  if (!member) return fail('你不在该会话中', 403);
  return json({ ok: true, conversation: await convDetail(env, conv, member) });
});

/** 单聊火花：发完消息 / 收到消息后轻量刷新，不用重拉整个会话详情 */
add('GET', '/api/conversations/:id/spark', async ({ env, user, params }) => {
  const conv = await loadConv(env, params.id);
  if (!conv) return fail('会话不存在', 404);
  const member = await loadMember(env, conv.id, user.id);
  if (!member) return fail('你不在该会话中', 403);
  if (conv.kind !== 'dm') return json({ ok: true, spark: null });
  const peer = await env.DB.prepare(
    'SELECT user_id FROM members WHERE conversation_id = ? AND user_id != ? LIMIT 1',
  ).bind(conv.id, user.id).first();
  if (!peer) return json({ ok: true, spark: null });
  const spark = await sparkFor(env, conv.id, user.id, peer.user_id);
  return json({ ok: true, spark });
});

add('PATCH', '/api/conversations/:id', async ({ request, env, user, params }) => {
  const conv = await loadConv(env, params.id);
  if (!conv) return fail('会话不存在', 404);
  const member = await loadMember(env, conv.id, user.id);
  if (!member) return fail('你不在该会话中', 403);

  const body = await request.json().catch(() => ({}));
  const convSets = [];
  const convArgs = [];
  const memberSets = [];
  const memberArgs = [];
  const canManage = member.role === 'owner' || member.role === 'admin';

  if (conv.kind === 'group') {
    const wantsGroupSetting = ['title', 'muteAll', 'slowMode', 'joinMode', 'autoApprove', 'searchable', 'announcement']
      .some((k) => body[k] !== undefined);
    if (wantsGroupSetting && !canManage) return fail('只有群主或管理员可以修改群设置', 403);

    if (body.title !== undefined) {
      const title = cleanText(body.title, 40);
      if (!title) return fail('群聊名称不能为空', 400);
      convSets.push('title = ?');
      convArgs.push(title);
    }
    if (body.muteAll !== undefined) {
      convSets.push('mute_all = ?');
      convArgs.push(body.muteAll ? 1 : 0);
    }
    if (body.slowMode !== undefined) {
      const sec = parseInt(body.slowMode, 10) || 0;
      if ([0, 10, 30, 60].indexOf(sec) < 0) return fail('发言限频参数不正确', 400);
      convSets.push('slow_mode = ?');
      convArgs.push(sec);
    }
    if (body.joinMode !== undefined) {
      if (['free', 'approval', 'private'].indexOf(body.joinMode) < 0) return fail('加群方式不正确', 400);
      convSets.push('join_mode = ?');
      convArgs.push(body.joinMode);
    }
    if (body.autoApprove !== undefined) {
      convSets.push('auto_approve = ?');
      convArgs.push(body.autoApprove ? 1 : 0);
    }
    if (body.searchable !== undefined) {
      convSets.push('searchable = ?');
      convArgs.push(body.searchable ? 1 : 0);
    }
    if (body.announcement !== undefined) {
      convSets.push('announcement = ?');
      convArgs.push(cleanText(body.announcement, 300));
    }
  }

  ['pinned', 'muted', 'archived'].forEach((key) => {
    if (body[key] === undefined) return;
    memberSets.push(`${key} = ?`);
    memberArgs.push(body[key] ? 1 : 0);
  });

  if (convSets.length) {
    convArgs.push(conv.id);
    await env.DB.prepare(`UPDATE conversations SET ${convSets.join(', ')} WHERE id = ?`)
      .bind(...convArgs)
      .run();
  }
  if (memberSets.length) {
    memberArgs.push(conv.id, user.id);
    await env.DB.prepare(
      `UPDATE members SET ${memberSets.join(', ')} WHERE conversation_id = ? AND user_id = ?`,
    )
      .bind(...memberArgs)
      .run();
  }

  const freshConv = await loadConv(env, conv.id);
  const fresh = await loadMember(env, conv.id, user.id);
  return json({ ok: true, conversation: await convDetail(env, freshConv, fresh) });
});

/* -------------------------------- 成员 ---------------------------------- */

add('POST', '/api/conversations/:id/members', async ({ request, env, user, params }) => {
  const conv = await loadConv(env, params.id);
  if (!conv) return fail('会话不存在', 404);
  if (conv.kind !== 'group') return fail('1v1 会话不能拉人', 400);
  if (!(await isAdminMember(env, conv.id, user.id))) return fail('只有群主或管理员可以添加成员', 403);

  const body = await request.json().catch(() => ({}));
  let ids = Array.isArray(body.userIds) ? body.userIds : [];
  ids = ids.map((v) => cleanText(v, 40)).filter(Boolean);
  ids = ids.filter((v, i) => ids.indexOf(v) === i);
  if (!ids.length) return fail('请选择成员', 400);

  const countRow = await env.DB.prepare('SELECT COUNT(*) AS n FROM members WHERE conversation_id = ?')
    .bind(conv.id)
    .first();
  const current = countRow && countRow.n ? countRow.n : 0;
  const room = MAX_MEMBERS - current;
  if (room <= 0) return fail(`群成员已达上限（${MAX_MEMBERS} 人）`, 400);
  ids = ids.slice(0, room);

  const marks = ids.map(() => '?').join(',');
  const existing = await env.DB.prepare(
    `SELECT user_id FROM members WHERE conversation_id = ? AND user_id IN (${marks})`,
  )
    .bind(conv.id, ...ids)
    .all();
  const skip = {};
  (existing.results || []).forEach((r) => { skip[r.user_id] = true; });

  const valid = await env.DB.prepare(`SELECT id, display_name FROM users WHERE id IN (${marks}) AND disabled = 0`)
    .bind(...ids)
    .all();
  const candidates = (valid.results || []).filter((r) => !skip[r.id]);
  if (!candidates.length) return fail('选中的用户都已在群里', 400);

  // 只能添加自己的好友，防止任意拉人/骚扰
  const candidateIds = candidates.map((r) => r.id);
  const cMarks = candidateIds.map(() => '?').join(',');
  const friendRows = await env.DB.prepare(
    `SELECT friend_id FROM friends WHERE user_id = ? AND friend_id IN (${cMarks})`,
  ).bind(user.id, ...candidateIds).all();
  const friendSet = new Set((friendRows.results || []).map((r) => r.friend_id));
  const added = candidates.filter((r) => friendSet.has(r.id));
  if (!added.length) return fail('只能邀请好友加入群聊', 403);

  const now = nowSec();
  const stmts = added.map((r) => env.DB.prepare(
    `INSERT OR IGNORE INTO members (conversation_id, user_id, role, joined_at, last_read_seq)
     VALUES (?, ?, 'member', ?, 0)`,
  ).bind(conv.id, r.id, now));
  await env.DB.batch(stmts);

  const names = added.map((r) => r.display_name).join('、');
  await systemMessage(env, conv.id, user.id, `${user.display_name} 邀请 ${names} 加入群聊`);
  await broadcast(env, conv.id, { t: 'members', by: user.id });

  const fresh = await loadMember(env, conv.id, user.id);
  return json({ ok: true, conversation: await convDetail(env, conv, fresh) });
});

add('DELETE', '/api/conversations/:id/members/:userId', async ({ env, user, params }) => {
  const conv = await loadConv(env, params.id);
  if (!conv) return fail('会话不存在', 404);
  if (conv.kind !== 'group') return fail('1v1 会话不能移除成员', 400);

  const targetId = params.userId;
  const target = await loadMember(env, conv.id, targetId);
  if (!target) return fail('该成员不在群里', 404);

  const self = targetId === user.id;
  const meMember = await loadMember(env, conv.id, user.id);
  if (!self && (!meMember || (meMember.role !== 'owner' && meMember.role !== 'admin'))) {
    return fail('只有群主或管理员可以移除成员', 403);
  }
  if (!self && target.role === 'owner') return fail('不能移除群主', 403);
  // 管理员之间互相不能踢：只有群主能移除管理员
  if (!self && target.role === 'admin' && meMember.role !== 'owner') {
    return fail('只有群主可以移除管理员', 403);
  }

  const targetUser = await env.DB.prepare('SELECT display_name FROM users WHERE id = ?').bind(targetId).first();

  await env.DB.prepare('DELETE FROM members WHERE conversation_id = ? AND user_id = ?')
    .bind(conv.id, targetId)
    .run();

  // 群主退群：转让给最早加入的成员；没有成员就解散
  if (target.role === 'owner') {
    const next = await env.DB.prepare(
      `SELECT user_id FROM members WHERE conversation_id = ? ORDER BY joined_at ASC LIMIT 1`,
    )
      .bind(conv.id)
      .first();
    if (next) {
      await env.DB.prepare("UPDATE members SET role = 'owner' WHERE conversation_id = ? AND user_id = ?")
        .bind(conv.id, next.user_id)
        .run();
      await env.DB.prepare('UPDATE conversations SET owner_id = ? WHERE id = ?')
        .bind(next.user_id, conv.id)
        .run();
    } else {
      await env.DB.batch([
        env.DB.prepare('DELETE FROM messages WHERE conversation_id = ?').bind(conv.id),
        env.DB.prepare('DELETE FROM members WHERE conversation_id = ?').bind(conv.id),
        env.DB.prepare('DELETE FROM conversations WHERE id = ?').bind(conv.id),
      ]);
      return json({ ok: true, dissolved: true });
    }
  }

  if (self) {
    await systemMessage(env, conv.id, user.id, `${user.display_name} 退出了群聊`);
  } else {
    await systemMessage(env, conv.id, user.id, `${user.display_name} 将 ${targetUser ? targetUser.display_name : '成员'} 移出了群聊`);
  }
  await broadcast(env, conv.id, { t: 'members', by: user.id });

  return json({ ok: true });
});

/* --------------------------- 群主：管理员 / 转让 / 解散 --------------------------- */

add('PATCH', '/api/conversations/:id/members/:userId', async ({ request, env, user, params }) => {
  const conv = await loadConv(env, params.id);
  if (!conv || conv.kind !== 'group') return fail('群聊不存在', 404);

  const me = await loadMember(env, conv.id, user.id);
  if (!me || me.role !== 'owner') return fail('只有群主可以设置管理员或转让群主', 403);

  const target = await loadMember(env, conv.id, params.userId);
  if (!target) return fail('成员不存在', 404);
  if (target.user_id === user.id) return fail('不能对自己执行该操作', 400);

  const body = await request.json().catch(() => ({}));
  const action = String(body.action || '');

  if (action === 'promote') {
    if (target.role === 'owner') return fail('群主无需设置', 400);
    await env.DB.prepare("UPDATE members SET role = 'admin' WHERE conversation_id = ? AND user_id = ?")
      .bind(conv.id, target.user_id).run();
  } else if (action === 'demote') {
    if (target.role !== 'admin') return fail('该成员不是管理员', 400);
    await env.DB.prepare("UPDATE members SET role = 'member' WHERE conversation_id = ? AND user_id = ?")
      .bind(conv.id, target.user_id).run();
  } else if (action === 'transfer') {
    await env.DB.batch([
      env.DB.prepare("UPDATE members SET role = 'admin' WHERE conversation_id = ? AND user_id = ?")
        .bind(conv.id, user.id),
      env.DB.prepare("UPDATE members SET role = 'owner' WHERE conversation_id = ? AND user_id = ?")
        .bind(conv.id, target.user_id),
      env.DB.prepare('UPDATE conversations SET owner_id = ? WHERE id = ?')
        .bind(target.user_id, conv.id),
    ]);
    await systemMessage(env, conv.id, user.id, `${user.display_name} 把群主转让给了 ${target.display_name || '成员'}`);
  } else {
    return fail('不支持的操作', 400);
  }

  await broadcast(env, conv.id, { t: 'members', by: user.id });
  return json({ ok: true });
});

/* --------------------------------- 群头像 --------------------------------- */

add('POST', '/api/conversations/:id/avatar', async ({ request, env, user, params }) => {
  const conv = await loadConv(env, params.id);
  if (!conv || conv.kind !== 'group') return fail('群聊不存在', 404);
  const member = await loadMember(env, conv.id, user.id);
  if (!member || (member.role !== 'owner' && member.role !== 'admin')) {
    return fail('只有群主或管理员可以修改群头像', 403);
  }
  const rl = await rateLimit(env, `gavatar:${user.id}`, 10, 3600);
  if (!rl.allowed) return fail('群头像更换过于频繁，请稍后再试', 429);

  const form = await request.formData().catch(() => null);
  const file = form && form.get('file');
  if (!file || typeof file === 'string') return fail('请选择群头像图片', 400);
  if (file.size > 2 * 1024 * 1024) return fail('群头像不能超过 2MB', 400);
  if (['image/jpeg', 'image/png', 'image/webp'].indexOf(file.type) < 0) {
    return fail('群头像只支持 JPG / PNG / WebP', 415);
  }
  const head = new Uint8Array(await file.slice(0, 16).arrayBuffer());
  const sniffed = sniffMime(head);
  if (['image/jpeg', 'image/png', 'image/webp'].indexOf(sniffed) < 0) {
    return fail('群头像内容与图片格式不匹配', 415);
  }

  const key = 'g/' + conv.id + '/' + randomId(16);
  try {
    await env.MEDIA.put(key, file.stream(), { httpMetadata: { contentType: sniffed } });
  } catch (e) {
    console.error('[group-avatar] r2', e && e.message);
    return fail('群头像保存失败，请重试', 500);
  }

  const oldKey = conv.avatar_key || '';
  await env.DB.prepare('UPDATE conversations SET avatar_key = ? WHERE id = ?')
    .bind(key, conv.id).run();
  if (oldKey && oldKey.indexOf('g/') === 0 && oldKey !== key) {
    await env.MEDIA.delete(oldKey).catch(() => {});
  }

  await broadcast(env, conv.id, { t: 'members', by: user.id });
  return json({
    ok: true,
    avatar: '/api/group-avatar/' + conv.id + '?v=' + encodeURIComponent(key.slice(-10)),
  });
});

add('DELETE', '/api/conversations/:id', async ({ env, user, params }) => {
  const conv = await loadConv(env, params.id);
  if (!conv || conv.kind !== 'group') return fail('群聊不存在', 404);
  const me = await loadMember(env, conv.id, user.id);
  if (!me || me.role !== 'owner') return fail('只有群主可以解散群聊', 403);

  await env.DB.batch([
    env.DB.prepare('DELETE FROM reactions WHERE message_id IN (SELECT id FROM messages WHERE conversation_id = ?)').bind(conv.id),
    env.DB.prepare('DELETE FROM messages WHERE conversation_id = ?').bind(conv.id),
    env.DB.prepare('DELETE FROM members WHERE conversation_id = ?').bind(conv.id),
    env.DB.prepare('DELETE FROM join_requests WHERE conversation_id = ?').bind(conv.id),
    env.DB.prepare('DELETE FROM conversations WHERE id = ?').bind(conv.id),
  ]);
  await broadcast(env, conv.id, { t: 'dissolved', id: conv.id });
  return json({ ok: true, dissolved: true });
});

/* --------------------------- 搜索群 / 加入群 / 标记未读 --------------------------- */

add('GET', '/api/groups/search', async ({ env, user, url }) => {
  const rl = await rateLimit(env, `gsearch:${user.id}`, 30, 60);
  if (!rl.allowed) return fail('搜索过于频繁，请稍后再试', 429);

  const q = cleanText(url.searchParams.get('q'), 40);
  if (!q) return json({ ok: true, groups: [] });

  // 群号是顺序编号：纯数字至少 3 位且按前缀匹配，避免「1」搜出所有群
  const numeric = /^\d+$/.test(q);
  if (numeric && q.length < 3) return json({ ok: true, groups: [] });
  const like = likePattern(q);
  const numLike = numeric ? q + '%' : like;
  const rows = await env.DB.prepare(
    `SELECT c.id, c.number, c.title, c.created_at,
       (SELECT COUNT(*) FROM members m WHERE m.conversation_id = c.id) AS member_count,
       EXISTS(SELECT 1 FROM members m WHERE m.conversation_id = c.id AND m.user_id = ?) AS joined
     FROM conversations c
     WHERE c.kind = 'group'
       AND (c.searchable = 1 OR EXISTS(SELECT 1 FROM members mm WHERE mm.conversation_id = c.id AND mm.user_id = ?))
       AND (c.title LIKE ? ESCAPE '\\' OR c.number LIKE ? ESCAPE '\\')
     ORDER BY member_count DESC, c.created_at DESC
     LIMIT 20`,
  ).bind(user.id, user.id, like, numLike).all();

  return json({
    ok: true,
    groups: (rows.results || []).map((r) => ({
      id: r.id,
      number: r.number || '',
      title: r.title || '未命名群聊',
      memberCount: r.member_count || 0,
      joined: !!r.joined,
      createdAt: r.created_at,
    })),
  });
});

add('GET', '/api/groups/:id/preview', async ({ env, user, params }) => {
  const c = await env.DB.prepare(
    `SELECT c.id, c.number, c.title, c.avatar_key, c.join_mode,
       (SELECT COUNT(*) FROM members m WHERE m.conversation_id = c.id) AS member_count,
       EXISTS(SELECT 1 FROM members m WHERE m.conversation_id = c.id AND m.user_id = ?) AS joined
     FROM conversations c
     WHERE c.id = ? AND c.kind = 'group'`,
  ).bind(user.id, params.id).first();
  if (!c) return fail('群聊不存在', 404);
  return json({
    ok: true,
    group: {
      id: c.id,
      number: c.number || '',
      title: c.title || '未命名群聊',
      avatar: c.avatar_key
        ? '/api/group-avatar/' + c.id + '?v=' + encodeURIComponent(String(c.avatar_key).slice(-10))
        : '',
      memberCount: c.member_count || 0,
      joinMode: c.join_mode || 'free',
      joined: !!c.joined,
    },
  });
});

add('POST', '/api/conversations/:id/join', async ({ env, user, params }) => {
  const conv = await loadConv(env, params.id);
  if (!conv || conv.kind !== 'group') return fail('群聊不存在', 404);

  const existing = await loadMember(env, conv.id, user.id);
  if (existing) return json({ ok: true, conversation: await convDetail(env, conv, existing) });

  const rl = await rateLimit(env, `join:${user.id}`, 10, 3600);
  if (!rl.allowed) return fail('加入过于频繁，请稍后再试', 429);

  const joinMode = conv.join_mode || 'free';
  if (joinMode === 'private') return fail('该群不允许加入', 403);
  if (joinMode === 'approval' && !conv.auto_approve) {
    await env.DB.prepare(
      `INSERT INTO join_requests (conversation_id, user_id, status, created_at)
       VALUES (?, ?, 'pending', ?)
       ON CONFLICT(conversation_id, user_id) DO UPDATE SET status = 'pending', created_at = excluded.created_at`,
    )
      .bind(conv.id, user.id, nowSec())
      .run();
    return json({ ok: true, pending: true });
  }

  const count = await env.DB.prepare('SELECT COUNT(*) AS n FROM members WHERE conversation_id = ?')
    .bind(conv.id)
    .first();
  if (count && count.n >= MAX_MEMBERS) return fail('群成员已满', 400);

  await env.DB.prepare(
    `INSERT INTO members (conversation_id, user_id, role, joined_at, last_read_seq, muted, pinned, archived)
     VALUES (?, ?, 'member', ?, 0, 0, 0, 0)`,
  )
    .bind(conv.id, user.id, nowSec())
    .run();

  await env.DB.prepare('DELETE FROM join_requests WHERE conversation_id = ? AND user_id = ?')
    .bind(conv.id, user.id)
    .run();

  await systemMessage(env, conv.id, user.id,
    `欢迎 ${user.display_name} 加入「${conv.title || '群聊'}」，新成员入群可查看所有历史消息`);
  await broadcast(env, conv.id, { t: 'members', by: user.id });

  const fresh = await loadMember(env, conv.id, user.id);
  return json({ ok: true, conversation: await convDetail(env, conv, fresh) });
});

add('GET', '/api/conversations/:id/join-requests', async ({ env, user, params }) => {
  const conv = await loadConv(env, params.id);
  if (!conv || conv.kind !== 'group') return fail('群聊不存在', 404);
  if (!(await isAdminMember(env, conv.id, user.id))) return fail('只有群主或管理员可以查看申请', 403);

  const rows = await env.DB.prepare(
    `SELECT j.user_id, j.created_at, u.display_name, u.username, u.number, u.avatar_key
     FROM join_requests j JOIN users u ON u.id = j.user_id
     WHERE j.conversation_id = ? AND j.status = 'pending'
     ORDER BY j.created_at ASC LIMIT 100`,
  )
    .bind(conv.id)
    .all();

  return json({
    ok: true,
    requests: (rows.results || []).map((r) => ({
      id: r.user_id,
      displayName: r.display_name,
      username: r.username,
      number: r.number || '',
      avatar: r.avatar_key ? '/api/avatar/' + r.user_id + '?v=' + encodeURIComponent(String(r.avatar_key).slice(-10)) : '',
      createdAt: r.created_at,
    })),
  });
});

add('POST', '/api/conversations/:id/join-requests/:userId', async ({ request, env, user, params }) => {
  const conv = await loadConv(env, params.id);
  if (!conv || conv.kind !== 'group') return fail('群聊不存在', 404);
  if (!(await isAdminMember(env, conv.id, user.id))) return fail('只有群主或管理员可以审批', 403);

  const body = await request.json().catch(() => ({}));
  const action = body.action === 'approve' ? 'approve' : 'reject';
  const target = await env.DB.prepare(
    `SELECT j.*, u.display_name FROM join_requests j JOIN users u ON u.id = j.user_id
     WHERE j.conversation_id = ? AND j.user_id = ? AND j.status = 'pending'`,
  )
    .bind(conv.id, params.userId)
    .first();
  if (!target) return fail('申请不存在或已处理', 404);

  if (action === 'reject') {
    await env.DB.prepare(
      `UPDATE join_requests SET status = 'rejected' WHERE conversation_id = ? AND user_id = ?`,
    )
      .bind(conv.id, params.userId)
      .run();
    return json({ ok: true });
  }

  const count = await env.DB.prepare('SELECT COUNT(*) AS n FROM members WHERE conversation_id = ?')
    .bind(conv.id)
    .first();
  if (count && count.n >= MAX_MEMBERS) return fail('群成员已满', 400);

  try {
    await env.DB.prepare(
      `INSERT INTO members (conversation_id, user_id, role, joined_at, last_read_seq, muted, pinned, archived)
       VALUES (?, ?, 'member', ?, 0, 0, 0, 0)`,
    )
      .bind(conv.id, params.userId, nowSec())
      .run();
  } catch (e) {
    if (!/UNIQUE/i.test(String(e && e.message))) return fail('加入失败，请重试', 500);
  }
  await env.DB.prepare('DELETE FROM join_requests WHERE conversation_id = ? AND user_id = ?')
    .bind(conv.id, params.userId)
    .run();
  await systemMessage(env, conv.id, user.id,
    `欢迎 ${target.display_name || '新成员'} 加入「${conv.title || '群聊'}」，新成员入群可查看所有历史消息`);
  await broadcast(env, conv.id, { t: 'members', by: user.id });
  return json({ ok: true });
});

add('POST', '/api/conversations/:id/unread', async ({ env, user, params }) => {
  const conv = await loadConv(env, params.id);
  if (!conv) return fail('会话不存在', 404);
  const member = await loadMember(env, conv.id, user.id);
  if (!member) return fail('你不在该会话中', 403);

  // 找到最后一条别人发的消息，把已读位置退到它前面，保证至少有 1 条未读
  const lastIncoming = await env.DB.prepare(
    `SELECT seq FROM messages
     WHERE conversation_id = ? AND sender_id != ? AND kind != 'system'
     ORDER BY seq DESC LIMIT 1`,
  )
    .bind(conv.id, user.id)
    .first();

  if (!lastIncoming) return json({ ok: true, unread: 0 });

  const seq = Math.max(0, lastIncoming.seq - 1);
  await env.DB.prepare(
    'UPDATE members SET last_read_seq = ? WHERE conversation_id = ? AND user_id = ?',
  )
    .bind(seq, conv.id, user.id)
    .run();

  return json({ ok: true, unread: lastIncoming.seq > seq ? 1 : 0 });
});
