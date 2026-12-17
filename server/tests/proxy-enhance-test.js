'use strict';
/**
 * 代理增强回归测试：自定义 Header 规则 / 内层正向代理 / 应用图标字段
 * 运行：cd server && node tests/proxy-enhance-test.js
 * 使用独立端口与临时数据库，不影响运行中的实例。
 */
const { spawn } = require('node:child_process');
const http = require('node:http');
const net = require('node:net');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const PORT = 18121;
const TARGET_PORT = 18122;
const CONNECT_PORT = 18123;
const BASE = 'http://127.0.0.1:' + PORT;
const DB_PATH = path.join(os.tmpdir(), 'zt-proxy-enhance-' + process.pid + '.db');

const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok: Boolean(ok), detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`);
}
function waitMs(ms) { return new Promise((r) => setTimeout(r, ms)); }
async function waitHealth(timeout = 8000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeout) {
    try { const r = await fetch(BASE + '/healthz'); if (r.ok) return true; } catch { /* retry */ }
    await waitMs(100);
  }
  return false;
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

// 模拟内网应用：回显请求头，并返回一个敏感响应头供规则删除
const target = http.createServer((req, res) => {
  res.setHeader('X-Upstream-Secret', 'should-be-removed');
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({
    url: req.url,
    headers: Object.fromEntries(Object.entries(req.headers).map(([k, v]) => [k, String(v)])),
  }));
});

// 模拟内网正向代理（仅 CONNECT）
let connectCount = 0;
const connectProxy = http.createServer((req, res) => { res.writeHead(400); res.end(); });
connectProxy.on('connect', (req, clientSocket, head) => {
  connectCount += 1;
  const [host, port] = String(req.url || '').split(':');
  const upstream = net.connect(Number(port), host, () => {
    clientSocket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
    if (head && head.length) upstream.write(head);
    upstream.pipe(clientSocket);
    clientSocket.pipe(upstream);
  });
  upstream.on('error', () => clientSocket.destroy());
  clientSocket.on('error', () => upstream.destroy());
});

let proc;
let srvLog = '';
async function main() {
  await Promise.all([
    new Promise((r) => target.listen(TARGET_PORT, '127.0.0.1', r)),
    new Promise((r) => connectProxy.listen(CONNECT_PORT, '127.0.0.1', r)),
  ]);
  proc = spawn(process.execPath, ['src/index.js'], {
    cwd: path.join(__dirname, '..'),
    env: { ...process.env, PORT: String(PORT), HOST: '127.0.0.1', DB_PATH: DB_PATH, SESSION_HOURS: '8' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  proc.stdout.on('data', (d) => { srvLog += d.toString(); });
  proc.stderr.on('data', (d) => { srvLog += d.toString(); });
  if (!(await waitHealth())) { console.error('服务启动失败:\n' + srvLog); throw new Error('server not ready'); }

  const sdb = new DatabaseSync(DB_PATH);
  sdb.prepare("UPDATE settings SET value='0' WHERE key='captcha_enabled'").run();
  // 测试夹具：跳过默认管理员首次登录强制改密
  sdb.prepare("UPDATE users SET must_change_password = 0 WHERE username = 'admin'").run();
  sdb.close();

  let r = await api('POST', '/login', { username: 'admin', password: 'Admin@123456' });
  check('管理员登录成功', r.status === 200, `status=${r.status}`);
  r = await api('POST', '/admin/roles', { name: '代理增强测试角色' });
  const roleId = r.data.id;
  check('创建角色成功', r.status === 200 && roleId > 0);

  // ---------- Header 规则 ----------
  const headerRules = [
    { direction: 'request', action: 'set', name: 'X-Real-User', value: '{username}' },
    { direction: 'request', action: 'set', name: 'X-Tenant', value: 'static-{appId}' },
    { direction: 'request', action: 'set', name: 'X-Forwarded-Proto', value: 'https' },
    { direction: 'request', action: 'remove', name: 'X-Remove-Me', value: '' },
    { direction: 'response', action: 'set', name: 'X-App-Tag', value: 'portal-{appId}' },
    { direction: 'response', action: 'remove', name: 'X-Upstream-Secret', value: '' },
  ];
  r = await api('POST', '/admin/apps', {
    name: 'Header规则应用', icon: 'Grid',
    targetUrl: `http://127.0.0.1:${TARGET_PORT}`,
    headerRules, upstreamProxy: '', enabled: true,
  });
  check('创建带 Header 规则与图标的应用成功', r.status === 200 && r.data.id > 0, r.text.slice(0, 160));
  const appId = r.data.id;
  await api('PUT', `/admin/roles/${roleId}/apps`, { appIds: [appId] });
  await api('POST', '/admin/users', {
    username: 'hdruser', password: 'Header@12345', realName: 'Header 用户', roleIds: [roleId],
  });
  const login = await request('POST', BASE + '/api/login',
    { username: 'hdruser', password: 'Header@12345' }, { cookie: '', captureCookie: false });
  const userCookie = login.headers.get('set-cookie')?.split(';')[0] || '';
  check('测试用户登录成功', Boolean(userCookie));

  r = await request('GET', `${BASE}/p/${appId}/echo`, undefined, {
    cookie: userCookie, headers: { 'X-Remove-Me': 'should-be-gone' },
  });
  const echoed = r.data?.headers || {};
  check('请求 Header 占位符 {username} 生效', echoed['x-real-user'] === 'hdruser', JSON.stringify(echoed['x-real-user']));
  check('请求 Header 占位符 {appId} 生效', echoed['x-tenant'] === `static-${appId}`, JSON.stringify(echoed['x-tenant']));
  check('请求 Header 可覆盖默认 X-Forwarded-Proto', echoed['x-forwarded-proto'] === 'https', JSON.stringify(echoed['x-forwarded-proto']));
  check('请求 Header 删除规则生效', echoed['x-remove-me'] === undefined, JSON.stringify(echoed['x-remove-me']));
  check('响应 Header 设置规则生效', r.headers.get('x-app-tag') === `portal-${appId}`, String(r.headers.get('x-app-tag')));
  check('响应 Header 删除规则生效', r.headers.get('x-upstream-secret') === null, String(r.headers.get('x-upstream-secret')));

  // ---------- 图标与配置回显 ----------
  r = await api('GET', '/admin/apps');
  const stored = r.data.apps.find((a) => a.id === appId);
  check('应用列表回显自定义图标', stored?.icon === 'Grid', String(stored?.icon));
  check('应用列表回显结构化 Header 规则', Array.isArray(stored?.headerRules) && stored.headerRules.length === 6,
    `count=${stored?.headerRules?.length}`);
  const userApps = await api('GET', '/my/apps', undefined, { cookie: userCookie });
  check('员工门户应用列表包含图标字段', userApps.data.apps?.some((a) => a.id === appId && a.icon === 'Grid'));

  // ---------- 配置校验 ----------
  r = await api('POST', '/admin/apps', {
    name: '非法Header', targetUrl: `http://127.0.0.1:${TARGET_PORT}`,
    headerRules: [{ direction: 'request', action: 'set', name: 'Host', value: 'evil.example' }],
  });
  check('拒绝自定义逐跳 Header（Host）', r.status === 400, `status=${r.status}`);
  r = await api('POST', '/admin/apps', {
    name: '非法方向', targetUrl: `http://127.0.0.1:${TARGET_PORT}`,
    headerRules: [{ direction: 'sideways', action: 'set', name: 'X-Test', value: '1' }],
  });
  check('拒绝非法 Header 方向', r.status === 400, `status=${r.status}`);
  r = await api('POST', '/admin/apps', {
    name: '非法内层代理', targetUrl: `http://127.0.0.1:${TARGET_PORT}`, upstreamProxy: 'ftp://127.0.0.1:21',
  });
  check('拒绝非 HTTP 内层代理地址', r.status === 400, `status=${r.status}`);

  // ---------- 内层正向代理（CONNECT 隧道） ----------
  r = await api('POST', '/admin/apps', {
    name: '内层代理应用', targetUrl: `http://127.0.0.1:${TARGET_PORT}`,
    upstreamProxy: `http://127.0.0.1:${CONNECT_PORT}`, enabled: true,
  });
  check('创建带内层代理的应用成功', r.status === 200 && r.data.id > 0, r.text.slice(0, 160));
  const proxyAppId = r.data.id;
  await api('PUT', `/admin/roles/${roleId}/apps`, { appIds: [appId, proxyAppId] });
  const before = connectCount;
  r = await request('GET', `${BASE}/p/${proxyAppId}/echo`, undefined, { cookie: userCookie });
  check('经内层代理访问目标应用成功', r.status === 200 && r.data?.url === '/echo', `status=${r.status}`);
  check('内层代理确实走了 CONNECT 隧道', connectCount > before, `${before} -> ${connectCount}`);
}

main().then(() => {
  const passed = results.filter((x) => x.ok).length;
  console.log(`\n结果: ${passed}/${results.length} 通过`);
  if (proc) proc.kill();
  target.close(); connectProxy.close();
  try { fs.unlinkSync(DB_PATH); fs.unlinkSync(DB_PATH + '-shm'); fs.unlinkSync(DB_PATH + '-wal'); } catch { /* ignore */ }
  process.exit(passed === results.length ? 0 : 1);
}).catch((err) => {
  console.error('测试执行失败:', err);
  if (srvLog) console.error('服务端日志:\n' + srvLog.slice(-3000));
  if (proc) proc.kill();
  target.close(); connectProxy.close();
  process.exit(1);
});
