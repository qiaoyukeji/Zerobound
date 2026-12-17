#!/usr/bin/env node
'use strict';

/**
 * 微软商店截图生成脚本（npm run screenshots）
 * ------------------------------------------------------------------
 * 目标：零依赖、可重复地生成「零界零信任WebVPN」桌面客户端的商店展示截图。
 * 流程：
 *   1. 在临时工作目录（store/screenshots/_work，已 gitignore）创建一份全新的演示数据库；
 *   2. 以桌面模式（ZT_DESKTOP=1，监听 127.0.0.1:18080 或顺延端口）启动本地服务；
 *   3. 通过 REST API 播种演示数据（分类、内网应用、角色、账号、公告），
 *      再以 SQL 补充访问策略、告警与登录/访问日志，使后台概览的统计数字真实可读；
 *   4. 启动无头 Chromium / Edge（优先 Playwright 缓存的 Chromium，其次系统 Edge / Chrome），
 *      通过 CDP 在 1920×1080 视口下依次截取登录页、应用门户与管理后台各页面；
 *   5. 输出到 store/screenshots/01-login.png ... 06-admin-settings.png。
 *
 * 说明：
 *   - 演示账号：demo_admin（管理员，演示数据均由它产生），初始管理员 admin 的默认口令
 *     会在播种阶段被改掉，避免登录页出现「默认管理员提示」；
 *   - 演示数据全部为虚构内容（*.demo.internal、example.com 邮箱），不含真实内网地址或人员信息；
 *   - 工作目录 store/screenshots/_work（已 gitignore）会被复用：每次运行都重建演示数据库，
 *     浏览器临时配置目录沿用上一次的以加快启动；如遇浏览器状态异常可手动删除该目录；
 *   - 可选参数：--browser=<exe 路径>（指定浏览器）。
 */

const fs = require('node:fs');
const net = require('node:net');
const path = require('node:path');
const { spawn } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..');
const SERVER_ENTRY = path.join(ROOT, 'server', 'src', 'index.js');
const DIST_DIR = path.join(ROOT, 'web', 'dist');
const OUT_DIR = path.join(ROOT, 'store', 'screenshots');
const WORK_DIR = path.join(OUT_DIR, '_work');
const VIEWPORT = { width: 1920, height: 1080 };
const COOKIE_NAME = 'zt_session';

const INIT_ADMIN = { username: 'admin', password: 'Admin@123456', newPassword: 'Zerobound@Init2026' };
const DEMO_ADMIN = { username: 'demo_admin', password: 'Zerobound@2026', realName: '门户管理员' };

const args = process.argv.slice(2);
const BROWSER_ARG = (args.find((a) => a.startsWith('--browser=')) || '').slice('--browser='.length);

const log = (...parts) => console.log('[screenshots]', ...parts);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/* ==================== 基础工具 ==================== */

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
}

function tryListen(port, host = '127.0.0.1') {
  return new Promise((resolve) => {
    const srv = net.createServer();
    srv.once('error', () => resolve(false));
    srv.once('listening', () => srv.close(() => resolve(true)));
    srv.listen(port, host);
  });
}

/** 优先使用桌面端默认端口 18080（顺延到 18090），均被占用时退回系统分配的空闲端口 */
async function pickPort() {
  for (let port = 18080; port <= 18090; port += 1) {
    if (await tryListen(port)) return port;
  }
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

/** 清理可能影响演示数据的继承环境变量，只保留脚本显式传入的配置 */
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
    const text = String(chunk);
    logs.push(text);
    if (logs.length > 200) logs.shift();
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
    try { child.kill(); } catch { finish(); }
    setTimeout(() => { try { child.kill('SIGKILL'); } catch { /* ignore */ } finish(); }, timeoutMs);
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
  throw new Error(`等待服务就绪超时: ${url}（${lastErr?.message || '无响应'}）`);
}

/** 轻量 HTTP 客户端：固定 base 地址并维护会话 Cookie */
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
      if (idx <= 0) continue;
      cookie = pair.slice(idx + 1) ? pair : '';
    }
    let json = null;
    try { json = await res.json(); } catch { /* 非 JSON 响应 */ }
    if (!res.ok || (json && json.ok === false)) {
      throw new Error(`${method} ${url} 失败: HTTP ${res.status} ${json?.error || ''}`.trim());
    }
    return json || {};
  }
  return { request, getCookie: () => cookie };
}

/* ==================== 数据库辅助 ==================== */

function openDemoDb(dbFile) {
  let db = null;
  try {
    // 与服务端一致：优先 better-sqlite3，原生模块不可用时回退 Node 内置 node:sqlite
    const Database = require(path.join(ROOT, 'server', 'node_modules', 'better-sqlite3'));
    db = new Database(dbFile);
  } catch {
    const { DatabaseSync } = require('node:sqlite');
    db = new DatabaseSync(dbFile);
  }
  try { db.exec('PRAGMA busy_timeout = 8000;'); } catch { /* ignore */ }
  return db;
}

/* ==================== 演示数据播种 ==================== */

const CATEGORIES = [
  { name: '办公协同', description: '流程审批、会议与文档协同', sortOrder: 1 },
  { name: '业务与运维', description: '财务、人事与运维监控类系统', sortOrder: 2 },
];

/**
 * 8 个演示应用（2 个分类 × 4 个），后端地址统一使用 *.demo.internal 虚构域名。
 * icon 取值来自前端内置图标白名单：Monitor / Grid / Document / Folder / Tools / Setting /
 * Link / DataLine / PieChart / Reading / HomeFilled / Star / Platform / Collection / Connection
 */
const APPS = [
  { key: 'oa', name: 'OA协同办公', icon: 'Document', category: 0, description: '流程审批、公文流转与日常协同办公', targetUrl: 'https://oa.demo.internal', pathPrefix: '/oa', watermarkEnabled: true },
  { key: 'meeting', name: '会议预约系统', icon: 'HomeFilled', category: 0, description: '会议室查询、预约与参会通知', targetUrl: 'https://meeting.demo.internal', pathPrefix: '/meeting' },
  { key: 'wiki', name: '知识库Wiki', icon: 'Reading', category: 0, description: '制度规范、技术文档与经验沉淀', targetUrl: 'https://wiki.demo.internal', pathPrefix: '/wiki' },
  { key: 'contract', name: '合同管理系统', icon: 'Folder', category: 0, description: '合同起草、会签审批与归档检索', targetUrl: 'https://contract.demo.internal', pathPrefix: '/contract' },
  { key: 'fin', name: '财务报销系统', icon: 'Collection', category: 1, description: '费用报销、预算控制与发票查验', targetUrl: 'https://fin.demo.internal', pathPrefix: '/fin', maskSensitive: true },
  { key: 'hr', name: '人力资源系统', icon: 'Platform', category: 1, description: '入转调离、考勤请假与薪酬查询', targetUrl: 'https://hr.demo.internal', pathPrefix: '/hr' },
  { key: 'screen', name: '监控大屏', icon: 'Monitor', category: 1, description: '机房环境、网络链路与设备运行态势大屏', targetUrl: 'http://nms.demo.internal:3000', pathPrefix: '/screen' },
  { key: 'logs', name: '日志检索平台', icon: 'DataLine', category: 1, description: '集中日志采集、检索与告警分析', targetUrl: 'http://logs.demo.internal:9200', pathPrefix: '/logs', maskSensitive: true },
];

const ROLES = [
  { key: 'base', name: '全员办公应用', description: '所有员工默认开通的办公协同类应用', apps: ['oa', 'meeting', 'wiki', 'contract'] },
  { key: 'finance', name: '财务管理组', description: '财务、合同等业务系统的访问权限', apps: ['fin', 'contract'] },
  { key: 'ops', name: '运维保障组', description: '监控大屏、日志检索等运维工具权限', apps: ['screen', 'logs', 'oa'] },
  { key: 'hr', name: '人事管理员', description: '人力资源系统与相关办公应用权限', apps: ['hr', 'oa', 'wiki'] },
];

const USERS = [
  { username: DEMO_ADMIN.username, password: DEMO_ADMIN.password, realName: DEMO_ADMIN.realName, isAdmin: true, email: 'demo.admin@example.com', roles: ['base', 'finance', 'ops', 'hr'], joinedDaysAgo: 46 },
  { username: 'chen.siyuan', password: 'Demo@2026#Chen', realName: '陈思远', email: 'chen.siyuan@example.com', roles: ['base', 'finance'], joinedDaysAgo: 39 },
  { username: 'lin.xia', password: 'Demo@2026#Lin', realName: '林夏', email: 'lin.xia@example.com', roles: ['base', 'ops'], joinedDaysAgo: 31 },
  { username: 'zhou.yang', password: 'Demo@2026#Zhou', realName: '周扬', email: 'zhou.yang@example.com', roles: ['base'], joinedDaysAgo: 22 },
  { username: 'wu.tong', password: 'Demo@2026#Wu', realName: '吴桐', email: 'wu.tong@example.com', roles: ['base', 'hr'], joinedDaysAgo: 15 },
  { username: 'he.jing', password: 'Demo@2026#He', realName: '何静', email: 'he.jing@example.com', roles: ['base', 'finance'], joinedDaysAgo: 8 },
];

const ANNOUNCEMENTS = [
  {
    title: '关于开展双因素认证与访问策略调整的通知',
    pinned: true,
    content: '为提升内网应用访问安全，即日起管理后台及财务、人事等核心系统将逐步启用双因素认证（TOTP 动态口令），非工作时段（20:00–次日 08:00）财务报销系统暂停访问。请各位同事在「个人中心 → 双因素认证」中完成绑定，绑定后可使用任意验证器 App 扫码。',
  },
  {
    title: '门户使用小贴士：离席请退出账号',
    pinned: false,
    content: '请勿共享账号，也不要在公共设备上保存登录密码。登录与访问记录均会留存审计，如发现异常登录记录，请及时联系网信部门处理。',
  },
];

const ACCESS_SAMPLES = [
  { app: 'oa', method: 'GET', paths: ['/oa/portal/index', '/oa/workflow/todo', '/oa/workflow/detail', '/oa/doc/list'] },
  { app: 'fin', method: 'GET', paths: ['/fin/expense/list', '/fin/expense/detail', '/fin/budget/overview'] },
  { app: 'screen', method: 'GET', paths: ['/screen/api/overview', '/screen/api/alarms'] },
  { app: 'logs', method: 'GET', paths: ['/logs/search', '/logs/dashboard'] },
  { app: 'hr', method: 'GET', paths: ['/hr/attendance/month', '/hr/employee/profile'] },
  { app: 'meeting', method: 'GET', paths: ['/meeting/room/list', '/meeting/booking/mine'] },
];

function lcg(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 0x100000000;
  };
}

async function seedData(admin, dbFile, base) {
  /* ---------- 1. 结束初始管理员的默认口令状态（隐藏登录页默认管理员提示） ---------- */
  const loginDefault = await admin.request('POST', '/api/login', {
    username: INIT_ADMIN.username, password: INIT_ADMIN.password, captchaId: 'demo', captchaText: '0000',
  });
  if (!loginDefault.user?.mustChangePassword) throw new Error('初始管理员未处于待改密状态，数据库可能不是全新的');
  await admin.request('POST', '/api/my/password', {
    oldPassword: INIT_ADMIN.password, newPassword: INIT_ADMIN.newPassword,
  });
  const hint = await createClient(base).request('GET', '/api/login-hint');
  if (hint.defaultAdmin) throw new Error('登录页默认管理员提示未被隐藏，无法生成干净的门户截图');

  /* ---------- 2. 分类 ---------- */
  const categoryIds = [];
  for (const cat of CATEGORIES) {
    const res = await admin.request('POST', '/api/admin/categories', cat);
    categoryIds.push(res.id);
  }

  /* ---------- 3. 应用 ---------- */
  const appIds = {};
  for (const app of APPS) {
    const res = await admin.request('POST', '/api/admin/apps', {
      name: app.name,
      icon: app.icon,
      description: app.description,
      categoryId: categoryIds[app.category],
      targetUrl: app.targetUrl,
      pathPrefix: app.pathPrefix,
      timeoutMs: 30000,
      passCookie: true,
      skipTlsVerify: false,
      enabled: true,
      watermarkEnabled: Boolean(app.watermarkEnabled),
      maskSensitive: Boolean(app.maskSensitive),
    });
    appIds[app.key] = res.id;
  }

  /* ---------- 4. 角色与角色授权 ---------- */
  const roleIds = {};
  for (const role of ROLES) {
    const res = await admin.request('POST', '/api/admin/roles', { name: role.name, description: role.description });
    roleIds[role.key] = res.id;
    await admin.request('PUT', `/api/admin/roles/${res.id}/apps`, { appIds: role.apps.map((k) => appIds[k]) });
  }

  /* ---------- 5. 账号（仅演示账号，不含真实人员） ---------- */
  const userIds = {};
  for (const user of USERS) {
    const res = await admin.request('POST', '/api/admin/users', {
      username: user.username,
      password: user.password,
      realName: user.realName,
      email: user.email,
      roleIds: user.roles.map((k) => roleIds[k]),
      isAdmin: Boolean(user.isAdmin),
      forceMfa: false,
    });
    userIds[user.username] = res.id;
  }

  /* ---------- 5.1 补齐初始管理员资料（邮箱 + 默认角色），让账号列表呈现完整 ---------- */
  const allUsers = await admin.request('GET', '/api/admin/users');
  const sysAdmin = (allUsers.users || []).find((u) => u.username === INIT_ADMIN.username);
  if (sysAdmin) {
    await admin.request('PUT', `/api/admin/users/${sysAdmin.id}`, {
      email: 'admin@example.com', roleIds: [roleIds.base],
    });
  }

  /* ---------- 6. 公告（先清掉新库自带的默认公告，再写入演示公告） ---------- */
  const existing = await admin.request('GET', '/api/admin/announcements');
  for (const item of existing.announcements || []) {
    await admin.request('DELETE', `/api/admin/announcements/${item.id}`);
  }
  const now = Math.floor(Date.now() / 1000);
  for (let i = 0; i < ANNOUNCEMENTS.length; i += 1) {
    const item = ANNOUNCEMENTS[i];
    const res = await admin.request('POST', '/api/admin/announcements', {
      title: item.title, content: item.content, pinned: item.pinned, published: true,
    });
    // 让「置顶公告」显示为今天、普通公告显示为昨天发布，日期更自然
    dbExec(dbFile, 'UPDATE announcements SET created_at = ?, updated_at = ? WHERE id = ?', [
      now - (i === 0 ? 3600 * 9 : 86400 + 3600 * 5), now - (i === 0 ? 3600 * 9 : 86400 + 3600 * 5), res.id,
    ]);
  }

  /* ---------- 7. SQL 补充：账号资料、策略、告警、登录与访问日志 ---------- */
  const rand = lcg(20261217);
  const rnd = (min, max) => Math.floor(min + rand() * (max - min + 1));
  const pick = (list) => list[Math.floor(rand() * list.length)];
  const ua = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
  const db = openDemoDb(dbFile);
  try {
    const updateUser = db.prepare('UPDATE users SET created_at = ?, totp_enabled = ?, last_ip = ? WHERE id = ?');
    // 初始管理员保留在列表中作为系统账号（已绑定 MFA）；演示管理员登录截图时不触发二次验证，故不置 MFA
    updateUser.run(now - 96 * 86400, 1, '10.20.8.12', userIds[INIT_ADMIN.username] || 1);
    const mfaUsers = new Set(['lin.xia', 'wu.tong']);
    const lastIps = {
      demo_admin: '127.0.0.1', 'chen.siyuan': '10.20.9.46', 'lin.xia': '10.20.6.18',
      'zhou.yang': '10.20.11.27', 'wu.tong': '10.20.7.35', 'he.jing': '10.20.9.52',
    };
    for (const user of USERS) {
      const id = userIds[user.username];
      if (!id) continue;
      db.prepare('UPDATE users SET created_at = ?, totp_enabled = ?, last_ip = ? WHERE id = ?')
        .run(now - user.joinedDaysAgo * 86400 + rnd(0, 3600), mfaUsers.has(user.username) ? 1 : 0, lastIps[user.username] || '10.20.8.60', id);
    }

    // 访问策略（概览「生效策略」统计）
    const insPolicy = db.prepare(`
      INSERT INTO policies (name, enabled, scope, app_id, subject_type, subject_id, days, time_start, time_end, time_mode, ip_whitelist, action, priority, created_at)
      VALUES (?, 1, ?, ?, 'all', 0, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    insPolicy.run('工作时间外禁止访问财务报销系统', 'app', appIds.fin, '1,2,3,4,5', '08:30', '20:00', 'within', '', 'deny', 10, now - 20 * 86400);
    insPolicy.run('监控大屏仅允许运维网段访问', 'app', appIds.screen, '', '', '', 'all', '10.20.0.0/16', 'deny', 20, now - 12 * 86400);

    // 告警记录：1 条未处理 + 1 条已处理（概览「未处理告警」= 1）
    const insAlert = db.prepare(`
      INSERT INTO alerts (type, severity, title, detail, username, ip, app_id, app_name, handled, notify_sent, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    insAlert.run('login_fail_burst', 'warning', '疑似口令爆破尝试', '账号 chen.siyuan 在 10 分钟内连续登录失败 5 次，来源 IP 已临时限制', 'chen.siyuan', '10.20.9.77', 0, '', 0, 1, now - 26 * 60);
    insAlert.run('high_freq_access', 'warning', '高频访问提醒', '账号 lin.xia 访问「日志检索平台」频率超过阈值（132 次/分钟）', 'lin.xia', '10.20.6.18', appIds.logs, '日志检索平台', 1, 1, now - 3 * 3600);

    // 登录日志（近 24 小时）
    const insLogin = db.prepare('INSERT INTO login_logs (username, ip, ua, result, reason, created_at) VALUES (?, ?, ?, ?, ?, ?)');
    const successUsers = ['demo_admin', 'chen.siyuan', 'lin.xia', 'zhou.yang', 'wu.tong', 'he.jing', 'demo_admin', 'lin.xia', 'wu.tong', 'chen.siyuan', 'he.jing'];
    let offsetMin = 18;
    for (let i = 0; i < successUsers.length; i += 1) {
      const username = successUsers[i];
      insLogin.run(username, lastIps[username] || '10.20.8.60', ua, 'success', '', now - offsetMin * 60);
      offsetMin += rnd(35, 95);
    }
    insLogin.run('chen.siyuan', '10.20.9.77', ua, 'fail', '密码错误', now - 33 * 60);
    insLogin.run('chen.siyuan', '10.20.9.77', ua, 'fail', '密码错误', now - 31 * 60);
    insLogin.run('chen.siyuan', '10.20.9.77', ua, 'fail', '密码错误', now - 29 * 60);
    insLogin.run('guest', '10.20.9.77', ua, 'fail', '账号不存在', now - 27 * 60);

    // 访问日志（近 24 小时，约 40 条）
    const insAccess = db.prepare(`
      INSERT INTO access_logs (user_id, username, app_id, app_name, method, path, ip, status, duration_ms, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const appNameByKey = Object.fromEntries(APPS.map((a) => [a.key, a.name]));
    const accessUsers = ['demo_admin', 'chen.siyuan', 'lin.xia', 'zhou.yang', 'wu.tong', 'he.jing'];
    let cursor = now - 15 * 60;
    for (let i = 0; i < 40; i += 1) {
      const username = pick(accessUsers);
      const sample = pick(ACCESS_SAMPLES);
      const status = rand() < 0.93 ? 200 : pick([200, 200, 304, 404]);
      insAccess.run(
        userIds[username] || 0, username, appIds[sample.app], appNameByKey[sample.app],
        sample.method, pick(sample.paths), lastIps[username] || '10.20.8.60',
        status, rnd(35, 480), cursor,
      );
      cursor -= rnd(180, 2100);
      if (cursor < now - 23 * 3600) cursor = now - 23 * 3600 + rnd(0, 600);
    }
  } finally {
    try { db.close(); } catch { /* ignore */ }
  }
}

function dbExec(dbFile, sql, params) {
  const db = openDemoDb(dbFile);
  try {
    db.prepare(sql).run(...params);
  } finally {
    try { db.close(); } catch { /* ignore */ }
  }
}

/* ==================== 无头浏览器（CDP） ==================== */

function findBrowser() {
  const candidates = [];
  if (BROWSER_ARG) candidates.push(BROWSER_ARG);
  if (process.env.BROWSER_PATH) candidates.push(process.env.BROWSER_PATH);
  // Playwright 缓存的 Chromium（本机开发环境常见）
  const pwRoot = process.env.PLAYWRIGHT_BROWSERS_PATH
    || path.join(process.env.LOCALAPPDATA || '', 'ms-playwright');
  try {
    for (const name of fs.readdirSync(pwRoot)) {
      if (!name.startsWith('chromium')) continue;
      candidates.push(path.join(pwRoot, name, 'chrome-win64', 'chrome.exe'));
      candidates.push(path.join(pwRoot, name, 'chrome-win', 'chrome.exe'));
    }
  } catch { /* 目录不存在 */ }
  // 系统 Edge / Chrome
  candidates.push(
    path.join(process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    path.join(process.env.ProgramFiles || 'C:\\Program Files', 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    path.join(process.env.ProgramFiles || 'C:\\Program Files', 'Google', 'Chrome', 'Application', 'chrome.exe'),
    path.join(process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'Google', 'Chrome', 'Application', 'chrome.exe'),
  );
  const found = candidates.find((p) => p && fs.existsSync(p));
  if (!found) {
    throw new Error('未找到可用于截图的浏览器（Chromium / Edge / Chrome），请用 --browser=<可执行文件路径> 指定');
  }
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
    '--force-color-profile=srgb',
    'about:blank',
  ];
  const logs = [];
  const child = spawn(exe, args, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  const push = (chunk) => { logs.push(String(chunk)); if (logs.length > 100) logs.shift(); };
  child.stdout.on('data', push);
  child.stderr.on('data', push);
  return { child, logs };
}

async function waitForDevtools(debugPort, timeoutMs = 20000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`http://127.0.0.1:${debugPort}/json/version`);
      if (res.ok) return await res.json();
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
    this.ws = null;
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
        if (!msg.id || !this.pending.has(msg.id)) return;
        const { resolve: res, reject: rej } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) rej(new Error(`${msg.error.message || 'CDP 调用失败'}（${msg.error.code}）`));
        else res(msg.result);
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

async function waitFor(cdp, expression, label, timeoutMs = 20000) {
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

async function navigateAndWait(cdp, url, selector, label) {
  const nav = await cdp.send('Page.navigate', { url });
  if (nav.errorText) throw new Error(`打开页面失败 ${url}: ${nav.errorText}`);
  await waitFor(cdp, 'document.readyState === "complete"', `${label} 加载完成`);
  await waitFor(cdp, `Boolean(document.querySelector(${JSON.stringify(selector)}))`, `${label} 关键内容(${selector})`);
  // 等字体就绪与元素入场动画结束，再留一小段稳定时间
  await evaluate(cdp, 'document.fonts && document.fonts.status === "complete" ? true : true');
  await sleep(120);
  await evaluate(cdp, 'new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(true))))');
  await sleep(520);
}

function pngSize(buf) {
  if (buf.length < 24 || buf.readUInt32BE(0) !== 0x89504e47) return null;
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
}

/* ==================== 主流程 ==================== */

async function main() {
  if (!fs.existsSync(path.join(DIST_DIR, 'index.html'))) {
    throw new Error('未找到前端构建产物 web/dist，请先执行：cd web && npm run build');
  }

  // 1. 准备持久工作目录：每次运行都重建演示数据库（只删除数据库相关的少量文件）
  ensureDir(OUT_DIR);
  ensureDir(WORK_DIR);
  const dbFile = path.join(WORK_DIR, 'portal.db');
  for (const suffix of ['', '-wal', '-shm', '-journal']) {
    try { fs.rmSync(dbFile + suffix, { force: true }); } catch { /* 不存在或暂时被占用 */ }
  }
  const profileDir = path.join(WORK_DIR, 'chrome-profile');
  const port = await pickPort();

  let server = null;
  let browser = null;
  let cdp = null;
  try {
    // 2. 首次启动：以环境变量指定端口建库，随后改为后台设置端口重启（桌面模式，界面显示为桌面客户端）
    log(`初始化演示数据库（端口 ${port}）...`);
    server = startServer({
      PORT: String(port), HOST: '127.0.0.1', DB_PATH: dbFile, STATIC_DIR: DIST_DIR,
      LOG_LEVEL: 'warn', FILE_LOG_ENABLED: '0',
    });
    await waitForHttp(`http://127.0.0.1:${port}/api/version`).catch((err) => {
      throw new Error(`${err.message}\n--- 服务日志 ---\n${server.logs.join('')}`);
    });
    await stopChild(server.child);
    server = null;

    // 关闭验证码（演示登录），把监听端口写进数据库设置，清掉环境变量锁定标记
    const initDb = openDemoDb(dbFile);
    try {
      initDb.prepare("INSERT INTO settings (key, value) VALUES ('captcha_enabled', '0') ON CONFLICT(key) DO UPDATE SET value = '0'").run();
      initDb.prepare("INSERT INTO settings (key, value) VALUES ('bind_host', '127.0.0.1') ON CONFLICT(key) DO UPDATE SET value = '127.0.0.1'").run();
      initDb.prepare("INSERT INTO settings (key, value) VALUES ('bind_port', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(String(port));
    } finally {
      initDb.close();
    }

    // 3. 桌面模式启动服务（ZT_DESKTOP=1，默认 127.0.0.1:18080，端口被占用时自动顺延）
    log('以桌面客户端模式启动本地服务...');
    server = startServer({
      ZT_DESKTOP: '1', DB_PATH: dbFile, STATIC_DIR: DIST_DIR, LOG_LEVEL: 'warn', FILE_LOG_ENABLED: '0',
    });
    await waitForHttp(`http://127.0.0.1:${port}/api/version`).catch((err) => {
      throw new Error(`${err.message}\n--- 服务日志 ---\n${server.logs.join('')}`);
    });
    const base = `http://127.0.0.1:${port}`;
    const serviceInfo = await createClient(base).request('GET', '/api/service-info');
    if (serviceInfo.service.port !== port) {
      throw new Error(`服务实际监听端口 ${serviceInfo.service.port} 与预期 ${port} 不一致`);
    }

    // 4. 播种演示数据
    log('写入演示数据（应用 / 角色 / 账号 / 公告 / 策略 / 日志）...');
    const admin = createClient(base);
    await seedData(admin, dbFile, base);

    // 5. 以演示管理员登录，取得门户与后台页面所需的会话 Cookie
    const demoSession = createClient(base);
    const loginRes = await demoSession.request('POST', '/api/login', {
      username: DEMO_ADMIN.username, password: DEMO_ADMIN.password, captchaId: 'demo', captchaText: '0000',
      deviceId: 'dev-store-screenshot',
    });
    if (loginRes.needMfa) throw new Error('演示管理员触发了二次验证，请检查演示账号的 MFA 状态');
    if (!loginRes.user?.isAdmin) throw new Error('演示管理员账号创建失败或缺少管理员权限');
    const cookiePair = demoSession.getCookie();
    const cookieValue = cookiePair.slice(cookiePair.indexOf('=') + 1);
    if (!cookieValue) throw new Error('未取得演示管理员会话 Cookie');

    // 6. 启动无头浏览器并截图
    const browserExe = findBrowser();
    const debugPort = await pickPort();
    log(`启动无头浏览器: ${browserExe}`);
    browser = launchBrowser(browserExe, debugPort, profileDir);
    await waitForDevtools(debugPort).catch((err) => {
      throw new Error(`${err.message}\n--- 浏览器日志 ---\n${browser.logs.join('')}`);
    });

    const target = await newPageTarget(debugPort);
    cdp = await new Cdp(target.webSocketDebuggerUrl).open();
    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    await cdp.send('Network.enable');
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: VIEWPORT.width, height: VIEWPORT.height, deviceScaleFactor: 1, mobile: false,
    });

    const shots = [
      { file: '01-login.png', label: '登录页', path: '/login', waitFor: '.login-card', extra: '.captcha-img svg' },
      { file: '02-portal.png', label: '应用门户', path: '/portal', waitFor: '.app-card', extra: '.notice-item' },
      { file: '03-admin-dashboard.png', label: '管理后台 · 运行概览', path: '/admin', waitFor: '.stat-card' },
      { file: '04-admin-users.png', label: '管理后台 · 账号管理', path: '/admin/users', waitFor: '.el-table__row' },
      { file: '05-admin-apps.png', label: '管理后台 · 应用管理', path: '/admin/apps', waitFor: '.el-table__row' },
      { file: '06-admin-settings.png', label: '管理后台 · 系统设置', path: '/admin/settings', waitFor: '.service-url-row' },
    ];

    const results = [];
    for (const shot of shots) {
      const url = base + shot.path;
      await navigateAndWait(cdp, url, shot.waitFor, shot.label);
      if (shot.path === '/login') {
        await waitFor(cdp, `Boolean(document.querySelector(${JSON.stringify(shot.extra)}))`, '验证码图片', 8000)
          .catch(() => { /* 验证码加载失败不阻塞截图 */ });
        await sleep(300);
      }
      if (shot.path === '/portal') {
        await waitFor(cdp, `Boolean(document.querySelector(${JSON.stringify(shot.extra)}))`, '门户公告', 8000);
        await sleep(200);
      }
      if (shot.path === '/admin') {
        // 统计数字加载完成后再截
        await waitFor(cdp, 'Array.from(document.querySelectorAll(".stat-card .value")).every((el) => el.textContent.trim() && el.textContent.trim() !== "-")', '概览统计数字', 8000)
          .catch(() => { /* 数据缺失时仍截当前画面，便于排查 */ });
        await sleep(200);
      }
      const { data } = await cdp.send('Page.captureScreenshot', { format: 'png', fromSurface: true });
      const buf = Buffer.from(data, 'base64');
      const size = pngSize(buf);
      const outFile = path.join(OUT_DIR, shot.file);
      fs.writeFileSync(outFile, buf);
      results.push({ file: shot.file, label: shot.label, bytes: buf.length, size });
      log(`已生成 ${shot.file}（${shot.label}，${size ? `${size.width}×${size.height}` : '尺寸未知'}，${(buf.length / 1024).toFixed(0)} KB）`);

      // 登录页截图完成后再写入会话 Cookie，后续页面均以演示管理员身份访问
      if (shot.path === '/login') {
        const setRes = await cdp.send('Network.setCookie', {
          name: COOKIE_NAME, value: cookieValue, url: base + '/', path: '/', httpOnly: true, sameSite: 'Lax',
        });
        if (setRes && setRes.success === false) throw new Error('写入会话 Cookie 失败');
      }
    }

    // 7. 汇总
    const wrong = results.filter((r) => !r.size || r.size.width !== VIEWPORT.width || r.size.height !== VIEWPORT.height);
    console.log('');
    log('截图完成，输出目录：store/screenshots/');
    for (const r of results) {
      const dim = r.size ? `${r.size.width}×${r.size.height}` : '解析失败';
      console.log(`  - ${r.file.padEnd(28)} ${r.label}  ${dim}  ${(r.bytes / 1024).toFixed(0)} KB`);
    }
    if (wrong.length) {
      log(`注意：以下截图尺寸不是 ${VIEWPORT.width}×${VIEWPORT.height}：${wrong.map((r) => r.file).join('、')}`);
    }
  } finally {
    // 先请求浏览器自行退出（保证临时配置目录干净），再兜底结束进程
    if (cdp) {
      try { await cdp.send('Browser.close'); } catch { /* ignore */ }
      cdp.close();
    }
    if (browser?.child) await stopChild(browser.child, 4000);
    if (server?.child) await stopChild(server.child);
    await sleep(300);
    // 演示数据库用完即删（仅 1–3 个文件），浏览器配置目录保留复用
    for (const suffix of ['', '-wal', '-shm', '-journal']) {
      try { fs.rmSync(dbFile + suffix, { force: true }); } catch { /* ignore */ }
    }
  }
}

main().catch((err) => {
  console.error('[screenshots] 生成失败:', err.message || err);
  if (String(err.stack || '').includes('ERROR')) console.error(err.stack);
  process.exitCode = 1;
});
