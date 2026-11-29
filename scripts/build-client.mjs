/**
 * 把 src/client/*.js 按文件名顺序拼回 public/app.js，
 * 把 src/styles/*.css 按文件名顺序拼回 public/style.css。
 * 前端仍是零构建运行时，只在这里把维护用的源码分片合并，兼容现有静态部署。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function buildJs() {
  const srcDir = path.join(root, 'src', 'client');
  const outFile = path.join(root, 'public', 'app.js');
  const files = fs.readdirSync(srcDir).filter((name) => name.endsWith('.js')).sort();
  if (!files.length) {
    console.error('[build-client] src/client 下没有找到 .js 文件');
    process.exit(1);
  }
  const output = files.map((name) => {
    const text = fs.readFileSync(path.join(srcDir, name), 'utf8');
    return `/* ===== ${name} ===== */\n${text}`;
  }).join('\n');
  fs.writeFileSync(outFile, output);
  console.log(`[build-client] ${files.length} 个 JS 分片 -> public/app.js (${Buffer.byteLength(output)} bytes)`);
}

function buildCss() {
  const srcDir = path.join(root, 'src', 'styles');
  const outFile = path.join(root, 'public', 'style.css');
  if (!fs.existsSync(srcDir)) {
    console.log('[build-client] 没有 src/styles，跳过样式合并');
    return;
  }
  const files = fs.readdirSync(srcDir).filter((name) => name.endsWith('.css')).sort();
  if (!files.length) {
    console.log('[build-client] src/styles 下没有 .css 文件，跳过样式合并');
    return;
  }
  const header = '/* Murmur · 界面样式（由 src/styles/*.css 自动合并，不要直接改 public/style.css）\n'
    + '   设计基线：FadeMail 的排版与配色令牌 + QQ 的会话结构 */\n\n';
  const output = header + files.map((name) => {
    const text = fs.readFileSync(path.join(srcDir, name), 'utf8');
    return `/* ===== ${name} ===== */\n${text}`;
  }).join('\n');
  fs.writeFileSync(outFile, output);
  console.log(`[build-client] ${files.length} 个样式分片 -> public/style.css (${Buffer.byteLength(output)} bytes)`);
}

buildJs();
buildCss();
