/**
 * Murmur · 好友火花
 *
 * 只统计私聊：双方在同一个自然日（东八区）都发过至少一条消息，记为一天；
 * 连续天数从「今天」或「昨天」往回数。今天还没聊完时会保留昨天的连续天数，
 * 只要今天补上一句就不会断（也就是「续火花」）。
 */
import { nowSec, chunkList } from './lib.js';

const SPARK_LOOKBACK = 120;
const DAY_OFFSET = 8 * 3600;

/** 东八区自然日 YYYY-MM-DD */
export function dayKey(ts) {
  const sec = Number(ts) || nowSec();
  return new Date((sec + DAY_OFFSET) * 1000).toISOString().slice(0, 10);
}

function shiftDay(day, delta) {
  const d = new Date(day + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + delta);
  return d.toISOString().slice(0, 10);
}

function dayStartTs(day) {
  return Math.floor(new Date(day + 'T00:00:00+08:00').getTime() / 1000);
}

export function emptySpark() {
  return {
    streak: 0,
    alive: false,
    todayMe: false,
    todayPeer: false,
    todayDone: false,
    atRisk: false,
  };
}

/** 记录某人今天在这个私聊里发过消息（幂等） */
export async function recordChatDay(env, conversationId, userId, ts) {
  if (!conversationId || !userId) return;
  try {
    await env.DB.prepare(
      'INSERT OR IGNORE INTO chat_days (conversation_id, user_id, day, created_at) VALUES (?, ?, ?, ?)',
    ).bind(conversationId, userId, dayKey(ts), nowSec()).run();
  } catch (e) {
    // 火花只是附加功能，写失败不能影响发消息
    console.error('[spark] record', e && e.message);
  }
}

async function readDays(env, conversationId, sinceDay) {
  try {
    const res = await env.DB.prepare(
      'SELECT user_id, day FROM chat_days WHERE conversation_id = ? AND day >= ?',
    ).bind(conversationId, sinceDay).all();
    return res.results || [];
  } catch (e) {
    console.error('[spark] read', e && e.message);
    return [];
  }
}

/** 老会话第一次看火花时，用历史消息补出每天的记录 */
async function backfillDays(env, conversationId, sinceTs) {
  try {
    const res = await env.DB.prepare(
      `SELECT sender_id, date(created_at + 28800, 'unixepoch') AS day, MIN(created_at) AS ts
       FROM messages
       WHERE conversation_id = ? AND kind != 'system' AND revoked_at IS NULL AND created_at >= ?
       GROUP BY sender_id, day`,
    ).bind(conversationId, sinceTs).all();
    const rows = res.results || [];
    if (!rows.length) return false;
    const stmts = rows.map((r) => env.DB.prepare(
      'INSERT OR IGNORE INTO chat_days (conversation_id, user_id, day, created_at) VALUES (?, ?, ?, ?)',
    ).bind(conversationId, r.sender_id, r.day, r.ts || nowSec()));
    for (const part of chunkList(stmts, 50)) {
      await env.DB.batch(part).catch(() => {});
    }
    return true;
  } catch (e) {
    console.error('[spark] backfill', e && e.message);
    return false;
  }
}

/** days: { 'YYYY-MM-DD': { userId: 1 } } */
function computeSpark(days, meId, peerId) {
  const today = dayKey(nowSec());
  const yesterday = shiftDay(today, -1);
  const has = (day, uid) => !!(days[day] && days[day][uid]);
  const both = (day) => has(day, meId) && has(day, peerId);

  const todayDone = both(today);
  let cursor = todayDone ? today : (both(yesterday) ? yesterday : '');
  let streak = 0;
  while (cursor && both(cursor) && streak < SPARK_LOOKBACK) {
    streak++;
    cursor = shiftDay(cursor, -1);
  }
  return {
    streak,
    alive: streak > 0,
    todayMe: has(today, meId),
    todayPeer: has(today, peerId),
    todayDone,
    atRisk: streak > 0 && !todayDone,
  };
}

/** 单聊火花详情：没有 chat_days 时先用历史消息补一次 */
export async function sparkFor(env, conversationId, meId, peerId) {
  if (!conversationId || !meId || !peerId) return emptySpark();
  const today = dayKey(nowSec());
  const since = shiftDay(today, -(SPARK_LOOKBACK - 1));
  let rows = await readDays(env, conversationId, since);
  if (!rows.length) {
    const filled = await backfillDays(env, conversationId, dayStartTs(since));
    if (filled) rows = await readDays(env, conversationId, since);
  }
  const days = {};
  rows.forEach((r) => {
    if (!r || !r.day || !r.user_id) return;
    (days[r.day] = days[r.day] || {})[r.user_id] = 1;
  });
  return computeSpark(days, meId, peerId);
}

/**
 * 会话列表用的火花摘要：
 * 先用最近两天快速筛出「还活着」的私聊，再只为这几条补查完整天数。
 */
export async function sparkSummaries(env, convs, meId) {
  const list = (convs || []).filter((c) => c && c.id && c.peerId);
  const out = {};
  if (!list.length) return out;

  const today = dayKey(nowSec());
  const yesterday = shiftDay(today, -1);
  const recent = {};
  for (const part of chunkList(list, 80)) {
    const marks = part.map(() => '?').join(',');
    const res = await env.DB.prepare(
      `SELECT conversation_id, user_id, day FROM chat_days
       WHERE conversation_id IN (${marks}) AND day >= ?`,
    ).bind(...part.map((c) => c.id), yesterday).all().catch(() => ({ results: [] }));
    (res.results || []).forEach((r) => {
      const box = recent[r.conversation_id] || (recent[r.conversation_id] = {});
      (box[r.day] = box[r.day] || {})[r.user_id] = 1;
    });
  }

  const alive = list.filter((c) => {
    const box = recent[c.id] || {};
    const t = box[today] || {};
    const y = box[yesterday] || {};
    return (t[meId] && t[c.peerId]) || (y[meId] && y[c.peerId]);
  }).slice(0, 60);
  if (!alive.length) return out;

  const since = shiftDay(today, -(SPARK_LOOKBACK - 1));
  const full = {};
  for (const part of chunkList(alive, 60)) {
    const marks = part.map(() => '?').join(',');
    const res = await env.DB.prepare(
      `SELECT conversation_id, user_id, day FROM chat_days
       WHERE conversation_id IN (${marks}) AND day >= ?`,
    ).bind(...part.map((c) => c.id), since).all().catch(() => ({ results: [] }));
    (res.results || []).forEach((r) => {
      const box = full[r.conversation_id] || (full[r.conversation_id] = {});
      (box[r.day] = box[r.day] || {})[r.user_id] = 1;
    });
  }
  alive.forEach((c) => {
    const spark = computeSpark(full[c.id] || {}, meId, c.peerId);
    if (spark.streak > 0) out[c.id] = spark;
  });
  return out;
}
