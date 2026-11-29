/**
 * Murmur · 邮箱地址
 * 每个用户一个数字 ID 地址（默认，不能删）＋ 最多一个自己创建的英文地址。
 * 两个地址都能单独启用 / 禁用，也可以切换默认地址。
 * 只收信，不发信。
 */
import { nowSec, chunkList } from './lib.js';

export function mailDomain(env) {
  return String((env && env.MAIL_DOMAIN) || 'mail.example.com').toLowerCase();
}

const RESERVED = [
  'admin', 'administrator', 'postmaster', 'hostmaster', 'webmaster', 'root', 'mail',
  'mailer-daemon', 'noreply', 'no-reply', 'support', 'help', 'service', 'system',
  'security', 'abuse', 'info', 'contact', 'office', 'team', 'murmur', 'api', 'www',
];

/** 英文地址本地部分：3-24 位小写字母/数字/._-，必须含字母，不能是保留字 */
export function normalizeLocal(value) {
  const raw = String(value || '').trim().toLowerCase();
  if (!/^[a-z0-9][a-z0-9._-]{2,23}$/.test(raw)) return '';
  if (!/[a-z]/.test(raw)) return '';
  if (/[._-]$/.test(raw)) return '';
  if (RESERVED.indexOf(raw) >= 0) return '';
  return raw;
}

/** 数字 ID 地址的本地部分 */
export function primaryLocal(user) {
  return String(user.number || user.id || '').toLowerCase();
}

export function mailboxAddresses(env, user) {
  const domain = mailDomain(env);
  return [primaryLocal(user) + '@' + domain];
}

function parseList(raw) {
  try {
    const list = JSON.parse(raw || '[]');
    return Array.isArray(list) ? list.filter((x) => typeof x === 'string' && x) : [];
  } catch {
    return [];
  }
}

let addressTableReady = false;

/**
 * 地址索引表：把 JSON 里的别名收敛成唯一索引，避免并发创建同名地址、
 * 也避免每次收信都全表扫描 mailboxes。老库首次访问时自动回填。
 */
async function ensureAddressTable(env) {
  if (addressTableReady) return true;
  try {
    await env.DB.prepare(
      `CREATE TABLE IF NOT EXISTS mailbox_addresses (
         address TEXT PRIMARY KEY,
         user_id TEXT NOT NULL,
         created_at INTEGER NOT NULL
       )`,
    ).run();
    await env.DB.prepare(
      'CREATE INDEX IF NOT EXISTS idx_mailbox_addresses_user ON mailbox_addresses(user_id)',
    ).run();
    const count = await env.DB.prepare('SELECT COUNT(*) AS n FROM mailbox_addresses').first();
    if (!count || !count.n) {
      const all = await env.DB.prepare('SELECT user_id, address, aliases FROM mailboxes').all();
      const now = nowSec();
      const stmts = [];
      (all.results || []).forEach((row) => {
        [row.address].concat(parseList(row.aliases)).forEach((addr) => {
          const value = String(addr || '').toLowerCase();
          if (!value) return;
          stmts.push(
            env.DB.prepare(
              'INSERT OR IGNORE INTO mailbox_addresses (address, user_id, created_at) VALUES (?, ?, ?)',
            ).bind(value, row.user_id, now),
          );
        });
      });
      for (const part of chunkList(stmts, 50)) {
        if (part.length) await env.DB.batch(part);
      }
    }
    addressTableReady = true;
    return true;
  } catch (e) {
    console.error('[mailbox] address table', e && e.message);
    return false;
  }
}

async function registerAddress(env, address, userId) {
  await ensureAddressTable(env);
  await env.DB.prepare(
    'INSERT OR IGNORE INTO mailbox_addresses (address, user_id, created_at) VALUES (?, ?, ?)',
  ).bind(String(address).toLowerCase(), userId, nowSec()).run().catch(() => {});
}

/** 抢占一个地址；同一用户重复调用视为成功 */
export async function claimAddress(env, address, userId) {
  await ensureAddressTable(env);
  const value = String(address).toLowerCase();
  const res = await env.DB.prepare(
    'INSERT OR IGNORE INTO mailbox_addresses (address, user_id, created_at) VALUES (?, ?, ?)',
  ).bind(value, userId, nowSec()).run();
  if (res.meta && res.meta.changes) return true;
  const row = await env.DB.prepare(
    'SELECT user_id FROM mailbox_addresses WHERE address = ?',
  ).bind(value).first();
  return !!row && row.user_id === userId;
}

export async function releaseAddress(env, address, userId) {
  await env.DB.prepare(
    'DELETE FROM mailbox_addresses WHERE address = ? AND user_id = ?',
  ).bind(String(address).toLowerCase(), userId).run().catch(() => {});
}

async function lookupAddress(env, address) {
  const direct = await env.DB.prepare('SELECT * FROM mailboxes WHERE address = ?')
    .bind(address).first();
  if (direct) return direct;
  const row = await env.DB.prepare(
    `SELECT m.* FROM mailbox_addresses a
     JOIN mailboxes m ON m.user_id = a.user_id
     WHERE a.address = ?`,
  ).bind(address).first().catch(() => null);
  if (row) return row;
  if (addressTableReady) return null;
  // 索引表不可用时的降级路径，避免邮件直接丢失
  const all = await env.DB.prepare('SELECT * FROM mailboxes').all().catch(() => ({ results: [] }));
  for (const item of all.results || []) {
    if (mailboxAliases(item).indexOf(address) >= 0) return item;
  }
  return null;
}

/** 用户自建的英文地址（最多一个） */
export function mailboxAliases(row) {
  return parseList(row && row.aliases);
}

/** 已停用的地址 */
export function mailboxDisabled(row) {
  return parseList(row && row.disabled);
}

/** 默认地址：没设置过就用数字 ID 地址 */
export function mailboxDefault(row) {
  const def = String((row && row.default_address) || '');
  if (def && (def === row.address || mailboxAliases(row).indexOf(def) >= 0)) return def;
  return (row && row.address) || '';
}

/** 所有地址（含状态），给界面用 */
export function addressList(row) {
  if (!row) return [];
  const english = mailboxAliases(row);
  const disabled = mailboxDisabled(row);
  const def = mailboxDefault(row);
  const list = [{
    address: row.address,
    local: (row.address || '').split('@')[0],
    kind: 'id',
    isDefault: row.address === def,
    enabled: disabled.indexOf(row.address) < 0,
    canDelete: false,
  }];
  english.forEach((addr) => {
    list.push({
      address: addr,
      local: addr.split('@')[0],
      kind: 'english',
      isDefault: addr === def,
      enabled: disabled.indexOf(addr) < 0,
      canDelete: true,
    });
  });
  return list;
}

export function isAddressEnabled(row, address) {
  return mailboxDisabled(row).indexOf(String(address || '').toLowerCase()) < 0;
}

/** 用户第一次进邮箱时补建；地址永远是 ID 版本 */
export async function ensureMailbox(env, user) {
  const domain = mailDomain(env);
  const local = primaryLocal(user);
  const address = local + '@' + domain;
  const existing = await env.DB.prepare('SELECT * FROM mailboxes WHERE user_id = ?')
    .bind(user.id).first();

  if (existing) {
    // 老数据可能是用户名做主地址，统一收敛到 ID 地址（英文地址留在 aliases 里）
    if (existing.address !== address) {
      const keep = mailboxAliases(existing).filter((a) => a !== address);
      await env.DB.prepare('UPDATE mailboxes SET address = ?, local_part = ?, aliases = ? WHERE user_id = ?')
        .bind(address, local, JSON.stringify(keep), user.id).run().catch(() => {});
      await releaseAddress(env, existing.address, user.id);
      await registerAddress(env, address, user.id);
      return env.DB.prepare('SELECT * FROM mailboxes WHERE user_id = ?').bind(user.id).first();
    }
    return existing;
  }

  const now = nowSec();
  await env.DB.prepare(
    `INSERT OR IGNORE INTO mailboxes (user_id, address, local_part, aliases, disabled, default_address, unread, created_at)
     VALUES (?, ?, ?, '[]', '[]', ?, 0, ?)`,
  ).bind(user.id, address, local, address, now).run();
  await registerAddress(env, address, user.id);
  return env.DB.prepare('SELECT * FROM mailboxes WHERE user_id = ?').bind(user.id).first();
}

/** 收信时按收件地址找邮箱（含加号别名 local+tag@）；停用的地址返回 null */
export async function findMailboxByAddress(env, address) {
  const to = String(address || '').toLowerCase().trim();
  if (!to || to.indexOf('@') < 0) return null;
  await ensureAddressTable(env);

  const direct = await lookupAddress(env, to);
  if (direct) return isAddressEnabled(direct, to) ? direct : null;

  const at = to.indexOf('@');
  const local = to.slice(0, at);
  const domain = to.slice(at + 1);
  const plus = local.indexOf('+');
  if (plus > 0) {
    const base = local.slice(0, plus) + '@' + domain;
    const viaPlus = await lookupAddress(env, base);
    if (viaPlus && isAddressEnabled(viaPlus, base)) return viaPlus;
  }
  return null;
}

/** 英文地址是否已被别人占用（主地址和别名都算） */
export async function addressTaken(env, address, exceptUserId) {
  const ready = await ensureAddressTable(env);
  const direct = await env.DB.prepare('SELECT user_id FROM mailboxes WHERE address = ?').bind(address).first();
  if (direct && direct.user_id !== exceptUserId) return true;
  const row = await env.DB.prepare(
    'SELECT user_id FROM mailbox_addresses WHERE address = ? AND user_id != ?',
  ).bind(address, exceptUserId).first().catch(() => null);
  if (row) return true;
  if (ready) return false;
  // 索引表不可用时降级
  const all = await env.DB.prepare('SELECT user_id, aliases FROM mailboxes').all()
    .catch(() => ({ results: [] }));
  for (const item of all.results || []) {
    if (item.user_id === exceptUserId) continue;
    if (mailboxAliases(item).indexOf(address) >= 0) return true;
  }
  return false;
}
