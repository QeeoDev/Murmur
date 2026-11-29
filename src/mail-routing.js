/**
 * Murmur · 收信路由同步
 * Cloudflare Email Routing 的 catch-all 已被 FadeMail 占用，所以 murmur 用「指定地址规则」：
 * 每个邮箱地址建一条 literal 规则指向 murmur Worker。
 * 由 cron 定期对账（新建用户自动补上、删掉失效地址）。
 * 需要在 Worker secret 里配置 CF_API_TOKEN（Zone → Email Routing: Edit），
 * 以及 vars 里的 CF_ZONE_ID / MAIL_DOMAIN；没配置就跳过。
 */
import { mailboxAliases, mailboxDisabled } from './mailbox.js';

const API = 'https://api.cloudflare.com/client/v4';

/** Cloudflare 的 rules 接口分页返回；必须翻完所有页，否则会重复创建/漏删 */
async function listRules(env) {
  const out = [];
  for (let page = 1; page <= 20; page++) {
    const res = await fetch(
      `${API}/zones/${env.CF_ZONE_ID}/email/routing/rules?page=${page}&per_page=50`,
      { headers: { authorization: 'Bearer ' + env.CF_API_TOKEN } },
    );
    const data = await res.json().catch(() => ({}));
    if (!res.ok || data.success === false) {
      const msg = data && data.errors && data.errors[0] && data.errors[0].message;
      throw new Error(msg || ('Cloudflare API ' + res.status));
    }
    const batch = data.result || [];
    out.push(...batch);
    const info = data.result_info;
    if (!info || batch.length < 50 || page * 50 >= (info.total_count || 0)) break;
  }
  return out;
}

function wantedRules(env, boxes) {
  const out = new Map();
  boxes.forEach((row) => {
    const disabled = mailboxDisabled(row);
    const list = [row.address].concat(mailboxAliases(row));
    list.forEach((address) => {
      if (!address || address.indexOf('@') <= 0) return;
      if (disabled.indexOf(String(address).toLowerCase()) >= 0) return;
      out.set(String(address).toLowerCase(), row);
    });
  });
  return out;
}

export async function syncMailRoutes(env) {
  if (!env.CF_API_TOKEN || !env.CF_ZONE_ID) return { skipped: true };

  const boxes = await env.DB.prepare('SELECT * FROM mailboxes').all()
    .then((r) => r.results || [])
    .catch(() => []);
  const want = wantedRules(env, boxes);

  const existing = await listRules(env);
  if (want.size > 200) {
    console.error('[mail-routing] address rules exceed Cloudflare 200/domain limit:', want.size);
  }
  const mine = (existing || []).filter((r) => String(r.name || '').indexOf('murmur:') === 0);
  const have = new Map();
  mine.forEach((r) => {
    const value = r.matchers && r.matchers[0] && r.matchers[0].value;
    if (value) have.set(String(value).toLowerCase(), r);
  });

  let created = 0;
  let removed = 0;

  for (const address of want.keys()) {
    if (have.has(address)) continue;
    try {
      const res = await fetch(`${API}/zones/${env.CF_ZONE_ID}/email/routing/rules`, {
        method: 'POST',
        headers: {
          authorization: 'Bearer ' + env.CF_API_TOKEN,
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          name: 'murmur:' + address,
          enabled: true,
          matchers: [{ type: 'literal', field: 'to', value: address }],
          actions: [{ type: 'worker', value: [env.WORKER_NAME || 'murmur'] }],
        }),
      });
      if (res.ok) created++;
      else console.error('[mail-routing] create failed', address, res.status);
    } catch (e) {
      console.error('[mail-routing] create', address, e && e.message);
    }
  }

  for (const [address, rule] of have.entries()) {
    if (want.has(address)) continue;
    try {
      await fetch(`${API}/zones/${env.CF_ZONE_ID}/email/routing/rules/${rule.id}`, {
        method: 'DELETE',
        headers: { authorization: 'Bearer ' + env.CF_API_TOKEN },
      });
      removed++;
    } catch (e) {
      console.error('[mail-routing] delete', address, e && e.message);
    }
  }

  return { created, removed, total: want.size };
}
