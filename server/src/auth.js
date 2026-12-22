'use strict';

/**
 * 认证与授权模块
 * ------------------------------------------------------------------
 * 负责「你是谁」与「你能访问什么」：
 *   - 验证码：issueCaptcha / verifyCaptcha（内存存储、定时清理）
 *   - 会话：createSession / getSessionUser / destroySession（数据库 + Cookie）
 *   - 失败锁定：isLocked / recordLoginFailure / resetLoginFailure
 *   - 应用授权：hasAppPermission / getUserApps —— 用 UNION 合并「角色继承」
 *     与「账号直连」两条授权路径，两者任一命中即放行
 *   - 登录辅助：mfaReasonFor（是否需二次验证）、completeLogin（建会话+写日志+告警）
 *   - 审计：logLogin / logAccess
 */

const config = require('./config');
const { db, getSetting, nowSec } = require('./db');
const { randomToken, createCaptcha } = require('./util');
const {
  generateSecret, verifyMfa, isTrustedDevice, trustDevice,
  createMfaPending, getMfaPending, consumeMfaPending,
} = require('./mfa');
const { evaluateGlobal } = require('./policy');
const alert = require('./alert');

const captchaStore = new Map();

const CAPTCHA_MAX = 5000; // 内存上限：防止匿名大量请求 /api/captcha 导致 Map 无限增长

function issueCaptcha() {
  const { id, text, svg } = { ...createCaptcha(), id: randomToken(12) };
  const now = Date.now();
  captchaStore.set(id, { text: String(text).toLowerCase(), expiresAt: now + config.captchaMinutes * 60 * 1000 });
  if (captchaStore.size > CAPTCHA_MAX) {
    for (const [key, value] of captchaStore) {
      if (value.expiresAt < now) captchaStore.delete(key);
    }
    // 清理过期项后仍超限：按插入顺序淘汰最旧验证码（Map 保证迭代顺序）
    while (captchaStore.size > CAPTCHA_MAX) {
      captchaStore.delete(captchaStore.keys().next().value);
    }
  }
  return { id, svg };
}

function verifyCaptcha(id, text) {
  if (getSetting('captcha_enabled') !== '1') return true;
  if (!id || !text) return false;
  const item = captchaStore.get(String(id));
  if (!item || item.expiresAt < Date.now()) {
    captchaStore.delete(String(id));
    return false;
  }
  captchaStore.delete(String(id));
  return String(text).trim().toLowerCase() === item.text;
}

function createSession(user, ip, ua, opts = {}) {
  const token = randomToken(32);
  const now = nowSec();
  const hours = Number.parseInt(getSetting('session_hours') || '8', 10);
  db.prepare(`
    INSERT INTO sessions (token, user_id, created_at, expires_at, ip, ua, mfa_required)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(token, user.id, now, now + hours * 3600, ip, String(ua || '').slice(0, 500),
    opts.mfaRequired ? 1 : 0);
  return token;
}

function getSessionToken(req) {
  return req.cookies?.[config.cookieName] || '';
}

const stmtGetSessionUser = db.prepare(`
  SELECT u.id, u.username, u.real_name, u.is_admin, u.status,
    u.must_change_password,
    u.account_type, u.valid_from, u.valid_until, u.totp_enabled, u.force_mfa,
    u.email, u.email_verified, u.email_mfa,
    s.expires_at, s.mfa_required
  FROM sessions s JOIN users u ON u.id = s.user_id
  WHERE s.token = ? AND s.expires_at > ? AND u.status = 1
`);

function getSessionUser(req) {
  const token = getSessionToken(req);
  if (!token) return null;
  const row = stmtGetSessionUser.get(token, nowSec());
  if (!row) return null;
  // 临时账号到期即时失效
  if (row.account_type === 'temporary' && row.valid_until && nowSec() > row.valid_until) return null;
  row._token = token;
  return row;
}

function destroySession(token) {
  if (token) db.prepare('DELETE FROM sessions WHERE token = ?').run(token);
}

function isLocked(user) {
  if (!user || !user.locked_until) return false;
  if (user.locked_until > nowSec()) return true;
  db.prepare('UPDATE users SET locked_until = 0, failed_attempts = 0 WHERE id = ?').run(user.id);
  return false;
}

function recordLoginFailure(user) {
  if (!user) return;
  const maxFailed = Number.parseInt(getSetting('max_failed') || '5', 10);
  const lockMinutes = Number.parseInt(getSetting('lock_minutes') || '15', 10);
  const attempts = user.failed_attempts + 1;
  if (attempts >= maxFailed) {
    db.prepare('UPDATE users SET failed_attempts = ?, locked_until = ? WHERE id = ?')
      .run(attempts, nowSec() + lockMinutes * 60, user.id);
  } else {
    db.prepare('UPDATE users SET failed_attempts = ? WHERE id = ?').run(attempts, user.id);
  }
}

function resetLoginFailure(user) {
  if (user) db.prepare('UPDATE users SET failed_attempts = 0, locked_until = 0 WHERE id = ?').run(user.id);
}

// 分组授权树：账号直接所属分组 + 全部上级分组（多层嵌套，如 科室 → 部门 → 单位）
// 用递归 CTE 向上收集祖先分组；对上级分组的应用授权会自动被下级分组成员继承。
const GROUP_TREE_CTE = `
  WITH RECURSIVE my_groups(id) AS (
    SELECT group_id FROM user_group_members WHERE user_id = ?
    UNION
    SELECT g.parent_id FROM user_groups g
      JOIN my_groups mg ON g.id = mg.id
    WHERE g.parent_id <> 0
  )
`;

const stmtEffectiveGroupIds = db.prepare(`${GROUP_TREE_CTE} SELECT id FROM my_groups`);

function effectiveGroupIds(userId) {
  if (!userId) return [];
  return stmtEffectiveGroupIds.all(userId).map((r) => r.id);
}

// 热路径预编译：代理与门户接口每次请求都要做一次权限判定，避免反复编译 SQL
const stmtHasAppPermission = db.prepare(`
  ${GROUP_TREE_CTE}
  SELECT 1 AS hit FROM (
    SELECT ur.user_id, ra.app_id FROM role_apps ra
      JOIN user_roles ur ON ur.role_id = ra.role_id
    UNION
    SELECT user_id, app_id FROM user_apps
    UNION
    SELECT ? AS user_id, ga.app_id FROM user_group_apps ga
      WHERE ga.group_id IN (SELECT id FROM my_groups)
  ) WHERE user_id = ? AND app_id = ? LIMIT 1
`);
const stmtGetUserApps = db.prepare(`
  ${GROUP_TREE_CTE}
  SELECT DISTINCT a.id, a.name, a.icon, a.description, a.enabled, a.created_at, a.category_id,
    a.app_type, a.public_url
  FROM apps a
  WHERE a.enabled = 1 AND a.id IN (
    SELECT ra.app_id FROM role_apps ra
      JOIN user_roles ur ON ur.role_id = ra.role_id WHERE ur.user_id = ?
    UNION
    SELECT app_id FROM user_apps WHERE user_id = ?
    UNION
    SELECT ga.app_id FROM user_group_apps ga
      WHERE ga.group_id IN (SELECT id FROM my_groups)
  )
  ORDER BY a.id ASC
`);
const stmtGetUserRoles = db.prepare(`
  SELECT r.id, r.name, r.description FROM roles r
  JOIN user_roles ur ON ur.role_id = r.id WHERE ur.user_id = ? ORDER BY r.id
`);
const stmtLogLogin = db.prepare(`
  INSERT INTO login_logs (username, ip, ua, result, reason, created_at)
  VALUES (?, ?, ?, ?, ?, ?)
`);
const stmtLogAccess = db.prepare(`
  INSERT INTO access_logs (user_id, username, app_id, app_name, method, path, ip, status, duration_ms, created_at)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
`);

function hasAppPermission(userId, appId) {
  if (!userId || !appId) return false;
  // 三条授权路径并集：角色授权 + 账号直接授权 + 账号分组授权（含上级分组继承）
  return Boolean(stmtHasAppPermission.get(userId, userId, userId, appId));
}

function getUserApps(userId) {
  return stmtGetUserApps.all(userId, userId, userId);
}

function getUserRoles(userId) {
  return stmtGetUserRoles.all(userId);
}

function logLogin(username, ip, ua, result, reason) {
  stmtLogLogin.run(String(username || '').slice(0, 100), String(ip || '').slice(0, 100), String(ua || '').slice(0, 500), result, String(reason || '').slice(0, 200), nowSec());
}

function logAccess(entry) {
  stmtLogAccess.run(
    entry.userId || 0,
    String(entry.username || '').slice(0, 100),
    entry.appId || 0,
    String(entry.appName || '').slice(0, 100),
    String(entry.method || '').slice(0, 20),
    String(entry.path || '').slice(0, 900),
    String(entry.ip || '').slice(0, 100),
    entry.status || 0,
    entry.durationMs || 0,
    nowSec(),
  );
}

/** 判断登录完成后是否需要 MFA，返回原因（空串=不需要） */
function mfaReasonFor(user, ip, deviceId, policyForce) {
  if (policyForce) return '访问策略要求二次验证';
  if (getSetting('mfa_mode') === 'required') return '系统已强制启用双因素认证';
  if (user.force_mfa) return '管理员要求该账号启用双因素认证';
  // 已绑定 TOTP 或已开启邮箱验证码（且已验证邮箱）的账号，在未信任设备上登录需二次验证
  const hasEmailMfa = Boolean(user.email && Number(user.email_verified) && Number(user.email_mfa));
  if (user.totp_enabled || hasEmailMfa) {
    if (!isTrustedDevice(user.id, deviceId)) return '已启用双因素认证';
  }
  return '';
}

/**
 * 完成登录：创建会话、写日志、触发告警。
 * 返回 { token, user }
 */
function completeLogin(user, ip, ua, deviceId, opts = {}) {
  const token = createSession(user, ip, ua, opts);
  resetLoginFailure(user);
  logLogin(user.username, ip, ua, 'success', '登录成功');
  alert.checkNewDevice(user, deviceId, ip, ua);
  alert.checkNewIp(user, ip);
  alert.updateLoginFootprint(user.id, ip, deviceId);
  return token;
}

module.exports = {
  issueCaptcha, verifyCaptcha, createSession, getSessionToken, getSessionUser,
  destroySession, isLocked, recordLoginFailure, resetLoginFailure,
  hasAppPermission, getUserApps, getUserRoles, effectiveGroupIds, logLogin, logAccess,
  mfaReasonFor, completeLogin, evaluateGlobal,
};
