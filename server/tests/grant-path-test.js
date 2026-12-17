'use strict';
/**
 * 回归测试：应用地址规范化 + 按账号直接授权
 * 独立端口 + 临时数据库，不污染运行实例。
 * 运行：node tests/grant-path-test.js
 */
const { spawn } = require('node:child_process');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const PORT = 18111;
const TARGET_PORT = 18112;
const BASE = 'http://127.0.0.1:' + PORT;
const DB_PATH = path.join(os.tmpdir(), 'zt-gp-' + process.pid + '.db');

const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok: Boolean(ok) });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`);
}
let adminCookie = '';
async function request(method, url, body, opts = {}) {
  const headers = { ...(opts.headers || {}) };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const cookie = opts.cookie !== undefined ? opts.cookie : adminCookie;
  if (cookie) headers.Cookie = cookie;
  const r = await fetch(url.startsWith('http') ? url : BASE + url, {
    method, headers, body: body !== undefined ? JSON.stringify(body) : undefined, redirect: 'manual',
  });
  const sc = r.headers.get('set-cookie');
  if (sc && opts.captureCookie !== false && url.includes('/api/login')) adminCookie = sc.split(';')[0];
  const text = await r.text();
  let data; try { data = JSON.parse(text); } catch { data = text; }
  return { status: r.status, data, text, headers: r.headers };
}
const api = (m, p, b, o) => request(m, BASE + '/api' + p, b, o);
const waitMs = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitHealth(timeout = 8000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeout) {
    try { const r = await fetch(BASE + '/healthz'); if (r.ok) return true; } catch {}
    await waitMs(100);
  }
  return false;
}

// 模拟 SPA 后端：/base/assets/x.js 返回 JS，未知路径返回 index.html（SPA 兜底）
const target = http.createServer((req, res) => {
  const u = req.url || '';
  if (u.startsWith('/base/assets/app.js')) {
    res.writeHead(200, { 'Content-Type': 'application/javascript' });
    res.end('/* real js */ window.OK=1;');
  } else {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end('<!DOCTYPE html><html><head><script type="module" src="./assets/app.js"></script></head><body>SPA</body></html>');
  }
});

let proc;
async function main() {
  await new Promise((r) => target.listen(TARGET_PORT, '127.0.0.1', r));
  proc = spawn(process.execPath, ['src/index.js'], {
    cwd: path.join(__dirname, '..'),
    env: { ...process.env, PORT: String(PORT), HOST: '127.0.0.1', DB_PATH: DB_PATH, CAPTCHA_MINUTES: '5' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let srvLog = '';
  proc.stdout.on('data', (d) => { srvLog += d.toString(); });
  proc.stderr.on('data', (d) => { srvLog += d.toString(); });
  if (!(await waitHealth())) { console.error(srvLog); throw new Error('server not ready'); }

  const sdb = new DatabaseSync(DB_PATH);
  sdb.prepare("UPDATE settings SET value='0' WHERE key='captcha_enabled'").run();
  // 测试夹具：跳过默认管理员首次登录强制改密（重启后该列已存在，不会重新打标）
  sdb.prepare("UPDATE users SET must_change_password = 0 WHERE username = 'admin'").run();
  sdb.close();

  let r = await api('POST', '/login', { username: 'admin', password: 'Admin@123456' });
  check('管理员登录', r.status === 200 && adminCookie.includes('zt_session='));

  // ---------- 地址规范化 ----------
  r = await api('POST', '/admin/apps', {
    name: '脏配置应用',
    targetUrl: `http://127.0.0.1:${TARGET_PORT}/base/#/login`,
    pathPrefix: '/wrong',
    enabled: true,
  });
  const dirtyApp = r.data.id;
  check('创建带脏地址的应用返回规范化告警', r.status === 200 && !!r.data.warning,
    `warning=${r.data.warning}`);
  check('规范化后 origin 与路径分离',
    r.data.targetUrl === `http://127.0.0.1:${TARGET_PORT}` && r.data.pathPrefix === '/base',
    `${r.data.targetUrl} + ${r.data.pathPrefix}`);

  // 授权给 admin（角色 1 默认无该应用，用直接授权）
  r = await api('PUT', `/admin/apps/${dirtyApp}/users`, { userIds: [1] });
  check('直接授权应用给账号', r.status === 200 && r.data.count === 1);

  r = await api('GET', `/admin/apps/${dirtyApp}/users`);
  const adminRow = r.data.users.find((u) => u.id === 1);
  check('应用侧回显账号直接授权', adminRow && adminRow.granted === true);

  r = await api('GET', '/admin/users/1/apps');
  const appRow = r.data.apps.find((a) => a.id === dirtyApp);
  check('账号侧回显应用授权', appRow && appRow.granted === true);

  r = await api('GET', '/my/apps');
  check('授权后用户门户可见该应用', r.status === 200 && r.data.apps.some((a) => a.id === dirtyApp),
    JSON.stringify(r.data.apps.map((a) => a.id)));

  // 代理资源：关键回归——JS 必须返回 JS 而非 SPA HTML
  r = await request('GET', `${BASE}/p/${dirtyApp}/assets/app.js`);
  const ct = r.headers.get('content-type') || '';
  check('代理资源返回正确 JS（非 SPA 兜底）',
    r.status === 200 && /javascript/.test(ct) && r.text.includes('window.OK=1'),
    `ct=${ct} body=${r.text.slice(0, 40)}`);

  r = await request('GET', `${BASE}/p/${dirtyApp}/`);
  check('代理页面返回 HTML', r.status === 200 && /text\/html/.test(r.headers.get('content-type') || ''));

  // ---------- 直接授权权限校验 ----------
  // 取消 admin 的直接授权后应被 403 拦截
  await api('PUT', `/admin/apps/${dirtyApp}/users`, { userIds: [] });
  r = await request('GET', `${BASE}/p/${dirtyApp}/`);
  check('取消直接授权后访问被 403 拦截', r.status === 403, `status=${r.status}`);

  // ---------- 兼容角色授权 ----------
  r = await api('POST', '/admin/roles', { name: '回归角色' });
  const roleId = r.data.id;
  await api('PUT', `/admin/roles/${roleId}/apps`, { appIds: [dirtyApp] });
  await api('PUT', '/admin/users/1', { roleIds: [roleId] });
  r = await request('GET', `${BASE}/p/${dirtyApp}/`);
  check('角色继承授权仍可访问（向后兼容）', r.status === 200, `status=${r.status}`);

  r = await api('GET', `/admin/users/1/apps`);
  const appRow2 = r.data.apps.find((a) => a.id === dirtyApp);
  check('账号侧标记角色继承来源', appRow2 && appRow2.viaRole === true && appRow2.granted === false);

  // ---------- 账号侧设置应用 ----------
  r = await api('PUT', '/admin/users/1/apps', { appIds: [] });
  check('账号侧清空直接授权', r.status === 200 && r.data.count === 0);

  // ---------- 迁移：已存在的脏数据启动时被规范化 ----------
  // 直接改库写入一条脏数据，再重启验证迁移
  const wdb = new DatabaseSync(DB_PATH);
  const now = Math.floor(Date.now() / 1000);
  wdb.prepare(`INSERT INTO apps (name, target_url, path_prefix, created_at, updated_at)
    VALUES ('迁移测试', ?, '/wrong', ?, ?)`).run(`http://127.0.0.1:${TARGET_PORT}/base/#/x`, now, now);
  wdb.close();
  proc.kill('SIGTERM');
  await waitMs(400);
  proc = spawn(process.execPath, ['src/index.js'], {
    cwd: path.join(__dirname, '..'),
    env: { ...process.env, PORT: String(PORT), HOST: '127.0.0.1', DB_PATH: DB_PATH, CAPTCHA_MINUTES: '5' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  proc.stdout.on('data', (d) => { srvLog += d.toString(); });
  proc.stderr.on('data', (d) => { srvLog += d.toString(); });
  if (!(await waitHealth())) { console.error(srvLog); throw new Error('restart failed'); }
  const cdb = new DatabaseSync(DB_PATH);
  const migrated = cdb.prepare("SELECT target_url, path_prefix FROM apps WHERE name='迁移测试'").get();
  cdb.close();
  check('启动时迁移历史脏地址',
    migrated && migrated.target_url === `http://127.0.0.1:${TARGET_PORT}` && migrated.path_prefix === '/base',
    JSON.stringify(migrated));
}

main().then(() => {
  if (proc) proc.kill('SIGTERM');
  target.close();
  const pass = results.filter((r) => r.ok).length;
  console.log(`\n结果：${pass}/${results.length} 通过`);
  process.exit(pass === results.length ? 0 : 1);
}).catch((err) => {
  if (proc) proc.kill('SIGTERM');
  target.close();
  console.error('测试执行失败:', err);
  process.exit(1);
});
