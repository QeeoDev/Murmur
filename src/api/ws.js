/**
 * Murmur · WebSocket 入口：校验成员身份后转交 Durable Object
 */
import { add } from './router.js';
import { loadConv, loadMember } from './common.js';
import { fail } from '../lib.js';

add('GET', '/api/ws', async ({ request, env, user, url }) => {
  // WebSocket 握手不受 CORS 保护，必须显式校验 Origin，防跨站 WS 劫持
  const origin = request.headers.get('origin');
  if (origin && origin !== url.origin) return fail('来源校验失败', 403);

  const convId = (url.searchParams.get('conv') || '').trim();
  if (!convId) return fail('缺少会话参数', 400);

  const conv = await loadConv(env, convId);
  if (!conv) return fail('会话不存在', 404);

  const member = await loadMember(env, convId, user.id);
  if (!member) return fail('你不在该会话中', 403);

  const stub = env.CHAT_ROOM.get(env.CHAT_ROOM.idFromName(convId));
  const target = 'https://chat-room/ws?uid=' + encodeURIComponent(user.id) +
    '&name=' + encodeURIComponent(user.display_name || user.username);

  return stub.fetch(new Request(target, {
    method: 'GET',
    headers: request.headers,
  }));
});
