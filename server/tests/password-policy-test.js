'use strict';
/** 密码复杂度策略回归测试：cd server && node tests/password-policy-test.js */
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const PORT = 18131;
const BASE = 'http://127.0.0.1:' + PORT;
const DB_PATH = path.join(os.tmpdir(), 'zt-password-policy-' + process.pid + '.db');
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
  return { status: r.status, data, text };
}

let proc;
async function main() {
  proc = spawn(process.execPath, ['src/index.js'], {
    cwd: path.join(__dirname, '..'),
    env: { ...process.env, PORT: String(PORT), HOST: '127.0.0.1', DB_PATH: DB_PATH },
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

  r = await api('GET', '/session');
  check('session 下发密码规则', r.data?.settings?.passwordRules?.minClasses === 2,
    JSON.stringify(r.data?.settings?.passwordRules));

  r = await api('POST', '/admin/users', {
    username: 'weakuser', password: 'abcdefgh', realName: '弱密码用户',
  });
  check('仅小写字母的弱密码被拒绝', r.status === 400, r.text.slice(0, 120));

  r = await api('POST', '/admin/users', {
    username: 'weakuser', password: 'weakuser@123', realName: '含账号名的密码被拒绝',
  });
  check('包含账号名的密码被拒绝', r.status === 400, r.text.slice(0, 120));

  r = await api('POST', '/admin/users', {
    username: 'gooduser', password: 'Good@1234', realName: '正常用户',
  });
  check('满足两字符类别的密码通过', r.status === 200, r.text.slice(0, 120));
  const userId = r.data.id;

  r = await api('POST', `/admin/users/${userId}/reset-password`, { password: 'simpleonly' });
  check('管理员重置密码同样受复杂度约束', r.status === 400, r.text.slice(0, 120));

  r = await api('POST', '/admin/users/import', { users: [
    { username: 'importOk', password: 'Import@123', realName: 'A' },
    { username: 'importBad', password: 'alllowercase', realName: 'B' },
  ] });
  check('批量导入逐行返回密码不合规明细',
    r.status === 200 && r.data.created === 1 && r.data.skipped === 1 && /类字符/.test(r.data.skippedDetails?.[0] || ''),
    JSON.stringify(r.data));

  // 切换为 3 类字符后验证动态生效
  r = await api('PUT', '/admin/settings', { passwordMinClasses: 3 });
  check('可设置密码字符类别要求', r.status === 200);
  r = await api('POST', '/admin/users', { username: 'twoclass', password: 'Abcdefgh' });
  check('提高要求后两类字符密码被拒绝', r.status === 400, r.text.slice(0, 120));
  r = await api('PUT', '/admin/settings', { passwordMinClasses: 2 });

  const login2 = await api('POST', '/login', { username: 'gooduser', password: 'Good@1234' }, { cookie: '' });
  check('新建用户登录成功', login2.status === 200);
  const userCookie = login2.status === 200 ? cookie : '';
  cookie = ''; // 避免影响后续使用管理员 cookie 的调用
  // 从登录响应重新捕获用户登录 cookie
  cookie = userCookie;
  r = await api('POST', '/my/password', { oldPassword: 'Good@1234', newPassword: 'onlylower' }, { cookie: userCookie });
  check('自助改密拒绝弱密码', r.status === 400, r.text.slice(0, 120));
  r = await api('POST', '/my/password', { oldPassword: 'Good@1234', newPassword: 'Better@1234' }, { cookie: userCookie });
  check('自助改密接受合规密码', r.status === 200, r.text.slice(0, 120));
}

main().then(() => {
  const passed = results.filter((x) => x.ok).length;
  console.log(`\n结果: ${passed}/${results.length} 通过`);
  if (proc) proc.kill();
  try { fs.unlinkSync(DB_PATH); fs.unlinkSync(DB_PATH + '-shm'); fs.unlinkSync(DB_PATH + '-wal'); } catch { /* ignore */ }
  process.exit(passed === results.length ? 0 : 1);
}).catch((err) => {
  console.error('测试执行失败:', err);
  if (proc) proc.kill();
  process.exit(1);
});
