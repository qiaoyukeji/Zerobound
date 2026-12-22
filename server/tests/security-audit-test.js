'use strict';

/**
 * 安全性审计测试（独立端口 18420 + 临时数据库 + 本地模拟上游 18421）
 * ------------------------------------------------------------------
 * 覆盖 OWASP Top 10 视角下与本产品相关的攻击面：
 *   A01 访问控制：垂直越权（普通用户遍历管理接口）、水平越权（未授权应用 / 域名应用 /
 *       他人可信设备）、匿名回调白名单路径穿越绕过
 *   A02 加密与敏感信息：Cookie 属性、会话令牌强度、SMTP 密码/私钥/SSO 密码不回传、
 *       登录日志不信任伪造 X-Forwarded-For
 *   A03 注入：登录 SQLi、日志过滤 SQLi、应用名 SQLi 后表存活、公告存储型 XSS（JSON 响应）、
 *       策略名称错误页反射 XSS 转义、水印脚本用户名 XSS 转义、CSV 公式注入
 *   A04 不安全设计：登录/验证码限流、匿名回调与预检限流、回调请求体上限、暴力锁定、
 *       MFA 待验证失败上限、注销/禁用/改密/重置后旧会话失效
 *   A05 安全配置：helmet 安全响应头、无 x-powered-by、无 CORS 通配、API no-store、
 *       默认凭据提示收敛
 *   A08 数据完整性：JSON 解析错误不回显细节、超大请求体不崩溃
 *   A09 日志监控：越权尝试写入访问/登录日志（代理 403 记审计）
 *
 * 运行：cd server && node tests/security-audit-test.js
 */

const { spawn } = require('node:child_process');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const PORT = 18420;
const TARGET_PORT = 18421;
const BASE = `http://127.0.0.1:${PORT}`;
const DB_PATH = path.join(os.tmpdir(), `zt-secaudit-${process.pid}.db`);
process.env.DB_PATH = DB_PATH; // 供直接 require 的 mfa 模块使用同一临时库
const ADMIN_PASS = 'Admin@123456';

const mfa = require('../src/mfa');

const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok: Boolean(ok), detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || !detail ? '' : ' — ' + detail}`);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function rawCall({ targetHost, method = 'GET', p = '/', cookie, body, raw, headers = {}, port = PORT }) {
  return new Promise((resolve, reject) => {
    const h = { ...headers };
    if (targetHost) h.Host = targetHost;
    let payload = null;
    if (raw !== undefined) { if (!h['Content-Type']) h['Content-Type'] = 'application/json'; payload = Buffer.isBuffer(raw) ? raw : Buffer.from(raw); }
    else if (body !== undefined) { h['Content-Type'] = 'application/json'; payload = Buffer.from(JSON.stringify(body)); }
    if (cookie) h.Cookie = cookie;
    if (payload) h['Content-Length'] = payload.length;
    const req = http.request({ host: '127.0.0.1', port, method, path: p, headers: h, timeout: 15000 }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        let data; try { data = JSON.parse(text); } catch { data = text; }
        resolve({ status: res.statusCode, data, text, headers: res.headers });
      });
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', reject);
    if (payload !== null) req.write(payload);
    req.end();
  });
}

async function req(p, { method = 'GET', cookie, body, raw, headers = {}, port = PORT } = {}) {
  const h = { ...headers };
  if (cookie) h.Cookie = cookie;
  let payload;
  if (raw !== undefined) { h['Content-Type'] = 'application/json'; payload = raw; }
  else if (body !== undefined) { h['Content-Type'] = 'application/json'; payload = JSON.stringify(body); }
  const res = await fetch(`http://127.0.0.1:${port || PORT}${p}`, { method, headers: h, body: payload, redirect: 'manual' });
  const text = await res.text();
  let data; try { data = JSON.parse(text); } catch { data = text; }
  return { status: res.status, data, text, headers: res.headers, setCookie: res.headers.get('set-cookie') || '' };
}
const cookieOf = (r) => r.setCookie.split(';')[0];

async function login(username, password, extra = {}) {
  const r = await req('/api/login', { method: 'POST', cookie: '', body: { username, password, ...extra } });
  return { ...r, cookie: cookieOf(r) };
}

function startUpstream() {
  const server = http.createServer((request, response) => {
    const rawPath = String(request.url || '/').split('?')[0];
    let decoded = rawPath;
    try { decoded = decodeURIComponent(rawPath); } catch { /* keep raw */ }
    // 模拟真实 Web 框架（Express/nginx）对路径做点段归一化
    const norm = path.posix.normalize(decoded).replace(/\/+$/, '') || '/';
    if (norm === '/private' || norm === '/admin/secret') {
      response.writeHead(200, { 'Content-Type': 'text/plain' });
      return response.end('PRIVATE-SECRET-DATA');
    }
    if (norm === '/page') {
      response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      return response.end('<!DOCTYPE html><html><body><h1>SEC-UPSTREAM</h1></body></html>');
    }
    if (request.method === 'OPTIONS') {
      response.writeHead(204, { 'Access-Control-Allow-Origin': 'https://sec-dom.test' });
      return response.end();
    }
    response.writeHead(200, { 'Content-Type': 'text/plain' });
    return response.end('UPSTREAM-OK ' + decoded);
  });
  return new Promise((resolve) => server.listen(TARGET_PORT, '127.0.0.1', () => resolve(server)));
}

async function waitHealth() {
  const t0 = Date.now();
  while (Date.now() - t0 < 12000) {
    try { if ((await fetch(`${BASE}/healthz`)).ok) return true; } catch { /* retry */ }
    await sleep(100);
  }
  return false;
}

let serverProc;
let upstream;

async function main() {
  upstream = await startUpstream();
  serverProc = spawn(process.execPath, ['src/index.js'], {
    cwd: path.join(__dirname, '..'),
    env: { ...process.env, PORT: String(PORT), HOST: '127.0.0.1', DB_PATH, CAPTCHA_MINUTES: '5', LOG_LEVEL: 'error', FILE_LOG_ENABLED: '0', SESSION_HOURS: '8', MAX_FAILED: '5', LOCK_MINUTES: '15' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let serverLog = '';
  serverProc.stdout.on('data', (d) => { serverLog = (serverLog + d.toString()).slice(-6000); });
  serverProc.stderr.on('data', (d) => { serverLog = (serverLog + d.toString()).slice(-6000); });
  if (!(await waitHealth())) throw new Error('服务启动失败:\n' + serverLog);

  const db = new DatabaseSync(DB_PATH);
  db.prepare("UPDATE settings SET value = '0' WHERE key = 'captcha_enabled'").run();
  db.prepare('UPDATE users SET must_change_password = 0 WHERE username = ?').run('admin');

  // ========== A05 安全响应头与信息公开 ==========
  let r = await req('/healthz', { cookie: '' });
  check('安全响应头：X-Content-Type-Options=nosniff', r.headers.get('x-content-type-options') === 'nosniff');
  check('安全响应头：X-Frame-Options=SAMEORIGIN', r.headers.get('x-frame-options') === 'SAMEORIGIN');
  check('安全响应头：Referrer-Policy=no-referrer', r.headers.get('referrer-policy') === 'no-referrer');
  check('安全响应头：HSTS 存在', Boolean(r.headers.get('strict-transport-security')));
  check('不暴露 X-Powered-By', r.headers.get('x-powered-by') === null);
  r = await req('/api/version', { cookie: '' });
  check('JSON 接口禁用缓存（Cache-Control: no-store）', /no-store/.test(r.headers.get('cache-control') || ''));
  check('JSON 接口 Content-Type 正确', /application\/json/.test(r.headers.get('content-type') || ''));
  r = await req('/api/not-exist-endpoint', { cookie: '' });
  check('未知 /api 路径返回 401/404 且不回显堆栈', [401, 404].includes(r.status) && !/at .*\.js:\d+/.test(r.text), `status=${r.status}`);

  // CORS：不允许任意来源携带凭据跨域读取接口
  r = await req('/api/version', { cookie: '', headers: { Origin: 'https://evil.example' } });
  check('接口不对任意 Origin 下发 CORS 允许头', !r.headers.get('access-control-allow-origin'));
  r = await req('/api/my/apps', { cookie: '', headers: { Origin: 'https://evil.example' } });
  check('受保护接口不对任意 Origin 下发 CORS 允许头', !r.headers.get('access-control-allow-origin'));

  // login-hint：管理员已通过 DB 夹具跳过首次改密，此时不应泄露默认凭据
  r = await req('/api/login-hint', { cookie: '' });
  check('管理员已过首次改密状态后 login-hint 不泄露默认凭据', r.status === 200 && r.data.defaultAdmin === null);

  // login-hint 限流（先于登录做，管理员仍为初始密码）
  let hint429 = 0;
  for (let i = 0; i < 65; i += 1) {
    const hr = await req('/api/login-hint', { cookie: '' });
    if (hr.status === 429) hint429 += 1;
  }
  check('login-hint 接口 60 次/分钟后触发 429 限流', hint429 >= 1, `429=${hint429}`);

  // ========== A02 认证、Cookie 与会话安全 ==========
  const admin1 = await login('admin', ADMIN_PASS);
  const adminCookie = admin1.cookie;
  check('管理员登录成功', admin1.status === 200 && adminCookie.startsWith('zt_session='));
  const scRaw = admin1.setCookie;
  check('会话 Cookie 含 HttpOnly / SameSite=Lax / Path=/ / Max-Age',
    /HttpOnly/.test(scRaw) && /SameSite=Lax/.test(scRaw) && /Path=\//.test(scRaw) && /Max-Age=\d+/.test(scRaw), scRaw);
  const tokenVal = adminCookie.split('=')[1] || '';
  check('会话令牌为 64 位十六进制高熵随机串', /^[0-9a-f]{64}$/.test(tokenVal), String(tokenVal).slice(0, 12));
  const admin2 = await login('admin', ADMIN_PASS);
  check('两次登录令牌互不相同（防会话固定）', admin2.cookie !== adminCookie && admin2.cookie.split('=')[1] !== tokenVal);
  // 注销后令牌失效
  r = await req('/api/logout', { method: 'POST', cookie: admin2.cookie });
  const afterLogout = await req('/api/session', { cookie: admin2.cookie });
  check('注销后旧令牌立即失效', r.status === 200 && afterLogout.data.user === null);
  // 登录日志不信任伪造 XFF（服务端未开启 TRUST_PROXY）
  await login('admin', ADMIN_PASS, {});
  const spoofLogin = await rawCall({ method: 'POST', p: '/api/login', headers: { 'X-Forwarded-For': '6.6.6.6', 'Content-Type': 'application/json' }, raw: JSON.stringify({ username: 'admin', password: ADMIN_PASS }) });
  check('伪造 X-Forwarded-For 登录仍成功（连接正常）', spoofLogin.status === 200, `status=${spoofLogin.status}`);
  r = await req('/api/admin/logs/login?username=admin&limit=5', { cookie: adminCookie });
  const latestIp = (r.data.logs && r.data.logs[0] && r.data.logs[0].ip) || '';
  check('登录日志记录真实来源 IP 而非伪造 X-Forwarded-For', latestIp !== '6.6.6.6' && latestIp.length > 0, `ip=${latestIp}`);

  // ========== 夹具：应用 / 用户 / 权限 ==========
  r = await req('/api/admin/apps', { method: 'POST', cookie: adminCookie, body: {
    name: 'sec-app', targetUrl: `http://127.0.0.1:${TARGET_PORT}`, watermarkEnabled: true,
  } });
  const appId1 = r.data.id;
  r = await req('/api/admin/apps', { method: 'POST', cookie: adminCookie, body: {
    name: 'sec-app-2', targetUrl: `http://127.0.0.1:${TARGET_PORT}`,
  } });
  const appId2 = r.data.id;
  r = await req('/api/admin/users', { method: 'POST', cookie: adminCookie, body: { username: 'sec_user', password: 'Zt@Pass2026!', realName: '安全测试用户', roleIds: [] } });
  const userId = r.data.id;
  await req(`/api/admin/users/${userId}/apps`, { method: 'PUT', cookie: adminCookie, body: { appIds: [appId1] } });
  const user1 = await login('sec_user', 'Zt@Pass2026!');
  const userCookie = user1.cookie;
  check('安全测试用户登录成功', user1.status === 200 && userCookie.startsWith('zt_session='));

  // ========== A01 垂直越权：普通用户遍历全部管理接口 ==========
  check('未登录访问管理接口返回 401', (await req('/api/admin/users', { cookie: '' })).status === 401);
  const adminCases = [
    ['GET', '/api/admin/overview'], ['GET', '/api/admin/users'], ['POST', '/api/admin/users', { username: 'x' }],
    ['PUT', '/api/admin/users/1', { isAdmin: true }], ['DELETE', '/api/admin/users/1'],
    ['POST', '/api/admin/users/1/reset-password', { password: 'Hack@Pass123' }],
    ['POST', '/api/admin/users/1/reset-mfa', {}], ['POST', '/api/admin/users/import', { users: [] }],
    ['GET', '/api/admin/roles'], ['POST', '/api/admin/roles', { name: 'hack' }], ['PUT', '/api/admin/roles/1/apps', { appIds: [] }],
    ['GET', '/api/admin/apps'], ['POST', '/api/admin/apps', { name: 'hack', targetUrl: `http://127.0.0.1:${TARGET_PORT}` }],
    ['PUT', `/api/admin/apps/${appId1}`, { name: 'hack' }], ['DELETE', `/api/admin/apps/${appId1}`],
    ['GET', '/api/admin/categories'], ['POST', '/api/admin/categories', { name: 'hack' }],
    ['GET', '/api/admin/announcements'], ['POST', '/api/admin/announcements', { title: 'hack', content: 'x' }],
    ['GET', '/api/admin/groups'], ['POST', '/api/admin/groups', { name: 'hack' }],
    ['GET', `/api/admin/apps/${appId1}/users`], ['PUT', `/api/admin/apps/${appId1}/users`, { userIds: [userId] }],
    ['GET', `/api/admin/users/${userId}/apps`], ['PUT', `/api/admin/users/${userId}/apps`, { appIds: [appId1, appId2] }],
    ['GET', '/api/admin/settings'], ['PUT', '/api/admin/settings', { siteName: 'hacked' }],
    ['PUT', '/api/admin/settings/tls', { cert: 'x', key: 'y' }], ['GET', '/api/admin/service-info'],
    ['GET', '/api/admin/logs/login'], ['GET', '/api/admin/logs/access'], ['GET', '/api/admin/logs/export?type=login'],
    ['GET', '/api/admin/logs/runtime'], ['DELETE', '/api/admin/logs/runtime'],
    ['GET', '/api/admin/policies'], ['POST', '/api/admin/policies', { name: 'hack' }],
    ['GET', '/api/admin/alerts'], ['POST', '/api/admin/alerts/test-notify', {}], ['DELETE', '/api/admin/alerts'],
    ['POST', `/api/admin/apps/${appId1}/check`],
  ];
  const leaked = [];
  for (const [m, p, b] of adminCases) {
    const rr = await req(p, { method: m, cookie: userCookie, body: b });
    if (rr.status !== 403) leaked.push(`${m} ${p} -> ${rr.status}`);
  }
  check(`普通用户访问 ${adminCases.length} 个管理接口全部 403`, leaked.length === 0, leaked.join('; '));

  // 自我提权与越权修改
  r = await req(`/api/admin/users/${userId}`, { method: 'PUT', cookie: userCookie, body: { isAdmin: true } });
  check('普通用户不能将自己提升为管理员', r.status === 403);
  r = await req(`/api/admin/users/${userId}`, { method: 'PUT', cookie: userCookie, body: { status: 0 } });
  check('普通用户不能通过管理接口修改自身状态', r.status === 403);
  r = await req('/api/admin/users', { method: 'POST', cookie: userCookie, body: { username: 'sec_evil', password: 'Zt@Pass2026!', isAdmin: true } });
  check('普通用户不能创建管理员账号', r.status === 403);

  // ========== A01 水平越权 ==========
  r = await req(`/p/${appId2}/page`, { cookie: userCookie });
  check('未授权应用（同租户其他应用）访问被 403 拦截', r.status === 403 && /无权访问/.test(r.text), `status=${r.status}`);
  r = await req('/api/my/apps', { cookie: userCookie });
  check('我的应用列表仅返回已授权应用，不泄露未授权应用', (r.data.apps || []).every((a) => a.id !== appId2) && (r.data.apps || []).some((a) => a.id === appId1));
  r = await req(`/api/my/mfa/devices/${await (async () => {
    // 为管理员登记一台可信设备，尝试用普通用户越权删除
    mfa.trustDevice(1, 'admin-device-x', '127.0.0.1', 'ua');
    const row = db.prepare("SELECT id FROM trusted_devices WHERE user_id = 1 AND device_id = 'admin-device-x'").get();
    return row ? row.id : 999999;
  })()}`, { method: 'DELETE', cookie: userCookie });
  const stillThere = db.prepare("SELECT COUNT(*) n FROM trusted_devices WHERE user_id = 1 AND device_id = 'admin-device-x'").get().n;
  check('普通用户不能删除他人可信设备（越权 ID 返回 404 且数据未变）', r.status === 404 && stillThere === 1, `status=${r.status} n=${stillThere}`);
  r = await req('/api/my/login-logs?username=admin', { cookie: userCookie });
  check('我的登录日志仅返回本人记录（忽略 username 参数）', r.status === 200 && Array.isArray(r.data.logs) && r.data.logs.every((l) => l.result !== undefined) && !JSON.stringify(r.data.logs).includes('"admin"'));

  // ========== A01 匿名回调白名单：路径穿越绕过 ==========
  r = await req('/api/admin/apps', { method: 'POST', cookie: adminCookie, body: {
    name: 'sec-dom-app', targetUrl: `http://127.0.0.1:${TARGET_PORT}`, domains: 'sec-dom.test',
    bypassPaths: [{ path: '/cb/*', methods: ['GET', 'POST'], note: '安全测试回调' }],
  } });
  const domAppId = r.data.id;
  check('创建域名模式应用（匿名回调 /cb/*）', r.status === 200 && domAppId > 0);
  r = await rawCall({ targetHost: 'sec-dom.test', p: '/page', cookie: '' });
  check('域名应用未登录访问普通页面 302 登录', r.status === 302);
  r = await rawCall({ targetHost: 'sec-dom.test', p: '/cb/hook', cookie: '' });
  check('匿名回调白名单入口本身可匿名访问', r.status === 200 && r.text.includes('UPSTREAM-OK'));
  r = await rawCall({ targetHost: 'sec-dom.test', p: '/cb/hook', method: 'DELETE', cookie: '' });
  check('匿名回调未授权方法被拒绝（302 登录）', r.status === 302, `status=${r.status}`);

  const bypassBypasses = [
    ['/cb/../private', '/cb/../private'],
    ['/cb/%2e%2e/private', '/cb/%252e%252e/private'],
    ['/cb/..%2fprivate', '/cb/..%252fprivate'],
    ['/cb/%2e%2e%2fprivate', '/cb/%252e%252e%252fprivate'],
  ];
  for (const [p, label] of bypassBypasses) {
    const tr = await rawCall({ targetHost: 'sec-dom.test', p, cookie: '' });
    const leakedPrivate = tr.status === 200 && tr.text.includes('PRIVATE-SECRET-DATA');
    check(`匿名回调路径穿越被阻断：${label}`, !leakedPrivate && tr.status !== 200, `status=${tr.status} body=${String(tr.text).slice(0, 60)}`);
  }

  // 匿名回调 IP 白名单
  r = await req('/api/admin/apps', { method: 'POST', cookie: adminCookie, body: {
    name: 'sec-dom-ip', targetUrl: `http://127.0.0.1:${TARGET_PORT}`, domains: 'sec-ip.test',
    bypassPaths: [{ path: '/ipcb', methods: ['GET'], ipWhitelist: '10.9.9.9/32', note: '仅合作方 IP' }],
  } });
  const ipDomAppId = r.data.id;
  r = await rawCall({ targetHost: 'sec-ip.test', p: '/ipcb', cookie: '' });
  check('匿名回调配置 IP 白名单后非白名单来源被要求登录', r.status === 302, `status=${r.status}`);

  // 匿名回调超大请求体（>1MB）被 413 拦截
  const big = Buffer.alloc(1024 * 1024 + 64, 0x61);
  r = await rawCall({ targetHost: 'sec-dom.test', p: '/cb/big', method: 'POST', raw: big, headers: { 'Content-Type': 'application/octet-stream' }, cookie: '' });
  check('匿名回调请求体超过 1MB 返回 413', r.status === 413, `status=${r.status}`);
  r = await rawCall({ targetHost: 'sec-dom.test', p: '/cb/badjson', method: 'POST', raw: '{bad', headers: { 'Content-Type': 'application/json' }, cookie: '' });
  check('匿名回调 JSON 解析失败返回 400 而非 500', r.status === 400 && !/at .*\.js:\d+/.test(r.text), `status=${r.status}`);

  // 域名应用的水平越权：已登录但未被授权的用户访问域名应用需 403（不是自动放行）
  r = await rawCall({ targetHost: 'sec-ip.test', p: '/page', cookie: userCookie });
  check('已登录但未授权域名应用的用户被 403 拦截', r.status === 403, `status=${r.status}`);

  // ========== A03 注入 ==========
  let sqli = await login("' OR '1'='1", 'anything');
  check('登录账号 SQL 注入载荷无法绕过认证', sqli.status === 401);
  sqli = await login('admin', "' OR '1'='1' -- ");
  check('登录密码 SQL 注入载荷无法绕过认证', sqli.status === 401);
  r = await req(`/api/admin/logs/login?username=${encodeURIComponent("zzz' OR '1'='1")}`, { cookie: adminCookie });
  check('登录日志过滤参数 SQL 注入不泄露全量数据', r.status === 200 && r.data.total === 0, `total=${r.data.total}`);
  r = await req(`/api/admin/logs/access?username=${encodeURIComponent("%' OR 1=1 --")}`, { cookie: adminCookie });
  check('访问日志过滤参数 SQL 注入不泄露全量数据', r.status === 200 && r.data.total === 0, `total=${r.data.total}`);
  r = await req('/api/admin/apps', { method: 'POST', cookie: adminCookie, body: {
    name: "x'); DROP TABLE users;--", targetUrl: `http://127.0.0.1:${TARGET_PORT}`,
  } });
  const sqliAppId = r.data.id;
  const usersStill = await req('/api/admin/users', { cookie: adminCookie });
  check('应用名称携带 DROP TABLE 载荷后用户表仍完好（预编译参数化）',
    r.status === 200 && usersStill.status === 200 && Array.isArray(usersStill.data.users) && usersStill.data.users.length >= 2);
  if (sqliAppId) await req(`/api/admin/apps/${sqliAppId}`, { method: 'DELETE', cookie: adminCookie });

  // 存储型 XSS：公告内容以 JSON 下发（不得以 text/html 返回）
  r = await req('/api/admin/announcements', { method: 'POST', cookie: adminCookie, body: {
    title: '<img src=x onerror=alert(1)>', content: '<script>alert(2)</script>', published: true,
  } });
  const xssAnnId = r.data.id;
  r = await req('/api/session', { cookie: '' });
  check('含脚本载荷的公告以 application/json 下发（不构成服务端反射 XSS）',
    /application\/json/.test(r.headers.get('content-type') || '') && Array.isArray(r.data.announcements));

  // 反射型 XSS：策略名称带入 403 错误页必须 HTML 转义
  r = await req('/api/admin/policies', { method: 'POST', cookie: adminCookie, body: {
    name: '<script>alert("p")</script>', scope: 'app', app_id: appId1, subject_type: 'all', action: 'deny', priority: 1,
  } });
  const xssPolicyId = r.data.id;
  r = await req(`/p/${appId1}/page`, { cookie: userCookie });
  check('策略名称含 <script> 时错误页进行 HTML 转义（无反射 XSS）',
    r.status === 403 && !r.text.includes('<script>alert("p")</script>') && r.text.includes('&lt;script&gt;'),
    `status=${r.status}`);
  await req(`/api/admin/policies/${xssPolicyId}`, { method: 'DELETE', cookie: adminCookie });

  // 水印脚本中的用户名注入：需转义 script 标签
  r = await req('/api/admin/users', { method: 'POST', cookie: adminCookie, body: {
    username: 'wx<svg/onload=alert(1)>', password: 'Zt@Pass2026!', realName: '水印XSS', roleIds: [],
  } });
  const wxUserId = r.data.id;
  await req(`/api/admin/users/${wxUserId}/apps`, { method: 'PUT', cookie: adminCookie, body: { appIds: [appId1] } });
  const wxLogin = await login('wx<svg/onload=alert(1)>', 'Zt@Pass2026!');
  r = await req(`/p/${appId1}/page`, { cookie: wxLogin.cookie });
  check('水印脚本对用户名做安全转义（不产生可执行 <svg onload>）',
    wxLogin.status === 200 && r.status === 200 && r.text.includes('__zt_wm')
    && !r.text.includes('<svg/onload=alert(1)>') && r.text.includes('\\u003csvg'),
    `status=${r.status}`);

  // CSV 公式注入：以 = 开头的账号名导出时前置单引号
  r = await req('/api/admin/users', { method: 'POST', cookie: adminCookie, body: { username: '=1+1', password: 'Zt@Pass2026!', realName: 'CSV注入' } });
  const csvUserId = r.data.id;
  await login('=1+1', 'Zt@Pass2026!');
  r = await req(`/api/admin/logs/export?type=login&username=${encodeURIComponent('=1+1')}`, { cookie: adminCookie });
  check('CSV 导出对 = 开头账号名做公式注入转义',
    r.status === 200 && r.text.includes("'=1+1") && !r.text.includes(',=1+1') && !r.text.includes('\n=1+1'));

  // ========== A08 输入健壮性 ==========
  r = await req('/api/login', { method: 'POST', cookie: '', raw: '{bad' });
  check('非法 JSON 返回通用提示且不泄露解析细节', r.status === 400 && r.data.error === '请求体不是合法的 JSON');
  const oversized = JSON.stringify({ username: 'x', password: 'y'.repeat(2 * 1024 * 1024 + 1024) });
  r = await req('/api/login', { method: 'POST', cookie: '', raw: oversized });
  check('超过 2MB 的请求体被拒绝（400/413）且服务保持可用',
    (r.status === 400 || r.status === 413) && !/entity\.too\.large|PayloadTooLargeError/.test(r.text), `status=${r.status} body=${r.text.slice(0, 80)}`);
  r = await req('/healthz', { cookie: '' });
  check('超大请求体后服务仍健康', r.status === 200);

  // ========== A02 敏感数据不回传 ==========
  r = await req('/api/admin/apps', { method: 'POST', cookie: adminCookie, body: {
    name: 'sec-sso', targetUrl: `http://127.0.0.1:${TARGET_PORT}`, ssoEnabled: true, ssoUsername: 'svc', ssoPassword: 'SsoSecret#2026',
  } });
  const ssoAppId = r.data.id;
  r = await req('/api/admin/apps', { cookie: adminCookie });
  const ssoText = JSON.stringify(r.data);
  check('应用列表不返回 SSO 密码密文或明文（仅 ssoPasswordSet 标记）',
    r.status === 200 && !ssoText.includes('SsoSecret#2026') && !ssoText.includes('sso_password_enc')
    && (r.data.apps || []).some((a) => a.id === ssoAppId && a.ssoPasswordSet === true));
  r = await req('/api/admin/settings', { cookie: adminCookie });
  check('设置接口不包含 smtpPass / 证书私钥字段', r.status === 200 && r.data.settings.smtpPass === undefined && r.data.settings.httpsKey === undefined);

  // ========== A04 账号状态与会话失效 ==========
  r = await req(`/api/admin/users/${userId}`, { method: 'PUT', cookie: adminCookie, body: { status: 0 } });
  r = await req('/api/my/apps', { cookie: userCookie });
  check('管理员禁用账号后旧会话立即失效', r.status === 401);
  await req(`/api/admin/users/${userId}`, { method: 'PUT', cookie: adminCookie, body: { status: 1 } });

  // 登录失败锁定（专用账号，避免影响其他用例）
  r = await req('/api/admin/users', { method: 'POST', cookie: adminCookie, body: { username: 'lock_user', password: 'Zt@Pass2026!', realName: '锁定测试' } });
  for (let i = 0; i < 5; i += 1) await login('lock_user', 'Wrong@Pass1');
  r = await login('lock_user', 'Zt@Pass2026!');
  check('连续 5 次密码错误后正确密码也被锁定（423）', r.status === 423 && /锁定/.test(r.data.error || ''), `status=${r.status}`);

  // 管理员自身保护
  r = await req('/api/admin/users/1', { method: 'PUT', cookie: adminCookie, body: { status: 0 } });
  check('管理员不能禁用当前登录账号', r.status === 400);
  r = await req('/api/admin/users/1', { method: 'PUT', cookie: adminCookie, body: { isAdmin: false } });
  check('管理员不能取消自己的管理员身份', r.status === 400);
  r = await req('/api/admin/users/1', { method: 'DELETE', cookie: adminCookie });
  check('管理员不能删除当前登录账号', r.status === 400);

  // ========== A04 限流护栏压力（放最后，避免阻塞前面登录） ==========
  // 验证码接口 120 次/分钟
  let cap429 = 0;
  for (let i = 0; i < 125; i += 1) {
    const cr = await req('/api/captcha', { cookie: '' });
    if (cr.status === 429) cap429 += 1;
  }
  check('验证码接口 120 次/分钟后触发 429 限流', cap429 >= 1, `429=${cap429}`);

  // 匿名回调 120 次/分钟
  let cb429 = 0;
  for (let i = 0; i < 126; i += 1) {
    const cb = await rawCall({ targetHost: 'sec-dom.test', p: '/cb/flood', cookie: '' });
    if (cb.status === 429) cb429 += 1;
  }
  check('匿名回调路径 120 次/分钟后触发 429 限流', cb429 >= 1, `429=${cb429}`);

  // 预检 240 次/分钟（使用独立域名应用，互不影响）
  let pre429 = 0;
  for (let i = 0; i < 248; i += 1) {
    const pr = await rawCall({ targetHost: 'sec-ip.test', p: '/api/x', method: 'OPTIONS', cookie: '' });
    if (pr.status === 429) pre429 += 1;
  }
  check('跨域预检 240 次/分钟后触发 429 限流', pre429 >= 1, `429=${pre429}`);

  // 登录接口 60 次/分钟（放最后，之后本 IP 登录被限流）
  let login429 = 0;
  for (let i = 0; i < 55; i += 1) {
    const lr = await login('rate_probe_no_user', 'Wrong@Pass1');
    if (lr.status === 429) login429 += 1;
  }
  check('登录接口 60 次/分钟后触发 429 限流', login429 >= 1, `429=${login429}`);

  // ========== 越权尝试留痕 ==========
  r = await req(`/api/admin/logs/access?appId=${appId2}&limit=50`, { cookie: adminCookie });
  check('未授权访问代理应用被写入访问审计（status=403）', r.status === 200 && (r.data.logs || []).filter((l) => l.app_id === appId2 && l.status === 403).length >= 1);
  r = await req('/api/admin/logs/login?result=fail&limit=50', { cookie: adminCookie });
  check('失败登录均写入登录审计并带原因', r.status === 200 && r.data.logs.some((l) => l.reason));

  // 总结
  const failed = results.filter((x) => !x.ok);
  console.log(`\n结果：${results.length - failed.length}/${results.length} 通过`);
  if (failed.length) {
    console.log('失败项：');
    for (const f of failed) console.log(`  - ${f.name}${f.detail ? ' — ' + f.detail : ''}`);
    console.log('--- server log tail ---\n' + serverLog.split('\n').slice(-10).join('\n'));
  }
  db.close();
  return failed.length ? 1 : 0;
}

main().then((code) => {
  process.exitCode = code;
}).catch((err) => {
  console.error('安全测试异常:', err);
  process.exitCode = 1;
}).finally(async () => {
  try { serverProc?.kill('SIGTERM'); } catch { /* ignore */ }
  try { upstream?.close(); } catch { /* ignore */ }
  await sleep(200);
  for (const suffix of ['', '-wal', '-shm']) {
    try { fs.unlinkSync(DB_PATH + suffix); } catch { /* ignore */ }
  }
  setTimeout(() => process.exit(process.exitCode || 0), 100);
});
