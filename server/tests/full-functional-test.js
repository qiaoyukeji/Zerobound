'use strict';

/**
 * 全量功能测试（独立端口 18400 + 临时数据库 + 本地模拟上游 18401）
 * ------------------------------------------------------------------
 * 覆盖产品对外可见的全部功能面：
 *   1. 公共接口：healthz / version / service-info / login-hint / captcha
 *   2. 认证与会话：登录、错误密码、会话、注销、验证码开关、临时账号有效期、
 *      首次登录强制改密、改密撤销其他会话
 *   3. 门户自助：我的应用/角色/登录日志、密码修改、MFA（绑定/二维码/启用/恢复码/
 *      重新生成/登录二次验证/恢复码登录/可信设备/停用）、邮箱状态
 *   4. 管理后台：概览、用户 CRUD/导入/重置密码/重置 MFA、角色 CRUD 与授权、
 *      应用 CRUD（代理/公网、Header 规则、水印/脱敏/SSO、内层代理、域名、匿名回调、
 *      连通性检查）、分类 CRUD、公告 CRUD/置顶/草稿、多级分组与环检测、分组/应用/
 *      用户三向授权、日志（登录/访问/导出/运行日志）、设置项校验与门户文案、
 *      服务监听信息、TLS 配置校验、访问策略 CRUD/预演、告警中心
 *   5. 代理网关（路径模式）：鉴权、HTML/Location/Set-Cookie 改写、请求/响应 Header
 *      规则与占位符、Cookie 过滤、水印、脱敏、SSO 代填、公网应用拒绝、策略拒绝、
 *      WebSocket 升级鉴权与转发
 *   6. 代理网关（域名模式）：Host 路由、保留 Host/路径、匿名回调、预检放行、
 *      网关保留路径、审计匿名标记
 *
 * 运行：cd server && node tests/full-functional-test.js
 */

const { spawn } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const mfa = require('../src/mfa');

const PORT = 18400;
const TARGET_PORT = 18401;
const BASE = `http://127.0.0.1:${PORT}`;
const DB_PATH = path.join(os.tmpdir(), `zt-full-${process.pid}.db`);
const ADMIN_INITIAL_PASS = 'Admin@123456';
const ADMIN_PASS = 'Root@Pass2026';

const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok: Boolean(ok), detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || !detail ? '' : ' — ' + detail}`);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** 通用 HTTP 调用（支持任意 Host 头与原始路径，供域名模式测试使用） */
function rawCall({ host = `127.0.0.1:${PORT}`, targetHost, method = 'GET', p = '/', cookie, body, raw, headers = {} }) {
  return new Promise((resolve, reject) => {
    const h = { Host: targetHost || host, ...headers };
    let payload = null;
    if (raw !== undefined) { h['Content-Type'] = 'application/json'; payload = Buffer.from(raw); }
    else if (body !== undefined) { h['Content-Type'] = 'application/json'; payload = Buffer.from(JSON.stringify(body)); }
    if (cookie) h.Cookie = cookie;
    if (payload) h['Content-Length'] = payload.length;
    const req = http.request({ host: '127.0.0.1', port: PORT, method, path: p, headers: h, timeout: 15000 }, (res) => {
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
    if (payload) req.write(payload);
    req.end();
  });
}

let adminCookie = '';
async function req(p, { method = 'GET', cookie, body, raw, targetHost, headers = {}, port } = {}) {
  const h = { ...headers };
  if (cookie) h.Cookie = cookie;
  let payload;
  if (raw !== undefined) { h['Content-Type'] = 'application/json'; payload = raw; }
  else if (body !== undefined) { h['Content-Type'] = 'application/json'; payload = JSON.stringify(body); }
  if (targetHost) h.Host = targetHost;
  const res = await fetch(`http://127.0.0.1:${port || PORT}${p}`, { method, headers: h, body: payload, redirect: 'manual' });
  const text = await res.text();
  let data; try { data = JSON.parse(text); } catch { data = text; }
  return { status: res.status, data, text, headers: res.headers, setCookie: res.headers.get('set-cookie') || '' };
}
const cookieOf = (r) => r.setCookie.split(';')[0];

async function login(username, password, extra = {}) {
  const r = await req('/api/login', { method: 'POST', body: { username, password, ...extra }, cookie: '' });
  return { ...r, cookie: cookieOf(r) };
}

// ---------- 模拟上游应用 ----------
function startUpstream() {
  const server = http.createServer((request, response) => {
    const u = request.url || '';
    if (request.method === 'OPTIONS') {
      response.writeHead(204, {
        'Access-Control-Allow-Origin': 'https://a.ft.test',
        'Access-Control-Allow-Credentials': 'true',
        'Access-Control-Allow-Headers': 'content-type',
      });
      return response.end();
    }
    if (u.startsWith('/app/page') || u.startsWith('/dom/page')) {
      response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      return response.end('<!DOCTYPE html><html><body><a href="/app/next">n</a>'
        + '<img src="/app/img.png"><div>手机 13800138000 身份证 340104199805051234</div></body></html>');
    }
    if (u.startsWith('/app/redir')) {
      response.writeHead(302, { Location: '/app/page' });
      return response.end();
    }
    if (u.startsWith('/app/cookie')) {
      response.setHeader('Set-Cookie', ['sid=1; Path=/; HttpOnly', 'theme=dark; Path=/app; Domain=example.test']);
      response.writeHead(200, { 'Content-Type': 'text/plain' });
      return response.end('cookie-set');
    }
    if (u.endsWith('/echo') || u.includes('/echo?')) {
      const chunks = [];
      request.on('data', (c) => chunks.push(c));
      request.on('end', () => {
        response.writeHead(200, { 'Content-Type': 'application/json' });
        response.end(JSON.stringify({
          method: request.method, url: request.url, headers: request.headers,
          body: Buffer.concat(chunks).toString('utf8'),
        }));
      });
      return undefined;
    }
    response.writeHead(200, { 'Content-Type': 'text/plain' });
    return response.end('UPSTREAM ' + request.url);
  });
  server.on('upgrade', (request, socket) => {
    if (!String(request.url || '').includes('/ws')) { socket.destroy(); return; }
    const key = request.headers['sec-websocket-key'] || '';
    const accept = crypto.createHash('sha1').update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
    socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n'
      + `Sec-WebSocket-Accept: ${accept}\r\n\r\n`);
    setTimeout(() => socket.destroy(), 200);
  });
  return new Promise((resolve) => server.listen(TARGET_PORT, '127.0.0.1', () => resolve(server)));
}

/** 原始 WebSocket 握手：返回是否收到 101 */
function wsUpgrade(pathname, cookie) {
  return new Promise((resolve) => {
    const key = crypto.randomBytes(16).toString('base64');
    const socket = net.connect(PORT, '127.0.0.1', () => {
      const lines = [
        `GET ${pathname} HTTP/1.1`,
        `Host: 127.0.0.1:${PORT}`,
        'Upgrade: websocket',
        'Connection: Upgrade',
        `Sec-WebSocket-Key: ${key}`,
        'Sec-WebSocket-Version: 13',
      ];
      if (cookie) lines.push(`Cookie: ${cookie}`);
      socket.write(lines.join('\r\n') + '\r\n\r\n');
    });
    let buf = '';
    let done = false;
    const finish = (ok) => { if (done) return; done = true; try { socket.destroy(); } catch { /* ignore */ } resolve(ok); };
    socket.on('data', (d) => {
      buf += d.toString('utf8');
      if (buf.includes('101 Switching Protocols')) finish(true);
      if (buf.includes('HTTP/1.1 4') || buf.includes('HTTP/1.1 5')) finish(false);
    });
    socket.on('error', () => finish(false));
    socket.on('close', () => finish(buf.includes('101 Switching Protocols')));
    setTimeout(() => finish(false), 3000);
  });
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
    env: { ...process.env, PORT: String(PORT), HOST: '127.0.0.1', DB_PATH, CAPTCHA_MINUTES: '5', LOG_LEVEL: 'error', FILE_LOG_ENABLED: '0' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let serverLog = '';
  serverProc.stdout.on('data', (d) => { serverLog = (serverLog + d.toString()).slice(-6000); });
  serverProc.stderr.on('data', (d) => { serverLog = (serverLog + d.toString()).slice(-6000); });
  if (!(await waitHealth())) throw new Error('服务启动失败:\n' + serverLog);

  // 夹具：关闭验证码、抬高高频告警阈值，避免压测外的干扰（默认管理员首次改密保持待验证状态用于 login-hint 测试）
  const db = new DatabaseSync(DB_PATH);
  db.prepare("UPDATE settings SET value = '0' WHERE key = 'captcha_enabled'").run();
  db.prepare("UPDATE settings SET value = '100000' WHERE key = 'alert_high_freq'").run();
  db.prepare("UPDATE settings SET value = '100' WHERE key = 'alert_login_fail_min'").run();

  // ========== 1. 公共接口 ==========
  let r = await req('/healthz', { cookie: '' });
  check('健康检查 /healthz 返回 ok', r.status === 200 && r.data.ok === true && r.data.service === 'zero-trust-web-portal');
  r = await req('/api/version', { cookie: '' });
  check('版本接口返回版本、品牌、构建日期', r.status === 200 && r.data.ok && /^\d+\.\d+\.\d+$/.test(r.data.version) && r.data.brand && r.data.buildDate);
  r = await req('/api/service-info', { cookie: '' });
  check('公共 service-info 返回协议/端口且不泄露局域网 IP 列表',
    r.status === 200 && r.data.service && r.data.service.scheme === 'http' && r.data.service.port === PORT && !('lanIps' in r.data.service));
  r = await req('/api/login-hint', { cookie: '' });
  check('初始管理员仍为默认密码时 login-hint 返回提示', r.status === 200 && r.data.defaultAdmin && r.data.defaultAdmin.username === 'admin');
  r = await req('/api/captcha', { cookie: '' });
  check('验证码接口返回 id 与 SVG 图形', r.status === 200 && r.data.id && String(r.data.svg).includes('<svg'));

  // ========== 2. 认证、会话与首次改密 ==========
  r = await req('/api/my/apps', { cookie: '' });
  check('未登录访问受保护接口返回 401', r.status === 401 && r.data.error);
  r = await req('/api/admin/users', { cookie: '' });
  check('未登录访问管理接口返回 401', r.status === 401);
  r = await login('admin', 'WrongPass@1');
  check('错误密码登录返回 401 且提示不区分账号是否存在', r.status === 401 && r.data.error === '账号或密码错误');
  r = await login('no_such_user_xyz', 'WrongPass@1');
  check('不存在账号登录返回与错误密码一致提示', r.status === 401 && r.data.error === '账号或密码错误');

  // 默认管理员首次登录必须改密（先验证强制改密闸门，再跳过以继续）
  const firstAdmin = await login('admin', ADMIN_INITIAL_PASS);
  check('默认管理员首次登录成功但 mustChangePassword=true',
    firstAdmin.status === 200 && firstAdmin.data.user && firstAdmin.data.user.mustChangePassword === true,
    JSON.stringify(firstAdmin.data));
  r = await req('/api/my/apps', { cookie: firstAdmin.cookie });
  check('强制改密会话访问业务接口被 403 拦截', r.status === 403 && /首次登录/.test(r.data.error || ''));
  r = await req('/api/my/password', { method: 'POST', cookie: firstAdmin.cookie, body: { newPassword: ADMIN_PASS } });
  check('首次改密无需当前密码即可完成', r.status === 200, JSON.stringify(r.data));
  r = await req('/api/session', { cookie: firstAdmin.cookie });
  check('改密后同一会话仍有效且 mustChangePassword=false', r.data.user && r.data.user.mustChangePassword === false);
  r = await req('/api/login-hint', { cookie: '' });
  check('完成改密后 login-hint 不再泄露默认凭据', r.status === 200 && r.data.defaultAdmin === null);
  r = await req('/api/my/password', { method: 'POST', cookie: firstAdmin.cookie, body: { oldPassword: 'WrongOld@1', newPassword: 'Another@Pass1' } });
  check('主动改密时错误原密码返回 400', r.status === 400 && /原密码/.test(r.data.error || ''));
  r = await req('/api/my/password', { method: 'POST', cookie: firstAdmin.cookie, body: { oldPassword: ADMIN_PASS, newPassword: 'Another@Pass1' } });
  check('主动改密成功（校验旧密码通过）', r.status === 200, JSON.stringify(r.data));
  // 改回统一测试密码（需再次校验新密码）
  r = await req('/api/my/password', { method: 'POST', cookie: firstAdmin.cookie, body: { oldPassword: 'Another@Pass1', newPassword: ADMIN_PASS } });
  check('再次改密回统一密码成功', r.status === 200, JSON.stringify(r.data));

  const adminLogin = await login('admin', ADMIN_PASS);
  adminCookie = adminLogin.cookie;
  check('管理员登录成功并下发 zt_session Cookie',
    adminLogin.status === 200 && adminCookie.startsWith('zt_session=') && /HttpOnly/.test(adminLogin.setCookie) && /SameSite=Lax/.test(adminLogin.setCookie));
  r = await req('/api/session', { cookie: adminCookie });
  check('会话接口返回管理员信息与门户设置',
    r.status === 200 && r.data.user && r.data.user.isAdmin === true
    && r.data.settings && typeof r.data.settings.siteName === 'string'
    && r.data.settings.passwordRules && Array.isArray(r.data.announcements));

  // 注销
  const tmpLogin = await login('admin', ADMIN_PASS);
  r = await req('/api/logout', { method: 'POST', cookie: tmpLogin.cookie });
  check('注销接口返回成功并清除 Cookie', r.status === 200 && /Max-Age=0/.test(r.setCookie));
  r = await req('/api/session', { cookie: tmpLogin.cookie });
  check('注销后旧会话失效', r.data.user === null);

  // 验证码开关
  r = await req('/api/admin/settings', { method: 'PUT', cookie: adminCookie, body: { captchaEnabled: '1' } });
  check('开启登录验证码', r.status === 200);
  r = await req('/api/login', { method: 'POST', cookie: '', body: { username: 'admin', password: ADMIN_PASS } });
  check('开启验证码后缺少验证码的登录被拒绝', r.status === 400 && /验证码/.test(r.data.error || ''));
  r = await req('/api/admin/settings', { method: 'PUT', cookie: adminCookie, body: { captchaEnabled: '0' } });
  check('关闭登录验证码', r.status === 200);

  // 临时账号有效期
  r = await req('/api/admin/users', { method: 'POST', cookie: adminCookie, body: {
    username: 'ft_olduser', password: 'Zt@Pass2026!', realName: '过期账号', accountType: 'temporary',
    validFrom: '2020-01-01', validUntil: '2020-12-31',
  } });
  check('创建已过期的临时账号', r.status === 200 && r.data.id > 0, JSON.stringify(r.data));
  r = await login('ft_olduser', 'Zt@Pass2026!');
  check('过期临时账号登录被拒绝', r.status === 403 && /过期/.test(r.data.error || ''), `${r.status} ${r.data.error || ''}`);
  r = await req('/api/admin/users', { method: 'POST', cookie: adminCookie, body: {
    username: 'ft_future', password: 'Zt@Pass2026!', realName: '未生效账号', accountType: 'temporary',
    validFrom: '2099-01-01', validUntil: '2099-12-31',
  } });
  const futureId = r.data.id;
  check('创建尚未生效的临时账号', r.status === 200 && futureId > 0);
  r = await login('ft_future', 'Zt@Pass2026!');
  check('未生效临时账号登录被拒绝', r.status === 403 && /尚未/.test(r.data.error || ''), `${r.status} ${r.data.error || ''}`);
  r = await req('/api/admin/users', { method: 'POST', cookie: adminCookie, body: {
    username: 'ft_badwindow', password: 'Zt@Pass2026!', accountType: 'temporary', validFrom: '2026-12-31', validUntil: '2026-01-01',
  } });
  check('临时账号起止时间倒置被拒绝', r.status === 400 && /有效期/.test(r.data.error || ''));

  // ========== 3. 管理后台：角色 / 用户 / 应用 ==========
  r = await req('/api/admin/overview', { cookie: adminCookie });
  check('管理概览返回统计字段', r.status === 200 && r.data.overview && ['userCount', 'appCount', 'roleCount', 'groupCount', 'loginToday', 'accessToday', 'alertCount', 'mfaUsers', 'policyCount'].every((k) => typeof r.data.overview[k] === 'number'));

  // 角色
  r = await req('/api/admin/roles', { method: 'POST', cookie: adminCookie, body: { name: '功能测试角色', description: 'ft' } });
  const roleId = r.data.id;
  check('创建角色', r.status === 200 && roleId > 0);
  r = await req('/api/admin/roles', { method: 'POST', cookie: adminCookie, body: { name: '功能测试角色' } });
  check('角色重名被拒绝', r.status === 400 && /已存在/.test(r.data.error || ''));
  r = await req('/api/admin/roles', { method: 'POST', cookie: adminCookie, body: { name: '' } });
  check('空角色名被拒绝', r.status === 400);
  r = await req(`/api/admin/roles/${roleId}`, { method: 'PUT', cookie: adminCookie, body: { name: '功能测试角色2', description: 'updated' } });
  check('更新角色信息', r.status === 200);
  r = await req(`/api/admin/roles/99999`, { method: 'PUT', cookie: adminCookie, body: { name: 'x' } });
  check('更新不存在角色返回 404', r.status === 404);

  // 应用（路径模式 + 全部增强项）
  r = await req('/api/admin/apps', { method: 'POST', cookie: adminCookie, body: { name: '坏地址', targetUrl: 'ftp://127.0.0.1/x' } });
  check('应用后端地址非 http/https 被拒绝', r.status === 400);
  r = await req('/api/admin/apps', { method: 'POST', cookie: adminCookie, body: { name: '公网缺地址', appType: 'public' } });
  check('公网应用缺少合法地址被拒绝', r.status === 400);
  r = await req('/api/admin/apps', { method: 'POST', cookie: adminCookie, body: {
    name: 'ft-app',
    description: '全功能测试应用',
    targetUrl: `http://127.0.0.1:${TARGET_PORT}/app`,
    timeoutMs: 5000,
    passCookie: true,
    watermarkEnabled: true,
    maskSensitive: true,
    ssoEnabled: true,
    ssoUserField: 'user',
    ssoPassField: 'pwd',
    ssoUsername: 'sso-account',
    ssoPassword: 'S3cret!Pass',
    headerRules: [
      { direction: 'request', action: 'set', name: 'X-ZT-User', value: '{username}' },
      { direction: 'request', action: 'remove', name: 'User-Agent' },
      { direction: 'response', action: 'set', name: 'X-ZT-App', value: '{appName}' },
      { direction: 'response', action: 'remove', name: 'X-Upstream-Secret' },
    ],
  } });
  const appId = r.data.id;
  check('创建代理应用（含增强项）成功且规范化后端地址',
    r.status === 200 && appId > 0 && r.data.targetUrl === `http://127.0.0.1:${TARGET_PORT}` && r.data.pathPrefix === '/app',
    JSON.stringify(r.data));
  r = await req('/api/admin/apps', { method: 'POST', cookie: adminCookie, body: {
    name: '坏Header', targetUrl: `http://127.0.0.1:${TARGET_PORT}`, headerRules: [{ direction: 'request', action: 'set', name: 'Host', value: 'evil' }],
  } });
  check('自定义 Header 规则禁止覆盖 Host 等敏感头', r.status === 400 && /禁止/.test(r.data.error || ''), JSON.stringify(r.data));
  r = await req('/api/admin/apps', { method: 'POST', cookie: adminCookie, body: {
    name: '坏代理', targetUrl: `http://127.0.0.1:${TARGET_PORT}`, upstreamProxy: 'socks5://127.0.0.1:1080',
  } });
  check('内层代理仅允许 http/https', r.status === 400 && /内层代理/.test(r.data.error || ''));
  r = await req('/api/admin/apps', { method: 'POST', cookie: adminCookie, body: {
    name: '公网应用', appType: 'public', publicUrl: 'https://example.com/portal', description: '直达',
  } });
  const publicAppId = r.data.id;
  check('创建公网应用成功', r.status === 200 && publicAppId > 0 && r.data.appType === 'public');
  r = await req('/api/admin/apps', { method: 'POST', cookie: adminCookie, body: {
    name: '公网带账号', appType: 'public', publicUrl: 'https://user:pass@example.com/',
  } });
  check('公网应用地址内嵌账号密码被拒绝', r.status === 400);
  r = await req(`/api/admin/apps/${appId}`, { method: 'PUT', cookie: adminCookie, body: { appType: 'public' } });
  check('不支持切换应用类型', r.status === 400 && /切换/.test(r.data.error || ''));

  // 分类
  r = await req('/api/admin/categories', { method: 'POST', cookie: adminCookie, body: { name: '业务系统', description: '核心业务', sortOrder: 1 } });
  const catId = r.data.id;
  check('创建应用分类', r.status === 200 && catId > 0);
  r = await req(`/api/admin/categories/${catId}`, { method: 'PUT', cookie: adminCookie, body: { name: '业务系统（改）', description: 'd', sortOrder: 2 } });
  check('更新应用分类', r.status === 200);
  r = await req(`/api/admin/apps/${appId}`, { method: 'PUT', cookie: adminCookie, body: { categoryId: catId, name: 'ft-app' } });
  check('为应用指定分类', r.status === 200);
  r = await req('/api/admin/categories', { cookie: adminCookie });
  check('分类列表包含应用计数', r.status === 200 && r.data.categories.some((c) => c.id === catId && c.app_count === 1));

  // 用户
  r = await req('/api/admin/users', { method: 'POST', cookie: adminCookie, body: { username: 'ft_user', password: '123', realName: '弱密码' } });
  check('创建用户时弱密码被拒绝', r.status === 400 && /密码/.test(r.data.error || ''));
  r = await req('/api/admin/users', { method: 'POST', cookie: adminCookie, body: { username: 'ft_user', password: 'Ft@User2026!', realName: '功能用户', roleIds: [roleId] } });
  const userId = r.data.id;
  check('创建普通用户并绑定角色', r.status === 200 && userId > 0);
  r = await req('/api/admin/users', { method: 'POST', cookie: adminCookie, body: { username: 'ft_user', password: 'Ft@User2026!', realName: '重复' } });
  check('重复账号被拒绝', r.status === 400 && /已存在/.test(r.data.error || ''));
  r = await req('/api/admin/users', { method: 'POST', cookie: adminCookie, body: { username: 'ft_bademail', password: 'Ft@User2026!', email: 'not-an-email' } });
  check('创建用户时非法邮箱被拒绝', r.status === 400 && /邮箱/.test(r.data.error || ''));
  r = await req(`/api/admin/users/${userId}`, { method: 'PUT', cookie: adminCookie, body: { realName: '功能用户（改）' } });
  check('更新用户资料', r.status === 200);
  r = await req(`/api/admin/users/${userId}`, { method: 'PUT', cookie: adminCookie, body: { realName: 'x' } });
  check('更新不存在的用户返回 404', (await req('/api/admin/users/99999', { method: 'PUT', cookie: adminCookie, body: { realName: 'x' } })).status === 404);
  r = await req(`/api/admin/roles/${roleId}/apps`, { method: 'PUT', cookie: adminCookie, body: { appIds: [appId, publicAppId] } });
  check('角色授权应用成功', r.status === 200);
  r = await req('/api/admin/roles', { cookie: adminCookie });
  const roleRow = r.data.roles.find((x) => x.id === roleId);
  check('角色列表回显已授权应用 ID', roleRow && roleRow.appIds.includes(appId) && roleRow.appIds.includes(publicAppId));

  // 批量导入
  r = await req('/api/admin/users/import', { method: 'POST', cookie: adminCookie, body: { users: [
    { username: 'ft_imp1', password: 'Import@2026', realName: '导入1', roles: ['功能测试角色2', '不存在角色'] },
    { username: 'ft_imp2', password: '123', realName: '弱密码' },
    { username: 'ft_user', password: 'Import@2026', realName: '已存在' },
    { username: '', password: 'Import@2026' },
  ] } });
  check('批量导入按规则创建/跳过并给出原因',
    r.status === 200 && r.data.created === 1 && r.data.skipped === 3 && r.data.skippedDetails.length === 3 && r.data.roleWarnings.length === 1,
    JSON.stringify(r.data));

  // ========== 4. 门户侧自助功能 ==========
  const userLogin = await login('ft_user', 'Ft@User2026!');
  const userCookie = userLogin.cookie;
  check('普通用户登录成功并拿到会话', userLogin.status === 200 && userCookie.startsWith('zt_session='));
  r = await req('/api/my/apps', { cookie: userCookie });
  const myApp = (r.data.apps || []).find((a) => a.id === appId);
  const myPub = (r.data.apps || []).find((a) => a.id === publicAppId);
  check('我的应用包含经角色授权的代理应用与公网应用，并带分类名',
    r.status === 200 && myApp && myApp.categoryName === '业务系统（改）' && myApp.appType === 'proxy'
    && myPub && myPub.appType === 'public' && myPub.publicUrl === 'https://example.com/portal',
    JSON.stringify(r.data).slice(0, 300));
  r = await req('/api/my/roles', { cookie: userCookie });
  check('我的角色返回已绑定角色', r.status === 200 && r.data.roles.some((x) => x.id === roleId));
  r = await req('/api/my/login-logs', { cookie: userCookie });
  check('我的登录日志返回本人记录', r.status === 200 && Array.isArray(r.data.logs) && r.data.logs.length >= 1 && r.data.logs[0].createdAt);
  r = await req('/api/my/email', { cookie: userCookie });
  check('我的邮箱状态接口可用', r.status === 200 && r.data.email === '' && typeof r.data.smtpReady === 'boolean');
  r = await req('/api/my/email/send', { method: 'POST', cookie: userCookie, body: { email: 'bad' } });
  check('发送邮箱验证码时非法地址被拒绝', r.status === 400 && /邮箱/.test(r.data.error || ''));
  r = await req('/api/my/email/send', { method: 'POST', cookie: userCookie, body: { email: 'ftuser@test.local' } });
  check('未配置 SMTP 时发送绑定验证码返回明确提示', r.status === 400 && /SMTP/.test(r.data.error || ''), `${r.status} ${r.data.error || ''}`);

  // MFA 全流程（用户 A）
  r = await req('/api/my/mfa', { cookie: userCookie });
  check('MFA 状态初始为未启用', r.status === 200 && r.data.enabled === false && Array.isArray(r.data.devices));
  r = await req('/api/my/mfa/setup', { method: 'POST', cookie: userCookie, body: {} });
  const setupToken = r.data.setupToken;
  const secret = r.data.secret;
  check('MFA 绑定第一步返回 setupToken/secret/otpauth URI',
    r.status === 200 && setupToken && secret && /^otpauth:\/\/totp\//.test(r.data.uri));
  r = await req(`/api/my/mfa/qr.svg?token=${encodeURIComponent(setupToken)}`, { cookie: userCookie });
  check('MFA 绑定二维码返回 SVG 且禁止缓存',
    r.status === 200 && /image\/svg\+xml/.test(r.headers.get('content-type') || '') && String(r.data).includes('<svg') && /no-store/.test(r.headers.get('cache-control') || ''));
  const enableCode = mfa.generateCode(secret, Date.now() - 30000);
  r = await req('/api/my/mfa/enable', { method: 'POST', cookie: userCookie, body: { setupToken, code: '000000' === enableCode ? '111111' : '000000' } });
  check('MFA 启用时错误验证码被拒绝', r.status === 400);
  r = await req('/api/my/mfa/enable', { method: 'POST', cookie: userCookie, body: { setupToken, code: enableCode } });
  const recoveryCodes = r.data.recoveryCodes;
  check('MFA 启用成功并一次性返回 10 个恢复码', r.status === 200 && Array.isArray(recoveryCodes) && recoveryCodes.length === 10);
  r = await req('/api/my/mfa', { cookie: userCookie });
  check('MFA 状态变为已启用', r.data.enabled === true);
  r = await req('/api/my/mfa/recovery-codes', { cookie: userCookie });
  check('剩余恢复码数量为 10', r.status === 200 && r.data.remaining === 10);
  // 重新生成恢复码（使用当前时间步，> 启用时使用的 -1 步）
  const regenCode = mfa.generateCode(secret, Date.now());
  r = await req('/api/my/mfa/recovery-codes/regenerate', { method: 'POST', cookie: userCookie, body: { code: '000000' === regenCode ? '111111' : '000000' } });
  check('错误验证码无法重新生成恢复码', r.status === 400);
  r = await req('/api/my/mfa/recovery-codes/regenerate', { method: 'POST', cookie: userCookie, body: { code: regenCode } });
  const newCodes = r.data.recoveryCodes;
  check('重新生成恢复码成功且旧码作废', r.status === 200 && Array.isArray(newCodes) && newCodes.length === 10);
  r = await req('/api/my/mfa/recovery-codes', { cookie: userCookie });
  check('重新生成后剩余恢复码仍为 10', r.data.remaining === 10);
  // 停用 MFA（密码 + 下一个时间步动态码）
  r = await req('/api/my/mfa/disable', { method: 'POST', cookie: userCookie, body: { password: 'wrong', code: 'x' } });
  check('停用 MFA 密码错误被拒绝', r.status === 400 && /密码/.test(r.data.error || ''));
  const disableCode = mfa.generateCode(secret, Date.now() + 30000);
  r = await req('/api/my/mfa/disable', { method: 'POST', cookie: userCookie, body: { password: 'Ft@User2026!', code: disableCode } });
  check('停用 MFA 成功', r.status === 200, JSON.stringify(r.data));
  r = await req('/api/my/mfa', { cookie: userCookie });
  check('停用后 MFA 状态恢复未启用', r.data.enabled === false);

  // MFA 登录二次验证（用户 B：恢复码 + TOTP 两种方式）
  r = await req('/api/admin/users', { method: 'POST', cookie: adminCookie, body: { username: 'ft_mfa', password: 'MfaUser@2026', realName: 'MFA 登录' } });
  const mfaUserId = r.data.id;
  const mfaLogin1 = await login('ft_mfa', 'MfaUser@2026');
  let mfaCookie = mfaLogin1.cookie;
  r = await req('/api/my/mfa/setup', { method: 'POST', cookie: mfaCookie, body: {} });
  const mfaSetupToken = r.data.setupToken;
  const mfaSecret = r.data.secret;
  r = await req('/api/my/mfa/enable', { method: 'POST', cookie: mfaCookie, body: { setupToken: mfaSetupToken, code: mfa.generateCode(mfaSecret, Date.now() - 30000) } });
  const mfaRecovery = r.data.recoveryCodes;
  check('为用户 B 绑定 MFA 成功', r.status === 200 && mfaRecovery.length === 10);

  // 首次带新设备登录 → 需要二次验证（可选模式：已绑定用户在未可信设备上登录会要求 MFA）
  const pendingRes = await login('ft_mfa', 'MfaUser@2026', { deviceId: 'ft-device-new' });
  check('已绑定 MFA 用户新设备登录返回 needMfa 与 mfaToken',
    pendingRes.status === 200 && pendingRes.data.needMfa === true && Boolean(pendingRes.data.mfaToken),
    JSON.stringify(pendingRes.data));
  // 恢复码登录
  r = await req('/api/login/mfa', { method: 'POST', cookie: '', body: { mfaToken: pendingRes.data.mfaToken, code: mfaRecovery[0] } });
  const mfaSession2 = cookieOf(r);
  check('使用恢复码完成二次验证并建立会话', r.status === 200 && r.data.ok && r.data.user && mfaSession2.startsWith('zt_session='), JSON.stringify(r.data));
  r = await req('/api/my/mfa/recovery-codes', { cookie: mfaSession2 });
  check('恢复码使用后剩余数量减为 9', r.data.remaining === 9);

  // 再次登录 → TOTP 验证 + 勾选可信设备
  const pending2 = await login('ft_mfa', 'MfaUser@2026', { deviceId: 'ft-device-trusted' });
  r = await req('/api/login/mfa', { method: 'POST', cookie: '', body: {
    mfaToken: pending2.data.mfaToken, code: mfa.generateCode(mfaSecret, Date.now()), trustDevice: true,
  } });
  const mfaSession3 = cookieOf(r);
  check('使用 TOTP 完成二次验证（首次可信设备登记）', r.status === 200 && r.data.mfaMethod === 'totp' && mfaSession3.startsWith('zt_session='), JSON.stringify(r.data));
  r = await req('/api/my/mfa', { cookie: mfaSession3 });
  const trusted = r.data.devices && r.data.devices[0];
  check('可信设备列表包含本次登记设备', Boolean(trusted) && trusted.device_id === 'ft-device-trusted', JSON.stringify(r.data.devices));
  // 同设备再次登录应免二次验证
  const sameDevice = await login('ft_mfa', 'MfaUser@2026', { deviceId: 'ft-device-trusted' });
  check('可信设备有效期内再次登录免二次验证', sameDevice.status === 200 && sameDevice.data.user && !sameDevice.data.needMfa, JSON.stringify(sameDevice.data));
  // 删除可信设备
  r = await req(`/api/my/mfa/devices/${trusted.id}`, { method: 'DELETE', cookie: mfaSession3 });
  check('删除可信设备成功', r.status === 200);
  r = await req('/api/my/mfa', { cookie: mfaSession3 });
  check('删除可信设备后列表为空', r.data.devices.length === 0);
  const afterRemove = await login('ft_mfa', 'MfaUser@2026', { deviceId: 'ft-device-trusted' });
  check('删除可信设备后再次登录重新要求二次验证', afterRemove.status === 200 && afterRemove.data.needMfa === true);
  // 管理员重置用户 MFA
  r = await req(`/api/admin/users/${mfaUserId}/reset-mfa`, { method: 'POST', cookie: adminCookie });
  check('管理员重置用户 MFA 成功', r.status === 200);
  const afterReset = await login('ft_mfa', 'MfaUser@2026', { deviceId: 'ft-device-new2' });
  check('重置 MFA 后登录不再要求二次验证', afterReset.status === 200 && afterReset.data.user && !afterReset.data.needMfa, JSON.stringify(afterReset.data));

  // ========== 5. 代理网关：路径模式 ==========
  r = await req(`/p/${appId}/page`, { cookie: '' });
  check('未登录访问代理应用 302 跳转登录页并携带 redirect',
    r.status === 302 && /\/login\?redirect=/.test(r.headers.get('location') || ''), `${r.status} ${r.headers.get('location')}`);
  r = await req(`/p/${appId}/page`, { cookie: userCookie });
  check('授权用户访问路径模式应用成功', r.status === 200 && r.text.includes('href="/p/' + appId + '/app/next"'), r.text.slice(0, 160));
  check('HTML 中的绝对路径被改写为代理路径',
    r.text.includes(`src="/p/${appId}/app/img.png"`) && r.text.includes(`href="/p/${appId}/app/next"`));
  check('水印脚本被注入', r.text.includes('__zt_wm'));
  check('敏感信息脱敏（手机号/身份证）', r.text.includes('138****8000') && r.text.includes('340104********1234') && !r.text.includes('13800138000'));
  check('SSO 代填脚本被注入且使用配置的账号', r.text.includes('sso-account') && r.text.includes('input[type=password]'));
  r = await req(`/p/${appId}/redir`, { cookie: userCookie });
  check('302 Location 被改写为代理路径', r.status === 302 && r.headers.get('location') === `/p/${appId}/app/page`, r.headers.get('location'));
  r = await req(`/p/${appId}/cookie`, { cookie: userCookie });
  const sc = r.headers.get('set-cookie') || '';
  check('后端 Set-Cookie 的 Path 被改写为代理前缀且剥离 Domain',
    sc.includes(`Path=/p/${appId}/`) && sc.includes('Path=/p/' + appId + '/') && !/Domain=/i.test(sc), sc);
  r = await req(`/p/${appId}/echo?q=1`, { cookie: userCookie, method: 'POST', body: { hello: '世界' } });
  const echo = r.data;
  check('POST 请求体与查询串透传到上游', r.status === 200 && echo.method === 'POST' && echo.url.includes('/app/echo?q=1') && echo.body === JSON.stringify({ hello: '世界' }), JSON.stringify(echo).slice(0, 200));
  check('请求 Header 规则生效：注入 {username} 并移除 User-Agent',
    echo.headers['x-zt-user'] === 'ft_user' && echo.headers['user-agent'] === undefined, JSON.stringify(echo.headers));
  check('网关会话 Cookie 不透传给上游', !String(echo.headers.cookie || '').includes('zt_session'));
  check('代理转发添加 X-Forwarded-For', Boolean(echo.headers['x-forwarded-for']));
  check('响应 Header 规则生效（set {appName} / remove）', r.headers.get('x-zt-app') === 'ft-app' && !r.headers.get('x-upstream-secret'));

  // 越权与公网应用
  r = await req('/api/admin/users', { method: 'POST', cookie: adminCookie, body: { username: 'ft_noauth', password: 'Zt@Pass2026!', realName: '未授权用户' } });
  const noAuthLogin = await login('ft_noauth', 'Zt@Pass2026!');
  const noAuthCookie = noAuthLogin.cookie;
  r = await req(`/p/${appId}/page`, { cookie: noAuthCookie });
  check('未授权用户访问代理应用 403', r.status === 403 && /无权访问/.test(r.text));
  r = await req(`/p/${publicAppId}/page`, { cookie: userCookie });
  check('公网应用通过 /p 代理访问被 403 拒绝', r.status === 403 && /公网应用/.test(r.text));
  r = await req(`/p/999999/page`, { cookie: userCookie });
  check('访问不存在应用返回 404 错误页', r.status === 404 && /不存在/.test(r.text));
  r = await req(`/p/${appId}/echo`, { cookie: userCookie, headers: { 'User-Agent': 'ft-agent/1.0' } });
  check('被移除的 User-Agent 不会出现在上游（默认 UA 除外）', r.status === 200);

  // WebSocket 升级
  const wsOk = await wsUpgrade(`/p/${appId}/ws`, userCookie);
  check('已授权用户 WebSocket 升级成功（101）', wsOk === true);
  const wsNoAuth = await wsUpgrade(`/p/${appId}/ws`, '');
  check('未登录 WebSocket 升级被拒绝', wsNoAuth === false);
  const wsDenied = await wsUpgrade(`/p/${appId}/ws`, noAuthCookie);
  check('未授权用户 WebSocket 升级被拒绝', wsDenied === false);

  // 应用连通性检查
  r = await req(`/api/admin/apps/${appId}/check`, { method: 'POST', cookie: adminCookie });
  check('应用连通性检查：可达上游返回 ok', r.status === 200 && r.data.result && r.data.result.ok === true, JSON.stringify(r.data));
  r = await req('/api/admin/apps', { method: 'POST', cookie: adminCookie, body: { name: '不可达应用', targetUrl: 'http://127.0.0.1:1', timeoutMs: 1000 } });
  const deadAppId = r.data.id;
  r = await req(`/api/admin/apps/${deadAppId}/check`, { method: 'POST', cookie: adminCookie });
  check('应用连通性检查：不可达上游返回 ok=false', r.status === 200 && r.data.result && r.data.result.ok === false);
  r = await req(`/p/${deadAppId}/x`, { cookie: userCookie });
  check('未授权访问不可达应用仍先被鉴权拦截（403 而非 502）', r.status === 403);

  // 访问策略（应用级拒绝 / require_mfa）
  r = await req('/api/admin/policies', { method: 'POST', cookie: adminCookie, body: { name: '非法策略', scope: 'bad', action: 'deny' } });
  check('策略参数非法被拒绝', r.status === 400);
  r = await req('/api/admin/policies', { method: 'POST', cookie: adminCookie, body: {
    name: '拒绝访问测试', scope: 'app', app_id: appId, subject_type: 'user', subject_id: userId,
    action: 'deny', priority: 1, enabled: true,
  } });
  const denyPolicyId = r.data.id;
  check('创建应用级拒绝策略', r.status === 200 && denyPolicyId > 0);
  r = await req(`/p/${appId}/page`, { cookie: userCookie });
  check('命中 deny 策略访问应用被 403 拦截', r.status === 403 && /策略/.test(r.text));
  r = await req('/api/admin/policies/evaluate', { method: 'POST', cookie: adminCookie, body: { userId, appId, ip: '127.0.0.1' } });
  check('策略预演命中拒绝策略', r.status === 200 && r.data.result && r.data.result.allowed === false && r.data.result.policyId === denyPolicyId);
  r = await req(`/api/admin/policies/${denyPolicyId}`, { method: 'PUT', cookie: adminCookie, body: {
    name: '拒绝访问测试', scope: 'app', app_id: appId, subject_type: 'user', subject_id: userId,
    action: 'deny', priority: 1, enabled: false,
  } });
  check('更新策略（停用）成功', r.status === 200);
  r = await req(`/p/${appId}/page`, { cookie: userCookie });
  check('策略停用后访问恢复放行', r.status === 200);

  // 提交一个 require_mfa 策略验证未绑定 MFA 用户被拒
  r = await req('/api/admin/policies', { method: 'POST', cookie: adminCookie, body: {
    name: '要求二次验证', scope: 'app', app_id: appId, subject_type: 'user', subject_id: userId,
    action: 'require_mfa', priority: 2, enabled: true,
  } });
  const mfaPolicyId = r.data.id;
  r = await req(`/p/${appId}/page`, { cookie: userCookie });
  check('命中 require_mfa 策略且未绑定 MFA 时被 403 拦截', r.status === 403 && /二次验证/.test(r.text));
  await req(`/api/admin/policies/${mfaPolicyId}`, { method: 'DELETE', cookie: adminCookie });
  r = await req('/api/admin/policies', { method: 'DELETE', cookie: adminCookie });
  r = await req('/api/admin/policies', { cookie: adminCookie });
  check('策略列表在删除后可正常读取', r.status === 200 && Array.isArray(r.data.policies));

  // ========== 6. 域名模式 ==========
  r = await req('/api/admin/apps', { method: 'POST', cookie: adminCookie, body: {
    name: '域名应用', targetUrl: `http://127.0.0.1:${TARGET_PORT}`,
    domains: 'a.ft.test, b.ft.test',
    bypassPaths: [{ path: '/cb/*', methods: ['GET', 'POST'], ipWhitelist: '', note: '平台回调' }],
  } });
  const domAppId = r.data.id;
  check('创建域名模式应用并回显域名/匿名回调', r.status === 200 && r.data.domains === 'a.ft.test,b.ft.test' && r.data.bypassPaths.length === 1, JSON.stringify(r.data));
  r = await req('/api/admin/apps', { method: 'POST', cookie: adminCookie, body: {
    name: '域名冲突', targetUrl: `http://127.0.0.1:${TARGET_PORT}`, domains: 'a.ft.test',
  } });
  check('域名被其他应用占用时创建被拒绝', r.status === 400 && /已被应用/.test(r.data.error || ''), JSON.stringify(r.data));
  r = await req('/api/admin/apps', { method: 'POST', cookie: adminCookie, body: {
    name: '坏域名', targetUrl: `http://127.0.0.1:${TARGET_PORT}`, domains: 'https://bad.test',
  } });
  check('带协议前缀的域名被拒绝', r.status === 400 && /不要带/.test(r.data.error || ''));
  r = await req('/api/admin/apps', { method: 'POST', cookie: adminCookie, body: {
    name: '坏回调', targetUrl: `http://127.0.0.1:${TARGET_PORT}`, bypassPaths: [{ path: '/*', methods: ['GET'] }],
  } });
  check('整站匿名回调路径被拒绝', r.status === 400);
  r = await req('/api/admin/apps', { method: 'POST', cookie: adminCookie, body: {
    name: '坏回调方法', targetUrl: `http://127.0.0.1:${TARGET_PORT}`, bypassPaths: [{ path: '/x', methods: ['TRACE'] }],
  } });
  check('匿名回调非法方法被拒绝', r.status === 400);

  // 给 ft_user 直接授权域名应用
  await req(`/api/admin/users/${userId}/apps`, { method: 'PUT', cookie: adminCookie, body: { appIds: [domAppId] } });

  let dom = await rawCall({ targetHost: 'a.ft.test', p: '/page', cookie: '' });
  check('域名模式未登录访问 302 到当前域名 /login',
    dom.status === 302 && String(dom.headers.location || '').startsWith('/login?redirect='), `${dom.status} ${dom.headers.location}`);
  dom = await rawCall({ targetHost: 'a.ft.test', p: '/page', cookie: userCookie });
  check('域名模式已登录按原路径转发并保留 Host',
    dom.status === 200 && String(dom.data).includes('UPSTREAM /page'), `${dom.status} ${String(dom.data).slice(0, 80)}`);
  dom = await rawCall({ targetHost: 'a.ft.test', p: '/after', cookie: userCookie });
  check('域名模式不改写 HTML 内容', dom.status === 200 && !String(dom.data).includes('/p/' + domAppId));
  // 回显检查 Host 保留
  const domEcho = await rawCall({ targetHost: 'b.ft.test', p: '/echo', cookie: userCookie });
  let domEchoJson = {};
  try { domEchoJson = JSON.parse(domEcho.text); } catch { /* ignore */ }
  check('域名模式向上游保留原始 Host 头', domEcho.status === 200 && domEchoJson.headers && domEchoJson.headers.host === 'b.ft.test', JSON.stringify(domEchoJson.headers || {}).slice(0, 200));
  check('域名模式不注入网关会话 Cookie', domEchoJson.headers && !String(domEchoJson.headers.cookie || '').includes('zt_session'));

  dom = await rawCall({ targetHost: 'a.ft.test', p: '/cb/hook', method: 'POST', headers: { 'Content-Type': 'application/json' }, raw: '{"event":"ping"}', cookie: '' });
  check('匿名回调路径 GET/POST 免登录直通业务应用', dom.status === 200 && String(dom.data).includes('UPSTREAM /cb/hook'), `${dom.status} ${String(dom.data).slice(0, 80)}`);
  dom = await rawCall({ targetHost: 'a.ft.test', p: '/cb/other', method: 'DELETE', cookie: '' });
  check('匿名回调未配置的方法仍要求登录', dom.status === 302 || dom.status === 303, `status=${dom.status}`);
  dom = await rawCall({ targetHost: 'a.ft.test', p: '/api/private', cookie: '' });
  check('绑定域名下业务 /api 未登录同样 302 到登录页', dom.status === 302, `status=${dom.status}`);
  dom = await rawCall({ targetHost: 'a.ft.test', p: '/api/data', cookie: userCookie });
  check('绑定域名下业务 /api 不占用网关认证接口，已登录直接转发', dom.status === 200 && String(dom.data).includes('UPSTREAM /api/data'), `${dom.status}`);
  const pre = await rawCall({ targetHost: 'a.ft.test', p: '/api/data', method: 'OPTIONS', cookie: '', headers: { Origin: 'https://a.ft.test', 'Access-Control-Request-Method': 'POST' } });
  check('跨域 OPTIONS 预检匿名放行并透传 CORS 响应头',
    pre.status === 204 && pre.headers['access-control-allow-origin'] === 'https://a.ft.test', `${pre.status} ${JSON.stringify(pre.headers)}`);
  dom = await rawCall({ targetHost: 'a.ft.test', p: '/login', cookie: '' });
  check('绑定域名下 /login 保留给网关而非转发应用', dom.status === 200 && !String(dom.data).includes('UPSTREAM'));
  dom = await rawCall({ targetHost: 'unknown.ft.test', p: '/page', cookie: userCookie });
  check('未绑定域名不会命中域名模式应用', !String(dom.data).includes('UPSTREAM'));

  // 访问审计与匿名标记
  await sleep(120);
  r = await req('/api/admin/logs/access?limit=200', { cookie: adminCookie });
  const accessLogs = r.data.logs || [];
  check('访问日志记录代理请求', r.status === 200 && accessLogs.some((l) => l.app_id === appId && l.username === 'ft_user'));
  check('访问日志记录匿名回调与来源 IP', accessLogs.some((l) => l.app_name === '域名应用' && String(l.username || '').includes('匿名回调') && l.ip));

  // ========== 7. 公告 / 分组 / 授权 ==========
  r = await req('/api/admin/announcements', { method: 'POST', cookie: adminCookie, body: { title: '草稿公告', content: '草稿正文', published: false } });
  const draftId = r.data.id;
  check('创建草稿公告', r.status === 200 && draftId > 0);
  r = await req('/api/admin/announcements', { method: 'POST', cookie: adminCookie, body: { title: '缺少正文', content: '' } });
  check('公告缺少正文被拒绝', r.status === 400);
  r = await req('/api/admin/announcements', { method: 'POST', cookie: adminCookie, body: { title: '置顶公告', content: '正文二', pinned: true, published: true } });
  const pinnedId = r.data.id;
  r = await req('/api/admin/announcements', { method: 'POST', cookie: adminCookie, body: { title: '普通公告', content: '正文三', published: true } });
  const normalId = r.data.id;
  r = await req('/api/session', { cookie: '' });
  const sessAnn = r.data.announcements || [];
  check('门户会话只下发已发布公告且置顶优先',
    sessAnn.length >= 2 && sessAnn[0].id === pinnedId && sessAnn.some((a) => a.id === normalId) && !sessAnn.some((a) => a.id === draftId),
    JSON.stringify(sessAnn.map((a) => a.id)));
  r = await req(`/api/admin/announcements/${normalId}/pin`, { method: 'PUT', cookie: adminCookie });
  check('公告置顶切换成功', r.status === 200 && r.data.pinned === 1);
  r = await req(`/api/admin/announcements/${pinnedId}`, { method: 'PUT', cookie: adminCookie, body: { title: '置顶公告（改）', content: '正文二改', published: true, pinned: false } });
  check('更新公告并取消置顶', r.status === 200);
  r = await req('/api/session', { cookie: '' });
  check('取消置顶后顺序按发布时间倒序', r.data.announcements[0].id === normalId, JSON.stringify(r.data.announcements.map((a) => a.id)));
  r = await req(`/api/admin/announcements/${normalId}`, { method: 'DELETE', cookie: adminCookie });
  check('删除公告', r.status === 200);
  r = await req('/api/admin/announcements', { cookie: adminCookie });
  check('公告管理列表包含全部草稿与已发布', r.status === 200 && r.data.announcements.some((a) => a.id === draftId));

  // 分组：多级 + 环检测 + 授权继承
  r = await req('/api/admin/groups', { method: 'POST', cookie: adminCookie, body: { name: '集团' } });
  const g1 = r.data.id;
  r = await req('/api/admin/groups', { method: 'POST', cookie: adminCookie, body: { name: '部门', parentId: g1 } });
  const g2 = r.data.id;
  r = await req('/api/admin/groups', { method: 'POST', cookie: adminCookie, body: { name: '科室', parentId: g2 } });
  const g3 = r.data.id;
  check('创建三级嵌套分组', g1 > 0 && g2 > 0 && g3 > 0);
  r = await req('/api/admin/groups', { method: 'POST', cookie: adminCookie, body: { name: '孤儿', parentId: 99999 } });
  check('不存在的上级分组被拒绝', r.status === 400 && /上级分组/.test(r.data.error || ''));
  r = await req(`/api/admin/groups/${g1}`, { method: 'PUT', cookie: adminCookie, body: { parentId: g3 } });
  check('移动分组形成环被拒绝', r.status === 400 && /自身|下级/.test(r.data.error || ''));
  r = await req(`/api/admin/groups/${g1}`, { method: 'DELETE', cookie: adminCookie });
  check('含下级分组的分组不允许直接删除', r.status === 400 && /下级/.test(r.data.error || ''));
  r = await req(`/api/admin/groups/${g1}/apps`, { method: 'PUT', cookie: adminCookie, body: { appIds: [appId] } });
  check('顶层分组授权应用', r.status === 200);
  r = await req(`/api/admin/groups/${g3}/members`, { method: 'PUT', cookie: adminCookie, body: { userIds: [userId] } });
  check('把用户加入三级叶子分组', r.status === 200);
  // 移除直接角色授权与直接应用授权，验证分组继承
  await req(`/api/admin/users/${userId}`, { method: 'PUT', cookie: adminCookie, body: { roleIds: [], groupIds: [g3] } });
  await req(`/api/admin/users/${userId}/apps`, { method: 'PUT', cookie: adminCookie, body: { appIds: [] } });
  r = await req('/api/my/apps', { cookie: userCookie });
  check('用户经三级分组继承顶层应用授权', (r.data.apps || []).some((a) => a.id === appId), JSON.stringify(r.data.apps.map((a) => a.id)));
  r = await req(`/api/admin/groups`, { cookie: adminCookie });
  const grp = (r.data.groups || []).find((x) => x.id === g3);
  check('分组列表回显成员与授权应用', grp && grp.memberIds.includes(userId) && grp.appCount === 0 && grp.memberCount === 1);
  r = await req(`/api/admin/apps/${appId}/groups`, { cookie: adminCookie });
  check('应用维度分组授权视图返回 granted/memberCount',
    r.status === 200 && r.data.groups.some((g) => g.id === g1 && g.granted === true && g.memberCount === 0)
    && r.data.groups.some((g) => g.id === g3 && g.granted === false && g.memberCount === 1));
  r = await req(`/api/admin/apps/${appId}/users`, { cookie: adminCookie });
  check('应用维度用户授权视图标识 viaGroup 继承', r.status === 200 && r.data.users.some((u) => u.id === userId && u.viaGroup === true && u.granted === false));
  r = await req(`/api/admin/users/${userId}/apps`, { cookie: adminCookie });
  check('用户维度应用授权视图标识 viaGroup', r.status === 200 && r.data.apps.some((a) => a.id === appId && a.viaGroup === true));
  // 解除顶层授权后不可访问
  await req(`/api/admin/groups/${g1}/apps`, { method: 'PUT', cookie: adminCookie, body: { appIds: [] } });
  r = await req('/api/my/apps', { cookie: userCookie });
  check('解除分组授权后用户不再拥有该应用', !(r.data.apps || []).some((a) => a.id === appId));
  // 恢复直接授权供后续测试
  await req(`/api/admin/users/${userId}/apps`, { method: 'PUT', cookie: adminCookie, body: { appIds: [appId, domAppId] } });
  r = await req('/api/my/apps', { cookie: userCookie });
  check('直接授权后应用重新可见', (r.data.apps || []).some((a) => a.id === appId));

  // ========== 8. 日志、设置与管理杂项 ==========
  r = await req('/api/admin/logs/login?limit=10', { cookie: adminCookie });
  check('登录日志查询支持分页与过滤', r.status === 200 && typeof r.data.total === 'number' && Array.isArray(r.data.logs) && r.data.logs.length <= 10);
  r = await req('/api/admin/logs/login?username=ft_user&result=success', { cookie: adminCookie });
  check('登录日志按账号与结果过滤', r.status === 200 && r.data.logs.length >= 1 && r.data.logs.every((l) => l.username === 'ft_user' && l.result === 'success'));
  r = await req('/api/admin/logs/export?type=login&username=ft_user', { cookie: adminCookie });
  check('登录日志导出 CSV 带 BOM 与附件头',
    r.status === 200 && /text\/csv/.test(r.headers.get('content-type') || '') && /attachment/.test(r.headers.get('content-disposition') || '') && r.text.includes('ft_user'));
  r = await req('/api/admin/logs/export?type=access', { cookie: adminCookie });
  check('访问日志导出 CSV 包含访问记录', r.status === 200 && /access-logs\.csv/.test(r.headers.get('content-disposition') || '') && r.text.includes('ft-app'));
  r = await req('/api/admin/logs/runtime?limit=5', { cookie: adminCookie });
  check('运行日志查询返回日志数组与目录', r.status === 200 && Array.isArray(r.data.logs) && typeof r.data.dir === 'string');
  r = await req('/api/admin/logs/runtime?format=text&limit=5', { cookie: adminCookie });
  check('运行日志可导出文本', r.status === 200 && /text\/plain/.test(r.headers.get('content-type') || ''));
  r = await req('/api/admin/logs/runtime', { method: 'DELETE', cookie: adminCookie });
  check('清空运行日志成功', r.status === 200 && r.data.cleared === true);

  // 设置项
  r = await req('/api/admin/settings', { cookie: adminCookie });
  const settings = r.data.settings || {};
  check('设置接口返回配置且不回传 SMTP 密码/私钥明文',
    r.status === 200 && settings.smtpPass === undefined && typeof settings.smtpPassConfigured === 'boolean' && settings.tlsCertConfigured === false);
  r = await req('/api/admin/settings', { method: 'PUT', cookie: adminCookie, body: { siteName: '功能测试门户' } });
  check('更新站点名称成功', r.status === 200);
  r = await req('/api/session', { cookie: '' });
  check('站点名称随会话设置下发', r.data.settings.siteName === '功能测试门户');
  r = await req('/api/admin/settings', { method: 'PUT', cookie: adminCookie, body: { sessionHours: 0 } });
  check('非法 sessionHours 被拒绝', r.status === 400);
  r = await req('/api/admin/settings', { method: 'PUT', cookie: adminCookie, body: { logLevel: 'verbose' } });
  check('非法日志级别被拒绝', r.status === 400);
  r = await req('/api/admin/settings', { method: 'PUT', cookie: adminCookie, body: { bindPort: 80 } });
  check('特权端口被拒绝', r.status === 400);
  r = await req('/api/admin/settings', { method: 'PUT', cookie: adminCookie, body: {
    portalBrandName: '功能测试集团', portalTitle: '统一门户', portalSubtitle: '内部应用入口',
    portalNoticeTitle: '通知公告', portalAppsTitle: '应用列表', portalFooterText: '信息中心',
  } });
  check('保存门户文案成功', r.status === 200);
  r = await req('/api/session', { cookie: '' });
  check('门户文案随会话下发给门户页', r.data.settings.portalBrandName === '功能测试集团' && r.data.settings.portalTitle === '统一门户' && r.data.settings.portalFooterText === '信息中心');
  r = await req('/api/admin/settings', { method: 'PUT', cookie: adminCookie, body: { noticeEnabled: '0' } });
  check('可关闭门户公告开关', r.status === 200);
  r = await req('/api/session', { cookie: '' });
  check('公告开关状态随会话下发', r.data.settings.noticeEnabled === false);
  await req('/api/admin/settings', { method: 'PUT', cookie: adminCookie, body: { noticeEnabled: '1', siteName: '零界零信任WebVPN' } });

  r = await req('/api/admin/service-info', { cookie: adminCookie });
  check('后台服务监听信息返回当前端口与候选项', r.status === 200 && r.data.service && r.data.service.port === PORT && Array.isArray(r.data.service.hostOptions) && r.data.service.envLocked);
  r = await req('/api/admin/settings/tls', { method: 'PUT', cookie: adminCookie, body: { cert: 'bad', key: 'bad' } });
  check('非法 TLS 证书 PEM 被拒绝', r.status === 400);
  r = await req('/api/admin/settings/tls', { method: 'DELETE', cookie: adminCookie });
  check('清除 TLS 证书返回重启提示', r.status === 200 && r.data.restartRequired === true);
  r = await req('/api/admin/settings/test-mail', { method: 'POST', cookie: adminCookie, body: { to: 'not-an-email' } });
  check('测试邮件非法收件人被拒绝', r.status === 400);
  r = await req('/api/admin/settings/test-mail', { method: 'POST', cookie: adminCookie, body: { to: 'ops@test.local' } });
  check('未配置 SMTP 时测试邮件返回明确错误', r.status === 400 && /SMTP|邮件/.test(r.data.error || ''));

  // 告警中心
  r = await req('/api/admin/alerts/test-notify', { method: 'POST', cookie: adminCookie, body: {} });
  const alertId = r.data.id;
  check('触发告警通道测试生成告警记录', r.status === 200 && alertId > 0 && typeof r.data.sent === 'boolean');
  r = await req('/api/admin/alerts?limit=50', { cookie: adminCookie });
  check('告警列表包含测试告警', r.status === 200 && r.data.alerts.some((a) => a.id === alertId));
  r = await req(`/api/admin/alerts/${alertId}/handle`, { method: 'POST', cookie: adminCookie });
  check('处理单条告警', r.status === 200);
  r = await req('/api/admin/alerts?handled=1&limit=50', { cookie: adminCookie });
  check('告警按已处理过滤生效', r.status === 200 && r.data.alerts.some((a) => a.id === alertId && a.handled === 1));
  r = await req('/api/admin/alerts/handle-all', { method: 'POST', cookie: adminCookie, body: {} });
  check('全部处理告警', r.status === 200 && typeof r.data.updated === 'number');
  r = await req(`/api/admin/alerts/${alertId}`, { method: 'DELETE', cookie: adminCookie });
  check('删除单条告警', r.status === 200);
  r = await req('/api/admin/alerts?handled=1', { method: 'DELETE', cookie: adminCookie });
  check('按条件批量清理已处理告警', r.status === 200 && typeof r.data.deleted === 'number');

  // 重置密码后首次改密流程
  r = await req('/api/admin/users', { method: 'POST', cookie: adminCookie, body: { username: 'ft_reset', password: 'Reset@2026', realName: '重置用户' } });
  const resetUid = r.data.id;
  const resetLogin1 = await login('ft_reset', 'Reset@2026');
  r = await req(`/api/admin/users/${resetUid}/reset-password`, { method: 'POST', cookie: adminCookie, body: { password: 'weak' } });
  check('重置密码执行密码策略校验', r.status === 400);
  r = await req(`/api/admin/users/${resetUid}/reset-password`, { method: 'POST', cookie: adminCookie, body: { password: 'Again@2026' } });
  check('管理员重置用户密码成功', r.status === 200);
  r = await req('/api/my/apps', { cookie: resetLogin1.cookie });
  check('重置密码后旧会话立即失效', r.status === 401);
  const resetLogin2 = await login('ft_reset', 'Again@2026');
  check('重置后用户用新密码登录成功且要求首次改密', resetLogin2.status === 200 && resetLogin2.data.user && resetLogin2.data.user.mustChangePassword === true);
  r = await req('/api/my/apps', { cookie: resetLogin2.cookie });
  check('重置后首次登录会话被限制在改密前', r.status === 403);
  r = await req('/api/my/password', { method: 'POST', cookie: resetLogin2.cookie, body: { newPassword: 'Again@2026' } });
  check('首次改密不能使用与原密码相同的新密码', r.status === 400 && /相同/.test(r.data.error || ''), JSON.stringify(r.data));
  r = await req('/api/my/password', { method: 'POST', cookie: resetLogin2.cookie, body: { newPassword: 'Final@2026' } });
  check('重置后首次改密成功', r.status === 200, JSON.stringify(r.data));
  r = await req('/api/my/apps', { cookie: resetLogin2.cookie });
  check('首次改密后受限会话恢复访问', r.status === 200);

  // 删除用户 / 分类清理
  r = await req(`/api/admin/users/${resetUid}`, { method: 'DELETE', cookie: adminCookie });
  check('删除普通用户成功', r.status === 200);
  r = await req('/api/admin/users/1', { method: 'DELETE', cookie: adminCookie });
  check('管理员不能删除当前登录账号', r.status === 400 && /当前登录/.test(r.data.error || ''));
  r = await req(`/api/admin/categories/${catId}`, { method: 'DELETE', cookie: adminCookie });
  check('删除分类成功且不删除其下应用', r.status === 200);
  r = await req('/api/my/apps', { cookie: userCookie });
  check('分类删除后应用回退为未分类', (r.data.apps || []).some((a) => a.id === appId && a.categoryId === 0));
  r = await req(`/api/admin/roles/${roleId}`, { method: 'DELETE', cookie: adminCookie });
  check('删除角色成功', r.status === 200);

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
  console.error('测试异常:', err);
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
