'use strict';
/**
 * 传输安全自动化测试：强制 HTTPS 跳转、防死循环、健康检查豁免、
 * X-Forwarded-Proto 识别、证书 API 校验与状态回传、批量导入角色告警。
 * 独立端口 + 临时数据库，不污染运行实例。
 */
const http = require('node:http');
const net = require('node:net');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');

const PORT = 18122;
const BASE = 'http://127.0.0.1:' + PORT;
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zt-tls-'));
const DB_PATH = path.join(tmpDir, 'test.db');

process.env.DB_PATH = DB_PATH;
process.env.PORT = String(PORT);
process.env.APP_SECRET = 'https-test-secret';
process.env.CAPTCHA_MINUTES = '5';

const { DatabaseSync } = require('node:sqlite');

function request(method, url, body, opts = {}) {
  return new Promise((resolve) => {
    const u = new URL(url);
    const headers = { ...(opts.headers || {}) };
    let payload;
    if (body !== undefined) {
      payload = JSON.stringify(body);
      headers['Content-Type'] = 'application/json';
      headers['Content-Length'] = Buffer.byteLength(payload);
    }
    const req = http.request({ hostname: u.hostname, port: u.port, path: u.pathname + u.search, method, headers }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        let json = null;
        try { json = JSON.parse(text); } catch { /* html/text */ }
        resolve({ status: res.statusCode, text, json, headers: res.headers });
      });
    });
    req.on('error', (e) => resolve({ status: 0, text: e.message, json: null, headers: {} }));
    if (payload) req.write(payload);
    req.end();
  });
}

let pass = 0;
let fail = 0;
function check(name, cond, detail = '') {
  if (cond) { pass += 1; console.log(`  ✓ ${name}`); }
  else { fail += 1; console.log(`  ✗ ${name} ${detail}`); }
}

async function waitPort(port, tries = 60) {
  for (let i = 0; i < tries; i += 1) {
    const ok = await new Promise((resolve) => {
      const s = net.connect(port, '127.0.0.1');
      s.on('connect', () => { s.destroy(); resolve(true); });
      s.on('error', () => resolve(false));
    });
    if (ok) return true;
    await new Promise((r) => setTimeout(r, 100));
  }
  return false;
}

function setSetting(key, value) {
  const d = new DatabaseSync(DB_PATH);
  d.prepare('INSERT INTO settings (key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(key, String(value));
  d.close();
}

async function main() {
  // 预建库以关闭验证码
  const preDb = new DatabaseSync(DB_PATH);
  preDb.close();
  require('../src/index');
  const bootstrap = new DatabaseSync(DB_PATH);
  bootstrap.prepare("UPDATE settings SET value='0' WHERE key='captcha_enabled'").run();
  // 测试夹具：跳过默认管理员首次登录强制改密
  bootstrap.prepare("UPDATE users SET must_change_password = 0 WHERE username = 'admin'").run();
  bootstrap.close();
  if (!(await waitPort(PORT))) throw new Error('服务未启动');

  let r;

  // ---------- 管理员登录 ----------
  r = await request('POST', BASE + '/api/login', { username: 'admin', password: 'Admin@123456' });
  check('管理员登录成功', r.status === 200 && r.json?.ok, JSON.stringify(r.json));
  const cookie = r.headers['set-cookie']?.[0]?.split(';')[0] || '';
  const AH = { Cookie: cookie };

  // ---------- 默认不强制跳转 ----------
  r = await request('GET', BASE + '/login');
  check('默认 HTTP 模式：登录页正常返回 200', r.status === 200 && !r.headers.location, `status=${r.status}`);

  // ---------- 开启强制 HTTPS 但未配置域名/证书：防死循环，不跳转 ----------
  setSetting('force_https', '1');
  setSetting('public_origin', '');
  r = await request('GET', BASE + '/login');
  check('强制开启但无域名无证书：不跳转（防死循环）', r.status === 200 && !r.headers.location, `status=${r.status}, loc=${r.headers.location}`);

  // ---------- 配置对外域名后：明文请求 301 跳转 ----------
  setSetting('public_origin', 'portal.example.com');
  r = await request('GET', BASE + '/login?x=1', undefined, { headers: { Host: '127.0.0.1:' + PORT } });
  check('配置域名后明文请求 301 跳转', r.status === 301 || r.status === 302, `status=${r.status}`);
  check('跳转目标为 https://域名 + 原路径', r.headers.location === 'https://portal.example.com/login?x=1', `loc=${r.headers.location}`);

  // ---------- X-Forwarded-Proto: https 视为已加密，不跳转 ----------
  r = await request('GET', BASE + '/login', undefined, { headers: { 'X-Forwarded-Proto': 'https' } });
  check('X-Forwarded-Proto=https 时不跳转', r.status === 200 && !r.headers.location, `status=${r.status}`);

  // ---------- 健康检查豁免 ----------
  setSetting('force_https', '1');
  r = await request('GET', BASE + '/healthz');
  check('/healthz 强制模式下仍返回 200', r.status === 200 && r.json?.ok, `status=${r.status}`);

  // ---------- 对外域名规范化：剥离协议与路径，防开放重定向 ----------
  setSetting('public_origin', 'https://portal.example.com/evil');
  r = await request('GET', BASE + '/login', undefined, {});
  check('域名规范化剥离协议与路径', r.headers.location === 'https://portal.example.com/login', `loc=${r.headers.location}`);

  // 恢复，避免影响后续 API 测试
  setSetting('force_https', '0');
  setSetting('public_origin', '');

  // ---------- 设置接口：证书状态字段（不回传私钥） ----------
  r = await request('GET', BASE + '/api/admin/settings', undefined, { headers: AH });
  check('设置返回证书配置状态字段', r.json?.settings?.tlsCertConfigured === false && r.json?.settings?.tlsKeyConfigured === false, JSON.stringify(r.json?.settings || {}).slice(0, 200));
  check('设置不回传私钥明文', !JSON.stringify(r.json).includes('https_key') && !JSON.stringify(r.json).includes('PRIVATE KEY'));

  // ---------- 证书上传格式校验 ----------
  r = await request('PUT', BASE + '/api/admin/settings/tls', { cert: 'not a pem', key: 'not a pem' }, { headers: AH });
  check('非法证书被拒绝 400', r.status === 400, `status=${r.status}`);
  const certPem = '-----BEGIN CERTIFICATE-----\nMIIBTEST\n-----END CERTIFICATE-----';
  const keyPem = '-----BEGIN PRIVATE KEY-----\nMIIETEST\n-----END PRIVATE KEY-----';
  r = await request('PUT', BASE + '/api/admin/settings/tls', { cert: certPem, key: keyPem }, { headers: AH });
  check('合法 PEM 证书被接受并提示重启', r.status === 200 && r.json?.restartRequired === true, `status=${r.status}, ${JSON.stringify(r.json)}`);
  r = await request('GET', BASE + '/api/admin/settings', undefined, { headers: AH });
  check('证书配置后状态回传为已配置', r.json?.settings?.tlsCertConfigured === true && r.json?.settings?.tlsKeyConfigured === true);
  check('证书上传后仍不回传私钥正文', !JSON.stringify(r.json).includes('MIIETEST'));

  // ---------- 清除证书 ----------
  r = await request('DELETE', BASE + '/api/admin/settings/tls', undefined, { headers: AH });
  check('清除证书接口成功', r.status === 200 && r.json?.restartRequired === true);
  r = await request('GET', BASE + '/api/admin/settings', undefined, { headers: AH });
  check('清除后状态回传为未配置', r.json?.settings?.tlsCertConfigured === false);

  // ---------- 强制 HTTPS 设置项校验 ----------
  r = await request('PUT', BASE + '/api/admin/settings', { forceHttps: '9' }, { headers: AH });
  check('forceHttps 非法值被拒绝', r.status === 400, `status=${r.status}`);
  r = await request('PUT', BASE + '/api/admin/settings', { forceHttps: '1', publicOrigin: 'https://gw.example.com/path' }, { headers: AH });
  check('forceHttps/publicOrigin 合法值可保存', r.status === 200, `status=${r.status}`);
  // 恢复，避免后续 API 请求被强制跳转
  setSetting('force_https', '0');
  setSetting('public_origin', '');

  // ---------- 批量导入角色名告警 ----------
  // 先创建一个真实角色
  r = await request('POST', BASE + '/api/admin/roles', { name: '测试角色A' }, { headers: AH });
  check('创建测试角色成功', r.status === 200, JSON.stringify(r.json));
  r = await request('POST', BASE + '/api/admin/users/import', {
    users: [
      { username: 'import_u1', password: 'Pass@12345', realName: '导入一', roles: ['测试角色A', '不存在的角色X'] },
      { username: 'import_u2', password: '12', realName: '密码太短', roles: [] },
    ],
  }, { headers: AH });
  check('批量导入返回创建/跳过统计', r.status === 200 && r.json?.created === 1 && r.json?.skipped === 1, JSON.stringify(r.json));
  check('批量导入返回未匹配角色警告', Array.isArray(r.json?.roleWarnings) && r.json.roleWarnings.some((w) => w.includes('不存在的角色X')), JSON.stringify(r.json?.roleWarnings));
  check('批量导入返回跳过原因明细', Array.isArray(r.json?.skippedDetails) && r.json.skippedDetails.some((d) => d.includes('密码')), JSON.stringify(r.json?.skippedDetails));
  // 校验真实角色确实被赋予
  const d = new DatabaseSync(DB_PATH);
  const uid = d.prepare("SELECT id FROM users WHERE username='import_u1'").get()?.id;
  const rid = d.prepare("SELECT id FROM roles WHERE name='测试角色A'").get()?.id;
  const linked = d.prepare('SELECT 1 FROM user_roles WHERE user_id=? AND role_id=?').get(uid, rid);
  d.close();
  check('存在的角色仍正确授予', Boolean(linked));

  console.log(`\n通过 ${pass} / ${pass + fail}`);
  process.exit(fail ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
