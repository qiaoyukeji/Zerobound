'use strict';

/**
 * 服务监听（端口 / 绑定 IP）与运行时状态端到端测试
 * ------------------------------------------------------------------
 * 独立子进程 + 临时数据库 + 随机空闲端口，不干扰正在运行的服务。
 * 覆盖：
 *   1) 桌面模式默认 127.0.0.1 + runtime.json 写入与格式
 *   2) 公共 /api/service-info 与管理员 /api/admin/service-info（权限边界）
 *   3) 修改端口：新端口先就绪、返回 targetUrl、旧端口随后释放、runtime.json 更新
 *   4) 同端口修改绑定 IP（127.0.0.1 ↔ 0.0.0.0）：异步切换 + 回滚保护
 *   5) 非法输入：端口越界、非法 IP、非本机 IP、端口被占用
 *   6) 环境变量 HOST/PORT 锁定：后台不可改，提交原值放行
 * 运行：cd server && node tests/service-test.js
 */
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'zt-service-'));
const DB_PATH = path.join(TMP, 'portal.db');
const RUNTIME = path.join(TMP, 'runtime.json');
const TMP2 = fs.mkdtempSync(path.join(os.tmpdir(), 'zt-service-lock-'));
const DB2 = path.join(TMP2, 'portal.db');
const RUNTIME2 = path.join(TMP2, 'runtime.json');

// 预建库：桌面模式默认 127.0.0.1:18080，关闭验证码便于自动登录
process.env.DB_PATH = DB_PATH;
process.env.ZT_DESKTOP = '1';
process.env.ZT_RUNTIME_FILE = RUNTIME;
const db = require('../src/db').db;
const { hashPassword } = require('../src/util');
db.prepare("UPDATE settings SET value = '0' WHERE key = 'captcha_enabled'").run();
// 测试夹具：跳过默认管理员首次登录强制改密
db.prepare("UPDATE users SET must_change_password = 0 WHERE username = 'admin'").run();
db.prepare(`INSERT INTO users (username, password_hash, real_name, status, is_admin, created_at)
  VALUES (?, ?, ?, 1, 0, ?)`).run('viewer', hashPassword('Viewer@123456'), '普通用户', Math.floor(Date.now() / 1000));

const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok: Boolean(ok) });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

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

let BASE = '';
async function req(p, { method = 'GET', cookie, body, base = BASE } = {}) {
  const headers = {};
  if (cookie) headers.Cookie = cookie;
  let payload;
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    payload = JSON.stringify(body);
  }
  const res = await fetch(base + p, { method, headers, body: payload });
  const text = await res.text();
  let data;
  try { data = JSON.parse(text); } catch { data = { text }; }
  return { status: res.status, data, setCookie: res.headers.get('set-cookie') };
}
const cookieOf = (r) => (r.setCookie || '').split(';')[0];

function readRuntime(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; }
}
async function waitRuntime(file, timeout = 15000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeout) {
    const r = readRuntime(file);
    if (r && r.port > 0 && r.url) return r;
    await wait(100);
  }
  return null;
}

/** 清理子进程环境里的 HOST/PORT，避免继承外部部署变量 */
function cleanEnv(extra = {}) {
  const env = { ...process.env, ...extra };
  if (!('HOST' in extra)) delete env.HOST;
  if (!('PORT' in extra)) delete env.PORT;
  return env;
}

function spawnServer(env, label) {
  const child = spawn(process.execPath, ['src/index.js'], {
    cwd: path.join(__dirname, '..'), env, stdio: ['ignore', 'pipe', 'pipe'],
  });
  let logs = '';
  child.stdout.on('data', (d) => { logs += d.toString(); });
  child.stderr.on('data', (d) => { logs += d.toString(); });
  child.getLogs = () => logs;
  child.label = label;
  return child;
}

async function stopChild(child) {
  if (!child || child.exitCode !== null) return;
  child.kill();
  await Promise.race([
    new Promise((r) => child.once('exit', r)),
    wait(3000),
  ]);
}

async function loginAdmin(base) {
  const r = await req('/api/login', { method: 'POST', base, body: { username: 'admin', password: 'Admin@123456', deviceId: 'service-test' } });
  return { cookie: cookieOf(r), status: r.status, data: r.data };
}

(async () => {
  let child = null;
  let child2 = null;
  let occupy = null;
  try {
    // ---------- 阶段一：桌面模式启动 ----------
    child = spawnServer(cleanEnv({ DB_PATH, ZT_DESKTOP: '1', ZT_RUNTIME_FILE: RUNTIME }), 'main');
    const rt = await waitRuntime(RUNTIME);
    check('桌面模式启动并写出 runtime.json', Boolean(rt), rt ? JSON.stringify(rt) : child.getLogs().slice(-300));
    if (!rt) throw new Error('服务未就绪，无法继续测试');
    BASE = rt.url;
    check('默认绑定 127.0.0.1 且端口为 18080（或顺延后的合法端口）',
      rt.host === '127.0.0.1' && rt.port >= 18080 && rt.scheme === 'http', `${rt.host}:${rt.port}`);
    check('runtime.json 含 connectHost 字段且为 127.0.0.1', rt.connectHost === '127.0.0.1');

    const health = await req('/healthz');
    check('健康检查返回 200', health.status === 200 && health.data.ok === true);

    const pub = await req('/api/service-info');
    check('匿名可读公共服务信息（端口/协议/桌面标记）',
      pub.status === 200 && pub.data.service.port === rt.port
      && pub.data.service.host === '127.0.0.1' && pub.data.service.desktop === true
      && pub.data.service.scheme === 'http');

    const anonAdmin = await req('/api/admin/service-info');
    check('匿名访问管理员服务信息被拒绝（401）', anonAdmin.status === 401);

    const admin = await loginAdmin(BASE);
    check('管理员登录成功', admin.status === 200 && admin.data.ok === true && admin.cookie.startsWith('zt_session='),
      `HTTP ${admin.status}`);
    const adminCookie = admin.cookie;

    const info1 = await req('/api/admin/service-info', { cookie: adminCookie });
    check('管理员可读监听详情（含访问地址、网卡选项、锁定状态）',
      info1.status === 200
      && info1.data.service.host === '127.0.0.1'
      && info1.data.service.port === rt.port
      && info1.data.service.urls.some((u) => u.url === rt.url)
      && info1.data.service.hostOptions.some((o) => o.value === '0.0.0.0')
      && info1.data.service.envLocked.host === false
      && info1.data.service.envLocked.port === false);
    check('仅本机绑定时不暴露局域网访问地址', info1.data.service.urls.length === 1);

    const viewerLogin = await req('/api/login', { method: 'POST', body: { username: 'viewer', password: 'Viewer@123456', deviceId: 'viewer-dev' } });
    const viewerCookie = cookieOf(viewerLogin);
    const viewerInfo = await req('/api/admin/service-info', { cookie: viewerCookie });
    check('普通用户访问管理员服务信息被拒绝（403）', viewerInfo.status === 403, `HTTP ${viewerInfo.status}`);

    // ---------- 阶段二：修改端口（热切换） ----------
    let p2 = await freePort();
    while (p2 === rt.port) p2 = await freePort();
    const changed = await req('/api/admin/settings', {
      method: 'PUT', cookie: adminCookie, body: { bindHost: '127.0.0.1', bindPort: p2 },
    });
    check('修改端口返回新访问地址（samePort=false）',
      changed.status === 200 && changed.data.service?.changed === true
      && changed.data.service?.samePort === false
      && changed.data.service?.targetUrl === `http://127.0.0.1:${p2}`,
      JSON.stringify(changed.data));

    // 新端口立即可用
    let newHealth = null;
    for (let i = 0; i < 30; i++) {
      try { newHealth = await req('/healthz', { base: `http://127.0.0.1:${p2}` }); if (newHealth.status === 200) break; } catch { /* retry */ }
      await wait(100);
    }
    check('新端口立即健康可用', newHealth?.status === 200);

    // 旧端口最终释放
    let oldClosed = false;
    for (let i = 0; i < 30; i++) {
      try { await req('/healthz', { base: rt.url }); } catch { oldClosed = true; break; }
      await wait(120);
    }
    check('旧端口随后被释放（不再接受连接）', oldClosed);

    const rt2 = readRuntime(RUNTIME);
    check('runtime.json 更新为新端口', rt2?.port === p2 && rt2?.url === `http://127.0.0.1:${p2}`,
      JSON.stringify(rt2));
    BASE = `http://127.0.0.1:${p2}`;

    const info2 = await req('/api/admin/service-info', { cookie: adminCookie });
    check('服务信息与持久化设置同步更新为新端口',
      info2.status === 200 && info2.data.service.port === p2
      && info2.data.service.configured.port === p2, JSON.stringify(info2.data.service?.configured));

    const pub2 = await req('/api/service-info');
    check('公共接口同步返回新端口', pub2.status === 200 && pub2.data.service.port === p2);

    // 会话跨端口仍有效（Cookie 按主机名生效）
    const session2 = await req('/api/session', { cookie: adminCookie });
    check('管理员会话跨端口保持有效', session2.status === 200 && session2.data.user?.username === 'admin');

    // ---------- 阶段三：同端口修改绑定 IP ----------
    const hostChange = await req('/api/admin/settings', {
      method: 'PUT', cookie: adminCookie, body: { bindHost: '0.0.0.0', bindPort: p2 },
    });
    check('同端口换绑定 IP 返回 samePort=true', hostChange.status === 200 && hostChange.data.service?.samePort === true
      && hostChange.data.service?.targetUrl === `http://127.0.0.1:${p2}`, JSON.stringify(hostChange.data));
    await wait(1300);
    const afterHost = await req('/api/admin/service-info', { cookie: adminCookie });
    check('监听地址已切换为 0.0.0.0 且端口不变',
      afterHost.status === 200 && afterHost.data.service.host === '0.0.0.0' && afterHost.data.service.port === p2,
      `${afterHost.data.service?.host}:${afterHost.data.service?.port}`);
    check('0.0.0.0 时展示本机访问地址', afterHost.data.service.urls.some((u) => u.label === '本机访问' && u.url === `http://127.0.0.1:${p2}`));
    const rt3 = readRuntime(RUNTIME);
    check('runtime.json 记录 0.0.0.0 且 connectHost 仍为 127.0.0.1', rt3?.host === '0.0.0.0' && rt3?.connectHost === '127.0.0.1');

    const backLocal = await req('/api/admin/settings', {
      method: 'PUT', cookie: adminCookie, body: { bindHost: '127.0.0.1', bindPort: p2 },
    });
    await wait(1300);
    const info3 = await req('/api/admin/service-info', { cookie: adminCookie });
    check('可切回 127.0.0.1（同端口再次切换成功）',
      backLocal.status === 200 && info3.status === 200 && info3.data.service.host === '127.0.0.1' && info3.data.service.port === p2);

    // ---------- 阶段四：非法输入与端口占用 ----------
    const badPortLow = await req('/api/admin/settings', { method: 'PUT', cookie: adminCookie, body: { bindPort: 80 } });
    check('端口 80 被规则拒绝（400）', badPortLow.status === 400, JSON.stringify(badPortLow.data));
    const badPortStr = await req('/api/admin/settings', { method: 'PUT', cookie: adminCookie, body: { bindPort: 'abc' } });
    check('非数字端口被拒绝（400）', badPortStr.status === 400);
    const badHostSyntax = await req('/api/admin/settings', { method: 'PUT', cookie: adminCookie, body: { bindHost: '999.1.1.1', bindPort: p2 } });
    check('非法 IP 被拒绝（400）', badHostSyntax.status === 400);
    const foreignHost = await req('/api/admin/settings', { method: 'PUT', cookie: adminCookie, body: { bindHost: '8.8.8.8', bindPort: p2 } });
    check('非本机网卡 IP 被拒绝（400）', foreignHost.status === 400 && /不属于本机/.test(foreignHost.data.error || ''), JSON.stringify(foreignHost.data));

    // 端口被占用：先占用一个端口再尝试切换
    const p3 = await freePort();
    occupy = net.createServer();
    await new Promise((resolve) => occupy.listen(p3, '127.0.0.1', resolve));
    const busy = await req('/api/admin/settings', { method: 'PUT', cookie: adminCookie, body: { bindHost: '127.0.0.1', bindPort: p3 } });
    check('切换到被占用端口被拒绝（400，提示端口占用）', busy.status === 400 && /占用/.test(busy.data.error || ''), JSON.stringify(busy.data));
    const stillOk = await req('/healthz');
    const stillInfo = await req('/api/admin/service-info', { cookie: adminCookie });
    check('切换失败后原监听不受影响（仍为当前端口）',
      stillOk.status === 200 && stillInfo.data.service.port === p2 && stillInfo.data.service.host === '127.0.0.1');

    // 其他设置项与监听设置在同一请求中保存：监听失败时整单不落库
    const failAtomic = await req('/api/admin/settings', {
      method: 'PUT', cookie: adminCookie, body: { siteName: '残留测试名', bindHost: '127.0.0.1', bindPort: p3 },
    });
    const setNameAfterFail = await req('/api/session');
    check('监听切换失败时同请求的其他设置也不落库',
      failAtomic.status === 400 && setNameAfterFail.data.settings.siteName !== '残留测试名');

    // 正常保存其他设置（附带当前监听值）不触发切换
    const saveOther = await req('/api/admin/settings', {
      method: 'PUT', cookie: adminCookie, body: { siteName: '零界零信任WebVPN', bindHost: '127.0.0.1', bindPort: p2 },
    });
    check('附带当前监听值保存普通设置不触发切换（无 service 字段）',
      saveOther.status === 200 && saveOther.data.service === undefined, JSON.stringify(saveOther.data));

    // ---------- 阶段五：环境变量锁定 ----------
    const p4 = await freePort();
    const e1 = cleanEnv({ DB_PATH: DB2, ZT_RUNTIME_FILE: RUNTIME2, HOST: '127.0.0.1', PORT: String(p4) });
    child2 = spawnServer(e1, 'locked');
    const rtL = await waitRuntime(RUNTIME2);
    check('环境变量模式启动并写出 runtime.json', Boolean(rtL) && rtL.port === p4);
    if (rtL) {
      // 第二个临时库是新库：关闭图形验证码便于自动登录（不影响被锁定的 HOST/PORT 环境变量）
      const { DatabaseSync } = require('node:sqlite');
      const db2 = new DatabaseSync(DB2);
      db2.exec("UPDATE settings SET value = '0' WHERE key = 'captcha_enabled'");
      db2.exec("UPDATE users SET must_change_password = 0 WHERE username = 'admin'");
      db2.close();
      BASE = rtL.url;
      const ladmin = await loginAdmin(BASE);
      check('环境变量模式管理员登录成功', ladmin.status === 200 && ladmin.cookie.startsWith('zt_session='), `HTTP ${ladmin.status}`);
      const lInfo = await req('/api/admin/service-info', { cookie: ladmin.cookie });
      check('环境变量锁定时 service-info 标记 envLocked',
        lInfo.status === 200 && lInfo.data.service.envLocked.host === true
        && lInfo.data.service.envLocked.port === true && lInfo.data.service.port === p4);
      const lockReject = await req('/api/admin/settings', { method: 'PUT', cookie: ladmin.cookie, body: { bindPort: p4 + 1 } });
      check('环境变量锁定时修改端口被拒绝（409）', lockReject.status === 409, JSON.stringify(lockReject.data));
      const lockHost = await req('/api/admin/settings', { method: 'PUT', cookie: ladmin.cookie, body: { bindHost: '0.0.0.0' } });
      check('环境变量锁定时修改绑定地址被拒绝（409）', lockHost.status === 409, JSON.stringify(lockHost.data));
      const lockSame = await req('/api/admin/settings', { method: 'PUT', cookie: ladmin.cookie, body: { bindHost: '127.0.0.1', bindPort: p4, siteName: '零界零信任WebVPN' } });
      check('环境变量锁定下提交原值可正常保存其他设置', lockSame.status === 200);
    }
  } catch (err) {
    check('测试执行未抛出异常', false, err.message);
  } finally {
    try { occupy?.close(); } catch { /* ignore */ }
    await stopChild(child);
    await stopChild(child2);
    try { db.close?.(); } catch { /* ignore */ }
    // 清理临时目录（仅本测试创建于系统临时目录下的内容）
    try { fs.rmSync(TMP, { recursive: true, force: true }); } catch { /* ignore */ }
    try { fs.rmSync(TMP2, { recursive: true, force: true }); } catch { /* ignore */ }
  }

  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} 通过`);
  process.exit(failed.length ? 1 : 0);
})();
