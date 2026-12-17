'use strict';
/**
 * 零依赖 SMTP 邮件客户端（基于 net / tls），支持 SSL(465) 与 STARTTLS(587)、AUTH LOGIN。
 * 用于告警通知与用户邮箱验证码发送，避免依赖 nodemailer 等第三方包。
 */
const net = require('node:net');
const tls = require('node:tls');

function b64(s) { return Buffer.from(String(s), 'utf8').toString('base64'); }

/** 简易 SMTP 会话：按行读取响应，处理 220-/250- 多行 */
function createSession(socket, timeoutMs = 10000) {
  let buffer = '';
  const waiters = [];
  let closed = false;
  socket.setTimeout(timeoutMs);
  socket.on('data', (chunk) => {
    buffer += chunk.toString('utf8');
    drain();
  });
  socket.on('error', () => { closed = true; rejectAll(new Error('SMTP 连接错误')); });
  socket.on('close', () => { closed = true; rejectAll(new Error('SMTP 连接已关闭')); });
  socket.on('timeout', () => { socket.destroy(new Error('SMTP 超时')); });

  function drain() {
    // SMTP 响应行形如 "250-xxx\r\n" (中间) 或 "250 xxx\r\n" (最后)
    while (waiters.length) {
      const nl = buffer.indexOf('\r\n');
      if (nl < 0) break;
      const line = buffer.slice(0, nl);
      buffer = buffer.slice(nl + 2);
      const code = Number.parseInt(line.slice(0, 3), 10);
      const more = line[3] === '-';
      const waiter = waiters[0];
      waiter.lines.push(line);
      if (!more) {
        waiters.shift();
        if (code >= 400) waiter.reject(new Error(line.slice(4) || `SMTP ${code}`));
        else waiter.resolve({ code, lines: waiter.lines });
      }
    }
  }
  function rejectAll(err) {
    while (waiters.length) waiters.shift().reject(err);
  }
  function expectCode(expected) {
    return new Promise((resolve, reject) => {
      if (closed) return reject(new Error('SMTP 会话已关闭'));
      waiters.push({ lines: [], resolve: (r) => (r.code === expected ? resolve(r) : reject(new Error(`期望 ${expected}，收到 ${r.code}`))), reject });
      // 若响应已先到达并滞留在 buffer（如连接建立时的 220 问候语），立即尝试匹配
      drain();
    });
  }
  function writeRaw(data) { socket.write(data); }
  // 注意：参数不能命名为 expectCode，否则会遮蔽同名内部函数导致 "expectCode is not a function"
  function command(cmd, expected = 250) {
    const p = expectCode(expected);
    writeRaw(cmd + '\r\n');
    return p;
  }
  function startTls() {
    return new Promise((resolve, reject) => {
      waiters.push({
        lines: [],
        resolve: () => {
          const tlsSocket = tls.connect({ socket, rejectUnauthorized: false }, () => resolve(createSession(tlsSocket, timeoutMs)));
          tlsSocket.on('error', reject);
        },
        reject,
      });
      socket.write('STARTTLS\r\n');
    });
  }
  function end() { try { socket.end(); } catch { /* ignore */ } }
  return { command, expectCode, writeRaw, startTls, end, socket };
}

/**
 * 发送邮件。
 * @param {object} cfg {host, port, secure, user, pass, from, to, subject, text, fromName, timeout}
 */
async function sendMail(cfg) {
  const port = Number(cfg.port) || (cfg.secure ? 465 : 587);
  let socket;
  if (cfg.secure) {
    socket = tls.connect({ host: cfg.host, port, rejectUnauthorized: false });
  } else {
    socket = net.connect({ host: cfg.host, port });
  }
  await new Promise((resolve, reject) => {
    socket.once('connect', resolve);
    socket.once('secureConnect', resolve);
    socket.once('error', reject);
  });

  let s = createSession(socket, cfg.timeout || 10000);
  // 先消费服务端连接建立后的 220 问候语，再发 EHLO
  await s.expectCode(220);
  await s.command('EHLO localhost', 250);
  if (!cfg.secure) {
    // 尝试 STARTTLS（失败则继续明文，本地测试 SMTP 可能不支持）
    try { s = await s.startTls(); await s.command('EHLO localhost', 250); }
    catch { /* 不支持 STARTTLS，继续 */ }
  }
  if (cfg.user && cfg.pass) {
    await s.command('AUTH LOGIN', 334);
    await s.command(b64(cfg.user), 334);
    await s.command(b64(cfg.pass), 235);
  }
  const from = cfg.from || cfg.user;
  await s.command(`MAIL FROM:<${from}>`, 250);
  const recipients = String(cfg.to || '').split(',').map((x) => x.trim()).filter(Boolean);
  for (const rcpt of recipients) await s.command(`RCPT TO:<${rcpt}>`, 250);
  await s.command('DATA', 354);

  const date = new Date().toUTCString();
  const subject = '=?UTF-8?B?' + b64(cfg.subject || '') + '?=';
  const lines = [
    `From: =?UTF-8?B?${b64(cfg.fromName || '零界零信任WebVPN')}?= <${from}>`,
    `To: ${recipients.join(', ')}`,
    `Subject: ${subject}`,
    `Date: ${date}`,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=UTF-8',
    'Content-Transfer-Encoding: base64',
    '',
    b64(cfg.text || ''),
    '.',
  ];
  // 数据体与结束符后，服务端返回 250（邮件接收确认）：先注册等待器，再写数据
  const accepted = s.expectCode(250);
  s.writeRaw(lines.join('\r\n') + '\r\n');
  await accepted;
  await s.command('QUIT', 221).catch(() => {});
  s.end();
  return true;
}

module.exports = { sendMail };
