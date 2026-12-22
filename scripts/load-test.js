'use strict';

/**
 * 并发性能压测脚本（可重复执行，不污染生产数据）
 * ------------------------------------------------------------------
 * 做法：
 *   1. 在临时数据库上启动一份真实后端服务 + 本地模拟上游应用；
 *   2. 自动创建多层分组、多个内网应用与多个账号，按真实链路授权；
 *   3. 依次执行：门户接口并发、多应用代理访问、混合业务负载、登录突发；
 *   4. 输出每个场景的吞吐（RPS）、P50/P95/P99 延迟、错误率、服务进程内存与 CPU 占用。
 *
 * 用法（在仓库根目录）：
 *   npm run loadtest
 *   npm run loadtest -- --users 50 --apps 20 --concurrency 30 --duration 10
 *   node scripts/load-test.js --login-burst 60 --out perf-result.json
 *
 * 说明：压测客户端与服务端在同一台机器上运行，会共享 CPU；
 *       结果用于评估单机单进程的容量趋势与瓶颈定位，不等同于独立压测机数据。
 */

const { spawn, execFileSync } = require('node:child_process');
const fs = require('node:fs');
const http = require('node:http');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

// ---------- 参数 ----------
function argNum(name, fallback) {
  const idx = process.argv.indexOf(`--${name}`);
  if (idx === -1) return fallback;
  const n = Number.parseInt(process.argv[idx + 1], 10);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}
function argStr(name, fallback = '') {
  const idx = process.argv.indexOf(`--${name}`);
  return idx !== -1 && process.argv[idx + 1] ? process.argv[idx + 1] : fallback;
}
const OPT = {
  users: argNum('users', 30),
  apps: argNum('apps', 20),
  concurrency: argNum('concurrency', 20),
  duration: argNum('duration', 8),
  loginBurst: argNum('login-burst', argNum('users', 30)),
  out: argStr('out', ''),
};
const USER_PASSWORD = 'Zt@Load2026!';
const USER_PASSWORD_FOR_API = 'Admin@123456';
const ROOT_DIR = path.join(__dirname, '..');
const SERVER_DIR = path.join(ROOT_DIR, 'server');
const DB_PATH = path.join(os.tmpdir(), `zt-load-${process.pid}.db`);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const round = (n, d = 1) => Number(Number(n).toFixed(d));

function freePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.once('error', reject);
    s.listen(0, '127.0.0.1', () => {
      const p = s.address().port;
      s.close(() => resolve(p));
    });
  });
}

function percentile(sorted, p) {
  if (!sorted.length) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil(p * sorted.length) - 1));
  return sorted[idx];
}

function summarizeLatencies(latencies) {
  const sorted = [...latencies].sort((a, b) => a - b);
  const sum = sorted.reduce((a, b) => a + b, 0);
  return {
    avg: round(sorted.length ? sum / sorted.length : 0),
    p50: round(percentile(sorted, 0.5)),
    p95: round(percentile(sorted, 0.95)),
    p99: round(percentile(sorted, 0.99)),
    max: round(sorted.length ? sorted[sorted.length - 1] : 0),
  };
}

// ---------- 原始 HTTP 压测客户端 ----------
function timedRequest(agent, { port, method = 'GET', path: reqPath, headers = {}, body = null, timeout = 15000 }) {
  const t0 = process.hrtime.bigint();
  return new Promise((resolve) => {
    let settled = false;
    const done = (r) => {
      if (settled) return;
      settled = true;
      resolve({ ...r, ms: Number(process.hrtime.bigint() - t0) / 1e6 });
    };
    const req = http.request({ host: '127.0.0.1', port, method, path: reqPath, headers, agent, timeout }, (res) => {
      let sample = '';
      res.on('data', (chunk) => {
        if (sample.length < 300) sample += chunk.toString('utf8').slice(0, 300);
      });
      res.on('end', () => done({ status: res.statusCode, sample }));
    });
    req.on('timeout', () => req.destroy(new Error('request timeout')));
    req.on('error', (err) => done({ status: 0, error: err.message, sample: '' }));
    if (body !== null) req.write(body);
    req.end();
  });
}

/** 并发持续压测：concurrency 个 worker 循环发请求直到 durationMs 结束 */
async function runScenario(port, pid, { name, concurrency, durationMs, makeReq, validate }) {
  const before = sampleProcess(pid);
  const agent = new http.Agent({ keepAlive: true, maxSockets: concurrency });
  const latencies = [];
  const errors = [];
  let okCount = 0;
  let total = 0;
  const startedAt = Date.now();
  const deadline = startedAt + durationMs;

  async function worker() {
    while (Date.now() < deadline) {
      const req = makeReq(total);
      total += 1;
      const r = await timedRequest(agent, { port, ...req });
      latencies.push(r.ms);
      if (r.status >= 200 && r.status < 400 && (!validate || validate(r))) okCount += 1;
      else errors.push({ status: r.status, error: r.error || '', sample: (r.sample || '').slice(0, 80) });
    }
  }

  await Promise.all(Array.from({ length: concurrency }, () => worker()));
  const elapsedSec = (Date.now() - startedAt) / 1000;
  agent.destroy();
  const after = sampleProcess(pid);
  const lat = summarizeLatencies(latencies);
  const cpuPercent = before && after
    ? round(((after.cpuSec - before.cpuSec) / elapsedSec) * 100)
    : null;
  return {
    name,
    concurrency,
    durationSec: round(elapsedSec, 2),
    total,
    ok: okCount,
    errors: errors.length,
    errorRate: round(total ? (errors.length / total) * 100 : 0, 2),
    rps: round(total / elapsedSec),
    ...lat,
    rssBeforeMB: before ? round(before.rssMB) : null,
    rssAfterMB: after ? round(after.rssMB) : null,
    cpuPercent,
    errorSamples: errors.slice(0, 3),
  };
}

/** 采样服务进程资源（Windows 用 PowerShell，Linux 读 /proc；其它平台返回 null） */
function sampleProcess(pid) {
  try {
    if (process.platform === 'win32') {
      const out = execFileSync('powershell.exe', [
        '-NoProfile', '-NonInteractive', '-Command',
        `$p=Get-Process -Id ${Number(pid)} -ErrorAction Stop; "$($p.WorkingSet64) $($p.TotalProcessorTime.TotalSeconds)"`,
      ], { encoding: 'utf8', timeout: 8000 });
      const [rss, cpu] = out.trim().split(/\s+/).map(Number);
      if (Number.isFinite(rss) && Number.isFinite(cpu)) return { rssMB: rss / 1048576, cpuSec: cpu };
      return null;
    }
    if (process.platform === 'linux') {
      const status = fs.readFileSync(`/proc/${pid}/status`, 'utf8');
      const m = status.match(/VmRSS:\s+(\d+)\s+kB/);
      const stat = fs.readFileSync(`/proc/${pid}/stat`, 'utf8').split(' ');
      const ticks = Number(stat[13]) + Number(stat[14]);
      if (!m) return null;
      return { rssMB: Number(m[1]) / 1024, cpuSec: ticks / 100 };
    }
  } catch { /* 采样失败不影响压测 */ }
  return null;
}

// ---------- 管理接口调用（初始化夹具） ----------
let adminCookie = '';
async function api(port, method, p, body) {
  const headers = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (adminCookie) headers.Cookie = adminCookie;
  const r = await fetch(`http://127.0.0.1:${port}/api${p}`, {
    method, headers, body: body !== undefined ? JSON.stringify(body) : undefined, redirect: 'manual',
  });
  const sc = r.headers.get('set-cookie');
  if (sc && p === '/login') adminCookie = sc.split(';')[0];
  const text = await r.text();
  let data;
  try { data = JSON.parse(text); } catch { data = text; }
  return { status: r.status, data };
}

async function loginUser(port, username, password) {
  const r = await fetch(`http://127.0.0.1:${port}/api/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password }),
    redirect: 'manual',
  });
  const text = await r.text();
  const sc = r.headers.get('set-cookie') || '';
  let data; try { data = JSON.parse(text); } catch { data = text; }
  return { status: r.status, ok: r.status === 200 && data?.ok === true, cookie: sc.split(';')[0], data };
}

async function waitHealth(port, timeout = 10000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeout) {
    try {
      const r = await fetch(`http://127.0.0.1:${port}/healthz`);
      if (r.ok) return true;
    } catch { /* retry */ }
    await sleep(100);
  }
  return false;
}

// ---------- 登录突发：并发登录 + 健康探针 ----------
async function runLoginBurst(port, pid, users) {
  const before = sampleProcess(pid);
  const probeLatencies = [];
  let probing = true;
  const probeAgent = new http.Agent({ keepAlive: true, maxSockets: 1 });
  const probeLoop = (async () => {
    while (probing) {
      const r = await timedRequest(probeAgent, { port, path: '/healthz', agent: probeAgent, timeout: 30000 });
      probeLatencies.push(r.ms);
      await sleep(25);
    }
  })();
  await sleep(30);

  const startedAt = Date.now();
  const results = await Promise.all(users.map((u, i) => {
    const body = Buffer.from(JSON.stringify({ username: u.username, password: USER_PASSWORD }));
    // 每个并发请求使用独立来源 IP（服务端 TRUST_PROXY=1），避免登录接口 60 次/分钟/IP 的
    // 基础限流把并发密码校验场景全部 429，从而测得真实的 scrypt 并发处理能力。
    // 限流护栏本身由 tests/security-audit-test.js 专项验证。
    const octet3 = Math.floor(i / 250) + 1;
    const octet4 = (i % 250) + 1;
    return timedRequest(false, {
      port, method: 'POST', path: '/api/login',
      headers: {
        'Content-Type': 'application/json', 'Content-Length': body.length,
        'X-Forwarded-For': `10.77.${octet3}.${octet4}`,
      },
      body, timeout: 60000,
    });
  }));
  const wallMs = Date.now() - startedAt;
  probing = false;
  await probeLoop;
  probeAgent.destroy();
  const after = sampleProcess(pid);

  let okCount = 0;
  let rateLimited = 0;
  const latencies = [];
  for (const r of results) {
    latencies.push(r.ms);
    if (r.status === 200 && r.sample.includes('"ok":true')) okCount += 1;
    else if (r.status === 429) rateLimited += 1;
  }
  const lat = summarizeLatencies(latencies);
  const probe = summarizeLatencies(probeLatencies);
  return {
    name: '登录突发（并发密码校验，独立来源 IP）',
    concurrency: users.length,
    wallMs,
    total: results.length,
    ok: okCount,
    rateLimited,
    errors: results.length - okCount - rateLimited,
    rps: round(results.length / (wallMs / 1000)),
    ...lat,
    probeCount: probeLatencies.length,
    probeP95: probe.p95,
    probeMax: probe.max,
    rssBeforeMB: before ? round(before.rssMB) : null,
    rssAfterMB: after ? round(after.rssMB) : null,
    cpuPercent: before && after ? round(((after.cpuSec - before.cpuSec) / (wallMs / 1000)) * 100) : null,
  };
}

// ---------- 主流程 ----------
let serverProc = null;
let upstream = null;
let exitCode = 0;

async function main() {
  const serverPort = await freePort();
  const upstreamPort = await freePort();

  upstream = http.createServer((req, res) => {
    // 模拟一个典型内网 Web 应用：返回 HTML 页面（会经过代理的 HTML 改写链路）
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end('<!DOCTYPE html><html><head><meta charset="utf-8"><title>Mock App</title></head><body><h1>UPSTREAM-OK</h1></body></html>');
  });
  await new Promise((resolve) => upstream.listen(upstreamPort, '127.0.0.1', resolve));

  let srvLog = '';
  serverProc = spawn(process.execPath, ['src/index.js'], {
    cwd: SERVER_DIR,
    env: {
      ...process.env,
      PORT: String(serverPort),
      HOST: '127.0.0.1',
      DB_PATH,
      CAPTCHA_MINUTES: '5',
      FILE_LOG_ENABLED: '0',
      LOG_LEVEL: 'error',
      TRUST_PROXY: '1',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const appendLog = (d) => { srvLog = (srvLog + d.toString()).slice(-8000); };
  serverProc.stdout.on('data', appendLog);
  serverProc.stderr.on('data', appendLog);
  if (!(await waitHealth(serverPort))) {
    console.error(srvLog);
    throw new Error('服务启动失败');
  }

  // 测试夹具：关闭验证码、跳过默认管理员首次改密、抬高高频告警阈值避免干扰压测
  const sdb = new DatabaseSync(DB_PATH);
  sdb.prepare("UPDATE settings SET value='0' WHERE key='captcha_enabled'").run();
  sdb.prepare("UPDATE settings SET value='100000' WHERE key='alert_high_freq'").run();
  sdb.prepare("UPDATE users SET must_change_password = 0 WHERE username = 'admin'").run();
  sdb.close();

  // 管理员登录
  const adminLogin = await api(serverPort, 'POST', '/login', { username: 'admin', password: USER_PASSWORD_FOR_API });
  if (adminLogin.status !== 200) throw new Error('管理员登录失败: ' + JSON.stringify(adminLogin.data));

  console.log(`准备夹具：${OPT.apps} 个应用、${OPT.users} 个账号、4 层嵌套分组 ...`);
  // 创建应用
  const appIds = [];
  for (let i = 1; i <= OPT.apps; i += 1) {
    const r = await api(serverPort, 'POST', '/admin/apps', {
      name: `压测应用-${String(i).padStart(2, '0')}`,
      targetUrl: `http://127.0.0.1:${upstreamPort}`,
      enabled: true,
    });
    if (r.status !== 200 || !r.data?.id) throw new Error(`创建应用失败: ${JSON.stringify(r.data)}`);
    appIds.push(r.data.id);
  }

  // 创建 4 层嵌套分组：集团 / 单位 / 部门 / 科室
  let parentId = 0;
  let leafGroupId = 0;
  for (const [idx, name] of ['集团', '单位', '部门', '科室'].entries()) {
    const r = await api(serverPort, 'POST', '/admin/groups', { name, parentId, sortOrder: idx });
    if (r.status !== 200 || !r.data?.id) throw new Error(`创建分组失败: ${JSON.stringify(r.data)}`);
    parentId = r.data.id;
    leafGroupId = parentId;
  }
  // 给顶层分组授权全部应用：账号放在叶子「科室」，沿 科室→部门→单位→集团 逐层继承授权
  const tree = await api(serverPort, 'GET', '/admin/groups');
  const root = tree.data.groups.find((g) => g.parentId === 0);
  const grantRoot = await api(serverPort, 'PUT', `/admin/groups/${root.id}/apps`, { appIds });
  if (grantRoot.status !== 200) throw new Error('顶层分组授权失败');

  // 创建账号（全部加入科室，经 3 层上级继承顶层授权）
  const users = [];
  for (let i = 1; i <= OPT.users; i += 1) {
    const username = `ltuser${String(i).padStart(3, '0')}`;
    const r = await api(serverPort, 'POST', '/admin/users', {
      username, password: USER_PASSWORD, realName: `压测用户${i}`, groupIds: [leafGroupId],
    });
    if (r.status !== 200 || !r.data?.id) throw new Error(`创建账号失败: ${JSON.stringify(r.data)}`);
    users.push({ id: r.data.id, username });
  }

  // 逐个登录拿到会话 Cookie（同时记录顺序登录的平均耗时）
  const originalConsole = { log: console.log };
  const loginStart = Date.now();
  const cookies = [];
  for (const u of users) {
    const r = await loginUser(serverPort, u.username, USER_PASSWORD);
    if (!r.ok || !r.cookie) throw new Error(`账号 ${u.username} 登录失败: ${JSON.stringify(r.data)}`);
    cookies.push(r.cookie);
  }
  originalConsole.log(`夹具就绪：顺序登录 ${users.length} 个账号耗时 ${((Date.now() - loginStart) / 1000).toFixed(2)}s`);

  const pickCookie = (i) => cookies[i % cookies.length];
  const pickApp = (i) => appIds[i % appIds.length];
  const durationMs = OPT.duration * 1000;
  const scenarios = [];

  // 场景 1：门户接口并发（/api/session 与 /api/my/apps 各半）
  console.log('\n[1/4] 门户接口并发 ...');
  scenarios.push(await runScenario(serverPort, serverProc.pid, {
    name: '门户接口并发（/api/session + /api/my/apps）',
    concurrency: OPT.concurrency,
    durationMs,
    makeReq: (n) => {
      const cookie = pickCookie(n);
      if (n % 2 === 0) return { path: '/api/session', headers: { Cookie: cookie } };
      return { path: '/api/my/apps', headers: { Cookie: cookie } };
    },
    validate: (r) => r.status === 200 && r.sample.includes('"ok":true'),
  }));

  // 场景 2：多应用代理访问
  console.log('[2/4] 多应用代理访问 ...');
  scenarios.push(await runScenario(serverPort, serverProc.pid, {
    name: `多应用代理转发（${OPT.apps} 个应用轮流访问）`,
    concurrency: OPT.concurrency,
    durationMs,
    makeReq: (n) => ({
      path: `/p/${pickApp(n)}/`,
      headers: { Cookie: pickCookie(Math.floor(n / Math.max(1, appIds.length))) },
    }),
    validate: (r) => r.status === 200 && r.sample.includes('UPSTREAM-OK'),
  }));

  // 场景 3：混合业务负载（70% 接口 + 30% 代理）
  console.log('[3/4] 混合业务负载 ...');
  scenarios.push(await runScenario(serverPort, serverProc.pid, {
    name: '混合业务负载（70% 门户接口 + 30% 代理访问）',
    concurrency: OPT.concurrency,
    durationMs,
    makeReq: (n) => {
      const cookie = pickCookie(n);
      if (n % 10 < 7) {
        return n % 2 === 0
          ? { path: '/api/session', headers: { Cookie: cookie } }
          : { path: '/api/my/apps', headers: { Cookie: cookie } };
      }
      return { path: `/p/${pickApp(n)}/`, headers: { Cookie: pickCookie(Math.floor(n / Math.max(1, appIds.length))) } };
    },
    validate: (r) => r.status === 200 && (r.sample.includes('"ok":true') || r.sample.includes('UPSTREAM-OK')),
  }));

  // 场景 4：登录突发（并发密码校验；账号不足时按现有账号轮流）
  console.log('[4/4] 登录突发 ...');
  const burstUsers = [];
  for (let i = 0; i < OPT.loginBurst; i += 1) burstUsers.push(users[i % users.length]);
  const burst = await runLoginBurst(serverPort, serverProc.pid, burstUsers);

  // ---------- 输出 ----------
  const result = {
    generatedAt: new Date().toISOString(),
    environment: {
      platform: `${process.platform} ${process.arch}`,
      node: process.version,
      cpu: os.cpus()[0]?.model || 'unknown',
      cpuCores: os.cpus().length,
      totalMemGB: round(os.totalmem() / 1073741824, 1),
    },
    config: OPT,
    note: '压测客户端与服务端同机运行，共享 CPU；数值为单进程 Node 服务的保守估计。',
    scenarios,
    loginBurst: burst,
  };

  const header = ['场景', '并发', '总请求', 'RPS', 'P50(ms)', 'P95(ms)', 'P99(ms)', '错误率', 'RSS(MB)', 'CPU%'];
  const rows = scenarios.map((s) => [
    s.name, s.concurrency, s.total, s.rps, s.p50, s.p95, s.p99, `${s.errorRate}%`,
    `${s.rssBeforeMB}→${s.rssAfterMB}`, s.cpuPercent ?? '-',
  ]);
  rows.push([
    burst.name, burst.concurrency, burst.total, burst.rps, burst.p50, burst.p95, burst.p99,
    `${burst.errors} 失败${burst.rateLimited ? ` / ${burst.rateLimited} 限流` : ''}`, `${burst.rssBeforeMB}→${burst.rssAfterMB}`, burst.cpuPercent ?? '-',
  ]);
  console.log('\n========== 压测结果 ==========');
  console.log(header.join('\t'));
  for (const row of rows) console.log(row.join('\t'));
  console.log(`登录突发：并发 ${burst.concurrency}，总耗时 ${burst.wallMs}ms，成功 ${burst.ok}/${burst.total}，`
    + `期间 /healthz 探针 ${burst.probeCount} 次，P95 ${burst.probeP95}ms，最大 ${burst.probeMax}ms`);

  if (OPT.out) {
    const outPath = path.resolve(process.cwd(), OPT.out);
    fs.writeFileSync(outPath, JSON.stringify(result, null, 2), 'utf8');
    console.log(`\n结果已写入：${outPath}`);
  }
  console.log('\n=== JSON ===');
  console.log(JSON.stringify(result, null, 2));
}

main().then(async () => {
  await cleanup();
  process.exit(exitCode);
}).catch(async (err) => {
  console.error('压测执行失败:', err && err.stack ? err.stack : err);
  exitCode = 1;
  await cleanup();
  process.exit(1);
});

async function cleanup() {
  try { if (serverProc && !serverProc.killed) serverProc.kill('SIGTERM'); } catch { /* ignore */ }
  try { if (upstream) upstream.close(); } catch { /* ignore */ }
  await sleep(150);
  for (const suffix of ['', '-wal', '-shm']) {
    try { if (fs.existsSync(DB_PATH + suffix)) fs.unlinkSync(DB_PATH + suffix); } catch { /* ignore */ }
  }
}
