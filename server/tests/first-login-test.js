'use strict';

/**
 * 首次登录强制改密回归测试（独立端口 + 临时数据库）
 * 覆盖：
 *   1) 默认管理员仍使用初始密码时，/api/login-hint 下发默认账号密码提示
 *   2) 初始管理员登录返回 mustChangePassword，受限会话除修改密码外接口一律 403
 *   3) 首次改密不要求当前密码（仅提交 newPassword）；弱密码 / 与原密码相同被拒绝；合规新密码修改成功后解除限制
 *   4) 改密后登录提示自动隐藏、旧密码失效、新密码可正常登录
 *   5) 管理员重置密码后，该用户下次登录同样被强制改密
 *   6) 管理员新建的账号不强制首次改密
 *   7) 个人中心主动改密（非强制场景）仍必须校验当前密码
 * 运行：cd server && node tests/first-login-test.js
 */
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const PORT = 18181;
const BASE = 'http://127.0.0.1:' + PORT;
const DB_PATH = path.join(os.tmpdir(), 'zt-first-login-' + process.pid + '.db');

const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok: Boolean(ok) });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function req(urlPath, { method = 'GET', cookie, body } = {}) {
  const headers = {};
  if (cookie) headers.Cookie = cookie;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(BASE + urlPath, {
    method, headers, body: body === undefined ? undefined : JSON.stringify(body),
  });
  const setCookie = res.headers.get('set-cookie') || '';
  const text = await res.text();
  let data;
  try { data = JSON.parse(text); } catch { data = { text }; }
  return { status: res.status, data, cookie: setCookie.split(';')[0] };
}

let proc = null;
async function main() {
  proc = spawn(process.execPath, ['src/index.js'], {
    cwd: path.join(__dirname, '..'),
    env: {
      ...process.env, PORT: String(PORT), HOST: '127.0.0.1', DB_PATH,
      INIT_ADMIN_PASS: '', CAPTCHA_MINUTES: '5',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  proc.stdout.on('data', () => {});
  proc.stderr.on('data', () => {});

  let ready = false;
  for (let i = 0; i < 80 && !ready; i += 1) {
    try { ready = (await fetch(BASE + '/healthz')).ok; } catch { /* retry */ }
    if (!ready) await wait(150);
  }
  if (!ready) throw new Error('服务未启动');

  const { DatabaseSync } = require('node:sqlite');
  const db = new DatabaseSync(DB_PATH);
  db.prepare("UPDATE settings SET value = '0' WHERE key = 'captcha_enabled'").run();
  db.close();

  // 1) 登录页提示：初始状态应展示默认管理员账号密码
  let r = await req('/api/login-hint');
  check('初始状态下发默认管理员提示',
    r.status === 200 && r.data.defaultAdmin?.username === 'admin' && r.data.defaultAdmin?.password === 'Admin@123456',
    JSON.stringify(r.data));

  // 2) 默认管理员登录：返回 mustChangePassword，且其它接口被拦截
  const firstLogin = await req('/api/login', { method: 'POST', body: { username: 'admin', password: 'Admin@123456' } });
  const firstCookie = firstLogin.cookie;
  check('默认管理员登录成功并标记待改密',
    firstLogin.status === 200 && firstLogin.data.user?.mustChangePassword === true && firstCookie.startsWith('zt_session='),
    JSON.stringify(firstLogin.data));

  r = await req('/api/admin/overview', { cookie: firstCookie });
  check('待改密会话访问管理后台被 403 拦截', r.status === 403 && String(r.data.error || '').includes('初始密码'), `HTTP ${r.status} ${r.data.error || ''}`);
  r = await req('/api/my/apps', { cookie: firstCookie });
  check('待改密会话访问业务接口被 403 拦截', r.status === 403, `HTTP ${r.status}`);
  r = await req('/api/my/mfa', { cookie: firstCookie });
  check('待改密会话访问 MFA 自助接口被 403 拦截', r.status === 403, `HTTP ${r.status}`);
  r = await req('/api/session', { cookie: firstCookie });
  check('session 返回 mustChangePassword=true', r.status === 200 && r.data.user?.mustChangePassword === true);

  // 3) 改密校验与成功改密：首次改密不要求输入当前密码，只需提交新密码
  r = await req('/api/my/password', { method: 'POST', cookie: firstCookie, body: { newPassword: 'simpleonly' } });
  check('弱密码被拒绝', r.status === 400, r.data.error || '');
  r = await req('/api/my/password', { method: 'POST', cookie: firstCookie, body: {} });
  check('缺少新密码被拒绝', r.status === 400, r.data.error || '');
  r = await req('/api/my/password', { method: 'POST', cookie: firstCookie, body: { newPassword: 'Admin@123456' } });
  check('新旧密码相同被拒绝', r.status === 400 && String(r.data.error || '').includes('不能与原密码相同'), r.data.error || '');
  r = await req('/api/my/password', { method: 'POST', cookie: firstCookie, body: { newPassword: 'First@Pass2026' } });
  check('首次改密无需当前密码即可成功', r.status === 200, JSON.stringify(r.data));

  // 4) 改密后限制解除、提示隐藏、旧密码失效
  r = await req('/api/admin/overview', { cookie: firstCookie });
  check('改密后管理后台恢复访问', r.status === 200 && r.data.ok === true, `HTTP ${r.status}`);
  r = await req('/api/session', { cookie: firstCookie });
  check('改密后 session 标记清除', r.data.user?.mustChangePassword === false);
  r = await req('/api/login-hint');
  check('改密后登录页默认凭据提示自动隐藏', r.status === 200 && r.data.defaultAdmin === null, JSON.stringify(r.data));
  r = await req('/api/login', { method: 'POST', body: { username: 'admin', password: 'Admin@123456' } });
  check('默认旧密码无法再登录', r.status === 401, `HTTP ${r.status}`);
  const newLogin = await req('/api/login', { method: 'POST', body: { username: 'admin', password: 'First@Pass2026' } });
  check('新密码登录成功且不再强制改密',
    newLogin.status === 200 && newLogin.data.user?.mustChangePassword === false, JSON.stringify(newLogin.data));
  const adminCookie = newLogin.cookie;

  // 5) 管理员新建账号不强制首次改密；管理员重置密码后强制改密
  r = await req('/api/admin/users', { method: 'POST', cookie: adminCookie, body: { username: 'reset_target', password: 'Reset@1234', realName: '重置测试' } });
  const uid = r.data.id;
  check('新建普通账号成功', r.status === 200 && Boolean(uid), JSON.stringify(r.data));
  const uLogin1 = await req('/api/login', { method: 'POST', body: { username: 'reset_target', password: 'Reset@1234' } });
  check('新建账号登录不强制改密', uLogin1.status === 200 && uLogin1.data.user?.mustChangePassword === false, JSON.stringify(uLogin1.data));
  r = await req(`/api/admin/users/${uid}/reset-password`, { method: 'POST', cookie: adminCookie, body: { password: 'Again@12345' } });
  check('管理员重置密码成功', r.status === 200, `HTTP ${r.status}`);
  r = await req('/api/my/apps', { cookie: uLogin1.cookie });
  check('重置后旧会话失效', r.status === 401, `HTTP ${r.status}`);
  const uLogin2 = await req('/api/login', { method: 'POST', body: { username: 'reset_target', password: 'Again@12345' } });
  check('重置后登录被标记待改密', uLogin2.status === 200 && uLogin2.data.user?.mustChangePassword === true, JSON.stringify(uLogin2.data));
  r = await req('/api/my/apps', { cookie: uLogin2.cookie });
  check('重置后待改密会话访问业务接口被拦截', r.status === 403, `HTTP ${r.status}`);
  r = await req('/api/my/password', { method: 'POST', cookie: uLogin2.cookie, body: { newPassword: 'Final@123456' } });
  check('重置后完成改密成功（无需当前密码）', r.status === 200, JSON.stringify(r.data));
  r = await req('/api/my/apps', { cookie: uLogin2.cookie });
  check('改密后业务接口恢复访问', r.status === 200, `HTTP ${r.status}`);

  // 7) 个人中心主动改密（非强制场景）：仍必须校验当前密码
  r = await req('/api/my/password', { method: 'POST', cookie: uLogin2.cookie, body: { newPassword: 'Self@123456' } });
  check('主动改密缺少当前密码被拒绝', r.status === 400, r.data.error || '');
  r = await req('/api/my/password', { method: 'POST', cookie: uLogin2.cookie, body: { oldPassword: 'Wrong@123456', newPassword: 'Self@123456' } });
  check('主动改密当前密码错误被拒绝', r.status === 400, r.data.error || '');
  r = await req('/api/my/password', { method: 'POST', cookie: uLogin2.cookie, body: { oldPassword: 'Final@123456', newPassword: 'Self@123456' } });
  check('主动改密校验当前密码后成功', r.status === 200, JSON.stringify(r.data));
}

main().then(() => {
  const passed = results.filter((x) => x.ok).length;
  console.log(`\n结果：${passed}/${results.length} 通过`);
  if (proc) proc.kill();
  for (const suffix of ['', '-wal', '-shm']) {
    try { fs.unlinkSync(DB_PATH + suffix); } catch { /* ignore */ }
  }
  process.exitCode = passed === results.length ? 0 : 1;
}).catch((err) => {
  console.error('测试执行失败:', err);
  if (proc) proc.kill();
  process.exitCode = 1;
});
