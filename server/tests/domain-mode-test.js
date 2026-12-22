'use strict';

/**
 * 域名模式回归测试（独立端口 + 临时数据库 + 本地模拟上游）
 * 覆盖：
 *   1) 应用接入域名 / 匿名回调路径的保存、规范化与冲突校验
 *   2) 域名路由：按 Host 命中应用，保留原 Host、原路径、原查询串转发（A/B 无需改造）
 *   3) 未登录访问绑定域名跳转到当前域名下的登录页
 *   4) 匿名回调路径：路径 + 方法 + 来源 IP 白名单匹配，免会话直通；其他路径仍强制登录
 *   5) OPTIONS 跨域预检匿名放行
 *   6) 域名模式透传上游 CORS 头与 Set-Cookie（含 Domain），且剥离网关自身会话 Cookie
 *   7) 登录后跨域会话扇出：一次性票据依次为各绑定域名写入本地会话 Cookie，最终回到回跳地址
 * 运行：cd server && node tests/domain-mode-test.js
 */
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');

const PORT = 18321;
const HOST_MAIN = '127.0.0.1:' + PORT;
const DB_PATH = path.join(os.tmpdir(), 'zt-domain-mode-' + process.pid + '.db');

const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok: Boolean(ok) });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

function raw(hostHeader, urlPath, { method = 'GET', cookie, body, headers = {} } = {}) {
  return new Promise((resolve, reject) => {
    const payload = body === undefined ? null : (typeof body === 'string' ? body : JSON.stringify(body));
    const req = http.request({
      host: '127.0.0.1', port: PORT, path: urlPath, method,
      headers: {
        Host: hostHeader,
        ...(cookie ? { Cookie: cookie } : {}),
        ...(payload !== null ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) } : {}),
        ...headers,
      },
    }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        let json;
        try { json = JSON.parse(text); } catch { /* not json */ }
        resolve({
          status: res.statusCode, headers: res.headers, text, json,
          setCookies: res.headers['set-cookie'] || [],
        });
      });
    });
    req.on('error', reject);
    if (payload !== null) req.write(payload);
    req.end();
  });
}

async function api(method, urlPath, { cookie, body } = {}) {
  return raw(HOST_MAIN, urlPath, { method, cookie, body });
}

function firstCookie(setCookies, name = 'zt_session') {
  for (const sc of setCookies) {
    const kv = sc.split(';')[0];
    if (kv.startsWith(name + '=')) return kv;
  }
  return '';
}

/** 模拟上游应用：原样返回 Host / 路径 / Cookie / 方法；部分路径带 CORS 与 Domain Cookie */
function startMock(tag, extra = {}) {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      if (req.method === 'OPTIONS') {
        res.writeHead(204, {
          'Access-Control-Allow-Origin': req.headers.origin || 'http://a.example.test',
          'Access-Control-Allow-Credentials': 'true',
          'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
          'Access-Control-Allow-Headers': 'Content-Type',
        });
        res.end();
        return;
      }
      if (req.url.startsWith('/api/data')) {
        res.writeHead(200, {
          'Content-Type': 'application/json',
          'Access-Control-Allow-Origin': req.headers.origin || 'http://a.example.test',
          'Access-Control-Allow-Credentials': 'true',
          'Set-Cookie': ['b_sid=xyz; Domain=b.example.test; Path=/; HttpOnly'],
        });
        res.end(JSON.stringify({ tag, host: req.headers.host, url: req.url, cookie: req.headers.cookie || '' }));
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({
        tag, method: req.method, host: req.headers.host, url: req.url,
        cookie: req.headers.cookie || '', origin: req.headers.origin || '',
      }));
    });
    server.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port }));
  });
}

let proc = null;
let mockA = null;
let mockB = null;
async function main() {
  mockA = await startMock('A');
  mockB = await startMock('B');
  proc = spawn(process.execPath, ['src/index.js'], {
    cwd: path.join(__dirname, '..'),
    env: { ...process.env, PORT: String(PORT), HOST: '127.0.0.1', DB_PATH, INIT_ADMIN_PASS: '' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  proc.stdout.on('data', () => {});
  proc.stderr.on('data', () => {});

  let ready = false;
  for (let i = 0; i < 100 && !ready; i += 1) {
    try { ready = (await api('GET', '/healthz')).status === 200; } catch { /* retry */ }
    if (!ready) await wait(150);
  }
  if (!ready) throw new Error('服务未启动');

  const { DatabaseSync } = require('node:sqlite');
  const db = new DatabaseSync(DB_PATH);
  db.prepare("UPDATE settings SET value = '0' WHERE key = 'captcha_enabled'").run();
  db.close();

  // 准备管理员：改密后重新登录
  let r = await api('POST', '/api/login', { body: { username: 'admin', password: 'Admin@123456' } });
  const firstCookieVal = firstCookie(r.setCookies);
  await api('POST', '/api/my/password', { cookie: firstCookieVal, body: { newPassword: 'Root@Pass2026' } });
  r = await api('POST', '/api/login', { body: { username: 'admin', password: 'Root@Pass2026' } });
  const adminCookie = firstCookie(r.setCookies);
  check('管理员登录成功', r.status === 200 && adminCookie.startsWith('zt_session='), `HTTP ${r.status}`);

  // 1) 创建 A / B 域名模式应用与匿名回调配置
  r = await api('POST', '/api/admin/apps', {
    cookie: adminCookie,
    body: {
      name: 'A 系统', targetUrl: `http://127.0.0.1:${mockA.port}`, pathPrefix: '/',
      domains: 'a.example.test', enabled: true,
    },
  });
  const appA = r.json?.id;
  check('创建域名应用 A（保存 domains）', r.status === 200 && r.json?.domains === 'a.example.test', JSON.stringify(r.json || r.text));

  r = await api('POST', '/api/admin/apps', {
    cookie: adminCookie,
    body: {
      name: 'B 系统', targetUrl: `http://127.0.0.1:${mockB.port}`, pathPrefix: '/',
      domains: 'B.Example.Test',
      bypassPaths: [
        { path: '/wecom/callback', methods: ['GET', 'POST'], note: '企业微信回调' },
        { path: '/hook/*', methods: ['POST'], ipWhitelist: '127.0.0.0/8', note: '其他平台回调' },
      ],
      enabled: true,
    },
  });
  const appB = r.json?.id;
  check('创建域名应用 B（规范化域名与匿名回调）',
    r.status === 200 && r.json?.domains === 'b.example.test'
      && Array.isArray(r.json?.bypassPaths) && r.json.bypassPaths.length === 2,
    JSON.stringify(r.json || r.text));

  // 授权管理员访问 A、B
  await api('PUT', `/api/admin/apps/${appA}/users`, { cookie: adminCookie, body: { userIds: [1] } });
  await api('PUT', `/api/admin/apps/${appB}/users`, { cookie: adminCookie, body: { userIds: [1] } });

  // 2) 配置校验
  r = await api('POST', '/api/admin/apps', {
    cookie: adminCookie,
    body: { name: '非法域名 1', targetUrl: `http://127.0.0.1:${mockA.port}`, domains: 'https://x.example.test' },
  });
  check('带协议前缀的域名被拒绝', r.status === 400, r.json?.error || r.text);
  r = await api('POST', '/api/admin/apps', {
    cookie: adminCookie,
    body: { name: '非法域名 2', targetUrl: `http://127.0.0.1:${mockA.port}`, domains: 'x.example.test:8080' },
  });
  check('带端口的域名被拒绝', r.status === 400, r.json?.error || r.text);
  r = await api('POST', '/api/admin/apps', {
    cookie: adminCookie,
    body: { name: '域名冲突', targetUrl: `http://127.0.0.1:${mockA.port}`, domains: 'a.example.test' },
  });
  check('重复绑定同一域名被拒绝', r.status === 400 && String(r.json?.error || '').includes('已被应用'), r.json?.error || r.text);
  r = await api('POST', '/api/admin/apps', {
    cookie: adminCookie,
    body: { name: '非法回调 1', targetUrl: `http://127.0.0.1:${mockA.port}`, bypassPaths: [{ path: '/', methods: ['GET'] }] },
  });
  check('根路径作为匿名回调被拒绝', r.status === 400, r.json?.error || r.text);
  r = await api('POST', '/api/admin/apps', {
    cookie: adminCookie,
    body: { name: '非法回调 2', targetUrl: `http://127.0.0.1:${mockA.port}`, bypassPaths: [{ path: '/a/../b', methods: ['GET'] }] },
  });
  check('包含 .. 的匿名回调被拒绝', r.status === 400, r.json?.error || r.text);
  r = await api('POST', '/api/admin/apps', {
    cookie: adminCookie,
    body: { name: '非法回调 3', targetUrl: `http://127.0.0.1:${mockA.port}`, bypassPaths: [{ path: '/cb', methods: ['CONNECT'] }] },
  });
  check('非法方法（CONNECT）被拒绝', r.status === 400, r.json?.error || r.text);

  // 3) 域名路由与鉴权
  r = await raw('a.example.test', '/');
  check('未登录访问绑定域名跳转登录页',
    r.status === 302 && String(r.headers.location || '').startsWith('/login?redirect='), `HTTP ${r.status} ${r.headers.location || ''}`);

  r = await raw('a.example.test', '/deep/path?x=1&y=2', { cookie: adminCookie });
  check('已登录访问 A 域名按原路径转发且保留 Host/查询串',
    r.status === 200 && r.json?.tag === 'A' && r.json?.host === 'a.example.test'
      && r.json?.url === '/deep/path?x=1&y=2',
    JSON.stringify(r.json || r.text));
  check('转发给上游时剥离网关注入会话 Cookie',
    r.status === 200 && !String(r.json?.cookie || '').includes('zt_session='), r.json?.cookie || '');

  // 4) 匿名回调路径
  r = await raw('b.example.test', '/wecom/callback?echostr=abc');
  check('企业微信回调 GET 免登录直通', r.status === 200 && r.json?.tag === 'B' && r.json?.method === 'GET' && r.json?.url === '/wecom/callback?echostr=abc', JSON.stringify(r.json || r.text));
  r = await raw('b.example.test', '/wecom/callback', { method: 'POST', body: { msg: 'hi' } });
  check('企业微信回调 POST 免登录直通', r.status === 200 && r.json?.method === 'POST', JSON.stringify(r.json || r.text));
  r = await raw('b.example.test', '/wecom/callback', { method: 'PUT', body: {} });
  check('未配置的方法仍需登录（PUT 被 302）', r.status === 302, `HTTP ${r.status}`);
  r = await raw('b.example.test', '/wecom/callback/extra');
  check('精确回调路径不匹配子路径（仍 302）', r.status === 302, `HTTP ${r.status}`);
  r = await raw('b.example.test', '/api/private');
  check('B 的普通接口未登录仍跳转登录', r.status === 302 && String(r.headers.location || '').startsWith('/login'), `HTTP ${r.status}`);
  r = await raw('b.example.test', '/hook/platform/x', { method: 'POST', body: { ok: 1 } });
  check('前缀式回调（/hook/* + IP 白名单）POST 免登录直通', r.status === 200 && r.json?.method === 'POST', JSON.stringify(r.json || r.text));

  // 5) OPTIONS 跨域预检
  r = await raw('b.example.test', '/api/private', {
    method: 'OPTIONS',
    headers: { Origin: 'http://a.example.test', 'Access-Control-Request-Method': 'POST' },
  });
  check('跨域预检 OPTIONS 匿名放行到上游',
    r.status === 204 && String(r.headers['access-control-allow-origin'] || '') === 'http://a.example.test', `HTTP ${r.status}`);

  // 6) 域名模式保留上游 CORS / Domain Cookie
  r = await raw('b.example.test', '/api/data', {
    cookie: adminCookie, headers: { Origin: 'http://a.example.test' },
  });
  const setCookieHeader = (r.setCookies || []).join('; ');
  check('域名模式透传上游 CORS 响应头',
    r.status === 200 && r.headers['access-control-allow-origin'] === 'http://a.example.test'
      && r.headers['access-control-allow-credentials'] === 'true', JSON.stringify(r.headers));
  check('域名模式保留上游 Set-Cookie 的 Domain 与 Path（不改写为 /p/ 前缀）',
    /b_sid=xyz/.test(setCookieHeader) && /Domain=b\.example\.test/i.test(setCookieHeader)
      && /Path=\/(;|$)/.test(setCookieHeader), setCookieHeader);
  check('经域名访问时上游仍看不到网关会话 Cookie',
    r.status === 200 && !String(r.json?.cookie || '').includes('zt_session='), r.json?.cookie || '');

  // 7) 登录后跨域会话扇出
  r = await api('POST', '/api/login', { body: { username: 'admin', password: 'Root@Pass2026', redirect: '/portal' } });
  check('中央域名登录返回跨域会话同步地址',
    r.status === 200 && /^http:\/\/a\.example\.test\/__zb\/sso\/continue\?t=[0-9a-f]+$/.test(String(r.json?.ssoSyncUrl || '')),
    r.json?.ssoSyncUrl || '');
  const loginCookie = firstCookie(r.setCookies);
  const syncCookies = [];
  let firstTicketPath = '';
  let nextUrl = r.json?.ssoSyncUrl ? new URL(r.json.ssoSyncUrl) : null;
  let hops = 0;
  let finalLocation = '';
  while (nextUrl && nextUrl.pathname === '/__zb/sso/continue' && hops < 5) {
    if (!firstTicketPath) firstTicketPath = nextUrl.pathname + nextUrl.search;
    const hop = await raw(nextUrl.host, nextUrl.pathname + nextUrl.search);
    syncCookies.push({ host: nextUrl.host, cookie: firstCookie(hop.setCookies), status: hop.status });
    finalLocation = hop.headers.location || '';
    nextUrl = finalLocation ? new URL(finalLocation, 'http://placeholder') : null;
    hops += 1;
    const loc = hop.headers.location || '';
    if (!loc.includes('/__zb/sso/continue')) break;
    nextUrl = new URL(loc);
  }
  check('会话扇出依次为各绑定域名写入本地会话（A、B 两个域名）',
    hops === 2 && syncCookies[0].host === 'a.example.test' && syncCookies[0].cookie === loginCookie
      && syncCookies[1].host === 'b.example.test' && syncCookies[1].cookie === loginCookie,
    JSON.stringify(syncCookies));
  check('扇出完成后回到登录前回跳地址', finalLocation === `http://${HOST_MAIN}/portal`, finalLocation);
  r = await raw('a.example.test', firstTicketPath);
  check('票据一次性：重复使用返回 400', r.status === 400, `HTTP ${r.status}`);

  // 用过期的伪造票据也拒绝
  r = await raw('a.example.test', '/__zb/sso/continue?t=not-a-real-ticket');
  check('无效票据被拒绝', r.status === 400, `HTTP ${r.status}`);

  // 从绑定域名登录时：同步地址跳过当前域名，只同步其他域名
  r = await raw('a.example.test', '/api/login', { method: 'POST', body: { username: 'admin', password: 'Root@Pass2026' } });
  check('在 A 域名登录时会话扇出从其他域名（B）开始',
    r.status === 200 && /^http:\/\/b\.example\.test\/__zb\/sso\/continue\?t=/.test(String(r.json?.ssoSyncUrl || '')),
    r.json?.ssoSyncUrl || '');

  // 提交清理
  if (proc) proc.kill();
  if (mockA) mockA.server.close();
  if (mockB) mockB.server.close();
  await wait(200);
  try { fs.unlinkSync(DB_PATH); } catch { /* ignore */ }
  try { fs.unlinkSync(DB_PATH + '-wal'); } catch { /* ignore */ }
  try { fs.unlinkSync(DB_PATH + '-shm'); } catch { /* ignore */ }

  const failed = results.filter((x) => !x.ok);
  console.log(`\n域名模式：${results.length - failed.length}/${results.length} 通过`);
  process.exit(failed.length ? 1 : 0);
}

main().catch(async (err) => {
  console.error('测试异常:', err);
  if (proc) proc.kill();
  if (mockA) mockA.server.close();
  if (mockB) mockB.server.close();
  process.exit(1);
});
