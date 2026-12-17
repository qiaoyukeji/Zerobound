'use strict';

/**
 * 端到端冒烟测试：验证登录 → 授权 → 代理访问 → HTML 改写 → 审计日志
 * 运行方式：先启动 node src/index.js，再执行 node tests/smoke-test.js
 */
const http = require('node:http');
const { DatabaseSync } = require('node:sqlite');

const BASE = 'http://127.0.0.1:8080';
const PORTAL_DB = require('node:path').join(__dirname, 'data', 'portal.db');

const backend = http.createServer((req, res) => {
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end(`<!DOCTYPE html><html><head><link rel="stylesheet" href="/style.css"></head>
<body><h1>BACKEND_MARKER_OK</h1><a href="/page">go</a><img src="/logo.png"></body></html>`);
});

const checks = [];
function check(name, condition, detail = '') {
  checks.push({ name, ok: Boolean(condition), detail });
  console.log(`${condition ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
}

async function api(path, { method = 'GET', cookie, body } = {}) {
  const headers = {};
  if (cookie) headers.Cookie = cookie;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(BASE + path, {
    method, headers, body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let data;
  try { data = JSON.parse(text); } catch { data = { text }; }
  return { status: res.status, data, headers: res.headers };
}

async function main() {
  await new Promise((resolve) => backend.listen(9999, '127.0.0.1', resolve));

  // 临时关闭验证码以便自动化登录
  const db = new DatabaseSync(PORTAL_DB);
  // 清理旧测试数据，保证可重复运行
  db.prepare("DELETE FROM users WHERE username LIKE 'smoke_%'").run();
  db.prepare("DELETE FROM roles WHERE name = '测试角色'").run();
  db.prepare("DELETE FROM apps WHERE name = '测试应用'").run();
  db.prepare("UPDATE settings SET value = '0' WHERE key = 'captcha_enabled'").run();
  // 测试夹具：跳过默认管理员的首次强制改密，测试结束后恢复原状态
  const prevAdminMustChange = db.prepare("SELECT must_change_password AS v FROM users WHERE username = 'admin'").get()?.v || 0;
  db.prepare("UPDATE users SET must_change_password = 0 WHERE username = 'admin'").run();

  try {
    const health = await api('/healthz');
    check('服务健康检查', health.status === 200 && health.data.ok);

    const adminLogin = await api('/api/login', {
      method: 'POST', body: { username: 'admin', password: 'Admin@123456' },
    });
    const adminCookie = (adminLogin.headers.get('set-cookie') || '').split(';')[0];
    check('管理员登录', adminLogin.status === 200 && adminCookie.startsWith('zt_session='));

    const captcha = await api('/api/captcha');
    check('验证码接口', captcha.status === 200 && captcha.data.svg.includes('<svg'));

    const roleRes = await api('/api/admin/roles', {
      method: 'POST', cookie: adminCookie, body: { name: '测试角色', description: '冒烟测试' },
    });
    const roleId = roleRes.data.id;
    check('创建角色', Boolean(roleId), `roleId=${roleId}`);

    const appRes = await api('/api/admin/apps', {
      method: 'POST', cookie: adminCookie,
      body: { name: '测试应用', targetUrl: 'http://127.0.0.1:9999', timeoutMs: 10000 },
    });
    const appId = appRes.data.id;
    check('创建应用', Boolean(appId), `appId=${appId}`);

    await api(`/api/admin/roles/${roleId}/apps`, {
      method: 'PUT', cookie: adminCookie, body: { appIds: [appId] },
    });
    const rolesNow = await api('/api/admin/roles', { cookie: adminCookie });
    check('角色应用授权回显', rolesNow.data.roles.find((r) => r.id === roleId)?.appIds.includes(appId));

    await api('/api/admin/users', {
      method: 'POST', cookie: adminCookie,
      body: { username: 'smoke_user', password: 'Smoke@12345', realName: '测试员工', roleIds: [roleId] },
    });
    const userLogin = await api('/api/login', {
      method: 'POST', body: { username: 'smoke_user', password: 'Smoke@12345' },
    });
    const userCookie = (userLogin.headers.get('set-cookie') || '').split(';')[0];
    check('员工登录', userLogin.status === 200 && Boolean(userCookie));

    const myApps = await api('/api/my/apps', { cookie: userCookie });
    check('员工可见授权应用', myApps.data.apps?.some((a) => a.id === appId));

    const proxyRes = await fetch(`${BASE}/p/${appId}/`, { headers: { Cookie: userCookie } });
    const html = await proxyRes.text();
    check('反向代理转发', proxyRes.status === 200 && html.includes('BACKEND_MARKER_OK'));
    check('HTML 绝对路径改写', html.includes(`href="/p/${appId}/page"`), 'href="/page" 应被改写');
    check('HTML 资源路径改写', html.includes(`src="/p/${appId}/logo.png"`), 'src="/logo.png" 应被改写');

    const loginLogs = await api('/api/admin/logs/login', { cookie: adminCookie });
    check('登录审计日志', loginLogs.data.total >= 3, `共 ${loginLogs.data.total} 条`);
    const accessLogs = await api('/api/admin/logs/access', { cookie: adminCookie });
    check('访问审计日志', accessLogs.data.total >= 1, `共 ${accessLogs.data.total} 条`);

    // 无权限用户访问应被拒绝
    await api('/api/admin/users', {
      method: 'POST', cookie: adminCookie,
      body: { username: 'smoke_noauth', password: 'Smoke@12345', realName: '无权限用户', roleIds: [] },
    });
    const noAuthLogin = await api('/api/login', {
      method: 'POST', body: { username: 'smoke_noauth', password: 'Smoke@12345' },
    });
    const noAuthCookie = (noAuthLogin.headers.get('set-cookie') || '').split(';')[0];
    const denied = await fetch(`${BASE}/p/${appId}/`, { headers: { Cookie: noAuthCookie } });
    check('越权访问拦截', denied.status === 403, `HTTP ${denied.status}`);
  } finally {
    db.prepare("UPDATE settings SET value = '1' WHERE key = 'captcha_enabled'").run();
    db.prepare("UPDATE users SET must_change_password = ? WHERE username = 'admin'").run(prevAdminMustChange);
    db.close();
    backend.close();
  }

  const failed = checks.filter((c) => !c.ok);
  console.log(`\n结果：${checks.length - failed.length}/${checks.length} 通过`);
  process.exitCode = failed.length ? 1 : 0;
}

main().catch((err) => {
  console.error('冒烟测试异常:', err);
  process.exitCode = 1;
});
