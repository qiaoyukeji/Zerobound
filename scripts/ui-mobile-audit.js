#!/usr/bin/env node
'use strict';

/**
 * 移动端管理后台走查（npm run test:mobile）
 * ------------------------------------------------------------------
 * 目标：在手机视口（360×640 / 390×844 / 430×932，DPR 2，mobile 模式）下
 * 逐页打开管理后台全部 12 个页面，验证「不遮挡、不裁切」：
 *   1. 页面整体无横向溢出；内容区铺满视口且关键容器不出界；
 *   2. 侧栏默认收起在屏幕外（抽屉），点击顶栏按钮展开（带遮罩），
 *      点击遮罩 / 菜单项后收起；
 *   3. 顶栏标题与右侧操作区不重叠、不出界；
 *   4. 表格取消固定列吸顶（fixed 列 position 非 sticky）；
 *   5. 弹窗完整显示在视口内，表单标签改为上下排布且内容区可滚动；
 *   6. 页面无未捕获异常 / console.error / 资源加载失败。
 *
 * 使用隔离临时数据库与随机端口，结束后清理；可用 BROWSER_PATH 指定浏览器，
 * 可用 AUDIT_SHOTS 指定目录保存关键页面截图（默认不保存）。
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
const ADMIN_INIT = { username: 'admin', password: 'Admin@123456', newPassword: 'Mobile@Init2026' };
const VIEWPORTS = [
  { width: 360, height: 640, label: '360×640' },
  { width: 390, height: 844, label: '390×844' },
  { width: 430, height: 932, label: '430×932' },
];

const log = (...parts) => console.log('[ui-mobile]', ...parts);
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
  // 始终由系统分配空闲端口，避免与残留进程 / 其他测试占用的固定端口冲突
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
    `--window-size=${VIEWPORTS[1].width},${VIEWPORTS[1].height}`,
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

const PAGES = [
  { path: '/admin', selector: '.stat-card', expect: '运行概览', label: '运行概览' },
  { path: '/admin/users', selector: '.page-title', expect: '账号管理', label: '账号管理', dialogButton: '新增账号' },
  { path: '/admin/groups', selector: '.page-title', expect: '账号分组', label: '账号分组', dialogButton: '新增顶层分组' },
  { path: '/admin/roles', selector: '.page-title', expect: '角色权限', label: '角色权限', dialogButton: '新增角色' },
  { path: '/admin/apps', selector: '.page-title', expect: '内网应用', label: '内网应用', dialogButton: '新增应用' },
  { path: '/admin/public-apps', selector: '.page-title', expect: '公网应用', label: '公网应用', dialogButton: '新增公网应用' },
  { path: '/admin/categories', selector: '.page-title', expect: '应用分类', label: '应用分类' },
  { path: '/admin/announcements', selector: '.page-title', expect: '通知公告', label: '通知公告', dialogButton: '发布公告' },
  { path: '/admin/logs', selector: '.page-title', expect: '日志审计', label: '日志审计' },
  { path: '/admin/policies', selector: '.page-title', expect: '访问策略', label: '访问策略', dialogButton: '新建策略' },
  { path: '/admin/alerts', selector: '.page-title', expect: '告警中心', label: '告警中心' },
  { path: '/admin/settings', selector: '.service-url-row', expect: '系统设置', label: '系统设置' },
];

/** 页面内测量：布局关键矩形、溢出、重叠、固定列状态 */
const MEASURE_SCRIPT = `(() => {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const rect = (el) => {
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { l: Math.round(r.left * 10) / 10, r: Math.round(r.right * 10) / 10, t: Math.round(r.top * 10) / 10, b: Math.round(r.bottom * 10) / 10, w: Math.round(r.width * 10) / 10, h: Math.round(r.height * 10) / 10 };
  };
  const $ = (s) => document.querySelector(s);
  const sidebar = $('.admin-sidebar');
  const main = $('.admin-main');
  const header = $('.admin-header');
  const left = header && header.querySelector('.left');
  const actions = header && header.querySelector('.actions');
  const content = $('.admin-content');
  const body = document.body;
  const de = document.documentElement;
  const fixedCells = Array.from(document.querySelectorAll('.el-table .el-table-fixed-column--left, .el-table .el-table-fixed-column--right'));
  const stickyFixed = fixedCells.filter((el) => {
    const pos = getComputedStyle(el).position;
    return pos === 'sticky' || pos === '-webkit-sticky';
  }).length;
  // 内容区内可能横向出界的关键容器（不含表格内部滚动容器）
  const guarded = Array.from(document.querySelectorAll('.admin-content .el-card, .admin-content .table-wrap, .admin-content .page-head, .admin-content .toolbar, .admin-content .filter-bar, .admin-content .pager, .admin-content .el-table, .admin-content .service-grid'));
  const outOfBounds = [];
  for (const el of guarded) {
    const r = el.getBoundingClientRect();
    if (r.width === 0) continue;
    if (r.right > vw + 1 || r.left < -1) {
      const cls = (el.className || '').toString().split(' ').slice(0, 3).join('.');
      outOfBounds.push({ cls: cls || el.tagName, l: Math.round(r.left), r: Math.round(r.right) });
    }
  }
  // 顶栏右侧操作区按钮超出视口
  const headerOverflow = [];
  if (actions) {
    for (const el of actions.querySelectorAll('button')) {
      const r = el.getBoundingClientRect();
      if (r.width === 0) continue;
      if (r.right > vw + 1) headerOverflow.push((el.textContent || el.getAttribute('aria-label') || 'button').trim().slice(0, 12));
    }
  }
  const overlap = left && actions ? Math.round(Math.max(0, left.getBoundingClientRect().right - actions.getBoundingClientRect().left)) : 0;
  return {
    vw, vh,
    docScrollWidth: de.scrollWidth,
    bodyScrollWidth: body.scrollWidth,
    sidebar: rect(sidebar), main: rect(main), header: rect(header), content: rect(content),
    left: rect(left), actions: rect(actions),
    drawerOpen: Boolean(document.querySelector('.admin-layout.is-drawer-open')),
    mask: Boolean(document.querySelector('.admin-mask')),
    fixedCells: fixedCells.length,
    stickyFixed,
    outOfBounds,
    headerOverflow,
    overlap,
    menuCollapsed: Boolean(document.querySelector('.admin-sidebar .el-menu--collapse')),
  };
})()`;

async function shot(cdp, dir, name) {
  if (!dir) return;
  try {
    fs.mkdirSync(dir, { recursive: true });
    const { data } = await cdp.send('Page.captureScreenshot', { format: 'png', fromSurface: true });
    fs.writeFileSync(path.join(dir, name), Buffer.from(data, 'base64'));
  } catch { /* 截图失败不影响结论 */ }
}

async function main() {
  if (!fs.existsSync(path.join(DIST_DIR, 'index.html'))) {
    throw new Error('未找到前端构建产物 web/dist，请先执行：cd web && npm run build');
  }
  const shotsDir = process.env.AUDIT_SHOTS || '';
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zt-ui-mobile-'));
  const dbFile = path.join(workDir, 'portal.db');
  const profileDir = path.join(workDir, 'chrome-profile');
  const port = await pickPort();
  const base = `http://127.0.0.1:${port}`;

  let server = null;
  let browser = null;
  let cdp = null;
  const results = [];

  try {
    server = startServer({
      PORT: String(port), HOST: '127.0.0.1', DB_PATH: dbFile, STATIC_DIR: DIST_DIR,
      LOG_LEVEL: 'warn', FILE_LOG_ENABLED: '0',
    });
    // 服务已在运行：用第二个连接（WAL 模式）写入「关闭验证码」并绑定当前端口，供脚本直接调接口登录
    await waitForHttp(`${base}/api/version`).catch((err) => {
      throw new Error(`${err.message}\n--- 服务日志 ---\n${server.logs.join('')}`);
    });
    await stopChild(server.child);
    server = null;

    // 关闭验证码并固定当前端口（服务启动时读取设置，需先改库再重启）
    let initDb = null;
    let tableReady = false;
    for (let i = 0; i < 20 && !tableReady; i += 1) {
      try {
        initDb = openLocalDb(dbFile);
        initDb.prepare('SELECT 1 FROM settings LIMIT 1').get();
        tableReady = true;
      } catch {
        try { initDb?.close(); } catch { /* ignore */ }
        initDb = null;
        await sleep(150);
      }
    }
    if (!initDb) throw new Error(`临时数据库未初始化：${dbFile}`);
    try {
      const set = initDb.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value');
      set.run('captcha_enabled', '0');
      set.run('bind_host', '127.0.0.1');
      set.run('bind_port', String(port));
    } finally {
      try { initDb.close(); } catch { /* ignore */ }
    }

    server = startServer({
      PORT: String(port), HOST: '127.0.0.1', DB_PATH: dbFile, STATIC_DIR: DIST_DIR,
      LOG_LEVEL: 'warn', FILE_LOG_ENABLED: '0',
    });
    await waitForHttp(`${base}/api/version`).catch((err) => {
      throw new Error(`${err.message}\n--- 服务日志 ---\n${server.logs.join('')}`);
    });

    // 初始化管理员与演示数据（让表格出现真实行，覆盖固定列场景）
    const client = createClient(base);
    const loginRes = await client.request('POST', '/api/login', {
      username: ADMIN_INIT.username, password: ADMIN_INIT.password,
    });
    if (!loginRes.user) throw new Error('初始管理员登录失败');
    await client.request('POST', '/api/my/password', {
      oldPassword: ADMIN_INIT.password, newPassword: ADMIN_INIT.newPassword,
    });
    const seed = async (fn) => { try { return await fn(); } catch { return null; } };
    const cat = await client.request('POST', '/api/admin/categories', {
      name: '办公系统', description: '移动端走查演示分类', sortOrder: 1,
    });
    await seed(() => client.request('POST', '/api/admin/apps', {
      name: 'OA 办公系统', icon: 'Monitor', description: '移动端走查演示应用',
      categoryId: cat.id, targetUrl: 'http://127.0.0.1:9', pathPrefix: '/audit-oa',
      timeoutMs: 5000, passCookie: true, skipTlsVerify: false, enabled: true,
    }));
    await seed(() => client.request('POST', '/api/admin/apps', {
      name: '财务报销平台', icon: 'Money', description: '移动端走查演示应用二',
      categoryId: cat.id, targetUrl: 'http://127.0.0.1:9', pathPrefix: '/audit-fin',
      timeoutMs: 5000, passCookie: true, skipTlsVerify: false, enabled: true,
    }));
    await seed(() => client.request('POST', '/api/admin/apps', {
      name: '企业官网', appType: 'public', icon: 'Link', description: '移动端走查演示公网应用',
      categoryId: cat.id, publicUrl: 'https://www.example.com/', enabled: true,
    }));
    await seed(() => client.request('POST', '/api/admin/users', {
      username: 'audit.user1', password: 'Audit@2026#User', realName: '走查用户一',
    }));
    await seed(() => client.request('POST', '/api/admin/users', {
      username: 'audit.user2', password: 'Audit@2026#User', realName: '走查用户二',
    }));
    await seed(() => client.request('POST', '/api/admin/announcements', {
      title: '系统升级通知', content: '本周六 22:00 进行系统升级，请提前保存工作。', published: true, pinned: true,
    }));
    await seed(() => client.request('POST', '/api/admin/announcements', {
      title: '安全提醒', content: '请勿将账号密码告知他人。', published: true,
    }));
    const cookiePair = client.getCookie();
    const cookieValue = cookiePair.slice(cookiePair.indexOf('=') + 1);
    if (!cookieValue) throw new Error('未取得管理员会话 Cookie');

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

    const setSession = async () => {
      const setRes = await cdp.send('Network.setCookie', {
        name: COOKIE_NAME, value: cookieValue, url: base + '/', path: '/', httpOnly: true, sameSite: 'Lax',
      });
      if (setRes && setRes.success === false) throw new Error('写入会话 Cookie 失败');
    };

    for (const vp of VIEWPORTS) {
      await cdp.send('Emulation.setDeviceMetricsOverride', {
        width: vp.width, height: vp.height, deviceScaleFactor: 2, mobile: true,
      });
      await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true });

      for (const page of PAGES) {
        current = { exceptions: [], consoleErrors: [], failedAssets: [] };
        const problems = [];
        try {
          await setSession();
          const nav = await cdp.send('Page.navigate', { url: base + page.path });
          if (nav.errorText) throw new Error(`打开失败: ${nav.errorText}`);
          await waitFor(cdp, 'document.readyState === "complete"', `${page.label} 加载完成`);
          await waitFor(cdp, `Boolean(document.querySelector(${JSON.stringify(page.selector)}))`, `${page.label} 关键内容`);
          await sleep(450);

          const m = await evaluate(cdp, MEASURE_SCRIPT);

          if (!m.main || m.main.w < m.vw - 1) problems.push(`主内容区未铺满视口（宽 ${m.main ? m.main.w : 0} / 视口 ${m.vw}）`);
          if (!m.sidebar || m.sidebar.r > 1 || m.sidebar.l >= 0) problems.push(`侧栏应默认收起在屏幕外（left ${m.sidebar?.l}, right ${m.sidebar?.r}）`);
          if (m.drawerOpen || m.mask) problems.push('初始状态不应出现抽屉遮罩');
          if (m.menuCollapsed) problems.push('窄屏侧栏菜单不应处于折叠图标模式');
          if (m.sidebar && m.sidebar.w < 200) problems.push(`抽屉宽度异常（${m.sidebar.w}px）`);
          if (m.docScrollWidth > m.vw + 1 || m.bodyScrollWidth > m.vw + 1) problems.push(`页面横向溢出（scrollWidth ${Math.max(m.docScrollWidth, m.bodyScrollWidth)} > ${m.vw}）`);
          if (m.outOfBounds.length) problems.push(`内容出界：${m.outOfBounds.slice(0, 3).map((o) => `${o.cls}[${o.l},${o.r}]`).join('，')}`);
          if (m.headerOverflow.length) problems.push(`顶栏按钮超出视口：${m.headerOverflow.join('、')}`);
          if (m.overlap > 1) problems.push(`顶栏标题与操作区重叠 ${m.overlap}px`);
          if (m.header && (m.header.r > m.vw + 1 || m.header.l < -1)) problems.push('顶栏宽度超出视口');
          if (m.content && m.content.r > m.vw + 1) problems.push('内容区右边超出视口');
          if (m.stickyFixed > 0) problems.push(`表格固定列仍为吸顶定位（${m.stickyFixed}/${m.fixedCells}），会遮挡内容`);
          if (page.path === '/admin/settings') {
            const formDir = await evaluate(cdp, `(() => { const el = document.querySelector('.admin-content .el-form-item'); return el ? getComputedStyle(el).flexDirection : ''; })()`);
            if (formDir !== 'column') problems.push(`设置页表单标签未上下排布（flexDirection=${formDir}）`);
          }
          if (page.path === '/admin' && vp.label === '390×844') await shot(cdp, shotsDir, '01-admin-overview.png');
          if (page.path === '/admin/users' && vp.label === '390×844') await shot(cdp, shotsDir, '02-admin-users.png');
          if (vp.label === '390×844') await shot(cdp, shotsDir, `page-${page.path.replace(/\//g, '_')}.png`);

          // 抽屉交互（每个视口在概览页验证一次）
          if (page.path === '/admin') {
            await evaluate(cdp, `document.querySelector('.collapse-btn').click()`);
            await sleep(400);
            const open = await evaluate(cdp, MEASURE_SCRIPT);
            if (!open.drawerOpen) problems.push('点击顶栏按钮后抽屉未展开');
            if (!open.mask) problems.push('抽屉展开后缺少遮罩');
            if (!open.sidebar || open.sidebar.l < -1 || open.sidebar.r < 180) problems.push('抽屉展开后未完整显示在屏幕内');
            if (vp.label === '390×844') await shot(cdp, shotsDir, '03-admin-drawer.png');
            await evaluate(cdp, `document.querySelector('.admin-mask') && document.querySelector('.admin-mask').click()`);
            await sleep(400);
            const closed = await evaluate(cdp, MEASURE_SCRIPT);
            if (closed.drawerOpen || closed.mask) problems.push('点击遮罩后抽屉未收起');
            if (closed.sidebar && closed.sidebar.r > 1) problems.push('抽屉收起后仍留在屏幕内');

            // 点击菜单项跳转并自动收起
            await evaluate(cdp, `document.querySelector('.collapse-btn').click()`);
            await sleep(350);
            await evaluate(cdp, `(() => { const items = document.querySelectorAll('.admin-sidebar .el-menu-item'); const el = Array.from(items).find((x) => (x.textContent || '').includes('账号管理')); if (el) el.click(); })()`);
            await waitFor(cdp, `location.pathname === '/admin/users'`, '菜单跳转账号管理');
            await sleep(400);
            const afterNav = await evaluate(cdp, MEASURE_SCRIPT);
            if (afterNav.drawerOpen || (afterNav.sidebar && afterNav.sidebar.r > 1)) problems.push('点击菜单项跳转后抽屉未自动收起');
            if (vp.label === '390×844') await shot(cdp, shotsDir, '04-admin-users-from-menu.png');
          }

          // 弹窗适配：逐个打开各页「新增」弹窗，核对弹窗与表单在手机视口内的布局
          if (page.dialogButton) {
            const btnLabel = page.dialogButton;
            await evaluate(cdp, `(() => {
              const btns = Array.from(document.querySelectorAll('.admin-content button'));
              const btn = btns.find((b) => (b.textContent || '').replace(/\\s+/g, '').includes(${JSON.stringify(btnLabel)}));
              if (btn) btn.click();
            })()`);
            await waitFor(cdp, `(() => { const d = document.querySelector('.el-dialog'); if (!d) return false; const r = d.getBoundingClientRect(); return r.width > 0 && r.height > 0; })()`, `${btnLabel}弹窗`);
            await sleep(350);
            const dlg = await evaluate(cdp, `(() => {
              const d = document.querySelector('.el-dialog'); if (!d) return null;
              const r = d.getBoundingClientRect();
              const body = d.querySelector('.el-dialog__body');
              const items = Array.from(d.querySelectorAll('.el-form-item')).filter((el) => el.querySelector('.el-form-item__label') && el.querySelector('.el-form-item__content'));
              const fi = items[0] || null;
              const label = fi ? fi.querySelector('.el-form-item__label') : null;
              const content = fi ? fi.querySelector('.el-form-item__content') : null;
              const lr = label ? label.getBoundingClientRect() : null;
              const cr = content ? content.getBoundingClientRect() : null;
              const di = d.querySelector('.el-form-item');
              return {
                l: r.left, r: r.right, t: r.top, b: r.bottom, w: r.width, h: r.height,
                vw: window.innerWidth, vh: window.innerHeight,
                bodyOverflowX: body ? body.scrollWidth - body.clientWidth : 0,
                formDir: di ? getComputedStyle(di).flexDirection : '',
                labelAbove: Boolean(lr && cr && lr.bottom <= cr.top + 2),
                labelCount: items.length,
              };
            })()`);
            if (!dlg) problems.push(`未找到「${btnLabel}」弹窗`);
            else {
              if (dlg.l < -1 || dlg.r > dlg.vw + 1) problems.push(`弹窗横向超出视口（${Math.round(dlg.l)}–${Math.round(dlg.r)} / ${dlg.vw}）`);
              if (dlg.t < -1 || dlg.b > dlg.vh + 1) problems.push(`弹窗纵向超出视口（${Math.round(dlg.t)}–${Math.round(dlg.b)} / ${dlg.vh}）`);
              if (dlg.bodyOverflowX > 1) problems.push(`弹窗内容横向溢出 ${dlg.bodyOverflowX}px`);
              if (dlg.formDir !== 'column') problems.push(`弹窗表单标签未上下排布（flexDirection=${dlg.formDir}）`);
              if (dlg.labelCount && !dlg.labelAbove) problems.push('弹窗表单标签未位于控件上方');
              if (vp.label === '390×844') await shot(cdp, shotsDir, `dialog-${page.path.replace(/\//g, '_')}.png`);
            }
            await evaluate(cdp, `(() => { const dialogs = Array.from(document.querySelectorAll('.el-dialog__headerbtn')); const btn = dialogs[dialogs.length - 1]; if (btn) btn.click(); })()`);
            await sleep(450);
          }
        } catch (err) {
          problems.push(err.message || String(err));
        }
        if (current.exceptions.length) problems.push(`未捕获异常：${current.exceptions.slice(0, 2).join(' | ')}`);
        if (current.consoleErrors.length) problems.push(`console.error：${current.consoleErrors.slice(0, 2).join(' | ')}`);
        if (current.failedAssets.length) problems.push(`资源加载失败：${current.failedAssets.slice(0, 2).join(' | ')}`);

        const ok = problems.length === 0;
        results.push({ vp: vp.label, page: page.label, ok, problems });
        console.log(`${ok ? 'PASS' : 'FAIL'}  [${vp.label}] ${page.label}${ok ? '' : ' — ' + problems.join('；')}`);
      }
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
  console.log(`\n[ui-mobile] 汇总：${VIEWPORTS.length} 个视口 × ${PAGES.length} 个页面 = ${results.length} 项，PASS ${passed}，FAIL ${failed}`);
  if (failed) {
    console.log('[ui-mobile] 失败项：');
    for (const r of results.filter((x) => !x.ok)) {
      console.log(`  - [${r.vp}] ${r.page}：${r.problems.join('；')}`);
    }
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error('[ui-mobile] 执行失败:', err.message || err);
  if (String(err.stack || '').includes('Error')) console.error(err.stack);
  process.exitCode = 1;
});
