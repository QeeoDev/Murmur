/**
 * Murmur · 实时广播辅助：把事件投递给会话对应的 Durable Object。
 * 失败不影响主流程（客户端有轮询补偿）。
 */
export async function broadcast(env, conversationId, payload, exceptUserId) {
  try {
    const id = env.CHAT_ROOM.idFromName(conversationId);
    const stub = env.CHAT_ROOM.get(id);
    await stub.fetch('https://chat-room/broadcast', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ payload, except: exceptUserId || '' }),
    });
  } catch {
    /* 实时通道不可用时静默降级 */
  }
}
