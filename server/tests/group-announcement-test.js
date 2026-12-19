'use strict';
/**
 * 回归测试：账号分组多层嵌套 + 分组继承授权 + 公告逐条管理
 * 独立端口（18191）+ 临时数据库 + 模拟上游（18192），不污染运行实例。
 * 运行：node tests/group-announcement-test.js
 */
const { spawn } = require('node:child_process');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const PORT = 18191;
const TARGET_PORT = 18192;
const BASE = 'http://127.0.0.1:' + PORT;
const DB_PATH = path.join(os.tmpdir(), 'zt-ga-' + process.pid + '.db');

const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok: Boolean(ok) });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`);
}
let adminCookie = '';
let userCookie = '';
async function request(method, url, body, opts = {}) {
  const headers = { ...(opts.headers || {}) };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const cookie = opts.cookie !== undefined ? opts.cookie : adminCookie;
  if (cookie) headers.Cookie = cookie;
  const r = await fetch(url.startsWith('http') ? url : BASE + url, {
    method, headers, body: body !== undefined ? JSON.stringify(body) : undefined, redirect: 'manual',
  });
  const sc = r.headers.get('set-cookie');
  if (sc && opts.captureCookie !== false && url.includes('/api/login')) {
    const val = sc.split(';')[0];
    if (opts.cookieTarget === 'user') userCookie = val; else adminCookie = val;
  }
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

// 模拟上游应用
const target = http.createServer((req, res) => {
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end('<!DOCTYPE html><html><body>UPSTREAM-OK</body></html>');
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
  sdb.prepare("UPDATE users SET must_change_password = 0 WHERE username = 'admin'").run();
  sdb.close();

  let r = await api('POST', '/login', { username: 'admin', password: 'Admin@123456' });
  check('管理员登录', r.status === 200 && adminCookie.includes('zt_session='));

  // ---------- 夹具：应用、测试账号 ----------
  r = await api('POST', '/admin/apps', {
    name: '分组测试应用A',
    targetUrl: `http://127.0.0.1:${TARGET_PORT}`,
    enabled: true,
  });
  const appA = r.data.id;
  check('创建测试应用A', r.status === 200 && !!appA);

  r = await api('POST', '/admin/apps', {
    name: '分组测试应用B',
    targetUrl: `http://127.0.0.1:${TARGET_PORT}`,
    enabled: true,
  });
  const appB = r.data.id;

  r = await api('POST', '/admin/users', { username: 'guser', password: 'Zt@Test2026!', realName: '分组用户' });
  const uid = r.data.id;
  check('创建测试账号', r.status === 200 && !!uid);

  // 登录拿普通用户会话
  r = await api('POST', '/login', { username: 'guser', password: 'Zt@Test2026!' }, { cookie: '', cookieTarget: 'user' });
  check('普通账号登录', r.status === 200 && userCookie.startsWith('zt_session=') && userCookie !== adminCookie);

  // 初始无权限
  r = await request('GET', `${BASE}/p/${appA}/`, undefined, { cookie: userCookie });
  check('未授权时访问应用被 403 拦截', r.status === 403, `status=${r.status}`);

  // ---------- 多层嵌套分组：集团 → 单位 → 部门 → 科室 ----------
  r = await api('POST', '/admin/groups', { name: '集团', sortOrder: 1 });
  const gRoot = r.data.id;
  check('创建顶层分组', r.status === 200 && !!gRoot);

  r = await api('POST', '/admin/groups', { name: '单位', parentId: gRoot });
  const gUnit = r.data.id;
  r = await api('POST', '/admin/groups', { name: '部门', parentId: gUnit });
  const gDept = r.data.id;
  r = await api('POST', '/admin/groups', { name: '科室', parentId: gDept });
  const gSect = r.data.id;
  check('创建 4 层嵌套分组', r.status === 200 && gRoot && gUnit && gDept && gSect);

  r = await api('POST', '/admin/groups', { name: '坏分组', parentId: 99999 });
  check('上级分组不存在时拒绝创建', r.status === 400, r.data?.error || '');

  r = await api('PUT', `/admin/groups/${gRoot}`, { parentId: gSect });
  check('禁止把分组移动到其下级（防环）', r.status === 400, r.data?.error || '');

  r = await api('DELETE', `/admin/groups/${gDept}`);
  check('含下级分组时拒绝删除', r.status === 400, r.data?.error || '');

  r = await api('GET', '/admin/groups');
  const gRow = r.data.groups.find((g) => g.id === gSect);
  check('分组接口回显父子关系', r.status === 200 && gRow && gRow.parentId === gDept && gRow.memberCount === 0);

  // ---------- 成员与分组授权 ----------
  r = await api('PUT', `/admin/users/${uid}`, { groupIds: [gSect] });
  check('把账号加入叶子分组（科室）', r.status === 200);

  r = await api('GET', '/admin/users');
  const userRow = r.data.users.find((u) => u.id === uid);
  check('账号列表回显所属分组', userRow && Array.isArray(userRow.groups) && userRow.groups.some((g) => g.id === gSect));

  // 给顶层「集团」授权应用 A，叶子分组成员应沿 4 层向上继承
  r = await api('PUT', `/admin/groups/${gRoot}/apps`, { appIds: [appA] });
  check('顶层分组授权应用 A', r.status === 200 && r.data.count === 1);

  r = await api('GET', '/my/apps', undefined, { cookie: userCookie });
  check('叶子成员经上级分组继承可见应用 A',
    r.status === 200 && r.data.apps.some((a) => a.id === appA),
    JSON.stringify(r.data.apps.map((a) => a.id)));

  r = await request('GET', `${BASE}/p/${appA}/`, undefined, { cookie: userCookie });
  check('经分组继承授权可代理访问应用 A', r.status === 200 && r.text.includes('UPSTREAM-OK'), `status=${r.status}`);

  // 应用侧回显
  r = await api('GET', `/admin/apps/${appA}/groups`);
  const grantRow = r.data.groups.find((g) => g.id === gRoot);
  const leafRow = r.data.groups.find((g) => g.id === gSect);
  check('应用侧回显分组授权（上级 granted、叶子未直授）',
    grantRow && grantRow.granted === true && leafRow && leafRow.granted === false && grantRow.memberCount === 0);

  r = await api('GET', `/admin/apps/${appA}/users`);
  const viaRow = r.data.users.find((u) => u.id === uid);
  check('应用侧回显账号经分组继承', viaRow && viaRow.viaGroup === true && viaRow.granted === false);

  r = await api('GET', `/admin/users/${uid}/apps`);
  const acctRow = r.data.apps.find((a) => a.id === appA);
  check('账号侧回显经分组继承', acctRow && acctRow.viaGroup === true && acctRow.granted === false);

  r = await api('GET', '/admin/apps');
  const appRow = r.data.apps.find((a) => a.id === appA);
  check('应用列表带分组授权数量', appRow && appRow.group_count === 1, `group_count=${appRow?.group_count}`);

  // ---------- 分组授权取消 / 移出成员 ----------
  r = await api('PUT', `/admin/groups/${gRoot}/apps`, { appIds: [] });
  r = await request('GET', `${BASE}/p/${appA}/`, undefined, { cookie: userCookie });
  check('取消分组授权后访问被 403 拦截', r.status === 403, `status=${r.status}`);

  // 应用维度授权：给应用 B 授权到「单位」（中间层，叶子仍需向上继承）
  r = await api('PUT', `/admin/apps/${appB}/groups`, { groupIds: [gUnit] });
  check('应用侧给中间层分组授权应用 B', r.status === 200);
  r = await api('GET', `/admin/apps/${appB}/groups`);
  const unitRow = r.data.groups.find((g) => g.id === gUnit);
  check('应用侧分组勾选状态回显', unitRow && unitRow.granted === true);
  r = await api('GET', '/my/apps', undefined, { cookie: userCookie });
  check('叶子成员经中间层分组继承可见应用 B', r.data.apps.some((a) => a.id === appB));

  // 移出成员后立即失效
  r = await api('PUT', `/admin/groups/${gSect}/members`, { userIds: [] });
  check('清空分组成员', r.status === 200 && r.data.count === 0);
  r = await api('GET', '/my/apps', undefined, { cookie: userCookie });
  check('移出分组后不再可见应用 B', !r.data.apps.some((a) => a.id === appB));

  // ---------- 权限并集：角色授权 + 账号直接授权 + 分组授权 ----------
  r = await api('POST', '/admin/roles', { name: '分组回归角色' });
  const roleId = r.data.id;
  await api('PUT', `/admin/roles/${roleId}/apps`, { appIds: [appA] });
  r = await api('PUT', `/admin/users/${uid}`, { roleIds: [roleId], groupIds: [gSect] });
  check('角色授权与分组授权同时存在', r.status === 200);

  r = await api('GET', `/admin/users/${uid}/apps`);
  const roleApp = r.data.apps.find((a) => a.id === appA);
  const grpApp = r.data.apps.find((a) => a.id === appB);
  check('账号侧同时标记 viaRole 与 viaGroup',
    roleApp && roleApp.viaRole === true && grpApp && grpApp.viaGroup === true,
    `roleApp=${JSON.stringify(roleApp)} grpApp=${JSON.stringify(grpApp)}`);

  r = await request('GET', `${BASE}/p/${appA}/`, undefined, { cookie: userCookie });
  check('角色授权应用 A 可访问', r.status === 200);
  r = await request('GET', `${BASE}/p/${appB}/`, undefined, { cookie: userCookie });
  check('分组授权应用 B 可访问', r.status === 200);

  // 直接授权叠加
  r = await api('PUT', `/admin/users/${uid}/apps`, { appIds: [appB] });
  r = await api('GET', `/admin/users/${uid}/apps`);
  const directApp = r.data.apps.find((a) => a.id === appB);
  check('账号直接授权与分组继承并存', directApp && directApp.granted === true && directApp.viaGroup === true);

  // ---------- 公告逐条管理 ----------
  // 清理系统内置示例公告，保证断言只针对本例创建的条目
  r = await api('GET', '/admin/announcements');
  for (const row of r.data.announcements || []) await api('DELETE', `/admin/announcements/${row.id}`);

  // 夹具：旧版 notice_items 仍存在，用于验证删除全部公告后的接口行为
  const wdb = new DatabaseSync(DB_PATH);
  wdb.prepare("UPDATE settings SET value='旧版公告文本' WHERE key='notice_items'").run();
  wdb.close();

  r = await api('POST', '/admin/announcements', { title: '普通公告', content: '正文一', published: true });
  const aId = r.data.id;
  r = await api('POST', '/admin/announcements', { title: '置顶公告', content: '正文二', published: true, pinned: true });
  const bId = r.data.id;
  r = await api('POST', '/admin/announcements', { title: '草稿公告', content: '正文三', published: false });
  const cId = r.data.id;
  check('逐条创建公告（普通/置顶/草稿）', aId && bId && cId);

  r = await api('POST', '/admin/announcements', { title: '缺正文', content: '' });
  check('公告标题与正文必填校验', r.status === 400);

  r = await request('GET', '/api/session', undefined, { cookie: '' });
  const pub = r.data.announcements || [];
  check('会话接口下发已发布公告且置顶优先、草稿不下发',
    pub.length === 2 && pub[0].id === bId && pub[0].pinned === 1 && pub[1].id === aId
      && pub.every((x) => x.id !== cId && x.title && x.content),
    JSON.stringify(pub.map((x) => [x.id, x.pinned])));

  // 置顶 / 取消置顶
  r = await api('PUT', `/admin/announcements/${aId}/pin`);
  check('逐条置顶接口切换 pinned', r.status === 200 && r.data.pinned === 1);
  r = await request('GET', '/api/session', undefined, { cookie: '' });
  const pinnedList = r.data.announcements.filter((x) => x.pinned === 1).map((x) => x.id);
  check('多条置顶均排在未置顶之前', pinnedList.includes(aId) && pinnedList.includes(bId) && r.data.announcements[0].pinned === 1);

  // 编辑：带 pinned 取消置顶并更新标题正文
  r = await api('PUT', `/admin/announcements/${aId}`, { title: '普通公告（改）', content: '正文一改', pinned: false, published: true });
  r = await api('GET', '/admin/announcements');
  const edited = r.data.announcements.find((x) => x.id === aId);
  check('编辑公告可保存置顶与标题正文', edited && edited.pinned === 0 && edited.title === '普通公告（改）');
  r = await request('GET', '/api/session', undefined, { cookie: '' });
  check('取消置顶后回到普通排序', r.data.announcements[r.data.announcements.length - 1].id === aId);

  // 编辑：不传 pinned 时保留原值
  r = await api('PUT', `/admin/announcements/${bId}`, { title: '置顶公告（改）', content: '正文二改', published: true });
  r = await api('GET', '/admin/announcements');
  const keepPin = r.data.announcements.find((x) => x.id === bId);
  check('编辑未传 pinned 时保留原置顶状态', keepPin && keepPin.pinned === 1);

  // 逐条删除
  r = await api('DELETE', `/admin/announcements/${bId}`);
  check('逐条删除公告', r.status === 200);
  r = await request('GET', '/api/session', undefined, { cookie: '' });
  check('删除后公告不再下发', r.data.announcements.every((x) => x.id !== bId));

  // 编辑草稿为已发布
  r = await api('PUT', `/admin/announcements/${cId}`, { title: '草稿转发布', content: '正文三改', published: true });
  r = await request('GET', '/api/session', undefined, { cookie: '' });
  check('草稿改为发布后可见', r.data.announcements.some((x) => x.id === cId && x.title === '草稿转发布'));

  // 删除全部公告：announcements 为空数组（门户据此不回落旧 notice_items）
  await api('DELETE', `/admin/announcements/${aId}`);
  await api('DELETE', `/admin/announcements/${cId}`);
  r = await request('GET', '/api/session', undefined, { cookie: '' });
  check('删除全部公告后下发空数组（保留旧设置字段但不再作为公告）',
    Array.isArray(r.data.announcements) && r.data.announcements.length === 0 && r.data.settings.noticeItems === '旧版公告文本',
    JSON.stringify(r.data.announcements));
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
