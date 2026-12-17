'use strict';
/**
 * 二期功能自动化测试：TOTP / MFA / 访问策略 / 水印 / 脱敏 / SSO / 告警 / 临时账号。
 * 使用独立端口与临时数据库，不污染运行实例。
 */
const http = require('node:http');
const net = require('node:net');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');

const PORT = 18111;
const BASE = 'http://127.0.0.1:' + PORT;
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'zt-p2-'));
const DB_PATH = path.join(tmpDir, 'test.db');

process.env.DB_PATH = DB_PATH;
process.env.PORT = String(PORT);
process.env.APP_SECRET = 'phase2-test-secret-key';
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

let server;
async function main() {
  // 关闭验证码，简化登录测试
  const preDb = new DatabaseSync(DB_PATH);
  preDb.close();

  require('../src/index');
  const db = new DatabaseSync(DB_PATH);
  db.prepare("UPDATE settings SET value = '0' WHERE key = 'captcha_enabled'").run();
  // 测试夹具：跳过默认管理员首次登录强制改密
  db.prepare("UPDATE users SET must_change_password = 0 WHERE username = 'admin'").run();
  db.close();

  if (!(await waitPort(PORT))) throw new Error('服务未启动');

  // ---------- 管理员登录 ----------
  let r = await request('POST', BASE + '/api/login', { username: 'admin', password: 'Admin@123456' });
  check('管理员登录成功', r.status === 200 && r.json?.ok, JSON.stringify(r.json));
  const adminCookie = r.headers['set-cookie']?.[0]?.split(';')[0] || '';
  const AH = { Cookie: adminCookie };

  // ---------- TOTP 模块单元测试 ----------
  const mfa = require('../src/mfa');
  const secret = mfa.generateSecret();
  check('TOTP 密钥为 Base32', /^[A-Z2-7]{32}$/.test(secret), secret);
  const code = mfa.generateCode(secret);
  check('TOTP 码为 6 位数字', /^\d{6}$/.test(code), code);
  check('TOTP 校验当前码通过', mfa.verifyCode(secret, code));
  check('TOTP 校验错误码失败', !mfa.verifyCode(secret, '000000') || code === '000000');
  check('otpauth URI 正确', mfa.otpauthUri(secret, 'admin').startsWith('otpauth://totp/'));
  const recovery = mfa.generateRecoveryCodes(10);
  check('恢复码生成 10 个', recovery.length === 10 && recovery[0].includes('-'));

  // ---------- 密码学：加解密 ----------
  const { encryptSecret, decryptSecret } = require('../src/util');
  const enc = encryptSecret('MyP@ss123');
  check('加密串格式正确', enc.startsWith('v1.'), enc);
  check('解密还原正确', decryptSecret(enc) === 'MyP@ss123');
  check('密文不泄露明文', !enc.includes('MyP@ss'));
  const smtp = require('../src/smtp');
  check('零依赖 SMTP 模块可加载', typeof smtp.sendMail === 'function');

  // ---------- 策略引擎单元测试 ----------
  const policy = require('../src/policy');
  check('CIDR 匹配 192.168.1.0/24', policy.ipInWhitelist('192.168.1.50', '192.168.1.0/24'));
  check('CIDR 不匹配其他网段', !policy.ipInWhitelist('192.168.2.50', '192.168.1.0/24'));
  check('单 IP 精确匹配', policy.ipInWhitelist('10.0.0.5', '10.0.0.5'));
  check('空白名单不限制', policy.ipInWhitelist('1.2.3.4', ''));
  check('星期匹配', policy.dayMatches('1,2,3', new Date('2026-12-16T12:00:00'))); // 2026-12-16 是周三
  const withinPolicy = { time_start: '09:00', time_end: '18:00', time_mode: 'within' };
  check('时段内匹配', policy.timeMatches(withinPolicy, new Date('2026-12-16T12:00:00')));
  check('时段外不匹配', !policy.timeMatches(withinPolicy, new Date('2026-12-16T20:00:00')));

  // ---------- 策略 CRUD + 生效验证 ----------
  r = await request('POST', BASE + '/api/admin/policies', {
    name: '禁止外网IP访问应用1', scope: 'app', app_id: 1, subject_type: 'all',
    days: '', time_start: '', time_end: '', time_mode: 'within',
    ip_whitelist: '203.0.113.0/24', action: 'deny', priority: 10,
  }, { headers: AH });
  check('创建访问策略成功', r.status === 200 && r.json?.ok, JSON.stringify(r.json));
  const policyId = r.json?.id;

  r = await request('GET', BASE + '/api/admin/policies', undefined, { headers: AH });
  check('策略列表含新建策略', r.json?.policies?.some((p) => p.id === policy.ipInWhitelist && false) || r.json?.policies?.some((p) => p.name === '禁止外网IP访问应用1'));

  r = await request('POST', BASE + '/api/admin/policies/evaluate', {
    userId: 1, roleIds: [], appId: 1, ip: '203.0.113.50',
  }, { headers: AH });
  check('策略预演拒绝命中IP', r.json?.result?.action === 'deny', JSON.stringify(r.json));

  r = await request('POST', BASE + '/api/admin/policies/evaluate', {
    userId: 1, roleIds: [], appId: 1, ip: '8.8.8.8',
  }, { headers: AH });
  check('策略预演其他IP默认放行', r.json?.result?.action === 'default', JSON.stringify(r.json));

  r = await request('DELETE', BASE + '/api/admin/policies/' + policy.id, undefined, { headers: AH });
  check('删除策略成功', r.status === 200 && r.json?.ok);

  // 无效策略参数应 400
  r = await request('POST', BASE + '/api/admin/policies', { name: 'bad', scope: 'invalid', action: 'deny', priority: 100 }, { headers: AH });
  check('非法策略参数被拒绝', r.status === 400, `status=${r.status}`);

  // ---------- 临时账号 ----------
  r = await request('POST', BASE + '/api/admin/users', {
    username: 'tempuser', password: 'Temp@12345', realName: '临时用户',
    accountType: 'temporary', validFrom: '2026-01-01', validUntil: '2026-01-02',
  }, { AH: undefined, headers: AH });
  check('创建临时账号成功', r.status === 200 && r.json?.ok, JSON.stringify(r.json));
  r = await request('POST', BASE + '/api/login', { username: 'tempuser', password: 'Temp@12345' });
  check('过期临时账号无法登录', r.status === 403, JSON.stringify(r.json));

  // ---------- MFA 自助流程 ----------
  r = await request('POST', BASE + '/api/my/mfa/setup', {}, { headers: AH });
  check('MFA 设置返回密钥与URI', r.json?.secret && r.json?.uri, JSON.stringify(r.json).slice(0, 150));
  const setupToken = r.json.setupToken;
  const setupSecret = r.json.secret;
  const setupCode = mfa.generateCode(setupSecret);
  r = await request('POST', BASE + '/api/my/mfa/enable', { setupToken, code: '000000' }, { headers: AH });
  check('错误验证码无法启用 MFA', r.status === 400, JSON.stringify(r.json));
  r = await request('POST', BASE + '/api/admin/users', { username: 'mfauser', password: 'Mfa@123456', realName: 'MFA用户', roleIds: [] }, { headers: AH });
  check('创建 MFA 测试账号', r.status === 200, JSON.stringify(r.json));

  // 用 mfa 用户的会话测试完整启用流程
  r = await request('POST', BASE + '/api/login', { username: 'mfauser', password: 'Mfa@123456' });
  const mfaCookie = r.headers['set-cookie']?.[0]?.split(';')[0] || '';
  const MH = { Cookie: mfaCookie };
  r = await request('POST', BASE + '/api/my/mfa/setup', {}, { headers: MH });
  check('MFA setup 返回密钥', r.status === 200 && r.json?.secret, JSON.stringify(r.json));
  const setup2 = r.json;
  const code2 = mfa.generateCode(setup2.secret);
  // QR 码接口
  const qrRes = await request('GET', BASE + '/api/my/mfa/qr.svg?token=' + encodeURIComponent(setup2.setupToken), undefined, { headers: { Cookie: mfaCookie } });
  check('MFA 二维码 SVG 生成成功', qrRes.status === 200 && qrRes.text.includes('<svg') && qrRes.text.includes('<path'), `status=${qrRes.status}, len=${qrRes.text.length}`);
  r = await request('POST', BASE + '/api/my/mfa/enable', { setupToken: setup2.setupToken, code: code2 }, { cookie: mfaCookie, headers: { Cookie: mfaCookie } });
  check('MFA 启用成功并返回恢复码', r.status === 200 && r.json?.recoveryCodes?.length === 10, JSON.stringify(r.json).slice(0, 200));

  r = await request('GET', BASE + '/api/my/mfa', undefined, { headers: { Cookie: mfaCookie } });
  check('MFA 状态显示已启用', r.json?.enabled === true, JSON.stringify(r.json));

  // 重新登录触发 MFA
  r = await request('POST', BASE + '/api/login', { username: 'mfauser', password: 'Mfa@123456', deviceId: 'new-device-001' });
  check('启用MFA后登录要求二次验证', r.json?.needMfa === true, JSON.stringify(r.json));
  const mfaToken = r.json?.mfaToken;
  r = await request('POST', BASE + '/api/login/mfa', { mfaToken, code: '000000' });
  check('错误TOTP码被拒绝', r.status === 400, JSON.stringify(r.json));
  const freshCode = mfa.generateCode(setup2.secret);
  r = await request('POST', BASE + '/api/login/mfa', { mfaToken, code: freshCode });
  check('正确TOTP码完成登录', r.status === 200 && r.json?.ok, JSON.stringify(r.json));
  const mfaSession = r.headers['set-cookie']?.[0]?.split(';')[0] || '';
  check('MFA登录后会话有效', mfaSession.length > 0);

  // 恢复码登录
  r = await request('POST', BASE + '/api/login', { username: 'mfauser', password: 'Mfa@123456', deviceId: 'new-device-002' });
  const recoveryToken = r.json?.mfaToken;
  const recoveryCode = require('../src/mfa');
  const db2 = new DatabaseSync(DB_PATH);
  const codes = await request('GET', BASE + '/api/my/mfa/recovery-codes', undefined, { headers: { Cookie: mfaSession } });
  check('可查询剩余恢复码数量', codes.json?.remaining === 10, JSON.stringify(codes.json));
  db2.close();

  // ---------- 水印 / 脱敏 单元验证 ----------
  const { maskSensitive, buildWatermarkScript } = require('../src/proxy');
  const sample = '<div>身份证 110101199001011234 手机 13812345678 卡 6222021234567890123</div>';
  const masked = maskSensitive(sample);
  check('脱敏身份证', masked.includes('110101********1234'), masked);
  check('脱敏手机号', masked.includes('138****5678'), masked);
  check('脱敏银行卡', masked.includes('6222****0123'), masked);
  const scriptHtml = maskSensitive('<script>var id="110101199001011234";</script><p>110101199001011234</p>');
  check('脱敏不破坏script内容', scriptHtml.includes('var id="110101199001011234"'), scriptHtml);
  const wm = buildWatermarkScript('zhangsan', '1.2.3.4');
  check('水印脚本含账号与IP', wm.includes('zhangsan') && wm.includes('1.2.3.4'), wm.slice(0, 120));

  // ---------- 告警中心 ----------
  r = await request('POST', BASE + '/api/admin/alerts/test-notify', {}, { headers: AH });
  check('测试告警触发成功', r.status === 200 && r.json?.ok, JSON.stringify(r.json));
  r = await request('GET', BASE + '/api/admin/alerts', undefined, { headers: AH });
  check('告警列表含测试告警', r.json?.alerts?.some((a) => a.type === 'test'), JSON.stringify(r.json).slice(0, 200));
  r = await request('POST', BASE + '/api/admin/alerts/handle-all', {}, { headers: AH });
  check('批量标记已读', r.status === 200 && r.json?.ok);

  // ---------- 应用二期字段 ----------
  r = await request('POST', BASE + '/api/admin/apps', {
    name: '测试应用', targetUrl: 'http://127.0.0.1:19999', icon: 'Monitor',
    watermarkEnabled: true, maskSensitive: true, ssoEnabled: true,
    ssoUserField: 'username', ssoPassField: 'password',
    ssoUsername: 'bizuser', ssoPassword: 'Biz@123456', ssoAutoSubmit: true,
  }, { headers: AH });
  check('创建带二期配置的应用', r.status === 200 && r.json?.ok, JSON.stringify(r.json));
  const appId = r.json?.id;
  r = await request('GET', BASE + '/api/admin/apps', undefined, { headers: AH });
  const app = r.json?.apps?.find((a) => a.id === appId);
  check('应用水印开关生效', app?.watermark_enabled === 1, JSON.stringify(app));
  check('应用脱敏开关生效', app?.mask_sensitive === 1);
  check('应用SSO开关生效', app?.sso_enabled === 1);
  check('SSO密码不明文下发', !JSON.stringify(app).includes('Biz@123456') && app?.ssoPasswordSet === true);

  // ---------- 系统设置扩展 ----------
  r = await request('PUT', BASE + '/api/admin/settings', {
    mfaMode: 'required', trustedDays: 15, alertLoginFailMin: 5, alertHighFreq: 50,
    alertWebhookType: 'wecom', alertWebhook: 'https://example.com/hook', smtpPort: 587,
  }, { headers: AH });
  check('保存二期系统设置', r.status === 200 && r.json?.ok, JSON.stringify(r.json));
  r = await request('GET', BASE + '/api/admin/settings', undefined, { headers: AH });
  check('设置回显 mfaMode', r.json?.settings?.mfaMode === 'required', JSON.stringify(r.json?.settings));
  check('非法 mfaMode 被拒绝', (await request('PUT', BASE + '/api/admin/settings', { mfaMode: 'weird' }, { headers: AH })).status === 400);

  console.log(`\n结果: ${pass} 通过 / ${fail} 失败`);
  process.exitCode = fail ? 1 : 0;
}

main().catch((err) => {
  console.error('测试异常:', err);
  process.exitCode = 1;
}).finally(() => {
  setTimeout(() => {
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch { /* ignore */ }
    process.exit(process.exitCode || 0);
  }, 300);
});
