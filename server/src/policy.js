'use strict';

/**
 * 访问策略引擎：主体(全体/用户/角色) × 资源(全局/应用) × 条件(星期/时段/源IP CIDR) → 动作。
 * 命中优先级：按 priority 升序、id 升序，首个命中的策略决定动作；无命中默认放行。
 * 动作：deny 拒绝 / require_mfa 二次验证 / allow 显式放行。
 */
const { db, nowSec } = require('./db');

function parseIpv4(ip) {
  const m = String(ip || '').match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!m) return null;
  const parts = m.slice(1).map(Number);
  if (parts.some((n) => n > 255)) return null;
  return parts.reduce((acc, n) => (acc << 8) + n, 0) >>> 0;
}

/** 判断 IP 是否落在 CIDR 列表内（逗号/换行/空格分隔，支持 192.168.1.0/24 与单个 IP） */
function ipInWhitelist(ip, whitelist) {
  const entries = String(whitelist || '').split(/[,;\n\r\s]+/).filter(Boolean);
  if (!entries.length) return true; // 未配置白名单 = 不限制
  const value = parseIpv4(ip);
  if (value === null) return false;
  for (const entry of entries) {
    const [cidr, bitsRaw] = entry.split('/');
    const network = parseIpv4(cidr);
    if (network === null) continue;
    const bits = bitsRaw === undefined ? 32 : Number.parseInt(bitsRaw, 10);
    if (!Number.isFinite(bits) || bits < 0 || bits > 32) continue;
    const mask = bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0;
    if (((value & mask) >>> 0) === ((network & mask) >>> 0)) return true;
  }
  return false;
}

/** 星期匹配：days 形如 '1,2,3,4,5'（0=周日），空串=不限 */
function dayMatches(days, date = new Date()) {
  const list = String(days || '').split(',').map((s) => Number.parseInt(s, 10)).filter((n) => Number.isFinite(n) && n >= 0 && n <= 6);
  if (!list.length) return true;
  return list.includes(date.getDay());
}

function timeToMinutes(value) {
  const m = String(value || '').match(/^(\d{1,2}):(\d{2})$/);
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h > 23 || min > 59) return null;
  return h * 60 + min;
}

/** 时段匹配：mode=within 要求落在窗口内；mode=outside 要求落在窗口外 */
function timeMatches(policy, date = new Date()) {
  const start = timeToMinutes(policy.time_start);
  const end = timeToMinutes(policy.time_end);
  if (start === null || end === null || start === end) return true; // 未配置完整窗口 = 不限
  const now = date.getHours() * 60 + date.getMinutes();
  const within = start < end
    ? (now >= start && now <= end)
    : (now >= start || now <= end); // 跨午夜窗口
  return policy.time_mode === 'outside' ? !within : within;
}

function subjectMatches(policy, userId, roleIds) {
  if (policy.subject_type === 'all') return true;
  if (policy.subject_type === 'user') return Number(policy.subject_id) === Number(userId);
  if (policy.subject_type === 'role') return (roleIds || []).map(Number).includes(Number(policy.subject_id));
  return false;
}

function scopeMatches(policy, appId) {
  if (policy.scope === 'global') return true;
  if (policy.scope === 'app') return Number(policy.app_id) === Number(appId);
  return false;
}

/** 条件是否命中（不含主体/资源，用于审计说明） */
function conditionsMatch(policy, ip, date) {
  return dayMatches(policy.days, date) && timeMatches(policy, date) && ipInWhitelist(ip, policy.ip_whitelist);
}

/**
 * 评估访问决策。
 * @returns {{allowed:boolean, action:string, reason:string, policyId:number}}
 */
function evaluate({ userId, roleIds = [], appId = 0, ip = '', nowMs = Date.now() }) {
  const date = new Date(nowMs);
  const rows = db.prepare(`
    SELECT * FROM policies WHERE enabled = 1 ORDER BY priority ASC, id ASC
  `).all();
  for (const policy of rows) {
    if (!scopeMatches(policy, appId)) continue;
    if (!subjectMatches(policy, userId, roleIds)) continue;
    if (!conditionsMatch(policy, ip, date)) continue;
    if (policy.action === 'deny') {
      return { allowed: false, action: 'deny', reason: policy.name || '访问策略拒绝', policyId: policy.id };
    }
    if (policy.action === 'require_mfa') {
      return { allowed: true, action: 'require_mfa', reason: policy.name || '策略要求二次验证', policyId: policy.id };
    }
    if (policy.action === 'allow') {
      return { allowed: true, action: 'allow', reason: policy.name || '策略放行', policyId: policy.id };
    }
  }
  return { allowed: true, action: 'default', reason: '未命中任何策略，默认放行', policyId: 0 };
}

/** 全局策略（登录阶段用）：只评估 scope=global */
function evaluateGlobal({ userId, roleIds = [], ip = '', nowMs = Date.now() }) {
  const date = new Date(nowMs);
  const rows = db.prepare(`
    SELECT * FROM policies WHERE enabled = 1 AND scope = 'global' ORDER BY priority ASC, id ASC
  `).all();
  for (const policy of rows) {
    if (!subjectMatches(policy, userId, roleIds)) continue;
    if (!conditionsMatch(policy, ip, date)) continue;
    if (policy.action === 'deny') {
      return { allowed: false, action: 'deny', reason: policy.name || '全局访问策略拒绝', policyId: policy.id };
    }
    if (policy.action === 'require_mfa') {
      return { allowed: true, action: 'require_mfa', reason: policy.name, policyId: policy.id };
    }
  }
  return { allowed: true, action: 'default', reason: '', policyId: 0 };
}

function validatePolicy(body) {
  const errors = [];
  const scope = String(body.scope || 'global');
  const action = String(body.action || 'deny');
  const subjectType = String(body.subject_type || 'all');
  const timeMode = String(body.time_mode || 'within');
  if (!['global', 'app'].includes(scope)) errors.push('scope 不合法');
  if (!['deny', 'allow', 'require_mfa'].includes(action)) errors.push('action 不合法');
  if (!['all', 'user', 'role'].includes(subjectType)) errors.push('subject_type 不合法');
  if (!['within', 'outside'].includes(timeMode)) errors.push('time_mode 不合法');
  if (scope === 'app' && !Number.isFinite(Number(body.app_id))) errors.push('app_id 不合法');
  if (subjectType !== 'all' && !Number.isFinite(Number(body.subject_id))) errors.push('subject_id 不合法');
  const start = timeToMinutes(body.time_start);
  const end = timeToMinutes(body.time_end);
  if ((body.time_start && start === null) || (body.time_end && end === null)) errors.push('时段格式应为 HH:MM');
  const days = String(body.days || '').split(',').map((s) => s.trim()).filter(Boolean);
  if (days.some((d) => !/^[0-6]$/.test(d))) errors.push('days 只能是 0-6 的逗号分隔列表');
  const priority = Number.parseInt(body.priority, 10);
  if (!Number.isFinite(priority) || priority < 0 || priority > 9999) errors.push('priority 不合法');
  return errors;
}

module.exports = {
  parseIpv4, ipInWhitelist, dayMatches, timeMatches, timeToMinutes,
  evaluate, evaluateGlobal, validatePolicy,
};
