'use strict';

const crypto = require('node:crypto');
const http = require('node:http');
const https = require('node:https');
const express = require('express');
const router = express.Router();
const config = require('./config');
const service = require('./service');
const { db, getSetting, setSetting, nowSec, transaction } = require('./db');
const {
  issueCaptcha, verifyCaptcha, createSession, getSessionUser, destroySession,
  isLocked, recordLoginFailure, resetLoginFailure, getUserApps, getUserRoles, logLogin,
  effectiveGroupIds, mfaReasonFor, completeLogin, evaluateGlobal,
} = require('./auth');
const {
  sendJson, hashPassword, verifyPassword, verifyPasswordAsync, passwordIssue, buildCookie, getClientIp, csvCell,
  encryptSecret, decryptSecret, normalizeBackend,
} = require('./util');
const {
  generateSecret, otpauthUri, generateRecoveryCodes, saveRecoveryCodes, verifyMfa,
  isTrustedDevice, trustDevice, listTrustedDevices, removeTrustedDevice,
  createMfaPending, getMfaPending, consumeMfaPending, recordMfaPendingFailure, verifyCode, hashCode,
} = require('./mfa');
const { evaluate, validatePolicy, ipInWhitelist } = require('./policy');
const emailOtp = require('./email-otp');
const alert = require('./alert');
const { normalizeProxyUrl, isForbiddenHeader } = require('./proxy-agent');
const { configure, readRuntimeLogs, clearRuntimeLogs } = require('./logger');
const { logger } = require('./logger');

function ok(res, data = {}) { sendJson(res, 200, { ok: true, ...data }); }
function fail(res, status, message) { sendJson(res, status, { ok: false, error: message }); }

// 登录相关匿名接口的按 IP 轻量限流（单进程内存固定窗口，防暴力尝试与枚举）
const authRateBuckets = new Map();
function allowAuthRate(key, limit, windowMs = 60000) {
  const now = Date.now();
  if (authRateBuckets.size > 5000) {
    for (const [k, v] of authRateBuckets) if (v.resetAt <= now) authRateBuckets.delete(k);
  }
  const bucket = authRateBuckets.get(key);
  if (!bucket || bucket.resetAt <= now) {
    authRateBuckets.set(key, { count: 1, resetAt: now + windowMs });
    return true;
  }
  if (bucket.count >= limit) return false;
  bucket.count += 1;
  return true;
}
function safeInt(v, d = 0) { const n = Number.parseInt(v, 10); return Number.isFinite(n) ? n : d; }
function safeStr(v, max = 200) { return String(v ?? '').trim().slice(0, max); }
function fmtTime(ts) {
  return ts ? new Date(Number(ts) * 1000).toLocaleString('zh-CN', { hour12: false }) : '-';
}
function pagination(query) {
  return {
    limit: Math.min(Math.max(safeInt(query.limit, 20), 1), 500),
    offset: Math.max(safeInt(query.offset, 0), 0),
  };
}
/** 统一密码策略：长度 + 字符类别组合 + 不得包含账号名 */
function validatePassword(pwd, username = '') {
  return passwordIssue(pwd, {
    minLen: safeInt(getSetting('password_min_len'), 8),
    minClasses: safeInt(getSetting('password_min_classes'), 2),
    username,
  });
}

function dayToTs(value) {
  if (!value) return null;
  const ts = Date.parse(String(value) + 'T00:00:00');
  return Number.isFinite(ts) ? Math.floor(ts / 1000) : null;
}

function requireAuth(req, res, next) {
  const user = getSessionUser(req);
  if (!user) return fail(res, 401, '登录已过期，请重新登录');
  req.user = user;
  next();
}
function requireAdmin(req, res, next) {
  if (!req.user || !req.user.is_admin) return fail(res, 403, '需要管理员权限');
  // 被要求强制 MFA 但尚未完成绑定的管理员，需先绑定后才可操作后台
  if (req.user.mfa_required) return fail(res, 403, '请先完成双因素认证绑定后再使用管理功能');
  next();
}

/**
 * REST API 路由模块
 * ------------------------------------------------------------------
 * 承载所有 /api 前缀的接口：认证、会话、用户自助、管理后台 CRUD、
 * 策略/告警/MFA/日志/传输安全配置等。所有写操作内部记录审计日志，
 * 管理接口统一经 requireAdmin 中间件鉴权。
 *
 * 响应约定：成功 ok(res, data) → { ok: true, ...data }；
 *          失败 fail(res, msg, status) → { ok: false, error }。
 * 前端 axios 拦截器据此统一提示并跳转。
 *
 * 注意：应用数据的规范化（origin + path_prefix）在 normalizeApp() 中完成，
 *      保存时同步返回 warning，从源头避免「应用打不开」。
 */

// ==================== 公共接口 ====================

const APP_VERSION = require('../package.json').version;

router.get('/version', (req, res) => {
  ok(res, {
    version: APP_VERSION,
    brand: '零界零信任WebVPN',
    product: '零信任 WebVPN 应用门户',
    edition: '企业增强版',
    buildDate: '2026-12-22',
  });
});

router.get('/service-info', (req, res) => {
  // 公共信息：登录页/门户页展示当前服务端口与协议（不含局域网 IP 列表等细节）
  const snap = service.snapshot();
  ok(res, {
    service: { scheme: snap.scheme, host: snap.host, port: snap.port, desktop: snap.desktop },
  });
});

/**
 * 登录页默认管理员提示：仅当初始管理员仍使用默认密码且尚未完成首次改密时下发，
 * 供登录页展示初始账号密码；完成改密后该接口返回 null，提示自动隐藏。
 */
// 默认管理员提示的校验缓存：scrypt 校验较耗时，匿名接口按「密码哈希 + 标记」缓存结果，
// 仅在改密/重置后状态变化时重新校验，避免被高频请求消耗 CPU。
let loginHintCache = { key: '', matched: false };

router.get('/login-hint', (req, res) => {
  if (!allowAuthRate(`hint:${getClientIp(req, config.trustProxy)}`, 60)) return fail(res, 429, '请求过于频繁，请稍后再试');
  const admin = db.prepare(`
    SELECT id, password_hash, must_change_password FROM users
    WHERE username = ? AND is_admin = 1 AND status = 1 LIMIT 1
  `).get(config.initAdminUser);
  let pending = false;
  if (admin && Number(admin.must_change_password) === 1) {
    const key = `${admin.id}:${admin.password_hash}:${admin.must_change_password}`;
    if (loginHintCache.key !== key) {
      loginHintCache = { key, matched: verifyPassword(config.initAdminPass, admin.password_hash) };
    }
    pending = loginHintCache.matched;
  }
  ok(res, {
    defaultAdmin: pending
      ? { username: config.initAdminUser, password: config.initAdminPass, mustChangePassword: true }
      : null,
  });
});

router.get('/captcha', (req, res) => {
  if (!allowAuthRate(`captcha:${getClientIp(req, config.trustProxy)}`, 120)) return fail(res, 429, '请求过于频繁，请稍后再试');
  const cap = issueCaptcha();
  ok(res, { id: cap.id, svg: cap.svg });
});

function publicUser(user) {
  return {
    id: user.id, username: user.username, realName: user.real_name,
    isAdmin: Boolean(user.is_admin), accountType: user.account_type || 'permanent',
    mustChangePassword: Boolean(user.must_change_password),
  };
}

function reqHostNoPort(req) {
  return String(req.headers.host || '').trim().toLowerCase().replace(/:\d+$/, '');
}

/** 请求协议（兼容反向代理与测试环境） */
function reqProto(req) {
  const fwd = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim();
  return (req.secure || fwd === 'https') ? 'https' : 'http';
}

/** 当前所有启用的代理应用已绑定的接入域名（去重） */
function boundHosts() {
  const rows = db.prepare("SELECT domains FROM apps WHERE enabled = 1 AND app_type = 'proxy' AND domains != ''").all();
  const list = [];
  for (const row of rows) {
    for (const d of String(row.domains || '').split(',')) {
      const h = d.trim().toLowerCase();
      if (h && !list.includes(h)) list.push(h);
    }
  }
  return list;
}

function safeNextPath(raw, fallback) {
  const s = String(raw || '');
  if (!s || s.length > 500 || !s.startsWith('/') || s.startsWith('//') || /[\r\n]/.test(s)) return fallback;
  return s;
}

function createSsoTicket(sessionToken, remaining, nextPath, origin) {
  const token = crypto.randomBytes(24).toString('hex');
  db.prepare('INSERT INTO sso_tickets (token, session_token, remaining, next_path, origin, expires_at) VALUES (?, ?, ?, ?, ?, ?)')
    .run(token, sessionToken, JSON.stringify(remaining), nextPath, origin || '', nowSec() + 90);
  return token;
}

/**
 * 登录成功后生成跨域会话扇出地址：浏览器依次访问每个已绑定域名的一次性票据端点，
 * 在各域名下写入本地会话 Cookie（同一服务端会话），解决不同父域无法共享 Cookie 的问题。
 * 无其他绑定域名时返回空串。
 */
function ssoSyncUrlFor(req, sessionToken, redirectRaw) {
  const current = reqHostNoPort(req);
  const all = boundHosts();
  const hosts = all.filter((h) => h !== current);
  if (!hosts.length) return '';
  const fallback = all.includes(current) ? '/' : '/portal';
  const nextPath = safeNextPath(redirectRaw, fallback);
  const origin = `${reqProto(req)}://${req.headers.host || current}`;
  const token = createSsoTicket(sessionToken, hosts.slice(1), nextPath, origin);
  return `${reqProto(req)}://${hosts[0]}/__zb/sso/continue?t=${token}`;
}

/** 一次性票据端点：设置当前域名的本地会话后继续下一跳，最终回到登录前的回跳地址 */
function ssoContinue(req, res) {
  const token = String(req.query.t || '');
  const row = token ? db.prepare('SELECT * FROM sso_tickets WHERE token = ?').get(token) : null;
  if (row) db.prepare('DELETE FROM sso_tickets WHERE token = ?').run(token);
  if (!row || Number(row.expires_at) < nowSec()) {
    return res.status(400).type('text').send('登录状态同步链接已失效，请重新登录');
  }
  const host = reqHostNoPort(req);
  if (!boundHosts().includes(host)) return res.status(400).type('text').send('非法的接入域名');
  const hours = safeInt(getSetting('session_hours'), 8);
  res.setHeader('Set-Cookie', buildCookie(config.cookieName, row.session_token, {
    maxAge: hours * 3600, secure: config.secureCookie,
  }));
  let remaining = [];
  try { remaining = JSON.parse(row.remaining || '[]'); } catch { remaining = []; }
  remaining = Array.isArray(remaining) ? remaining.filter((h) => typeof h === 'string' && h && h !== host) : [];
  const nextPath = safeNextPath(row.next_path, '/');
  if (remaining.length) {
    const t = createSsoTicket(row.session_token, remaining.slice(1), nextPath, row.origin);
    return res.redirect(302, `${reqProto(req)}://${remaining[0]}/__zb/sso/continue?t=${t}`);
  }
  return res.redirect(302, `${row.origin || ''}${nextPath}`);
}
router.ssoContinue = ssoContinue;

function setSessionCookie(res, token) {
  const hours = safeInt(getSetting('session_hours'), 8);
  res.setHeader('Set-Cookie', buildCookie(config.cookieName, token, {
    maxAge: hours * 3600, secure: config.secureCookie,
  }));
}

router.post('/login', (req, res) => {
  handleLogin(req, res).catch((err) => {
    logger.error('login', `登录处理异常: ${err && err.message ? err.message : err}`);
    if (!res.headersSent) fail(res, 500, '登录处理失败，请稍后重试');
  });
});

async function handleLogin(req, res) {
  const { username, password, captchaId, captchaText, deviceId } = req.body || {};
  const name = safeStr(username, 64);
  const ip = getClientIp(req, config.trustProxy);
  if (!allowAuthRate(`login:${ip}`, 60)) return fail(res, 429, '登录尝试过于频繁，请稍后再试');
  const ua = String(req.headers['user-agent'] || '').slice(0, 500);
  const device = safeStr(deviceId, 200);

  if (!verifyCaptcha(captchaId, captchaText)) return fail(res, 400, '验证码错误或已过期');
  const user = db.prepare('SELECT * FROM users WHERE username = ?').get(name);
  if (!user) {
    logLogin(name, ip, ua, 'fail', '账号不存在');
    alert.checkLoginFailures(name, ip, ua);
    return fail(res, 401, '账号或密码错误');
  }
  if (user.status !== 1) {
    logLogin(name, ip, ua, 'fail', '账号已禁用');
    return fail(res, 403, '账号已被禁用，请联系管理员');
  }
  // 临时账号有效期校验
  if (user.account_type === 'temporary') {
    const now = nowSec();
    if (user.valid_from && now < user.valid_from) {
      logLogin(name, ip, ua, 'fail', '临时账号尚未生效');
      return fail(res, 403, '临时账号尚未到生效时间');
    }
    if (user.valid_until && now > user.valid_until) {
      logLogin(name, ip, ua, 'fail', '临时账号已过期');
      return fail(res, 403, '临时账号已过期，请联系管理员');
    }
  }
  if (isLocked(user)) {
    logLogin(name, ip, ua, 'fail', '账号已锁定');
    return fail(res, 423, '登录失败次数过多，账号已临时锁定');
  }
  if (!(await verifyPasswordAsync(password, user.password_hash))) {
    recordLoginFailure(user);
    logLogin(name, ip, ua, 'fail', '密码错误');
    alert.checkLoginFailures(name, ip, ua);
    return fail(res, 401, '账号或密码错误');
  }

  const roleIds = db.prepare('SELECT role_id FROM user_roles WHERE user_id = ?').all(user.id).map((r) => r.role_id);
  const decision = evaluateGlobal({ userId: user.id, roleIds, ip });
  if (!decision.allowed) {
    logLogin(name, ip, ua, 'fail', '访问策略拒绝');
    alert.raise({ type: 'policy_denied', severity: 'warning', title: '登录被访问策略拒绝',
      detail: `${decision.reason}（策略 #${decision.policyId}）`, username: name, ip });
    return fail(res, 403, `当前时间或来源 IP 不允许登录：${decision.reason}`);
  }

  // 是否需要 MFA 二次验证
  const reason = mfaReasonFor(user, ip, device, decision.action === 'require_mfa');
  // 可用的二次因子：TOTP 验证器 / 邮箱验证码（需已绑定邮箱并开启开关，且后台 SMTP 可用）
  const totpReady = Boolean(user.totp_enabled);
  const emailReady = emailOtp.loginEmailEnabled() && emailOtp.userEmailMfaReady(user);
  if (reason && (totpReady || emailReady)) {
    if (!isTrustedDevice(user.id, device)) {
      const pending = createMfaPending(user, ip, ua, device, reason);
      return ok(res, {
        needMfa: true, mfaToken: pending, mfaReason: reason,
        mfaMethods: { totp: totpReady, email: emailReady },
        maskedEmail: emailReady ? emailOtp.maskEmail(user.email) : '',
      });
    }
    // 可信设备且在有效期内：直接完成登录
  } else if (reason && !totpReady && !emailReady) {
    // 强制 MFA 但用户未绑定任何二次因子 → 建立受限会话：仅允许访问个人中心完成 MFA 绑定，
    // 禁止访问管理后台与内网应用（服务端强制，而非只依赖前端提示）
    const token = completeLogin(user, ip, ua, device, { mfaRequired: true });
    setSessionCookie(res, token);
    return ok(res, { user: publicUser(user), mfaEnrollmentRequired: true, mfaReason: reason });
  }

  const token = completeLogin(user, ip, ua, device);
  setSessionCookie(res, token);
  ok(res, { user: publicUser(user), ssoSyncUrl: ssoSyncUrlFor(req, token, req.body?.redirect) });
}

/**
 * 发送邮箱二次验证码（登录流程第二步）。
 * 需要有效的 mfaToken（密码已验证通过），且账号已绑定邮箱并开启「登录时使用邮箱验证码」。
 */
router.post('/login/mfa/email/send', async (req, res) => {
  const pending = getMfaPending(req.body?.mfaToken);
  if (!pending) return fail(res, 400, '二次验证已过期，请重新登录');
  if (Number(pending.attempts || 0) >= 5) {
    consumeMfaPending(req.body?.mfaToken);
    return fail(res, 429, '验证码错误次数过多，请重新登录');
  }
  const user = db.prepare('SELECT id, username, email, email_verified, email_mfa FROM users WHERE id = ?').get(pending.user_id);
  if (!emailOtp.userEmailMfaReady(user)) return fail(res, 400, '该账号未启用邮箱验证码验证');
  if (!emailOtp.loginEmailEnabled()) return fail(res, 400, '管理员尚未开启邮箱验证码登录');
  const result = await emailOtp.issueEmailCode({
    userId: user.id, email: user.email, purpose: 'login', username: user.username, scene: '登录二次验证',
  });
  if (!result.ok) return fail(res, result.retryAfter ? 429 : 400, result.error);
  ok(res, {
    sent: true, maskedEmail: emailOtp.maskEmail(user.email),
    cooldown: result.cooldown, expiresIn: result.expiresIn,
  });
});

/** 校验邮箱二次验证码，通过后建立正式会话（与 TOTP 校验后的处理一致） */
router.post('/login/mfa/email/verify', (req, res) => {
  const { mfaToken, code, trustDevice: wantTrust } = req.body || {};
  const pending = getMfaPending(mfaToken);
  if (!pending) return fail(res, 400, '二次验证已过期，请重新登录');
  if (Number(pending.attempts || 0) >= 5) {
    consumeMfaPending(mfaToken);
    return fail(res, 429, '验证码错误次数过多，请重新登录');
  }
  const checked = emailOtp.verifyEmailCode(pending.user_id, 'login', code);
  if (!checked.ok) {
    recordMfaPendingFailure(mfaToken, 5);
    alert.raise({ type: 'mfa_failed', severity: 'warning', title: '二次验证失败',
      detail: `账号 ${pending.username} 邮箱验证码验证失败：${checked.error}`, username: pending.username, ip: pending.ip });
    return fail(res, 400, checked.error);
  }
  consumeMfaPending(mfaToken);
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(pending.user_id);
  if (!user || user.status !== 1) return fail(res, 403, '账号状态异常');
  // 注意：解构时不能把字段命名为 trustDevice，否则会遮蔽同名导入函数
  if (wantTrust) trustDevice(user.id, pending.device_id, pending.ip, pending.ua);
  const token = completeLogin(user, pending.ip, pending.ua, pending.device_id);
  setSessionCookie(res, token);
  ok(res, { user: publicUser(user), mfaMethod: 'email', ssoSyncUrl: ssoSyncUrlFor(req, token, req.body?.redirect) });
});

/** MFA 二次验证：校验 TOTP 或恢复码，通过后建立正式会话 */
router.post('/login/mfa', (req, res) => {
  const { mfaToken, code, trustDevice: wantTrust } = req.body || {};
  const pending = getMfaPending(mfaToken);
  if (!pending) return fail(res, 400, '二次验证已过期，请重新登录');
  // 防止对 6 位动态码做暴力尝试：同一 pending 最多允许 5 次失败，超限销毁并需重新登录
  if (Number(pending.attempts || 0) >= 5) {
    consumeMfaPending(mfaToken);
    return fail(res, 429, '验证码错误次数过多，请重新登录');
  }
  const result = verifyMfa(pending.user_id, pending.totp_secret, code);
  if (!result.ok) {
    recordMfaPendingFailure(mfaToken, 5);
    alert.raise({ type: 'mfa_failed', severity: 'warning', title: '二次验证失败',
      detail: `账号 ${pending.username} 二次验证码${result.replay ? '已被使用（疑似重放）' : '错误'}`, username: pending.username, ip: pending.ip });
    return fail(res, 400, result.replay ? '该验证码已使用，请等待下一个动态码' : '验证码错误或已使用');
  }
  consumeMfaPending(mfaToken);
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(pending.user_id);
  if (!user || user.status !== 1) return fail(res, 403, '账号状态异常');
  // 注意：解构时不能把字段命名为 trustDevice，否则会遮蔽同名导入函数
  if (wantTrust) trustDevice(user.id, pending.device_id, pending.ip, pending.ua);
  const token = completeLogin(user, pending.ip, pending.ua, pending.device_id);
  setSessionCookie(res, token);
  ok(res, { user: publicUser(user), mfaMethod: result.method, ssoSyncUrl: ssoSyncUrlFor(req, token, req.body?.redirect) });
});

router.post('/logout', (req, res) => {
  destroySession(req.cookies?.[config.cookieName]);
  res.setHeader('Set-Cookie', buildCookie(config.cookieName, '', { maxAge: 0, secure: config.secureCookie }));
  ok(res);
});

router.get('/session', (req, res) => {
  const user = getSessionUser(req);
  ok(res, {
    user: user ? {
      ...publicUser(user),
      totpEnabled: Boolean(user.totp_enabled),
      forceMfa: Boolean(user.force_mfa),
      mfaRequired: Boolean(user.mfa_required),
    } : null,
    settings: {
      siteName: getSetting('site_name') || '零界零信任WebVPN',
      captchaEnabled: getSetting('captcha_enabled') === '1',
      mfaMode: getSetting('mfa_mode') || 'optional',
      passwordRules: {
        minLen: safeInt(getSetting('password_min_len'), 8),
        minClasses: safeInt(getSetting('password_min_classes'), 2),
      },
      // 门户通知公告：独立发布系统（置顶优先 + 发布时间倒序），由后台「公告管理」维护
      noticeEnabled: getSetting('notice_enabled') !== '0',
      noticeItems: getSetting('notice_items') || '',
      // 门户文案自定义：留空时前端回退默认文案（左上角名称回退站点名称 siteName）
      portalBrandName: getSetting('portal_brand_name') || '',
      portalTitle: getSetting('portal_title') || '',
      portalSubtitle: getSetting('portal_subtitle') || '',
      portalNoticeTitle: getSetting('portal_notice_title') || '',
      portalAppsTitle: getSetting('portal_apps_title') || '',
      portalFooterText: getSetting('portal_footer_text') || '',
    },
    // 已发布公告（置顶优先），供门户展示；草稿不下发
    announcements: listPublishedAnnouncements(),
  });
});

/** 查询前台可见公告：仅已发布，置顶优先，发布时间倒序 */
function listPublishedAnnouncements() {
  return db.prepare(`
    SELECT id, title, content, pinned, created_at, updated_at FROM announcements
    WHERE published = 1 ORDER BY pinned DESC, created_at DESC, id DESC LIMIT 50
  `).all();
}

// ==================== 员工侧 ====================

router.use(requireAuth);

// 首次登录强制改密：未完成改密的会话仅允许调用「修改密码」接口，其余业务/管理接口一律拦截
router.use((req, res, next) => {
  if (!Number(req.user.must_change_password)) return next();
  if (req.method === 'POST' && (req.path === '/my/password' || req.originalUrl === '/api/my/password')) return next();
  return fail(res, 403, '首次登录须先修改初始密码');
});

router.get('/my/apps', (req, res) => {
  const apps = getUserApps(req.user.id);
  // 附加分类名，便于门户按分类分组展示
  const catRows = db.prepare('SELECT id, name FROM app_categories').all();
  const catMap = new Map(catRows.map((c) => [c.id, c.name]));
  ok(res, {
    apps: apps.map((a) => ({
      ...a,
      appType: a.app_type || 'proxy',
      publicUrl: a.public_url || '',
      categoryId: a.category_id || 0,
      categoryName: catMap.get(a.category_id || 0) || '其他应用',
    })),
    categories: catRows.map((c) => ({ id: c.id, name: c.name, description: c.description, sortOrder: c.sort_order }))
      .sort((a, b) => a.sortOrder - b.sortOrder || a.id - b.id),
  });
});
router.get('/my/roles', (req, res) => ok(res, { roles: getUserRoles(req.user.id) }));

router.get('/my/login-logs', (req, res) => {
  const { limit, offset } = pagination(req.query);
  const rows = db.prepare(`
    SELECT id, ip, ua, result, reason, created_at FROM login_logs
    WHERE username = ? ORDER BY id DESC LIMIT ? OFFSET ?
  `).all(req.user.username, limit, offset);
  ok(res, { logs: rows.map((r) => ({ ...r, createdAt: fmtTime(r.created_at) })) });
});

router.post('/my/password', (req, res) => {
  const { oldPassword, newPassword } = req.body || {};
  const row = db.prepare('SELECT password_hash, must_change_password FROM users WHERE id = ?').get(req.user.id);
  if (!row) return fail(res, 400, '账号不存在');
  const mustChange = Number(row.must_change_password) === 1;
  if (mustChange) {
    // 首次登录 / 管理员重置后的强制改密：当前会话已由初始密码验证通过，不再要求重复输入当前密码
    if (!String(newPassword ?? '')) return fail(res, 400, '请输入新密码');
    if (verifyPassword(String(newPassword), row.password_hash)) return fail(res, 400, '新密码不能与原密码相同');
  } else {
    // 主动修改密码：必须校验当前密码
    if (!verifyPassword(oldPassword, row.password_hash)) return fail(res, 400, '原密码不正确');
    if (String(newPassword ?? '') === String(oldPassword ?? '')) return fail(res, 400, '新密码不能与原密码相同');
  }
  const issue = validatePassword(newPassword, req.user.username);
  if (issue) return fail(res, 400, issue);
  db.prepare('UPDATE users SET password_hash = ?, must_change_password = 0 WHERE id = ?').run(hashPassword(newPassword), req.user.id);
  // 安全加固：修改密码后销毁该账号的其它会话（保留当前会话），避免旧凭据继续有效
  db.prepare('DELETE FROM sessions WHERE user_id = ? AND token != ?').run(req.user.id, req.user._token || '');
  ok(res);
});

// ---------- 员工侧 MFA 自助管理 ----------

router.get('/my/mfa', (req, res) => {
  const user = db.prepare('SELECT totp_enabled, force_mfa FROM users WHERE id = ?').get(req.user.id);
  ok(res, {
    enabled: Boolean(user.totp_enabled),
    forceMfa: Boolean(user.force_mfa),
    devices: listTrustedDevices(req.user.id),
  });
});

/** 第一步：生成密钥（未启用），返回 otpauth URI 供扫码 */
router.post('/my/mfa/setup', (req, res) => {
  const user = db.prepare('SELECT username, totp_enabled FROM users WHERE id = ?').get(req.user.id);
  const secret = generateSecret();
  // 暂存到 mfa_pending，用特殊 token；设置流程在 5 分钟内完成
  const setupToken = createMfaPending({ id: req.user.id }, getClientIp(req, config.trustProxy), '', '', 'mfa-setup', 300);
  // 密钥仅在进程内暂存，确认启用后才落库
  mfaSetupStore.set(setupToken, { secret, expiresAt: Date.now() + 300000, userId: req.user.id, attempts: 0 });
  // 内存上限：清理过期项并在超限时淘汰最早条目，避免匿名/重复调用推高内存
  if (mfaSetupStore.size > 1000) {
    const now = Date.now();
    for (const [k, v] of mfaSetupStore) if (v.expiresAt < now) mfaSetupStore.delete(k);
    while (mfaSetupStore.size > 1000) mfaSetupStore.delete(mfaSetupStore.keys().next().value);
  }
  ok(res, { setupToken, secret, uri: otpauthUri(secret, user.username), enabled: Boolean(user.totp_enabled) });
});

// 设置流程的临时密钥存储（进程内，5 分钟有效）
const mfaSetupStore = new Map();

// MFA 敏感操作（关闭 MFA / 重新生成恢复码）失败限速：10 次失败锁定 5 分钟
const mfaCodeFailStore = new Map(); // userId -> { count, until }
function mfaCodeBlocked(userId) {
  const entry = mfaCodeFailStore.get(userId);
  if (!entry) return false;
  if (entry.until && entry.until > Date.now()) return true;
  if (entry.until && entry.until <= Date.now()) mfaCodeFailStore.delete(userId);
  return false;
}
function noteMfaCodeFail(userId) {
  const now = Date.now();
  const entry = mfaCodeFailStore.get(userId);
  if (!entry || (entry.until && entry.until <= now)) {
    mfaCodeFailStore.set(userId, { count: 1, until: 0 });
    return;
  }
  entry.count += 1;
  if (entry.count >= 10) {
    entry.count = 0;
    entry.until = now + 5 * 60 * 1000;
  }
}

/** 生成 MFA 设置二维码 SVG（无需第三方依赖） */
router.get('/my/mfa/qr.svg', (req, res) => {
  const pending = mfaSetupStore.get(String(req.query.token || ''));
  if (!pending || pending.expiresAt < Date.now() || pending.userId !== req.user.id) {
    return res.status(400).type('svg').send('<svg xmlns="http://www.w3.org/2000/svg"/>');
  }
  const { svg: makeSvg } = require('./qrcode');
  const uri = otpauthUri(pending.secret, req.user.username);
  res.type('image/svg+xml').set('Cache-Control', 'no-store').send(makeSvg(uri));
});

/** 第二步：输入验证码确认启用，返回恢复码（仅展示一次） */
router.post('/my/mfa/enable', (req, res) => {
  const { setupToken, code } = req.body || {};
  const pending = mfaSetupStore.get(String(setupToken));
  if (!pending || pending.expiresAt < Date.now() || pending.userId !== req.user.id) {
    return fail(res, 400, '设置会话已过期，请重新获取密钥');
  }
  // 限制绑定流程的验证码尝试次数，防止枚举 6 位动态码
  if (Number(pending.attempts || 0) >= 10) {
    mfaSetupStore.delete(String(setupToken));
    return fail(res, 429, '尝试次数过多，请重新获取二维码');
  }
  if (!verifyCode(pending.secret, code)) {
    pending.attempts = Number(pending.attempts || 0) + 1;
    if (pending.attempts >= 10) mfaSetupStore.delete(String(setupToken));
    return fail(res, 400, '验证码错误，请核对后重试');
  }
  const recovery = generateRecoveryCodes(10);
  db.prepare('UPDATE users SET totp_secret = ?, totp_enabled = 1, totp_last_step = 0 WHERE id = ?').run(pending.secret, req.user.id);
  saveRecoveryCodes(req.user.id, recovery);
  mfaSetupStore.delete(String(setupToken));
  // 完成绑定后解除该账号所有“受限会话”的访问限制
  db.prepare('UPDATE sessions SET mfa_required = 0 WHERE user_id = ?').run(req.user.id);
  ok(res, { recoveryCodes: recovery });
});

router.post('/my/mfa/disable', (req, res) => {
  const { password, code } = req.body || {};
  if (mfaCodeBlocked(req.user.id)) return fail(res, 429, '尝试次数过多，请 5 分钟后再试');
  const user = db.prepare('SELECT password_hash, totp_secret, totp_enabled FROM users WHERE id = ?').get(req.user.id);
  if (!verifyPassword(password, user.password_hash)) { noteMfaCodeFail(req.user.id); return fail(res, 400, '登录密码错误'); }
  if (user.totp_enabled) {
    const checked = verifyMfa(req.user.id, user.totp_secret, code);
    if (!checked.ok) {
      noteMfaCodeFail(req.user.id);
      return fail(res, 400, checked.replay ? '该验证码已使用，请等待下一个动态码' : '验证码或恢复码错误');
    }
  }
  db.prepare("UPDATE users SET totp_enabled = 0, totp_secret = '', totp_last_step = 0 WHERE id = ?").run(req.user.id);
  db.prepare('DELETE FROM recovery_codes WHERE user_id = ?').run(req.user.id);
  mfaCodeFailStore.delete(req.user.id);
  ok(res);
});

router.get('/my/mfa/recovery-codes', (req, res) => {
  const remaining = db.prepare('SELECT COUNT(*) AS n FROM recovery_codes WHERE user_id = ? AND used = 0').get(req.user.id).n;
  ok(res, { remaining });
});

router.post('/my/mfa/recovery-codes/regenerate', (req, res) => {
  const { code } = req.body || {};
  if (mfaCodeBlocked(req.user.id)) return fail(res, 429, '尝试次数过多，请 5 分钟后再试');
  const user = db.prepare('SELECT totp_secret FROM users WHERE id = ?').get(req.user.id);
  const checked = verifyMfa(req.user.id, user.totp_secret, code);
  if (!checked.ok) {
    noteMfaCodeFail(req.user.id);
    return fail(res, 400, checked.replay ? '该验证码已使用，请等待下一个动态码' : '验证码错误');
  }
  mfaCodeFailStore.delete(req.user.id);
  const recovery = generateRecoveryCodes(10);
  saveRecoveryCodes(req.user.id, recovery);
  ok(res, { recoveryCodes: recovery });
});

router.delete('/my/mfa/devices/:id', (req, res) => {
  const removed = removeTrustedDevice(req.user.id, safeInt(req.params.id));
  if (!removed) return fail(res, 404, '设备不存在');
  ok(res);
});

// ---------- 员工侧邮箱与验证码自助管理 ----------

/** 当前账号邮箱状态：绑定情况、是否开启邮箱验证码登录、SMTP 是否就绪 */
router.get('/my/email', (req, res) => {
  const user = db.prepare('SELECT email, email_verified, email_mfa FROM users WHERE id = ?').get(req.user.id) || {};
  ok(res, {
    email: user.email || '',
    verified: Boolean(user.email_verified),
    emailMfa: Boolean(user.email_mfa),
    smtpReady: emailOtp.smtpReady(),
    loginEnabled: emailOtp.loginEmailEnabled(),
    cooldown: emailOtp.RESEND_COOLDOWN_SEC,
  });
});

/** 发送邮箱绑定验证码：校验格式与占用后向目标邮箱发送 6 位验证码 */
router.post('/my/email/send', async (req, res) => {
  const email = emailOtp.normalizeEmail(req.body?.email);
  if (!email) return fail(res, 400, '请输入正确的邮箱地址');
  if (!emailOtp.smtpReady()) return fail(res, 400, '管理员尚未配置 SMTP 邮件服务，暂无法发送验证码');
  const used = db.prepare('SELECT 1 FROM users WHERE email = ? AND id != ? AND email_verified = 1 LIMIT 1').get(email, req.user.id);
  if (used) return fail(res, 400, '该邮箱已被其他账号绑定');
  const result = await emailOtp.issueEmailCode({
    userId: req.user.id, email, purpose: 'bind', username: req.user.username, scene: '绑定邮箱',
  });
  if (!result.ok) return fail(res, result.retryAfter ? 429 : 400, result.error);
  ok(res, { sent: true, maskedEmail: emailOtp.maskEmail(email), cooldown: result.cooldown, expiresIn: result.expiresIn });
});

/** 校验绑定验证码：通过后写入邮箱并标记已验证，默认开启邮箱验证码登录 */
router.post('/my/email/verify', (req, res) => {
  const checked = emailOtp.verifyEmailCode(req.user.id, 'bind', req.body?.code);
  if (!checked.ok) return fail(res, 400, checked.error);
  const email = checked.email;
  if (db.prepare('SELECT 1 FROM users WHERE email = ? AND id != ? AND email_verified = 1 LIMIT 1').get(email, req.user.id)) {
    return fail(res, 400, '该邮箱已被其他账号绑定');
  }
  db.prepare('UPDATE users SET email = ?, email_verified = 1, email_mfa = 1 WHERE id = ?').run(email, req.user.id);
  // 更换邮箱后，此前发往旧邮箱的登录验证码立即作废
  emailOtp.invalidateCodes(req.user.id, 'login');
  ok(res, { email, verified: true, emailMfa: true });
});

/** 开启 / 关闭「登录时使用邮箱验证码」 */
router.post('/my/email/mfa', (req, res) => {
  const enabled = Boolean(req.body?.enabled);
  const user = db.prepare('SELECT email, email_verified, email_mfa, totp_enabled, force_mfa FROM users WHERE id = ?').get(req.user.id);
  if (!user || !user.email || !user.email_verified) return fail(res, 400, '请先绑定并验证邮箱');
  // 系统强制双因素且尚未绑定验证器时，不允许关闭邮箱验证码（否则将失去第二因子）
  if (!enabled && !user.totp_enabled && (getSetting('mfa_mode') === 'required' || user.force_mfa)) {
    return fail(res, 400, '系统已强制启用双因素认证，请先绑定验证器后再关闭邮箱验证码');
  }
  db.prepare('UPDATE users SET email_mfa = ? WHERE id = ?').run(enabled ? 1 : 0, req.user.id);
  ok(res, { emailMfa: enabled });
});

/** 解绑邮箱：清除邮箱与登录开关，并作废所有未使用验证码 */
router.delete('/my/email', (req, res) => {
  const user = db.prepare('SELECT email, email_mfa, totp_enabled, force_mfa FROM users WHERE id = ?').get(req.user.id);
  if (!user || !user.email) return fail(res, 400, '尚未绑定邮箱');
  if (!user.totp_enabled && (getSetting('mfa_mode') === 'required' || user.force_mfa)) {
    return fail(res, 400, '系统已强制启用双因素认证，请先绑定验证器后再解绑邮箱');
  }
  db.prepare("UPDATE users SET email = '', email_verified = 0, email_mfa = 0 WHERE id = ?").run(req.user.id);
  emailOtp.invalidateCodes(req.user.id);
  ok(res);
});

// ==================== 管理侧 ====================

router.use('/admin', requireAdmin);

router.get('/admin/overview', (req, res) => {
  const oneDayAgo = nowSec() - 86400;
  ok(res, {
    overview: {
      userCount: db.prepare('SELECT COUNT(*) n FROM users').get().n,
      appCount: db.prepare('SELECT COUNT(*) n FROM apps').get().n,
      roleCount: db.prepare('SELECT COUNT(*) n FROM roles').get().n,
      groupCount: db.prepare('SELECT COUNT(*) n FROM user_groups').get().n,
      loginToday: db.prepare("SELECT COUNT(*) n FROM login_logs WHERE created_at >= ? AND result = 'success'").get(oneDayAgo).n,
      accessToday: db.prepare('SELECT COUNT(*) n FROM access_logs WHERE created_at >= ?').get(oneDayAgo).n,
      alertCount: db.prepare('SELECT COUNT(*) n FROM alerts WHERE handled = 0').get().n,
      mfaUsers: db.prepare('SELECT COUNT(*) n FROM users WHERE totp_enabled = 1').get().n,
      policyCount: db.prepare('SELECT COUNT(*) n FROM policies WHERE enabled = 1').get().n,
    },
  });
});

/** 管理员录入邮箱时校验：允许留空；非空必须是合法邮箱（转小写） */
function adminEmail(value) {
  const raw = String(value ?? '').trim();
  if (!raw) return { ok: true, value: '' };
  const email = emailOtp.normalizeEmail(raw);
  return email ? { ok: true, value: email } : { ok: false };
}

function listUsers() {
  const rows = db.prepare(`
    SELECT id, username, real_name, status, is_admin, must_change_password, failed_attempts, locked_until, created_at,
      totp_enabled, force_mfa, account_type, valid_from, valid_until, last_ip,
      email, email_verified, email_mfa
    FROM users ORDER BY id
  `).all();
  return rows.map((u) => ({
    ...u,
    isAdmin: Boolean(u.is_admin),
    mustChangePassword: Boolean(u.must_change_password),
    totpEnabled: Boolean(u.totp_enabled),
    forceMfa: Boolean(u.force_mfa),
    emailVerified: Boolean(u.email_verified),
    emailMfa: Boolean(u.email_mfa),
    locked: u.locked_until > nowSec(),
    accountExpired: u.account_type === 'temporary' && u.valid_until && nowSec() > u.valid_until,
    roles: db.prepare(`
      SELECT r.id, r.name FROM roles r
      JOIN user_roles ur ON ur.role_id = r.id WHERE ur.user_id = ? ORDER BY r.id
    `).all(u.id),
    groups: db.prepare(`
      SELECT g.id, g.name, g.parent_id FROM user_groups g
      JOIN user_group_members m ON m.group_id = g.id WHERE m.user_id = ? ORDER BY g.id
    `).all(u.id),
  }));
}

/** 覆盖式写入账号所属分组（忽略不存在的分组 ID） */
function replaceUserGroups(userId, groupIds) {
  db.prepare('DELETE FROM user_group_members WHERE user_id = ?').run(userId);
  const ins = db.prepare('INSERT OR IGNORE INTO user_group_members (user_id, group_id) VALUES (?, ?)');
  const exists = db.prepare('SELECT 1 FROM user_groups WHERE id = ?');
  for (const gid of Array.isArray(groupIds) ? groupIds : []) {
    const g = safeInt(gid);
    if (g && exists.get(g)) ins.run(userId, g);
  }
}

router.get('/admin/users', (req, res) => ok(res, { users: listUsers() }));

function accountWindow(body) {
  const accountType = body.accountType === 'temporary' ? 'temporary' : 'permanent';
  if (accountType !== 'temporary') return { accountType, validFrom: 0, validUntil: 0 };
  const from = dayToTs(body.validFrom) || 0;
  const untilRaw = dayToTs(body.validUntil);
  const until = untilRaw ? untilRaw + 86399 : 0;
  if (from && until && from > until) return null;
  return { accountType, validFrom: from, validUntil: until };
}

router.post('/admin/users', (req, res) => {
  const { username, password, realName, roleIds, isAdmin, forceMfa } = req.body || {};
  const name = safeStr(username, 64);
  if (!name) return fail(res, 400, '请输入账号');
  if (db.prepare('SELECT 1 FROM users WHERE username = ?').get(name)) return fail(res, 400, '账号已存在');
  const pwd = String(password || '');
  const issue = validatePassword(pwd, name);
  if (issue) return fail(res, 400, issue);
  const window = accountWindow(req.body || {});
  if (!window) return fail(res, 400, '临时账号有效期起止时间不合法');
  const emailChecked = adminEmail(req.body?.email);
  if (!emailChecked.ok) return fail(res, 400, '邮箱地址格式不正确');
  const email = emailChecked.value;
  if (email && db.prepare('SELECT 1 FROM users WHERE email = ? AND email_verified = 1 LIMIT 1').get(email)) {
    return fail(res, 400, '该邮箱已被其他账号绑定');
  }

  const create = transaction(() => {
    const info = db.prepare(`
      INSERT INTO users (username, password_hash, real_name, status, is_admin, force_mfa,
        account_type, valid_from, valid_until, created_at, email, email_verified)
      VALUES (?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(name, hashPassword(pwd), safeStr(realName, 50), isAdmin ? 1 : 0,
      forceMfa ? 1 : 0, window.accountType, window.validFrom, window.validUntil, nowSec(),
      email, email ? 1 : 0);
    const uid = Number(info.lastInsertRowid);
    for (const rid of Array.isArray(roleIds) ? roleIds : []) {
      db.prepare('INSERT OR IGNORE INTO user_roles (user_id, role_id) VALUES (?, ?)').run(uid, safeInt(rid));
    }
    replaceUserGroups(uid, Array.isArray(req.body?.groupIds) ? req.body.groupIds : []);
    return uid;
  });
  ok(res, { id: create() });
});

router.put('/admin/users/:id', (req, res) => {
  const id = safeInt(req.params.id);
  const target = db.prepare('SELECT * FROM users WHERE id = ?').get(id);
  if (!target) return fail(res, 404, '账号不存在');
  const body = req.body || {};
  if (target.id === req.user.id && body.status === 0) return fail(res, 400, '不能禁用当前登录账号');
  if (target.id === req.user.id && body.isAdmin === false) return fail(res, 400, '不能取消自己的管理员身份');

  const window = accountWindow(body);
  if (!window) return fail(res, 400, '临时账号有效期起止时间不合法');
  // 管理员可代设 / 修改邮箱；邮箱变更视为已验证（由管理员担保），清空则同时关闭邮箱验证码登录
  let nextEmail;
  if (body.email !== undefined) {
    const checked = adminEmail(body.email);
    if (!checked.ok) return fail(res, 400, '邮箱地址格式不正确');
    nextEmail = checked.value;
    if (nextEmail && nextEmail !== String(target.email || '')) {
      if (db.prepare('SELECT 1 FROM users WHERE email = ? AND id != ? AND email_verified = 1 LIMIT 1').get(nextEmail, id)) {
        return fail(res, 400, '该邮箱已被其他账号绑定');
      }
    }
  }

  transaction(() => {
    db.prepare(`UPDATE users SET real_name = ?, status = ?, is_admin = ?, force_mfa = ?,
      account_type = ?, valid_from = ?, valid_until = ? WHERE id = ?`).run(
      body.realName === undefined ? target.real_name : safeStr(body.realName, 50),
      body.status === undefined ? target.status : (body.status ? 1 : 0),
      body.isAdmin === undefined ? target.is_admin : (body.isAdmin ? 1 : 0),
      body.forceMfa === undefined ? target.force_mfa : (body.forceMfa ? 1 : 0),
      window.accountType, window.validFrom, window.validUntil,
      id,
    );
    if (nextEmail !== undefined) {
      db.prepare('UPDATE users SET email = ?, email_verified = ?, email_mfa = ? WHERE id = ?').run(
        nextEmail, nextEmail ? 1 : 0, nextEmail ? target.email_mfa : 0, id,
      );
      if (nextEmail !== String(target.email || '')) emailOtp.invalidateCodes(id);
    }
    if (Array.isArray(body.roleIds)) {
      db.prepare('DELETE FROM user_roles WHERE user_id = ?').run(id);
      const ins = db.prepare('INSERT OR IGNORE INTO user_roles (user_id, role_id) VALUES (?, ?)');
      for (const rid of body.roleIds) ins.run(id, safeInt(rid));
    }
    if (Array.isArray(body.groupIds)) replaceUserGroups(id, body.groupIds);
  })();
  ok(res);
});

router.delete('/admin/users/:id', (req, res) => {
  const id = safeInt(req.params.id);
  if (id === req.user.id) return fail(res, 400, '不能删除当前登录账号');
  db.prepare('DELETE FROM users WHERE id = ?').run(id);
  ok(res);
});

router.post('/admin/users/:id/reset-password', (req, res) => {
  const id = safeInt(req.params.id);
  const pwd = String(req.body?.password || '');
  const target = db.prepare('SELECT username FROM users WHERE id = ?').get(id);
  const issue = validatePassword(pwd, target?.username || '');
  if (issue) return fail(res, 400, issue);
  const info = db.prepare('UPDATE users SET password_hash = ?, failed_attempts = 0, locked_until = 0, must_change_password = 1 WHERE id = ?')
    .run(hashPassword(pwd), id);
  if (!info.changes) return fail(res, 404, '账号不存在');
  // 重置密码后撤销该账号的所有现有会话，避免旧会话继续有效
  db.prepare('DELETE FROM sessions WHERE user_id = ?').run(id);
  ok(res);
});

router.post('/admin/users/import', (req, res) => {
  const list = Array.isArray(req.body?.users) ? req.body.users : [];
  let created = 0;
  let skipped = 0;
  const skippedDetails = [];
  const roleWarnings = [];
  // 预先索引角色名，避免逐行查询并便于收集未匹配项
  const roleByName = new Map();
  for (const r of db.prepare('SELECT id, name FROM roles').all()) roleByName.set(r.name, r.id);
  transaction(() => {
    for (let i = 0; i < list.length; i += 1) {
      const item = list[i] || {};
      const line = i + 1;
      const name = safeStr(item.username, 64);
      const pwd = String(item.password || '');
      if (!name) {
        skipped += 1; skippedDetails.push(`第 ${line} 行：账号为空`); continue;
      }
      const pwdIssue = validatePassword(pwd, name);
      if (pwdIssue) {
        skipped += 1; skippedDetails.push(`第 ${line} 行「${name}」：${pwdIssue}`); continue;
      }
      if (db.prepare('SELECT 1 FROM users WHERE username = ?').get(name)) {
        skipped += 1; skippedDetails.push(`第 ${line} 行「${name}」：账号已存在`); continue;
      }
      const emailChecked = adminEmail(item.email);
      const email = emailChecked.ok ? emailChecked.value : '';
      const info = db.prepare(`
        INSERT INTO users (username, password_hash, real_name, status, is_admin, created_at, email, email_verified)
        VALUES (?, ?, ?, 1, 0, ?, ?, ?)
      `).run(name, hashPassword(pwd), safeStr(item.realName, 50), nowSec(), email, email ? 1 : 0);
      const uid = Number(info.lastInsertRowid);
      const requestedRoles = Array.isArray(item.roles) ? item.roles : [];
      const unmatched = [];
      for (const roleName of requestedRoles) {
        const rn = safeStr(roleName, 64);
        const roleId = roleByName.get(rn);
        if (roleId === undefined) { unmatched.push(rn); continue; }
        db.prepare('INSERT OR IGNORE INTO user_roles (user_id, role_id) VALUES (?, ?)').run(uid, roleId);
      }
      if (unmatched.length) {
        roleWarnings.push(`第 ${line} 行「${name}」：角色 ${unmatched.join('、')} 不存在，已跳过该角色`);
      }
      created += 1;
    }
  })();
  ok(res, { created, skipped, skippedDetails, roleWarnings });
});

// ---------- 角色管理 ----------

router.get('/admin/roles', (req, res) => {
  const rows = db.prepare(`
    SELECT r.id, r.name, r.description, r.created_at,
      (SELECT COUNT(*) FROM user_roles ur WHERE ur.role_id = r.id) AS user_count,
      (SELECT COUNT(*) FROM role_apps ra WHERE ra.role_id = r.id) AS app_count
    FROM roles r ORDER BY r.id
  `).all();
  const roles = rows.map((r) => ({
    ...r,
    appIds: db.prepare('SELECT app_id FROM role_apps WHERE role_id = ?').all(r.id).map((x) => x.app_id),
  }));
  ok(res, { roles });
});

router.post('/admin/roles', (req, res) => {
  const name = safeStr(req.body?.name, 64);
  if (!name) return fail(res, 400, '请输入角色名称');
  if (db.prepare('SELECT 1 FROM roles WHERE name = ?').get(name)) return fail(res, 400, '角色名称已存在');
  const info = db.prepare('INSERT INTO roles (name, description, created_at) VALUES (?, ?, ?)')
    .run(name, safeStr(req.body?.description, 200), nowSec());
  ok(res, { id: Number(info.lastInsertRowid) });
});

router.put('/admin/roles/:id', (req, res) => {
  const id = safeInt(req.params.id);
  if (!db.prepare('SELECT 1 FROM roles WHERE id = ?').get(id)) return fail(res, 404, '角色不存在');
  db.prepare('UPDATE roles SET name = ?, description = ? WHERE id = ?')
    .run(safeStr(req.body?.name, 64), safeStr(req.body?.description, 200), id);
  ok(res);
});

router.delete('/admin/roles/:id', (req, res) => {
  db.prepare('DELETE FROM roles WHERE id = ?').run(safeInt(req.params.id));
  ok(res);
});

router.put('/admin/roles/:id/apps', (req, res) => {
  const id = safeInt(req.params.id);
  if (!db.prepare('SELECT 1 FROM roles WHERE id = ?').get(id)) return fail(res, 404, '角色不存在');
  transaction(() => {
    db.prepare('DELETE FROM role_apps WHERE role_id = ?').run(id);
    const ins = db.prepare('INSERT OR IGNORE INTO role_apps (role_id, app_id) VALUES (?, ?)');
    for (const appId of (Array.isArray(req.body?.appIds) ? req.body.appIds : [])) {
      ins.run(id, safeInt(appId));
    }
  })();
  ok(res);
});

// ---------- 应用管理 ----------

const HEADER_NAME_RE = /^[A-Za-z0-9!#$%&'*+.^_`|~-]{1,64}$/;

/**
 * 校验并规范化自定义 Header 规则。
 * 规则格式：{ direction: 'request'|'response', action: 'set'|'remove', name, value }
 * value 支持占位符：{username} / {userId} / {roles} / {ip} / {appId} / {appName}
 */
function normalizeHeaderRules(input, fallback = []) {
  if (input === undefined) {
    if (!fallback) return { rules: [], error: '' };
    try {
      const parsed = JSON.parse(String(fallback || '[]'));
      return normalizeHeaderRules(Array.isArray(parsed) ? parsed : [], []);
    } catch {
      return { rules: [], error: '' };
    }
  }
  if (!Array.isArray(input)) return { rules: [], error: 'Header 规则格式不合法' };
  if (input.length > 30) return { rules: [], error: 'Header 规则最多 30 条' };
  const rules = [];
  for (const item of input) {
    const r = item || {};
    const direction = String(r.direction || 'request');
    const action = String(r.action || 'set');
    const name = safeStr(r.name, 64);
    if (!['request', 'response'].includes(direction)) return { rules: [], error: 'Header 方向只能是 request 或 response' };
    if (!['set', 'remove'].includes(action)) return { rules: [], error: 'Header 操作只能是 set 或 remove' };
    if (!HEADER_NAME_RE.test(name)) return { rules: [], error: `Header 名称不合法：${name || '(空)'}` };
    if (isForbiddenHeader(name, direction)) return { rules: [], error: `禁止自定义该 Header：${name}` };
    const value = action === 'remove' ? '' : safeStr(r.value, 500);
    if (action === 'set' && !value) return { rules: [], error: `Header「${name}」的值不能为空` };
    if (/[\r\n\0]/.test(value)) return { rules: [], error: `Header「${name}」的值含非法字符` };
    rules.push({ direction, action, name, value });
  }
  return { rules, error: '' };
}

function parseHeaderRules(raw) {
  try {
    const parsed = JSON.parse(String(raw || '[]'));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

/** 校验公网应用直达地址：仅允许 http/https，不接受内嵌账号密码或控制字符 */
function normalizePublicUrl(raw) {
  const s = safeStr(raw, 1000);
  if (!s || /[\r\n\0]/.test(s)) return '';
  try {
    const u = new URL(s);
    if (!['http:', 'https:'].includes(u.protocol)) return '';
    if (u.username || u.password) return '';
    return s;
  } catch {
    return '';
  }
}

const BYPASS_METHODS = ['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'HEAD'];
const DOMAIN_RE = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$/;

/** 解析接入域名列表（数组或逗号/换行/空白分隔字符串），返回规范化结果 */
function normalizeDomainList(raw) {
  let items = [];
  if (Array.isArray(raw)) items = raw;
  else items = String(raw ?? '').split(/[\s,;，；]+/);
  const list = [];
  for (const it of items) {
    let d = String(it ?? '').trim().toLowerCase();
    if (!d) continue;
    if (/^https?:\/\//.test(d)) return { list: [], error: '接入域名只填域名本身，不要带 http:// 或 https:// 前缀' };
    if (/[/?#:\s]/.test(d)) return { list: [], error: '接入域名只填域名本身，不要带端口、路径或查询参数' };
    d = d.replace(/\.$/, '');
    if (d.length > 253 || !DOMAIN_RE.test(d)) return { list: [], error: `接入域名「${it}」不是合法域名` };
    if (!list.includes(d)) list.push(d);
  }
  if (list.length > 20) return { list: [], error: '单个应用最多绑定 20 个接入域名' };
  return { list, error: '', text: list.join(',') };
}

/** 解析已存储的匿名回调路径 JSON（容错返回数组） */
function parseStoredBypassPaths(raw) {
  try {
    const arr = JSON.parse(String(raw || '[]'));
    return Array.isArray(arr) ? arr : [];
  } catch {
    return [];
  }
}

/** 校验匿名回调路径白名单：精确路径或以 /* 结尾的前缀，按方法匹配 */
function normalizeBypassPaths(raw) {
  let arr = raw;
  if (typeof raw === 'string') {
    if (!raw.trim()) arr = [];
    else {
      try { arr = JSON.parse(raw); } catch { return { list: [], error: '匿名回调路径配置格式不合法', json: '[]' }; }
    }
  }
  if (arr === undefined || arr === null) arr = [];
  if (!Array.isArray(arr)) return { list: [], error: '匿名回调路径配置格式不合法', json: '[]' };
  if (arr.length > 30) return { list: [], error: '匿名回调路径最多配置 30 条', json: '[]' };
  const list = [];
  for (const item of arr) {
    if (!item || typeof item !== 'object') return { list: [], error: '匿名回调路径条目格式不合法', json: '[]' };
    const p = safeStr(item.path, 300);
    if (!p) return { list: [], error: '匿名回调路径不能为空', json: '[]' };
    if (!p.startsWith('/')) return { list: [], error: `匿名回调路径「${p}」必须以 / 开头`, json: '[]' };
    if (p === '/' || p === '/*') return { list: [], error: '不允许把整站根路径设为匿名回调路径', json: '[]' };
    if (/[\s?#\\]|\.\./.test(p)) return { list: [], error: `匿名回调路径「${p}」不能包含查询串、空格、反斜杠或 ..`, json: '[]' };
    if (p.includes('*') && !/\/\*$/.test(p)) return { list: [], error: `匿名回调路径「${p}」仅支持精确路径或以 /* 结尾的前缀`, json: '[]' };
    const base = p.endsWith('/*') ? p.slice(0, -2) : p;
    if (!base || base === '/') return { list: [], error: '匿名回调路径范围过大', json: '[]' };
    const rawMethods = Array.isArray(item.methods) ? item.methods : ['GET', 'POST'];
    const methods = [...new Set(rawMethods.map((m) => String(m || '').toUpperCase()).filter((m) => BYPASS_METHODS.includes(m)))];
    if (!methods.length) return { list: [], error: `匿名回调路径「${p}」至少选择一种请求方法`, json: '[]' };
    const ipWhitelist = safeStr(item.ipWhitelist, 500);
    const note = safeStr(item.note, 100);
    list.push({
      path: p.endsWith('/*') ? `${base}/*` : base,
      methods,
      ipWhitelist,
      note,
    });
  }
  return { list, error: '', json: JSON.stringify(list) };
}

function normalizeApp(body, existing = {}) {
  const pick = (key, oldKey, max = 200) =>
    body[key] === undefined ? String(existing[oldKey] || '') : safeStr(body[key], max);
  const appType = body.appType === undefined ? String(existing.app_type || 'proxy') : String(body.appType);
  if (!['proxy', 'public'].includes(appType)) return { error: '应用类型不合法' };

  if (appType === 'public') {
    const rawPublic = body.publicUrl === undefined ? String(existing.public_url || '') : body.publicUrl;
    const publicUrl = normalizePublicUrl(rawPublic);
    if (!publicUrl) return null;
    return {
      appType: 'public',
      publicUrl,
      name: pick('name', 'name', 64) || '未命名应用',
      icon: pick('icon', 'icon', 200),
      description: pick('description', 'description', 500),
      categoryId: body.categoryId === undefined ? safeInt(existing.category_id, 0) : Math.max(safeInt(body.categoryId, 0), 0),
      targetUrl: '',
      pathPrefix: '',
      warning: '',
      timeoutMs: 30000,
      passCookie: 1,
      skipTlsVerify: 0,
      enabled: body.enabled === undefined ? (existing.enabled ?? 1) : (body.enabled ? 1 : 0),
      // 公网应用不经过网关代理，代理增强相关能力一律关闭
      watermarkEnabled: 0,
      maskSensitive: 0,
      ssoEnabled: 0,
      ssoUserField: '',
      ssoPassField: '',
      ssoUsername: '',
      ssoPasswordEnc: '',
      ssoAutoSubmit: 0,
      headerRulesJson: '[]',
      upstreamProxy: '',
      domains: '',
      bypassPathsJson: '[]',
      error: '',
    };
  }

  const rawTarget = safeStr(body.targetUrl ?? existing.target_url, 500);
  const rawPrefix = body.pathPrefix === undefined
    ? String(existing.path_prefix || '') : safeStr(body.pathPrefix, 200);
  const normalized = normalizeBackend(rawTarget, rawPrefix);
  if (!normalized) return null;
  const headerResult = normalizeHeaderRules(body.headerRules, existing.headers_json);
  const proxyRaw = body.upstreamProxy === undefined
    ? String(existing.upstream_proxy || '') : safeStr(body.upstreamProxy, 300);
  const upstreamProxy = proxyRaw ? normalizeProxyUrl(proxyRaw) : '';
  const domainResult = normalizeDomainList(body.domains === undefined ? String(existing.domains || '') : body.domains);
  const bypassResult = normalizeBypassPaths(body.bypassPaths === undefined ? String(existing.bypass_paths || '[]') : body.bypassPaths);
  const error = headerResult.error
    || (proxyRaw && !upstreamProxy ? '内层代理地址必须是合法的 HTTP/HTTPS URL' : '')
    || domainResult.error || bypassResult.error;
  return {
    appType: 'proxy',
    publicUrl: '',
    name: pick('name', 'name', 64) || '未命名应用',
    icon: pick('icon', 'icon', 200),
    description: pick('description', 'description', 500),
    categoryId: body.categoryId === undefined ? safeInt(existing.category_id, 0) : Math.max(safeInt(body.categoryId, 0), 0),
    targetUrl: normalized.targetUrl,
    pathPrefix: normalized.pathPrefix,
    warning: normalized.warning,
    timeoutMs: Math.min(Math.max(safeInt(body.timeoutMs ?? existing.timeout_ms, 30000), 1000), 300000),
    passCookie: body.passCookie === undefined ? (existing.pass_cookie ?? 1) : (body.passCookie ? 1 : 0),
    skipTlsVerify: body.skipTlsVerify === undefined ? (existing.skip_tls_verify ?? 0) : (body.skipTlsVerify ? 1 : 0),
    enabled: body.enabled === undefined ? (existing.enabled ?? 1) : (body.enabled ? 1 : 0),
    // 二期：水印 / 脱敏 / SSO 代填
    watermarkEnabled: body.watermarkEnabled === undefined ? (existing.watermark_enabled ?? 0) : (body.watermarkEnabled ? 1 : 0),
    maskSensitive: body.maskSensitive === undefined ? (existing.mask_sensitive ?? 0) : (body.maskSensitive ? 1 : 0),
    ssoEnabled: body.ssoEnabled === undefined ? (existing.sso_enabled ?? 0) : (body.ssoEnabled ? 1 : 0),
    ssoUserField: pick('ssoUserField', 'sso_user_field', 100),
    ssoPassField: pick('ssoPassField', 'sso_pass_field', 100),
    ssoUsername: pick('ssoUsername', 'sso_username', 200),
    ssoAutoSubmit: body.ssoAutoSubmit === undefined ? (existing.sso_auto_submit ?? 1) : (body.ssoAutoSubmit ? 1 : 0),
    ssoPasswordEnc: body.ssoPassword
      ? encryptSecret(safeStr(body.ssoPassword, 200))
      : String(existing.sso_password_enc || ''),
    // 代理增强：Header 规则与内层代理
    headerRulesJson: headerResult.error ? '' : JSON.stringify(headerResult.rules),
    upstreamProxy,
    // 域名模式与匿名回调路径（仅代理应用有效）
    domains: domainResult.error ? '' : domainResult.text,
    bypassPathsJson: bypassResult.error ? '[]' : bypassResult.json,
    error,
  };
}

router.get('/admin/apps', (req, res) => {
  const type = String(req.query.type || '').trim();
  const filter = type === 'public' || type === 'proxy';
  const rows = db.prepare(`
    SELECT a.*,
      (SELECT COUNT(*) FROM role_apps ra WHERE ra.app_id = a.id) AS role_count,
      (SELECT COUNT(*) FROM user_apps ua WHERE ua.app_id = a.id) AS direct_user_count,
      (SELECT COUNT(*) FROM user_group_apps ga WHERE ga.app_id = a.id) AS group_count
    FROM apps a ${filter ? 'WHERE a.app_type = ?' : ''} ORDER BY a.id
  `).all(...(filter ? [type] : []));
  // 不向前端下发加密后的密码串，仅告知是否已配置
  const apps = rows.map((r) => {
    const { sso_password_enc, ...rest } = r;
    return {
      ...rest,
      appType: rest.app_type || 'proxy',
      publicUrl: rest.public_url || '',
      ssoPasswordSet: Boolean(sso_password_enc),
      headerRules: parseHeaderRules(rest.headers_json),
      upstreamProxy: String(rest.upstream_proxy || ''),
      domains: String(rest.domains || ''),
      bypassPaths: parseStoredBypassPaths(rest.bypass_paths),
    };
  });
  ok(res, { apps });
});

/** 校验接入域名是否已被其他应用占用（同一域名只能绑定一个应用） */
function domainConflictMessage(domainsText, excludeId = 0) {
  const wanted = String(domainsText || '').split(',').map((s) => s.trim()).filter(Boolean);
  if (!wanted.length) return '';
  const rows = db.prepare("SELECT id, name, domains FROM apps WHERE id != ? AND domains != ''").all(excludeId);
  for (const row of rows) {
    const bound = String(row.domains || '').split(',').map((s) => s.trim());
    const hit = wanted.find((d) => bound.includes(d));
    if (hit) return `接入域名「${hit}」已被应用「${row.name}」(#${row.id}) 绑定，请先解绑后再试`;
  }
  return '';
}

router.post('/admin/apps', (req, res) => {
  const a = normalizeApp(req.body || {});
  if (!a) {
    const isPublic = String(req.body?.appType || '') === 'public';
    return fail(res, 400, isPublic ? '公网地址必须是合法的 HTTP/HTTPS 地址（不含账号密码）' : '后端地址必须是合法的 HTTP/HTTPS URL');
  }
  if (a.error) return fail(res, 400, a.error);
  const conflict = domainConflictMessage(a.domains, 0);
  if (conflict) return fail(res, 400, conflict);
  const now = nowSec();
  const info = db.prepare(`
    INSERT INTO apps (name, icon, description, category_id, app_type, public_url, target_url, path_prefix, timeout_ms,
      pass_cookie, skip_tls_verify, enabled, watermark_enabled, mask_sensitive,
      sso_enabled, sso_user_field, sso_pass_field, sso_username, sso_password_enc, sso_auto_submit,
      headers_json, upstream_proxy, domains, bypass_paths, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(a.name, a.icon, a.description, a.categoryId, a.appType, a.publicUrl, a.targetUrl, a.pathPrefix, a.timeoutMs,
    a.passCookie, a.skipTlsVerify, a.enabled, a.watermarkEnabled, a.maskSensitive,
    a.ssoEnabled, a.ssoUserField, a.ssoPassField, a.ssoUsername, a.ssoPasswordEnc, a.ssoAutoSubmit,
    a.headerRulesJson, a.upstreamProxy, a.domains, a.bypassPathsJson, now, now);
  ok(res, {
    id: Number(info.lastInsertRowid), appType: a.appType,
    warning: a.warning, targetUrl: a.targetUrl, pathPrefix: a.pathPrefix, publicUrl: a.publicUrl,
    domains: a.domains, bypassPaths: parseStoredBypassPaths(a.bypassPathsJson),
  });
});

router.put('/admin/apps/:id', (req, res) => {
  const id = safeInt(req.params.id);
  const existing = db.prepare('SELECT * FROM apps WHERE id = ?').get(id);
  if (!existing) return fail(res, 404, '应用不存在');
  if (req.body?.appType !== undefined && String(req.body.appType) !== String(existing.app_type || 'proxy')) {
    return fail(res, 400, '不支持切换应用类型，请新建对应类型的应用');
  }
  const a = normalizeApp(req.body || {}, existing);
  if (!a) {
    const isPublic = String(existing.app_type || 'proxy') === 'public';
    return fail(res, 400, isPublic ? '公网地址必须是合法的 HTTP/HTTPS 地址（不含账号密码）' : '后端地址必须是合法的 HTTP/HTTPS URL');
  }
  if (a.error) return fail(res, 400, a.error);
  const conflict = domainConflictMessage(a.domains, id);
  if (conflict) return fail(res, 400, conflict);
  db.prepare(`
    UPDATE apps SET name=?, icon=?, description=?, category_id=?, app_type=?, public_url=?, target_url=?, path_prefix=?, timeout_ms=?,
      pass_cookie=?, skip_tls_verify=?, enabled=?, watermark_enabled=?, mask_sensitive=?,
      sso_enabled=?, sso_user_field=?, sso_pass_field=?, sso_username=?, sso_password_enc=?,
      sso_auto_submit=?, headers_json=?, upstream_proxy=?, domains=?, bypass_paths=?, updated_at=? WHERE id=?
  `).run(a.name, a.icon, a.description, a.categoryId, a.appType, a.publicUrl, a.targetUrl, a.pathPrefix, a.timeoutMs,
    a.passCookie, a.skipTlsVerify, a.enabled, a.watermarkEnabled, a.maskSensitive,
    a.ssoEnabled, a.ssoUserField, a.ssoPassField, a.ssoUsername, a.ssoPasswordEnc,
    a.ssoAutoSubmit, a.headerRulesJson, a.upstreamProxy, a.domains, a.bypassPathsJson, nowSec(), id);
  ok(res, {
    appType: a.appType, warning: a.warning, targetUrl: a.targetUrl,
    pathPrefix: a.pathPrefix, publicUrl: a.publicUrl,
    domains: a.domains, bypassPaths: parseStoredBypassPaths(a.bypassPathsJson),
  });
});

router.delete('/admin/apps/:id', (req, res) => {
  db.prepare('DELETE FROM apps WHERE id = ?').run(safeInt(req.params.id));
  ok(res);
});

// ========== 应用分类管理 ==========

router.get('/admin/categories', (req, res) => {
  const rows = db.prepare(`
    SELECT c.*, (SELECT COUNT(*) FROM apps a WHERE a.category_id = c.id) AS app_count
    FROM app_categories c ORDER BY c.sort_order ASC, c.id ASC
  `).all();
  ok(res, { categories: rows });
});

router.post('/admin/categories', (req, res) => {
  const name = safeStr(req.body?.name, 40);
  if (!name) return fail(res, 400, '分类名称不能为空');
  const now = nowSec();
  const info = db.prepare(`
    INSERT INTO app_categories (name, description, sort_order, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?)
  `).run(name, safeStr(req.body?.description, 200), Math.max(safeInt(req.body?.sortOrder, 0), 0), now, now);
  ok(res, { id: Number(info.lastInsertRowid) });
});

router.put('/admin/categories/:id', (req, res) => {
  const id = safeInt(req.params.id);
  if (!db.prepare('SELECT 1 FROM app_categories WHERE id = ?').get(id)) return fail(res, 404, '分类不存在');
  const name = safeStr(req.body?.name, 40) || '未命名分类';
  db.prepare(`UPDATE app_categories SET name=?, description=?, sort_order=?, updated_at=? WHERE id=?`)
    .run(name, safeStr(req.body?.description, 200), Math.max(safeInt(req.body?.sortOrder, 0), 0), nowSec(), id);
  ok(res);
});

router.delete('/admin/categories/:id', (req, res) => {
  const id = safeInt(req.params.id);
  // 该分类下的应用回退为"未分类"，不删除应用本身
  db.prepare('UPDATE apps SET category_id = 0 WHERE category_id = ?').run(id);
  db.prepare('DELETE FROM app_categories WHERE id = ?').run(id);
  ok(res);
});

// ========== 通知公告管理 ==========

router.get('/admin/announcements', (req, res) => {
  const rows = db.prepare(`
    SELECT a.*, u.real_name AS author_name FROM announcements a
    LEFT JOIN users u ON u.username = a.author
    ORDER BY a.pinned DESC, a.created_at DESC, a.id DESC
  `).all();
  ok(res, { announcements: rows });
});

router.post('/admin/announcements', (req, res) => {
  const title = safeStr(req.body?.title, 120);
  const content = safeStr(req.body?.content, 6000);
  if (!title) return fail(res, 400, '公告标题不能为空');
  if (!content) return fail(res, 400, '公告正文不能为空');
  const now = nowSec();
  const info = db.prepare(`
    INSERT INTO announcements (title, content, pinned, published, author, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(title, content, req.body?.pinned ? 1 : 0, req.body?.published === false ? 0 : 1,
    String(req.user?.username || 'admin'), now, now);
  logger.info('announcement', `发布公告「${title}」 id=${info.lastInsertRowid}`);
  ok(res, { id: Number(info.lastInsertRowid) });
});

router.put('/admin/announcements/:id', (req, res) => {
  const id = safeInt(req.params.id);
  const existing = db.prepare('SELECT id, pinned FROM announcements WHERE id = ?').get(id);
  if (!existing) return fail(res, 404, '公告不存在');
  const title = safeStr(req.body?.title, 120) || '未命名公告';
  const content = safeStr(req.body?.content, 6000);
  if (!content) return fail(res, 400, '公告正文不能为空');
  // 编辑弹窗中的「置顶」勾选项一并保存；未传时保留原值
  const pinned = req.body?.pinned === undefined ? existing.pinned : (req.body.pinned ? 1 : 0);
  db.prepare(`UPDATE announcements SET title=?, content=?, pinned=?, published=?, updated_at=? WHERE id=?`)
    .run(title, content, pinned, req.body?.published === false ? 0 : 1, nowSec(), id);
  ok(res);
});

/** 置顶 / 取消置顶 */
router.put('/admin/announcements/:id/pin', (req, res) => {
  const id = safeInt(req.params.id);
  const row = db.prepare('SELECT title, pinned FROM announcements WHERE id = ?').get(id);
  if (!row) return fail(res, 404, '公告不存在');
  const pinned = row.pinned ? 0 : 1;
  db.prepare('UPDATE announcements SET pinned = ?, updated_at = ? WHERE id = ?').run(pinned, nowSec(), id);
  logger.info('announcement', `公告「${row.title}」${pinned ? '已置顶' : '已取消置顶'}`);
  ok(res, { pinned });
});

router.delete('/admin/announcements/:id', (req, res) => {
  db.prepare('DELETE FROM announcements WHERE id = ?').run(safeInt(req.params.id));
  ok(res);
});

// ========== 账号分组（多层嵌套：单位 / 部门 / 科室 / 员工 等）==========

const MAX_GROUP_DEPTH = 10;

/** 校验上级分组：必须存在、不能形成环、层级不超过上限 */
function checkGroupParent(parentId, selfId = 0) {
  let cur = safeInt(parentId, 0);
  let depth = 0;
  while (cur) {
    if (selfId && cur === selfId) return { ok: false, error: '不能将分组移动到自身或其下级分组下' };
    const row = db.prepare('SELECT id, parent_id FROM user_groups WHERE id = ?').get(cur);
    if (!row) return { ok: false, error: '上级分组不存在' };
    cur = row.parent_id;
    depth += 1;
    if (depth > MAX_GROUP_DEPTH) return { ok: false, error: `分组层级最多 ${MAX_GROUP_DEPTH} 层` };
  }
  return { ok: true };
}

/** 分组列表：含成员、已授权应用与统计，供后台树形展示与表单回显 */
function listGroupsDetail() {
  const groups = db.prepare(`
    SELECT id, name, parent_id, sort_order, description, created_at, updated_at
    FROM user_groups ORDER BY sort_order ASC, id ASC
  `).all();
  const memberRows = db.prepare('SELECT user_id, group_id FROM user_group_members ORDER BY user_id').all();
  const grantRows = db.prepare('SELECT app_id, group_id FROM user_group_apps ORDER BY app_id').all();
  const memberMap = new Map();
  const appMap = new Map();
  for (const m of memberRows) {
    if (!memberMap.has(m.group_id)) memberMap.set(m.group_id, []);
    memberMap.get(m.group_id).push(m.user_id);
  }
  for (const a of grantRows) {
    if (!appMap.has(a.group_id)) appMap.set(a.group_id, []);
    appMap.get(a.group_id).push(a.app_id);
  }
  return groups.map((g) => ({
    id: g.id,
    name: g.name,
    parentId: g.parent_id,
    parent_id: g.parent_id,
    sortOrder: g.sort_order,
    description: g.description,
    memberCount: (memberMap.get(g.id) || []).length,
    appCount: (appMap.get(g.id) || []).length,
    memberIds: memberMap.get(g.id) || [],
    appIds: appMap.get(g.id) || [],
  }));
}

router.get('/admin/groups', (req, res) => {
  ok(res, { groups: listGroupsDetail() });
});

router.post('/admin/groups', (req, res) => {
  const name = safeStr(req.body?.name, 60);
  if (!name) return fail(res, 400, '分组名称不能为空');
  const parentId = Math.max(safeInt(req.body?.parentId, 0), 0);
  const checked = checkGroupParent(parentId, 0);
  if (!checked.ok) return fail(res, 400, checked.error);
  const now = nowSec();
  const info = db.prepare(`
    INSERT INTO user_groups (name, parent_id, sort_order, description, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(name, parentId, Math.max(safeInt(req.body?.sortOrder, 0), 0), safeStr(req.body?.description, 200), now, now);
  logger.info('group', `新增账号分组「${name}」 id=${info.lastInsertRowid} parent=${parentId}`);
  ok(res, { id: Number(info.lastInsertRowid) });
});

router.put('/admin/groups/:id', (req, res) => {
  const id = safeInt(req.params.id);
  const existing = db.prepare('SELECT * FROM user_groups WHERE id = ?').get(id);
  if (!existing) return fail(res, 404, '分组不存在');
  const name = safeStr(req.body?.name, 60) || existing.name;
  const parentId = req.body?.parentId === undefined ? existing.parent_id : Math.max(safeInt(req.body.parentId, 0), 0);
  const checked = checkGroupParent(parentId, id);
  if (!checked.ok) return fail(res, 400, checked.error);
  const sortOrder = req.body?.sortOrder === undefined ? existing.sort_order : Math.max(safeInt(req.body.sortOrder, 0), 0);
  const description = req.body?.description === undefined ? existing.description : safeStr(req.body.description, 200);
  db.prepare('UPDATE user_groups SET name = ?, parent_id = ?, sort_order = ?, description = ?, updated_at = ? WHERE id = ?')
    .run(name, parentId, sortOrder, description, nowSec(), id);
  ok(res);
});

router.delete('/admin/groups/:id', (req, res) => {
  const id = safeInt(req.params.id);
  if (!db.prepare('SELECT 1 FROM user_groups WHERE id = ?').get(id)) return fail(res, 404, '分组不存在');
  const child = db.prepare('SELECT 1 FROM user_groups WHERE parent_id = ? LIMIT 1').get(id);
  if (child) return fail(res, 400, '请先删除或移出下级分组后再删除该分组');
  db.prepare('DELETE FROM user_groups WHERE id = ?').run(id);
  ok(res);
});

/** 分组授权应用（覆盖式）：下级分组成员自动继承上级分组的授权 */
router.put('/admin/groups/:id/apps', (req, res) => {
  const id = safeInt(req.params.id);
  if (!db.prepare('SELECT 1 FROM user_groups WHERE id = ?').get(id)) return fail(res, 404, '分组不存在');
  const list = Array.isArray(req.body?.appIds) ? req.body.appIds : [];
  transaction(() => {
    db.prepare('DELETE FROM user_group_apps WHERE group_id = ?').run(id);
    const ins = db.prepare('INSERT OR IGNORE INTO user_group_apps (group_id, app_id) VALUES (?, ?)');
    const exists = db.prepare('SELECT 1 FROM apps WHERE id = ?');
    for (const appId of list) {
      const aid = safeInt(appId);
      if (aid && exists.get(aid)) ins.run(id, aid);
    }
  })();
  ok(res, { count: list.length });
});

/** 分组—成员（覆盖式）：一个账号可同时属于多个分组 */
router.put('/admin/groups/:id/members', (req, res) => {
  const id = safeInt(req.params.id);
  if (!db.prepare('SELECT 1 FROM user_groups WHERE id = ?').get(id)) return fail(res, 404, '分组不存在');
  const list = Array.isArray(req.body?.userIds) ? req.body.userIds : [];
  transaction(() => {
    db.prepare('DELETE FROM user_group_members WHERE group_id = ?').run(id);
    const ins = db.prepare('INSERT OR IGNORE INTO user_group_members (user_id, group_id) VALUES (?, ?)');
    const exists = db.prepare('SELECT 1 FROM users WHERE id = ?');
    for (const uid of list) {
      const userId = safeInt(uid);
      if (userId && exists.get(userId)) ins.run(userId, id);
    }
  })();
  ok(res, { count: list.length });
});

/** 应用维度的分组授权：列出全部分组及该应用是否已授权 */
router.get('/admin/apps/:id/groups', (req, res) => {
  const id = safeInt(req.params.id);
  if (!db.prepare('SELECT 1 FROM apps WHERE id = ?').get(id)) return fail(res, 404, '应用不存在');
  const rows = db.prepare(`
    SELECT g.id, g.name, g.parent_id,
      (SELECT COUNT(*) FROM user_group_members m WHERE m.group_id = g.id) AS member_count,
      EXISTS(SELECT 1 FROM user_group_apps ga WHERE ga.group_id = g.id AND ga.app_id = @app) AS granted
    FROM user_groups g ORDER BY g.sort_order ASC, g.id ASC
  `).all({ app: id }).map((r) => ({
    ...r,
    memberCount: r.member_count,
    granted: Boolean(r.granted),
    readOnly: false,
  }));
  ok(res, { groups: rows });
});

/** 应用维度的分组授权（覆盖式）：替换该应用的分组授权集合 */
router.put('/admin/apps/:id/groups', (req, res) => {
  const id = safeInt(req.params.id);
  if (!db.prepare('SELECT 1 FROM apps WHERE id = ?').get(id)) return fail(res, 404, '应用不存在');
  const list = Array.isArray(req.body?.groupIds) ? req.body.groupIds : [];
  transaction(() => {
    db.prepare('DELETE FROM user_group_apps WHERE app_id = ?').run(id);
    const ins = db.prepare('INSERT OR IGNORE INTO user_group_apps (group_id, app_id) VALUES (?, ?)');
    const exists = db.prepare('SELECT 1 FROM user_groups WHERE id = ?');
    for (const gid of list) {
      const groupId = safeInt(gid);
      if (groupId && exists.get(groupId)) ins.run(groupId, id);
    }
  })();
  ok(res, { count: list.length });
});

// ---------- 应用直接授权（账号 ↔ 应用）----------

/** 列出所有账号及其对某应用的授权状态：direct=直接授权，viaRole=经角色继承，viaGroup=经账号分组继承 */
function appGrantRows(appId) {
  const rows = db.prepare(`
    SELECT u.id, u.username, u.real_name AS realName, u.status, u.is_admin AS isAdmin,
      EXISTS(SELECT 1 FROM user_apps ua WHERE ua.user_id=u.id AND ua.app_id=@app) AS granted,
      EXISTS(
        SELECT 1 FROM user_roles ur JOIN role_apps ra ON ra.role_id=ur.role_id
        WHERE ur.user_id=u.id AND ra.app_id=@app
      ) AS viaRole
    FROM users u ORDER BY u.id
  `).all({ app: appId }).map((r) => ({ ...r, granted: Boolean(r.granted), viaRole: Boolean(r.viaRole) }));

  // 分组继承：账号所属分组或其任一上级分组被授权该应用即视为经分组获得
  const parentOf = new Map(db.prepare('SELECT id, parent_id FROM user_groups').all().map((g) => [g.id, g.parent_id]));
  const grantedGroups = new Set(db.prepare('SELECT group_id FROM user_group_apps WHERE app_id = ?').all(appId).map((r) => r.group_id));
  const userGroups = new Map();
  for (const m of db.prepare('SELECT user_id, group_id FROM user_group_members').all()) {
    if (!userGroups.has(m.user_id)) userGroups.set(m.user_id, []);
    userGroups.get(m.user_id).push(m.group_id);
  }
  const inheritsByGroup = (uid) => {
    for (const gid of userGroups.get(uid) || []) {
      let cur = gid;
      let guard = 0;
      while (cur && guard++ < MAX_GROUP_DEPTH + 2) {
        if (grantedGroups.has(cur)) return true;
        cur = parentOf.get(cur) || 0;
      }
    }
    return false;
  };
  return rows.map((r) => ({ ...r, viaGroup: inheritsByGroup(r.id) }));
}

router.get('/admin/apps/:id/users', (req, res) => {
  const id = safeInt(req.params.id);
  if (!db.prepare('SELECT 1 FROM apps WHERE id = ?').get(id)) return fail(res, 404, '应用不存在');
  ok(res, { users: appGrantRows(id) });
});

router.put('/admin/apps/:id/users', (req, res) => {
  const id = safeInt(req.params.id);
  if (!db.prepare('SELECT 1 FROM apps WHERE id = ?').get(id)) return fail(res, 404, '应用不存在');
  const list = Array.isArray(req.body?.userIds) ? req.body.userIds : [];
  transaction(() => {
    db.prepare('DELETE FROM user_apps WHERE app_id = ?').run(id);
    const ins = db.prepare('INSERT OR IGNORE INTO user_apps (user_id, app_id) VALUES (?, ?)');
    for (const uid of list) {
      const userId = safeInt(uid);
      if (db.prepare('SELECT 1 FROM users WHERE id = ?').get(userId)) ins.run(userId, id);
    }
  })();
  ok(res, { count: list.length });
});

router.get('/admin/users/:id/apps', (req, res) => {
  const id = safeInt(req.params.id);
  if (!db.prepare('SELECT 1 FROM users WHERE id = ?').get(id)) return fail(res, 404, '账号不存在');
  const groupIds = effectiveGroupIds(id);
  let groupGrantApps = new Set();
  if (groupIds.length) {
    const marks = groupIds.map(() => '?').join(',');
    groupGrantApps = new Set(
      db.prepare(`SELECT app_id FROM user_group_apps WHERE group_id IN (${marks})`).all(...groupIds).map((r) => r.app_id),
    );
  }
  const rows = db.prepare(`
    SELECT a.id, a.name, a.description, a.enabled,
      EXISTS(SELECT 1 FROM user_apps ua WHERE ua.user_id=@uid AND ua.app_id=a.id) AS granted,
      EXISTS(
        SELECT 1 FROM user_roles ur JOIN role_apps ra ON ra.role_id=ur.role_id
        WHERE ur.user_id=@uid AND ra.app_id=a.id
      ) AS viaRole
    FROM apps a ORDER BY a.id
  `).all({ uid: id }).map((r) => ({
    ...r,
    granted: Boolean(r.granted),
    viaRole: Boolean(r.viaRole),
    viaGroup: groupGrantApps.has(r.id),
  }));
  ok(res, { apps: rows });
});

router.put('/admin/users/:id/apps', (req, res) => {
  const id = safeInt(req.params.id);
  if (!db.prepare('SELECT 1 FROM users WHERE id = ?').get(id)) return fail(res, 404, '账号不存在');
  const list = Array.isArray(req.body?.appIds) ? req.body.appIds : [];
  transaction(() => {
    db.prepare('DELETE FROM user_apps WHERE user_id = ?').run(id);
    const ins = db.prepare('INSERT OR IGNORE INTO user_apps (user_id, app_id) VALUES (?, ?)');
    for (const appId of list) {
      const aid = safeInt(appId);
      if (db.prepare('SELECT 1 FROM apps WHERE id = ?').get(aid)) ins.run(id, aid);
    }
  })();
  ok(res, { count: list.length });
});

router.post('/admin/apps/:id/check', async (req, res) => {
  const app = db.prepare('SELECT * FROM apps WHERE id = ?').get(safeInt(req.params.id));
  if (!app) return fail(res, 404, '应用不存在');
  const isPublic = (app.app_type || 'proxy') === 'public';
  let target;
  try {
    target = new URL(isPublic ? app.public_url : app.target_url);
  } catch {
    return fail(res, 400, isPublic ? '公网地址配置不合法' : '后端地址配置不合法');
  }
  const transport = target.protocol === 'https:' ? https : http;
  // 内网应用：target_url 只含 origin，真实基础路径在 path_prefix；公网应用：地址本身即用户打开的完整 URL
  const basePath = String(app.path_prefix || '').replace(/\/+$/, '') || '';
  const checkPath = isPublic
    ? `${target.pathname || '/'}${target.search || ''}`
    : ((basePath || '/') || '/');
  const result = await new Promise((resolve) => {
    const req2 = transport.request({
      hostname: target.hostname,
      port: target.port || (target.protocol === 'https:' ? 443 : 80),
      path: checkPath,
      method: 'GET',
      timeout: 5000,
      rejectUnauthorized: isPublic ? true : !app.skip_tls_verify,
    }, (upstream) => {
      const status = upstream.statusCode || 0;
      upstream.resume();
      resolve({ ok: status < 500, status, message: status < 500 ? '连通正常' : `后端返回 HTTP ${status}` });
    });
    req2.on('timeout', () => req2.destroy());
    req2.on('error', (err) => resolve({ ok: false, message: err.code === 'ETIMEDOUT' ? '连接超时' : err.message }));
    req2.end();
  });
  ok(res, { result });
});

// ---------- 日志审计 ----------

function logFilters(query, kind) {
  const clauses = [];
  const params = [];
  if (query.username) {
    clauses.push('username LIKE ?');
    params.push('%' + safeStr(query.username, 50) + '%');
  }
  if (kind === 'login' && query.result) {
    clauses.push('result = ?');
    params.push(safeStr(query.result, 20));
  }
  if (kind === 'access' && query.appId) {
    clauses.push('app_id = ?');
    params.push(safeInt(query.appId));
  }
  const from = dayToTs(query.from);
  const to = dayToTs(query.to);
  if (from !== null) { clauses.push('created_at >= ?'); params.push(from); }
  if (to !== null) { clauses.push('created_at <= ?'); params.push(to + 86399); }
  return { where: clauses.length ? 'WHERE ' + clauses.join(' AND ') : '', params };
}

router.get('/admin/logs/login', (req, res) => {
  const { limit, offset } = pagination(req.query);
  const { where, params } = logFilters(req.query, 'login');
  const table = 'login_logs';
  const total = db.prepare(`SELECT COUNT(*) n FROM ${table} ${where}`).get(...params).n;
  const rows = db.prepare(`SELECT * FROM ${table} ${where} ORDER BY id DESC LIMIT ? OFFSET ?`)
    .all(...params, limit, offset);
  ok(res, { total, logs: rows.map((r) => ({ ...r, createdAt: fmtTime(r.created_at) })) });
});

router.get('/admin/logs/access', (req, res) => {
  const { limit, offset } = pagination(req.query);
  const { where, params } = logFilters(req.query, 'access');
  const total = db.prepare(`SELECT COUNT(*) n FROM access_logs ${where}`).get(...params).n;
  const rows = db.prepare(`SELECT * FROM access_logs ${where} ORDER BY id DESC LIMIT ? OFFSET ?`)
    .all(...params, limit, offset);
  ok(res, { total, logs: rows.map((r) => ({ ...r, createdAt: fmtTime(r.created_at) })) });
});

router.get('/admin/logs/export', (req, res) => {
  const isAccess = req.query.type === 'access';
  const table = isAccess ? 'access_logs' : 'login_logs';
  const { where, params } = logFilters(req.query, isAccess ? 'access' : 'login');
  const rows = db.prepare(`SELECT * FROM ${table} ${where} ORDER BY id DESC LIMIT 5000`).all(...params);
  const header = isAccess
    ? ['ID', '账号', '应用ID', '应用名称', '方法', '路径', '源IP', '状态', '耗时ms', '时间']
    : ['ID', '账号', '源IP', '终端UA', '结果', '原因', '时间'];
  const lines = [header];
  for (const r of rows) {
    lines.push(isAccess
      ? [r.id, r.username, r.app_id, r.app_name, r.method, r.path, r.ip, r.status, r.duration_ms, fmtTime(r.created_at)]
      : [r.id, r.username, r.ip, r.ua, r.result, r.reason, fmtTime(r.created_at)]);
  }
  const csv = '\uFEFF' + lines.map((row) => row.map(csvCell).join(',')).join('\r\n');
  res.set({
    'Content-Type': 'text/csv; charset=utf-8',
    'Content-Disposition': `attachment; filename="${isAccess ? 'access' : 'login'}-logs.csv"`,
  }).send(csv);
});

// ---------- 运行日志（分级 + 文件日志） ----------

router.get('/admin/logs/runtime', (req, res) => {
  const level = String(req.query.level || '').trim().toLowerCase();
  const entries = readRuntimeLogs({ level, limit: safeInt(req.query.limit, 200) });
  if (req.query.format === 'text') {
    const text = entries.slice().reverse()
      .map((e) => `${e.time} ${e.level.toUpperCase()} [${e.scope}] ${e.message}`).join('\r\n');
    res.set({
      'Content-Type': 'text/plain; charset=utf-8',
      'Content-Disposition': 'attachment; filename="runtime.log"',
    }).send(text);
    return;
  }
  ok(res, { logs: entries, dir: logger.dir });
});

router.delete('/admin/logs/runtime', (req, res) => {
  ok(res, { cleared: clearRuntimeLogs() });
});

// ---------- 系统设置 ----------

const SETTING_MAP = {
  siteName: 'site_name',
  sessionHours: 'session_hours',
  maxFailed: 'max_failed',
  lockMinutes: 'lock_minutes',
  passwordMinLen: 'password_min_len',
  passwordMinClasses: 'password_min_classes',
  captchaEnabled: 'captcha_enabled',
  logRetentionDays: 'log_retention_days',
  logLevel: 'log_level',
  fileLogEnabled: 'file_log_enabled',
  mfaMode: 'mfa_mode',
  trustedDays: 'trusted_days',
  alertLoginFailMin: 'alert_login_fail_min',
  alertHighFreq: 'alert_high_freq',
  alertWebhook: 'alert_webhook',
  alertWebhookType: 'alert_webhook_type',
  alertEmail: 'alert_email',
  smtpHost: 'smtp_host',
  smtpPort: 'smtp_port',
  smtpSecure: 'smtp_secure',
  smtpUser: 'smtp_user',
  smtpPass: 'smtp_pass',
  smtpFrom: 'smtp_from',
  emailOtpLogin: 'email_otp_login',
  forceHttps: 'force_https',
  publicOrigin: 'public_origin',
  noticeEnabled: 'notice_enabled',
  noticeItems: 'notice_items',
  // 门户文案自定义（门户页面标题/分区标题/页脚说明）
  portalBrandName: 'portal_brand_name',
  portalTitle: 'portal_title',
  portalSubtitle: 'portal_subtitle',
  portalNoticeTitle: 'portal_notice_title',
  portalAppsTitle: 'portal_apps_title',
  portalFooterText: 'portal_footer_text',
  bindHost: 'bind_host',
  bindPort: 'bind_port',
};

// 每项设置的类型与合法范围。校验失败应拒绝写入，避免脏配置破坏登录/锁定链路。
const SETTING_RULES = {
  siteName: { type: 'str', min: 1, max: 60 },
  sessionHours: { type: 'int', min: 1, max: 168 },
  maxFailed: { type: 'int', min: 3, max: 20 },
  lockMinutes: { type: 'int', min: 1, max: 1440 },
  passwordMinLen: { type: 'int', min: 6, max: 32 },
  passwordMinClasses: { type: 'int', min: 0, max: 4 },
  captchaEnabled: { type: 'enum', values: ['0', '1'] },
  logRetentionDays: { type: 'int', min: 30, max: 3650 },
  logLevel: { type: 'enum', values: ['debug', 'info', 'warn', 'error'] },
  fileLogEnabled: { type: 'enum', values: ['0', '1'] },
  mfaMode: { type: 'enum', values: ['optional', 'required'] },
  trustedDays: { type: 'int', min: 1, max: 365 },
  alertLoginFailMin: { type: 'int', min: 1, max: 100 },
  alertHighFreq: { type: 'int', min: 10, max: 100000 },
  alertWebhook: { type: 'str', min: 0, max: 500 },
  alertWebhookType: { type: 'enum', values: ['wecom', 'dingtalk', 'generic'] },
  alertEmail: { type: 'str', min: 0, max: 200 },
  smtpHost: { type: 'str', min: 0, max: 200 },
  smtpPort: { type: 'int', min: 1, max: 65535 },
  smtpSecure: { type: 'enum', values: ['0', '1'] },
  smtpUser: { type: 'str', min: 0, max: 200 },
  smtpPass: { type: 'str', min: 0, max: 200 },
  smtpFrom: { type: 'str', min: 0, max: 200 },
  emailOtpLogin: { type: 'enum', values: ['0', '1'] },
  forceHttps: { type: 'enum', values: ['0', '1'] },
  publicOrigin: { type: 'str', min: 0, max: 253 },
  noticeEnabled: { type: 'enum', values: ['0', '1'] },
  noticeItems: { type: 'str', min: 0, max: 4000 },
  // 门户文案自定义：允许留空（前端回退默认）；长度上限避免挤坏门户排版
  portalBrandName: { type: 'str', min: 0, max: 60 },
  portalTitle: { type: 'str', min: 0, max: 40 },
  portalSubtitle: { type: 'str', min: 0, max: 120 },
  portalNoticeTitle: { type: 'str', min: 0, max: 20 },
  portalAppsTitle: { type: 'str', min: 0, max: 20 },
  portalFooterText: { type: 'str', min: 0, max: 120 },
  // 服务监听：绑定 IP（IPv4 / localhost）与端口（1024–65535，避免特权端口）
  bindHost: { type: 'host' },
  bindPort: { type: 'int', min: 1024, max: 65535 },
};

function validateSetting(apiKey, raw) {
  const rule = SETTING_RULES[apiKey];
  if (!rule) return { ok: false };
  const value = String(raw ?? '');
  if (rule.type === 'enum') {
    return rule.values.includes(value) ? { ok: true, value } : { ok: false };
  }
  if (rule.type === 'host') {
    if (!service.isValidHost(value)) return { ok: false };
    return { ok: true, value: service.normalizeHost(value) };
  }
  if (rule.type === 'str') {
    return value.length >= rule.min && value.length <= rule.max
      ? { ok: true, value } : { ok: false };
  }
  // int：必须是十进制整数字符串，且在范围内（拒绝 0、-1、小数、非数字、科学计数法）
  if (!/^-?\d+$/.test(value)) return { ok: false };
  const n = Number(value);
  if (!Number.isSafeInteger(n) || n < rule.min || n > rule.max) return { ok: false };
  return { ok: true, value: String(n) };
}

router.get('/admin/settings', (req, res) => {
  const settings = {};
  for (const [apiKey, dbKey] of Object.entries(SETTING_MAP)) {
    // 敏感口令绝不回传明文：SMTP 密码仅返回「是否已配置」
    if (apiKey === 'smtpPass') continue;
    settings[apiKey] = getSetting(dbKey);
  }
  settings.smtpPassConfigured = Boolean(String(getSetting('smtp_pass') || ''));
  // 证书仅回传「是否已配置」的状态，绝不回传私钥明文
  settings.tlsCertConfigured = Boolean(String(getSetting('https_cert') || '').trim());
  settings.tlsKeyConfigured = Boolean(String(getSetting('https_key') || '').trim());
  settings.tlsEnvConfigured = Boolean(config.httpsCert && config.httpsKey);
  ok(res, { settings });
});

// ---------- 后台：服务监听信息（端口 / 绑定 IP / 访问地址） ----------
router.get('/admin/service-info', (req, res) => {
  const snap = service.snapshot();
  ok(res, {
    service: {
      ...snap,
      // 环境变量显式指定的项在后台锁定，前端禁用编辑
      envLocked: { host: Boolean(config.hostEnv), port: Boolean(config.portEnv) },
      envValues: { host: config.hostEnv || '', port: config.portEnv || '' },
      configured: {
        host: getSetting('bind_host') || (snap.desktop ? '127.0.0.1' : '0.0.0.0'),
        port: safeInt(getSetting('bind_port'), snap.port),
      },
      defaults: { desktopHost: '127.0.0.1', desktopPort: 18080, serverHost: '0.0.0.0', serverPort: 8080 },
      hostOptions: [
        { value: '127.0.0.1', label: '仅本机（127.0.0.1）', hint: '只允许本机访问，最安全（桌面版默认）' },
        { value: '0.0.0.0', label: '所有网卡（0.0.0.0）', hint: '局域网内其他设备可通过本机 IP 访问' },
        ...snap.lanIps.map((it) => ({
          value: it.address, label: `指定网卡 ${it.address}（${it.name}）`, hint: '仅监听该网卡地址',
        })),
      ],
    },
  });
});

// 证书 PEM 文本基础校验：必须含 BEGIN/END 标记，长度受限
function validPem(text, label) {
  const s = String(text || '').trim();
  if (!s || s.length > 20000) return false;
  return s.includes(`-----BEGIN ${label}-----`) && s.includes(`-----END ${label}-----`);
}

// 后台上传 TLS 证书与私钥（PEM 文本）。证书内容仅落库，重启后由 index.js 加载。
router.put('/admin/settings/tls', (req, res) => {
  const cert = String(req.body?.cert || '').trim();
  const key = String(req.body?.key || '').trim();
  if (!validPem(cert, 'CERTIFICATE')) return fail(res, 400, '证书格式不合法：需为 PEM 格式 CERTIFICATE');
  // 私钥标签兼容 RSA PRIVATE KEY / PRIVATE KEY / EC PRIVATE KEY
  const keyOk = ['PRIVATE KEY', 'RSA PRIVATE KEY', 'EC PRIVATE KEY']
    .some((label) => validPem(key, label));
  if (!keyOk) return fail(res, 400, '私钥格式不合法：需为 PEM 格式 PRIVATE KEY');
  setSetting('https_cert', cert);
  setSetting('https_key', key);
  ok(res, { restartRequired: true });
});

// 清除后台证书（不影响环境变量方式）
router.delete('/admin/settings/tls', (req, res) => {
  setSetting('https_cert', '');
  setSetting('https_key', '');
  ok(res, { restartRequired: true });
});

router.put('/admin/settings', async (req, res) => {
  const pending = {};
  for (const [apiKey, dbKey] of Object.entries(SETTING_MAP)) {
    if (req.body?.[apiKey] === undefined) continue;
    // SMTP 密码不回显：留空表示保持原密码不变
    if (apiKey === 'smtpPass' && String(req.body[apiKey] ?? '') === '') continue;
    const result = validateSetting(apiKey, req.body[apiKey]);
    if (!result.ok) return fail(res, 400, `设置项 ${apiKey} 的值不合法`);
    pending[dbKey] = result.value;
  }

  // ---- 服务监听（绑定 IP / 端口）变更：校验环境变量锁定并尝试热切换 ----
  const body = req.body || {};
  let bindResult = null;
  let oldHostBeforeSwitch = '';
  if (body.bindHost !== undefined || body.bindPort !== undefined) {
    const storedHost = service.normalizeHost(getSetting('bind_host'))
      || (config.desktop ? '127.0.0.1' : '0.0.0.0');
    const storedPort = safeInt(getSetting('bind_port'), config.desktop ? 18080 : 8080);
    const wantHost = body.bindHost !== undefined ? pending.bind_host : storedHost;
    const wantPort = body.bindPort !== undefined ? safeInt(pending.bind_port, storedPort) : storedPort;

    // 环境变量显式指定的项不可在后台改动；提交值等于环境变量或库内原值均视为未修改
    if (config.hostEnv) {
      const envHost = service.normalizeHost(config.hostEnv);
      if (wantHost !== storedHost && wantHost !== envHost) {
        return fail(res, 409, '监听地址由环境变量 HOST 固定，后台不可修改');
      }
      if (pending.bind_host !== undefined) pending.bind_host = storedHost; // 锁定项不落库
    }
    if (config.portEnv) {
      const envPort = safeInt(config.portEnv, 0);
      if (wantPort !== storedPort && wantPort !== envPort) {
        return fail(res, 409, '监听端口由环境变量 PORT 固定，后台不可修改');
      }
      if (pending.bind_port !== undefined) pending.bind_port = storedPort;
    }

    // 实际生效目标：环境变量优先
    const desiredHost = service.normalizeHost(config.hostEnv) || wantHost;
    const desiredPort = safeInt(config.portEnv, 0) || wantPort;
    const cur = service.current();
    if (desiredHost !== cur.host || desiredPort !== cur.port) {
      const result = await service.rebind({ host: desiredHost, port: desiredPort });
      if (!result.ok) return fail(res, 400, result.error || '监听地址切换失败');
      bindResult = result;
      oldHostBeforeSwitch = cur.host;
    }
  }

  for (const [dbKey, value] of Object.entries(pending)) setSetting(dbKey, value);
  if (pending.log_level !== undefined || pending.file_log_enabled !== undefined) {
    configure({
      level: getSetting('log_level'),
      fileEnabled: getSetting('file_log_enabled') === '1',
    });
    logger.info('settings', `运行日志配置已更新：level=${getSetting('log_level')}, file=${getSetting('file_log_enabled')}`);
  }

  // 同端口换绑定 IP：等本次响应完整发出后再切换；失败自动回滚并恢复旧设置
  if (bindResult?.samePort) {
    const nextHost = bindResult.pendingHost;
    const oldHost = oldHostBeforeSwitch || service.current().host;
    res.once('finish', () => {
      setTimeout(async () => {
        const switched = await service.switchHostOnSamePort(nextHost, oldHost);
        if (!switched.ok) {
          setSetting('bind_host', oldHost);
          logger.error('service', `监听地址切换失败，已回滚为 ${oldHost}: ${switched.error}`);
          alert.raise({
            type: 'service_bind_failed', severity: 'warning', title: '服务监听地址切换失败',
            detail: `切换至 ${nextHost} 失败，已回滚为 ${oldHost}：${switched.error}`,
            username: req.user?.username || 'system', ip: '',
          });
        } else {
          logger.info('service', `服务监听地址已切换为 ${switched.host}:${service.current().port}（${bindResult.targetUrl}）`);
        }
      }, 220);
    });
  } else if (bindResult?.changed) {
    logger.info('service', `服务监听已切换为 ${bindResult.targetUrl}（旧端口稍后释放）`);
  }

  if (bindResult) {
    return ok(res, {
      service: {
        changed: Boolean(bindResult.changed),
        samePort: Boolean(bindResult.samePort),
        targetUrl: bindResult.targetUrl,
      },
    });
  }
  ok(res);
});

/** 发送 SMTP 测试邮件：用于验证后台邮件配置是否可用（不影响告警与验证码发送） */
router.post('/admin/settings/test-mail', async (req, res) => {
  // 显式传了收件人就必须合法；未传（空）才回退到告警收件邮箱
  const raw = String(req.body?.to ?? '').trim();
  const to = raw ? emailOtp.normalizeEmail(raw) : emailOtp.normalizeEmail(getSetting('alert_email'));
  if (!to) return fail(res, 400, '请填写有效的测试收件邮箱');
  const result = await emailOtp.sendTestMail(to);
  if (!result.ok) return fail(res, 400, result.error);
  ok(res, { to });
});

// ==================== 二期：访问策略管理 ====================

router.get('/admin/policies', (req, res) => {
  const rows = db.prepare(`
    SELECT p.*, a.name AS app_name FROM policies p
    LEFT JOIN apps a ON a.id = p.app_id ORDER BY p.priority ASC, p.id ASC
  `).all();
  ok(res, { policies: rows });
});

router.post('/admin/policies', (req, res) => {
  const errors = validatePolicy(req.body || {});
  if (errors.length) return fail(res, 400, errors.join('；'));
  const b = req.body || {};
  const info = db.prepare(`
    INSERT INTO policies (name, enabled, scope, app_id, subject_type, subject_id,
      days, time_start, time_end, time_mode, ip_whitelist, action, priority, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    safeStr(b.name, 100) || '未命名策略', b.enabled === false ? 0 : 1,
    String(b.scope), safeInt(b.app_id), String(b.subject_type), safeInt(b.subject_id),
    safeStr(b.days, 40), safeStr(b.time_start, 5), safeStr(b.time_end, 5),
    String(b.time_mode), safeStr(b.ip_whitelist, 1000), String(b.action), safeInt(b.priority, 100), nowSec(),
  );
  ok(res, { id: Number(info.lastInsertRowid) });
});

router.put('/admin/policies/:id', (req, res) => {
  const id = safeInt(req.params.id);
  if (!db.prepare('SELECT 1 FROM policies WHERE id = ?').get(id)) return fail(res, 404, '策略不存在');
  const errors = validatePolicy(req.body || {});
  if (errors.length) return fail(res, 400, errors.join('；'));
  const b = req.body || {};
  db.prepare(`
    UPDATE policies SET name=?, enabled=?, scope=?, app_id=?, subject_type=?, subject_id=?,
      days=?, time_start=?, time_end=?, time_mode=?, ip_whitelist=?, action=?, priority=? WHERE id=?
  `).run(
    safeStr(b.name, 100) || '未命名策略', b.enabled === false ? 0 : 1,
    String(b.scope), safeInt(b.app_id), String(b.subject_type), safeInt(b.subject_id),
    safeStr(b.days, 40), safeStr(b.time_start, 5), safeStr(b.time_end, 5),
    String(b.time_mode), safeStr(b.ip_whitelist, 1000), String(b.action), safeInt(b.priority, 100), id,
  );
  ok(res);
});

router.delete('/admin/policies/:id', (req, res) => {
  db.prepare('DELETE FROM policies WHERE id = ?').run(safeInt(req.params.id));
  ok(res);
});

/** 策略预演：给定上下文，看会命中哪条策略（便于管理员调试） */
router.post('/admin/policies/evaluate', (req, res) => {
  const b = req.body || {};
  const result = evaluate({
    userId: safeInt(b.userId), roleIds: Array.isArray(b.roleIds) ? b.roleIds : [],
    appId: safeInt(b.appId), ip: safeStr(b.ip, 100), nowMs: b.nowMs ? Number(b.nowMs) : Date.now(),
  });
  ok(res, { result });
});

// ==================== 二期：告警中心 ====================

router.get('/admin/alerts', (req, res) => {
  const { limit, offset } = pagination(req.query);
  const clauses = [];
  const params = [];
  if (req.query.handled === '0' || req.query.handled === '1') {
    clauses.push('handled = ?'); params.push(Number(req.query.handled));
  }
  if (req.query.severity) { clauses.push('severity = ?'); params.push(safeStr(req.query.severity, 20)); }
  if (req.query.type) { clauses.push('type = ?'); params.push(safeStr(req.query.type, 40)); }
  const where = clauses.length ? 'WHERE ' + clauses.join(' AND ') : '';
  const total = db.prepare(`SELECT COUNT(*) n FROM alerts ${where}`).get(...params).n;
  const rows = db.prepare(`SELECT * FROM alerts ${where} ORDER BY id DESC LIMIT ? OFFSET ?`)
    .all(...params, limit, offset);
  ok(res, {
    total,
    alerts: rows.map((r) => ({ ...r, createdAt: fmtTime(r.created_at) })),
  });
});

router.post('/admin/alerts/:id/handle', (req, res) => {
  db.prepare('UPDATE alerts SET handled = 1 WHERE id = ?').run(safeInt(req.params.id));
  ok(res);
});

router.post('/admin/alerts/handle-all', (req, res) => {
  const info = db.prepare('UPDATE alerts SET handled = 1 WHERE handled = 0').run();
  ok(res, { updated: info.changes });
});

router.delete('/admin/alerts/:id', (req, res) => {
  db.prepare('DELETE FROM alerts WHERE id = ?').run(safeInt(req.params.id));
  ok(res);
});

router.delete('/admin/alerts', (req, res) => {
  const handledOnly = req.query.handled === '1';
  const info = handledOnly
    ? db.prepare('DELETE FROM alerts WHERE handled = 1').run()
    : db.prepare('DELETE FROM alerts').run();
  ok(res, { deleted: info.changes });
});

router.post('/admin/alerts/test-notify', async (req, res) => {
  const id = alert.raise({
    type: 'test', severity: 'info', title: '告警通道测试',
    detail: `这是一条测试告警，用于验证通知通道。操作人：${req.user.username}`,
    username: req.user.username, ip: getClientIp(req, config.trustProxy),
  });
  if (!id) return fail(res, 429, '触发过于频繁，请 60 秒后再试');
  await alert.notify(id);
  const row = db.prepare('SELECT notify_sent FROM alerts WHERE id = ?').get(id);
  ok(res, { sent: Boolean(row.notify_sent), id });
});

// 管理员重置用户 MFA（账号丢失验证器时的事务恢复）
router.post('/admin/users/:id/reset-mfa', (req, res) => {
  const id = safeInt(req.params.id);
  const info = db.prepare("UPDATE users SET totp_enabled = 0, totp_secret = '', force_mfa = 0, totp_last_step = 0 WHERE id = ?").run(id);
  if (!info.changes) return fail(res, 404, '账号不存在');
  db.prepare('DELETE FROM recovery_codes WHERE user_id = ?').run(id);
  db.prepare('DELETE FROM trusted_devices WHERE user_id = ?').run(id);
  db.prepare('DELETE FROM mfa_pending WHERE user_id = ?').run(id);
  emailOtp.invalidateCodes(id, 'login');
  ok(res);
});

module.exports = router;
