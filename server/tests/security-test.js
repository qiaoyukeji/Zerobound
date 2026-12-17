'use strict';

/**
 * 安全回归测试（独立端口 + 临时数据库，不影响运行实例）
 * 覆盖本轮安全审计修复点：
 *   1) 强制 MFA 未绑定时：会话受限（不能访问应用 / 管理后台），绑定后恢复
 *   2) MFA 待验证会话失败次数上限 + TOTP 重放拒绝
 *   3) CSV 导出公式注入转义
 *   4) 重置密码后撤销既有会话
 *   5) JSON 解析错误不回显内部细节
 *   6) 设置接口不回传 SMTP 密码明文
 * 运行：cd server && node tests/security-test.js
 */
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const PORT = 18160;
const BASE = 'http://127.0.0.1:' + PORT;
const DB_PATH = path.join(os.tmpdir(), 'zt-security-' + process.pid + '.db');
process.env.DB_PATH = DB_PATH; // 让直接 require 的模块（mfa/db）连到同一个临时库

const { DatabaseSync } = require('node:sqlite');
const mfa = require('../src/mfa');
const { csvCell } = require('../src/util');

const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok: Boolean(ok) });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function req(p, { method = 'GET', cookie, body, raw } = {}) {
  const headers = {};
  if (cookie) headers.Cookie = cookie;
  let payload;
  if (raw !== undefined) { headers['Content-Type'] = 'application/json'; payload = raw; }
  else if (body !== undefined) { headers['Content-Type'] = 'application/json'; payload = JSON.stringify(body); }
  const res = await fetch(BASE + p, { method, headers, body: payload, redirect: 'manual' });
  const text = await res.text();
  let data;
  try { data = JSON.parse(text); } catch { data = { text }; }
  return { status: res.status, data, headers: res.headers, setCookie: res.headers.get('set-cookie') };
}
const cookieOf = (r) => (r.setCookie || '').split(';')[0];

(async () => {
  // ---------- 单元级检查 ----------
  const adminRow = (() => {
    const d = new DatabaseSync(DB_PATH);
    const row = d.prepare("SELECT id FROM users WHERE username = 'admin'").get();
    d.close();
    return row;
  })();

  // TOTP 重放：同一码只允许成功一次
  const secret = mfa.generateSecret();
  const code = mfa.generateCode(secret);
  const first = mfa.verifyMfa(adminRow.id, secret, code);
  const second = mfa.verifyMfa(adminRow.id, secret, code);
  check('TOTP 首次校验通过', first.ok === true, JSON.stringify(first));
  check('TOTP 同码重放被拒绝', second.ok === false && second.replay === true, JSON.stringify(second));

  // CSV 公式注入转义
  check('CSV 转义 = 开头公式', csvCell('=2+2') === "'=2+2", csvCell('=2+2'));
  check('CSV 转义 @ 开头公式', csvCell('@SUM(A1)') === "'@SUM(A1)");
  check('CSV 保留普通文本', csvCell('normal') === 'normal');
  check('CSV 带换行单元格仍加引号', csvCell('a\nb') === '"a\nb"');

  // ---------- 启动独立服务 ----------
  const child = spawn(process.execPath, ['src/index.js'], {
    cwd: path.join(__dirname, '..'),
    env: { ...process.env, PORT: String(PORT), HOST: '127.0.0.1', DB_PATH },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const logs = [];
  child.stdout.on('data', (d) => logs.push(String(d)));
  child.stderr.on('data', (d) => logs.push(String(d)));

  try {
    let ready = false;
    for (let i = 0; i < 80 && !ready; i++) {
      try { ready = (await fetch(BASE + '/healthz')).ok; } catch { /* retry */ }
      if (!ready) await wait(200);
    }
    check('独立实例启动', ready);

    const db = new DatabaseSync(DB_PATH);
    db.prepare("UPDATE settings SET value = '0' WHERE key = 'captcha_enabled'").run();
    // 测试夹具：跳过默认管理员首次登录强制改密
    db.prepare("UPDATE users SET must_change_password = 0 WHERE username = 'admin'").run();

    const adminLogin = await req('/api/login', { method: 'POST', body: { username: 'admin', password: 'Admin@123456' } });
    const adminCookie = cookieOf(adminLogin);
    check('管理员登录', adminLogin.status === 200 && adminCookie.startsWith('zt_session='));

    // 设置回显不回传 SMTP 密码明文
    db.prepare("UPDATE settings SET value = 'smtp-secret-xyz' WHERE key = 'smtp_pass'").run();
    const settingsRes = await req('/api/admin/settings', { cookie: adminCookie });
    check('设置接口不回传 SMTP 密码明文',
      settingsRes.status === 200 && settingsRes.data.settings.smtpPass === undefined
      && settingsRes.data.settings.smtpPassConfigured === true && !JSON.stringify(settingsRes.data).includes('smtp-secret-xyz'));
    db.prepare("UPDATE settings SET value = '' WHERE key = 'smtp_pass'").run();

    // 建应用 + 建普通用户并直接授权应用
    const appRes = await req('/api/admin/apps', { method: 'POST', cookie: adminCookie, body: { name: '安全测试应用', targetUrl: 'http://127.0.0.1:18161' } });
    const appId = appRes.data.id;
    const userRes = await req('/api/admin/users', { method: 'POST', cookie: adminCookie, body: { username: 'sec_user', password: 'Sec@123456', realName: '安全测试用户' } });
    const userId = userRes.data.id;
    await req(`/api/admin/users/${userId}/apps`, { method: 'PUT', cookie: adminCookie, body: { appIds: [appId] } });
    check('测试数据准备完成', Boolean(appId) && Boolean(userId));

    // 开启强制 MFA
    const setMfa = await req('/api/admin/settings', { method: 'PUT', cookie: adminCookie, body: { mfaMode: 'required' } });
    check('开启 mfa_mode=required', setMfa.status === 200);

    // 未绑定用户登录 → 受限会话
    const uLogin = await req('/api/login', { method: 'POST', body: { username: 'sec_user', password: 'Sec@123456' } });
    const uCookie = cookieOf(uLogin);
    check('强制 MFA 登录返回需绑定标记', uLogin.status === 200 && uLogin.data.mfaEnrollmentRequired === true);

    const proxied = await req(`/p/${appId}/`, { cookie: uCookie });
    check('受限会话访问应用被 403 拦截', proxied.status === 403 && String(proxied.data.text || '').includes('双因素'), `HTTP ${proxied.status}`);

    const adminAsUser = await req('/api/admin/users', { cookie: uCookie });
    check('受限会话访问管理后台被拒绝', adminAsUser.status === 403, `HTTP ${adminAsUser.status}`);

    // 完成 MFA 绑定后，同一会话恢复访问
    const setup = await req('/api/my/mfa/setup', { method: 'POST', cookie: uCookie, body: {} });
    const setupToken = setup.data.setupToken;
    const setupSecret = setup.data.secret;
    const enableCode = mfa.generateCode(setupSecret);
    const enable = await req('/api/my/mfa/enable', { method: 'POST', cookie: uCookie, body: { setupToken, code: enableCode } });
    check('受限会话可完成 MFA 绑定', enable.status === 200 && Array.isArray(enable.data.recoveryCodes));

    const afterBind = await req(`/p/${appId}/`, { cookie: uCookie });
    check('绑定 MFA 后应用访问恢复放行', afterBind.status !== 403 && !String(afterBind.data?.text || '').includes('双因素'), `HTTP ${afterBind.status}`);

    // 恢复可选模式（仍用管理员旧会话）
    await req('/api/admin/settings', { method: 'PUT', cookie: adminCookie, body: { mfaMode: 'optional' } });

    // MFA 待验证会话失败上限（同一 pending 连续失败 5 次后失效）
    const mfaLogin = await req('/api/login', { method: 'POST', body: { username: 'sec_user', password: 'Sec@123456', deviceId: 'sec-dev-new' } });
    const mfaToken = mfaLogin.data.mfaToken;
    check('已绑定用户登录进入二次验证', mfaLogin.status === 200 && mfaLogin.data.needMfa === true && Boolean(mfaToken));
    let lastStatus = 0;
    for (let i = 0; i < 5; i += 1) {
      const bad = await req('/api/login/mfa', { method: 'POST', body: { mfaToken, code: '00000' + (i % 9) } });
      lastStatus = bad.status;
    }
    const afterLock = await req('/api/login/mfa', { method: 'POST', body: { mfaToken, code: mfa.generateCode(setupSecret) } });
    check('MFA 失败次数超限后 pending 失效', afterLock.status === 400 && String(afterLock.data.error || '').includes('过期'), `HTTP ${afterLock.status} ${afterLock.data.error || ''}`);

    // 重置密码撤销既有会话
    const rstUser = await req('/api/admin/users', { method: 'POST', cookie: adminCookie, body: { username: 'sec_reset', password: 'Reset@12345', realName: '重置测试' } });
    const rstId = rstUser.data.id;
    const rstLogin = await req('/api/login', { method: 'POST', body: { username: 'sec_reset', password: 'Reset@12345' } });
    const rstCookie = cookieOf(rstLogin);
    const okBefore = await req('/api/my/apps', { cookie: rstCookie });
    await req(`/api/admin/users/${rstId}/reset-password`, { method: 'POST', cookie: adminCookie, body: { password: 'NewPass@12345' } });
    const okAfter = await req('/api/my/apps', { cookie: rstCookie });
    check('重置密码后被重置账号旧会话失效', okBefore.status === 200 && okAfter.status === 401, `before=${okBefore.status} after=${okAfter.status}`);

    // JSON 解析错误不泄露内部报错
    const badJson = await req('/api/login', { method: 'POST', raw: '{bad' });
    check('非法 JSON 返回通用提示', badJson.status === 400 && badJson.data.error === '请求体不是合法的 JSON', String(badJson.data.error || ''));

    db.close();
  } catch (err) {
    console.error('安全测试异常:', err);
    results.push({ name: '测试执行异常', ok: false });
  } finally {
    child.kill();
    try { fs.unlinkSync(DB_PATH); fs.unlinkSync(DB_PATH + '-wal'); fs.unlinkSync(DB_PATH + '-shm'); } catch { /* ignore */ }
  }

  const failed = results.filter((r) => !r.ok);
  console.log(`\n结果：${results.length - failed.length}/${results.length} 通过`);
  if (failed.length) {
    console.log('失败项：' + failed.map((f) => f.name).join('、'));
    console.log('--- server log tail ---');
    console.log(logs.join('').trim().split('\n').slice(-8).join('\n'));
  }
  process.exitCode = failed.length ? 1 : 0;
})();
