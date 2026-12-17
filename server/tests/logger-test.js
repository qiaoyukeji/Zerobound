'use strict';
/** 分级日志与文件日志回归测试：cd server && node tests/logger-test.js */
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const PORT = 18141;
const BASE = 'http://127.0.0.1:' + PORT;
const DB_PATH = path.join(os.tmpdir(), 'zt-logger-' + process.pid + '.db');
const LOG_DIR = path.join(os.tmpdir(), 'zt-logger-logs-' + process.pid);
const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok: Boolean(ok) });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`);
}
const waitMs = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitHealth() {
  for (let i = 0; i < 80; i += 1) {
    try { const r = await fetch(BASE + '/healthz'); if (r.ok) return true; } catch { /* retry */ }
    await waitMs(100);
  }
  return false;
}
let cookie = '';
async function api(method, urlPath, body, options = {}) {
  const headers = { ...(options.headers || {}) };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (options.cookie !== undefined) headers.Cookie = options.cookie;
  else if (cookie) headers.Cookie = cookie;
  const r = await fetch(BASE + '/api' + urlPath, {
    method, headers, body: body === undefined ? undefined : JSON.stringify(body), redirect: 'manual',
  });
  const sc = r.headers.get('set-cookie');
  if (sc && urlPath === '/login') cookie = sc.split(';')[0];
  const text = await r.text();
  let data; try { data = JSON.parse(text); } catch { data = text; }
  return { status: r.status, data, text, headers: r.headers };
}

let proc;
async function main() {
  fs.mkdirSync(LOG_DIR, { recursive: true });
  proc = spawn(process.execPath, ['src/index.js'], {
    cwd: path.join(__dirname, '..'),
    env: {
      ...process.env, PORT: String(PORT), HOST: '127.0.0.1', DB_PATH: DB_PATH,
      LOG_DIR, LOG_LEVEL: 'debug',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  if (!(await waitHealth())) throw new Error('server not ready');
  const sdb = new DatabaseSync(DB_PATH);
  sdb.prepare("UPDATE settings SET value='0' WHERE key='captcha_enabled'").run();
  // 测试夹具：跳过默认管理员首次登录强制改密
  sdb.prepare("UPDATE users SET must_change_password = 0 WHERE username = 'admin'").run();
  sdb.close();

  let r = await api('POST', '/login', { username: 'admin', password: 'Admin@123456' });
  check('管理员登录成功', r.status === 200);

  r = await api('GET', '/admin/settings');
  check('设置接口暴露运行日志配置',
    r.data?.settings?.logLevel === 'info' && r.data?.settings?.fileLogEnabled === '0',
    JSON.stringify({ level: r.data?.settings?.logLevel, file: r.data?.settings?.fileLogEnabled }));

  // 开启文件日志：保存动作本身会写入一条 settings 级别的 INFO 日志
  r = await api('PUT', '/admin/settings', { fileLogEnabled: 1 });
  check('开启文件日志成功', r.status === 200);

  const files = fs.readdirSync(LOG_DIR).filter((f) => f.startsWith('portal-') && f.endsWith('.log'));
  check('运行日志文件已生成', files.length === 1, files.join(','));
  const content = fs.readFileSync(path.join(LOG_DIR, files[0]), 'utf8');
  check('文件包含结构化分级日志', /INFO\s+\[settings\]/.test(content), content.slice(0, 200));

  r = await api('GET', '/admin/logs/runtime?limit=100');
  check('管理接口可读运行日志', r.status === 200 && Array.isArray(r.data.logs) && r.data.logs.length > 0,
    `count=${r.data.logs?.length}`);
  check('运行日志包含模块字段', r.data.logs?.some((x) => x.scope === 'settings' && x.level === 'info'));

  r = await api('GET', '/admin/logs/runtime?level=error&limit=100');
  check('按级别过滤生效', r.status === 200 && (r.data.logs || []).every((x) => x.level === 'error'));

  r = await fetch(BASE + '/api/admin/logs/runtime?format=text&limit=50', {
    headers: { Cookie: cookie },
  });
  const text = await r.text();
  check('运行日志可下载为纯文本', r.status === 200 && /\[settings\]/.test(text), text.slice(0, 120));

  r = await api('DELETE', '/admin/logs/runtime');
  check('清空运行日志接口成功', r.status === 200 && r.data.cleared === true);
  r = await api('GET', '/admin/logs/runtime?limit=50');
  check('清空后运行日志为空', r.status === 200 && (r.data.logs || []).length === 0,
    `count=${r.data.logs?.length}`);

  // 关闭文件日志，避免后续测试残留文件
  await api('PUT', '/admin/settings', { fileLogEnabled: 0, logLevel: 'info' });
}

main().then(() => {
  const passed = results.filter((x) => x.ok).length;
  console.log(`\n结果: ${passed}/${results.length} 通过`);
  if (proc) proc.kill();
  try { fs.unlinkSync(DB_PATH); fs.unlinkSync(DB_PATH + '-shm'); fs.unlinkSync(DB_PATH + '-wal'); } catch { /* ignore */ }
  try { fs.rmSync(LOG_DIR, { recursive: true, force: true }); } catch { /* ignore */ }
  process.exit(passed === results.length ? 0 : 1);
}).catch((err) => {
  console.error('测试执行失败:', err);
  if (proc) proc.kill();
  process.exit(1);
});
