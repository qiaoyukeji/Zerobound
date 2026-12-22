'use strict';

/**
 * 异常流量与限流护栏压力测试（独立端口 + 临时数据库 + 模拟上游，不污染运行实例）
 * ------------------------------------------------------------------
 * 目的：验证攻击/突发流量下的系统稳定性与安全护栏是否按设计生效：
 *   1. 匿名回调路径洪泛（同一 IP 150 并发）→ 120 次/分钟后 429，其余正常转发
 *   2. 跨域预检洪泛（同一 IP 300 并发）→ 240 次/分钟后 429
 *   3. 登录接口洪泛（同一 IP 120 并发错误密码）→ 60 次/分钟后 429；
 *      同时持续探测 /healthz，验证 scrypt 校验不阻塞事件循环（探针不被拖垮）
 *   4. 超大请求体（1.2MB / 2MB）→ 413/400 且服务保持健康
 *   5. 不存在应用 404 洪泛（600 请求 / 40 并发）→ 全部受控 404、无 5xx
 *
 * 用法（仓库根目录）：node scripts/stress-guards.js [--out docs/testing/stress-result.json]
 */

const { spawn } = require('node:child_process');
const fs = require('node:fs');
const http = require('node:http');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const ROOT_DIR = path.join(__dirname, '..');
const SERVER_DIR = path.join(ROOT_DIR, 'server');
const DB_PATH = path.join(os.tmpdir(), `zt-stress-${process.pid}.db`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const round = (n, d = 1) => Number(Number(n).toFixed(d));

function argStr(name, fallback = '') {
  const idx = process.argv.indexOf(`--${name}`);
  return idx !== -1 && process.argv[idx + 1] ? process.argv[idx + 1] : fallback;
}
const OUT = argStr('out', '');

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

function latSummary(latencies) {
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

function timedRequest(agent, { port, method = 'GET', reqPath = '/', headers = {}, body = null, timeout = 20000 }) {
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
      res.on('data', (c) => { if (sample.length < 200) sample += c.toString('utf8').slice(0, 200); });
      res.on('end', () => done({ status: res.statusCode, sample }));
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', (err) => done({ status: 0, error: err.message, sample: '' }));
    if (body !== null) req.write(body);
    req.end();
  });
}

async function flood(port, { name, total, concurrency, makeReq }) {
  const agent = new http.Agent({ keepAlive: true, maxSockets: concurrency });
  const statusCounts = {};
  const latencies = [];
  const errors = [];
  let next = 0;
  const startedAt = Date.now();
  async function worker() {
    for (;;) {
      const i = next;
      next += 1;
      if (i >= total) return;
      const r = await timedRequest(agent, { port, ...makeReq(i) });
      latencies.push(r.ms);
      if (r.status === 0) { statusCounts['ERR'] = (statusCounts['ERR'] || 0) + 1; errors.push(r.error || 'error'); }
      else statusCounts[r.status] = (statusCounts[r.status] || 0) + 1;
    }
  }
  await Promise.all(Array.from({ length: concurrency }, () => worker()));
  const elapsedSec = (Date.now() - startedAt) / 1000;
  agent.destroy();
  return {
    name, total, concurrency,
    elapsedSec: round(elapsedSec, 2),
    rps: round(total / elapsedSec),
    statusCounts,
    errors: errors.length,
    errorSamples: errors.slice(0, 3),
    ...latSummary(latencies),
  };
}

async function api(port, method, p, body, cookie) {
  const headers = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (cookie) headers.Cookie = cookie;
  const r = await fetch(`http://127.0.0.1:${port}/api${p}`, {
    method, headers, body: body !== undefined ? JSON.stringify(body) : undefined, redirect: 'manual',
  });
  const text = await r.text();
  let data; try { data = JSON.parse(text); } catch { data = text; }
  return { status: r.status, data, setCookie: r.headers.get('set-cookie') || '' };
}

let serverProc = null;
let upstream = null;

async function main() {
  const port = await freePort();
  const targetPort = await freePort();
  upstream = http.createServer((req, res) => {
    if (req.method === 'OPTIONS') { res.writeHead(204, { 'Access-Control-Allow-Origin': 'https://stress.test' }); return res.end(); }
    res.writeHead(200, { 'Content-Type': 'text/plain' });
    return res.end('UPSTREAM-OK ' + req.url);
  });
  await new Promise((r) => upstream.listen(targetPort, '127.0.0.1', r));

  serverProc = spawn(process.execPath, ['src/index.js'], {
    cwd: SERVER_DIR,
    env: { ...process.env, PORT: String(port), HOST: '127.0.0.1', DB_PATH, CAPTCHA_MINUTES: '5', FILE_LOG_ENABLED: '0', LOG_LEVEL: 'error' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let srvLog = '';
  serverProc.stdout.on('data', (d) => { srvLog = (srvLog + d.toString()).slice(-4000); });
  serverProc.stderr.on('data', (d) => { srvLog = (srvLog + d.toString()).slice(-4000); });

  let ready = false;
  for (let i = 0; i < 100 && !ready; i += 1) {
    try { ready = (await fetch(`http://127.0.0.1:${port}/healthz`)).ok; } catch { /* retry */ }
    if (!ready) await sleep(100);
  }
  if (!ready) throw new Error('服务启动失败:\n' + srvLog);

  const db = new DatabaseSync(DB_PATH);
  db.prepare("UPDATE settings SET value = '0' WHERE key = 'captcha_enabled'").run();
  db.prepare('UPDATE users SET must_change_password = 0 WHERE username = ?').run('admin');

  const adminLogin = await api(port, 'POST', '/login', { username: 'admin', password: 'Admin@123456' });
  const adminCookie = adminLogin.setCookie.split(';')[0];
  if (adminLogin.status !== 200 || !adminCookie.startsWith('zt_session=')) throw new Error('管理员登录失败');
  const appRes = await api(port, 'POST', '/admin/apps', {
    name: 'stress-dom-app', targetUrl: `http://127.0.0.1:${targetPort}`, domains: 'stress.test',
    bypassPaths: [{ path: '/cb/*', methods: ['GET', 'POST'], note: '压测回调' }],
  }, adminCookie);
  if (appRes.status !== 200) throw new Error('创建应用失败: ' + JSON.stringify(appRes.data));

  const host = (domain) => ({ Host: domain });
  const results = {};

  // 0) 超大请求体（放在匿名回调洪泛之前，避免回调限流桶先被耗尽导致返回 429 而非 413）
  const big1 = Buffer.alloc(Math.floor(1.2 * 1024 * 1024), 0x61);
  const big2 = Buffer.alloc(2 * 1024 * 1024 + 4096, 0x61);
  const r1 = await timedRequest(false, {
    port, method: 'POST', reqPath: '/cb/big', headers: { ...host('stress.test'), 'Content-Type': 'application/octet-stream', 'Content-Length': big1.length }, body: big1,
  });
  const r2 = await timedRequest(false, {
    port, method: 'POST', reqPath: '/api/login', headers: { 'Content-Type': 'application/json', 'Content-Length': big2.length }, body: big2,
  });
  const healthAfterBig = await fetch(`http://127.0.0.1:${port}/healthz`);
  results.oversizeBodies = {
    name: '超大请求体（回调 1.2MB / 登录 2MB）',
    callbackStatus: r1.status,
    apiStatus: r2.status,
    healthAfter: healthAfterBig.status,
  };

  // 1) 匿名回调洪泛
  results.anonymousCallbackFlood = await flood(port, {
    name: '匿名回调洪泛（同一 IP 150 并发请求 /cb/x）',
    total: 150, concurrency: 30,
    makeReq: () => ({ reqPath: '/cb/x', headers: host('stress.test') }),
  });

  // 2) 跨域预检洪泛
  results.preflightFlood = await flood(port, {
    name: '跨域预检洪泛（同一 IP 300 并发 OPTIONS）',
    total: 300, concurrency: 30,
    makeReq: () => ({ method: 'OPTIONS', reqPath: '/api/x', headers: host('stress.test') }),
  });

  // 3) 登录洪泛 + 健康探针
  const probeLat = [];
  let probing = true;
  const probeAgent = new http.Agent({ keepAlive: true, maxSockets: 1 });
  const probeLoop = (async () => {
    while (probing) {
      const r = await timedRequest(probeAgent, { port, reqPath: '/healthz' });
      probeLat.push(r.ms);
      await sleep(20);
    }
  })();
  const badLoginBody = Buffer.from(JSON.stringify({ username: 'stress_no_user', password: 'Wrong@Pass1' }));
  results.loginFlood = await flood(port, {
    name: '登录接口洪泛（同一 IP 120 并发错误密码）',
    total: 120, concurrency: 30,
    makeReq: () => ({
      method: 'POST', reqPath: '/api/login',
      headers: { 'Content-Type': 'application/json', 'Content-Length': badLoginBody.length },
      body: badLoginBody,
    }),
  });
  probing = false;
  await probeLoop;
  probeAgent.destroy();
  results.loginFlood.healthProbe = { count: probeLat.length, ...latSummary(probeLat) };

  // 4) 不存在应用 404 洪泛
  results.notFoundFlood = await flood(port, {
    name: '不存在应用 404 洪泛（600 请求 / 40 并发）',
    total: 600, concurrency: 40,
    makeReq: () => ({ reqPath: '/p/999999/x' }),
  });

  // 汇总
  const summary = [];
  const add = (key, expect) => {
    const s = results[key];
    if (s.statusCounts) {
      summary.push({
        scenario: s.name, total: s.total, rps: s.rps,
        statuses: JSON.stringify(s.statusCounts),
        p95: s.p95, errors: s.errors, expect,
      });
    }
  };
  add('anonymousCallbackFlood', '200≈120 后 429');
  add('preflightFlood', '204≈240 后 429');
  add('loginFlood', '401≈59 后 429');
  add('notFoundFlood', '全部 404');

  console.log('========== 护栏压力测试结果 ==========');
  for (const row of summary) {
    console.log(`${row.scenario}\n  请求=${row.total} RPS=${row.rps} 状态分布=${row.statuses} P95=${row.p95}ms 异常=${row.errors}（预期：${row.expect}）`);
  }
  console.log(`登录洪泛期间 /healthz 探针：${JSON.stringify(results.loginFlood.healthProbe)}`);
  console.log(`超大请求体：回调 ${results.oversizeBodies.callbackStatus} / 登录接口 ${results.oversizeBodies.apiStatus} / 之后健康检查 ${results.oversizeBodies.healthAfter}`);

  const out = {
    generatedAt: new Date().toISOString(),
    environment: {
      platform: `${process.platform} ${process.arch}`, node: process.version,
      cpu: os.cpus()[0]?.model || 'unknown', cpuCores: os.cpus().length,
      totalMemGB: round(os.totalmem() / 1073741824, 1),
    },
    note: '客户端与服务端同机运行；状态分布中的 429 为限流护栏按设计生效，非服务故障。',
    results,
  };
  if (OUT) {
    const outPath = path.resolve(process.cwd(), OUT);
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, JSON.stringify(out, null, 2), 'utf8');
    console.log(`\n结果已写入：${outPath}`);
  }
  db.close();

  // 判定：限流/受控状态符合预期，无连接错误、无 5xx
  const failures = [];
  for (const key of ['anonymousCallbackFlood', 'preflightFlood', 'loginFlood', 'notFoundFlood']) {
    const s = results[key];
    if (s.errors > 0) failures.push(`${key}: 连接错误 ${s.errors}`);
    for (const st of Object.keys(s.statusCounts)) {
      if (Number(st) >= 500) failures.push(`${key}: 出现 ${st}`);
    }
  }
  if (!(results.anonymousCallbackFlood.statusCounts['429'] > 0)) failures.push('匿名回调洪泛未触发 429');
  if (!(results.preflightFlood.statusCounts['429'] > 0)) failures.push('预检洪泛未触发 429');
  if (!(results.loginFlood.statusCounts['429'] > 0)) failures.push('登录洪泛未触发 429');
  if (results.oversizeBodies.callbackStatus !== 413) failures.push(`回调超大请求体返回 ${results.oversizeBodies.callbackStatus}`);
  if (![400, 413].includes(results.oversizeBodies.apiStatus)) failures.push(`登录接口超大请求体返回 ${results.oversizeBodies.apiStatus}`);
  if (results.oversizeBodies.healthAfter !== 200) failures.push('超大请求体后服务不健康');
  if (failures.length) {
    console.log('\n护栏压测断言失败：\n  - ' + failures.join('\n  - '));
    process.exitCode = 1;
  } else {
    console.log('\n护栏压测断言：全部符合预期');
  }
}

main().catch((err) => {
  console.error('护栏压测异常:', err && err.stack ? err.stack : err);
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
