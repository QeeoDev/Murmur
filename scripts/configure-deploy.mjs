#!/usr/bin/env node
/**
 * 根据环境变量生成 wrangler.deploy.jsonc（供 GitHub Actions 使用，不入库）。
 *
 * 模板来自仓库里的 wrangler.jsonc；所有「改成你的」的值都由环境变量覆盖：
 *   SITE_DOMAIN         必填，站点域名（如 chat.example.com）
 *   D1_DATABASE_ID      必填，D1 Database ID
 *   D1_DATABASE_NAME    可选，默认 murmur
 *   R2_BUCKET           可选，默认 murmur-media
 *   WORKER_NAME         可选，默认 murmur
 *   BRAND               可选，默认 Murmur
 *   MAIL_DOMAIN         可选，默认 mail.<SITE_DOMAIN>
 *   CF_ZONE_ID          可选，用于自动同步 Email Routing 规则
 *   USER_MEDIA_QUOTA_MB / USER_MAIL_QUOTA_MB / GLOBAL_MAIL_DAILY_LIMIT 可选，配额
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const templatePath = path.join(root, 'wrangler.jsonc');
const outPath = path.join(root, 'wrangler.deploy.jsonc');

/** 去掉 JSONC 的行注释 / 块注释与尾逗号，兼容模板里的说明文字 */
function stripJsonc(text) {
  let out = '';
  let inStr = false;
  let inLine = false;
  let inBlock = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    const next = text[i + 1];
    if (inLine) {
      if (ch === '\n') { inLine = false; out += ch; }
      continue;
    }
    if (inBlock) {
      if (ch === '*' && next === '/') { inBlock = false; i++; }
      continue;
    }
    if (inStr) {
      out += ch;
      if (ch === '\\') { out += next || ''; i++; }
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') { inStr = true; out += ch; continue; }
    if (ch === '/' && next === '/') { inLine = true; i++; continue; }
    if (ch === '/' && next === '*') { inBlock = true; i++; continue; }
    out += ch;
  }
  return out.replace(/,(\s*[}\]])/g, '$1');
}

function env(name, fallback = '') {
  const v = process.env[name];
  return v === undefined || v === null || v === '' ? fallback : String(v);
}

function fail(message) {
  console.error('[configure-deploy] ' + message);
  process.exit(1);
}

const siteDomain = env('SITE_DOMAIN').trim().toLowerCase();
const d1Id = env('D1_DATABASE_ID').trim();

if (!siteDomain || !/^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/i.test(siteDomain)) {
  fail('缺少或非法的 SITE_DOMAIN（示例：chat.example.com）');
}
if (!d1Id) fail('缺少 D1_DATABASE_ID');

const workerName = env('WORKER_NAME', 'murmur');
const d1Name = env('D1_DATABASE_NAME', 'murmur');
const r2Bucket = env('R2_BUCKET', 'murmur-media');
const brand = env('BRAND', 'Murmur');
const mailDomain = env('MAIL_DOMAIN', 'mail.' + siteDomain).toLowerCase();

const template = fs.readFileSync(templatePath, 'utf8');
let cfg;
try {
  cfg = JSON.parse(stripJsonc(template));
} catch (e) {
  fail('无法解析 wrangler.jsonc：' + (e && e.message));
}

cfg.name = workerName;
cfg.d1_databases = [{ binding: 'DB', database_name: d1Name, database_id: d1Id }];
cfg.r2_buckets = [{ binding: 'MEDIA', bucket_name: r2Bucket }];
cfg.routes = [{ pattern: siteDomain, custom_domain: true }];

const vars = Object.assign({}, cfg.vars, {
  SITE_URL: 'https://' + siteDomain,
  BRAND: brand,
  MAIL_DOMAIN: mailDomain,
  WORKER_NAME: workerName,
});
[
  ['CF_ZONE_ID', 'CF_ZONE_ID'],
  ['USER_MEDIA_QUOTA_MB', 'USER_MEDIA_QUOTA_MB'],
  ['USER_MAIL_QUOTA_MB', 'USER_MAIL_QUOTA_MB'],
  ['GLOBAL_MAIL_DAILY_LIMIT', 'GLOBAL_MAIL_DAILY_LIMIT'],
].forEach(([envName, varName]) => {
  const value = env(envName);
  if (value) vars[varName] = value;
});
cfg.vars = vars;

fs.writeFileSync(outPath, JSON.stringify(cfg, null, 2) + '\n');
console.log('[configure-deploy] 已生成 wrangler.deploy.jsonc');
console.log('[configure-deploy] 站点 ' + siteDomain + ' · Worker ' + workerName + ' · 收信域 ' + mailDomain);
