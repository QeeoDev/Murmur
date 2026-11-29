// 静态审计：src/client/*.js 中「调用了但全局未定义」的标识符 + 不存在的 DOM id
import fs from 'node:fs';
import path from 'node:path';

const dir = 'src/client';
const files = fs.readdirSync(dir).filter((f) => f.endsWith('.js')).sort();
const src = files.map((f) => fs.readFileSync(path.join(dir, f), 'utf8')).join('\n');
const html = fs.readFileSync('public/index.html', 'utf8');

// 1) 收集所有声明过的名字（函数声明 / var|let|const 赋值 / function 参数粗粒度）
const declared = new Set();
const patterns = [
  /\bfunction\s+([A-Za-z_$][\w$]*)/g,
  /\b(?:var|let|const)\s+([A-Za-z_$][\w$]*)/g,
  /\b(?:var|let|const)\s+[A-Za-z_$][\w$]*\s*,\s*([A-Za-z_$][\w$]*)/g,
];
for (const re of patterns) {
  let m;
  while ((m = re.exec(src))) declared.add(m[1]);
}
// 函数参数
let pm;
const paramRe = /function\s*[A-Za-z_$\w]*\s*\(([^)]*)\)/g;
while ((pm = paramRe.exec(src))) {
  pm[1].split(',').forEach((p) => {
    const n = p.trim().split(/\s*=\s*/)[0].trim();
    if (/^[A-Za-z_$][\w$]*$/.test(n)) declared.add(n);
  });
}
// 箭头函数参数
const arrowRe = /\(([^()]*)\)\s*=>/g;
while ((pm = arrowRe.exec(src))) {
  pm[1].split(',').forEach((p) => {
    const n = p.trim().split(/\s*=\s*/)[0].trim();
    if (/^[A-Za-z_$][\w$]*$/.test(n)) declared.add(n);
  });
}
const singleArrow = /\b([A-Za-z_$][\w$]*)\s*=>/g;
while ((pm = singleArrow.exec(src))) declared.add(pm[1]);

// 2) 所有调用 foo(
const called = new Map();
const callRe = /(^|[^.\w$])([A-Za-z_$][\w$]*)\s*\(/g;
let cm;
while ((cm = callRe.exec(src))) {
  const name = cm[2];
  if (!called.has(name)) called.set(name, 0);
  called.set(name, called.get(name) + 1);
}

// 3) 白名单：语言内建 / 浏览器 API / 已知外部
const builtins = new Set([
  'if','for','while','switch','catch','function','return','typeof','new','delete','void','do','else','try','finally','with','yield','await','async','super','import','in','of','case','throw','class','extends','instanceof','this','then',
  'Array','Object','String','Number','Boolean','Date','Math','JSON','Promise','Map','Set','WeakMap','WeakSet','RegExp','Error','TypeError','Symbol','BigInt','Intl','Proxy','Reflect','parseInt','parseFloat','isNaN','isFinite','encodeURIComponent','decodeURIComponent','encodeURI','decodeURI','setTimeout','clearTimeout','setInterval','clearInterval','requestAnimationFrame','cancelAnimationFrame','queueMicrotask','structuredClone','fetch','alert','confirm','prompt','atob','btoa',
  'document','window','navigator','location','history','localStorage','sessionStorage','console','FileReader','File','Blob','FormData','URL','URLSearchParams','XMLHttpRequest','WebSocket','Notification','MediaRecorder','AudioContext','Image','IntersectionObserver','ResizeObserver','MutationObserver','getComputedStyle','matchMedia','CustomEvent','Event','KeyboardEvent','MouseEvent','PointerEvent','DOMParser','TextEncoder','TextDecoder','AbortController','Headers','Request','Response','crypto','performance','scrollTo','scrollBy','addEventListener','removeEventListener','$','$$','ce','icon','clear','toast','api','authRequest',
]);
// 4) 已知外部/框架名（本项目里由其它文件定义，若 declared 未捕捉则报出以便人工核对）
const ignore = new Set(['url','res','r','e','t','x','v','k','i','j','n','p','s','f','d','m','c','a','b','o','u','g','w','h','l','q','y','z']);

const suspects = [];
for (const [name, count] of called) {
  if (declared.has(name)) continue;
  if (builtins.has(name)) continue;
  if (ignore.has(name)) continue;
  if (/^[A-Z]/.test(name)) continue; // 构造器/类
  suspects.push({ name, count });
}

// 5) DOM id 审计：$('#xxx') / getElementById('xxx') 是否存在
const ids = new Set();
let im;
const idDeclRe = /\bid\s*=\s*"([^"]+)"/g;
while ((im = idDeclRe.exec(html))) ids.add(im[1]);
const idUse = new Map();
const idUseRe = /\$\(\s*'#([\w-]+)'\s*\)|getElementById\(\s*'([\w-]+)'\s*\)/g;
while ((im = idUseRe.exec(src))) {
  const id = im[1] || im[2];
  if (!idUse.has(id)) idUse.set(id, 0);
  idUse.set(id, idUse.get(id) + 1);
}
const missingIds = [];
for (const [id, count] of idUse) {
  if (!ids.has(id)) missingIds.push({ id, count });
}

console.log('=== 可能未定义的调用 ===');
if (suspects.length === 0) console.log('(none)');
suspects.sort((a, b) => b.count - a.count).forEach((s) => console.log(`  ${s.name}  x${s.count}`));
console.log('\n=== 引用了但 index.html 不存在的 id ===');
if (missingIds.length === 0) console.log('(none)');
missingIds.forEach((s) => console.log(`  #${s.id}  x${s.count}`));
