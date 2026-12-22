'use strict';
/**
 * 回归测试：公网应用（不经过网关代理，仅门户展示 + 授权直达）
 * 独立端口 + 临时数据库 + 模拟上游，不污染运行实例。
 * 覆盖：
 *   1) 公网应用字段校验（缺地址 / 非 http(s) / 内嵌账号密码 / 非法类型）
 *   2) 创建公网应用时强制清空代理字段（target_url / path_prefix / 水印 / 脱敏 / SSO / Header 规则等）
 *   3) 管理端按 ?type=public|proxy 过滤；门户 /my/apps 返回 appType 与 publicUrl
 *   4) 未授权不可见，授权后可见
 *   5) /p/:id/ 访问公网应用返回 403 且不向上游转发（上游命中数为 0）
 *   6) 内网应用代理链路不受影响
 *   7) 不支持切换应用类型
 *   8) 连通检测按公网地址完整路径（含查询串）请求
 * 运行：cd server && node tests/public-apps-test.js
 */
const { spawn } = require('node:child_process');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const PORT = 18195;
const TARGET_PORT = 18196;
const BASE = 'http://127.0.0.1:' + PORT;
const DB_PATH = path.join(os.tmpdir(), 'zt-public-apps-' + process.pid + '.db');

const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok: Boolean(ok) });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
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
    try { const r = await fetch(BASE + '/healthz'); if (r.ok) return true; } catch { /* retry */ }
    await waitMs(100);
  }
  return false;
}

// 模拟上游：记录命中日志，便于断言公网应用不会被代理转发
const hits = [];
const target = http.createServer((req, res) => {
  hits.push(req.url || '');
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end('<!DOCTYPE html><html><body>upstream ok</body></html>');
});

let proc;
async function main() {
  await new Promise((r) => target.listen(TARGET_PORT, '127.0.0.1', r));
  proc = spawn(process.execPath, ['src/index.js'], {
    cwd: path.join(__dirname, '..'),
    env: { ...process.env, PORT: String(PORT), HOST: '127.0.0.1', DB_PATH, CAPTCHA_MINUTES: '5' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let srvLog = '';
  proc.stdout.on('data', (d) => { srvLog += d.toString(); });
  proc.stderr.on('data', (d) => { srvLog += d.toString(); });
  if (!(await waitHealth())) { console.error(srvLog); throw new Error('server not ready'); }

  const sdb = new DatabaseSync(DB_PATH);
  sdb.prepare("UPDATE settings SET value='0' WHERE key='captcha_enabled'").run();
  sdb.prepare("UPDATE users SET must_change_password = 0 WHERE username = 'admin'").run();
  sdb.close();

  let r = await api('POST', '/login', { username: 'admin', password: 'Admin@123456' });
  check('管理员登录', r.status === 200 && adminCookie.includes('zt_session='));

  // ---------- 字段校验 ----------
  r = await api('POST', '/admin/apps', { name: '公网缺地址', appType: 'public' });
  check('公网应用缺少地址被拒', r.status === 400 && String(r.data.error || '').includes('公网地址'), r.data.error || '');
  r = await api('POST', '/admin/apps', { name: '公网非法协议', appType: 'public', publicUrl: 'ftp://example.com/' });
  check('公网应用非 http/https 被拒', r.status === 400, r.data.error || '');
  r = await api('POST', '/admin/apps', { name: '公网带账号', appType: 'public', publicUrl: 'https://user:pass@example.com/' });
  check('公网地址内嵌账号密码被拒', r.status === 400, r.data.error || '');
  r = await api('POST', '/admin/apps', { name: '公网无协议', appType: 'public', publicUrl: 'www.example.com' });
  check('公网地址缺少协议被拒', r.status === 400, r.data.error || '');
  r = await api('POST', '/admin/apps', {
    name: '非法类型', appType: 'evil', targetUrl: `http://127.0.0.1:${TARGET_PORT}`,
  });
  check('非法应用类型被拒', r.status === 400 && String(r.data.error || '').includes('应用类型不合法'), r.data.error || '');

  // ---------- 创建公网应用：代理字段全部被清空 ----------
  r = await api('POST', '/admin/apps', {
    name: '企业官网',
    appType: 'public',
    publicUrl: `http://127.0.0.1:${TARGET_PORT}/pub-check?from=portal`,
    description: '公网门户演示',
    targetUrl: `http://127.0.0.1:${TARGET_PORT}/should-not-proxy`,
    pathPrefix: '/should-not-prefix',
    watermarkEnabled: true,
    maskSensitive: true,
    ssoEnabled: true,
    ssoUsername: 'leak',
    skipTlsVerify: true,
    timeoutMs: 1234,
    upstreamProxy: 'http://127.0.0.1:1',
    headerRules: [{ direction: 'request', action: 'set', name: 'X-Test', value: '1' }],
    enabled: true,
  });
  const pubId = r.data.id;
  check('创建公网应用成功且回传类型/地址',
    r.status === 200 && r.data.appType === 'public'
      && r.data.publicUrl === `http://127.0.0.1:${TARGET_PORT}/pub-check?from=portal`
      && r.data.targetUrl === '' && r.data.pathPrefix === '',
    JSON.stringify(r.data));
  check('公网应用创建不返回地址规范化告警', !r.data.warning, String(r.data.warning || ''));

  r = await api('GET', '/admin/apps?type=public');
  const pubRow = (r.data.apps || []).find((a) => a.id === pubId);
  check('管理端 type=public 可查到公网应用', r.status === 200 && Boolean(pubRow),
    `ids=${(r.data.apps || []).map((a) => a.id).join(',')}`);
  check('管理端 type=public 不包含内网应用（当前尚无内网应用）',
    r.status === 200 && (r.data.apps || []).every((a) => a.appType === 'public'));
  check('公网应用代理字段被强制清空',
    pubRow && pubRow.app_type === 'public'
      && pubRow.target_url === '' && pubRow.path_prefix === ''
      && Number(pubRow.watermark_enabled) === 0 && Number(pubRow.mask_sensitive) === 0
      && Number(pubRow.sso_enabled) === 0 && Number(pubRow.skip_tls_verify) === 0
      && Number(pubRow.timeout_ms) === 30000 && Number(pubRow.pass_cookie) === 1
      && (!pubRow.header_rules || pubRow.header_rules.length === 0)
      && !pubRow.upstream_proxy && !pubRow.sso_username,
    pubRow ? JSON.stringify({
      target_url: pubRow.target_url, path_prefix: pubRow.path_prefix,
      watermark_enabled: pubRow.watermark_enabled, mask_sensitive: pubRow.mask_sensitive,
      sso_enabled: pubRow.sso_enabled, skip_tls_verify: pubRow.skip_tls_verify,
      timeout_ms: pubRow.timeout_ms, pass_cookie: pubRow.pass_cookie,
      header_rules: pubRow.header_rules, upstream_proxy: pubRow.upstream_proxy,
    }) : 'missing');

  // ---------- 创建内网应用（对照） ----------
  r = await api('POST', '/admin/apps', {
    name: '内网系统', targetUrl: `http://127.0.0.1:${TARGET_PORT}`, enabled: true,
  });
  const proxyId = r.data.id;
  check('创建内网应用默认为 proxy 类型', r.status === 200 && r.data.appType === 'proxy', JSON.stringify(r.data));

  r = await api('GET', '/admin/apps?type=proxy');
  check('管理端 type=proxy 仅返回内网应用',
    r.status === 200 && (r.data.apps || []).some((a) => a.id === proxyId)
      && !(r.data.apps || []).some((a) => a.id === pubId));
  r = await api('GET', '/admin/apps');
  check('管理端不传 type 返回全部类型',
    r.status === 200 && (r.data.apps || []).some((a) => a.id === pubId)
      && (r.data.apps || []).some((a) => a.id === proxyId));

  // ---------- 门户可见性与授权 ----------
  r = await api('GET', '/my/apps');
  check('未授权时门户看不到公网应用',
    r.status === 200 && !(r.data.apps || []).some((a) => a.id === pubId));

  r = await api('PUT', `/admin/apps/${pubId}/users`, { userIds: [1] });
  check('直接授权公网应用给账号', r.status === 200 && r.data.count === 1);
  r = await api('GET', '/my/apps');
  const myPub = (r.data.apps || []).find((a) => a.id === pubId);
  check('授权后门户返回公网应用及直达地址',
    Boolean(myPub) && myPub.appType === 'public'
      && myPub.publicUrl === `http://127.0.0.1:${TARGET_PORT}/pub-check?from=portal`,
    myPub ? JSON.stringify({ appType: myPub.appType, publicUrl: myPub.publicUrl }) : 'missing');

  // ---------- 网关代理拦截 ----------
  const hitsBefore = hits.length;
  r = await request('GET', `${BASE}/p/${pubId}/`);
  check('访问公网应用的代理地址被 403 拦截',
    r.status === 403 && r.text.includes('公网应用不经过网关代理'), `status=${r.status}`);
  r = await request('GET', `${BASE}/p/${pubId}/pub-check?from=portal`);
  check('访问公网应用的子路径同样被 403 拦截', r.status === 403, `status=${r.status}`);
  check('公网应用被拦截时未向上游转发', hits.length === hitsBefore, `hits=${hits.length - hitsBefore}`);

  // ---------- 内网应用代理链路不受影响 ----------
  await api('PUT', `/admin/apps/${proxyId}/users`, { userIds: [1] });
  const beforeProxy = hits.length;
  r = await request('GET', `${BASE}/p/${proxyId}/proxy-ok?a=1`);
  check('内网应用代理访问正常', r.status === 200 && r.text.includes('upstream ok'), `status=${r.status}`);
  check('内网应用请求已转发到上游',
    hits.length === beforeProxy + 1 && hits[hits.length - 1] === '/proxy-ok?a=1',
    `hit=${hits[hits.length - 1]}`);

  // ---------- 不支持切换应用类型 ----------
  r = await api('PUT', `/admin/apps/${pubId}`, {
    appType: 'proxy', name: '企业官网', targetUrl: `http://127.0.0.1:${TARGET_PORT}`,
  });
  check('公网应用禁止切换为内网应用', r.status === 400 && String(r.data.error || '').includes('不支持切换应用类型'), r.data.error || '');
  r = await api('PUT', `/admin/apps/${proxyId}`, {
    appType: 'public', name: '内网系统', publicUrl: 'https://example.com/',
  });
  check('内网应用禁止切换为公网应用', r.status === 400 && String(r.data.error || '').includes('不支持切换应用类型'), r.data.error || '');

  // ---------- 编辑公网应用 ----------
  r = await api('PUT', `/admin/apps/${pubId}`, {
    appType: 'public', name: '企业官网（新）', publicUrl: 'not-a-url',
  });
  check('编辑公网应用时非法地址被拒', r.status === 400, r.data.error || '');
  r = await api('PUT', `/admin/apps/${pubId}`, {
    appType: 'public',
    name: '企业官网（新）',
    publicUrl: `http://127.0.0.1:${TARGET_PORT}/pub-check?from=portal&v=2`,
    watermarkEnabled: true,
    targetUrl: `http://127.0.0.1:${TARGET_PORT}/hijack`,
  });
  check('编辑公网应用成功且代理字段仍被忽略',
    r.status === 200 && r.data.appType === 'public'
      && r.data.publicUrl === `http://127.0.0.1:${TARGET_PORT}/pub-check?from=portal&v=2`
      && r.data.targetUrl === '',
    JSON.stringify(r.data));
  r = await api('GET', '/admin/apps?type=public');
  const pubRow2 = (r.data.apps || []).find((a) => a.id === pubId);
  check('编辑后名称与公网地址生效、水印保持关闭',
    pubRow2 && pubRow2.name === '企业官网（新）'
      && pubRow2.public_url === `http://127.0.0.1:${TARGET_PORT}/pub-check?from=portal&v=2`
      && Number(pubRow2.watermark_enabled) === 0,
    pubRow2 ? JSON.stringify({ name: pubRow2.name, public_url: pubRow2.public_url, wm: pubRow2.watermark_enabled }) : 'missing');

  // ---------- 连通检测按公网地址完整路径 ----------
  r = await api('POST', `/admin/apps/${pubId}/check`);
  check('公网应用连通检测成功', r.status === 200 && r.data.result?.ok === true && r.data.result?.status === 200,
    JSON.stringify(r.data && r.data.result));
  check('连通检测使用公网地址完整路径（含查询串）',
    hits[hits.length - 1] === '/pub-check?from=portal&v=2', `hit=${hits[hits.length - 1]}`);
}

main().then(() => {
  if (proc) proc.kill('SIGTERM');
  target.close();
  const pass = results.filter((x) => x.ok).length;
  console.log(`\n结果：${pass}/${results.length} 通过`);
  for (const suffix of ['', '-wal', '-shm']) {
    try { require('node:fs').unlinkSync(DB_PATH + suffix); } catch { /* ignore */ }
  }
  process.exit(pass === results.length ? 0 : 1);
}).catch((err) => {
  if (proc) proc.kill('SIGTERM');
  target.close();
  console.error('测试执行失败:', err);
  process.exit(1);
});
