#!/usr/bin/env node
'use strict';

/**
 * 界面冒烟测试（npm run test:ui）
 * ------------------------------------------------------------------
 * 目标：用隔离的临时数据库与随机端口启动真实后端 + 构建后的前端，
 * 通过无头 Chromium / Edge 以真实浏览器方式遍历主要页面，提前发现
 * 「页面空白 / 渲染异常 / 脚本报错 / 关键内容缺失」等问题。
 *
 * 覆盖页面：
 *   /login、/portal、/profile、/change-password
 *   /admin、/admin/users、/admin/groups、/admin/roles、/admin/apps、
 *   /admin/public-apps、/admin/categories、/admin/announcements、/admin/logs、
 *   /admin/policies、/admin/alerts、/admin/settings
 *
 * 判定标准（全部满足才算 PAGE PASS）：
 *   1. 关键选择器存在且页面正文非空（> 20 字符）；
 *   2. 无 #zt-boot 首屏骨架残留、无 .zt-fallback 渲染错误兜底；
 *   3. 页面标题/关键字包含预期文本；
 *   4. 本次导航期间无未捕获异常、无 console.error、无脚本/样式/文档资源加载失败。
 *
 * 说明：
 *   - 不读写 server/data 与用户数据目录，所有数据在系统临时目录创建并用完删除；
 *   - 可通过环境变量 BROWSER_PATH 指定浏览器可执行文件；
 *   - 任一路由失败时脚本以非零退出码结束，便于接入自动化。
 */

const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..');
const SERVER_ENTRY = path.join(ROOT, 'server', 'src', 'index.js');
const DIST_DIR = path.join(ROOT, 'web', 'dist');
const COOKIE_NAME = 'zt_session';
const VIEWPORT = { width: 1440, height: 900 };
const ADMIN_INIT = { username: 'admin', password: 'Admin@123456', newPassword: 'Smoke@Init2026' };

const log = (...parts) => console.log('[ui-smoke]', ...parts);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function tryListen(port, host = '127.0.0.1') {
  return new Promise((resolve) => {
    const srv = net.createServer();
    srv.once('error', () => resolve(false));
    srv.once('listening', () => srv.close(() => resolve(true)));
    srv.listen(port, host);
  });
}

async function pickPort() {
  // 由系统分配空闲端口：避免与本机正在运行的 ZeroBound 桌面端（默认 18080）或其他测试冲突
  // （Windows 允许 127.0.0.1 与 0.0.0.0 同时绑定同一端口，固定端口探测会误判为可用）
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

function serverEnv(extra) {
  const env = { ...process.env };
  for (const key of [
    'PORT', 'HOST', 'DB_PATH', 'STATIC_DIR', 'COOKIE_NAME', 'INIT_ADMIN_USER', 'INIT_ADMIN_PASS',
    'HTTPS_CERT', 'HTTPS_KEY', 'SECURE_COOKIE', 'TRUST_PROXY', 'ZT_DESKTOP', 'ZT_RUNTIME_FILE',
    'PUBLIC_SCHEME', 'LOG_LEVEL', 'FILE_LOG_ENABLED', 'NODE_ENV',
  ]) delete env[key];
  return { ...env, ...extra };
}

function startServer(env) {
  const logs = [];
  const child = spawn(process.execPath, [SERVER_ENTRY], {
    cwd: ROOT,
    env: serverEnv(env),
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  const push = (chunk) => {
    logs.push(String(chunk));
    if (logs.length > 120) logs.shift();
  };
  child.stdout.on('data', push);
  child.stderr.on('data', push);
  return { child, logs };
}

function stopChild(child, timeoutMs = 4000) {
  return new Promise((resolve) => {
    if (!child || child.exitCode !== null || child.signalCode) return resolve();
    let done = false;
    const finish = () => { if (!done) { done = true; resolve(); } };
    child.once('exit', finish);
    try { child.kill('SIGTERM'); } catch { /* ignore */ }
    setTimeout(() => {
      if (!done) { try { child.kill('SIGKILL'); } catch { /* ignore */ } finish(); }
    }, timeoutMs);
  });
}

async function waitForHttp(url, timeoutMs = 25000) {
  const deadline = Date.now() + timeoutMs;
  let lastErr = null;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
      lastErr = new Error(`HTTP ${res.status}`);
    } catch (err) {
      lastErr = err;
    }
    await sleep(200);
  }
  throw new Error(`服务未就绪: ${url}（${lastErr ? lastErr.message : 'timeout'}）`);
}

function openLocalDb(dbFile) {
  let db = null;
  try {
    const Database = require(path.join(ROOT, 'server', 'node_modules', 'better-sqlite3'));
    db = new Database(dbFile);
  } catch {
    const { DatabaseSync } = require('node:sqlite');
    db = new DatabaseSync(dbFile);
  }
  try { db.exec('PRAGMA busy_timeout = 8000;'); } catch { /* ignore */ }
  return db;
}

function createClient(base) {
  let cookie = '';
  async function request(method, url, body) {
    const headers = {};
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (cookie) headers.Cookie = cookie;
    const res = await fetch(base + url, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const setCookies = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [];
    for (const raw of setCookies) {
      const pair = String(raw).split(';')[0];
      const idx = pair.indexOf('=');
      if (idx > 0) cookie = pair.slice(idx + 1) ? pair : '';
    }
    let json = null;
    try { json = await res.json(); } catch { /* non-JSON */ }
    if (!res.ok || (json && json.ok === false)) {
      throw new Error(`${method} ${url} 失败: HTTP ${res.status} ${json?.error || ''}`.trim());
    }
    return json || {};
  }
  return { request, getCookie: () => cookie };
}

function findBrowser() {
  const candidates = [];
  if (process.env.BROWSER_PATH) candidates.push(process.env.BROWSER_PATH);
  const pwRoot = process.env.PLAYWRIGHT_BROWSERS_PATH || path.join(process.env.LOCALAPPDATA || '', 'ms-playwright');
  try {
    for (const name of fs.readdirSync(pwRoot)) {
      if (!name.startsWith('chromium')) continue;
      candidates.push(path.join(pwRoot, name, 'chrome-win64', 'chrome.exe'));
      candidates.push(path.join(pwRoot, name, 'chrome-win', 'chrome.exe'));
    }
  } catch { /* ignore */ }
  candidates.push(
    path.join(process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    path.join(process.env.ProgramFiles || 'C:\\Program Files', 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    path.join(process.env.ProgramFiles || 'C:\\Program Files', 'Google', 'Chrome', 'Application', 'chrome.exe'),
    path.join(process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'Google', 'Chrome', 'Application', 'chrome.exe'),
  );
  const found = candidates.find((p) => p && fs.existsSync(p));
  if (!found) throw new Error('未找到可用的 Chromium / Edge / Chrome 浏览器（可用 BROWSER_PATH 指定）');
  return found;
}

function launchBrowser(exe, debugPort, profileDir) {
  const args = [
    '--headless=new',
    `--remote-debugging-port=${debugPort}`,
    '--remote-allow-origins=*',
    `--user-data-dir=${profileDir}`,
    `--window-size=${VIEWPORT.width},${VIEWPORT.height}`,
    '--force-device-scale-factor=1',
    '--hide-scrollbars',
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-extensions',
    '--disable-background-networking',
    '--disable-component-update',
    '--disable-sync',
    '--disable-default-apps',
    '--disable-crash-reporter',
    '--disable-session-crashed-bubble',
    '--disable-features=Translate,MediaRouter,OptimizationHints',
    '--lang=zh-CN',
    'about:blank',
  ];
  const child = spawn(exe, args, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  return { child };
}

async function waitForDevtools(debugPort, timeoutMs = 20000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`http://127.0.0.1:${debugPort}/json/version`);
      if (res.ok) return res.json();
    } catch { /* not ready */ }
    await sleep(150);
  }
  throw new Error('无头浏览器调试端口未就绪');
}

class Cdp {
  constructor(wsUrl) {
    this.wsUrl = wsUrl;
    this.seq = 0;
    this.pending = new Map();
    this.handlers = new Map();
    this.ws = null;
  }

  on(method, fn) {
    if (!this.handlers.has(method)) this.handlers.set(method, []);
    this.handlers.get(method).push(fn);
  }

  open() {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(this.wsUrl);
      this.ws = ws;
      ws.addEventListener('open', () => resolve(this));
      ws.addEventListener('error', () => reject(new Error('CDP WebSocket 连接失败')));
      ws.addEventListener('message', (ev) => {
        let msg;
        try { msg = JSON.parse(typeof ev.data === 'string' ? ev.data : String(ev.data)); } catch { return; }
        if (msg.id && this.pending.has(msg.id)) {
          const { resolve: res, reject: rej } = this.pending.get(msg.id);
          this.pending.delete(msg.id);
          if (msg.error) rej(new Error(`${msg.error.message || 'CDP 调用失败'}（${msg.error.code}）`));
          else res(msg.result);
          return;
        }
        if (msg.method && this.handlers.has(msg.method)) {
          for (const fn of this.handlers.get(msg.method)) {
            try { fn(msg.params || {}); } catch { /* ignore */ }
          }
        }
      });
      ws.addEventListener('close', () => {
        for (const { reject: rej } of this.pending.values()) rej(new Error('CDP 连接已关闭'));
        this.pending.clear();
      });
    });
  }

  send(method, params = {}) {
    const id = ++this.seq;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  close() {
    try { this.ws?.close(); } catch { /* ignore */ }
  }
}

async function newPageTarget(debugPort) {
  const res = await fetch(`http://127.0.0.1:${debugPort}/json/new?about:blank`, { method: 'PUT' });
  if (!res.ok) throw new Error(`创建浏览器页面失败: HTTP ${res.status}`);
  return res.json();
}

async function evaluate(cdp, expression) {
  const result = await cdp.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  if (result.exceptionDetails) {
    throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text || '页面脚本执行失败');
  }
  return result.result?.value;
}

async function waitFor(cdp, expression, label, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  let lastErr = null;
  while (Date.now() < deadline) {
    try {
      if (await evaluate(cdp, expression)) return;
    } catch (err) {
      lastErr = err;
    }
    await sleep(150);
  }
  throw new Error(`页面等待超时: ${label}${lastErr ? `（${lastErr.message}）` : ''}`);
}

/** 页面清单：path + 等待选择器 + 预期包含文本（标题关键字） */
const PAGES = [
  { path: '/login', selector: '.login-card', expect: '零界零信任WebVPN', label: '登录页', public: true },
  { path: '/portal', selector: '.portal-title', expect: '应用门户', label: '应用门户' },
  { path: '/profile', selector: '.profile-page', expect: '账号与安全', label: '个人中心' },
  { path: '/change-password', selector: '.cp-page', expect: '修改初始密码', label: '修改密码页', cookie: 'mustChange' },
  { path: '/admin', selector: '.stat-card', expect: '运行概览', label: '后台 · 运行概览' },
  { path: '/admin/users', selector: '.el-table, .empty-state, .el-empty', expect: '账号管理', label: '后台 · 账号管理' },
  { path: '/admin/groups', selector: '.page-title', expect: '账号分组', label: '后台 · 账号分组' },
  { path: '/admin/roles', selector: '.el-table, .empty-state, .el-empty', expect: '角色权限', label: '后台 · 角色权限' },
  { path: '/admin/apps', selector: '.el-table, .empty-state, .el-empty', expect: '内网应用', label: '后台 · 内网应用' },
  { path: '/admin/public-apps', selector: '.el-table, .empty-state, .el-empty', expect: '公网应用', label: '后台 · 公网应用' },
  { path: '/admin/categories', selector: '.page-title', expect: '应用分类', label: '后台 · 应用分类' },
  { path: '/admin/announcements', selector: '.page-title', expect: '通知公告', label: '后台 · 通知公告' },
  { path: '/admin/logs', selector: '.page-title', expect: '日志审计', label: '后台 · 日志审计' },
  { path: '/admin/policies', selector: '.page-title', expect: '访问策略', label: '后台 · 访问策略' },
  { path: '/admin/alerts', selector: '.page-title', expect: '告警中心', label: '后台 · 告警中心' },
  { path: '/admin/settings', selector: '.service-url-row', expect: '系统设置', label: '后台 · 系统设置' },
];

async function main() {
  if (!fs.existsSync(path.join(DIST_DIR, 'index.html'))) {
    throw new Error('未找到前端构建产物 web/dist，请先执行：cd web && npm run build');
  }
  await sleep(0);

  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zt-ui-smoke-'));
  const dbFile = path.join(workDir, 'portal.db');
  const profileDir = path.join(workDir, 'chrome-profile');
  const port = await pickPort();
  const base = `http://127.0.0.1:${port}`;

  let server = null;
  let browser = null;
  let cdp = null;
  const results = [];

  try {
    // 1) 初始化临时数据库并关闭验证码，便于自动化登录
    server = startServer({
      PORT: String(port), HOST: '127.0.0.1', DB_PATH: dbFile, STATIC_DIR: DIST_DIR,
      LOG_LEVEL: 'warn', FILE_LOG_ENABLED: '0',
    });
    await waitForHttp(`${base}/api/version`).catch((err) => {
      throw new Error(`${err.message}\n--- 服务日志 ---\n${server.logs.join('')}`);
    });
    await stopChild(server.child);
    server = null;

    const initDb = openLocalDb(dbFile);
    try {
      const set = initDb.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value');
      set.run('captcha_enabled', '0');
      set.run('bind_host', '127.0.0.1');
      set.run('bind_port', String(port));
    } finally {
      try { initDb.close(); } catch { /* ignore */ }
    }

    // 2) 正式启动服务（监听临时端口）
    server = startServer({
      PORT: String(port), HOST: '127.0.0.1', DB_PATH: dbFile, STATIC_DIR: DIST_DIR,
      LOG_LEVEL: 'warn', FILE_LOG_ENABLED: '0',
    });
    await waitForHttp(`${base}/api/version`).catch((err) => {
      throw new Error(`${err.message}\n--- 服务日志 ---\n${server.logs.join('')}`);
    });

    // 3) 完成初始改密并注入最小演示数据（1 个分类 + 1 个应用）
    const client = createClient(base);
    const loginRes = await client.request('POST', '/api/login', {
      username: ADMIN_INIT.username, password: ADMIN_INIT.password,
    });
    if (!loginRes.user) throw new Error('初始管理员登录失败');
    await client.request('POST', '/api/my/password', {
      oldPassword: ADMIN_INIT.password, newPassword: ADMIN_INIT.newPassword,
    });
    const cat = await client.request('POST', '/api/admin/categories', {
      name: '冒烟测试分类', description: 'UI smoke 演示分类', sortOrder: 1,
    });
    await client.request('POST', '/api/admin/apps', {
      name: '冒烟测试应用', icon: 'Monitor', description: 'UI smoke 演示应用',
      categoryId: cat.id, targetUrl: 'http://127.0.0.1:9', pathPrefix: '/ui-smoke',
      timeoutMs: 5000, passCookie: true, skipTlsVerify: false, enabled: true,
    });
    await client.request('POST', '/api/admin/apps', {
      name: '冒烟公网应用', appType: 'public', icon: 'Link', description: 'UI smoke 公网直达应用',
      categoryId: cat.id, publicUrl: 'https://www.example.com/', enabled: true,
    });
    const cookiePair = client.getCookie();
    const cookieValue = cookiePair.slice(cookiePair.indexOf('=') + 1);
    if (!cookieValue) throw new Error('未取得管理员会话 Cookie');

    // 另建一个须首次改密的测试账号，用于覆盖「修改初始密码」页面
    const mustUser = await client.request('POST', '/api/admin/users', {
      username: 'smoke.mustchange', password: 'Smoke@2026#User', realName: '冒烟改密用户',
    });
    await client.request('POST', `/api/admin/users/${mustUser.id}/reset-password`, { password: 'Smoke@2026#User' });
    const mustClient = createClient(base);
    await mustClient.request('POST', '/api/login', { username: 'smoke.mustchange', password: 'Smoke@2026#User' });
    const mustCookiePair = mustClient.getCookie();
    const mustCookieValue = mustCookiePair.slice(mustCookiePair.indexOf('=') + 1);
    if (!mustCookieValue) throw new Error('未取得需改密账号会话 Cookie');

    // 4) 启动无头浏览器并连接 CDP（服务已监听，取到的调试端口必然不同于业务端口）
    const browserPort = await pickPort();
    const browserExe = findBrowser();
    browser = launchBrowser(browserExe, browserPort, profileDir);
    await waitForDevtools(browserPort);
    const target = await newPageTarget(browserPort);
    cdp = await new Cdp(target.webSocketDebuggerUrl).open();
    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    await cdp.send('Log.enable');
    await cdp.send('Network.enable');
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: VIEWPORT.width, height: VIEWPORT.height, deviceScaleFactor: 1, mobile: false,
    });

    let current = { exceptions: [], consoleErrors: [], failedAssets: [] };
    cdp.on('Runtime.exceptionThrown', (p) => {
      const d = p.exceptionDetails || {};
      current.exceptions.push(d.exception?.description || d.text || '未捕获异常');
    });
    cdp.on('Runtime.consoleAPICalled', (p) => {
      if (p.type !== 'error') return;
      const text = (p.args || []).map((a) => (a.value !== undefined ? String(a.value) : a.description || '')).join(' ').trim();
      current.consoleErrors.push(text || 'console.error');
    });
    cdp.on('Network.loadingFailed', (p) => {
      if (p.canceled) return;
      const type = p.type || '';
      if (!/Script|Stylesheet|Document/i.test(type)) return;
      current.failedAssets.push(`${type}: ${p.errorText || '加载失败'}`);
    });

    // 5) 逐页打开并核对
    for (const page of PAGES) {
      current = { exceptions: [], consoleErrors: [], failedAssets: [] };
      const problems = [];
      try {
        if (page.public) {
          await cdp.send('Network.clearBrowserCookies');
        } else {
          const setRes = await cdp.send('Network.setCookie', {
            name: COOKIE_NAME,
            value: page.cookie === 'mustChange' ? mustCookieValue : cookieValue,
            url: base + '/', path: '/', httpOnly: true, sameSite: 'Lax',
          });
          if (setRes && setRes.success === false) throw new Error('写入会话 Cookie 失败');
        }
        const nav = await cdp.send('Page.navigate', { url: base + page.path });
        if (nav.errorText) throw new Error(`打开失败: ${nav.errorText}`);
        await waitFor(cdp, 'document.readyState === "complete"', `${page.label} 加载完成`);
        await waitFor(
          cdp,
          `Boolean(document.querySelector(${JSON.stringify(page.selector)}))`,
          `${page.label} 关键内容(${page.selector})`,
        );
        await sleep(350);

        const info = await evaluate(cdp, `(() => {
          const text = (document.body.innerText || '').replace(/\\s+/g, ' ').trim();
          const app = document.getElementById('app');
          return {
            url: location.pathname,
            textLen: text.length,
            titleHit: text.includes(${JSON.stringify(page.expect)}),
            hasBoot: Boolean(document.getElementById('zt-boot')),
            hasFallback: Boolean(document.querySelector('.zt-fallback')),
            hasAppChild: Boolean(app && app.children.length),
            head: text.slice(0, 160),
          };
        })()`);

        if (!info.titleHit) problems.push(`缺少预期内容「${page.expect}」`);
        if (info.hasBoot) problems.push('首屏加载骨架 #zt-boot 未移除');
        if (info.hasFallback) problems.push('出现渲染错误兜底页 .zt-fallback');
        if (!info.hasAppChild) problems.push('#app 无渲染内容');
        if (info.textLen < 20) problems.push(`页面正文过短（${info.textLen} 字，疑似空白页）`);
        if (page.path !== info.url) problems.push(`地址不符（实际 ${info.url}）`);
      } catch (err) {
        problems.push(err.message || String(err));
      }

      if (current.exceptions.length) problems.push(`未捕获异常：${current.exceptions.slice(0, 2).join(' | ')}`);
      if (current.consoleErrors.length) problems.push(`console.error：${current.consoleErrors.slice(0, 2).join(' | ')}`);
      if (current.failedAssets.length) problems.push(`资源加载失败：${current.failedAssets.slice(0, 2).join(' | ')}`);

      const ok = problems.length === 0;
      results.push({ page, ok, problems });
      console.log(`${ok ? 'PASS' : 'FAIL'}  ${page.label}（${page.path}）${ok ? '' : ' — ' + problems.join('；')}`);
    }
  } finally {
    try { if (cdp) await cdp.send('Browser.close'); } catch { /* ignore */ }
    if (cdp) cdp.close();
    if (browser?.child) await stopChild(browser.child);
    if (server?.child) await stopChild(server.child);
    await sleep(200);
    try { fs.rmSync(workDir, { recursive: true, force: true }); } catch { /* ignore */ }
  }

  const passed = results.filter((r) => r.ok).length;
  const failed = results.length - passed;
  console.log(`\n[ui-smoke] 汇总：${results.length} 个页面，PASS ${passed}，FAIL ${failed}`);
  if (failed) {
    console.log('[ui-smoke] 失败页面：');
    for (const r of results.filter((x) => !x.ok)) {
      console.log(`  - ${r.page.label}（${r.page.path}）：${r.problems.join('；')}`);
    }
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error('[ui-smoke] 执行失败:', err.message || err);
  if (String(err.stack || '').includes('Error')) console.error(err.stack);
  process.exitCode = 1;
});
