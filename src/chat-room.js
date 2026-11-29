/**
 * Murmur · ChatRoom Durable Object
 *
 * 每个会话一个实例，只负责 WebSocket 扇出（消息正文仍写在 D1）：
 *   - 服务端广播接口 POST /broadcast
 *   - 客户端连接 GET /ws?uid=&name=（由 Worker 校验成员后转入）
 */
export class ChatRoom {
  constructor(state, env) {
    this.state = state;
    this.env = env;
  }

  async fetch(request) {
    const url = new URL(request.url);
    if (url.pathname === '/broadcast') return this.handleBroadcast(request);

    const upgrade = (request.headers.get('upgrade') || '').toLowerCase();
    if (upgrade !== 'websocket') {
      return new Response('expected websocket', { status: 426 });
    }
    return this.handleSocket(url);
  }

  handleSocket(url) {
    const uid = url.searchParams.get('uid') || '';
    const name = url.searchParams.get('name') || '';
    if (!uid) return new Response('missing uid', { status: 400 });

    const pair = new WebSocketPair();
    const client = pair[0];
    const server = pair[1];

    this.state.acceptWebSocket(server, [uid]);
    try {
      server.serializeAttachment({ uid, name });
    } catch { /* 忽略 */ }

    try {
      server.send(JSON.stringify({ t: 'ready' }));
    } catch { /* 忽略 */ }

    this.broadcast({ t: 'presence', u: uid, on: 1 }, uid);
    return new Response(null, { status: 101, webSocket: client });
  }

  async handleBroadcast(request) {
    const body = await request.json().catch(() => ({}));
    this.broadcast(body.payload || {}, body.except || '');
    return new Response('ok', { status: 200 });
  }

  broadcast(payload, exceptUid) {
    const raw = JSON.stringify(payload);
    const sockets = this.state.getWebSockets();
    for (let i = 0; i < sockets.length; i++) {
      const ws = sockets[i];
      try {
        const meta = ws.deserializeAttachment() || {};
        if (exceptUid && meta.uid === exceptUid) continue;
        ws.send(raw);
      } catch { /* 单个连接失败不影响其他 */ }
    }
  }

  async webSocketMessage(ws, raw) {
    let data = null;
    try {
      data = JSON.parse(typeof raw === 'string' ? raw : '');
    } catch {
      return;
    }
    const meta = ws.deserializeAttachment() || {};

    if (data.t === 'ping') {
      try {
        ws.send('{"t":"pong"}');
      } catch { /* 忽略 */ }
      return;
    }
    if (data.t === 'typing') {
      this.broadcast({ t: 'typing', u: meta.uid, n: meta.name }, meta.uid);
    }
  }

  async webSocketClose(ws) {
    this.dropPresence(ws);
    try {
      ws.close();
    } catch { /* 忽略 */ }
  }

  async webSocketError(ws) {
    this.dropPresence(ws);
  }

  dropPresence(ws) {
    let meta = {};
    try {
      meta = ws.deserializeAttachment() || {};
    } catch { /* 忽略 */ }
    if (!meta.uid) return;

    const sockets = this.state.getWebSockets();
    for (let i = 0; i < sockets.length; i++) {
      const s = sockets[i];
      if (!s || s.readyState !== 1) continue;
      let m = {};
      try {
        m = s.deserializeAttachment() || {};
      } catch { /* 忽略 */ }
      if (m.uid === meta.uid) return;
    }
    this.broadcast({ t: 'presence', u: meta.uid, on: 0 });
  }
}
