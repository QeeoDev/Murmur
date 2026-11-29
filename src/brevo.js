/**
 * Murmur · 发信通道（Brevo 事务邮件 HTTPS API）
 *
 * Workers 里没有原始 TCP，用不了 SMTP，统一走 https://api.brevo.com/v3/smtp/email。
 * 发信域的 SPF / DKIM / DMARC 由 mail.example.com 上的 Brevo 认证记录承担
 * （brevo-code TXT + brevo1/brevo2._domainkey CNAME + _dmarc TXT）。
 * 密钥只存在 Worker Secret：BREVO_API_KEY。
 */

const ENDPOINT = 'https://api.brevo.com/v3/smtp/email';
const TIMEOUT_MS = 20000;

/** 把发信服务返回的错误翻译成人话 */
function humanError(status, message) {
  const m = String(message || '');
  if (status === 401 || status === 403) return '发信密钥无效或权限不足';
  if (status === 402) return 'Brevo 额度已用完，请明天再试';
  if (/sender/i.test(m) && /(invalid|not valid|not verified|authenticat)/i.test(m)) {
    return '发件地址没通过认证，请检查发信域的 DNS 记录';
  }
  if (/limit|quota/i.test(m)) return '今天发送量已达上限，请明天再试';
  if (/recipient/i.test(m) && /(invalid|blocked)/i.test(m)) return '收件地址无效或被拒收';
  console.error('[brevo] send failed', status, m.slice(0, 300));
  return '发送失败，请稍后再试';
}

/**
 * 发送一封邮件。
 * @param {object} env Worker 环境（读取 BREVO_API_KEY）
 * @param {object} msg { from:{email,name}, to:[], cc:[], bcc:[], subject, text, html, attachments:[{name,content}], headers:{} }
 * @returns {Promise<{ok:boolean, messageId?:string, error?:string}>}
 */
function oneLine(value, max) {
  return String(value == null ? '' : value).replace(/[\r\n]+/g, ' ').slice(0, max);
}

export async function sendViaBrevo(env, msg) {
  const key = env && env.BREVO_API_KEY;
  if (!key) return { ok: false, error: '发信服务未配置（缺少 BREVO_API_KEY）' };

  const sender = {
    email: oneLine(msg.from && msg.from.email, 200),
    name: oneLine(msg.from && msg.from.name, 60),
  };
  const payload = {
    sender,
    to: msg.to,
    subject: oneLine(msg.subject, 300) || '(无主题)',
  };
  if (msg.cc && msg.cc.length) payload.cc = msg.cc;
  if (msg.bcc && msg.bcc.length) payload.bcc = msg.bcc;
  if (msg.replyTo) payload.replyTo = { email: sender.email, name: sender.name };
  if (msg.html) payload.htmlContent = msg.html;
  if (msg.text) payload.textContent = msg.text;
  if (msg.attachments && msg.attachments.length) payload.attachment = msg.attachments;
  if (msg.headers && Object.keys(msg.headers).length) {
    const headers = {};
    Object.keys(msg.headers).forEach((key) => {
      headers[oneLine(key, 60)] = oneLine(msg.headers[key], 800);
    });
    payload.headers = headers;
  }

  let timer = 0;
  const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
  if (ctrl) timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);

  let res;
  try {
    res = await fetch(ENDPOINT, {
      method: 'POST',
      headers: {
        'api-key': key,
        accept: 'application/json',
        'content-type': 'application/json',
      },
      body: JSON.stringify(payload),
      signal: ctrl ? ctrl.signal : undefined,
    });
  } catch (e) {
    return { ok: false, error: '连不上发信服务，请稍后再试' };
  } finally {
    if (timer) clearTimeout(timer);
  }

  let data = null;
  try { data = await res.json(); } catch { /* Brevo 有时返回空体 */ }

  if (!res.ok) {
    const raw = data && (data.message || (data.error && data.error.message) || data.error);
    return { ok: false, error: humanError(res.status, raw) };
  }
  return { ok: true, messageId: String((data && data.messageId) || '') };
}
