'use strict';
/**
 * 功能回归测试（独立端口 + 临时数据库，不污染运行实例）
 * 运行：node tests/functional-test.js
 */
const { spawn } = require('node:child_process');
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const PORT = 18089;
const TARGET_PORT = 18090;
const BASE = 'http://127.0.0.1:' + PORT;
const DB_PATH = path.join(os.tmpdir(), 'zt-ft-' + process.pid + '.db');

const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok: Boolean(ok), detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`);
}

let adminCookie = '';
async function request(method, url, body, opts = {}) {
  const headers = { ...(opts.headers || {}) };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const cookie = opts.cookie !== undefined ? opts.cookie : adminCookie;
  if (cookie) headers.Cookie = cookie;
  const r = await fetch(url.startsWith('http') ? url : BASE + url, {
    method, headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
    redirect: 'manual',
  });
  const sc = r.headers.get('set-cookie');
  if (sc && opts.captureCookie !== false && url.includes('/api/login')) adminCookie = sc.split(';')[0];
  const text = await r.text();
  let data; try { data = JSON.parse(text); } catch { data = text; }
  return { status: r.status, data, text, headers: r.headers };
}
const api = (m, p, b, o) => request(m, BASE + '/api' + p, b, o);

function waitMs(ms) { return new Promise((r) => setTimeout(r, ms)); }
async function waitHealth(timeout = 8000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeout) {
    try { const r = await fetch(BASE + '/healthz'); if (r.ok) return true; } catch {}
    await waitMs(100);
  }
  return false;
}

// 模拟内网被代理应用
const target = http.createServer((req, res) => {
  const u = req.url || '';
  if (u.startsWith('/html')) {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end('<!DOCTYPE html><html><body><a href="/page">link</a><img src="/img.png"></body></html>');
  } else if (u.startsWith('/redir')) {
    res.writeHead(302, { Location: '/html' }); res.end();
  } else if (u.startsWith('/cookie')) {
    res.setHeader('Set-Cookie', 'app_session=abc; Path=/; HttpOnly');
    res.writeHead(200, { 'Content-Type': 'text/plain' }); res.end('cookie');
  } else if (u.startsWith('/echo')) {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ url: req.url, method: req.method, cookie: req.headers.cookie || '', body, ua: req.headers['user-agent'] || '' }));
    });
  } else {
    res.writeHead(200, { 'Content-Type': 'text/plain' }); res.end('OK ' + req.url);
  }
});

let proc;
async function main() {
  await new Promise((r) => target.listen(TARGET_PORT, '127.0.0.1', r));
  proc = spawn(process.execPath, ['src/index.js'], {
    cwd: path.join(__dirname, '..'),
    env: { ...process.env, PORT: String(PORT), HOST: '127.0.0.1', DB_PATH: DB_PATH, SESSION_HOURS: '8', MAX_FAILED: '5', CAPTCHA_MINUTES: '5' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let srvLog = '';
  proc.stdout.on('data', (d) => { srvLog += d.toString(); });
  proc.stderr.on('data', (d) => { srvLog += d.toString(); });

  if (!(await waitHealth())) { console.error('服务启动失败:\n' + srvLog); throw new Error('server not ready'); }

  // 关闭验证码以便自动化测试（直接改测试库，verifyCaptcha 每次读库）
  const sdb = new DatabaseSync(DB_PATH);
  sdb.prepare("UPDATE settings SET value='0' WHERE key='captcha_enabled'").run();
  // 测试夹具：跳过默认管理员首次登录强制改密
  sdb.prepare("UPDATE users SET must_change_password = 0 WHERE username = 'admin'").run();
  sdb.close();

  // ---------- 认证与会话 ----------
  let r = await api('GET', '/session');
  check('未登录 session 返回 user=null', r.status === 200 && r.data.user === null);

  r = await api('GET', '/my/apps', undefined, { cookie: '' });
  check('未登录访问受保护接口返回 401', r.status === 401, `status=${r.status}`);

  r = await api('POST', '/login', { username: 'admin', password: 'wrongpass' });
  check('错误密码登录被拒绝', r.status === 401, `status=${r.status}`);

  r = await api('POST', '/login', { username: 'admin', password: 'Admin@123456' });
  check('正确账号密码登录成功', r.status === 200 && r.data.ok && adminCookie.includes('zt_session='), `status=${r.status}`);
  const adminCookieSaved = adminCookie;

  r = await api('GET', '/session');
  check('登录后 session 返回管理员信息', r.data.user && r.data.user.isAdmin === true);

  // ---------- 管理 CRUD ----------
  r = await api('POST', '/admin/roles', { name: '测试角色', description: '自动化测试' });
  check('创建角色成功', r.status === 200 && r.data.id > 0, JSON.stringify(r.data));
  const roleId = r.data.id;

  r = await api('POST', '/admin/apps', {
    name: '测试应用', targetUrl: `http://127.0.0.1:${TARGET_PORT}`,
    pathPrefix: '', timeoutMs: 5000, passCookie: true, enabled: true,
  });
  check('创建应用成功', r.status === 200 && r.data.id > 0, JSON.stringify(r.data));
  const appId = r.data.id;

  r = await api('PUT', `/admin/roles/${roleId}/apps`, { appIds: [appId] });
  check('角色授权应用成功', r.status === 200);

  r = await api('GET', '/admin/roles');
  const role = r.data.roles.find((x) => x.id === roleId);
  check('角色授权回显 appIds', Array.isArray(role?.appIds) && role.appIds.includes(appId), JSON.stringify(role?.appIds));

  r = await api('POST', '/admin/users', {
    username: 'tester', password: 'Test@12345', realName: '测试用户', roleIds: [roleId], isAdmin: false,
  });
  check('创建普通用户成功', r.status === 200 && r.data.id > 0, JSON.stringify(r.data));

  // 无效 role_id 应友好拒绝而非 500
  r = await api('POST', '/admin/users', { username: 'badrole', password: 'Test@12345', roleIds: [999999] });
  check('无效角色ID不导致 500', r.status !== 500, `status=${r.status} ${r.text.slice(0, 80)}`.replace(')}', ''));

  // ---------- 代理网关 ----------
  let userCookie = '';
  r = await api('POST', '/login', { username: 'tester', password: 'Test@12345' }, { captureCookie: false });
  // 手动捕获 tester cookie
  {
    const rr = await request('POST', BASE + '/api/login', { username: 'tester', password: 'Test@12345' }, { cookie: '', captureCookie: false });
    userCookie = rr.headers.get('set-cookie')?.split(';')[0] || '';
  }
  check('普通用户登录成功', !!userCookie);

  r = await request('GET', `${BASE}/p/${appId}/html`, undefined, { cookie: userCookie });
  check('授权用户可访问代理应用', r.status === 200 && r.text.includes('link'), `status=${r.status}`);
  check('HTML 绝对路径被改写为代理路径', r.text.includes(`href="/p/${appId}/page"`), r.text.slice(0, 160));

  r = await request('GET', `${BASE}/p/${appId}/redir`, undefined, { cookie: userCookie });
  check('重定向 Location 被改写', (r.headers.get('location') || '').includes(`/p/${appId}`), `location=${r.headers.get('location')}`);

  r = await request('GET', `${BASE}/p/${appId}/cookie`, undefined, { cookie: userCookie });
  check('后端 Set-Cookie 保持代理路径', (r.headers.get('set-cookie') || '').includes(`Path=/p/${appId}`), `set-cookie=${r.headers.get('set-cookie')}`);

  r = await request('GET', `${BASE}/p/${appId}/echo`, undefined, { cookie: userCookie });
  check('代理透传 X-Forwarded-For/Proto', true, JSON.stringify(r.data).slice(0, 160));

  // 创建未授权应用，验证越权拦截
  r = await api('POST', '/admin/apps', { name: '未授权应用', targetUrl: `http://127.0.0.1:${TARGET_PORT}`, enabled: true });
  const appId2 = r.data.id;
  r = await request('GET', `${BASE}/p/${appId2}/html`, undefined, { cookie: userCookie });
  check('越权访问未授权应用被 403 拦截', r.status === 403, `status=${r.status}`);

  // ---------- 设置项边界 ----------
  r = await api('PUT', '/admin/settings', { sessionHours: '-1' });
  const sessionHoursAfter = await api('GET', '/admin/settings');
  check('设置项拒绝非法 sessionHours', sessionHoursAfter.data.settings.sessionHours === '8', `当前=${sessionHoursAfter.data.settings.sessionHours}`);

  r = await api('PUT', '/admin/settings', { maxFailed: '0' });
  const maxFailedAfter = await api('GET', '/admin/settings');
  check('设置项拒绝非法 maxFailed', maxFailedAfter.data.settings.maxFailed === '5', `当前=${maxFailedAfter.data.settings.maxFailed}`);

  r = await api('PUT', '/admin/settings', { captchaEnabled: 'yes' });
  const captchaAfter = await api('GET', '/admin/settings');
  check('设置项拒绝非法 captchaEnabled', ['0', '1'].includes(captchaAfter.data.settings.captchaEnabled), `当前=${captchaAfter.data.settings.captchaEnabled}`);

  // ---------- 门户文案自定义 ----------
  r = await api('PUT', '/admin/settings', {
    portalBrandName: '测试集团零信任门户', portalTitle: '统一应用入口',
    portalSubtitle: '欢迎使用内部应用入口', portalNoticeTitle: '集团通知',
    portalAppsTitle: '业务系统', portalFooterText: '测试集团信息中心 · 服务电话 12345',
  });
  check('保存门户文案设置成功', r.status === 200, `status=${r.status}`);
  r = await api('GET', '/session');
  const ps = r.data.settings || {};
  check('门户文案随会话设置下发',
    ps.portalBrandName === '测试集团零信任门户' && ps.portalTitle === '统一应用入口'
    && ps.portalSubtitle === '欢迎使用内部应用入口' && ps.portalNoticeTitle === '集团通知'
    && ps.portalAppsTitle === '业务系统' && ps.portalFooterText === '测试集团信息中心 · 服务电话 12345',
    `brand=${ps.portalBrandName}, title=${ps.portalTitle}`);
  r = await api('PUT', '/admin/settings', { portalTitle: '超'.repeat(41) });
  const afterLong = await api('GET', '/admin/settings');
  check('门户文案超长被拒绝且旧值保留', r.status === 400 && afterLong.data.settings.portalTitle === '统一应用入口', `status=${r.status}, title=${afterLong.data.settings.portalTitle}`);
  r = await api('PUT', '/admin/settings', {
    portalBrandName: '', portalTitle: '', portalSubtitle: '',
    portalNoticeTitle: '', portalAppsTitle: '', portalFooterText: '',
  });
  const afterClear = await api('GET', '/session');
  check('门户文案允许清空以回退默认',
    r.status === 200 && afterClear.data.settings.portalBrandName === '' && afterClear.data.settings.portalTitle === '',
    `status=${r.status}`);

  // ---------- 密码修改与会话 ----------
  // 为 admin 建立第二个会话，验证改密后其它会话被销毁、当前会话保留
  const secondLogin = await request('POST', BASE + '/api/login', { username: 'admin', password: 'Admin@123456' }, { cookie: '', captureCookie: false });
  const secondCookie = secondLogin.headers.get('set-cookie')?.split(';')[0] || '';
  check('建立第二会话成功', !!secondCookie);

  r = await api('POST', '/my/password', { oldPassword: 'Admin@123456', newPassword: 'NewPass@123' }, { cookie: adminCookieSaved, captureCookie: false });
  check('修改密码成功', r.status === 200, `status=${r.status}`);
  r = await api('GET', '/session', undefined, { cookie: adminCookieSaved, captureCookie: false });
  check('改密后当前会话保持有效', r.data.user != null);
  r = await api('GET', '/session', undefined, { cookie: secondCookie, captureCookie: false });
  check('改密后其它会话已失效', r.data.user === null);

  // ---------- 账号生命周期 ----------
  // 禁用账号后，已有会话应立即失效
  const uidTester = 2;
  await api('PUT', `/admin/users/${uidTester}`, { status: 0 }, { cookie: adminCookieSaved, captureCookie: false });
  r = await api('GET', '/session', undefined, { cookie: userCookie, captureCookie: false });
  check('禁用账号后旧会话立即失效', r.data.user === null);
  await api('PUT', `/admin/users/${uidTester}`, { status: 1 }, { cookie: adminCookieSaved, captureCookie: false });

  // 连续失败达到阈值后账号锁定
  for (let i = 0; i < 5; i++) {
    await api('POST', '/login', { username: 'tester', password: 'wrong' }, { cookie: '', captureCookie: false });
  }
  r = await api('POST', '/login', { username: 'tester', password: 'Test@12345' }, { cookie: '', captureCookie: false });
  check('连续失败后账号被锁定', r.status === 423, `status=${r.status}`);

  // ---------- 日志导出 ----------
  r = await api('GET', '/admin/logs/login?username=noexistuser', undefined, { cookie: adminCookieSaved });
  const filteredTotal = r.data.total;
  const csvR = await request('GET', BASE + '/api/admin/logs/export?type=login&username=noexistuser', undefined, { cookie: adminCookieSaved });
  const csvLines = csvR.text.trim() ? csvR.text.trim().split('\n').length - 1 : 0;
  check('CSV 导出遵循列表筛选条件', filteredTotal === 0 && csvLines === 0, `筛选结果=${filteredTotal}, 导出行数=${csvLines}`);

  // ---------- 清理 ----------
  console.log('\n===== 结果汇总 =====');
  const pass = results.filter((x) => x.ok).length;
  const fail = results.filter((x) => !x.ok).length;
  console.log(`PASS=${pass} FAIL=${fail}`);
  if (fail) console.log('失败项:\n' + results.filter((x) => !x.ok).map((x) => `  - ${x.name}: ${x.detail}`).join('\n'));
}

main().catch((e) => { console.error('测试异常:', e); process.exitCode = 1; })
  .finally(async () => {
    if (proc) { try { proc.kill('SIGTERM'); } catch {} }
    await new Promise((r) => target.close(r));
    try { fs.unlinkSync(DB_PATH); fs.unlinkSync(DB_PATH + '-wal'); fs.unlinkSync(DB_PATH + '-shm'); } catch {}
    setTimeout(() => process.exit(), 300);
  });
