/**
 * Murmur · 极简路由表：add(method, '/api/x/:id', handler, opts)
 */
const table = [];

export function add(method, pattern, handler, opts = {}) {
  const keys = [];
  const source = pattern.replace(/\/:([a-zA-Z_]+)/g, (_m, key) => {
    keys.push(key);
    return '/([^/]+)';
  });
  table.push({
    method: method.toUpperCase(),
    rx: new RegExp('^' + source + '$'),
    keys,
    handler,
    opts,
  });
}

export function match(method, pathname) {
  const m = String(method || '').toUpperCase();
  for (let i = 0; i < table.length; i++) {
    const r = table[i];
    if (r.method !== m) continue;
    const hit = r.rx.exec(pathname);
    if (!hit) continue;
    const params = {};
    for (let j = 0; j < r.keys.length; j++) {
      try { params[r.keys[j]] = decodeURIComponent(hit[j + 1] || ''); } catch { params[r.keys[j]] = hit[j + 1] || ''; }
    }
    return { handler: r.handler, params, opts: r.opts };
  }
  return null;
}
