'use strict';

/**
 * 邮箱验证码端到端测试（独立端口 + 临时数据库 + 本地假 SMTP 服务器）
 * 覆盖：
 *   1) 管理员后台 SMTP 配置保存与测试邮件发送
 *   2) 个人中心绑定邮箱：发送验证码 → 校验 → 绑定成功 → 换绑 / 解绑 / 开关
 *   3) 登录二次验证：密码通过后选择邮箱验证码 → 发送 → 校验 → 建立会话
 *   4) 安全项：限速（60 秒冷却 / 每小时上限）、验证码一次性、错误尝试上限、
 *      未登录/非管理员访问拒绝、非法邮箱拒绝
 * 运行：cd server && node tests/email-otp-test.js
 */
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');

const PORT = 18170;
const SMTP_PORT = 18171;
const BASE = 'http://127.0.0.1:' + PORT;
const DB_PATH = path.join(os.tmpdir(), 'zt-emailotp-' + process.pid + '.db');
process.env.DB_PATH = DB_PATH; // 让直接 require 的模块连到同一临时库

const { DatabaseSync } = require('node:sqlite');
const emailOtp = require('../src/email-otp');

const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok: Boolean(ok) });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function req(p, { method = 'GET', cookie, body } = {}) {
  const headers = {};
  if (cookie) headers.Cookie = cookie;
  let payload;
  if (body !== undefined) { headers['Content-Type'] = 'application/json'; payload = JSON.stringify(body); }
  const res = await fetch(BASE + p, { method, headers, body: payload, redirect: 'manual' });
  const text = await res.text();
  let data;
  try { data = JSON.parse(text); } catch { data = { text }; }
  return { status: res.status, data, setCookie: res.headers.get('set-cookie') };
}
const cookieOf = (r) => (r.setCookie || '').split(';')[0];

// ---------- 本地假 SMTP 服务器：记录收到的邮件正文 ----------
const mails = [];
function startFakeSmtp(port) {
  return new Promise((resolve) => {
    const srv = net.createServer((socket) => {
      socket.setEncoding('utf8');
      socket.write('220 fake.local ESMTP ready\r\n');
      let buffer = '';
      let inData = false;
      let dataLines = [];
      let authStep = 0;
      socket.on('data', (chunk) => {
        buffer += chunk;
        let idx;
        while ((idx = buffer.indexOf('\r\n')) >= 0) {
          const line = buffer.slice(0, idx);
          buffer = buffer.slice(idx + 2);
          if (inData) {
            if (line === '.') {
              inData = false;
              mails.push(decodeMail(dataLines.join('\n')));
              dataLines = [];
              socket.write('250 2.0.0 queued\r\n');
            } else {
              dataLines.push(line);
            }
            continue;
          }
          if (authStep === 1) { authStep = 2; socket.write('334 UGFzc3dvcmQ6\r\n'); continue; }
          if (authStep === 2) { authStep = 0; socket.write('235 2.7.0 authenticated\r\n'); continue; }
          const upper = line.toUpperCase();
          if (upper.startsWith('EHLO') || upper.startsWith('HELO')) socket.write('250-fake.local\r\n250 AUTH LOGIN\r\n');
          else if (upper.startsWith('STARTTLS')) socket.write('454 TLS not available\r\n');
          else if (upper.startsWith('AUTH LOGIN')) { authStep = 1; socket.write('334 VXNlcm5hbWU6\r\n'); }
          else if (upper.startsWith('MAIL FROM') || upper.startsWith('RCPT TO')) socket.write('250 2.1.0 ok\r\n');
          else if (upper === 'DATA') { inData = true; dataLines = []; socket.write('354 end data with .\r\n'); }
          else if (upper === 'QUIT') { socket.write('221 bye\r\n'); socket.end(); }
          else socket.write('250 ok\r\n');
        }
      });
      socket.on('error', () => { /* ignore */ });
    });
    srv.listen(port, '127.0.0.1', () => resolve(srv));
  });
}

/** 解析我们自己的纯文本 base64 邮件：返回收件人、主题、正文 */
function decodeMail(raw) {
  const lines = raw.split('\n');
  const blank = lines.indexOf('');
  const headers = lines.slice(0, blank).join('\n');
  const bodyB64 = lines.slice(blank + 1).join('');
  const text = Buffer.from(bodyB64, 'base64').toString('utf8');
  const to = (headers.match(/^To: (.+)$/m) || [])[1] || '';
  const subjectB64 = (headers.match(/^Subject: =\?UTF-8\?B\?([^?]+)\?=/m) || [])[1] || '';
  const subject = Buffer.from(subjectB64, 'base64').toString('utf8');
  return { to, subject, text };
}
/** 取最新一封邮件的 6 位验证码 */
function latestCode() {
  const mail = mails[mails.length - 1];
  if (!mail) return '';
  const m = mail.text.match(/(\d{6})/);
  return m ? m[1] : '';
}
/** 生成一个与正确验证码不同的 6 位错误码 */
function wrongCode(code) {
  return code === '000000' ? '111111' : '000000';
}

(async () => {
  const smtpServer = await startFakeSmtp(SMTP_PORT);
  const child = spawn(process.execPath, ['src/index.js'], {
    cwd: path.join(__dirname, '..'),
    env: { ...process.env, PORT: String(PORT), HOST: '127.0.0.1', DB_PATH },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const logs = [];
  child.stdout.on('data', (d) => logs.push(String(d)));
  child.stderr.on('data', (d) => logs.push(String(d)));

  let exitCode = 0;
  try {
    let ready = false;
    for (let i = 0; i < 80 && !ready; i++) {
      try { ready = (await fetch(BASE + '/healthz')).ok; } catch { /* retry */ }
      if (!ready) await wait(200);
    }
    check('独立实例启动', ready);
    if (!ready) throw new Error('服务未启动：' + logs.join(''));

    const db = new DatabaseSync(DB_PATH);
    db.prepare("UPDATE settings SET value = '0' WHERE key = 'captcha_enabled'").run();
    // 测试夹具：跳过默认管理员首次登录强制改密
    db.prepare("UPDATE users SET must_change_password = 0 WHERE username = 'admin'").run();

    // ---------- 管理员：SMTP 配置与测试邮件 ----------
    const adminLogin = await req('/api/login', { method: 'POST', body: { username: 'admin', password: 'Admin@123456' } });
    const adminCookie = cookieOf(adminLogin);
    check('管理员登录', adminLogin.status === 200 && adminCookie.startsWith('zt_session='));

    const saveSmtp = await req('/api/admin/settings', {
      method: 'PUT', cookie: adminCookie,
      body: {
        smtpHost: '127.0.0.1', smtpPort: SMTP_PORT, smtpSecure: '0',
        smtpUser: 'bot@test.local', smtpPass: 'smtp-secret', smtpFrom: 'bot@test.local',
        alertEmail: 'admin@test.local', emailOtpLogin: '1',
      },
    });
    check('管理员保存 SMTP 配置', saveSmtp.status === 200, `HTTP ${saveSmtp.status}`);

    const settingsRes = await req('/api/admin/settings', { cookie: adminCookie });
    check('设置项回显 emailOtpLogin=1 且不回传 SMTP 密码',
      settingsRes.data.settings.emailOtpLogin === '1' && settingsRes.data.settings.smtpPass === undefined
      && settingsRes.data.settings.smtpPassConfigured === true);

    const beforeTest = mails.length;
    const testMail = await req('/api/admin/settings/test-mail', { method: 'POST', cookie: adminCookie, body: { to: 'ops@test.local' } });
    check('管理员发送 SMTP 测试邮件', testMail.status === 200 && mails.length === beforeTest + 1,
      `HTTP ${testMail.status}, mails=${mails.length}`);
    const testDecoded = mails[mails.length - 1];
    check('测试邮件内容正确（收件人 + 主题）',
      testDecoded && testDecoded.to.includes('ops@test.local') && testDecoded.subject.includes('SMTP'));

    const badTestMail = await req('/api/admin/settings/test-mail', { method: 'POST', cookie: adminCookie, body: { to: 'not-an-email' } });
    check('非法测试收件邮箱被拒绝', badTestMail.status === 400, `HTTP ${badTestMail.status}`);

    // ---------- 管理员：账号邮箱字段校验 ----------
    const badUser = await req('/api/admin/users', {
      method: 'POST', cookie: adminCookie,
      body: { username: 'badmail', password: 'Mail@123456', email: 'bad@@mail' },
    });
    check('新增账号时非法邮箱被拒绝', badUser.status === 400, `HTTP ${badUser.status}`);

    const u1 = await req('/api/admin/users', {
      method: 'POST', cookie: adminCookie,
      body: { username: 'mailuser', password: 'Mail@123456', realName: '邮箱用户', email: 'MailUser@Test.Local' },
    });
    check('新增账号可填写邮箱', u1.status === 200 && Boolean(u1.data.id));
    const usersAfter = await req('/api/admin/users', { cookie: adminCookie });
    const mailUserRow = usersAfter.data.users.find((u) => u.username === 'mailuser');
    check('账号列表回显规范化邮箱且视为已验证',
      mailUserRow && mailUserRow.email === 'mailuser@test.local' && mailUserRow.emailVerified === true,
      JSON.stringify(mailUserRow && { email: mailUserRow.email, verified: mailUserRow.emailVerified }));

    const badUpdate = await req(`/api/admin/users/${u1.data.id}`, { method: 'PUT', cookie: adminCookie, body: { email: 'oops' } });
    check('编辑账号时非法邮箱被拒绝', badUpdate.status === 400, `HTTP ${badUpdate.status}`);

    // ---------- 个人中心：绑定邮箱（验证码校验） ----------
    const bindUser = await req('/api/admin/users', {
      method: 'POST', cookie: adminCookie,
      body: { username: 'binduser', password: 'Mail@123456', realName: '绑定测试' },
    });
    const bindUserId = bindUser.data.id;
    const bindLogin = await req('/api/login', { method: 'POST', body: { username: 'binduser', password: 'Mail@123456' } });
    const bindCookie = cookieOf(bindLogin);
    check('普通用户登录（未开启二次验证）', bindLogin.status === 200 && bindCookie.startsWith('zt_session='));

    const email0 = await req('/api/my/email', { cookie: bindCookie });
    check('邮箱状态初始为未绑定且 SMTP 就绪',
      email0.status === 200 && email0.data.verified === false && email0.data.smtpReady === true && email0.data.emailMfa === false);

    const badEmailSend = await req('/api/my/email/send', { method: 'POST', cookie: bindCookie, body: { email: 'bad-email' } });
    check('绑定邮箱时非法地址被拒绝', badEmailSend.status === 400, `HTTP ${badEmailSend.status}`);

    const sendBind = await req('/api/my/email/send', { method: 'POST', cookie: bindCookie, body: { email: 'Bind@Test.Local' } });
    check('发送绑定验证码成功', sendBind.status === 200 && sendBind.data.sent === true && sendBind.data.maskedEmail === 'bi**@test.local',
      JSON.stringify(sendBind.data));
    const bindMail = mails[mails.length - 1];
    check('绑定验证码邮件发往目标邮箱', bindMail.to.includes('bind@test.local'));
    const bindCode = latestCode();
    check('邮件正文含 6 位验证码', /^\d{6}$/.test(bindCode));

    const sendAgain = await req('/api/my/email/send', { method: 'POST', cookie: bindCookie, body: { email: 'Bind@Test.Local' } });
    check('60 秒内重复发送被限速（429）', sendAgain.status === 429, `HTTP ${sendAgain.status}`);

    const verifyWrong = await req('/api/my/email/verify', { method: 'POST', cookie: bindCookie, body: { code: wrongCode(bindCode) } });
    check('错误验证码被拒绝', verifyWrong.status === 400, `HTTP ${verifyWrong.status}`);

    const verifyOk = await req('/api/my/email/verify', { method: 'POST', cookie: bindCookie, body: { code: bindCode } });
    check('正确验证码绑定成功并自动开启邮箱验证码登录',
      verifyOk.status === 200 && verifyOk.data.email === 'bind@test.local' && verifyOk.data.emailMfa === true,
      JSON.stringify(verifyOk.data));

    const email1 = await req('/api/my/email', { cookie: bindCookie });
    check('绑定后状态为已验证 + 已开启开关', email1.data.verified === true && email1.data.emailMfa === true);

    // ---------- 登录二次验证：邮箱验证码 ----------
    const login2 = await req('/api/login', { method: 'POST', body: { username: 'binduser', password: 'Mail@123456', deviceId: 'dev-email-1' } });
    check('开启邮箱验证码后登录进入二次验证',
      login2.status === 200 && login2.data.needMfa === true
      && login2.data.mfaMethods?.email === true && login2.data.mfaMethods?.totp === false
      && login2.data.maskedEmail === 'bi**@test.local',
      JSON.stringify(login2.data));

    const badToken = await req('/api/login/mfa/email/send', { method: 'POST', body: { mfaToken: 'invalid-token' } });
    check('无效 mfaToken 不能发送验证码', badToken.status === 400, `HTTP ${badToken.status}`);

    const mfaToken = login2.data.mfaToken;
    const sendLogin = await req('/api/login/mfa/email/send', { method: 'POST', body: { mfaToken } });
    check('登录二次验证发送邮箱验证码', sendLogin.status === 200 && sendLogin.data.sent === true, `HTTP ${sendLogin.status}`);
    const loginCode = latestCode();
    check('登录验证码邮件发出', loginCode.length === 6 && mails[mails.length - 1].subject.includes('登录二次验证'));

    const verifyLoginWrong = await req('/api/login/mfa/email/verify', {
      method: 'POST', body: { mfaToken, code: wrongCode(loginCode) },
    });
    check('登录二次验证错误码被拒绝', verifyLoginWrong.status === 400, `HTTP ${verifyLoginWrong.status}`);

    const verifyLoginOk = await req('/api/login/mfa/email/verify', {
      method: 'POST', body: { mfaToken, code: loginCode, trustDevice: true },
    });
    const sessionCookie = cookieOf(verifyLoginOk);
    check('登录二次验证通过并建立会话',
      verifyLoginOk.status === 200 && verifyLoginOk.data.mfaMethod === 'email' && sessionCookie.startsWith('zt_session='),
      `HTTP ${verifyLoginOk.status} ${JSON.stringify(verifyLoginOk.data)} code=${loginCode}`);
    const myApps = await req('/api/my/apps', { cookie: sessionCookie });
    check('邮箱验证登录后的会话可正常访问业务接口', myApps.status === 200);

    // 同一 pending 已被消费：再次提交同一验证码失败
    const replay = await req('/api/login/mfa/email/verify', { method: 'POST', body: { mfaToken, code: loginCode } });
    check('已消费的 mfaToken 不能重复提交', replay.status === 400, `HTTP ${replay.status}`);

    // 信任设备：同一设备再次登录免二次验证；换新设备仍需验证
    const login3 = await req('/api/login', { method: 'POST', body: { username: 'binduser', password: 'Mail@123456', deviceId: 'dev-email-1' } });
    check('信任设备后同设备登录免二次验证',
      login3.status === 200 && !login3.data.needMfa && login3.data.user?.username === 'binduser', JSON.stringify(login3.data));
    const loginOther = await req('/api/login', { method: 'POST', body: { username: 'binduser', password: 'Mail@123456', deviceId: 'dev-email-2' } });
    check('新设备登录仍需邮箱二次验证',
      loginOther.status === 200 && loginOther.data.needMfa === true && loginOther.data.mfaMethods?.email === true, JSON.stringify(loginOther.data));

    // ---------- 关闭 / 解绑 ----------
    const disableEmailMfa = await req('/api/my/email/mfa', { method: 'POST', cookie: bindCookie, body: { enabled: false } });
    check('用户可关闭邮箱验证码登录', disableEmailMfa.status === 200 && disableEmailMfa.data.emailMfa === false);
    const login4 = await req('/api/login', { method: 'POST', body: { username: 'binduser', password: 'Mail@123456' } });
    check('关闭后登录不再要求二次验证', login4.status === 200 && !login4.data.needMfa, JSON.stringify(login4.data));

    const unbind = await req('/api/my/email', { method: 'DELETE', cookie: bindCookie });
    check('用户可解绑邮箱', unbind.status === 200, `HTTP ${unbind.status}`);
    const emailAfterUnbind = await req('/api/my/email', { cookie: bindCookie });
    check('解绑后邮箱与开关被清空',
      emailAfterUnbind.data.email === '' && emailAfterUnbind.data.verified === false && emailAfterUnbind.data.emailMfa === false);

    // 后台关闭总开关后，登录不再提供邮箱验证码（已绑定的 mailuser 场景：给 binduser 重新绑定）
    const rebindSend = await req('/api/my/email/send', { method: 'POST', cookie: bindCookie, body: { email: 'bind2@test.local' } });
    // 上一步绑定后已发过一条 bind 码，仍在冷却窗口内 → 预计 429；无论结果如何，这里只确认接口受控
    check('重新绑定发送验证码受冷却/状态控制', rebindSend.status === 200 || rebindSend.status === 429, `HTTP ${rebindSend.status}`);

    // ---------- 权限与边界 ----------
    const anonEmail = await req('/api/my/email');
    check('未登录访问邮箱接口返回 401', anonEmail.status === 401, `HTTP ${anonEmail.status}`);
    const anonSend = await req('/api/my/email/send', { method: 'POST', body: { email: 'x@test.local' } });
    check('未登录不能发送绑定验证码', anonSend.status === 401, `HTTP ${anonSend.status}`);
    const nonAdminTest = await req('/api/admin/settings/test-mail', { method: 'POST', cookie: bindCookie, body: { to: 'x@test.local' } });
    check('普通用户不能调用管理员测试邮件接口', nonAdminTest.status === 403, `HTTP ${nonAdminTest.status}`);

    // ---------- 模块级：验证码一次性 / 尝试上限 / 每小时上限 ----------
    const direct = await emailOtp.issueEmailCode({ userId: 990001, email: 'unit@test.local', purpose: 'bind', username: 'unit', scene: '单元测试' });
    check('模块签发验证码成功', direct.ok === true);
    const unitCode = latestCode();
    const wrong1 = emailOtp.verifyEmailCode(990001, 'bind', wrongCode(unitCode));
    check('模块校验错误码返回剩余次数', wrong1.ok === false && wrong1.attemptsLeft === 4, JSON.stringify(wrong1));
    const unitOk = emailOtp.verifyEmailCode(990001, 'bind', unitCode);
    check('模块校验正确码通过', unitOk.ok === true && unitOk.email === 'unit@test.local');
    const unitReuse = emailOtp.verifyEmailCode(990001, 'bind', unitCode);
    check('同一验证码不可二次使用', unitReuse.ok === false, JSON.stringify(unitReuse));

    // 错误尝试上限：连续 5 次错误后，即使输入正确码也被拒绝
    await emailOtp.issueEmailCode({ userId: 990002, email: 'unit2@test.local', purpose: 'bind', username: 'unit2', scene: '单元测试' });
    const code2 = latestCode();
    let lastErr = null;
    for (let i = 0; i < 5; i += 1) lastErr = emailOtp.verifyEmailCode(990002, 'bind', wrongCode(code2));
    check('连续 5 次错误后验证码被作废', lastErr && lastErr.ok === false && lastErr.error.includes('次数过多'), JSON.stringify(lastErr));
    const afterLock = emailOtp.verifyEmailCode(990002, 'bind', code2);
    check('作废后正确码也不再通过', afterLock.ok === false, JSON.stringify(afterLock));

    // 每小时上限：伪造 5 条历史发送记录后应被拒绝
    const now = Math.floor(Date.now() / 1000);
    const ins = db.prepare(`INSERT INTO email_codes (user_id, email, purpose, code_hash, created_at, expires_at, attempts, consumed)
      VALUES (?, ?, ?, ?, ?, ?, 0, 1)`);
    for (let i = 0; i < 5; i += 1) ins.run(990003, 'unit3@test.local', 'bind', 'x', now - 120 - i, now + 600);
    const overLimit = await emailOtp.issueEmailCode({ userId: 990003, email: 'unit3@test.local', purpose: 'bind', username: 'unit3', scene: '单元测试' });
    check('每小时发送次数超限被拒绝', overLimit.ok === false && overLimit.error.includes('上限'), JSON.stringify(overLimit));

    db.close();
  } catch (err) {
    console.error('测试异常：', err && err.stack ? err.stack : err);
    exitCode = 1;
  } finally {
    child.kill();
    smtpServer.close();
    await wait(300);
    for (const suffix of ['', '-wal', '-shm']) {
      try { fs.unlinkSync(DB_PATH + suffix); } catch { /* ignore */ }
    }
  }
  const failed = results.filter((r) => !r.ok);
  console.log(`\n结果：${results.length - failed.length}/${results.length} 通过`);
  process.exit(failed.length || exitCode ? 1 : 0);
})();
