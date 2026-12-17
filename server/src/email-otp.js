'use strict';

/**
 * 邮箱验证码模块
 * ------------------------------------------------------------------
 * 依赖管理员在后台配置的 SMTP（smtp_host / smtp_user / smtp_pass），
 * 提供两类一次性验证码：
 *   - bind ：个人中心绑定 / 更换邮箱时校验邮箱归属；
 *   - login：登录二次验证（与 TOTP 动态口令并列的第二因子）。
 *
 * 安全设计：
 *   - 验证码使用 crypto.randomInt 生成 6 位数字，仅以 SHA-256 摘要落库；
 *   - 10 分钟过期、一次性使用（消费时原子置 consumed=1，防并发重复使用）；
 *   - 同一验证码最多允许 5 次错误尝试，超限后需重新获取；
 *   - 发送侧限速：同一用户同一用途 60 秒冷却 + 每小时最多 5 条，防止邮件轰炸；
 *   - 校验使用 timingSafeEqual 比较摘要，避免时序侧信道。
 */

const crypto = require('node:crypto');
const { db, getSetting, nowSec } = require('./db');
const { sendMail } = require('./smtp');

const CODE_TTL_SEC = 600;          // 验证码有效期：10 分钟
const RESEND_COOLDOWN_SEC = 60;    // 同一用户同一用途的重发冷却：60 秒
const MAX_PER_HOUR = 5;            // 同一用户同一用途每小时最多发送 5 条
const MAX_VERIFY_ATTEMPTS = 5;     // 同一验证码最多允许 5 次错误尝试
const EMAIL_RE = /^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/;

/** 规范化并校验邮箱地址；非法返回空串（同时阻止换行等头注入字符） */
function normalizeEmail(value) {
  const email = String(value ?? '').trim().toLowerCase();
  if (!email || email.length > 200 || !EMAIL_RE.test(email)) return '';
  return email;
}

/** 邮箱脱敏展示：ab***@example.com */
function maskEmail(email) {
  const text = String(email || '');
  const at = text.indexOf('@');
  if (at <= 0) return '';
  const name = text.slice(0, at);
  const domain = text.slice(at + 1);
  const head = name.slice(0, Math.min(2, name.length));
  return `${head}${'*'.repeat(Math.max(1, name.length - head.length))}@${domain}`;
}

/** SMTP 是否已配置完整（主机 + 账号 + 密码） */
function smtpReady() {
  return Boolean(getSetting('smtp_host') && getSetting('smtp_user') && getSetting('smtp_pass'));
}

/** 是否允许使用邮箱验证码作为登录二次验证（总开关 + SMTP 就绪） */
function loginEmailEnabled() {
  return smtpReady() && getSetting('email_otp_login') !== '0';
}

/** 账号是否具备邮箱二次验证条件（已绑定已验证 + 已开启开关） */
function userEmailMfaReady(user) {
  return Boolean(user && user.email && Number(user.email_verified) && Number(user.email_mfa));
}

function hashCode(code) {
  return crypto.createHash('sha256').update(String(code)).digest('hex');
}

/** 生成 6 位数字验证码（crypto 强随机） */
function generateCode() {
  return String(crypto.randomInt(0, 1000000)).padStart(6, '0');
}

/** 拼装邮件正文（纯文本，避免 HTML 注入面） */
function buildText({ username, scene, code, ttlMin }) {
  return [
    '您好，',
    '',
    `您正在【零界零信任WebVPN】进行「${scene}」，本次验证码为：`,
    '',
    `        ${code}`,
    '',
    `验证码 ${ttlMin} 分钟内有效，仅可使用一次；请勿转发或告知他人。`,
    '如非本人操作，请忽略本邮件并及时检查账号安全。',
    '',
    '（本邮件由系统自动发送，请勿直接回复）',
  ].join('\r\n');
}

/**
 * 签发并发送邮箱验证码。
 * @param {object} opts { userId, email, purpose, username, scene, ttlSec }
 * @returns {Promise<{ok:boolean, error?:string, retryAfter?:number, cooldown?:number, expiresIn?:number}>}
 */
async function issueEmailCode({ userId, email, purpose, username = '', scene = '身份验证', ttlSec = CODE_TTL_SEC }) {
  const to = normalizeEmail(email);
  if (!to) return { ok: false, error: '邮箱地址格式不正确' };
  if (!smtpReady()) return { ok: false, error: '管理员尚未配置 SMTP 邮件服务，暂无法发送验证码' };

  const now = nowSec();
  // 冷却：同一用户同一用途 60 秒内只允许发送一次
  const last = db.prepare(
    'SELECT created_at FROM email_codes WHERE user_id = ? AND purpose = ? ORDER BY id DESC LIMIT 1',
  ).get(userId, purpose);
  if (last && now - Number(last.created_at) < RESEND_COOLDOWN_SEC) {
    const retryAfter = RESEND_COOLDOWN_SEC - (now - Number(last.created_at));
    return { ok: false, error: `发送过于频繁，请 ${retryAfter} 秒后再试`, retryAfter };
  }
  // 每小时总量限制，防止被用于邮件轰炸
  const hourCount = db.prepare(
    'SELECT COUNT(*) AS n FROM email_codes WHERE user_id = ? AND purpose = ? AND created_at > ?',
  ).get(userId, purpose, now - 3600).n;
  if (hourCount >= MAX_PER_HOUR) {
    return { ok: false, error: '1 小时内验证码发送次数已达上限，请稍后再试' };
  }

  const code = generateCode();
  const info = db.prepare(`INSERT INTO email_codes
    (user_id, email, purpose, code_hash, created_at, expires_at, attempts, consumed)
    VALUES (?, ?, ?, ?, ?, ?, 0, 0)`)
    .run(userId, to, purpose, hashCode(code), now, now + ttlSec);

  const ttlMin = Math.max(1, Math.round(ttlSec / 60));
  try {
    await sendMail({
      host: getSetting('smtp_host'),
      port: Number.parseInt(getSetting('smtp_port') || '465', 10),
      secure: getSetting('smtp_secure') !== '0',
      user: getSetting('smtp_user'),
      pass: getSetting('smtp_pass'),
      from: getSetting('smtp_from') || getSetting('smtp_user'),
      to,
      subject: `【零界零信任WebVPN】邮箱验证码：${scene}`,
      text: buildText({ username, scene, code, ttlMin }),
      timeout: 8000,
    });
  } catch {
    // 发送失败：清理本次验证码记录，避免占用每小时配额与留下无效记录
    db.prepare('DELETE FROM email_codes WHERE id = ?').run(info.lastInsertRowid);
    return { ok: false, error: '邮件发送失败，请联系管理员检查 SMTP 配置' };
  }
  return { ok: true, cooldown: RESEND_COOLDOWN_SEC, expiresIn: ttlSec };
}

/**
 * 校验邮箱验证码。
 * 只认该用户该用途下最新一条未消费的有效验证码；成功后原子消费，失败累计尝试次数。
 * @returns {{ok:boolean, email?:string, error?:string, attemptsLeft?:number}}
 */
function verifyEmailCode(userId, purpose, code) {
  const input = String(code ?? '').replace(/\D/g, '');
  const row = db.prepare(`SELECT * FROM email_codes
    WHERE user_id = ? AND purpose = ? AND consumed = 0 AND expires_at > ?
    ORDER BY id DESC LIMIT 1`).get(userId, purpose, nowSec());
  if (!row) return { ok: false, error: '验证码不存在或已过期，请重新获取' };
  if (Number(row.attempts) >= MAX_VERIFY_ATTEMPTS) {
    db.prepare('UPDATE email_codes SET consumed = 1 WHERE id = ?').run(row.id);
    return { ok: false, error: '验证码错误次数过多，请重新获取' };
  }
  const expect = Buffer.from(String(row.code_hash), 'hex');
  const actual = Buffer.from(hashCode(input), 'hex');
  const matched = input.length === 6 && expect.length === actual.length &&
    crypto.timingSafeEqual(expect, actual);
  if (!matched) {
    const next = Number(row.attempts) + 1;
    if (next >= MAX_VERIFY_ATTEMPTS) {
      db.prepare('UPDATE email_codes SET attempts = ?, consumed = 1 WHERE id = ?').run(next, row.id);
      return { ok: false, error: '验证码错误次数过多，请重新获取' };
    }
    db.prepare('UPDATE email_codes SET attempts = ? WHERE id = ?').run(next, row.id);
    return { ok: false, error: `验证码错误（还可尝试 ${MAX_VERIFY_ATTEMPTS - next} 次）`, attemptsLeft: MAX_VERIFY_ATTEMPTS - next };
  }
  // 原子消费：并发提交同一验证码时只有一次能成功
  const upd = db.prepare('UPDATE email_codes SET consumed = 1 WHERE id = ? AND consumed = 0').run(row.id);
  if (upd.changes === 0) return { ok: false, error: '验证码已使用，请重新获取' };
  return { ok: true, email: row.email };
}

/** 作废某用户某用途下所有未使用验证码（更换邮箱、解绑邮箱时调用） */
function invalidateCodes(userId, purpose) {
  if (purpose) {
    db.prepare('UPDATE email_codes SET consumed = 1 WHERE user_id = ? AND purpose = ? AND consumed = 0').run(userId, purpose);
  } else {
    db.prepare('UPDATE email_codes SET consumed = 1 WHERE user_id = ? AND consumed = 0').run(userId);
  }
}

/** 发送测试邮件（后台 SMTP 配置验证用），返回 { ok, error? } */
async function sendTestMail(to) {
  const target = normalizeEmail(to);
  if (!target) return { ok: false, error: '收件邮箱格式不正确' };
  if (!smtpReady()) return { ok: false, error: '请先填写并保存 SMTP 服务器、账号与密码' };
  try {
    await sendMail({
      host: getSetting('smtp_host'),
      port: Number.parseInt(getSetting('smtp_port') || '465', 10),
      secure: getSetting('smtp_secure') !== '0',
      user: getSetting('smtp_user'),
      pass: getSetting('smtp_pass'),
      from: getSetting('smtp_from') || getSetting('smtp_user'),
      to: target,
      subject: '【零界零信任WebVPN】SMTP 邮件服务测试',
      text: [
        '您好，',
        '',
        '这是一封来自「零界零信任WebVPN」的测试邮件。',
        '收到本邮件说明后台 SMTP 配置正确，可用于告警通知与用户邮箱验证码发送。',
        '',
        `发送时间：${new Date().toLocaleString('zh-CN', { hour12: false })}`,
      ].join('\r\n'),
      timeout: 8000,
    });
    return { ok: true };
  } catch (err) {
    return { ok: false, error: `发送失败：${String(err && err.message ? err.message : err).slice(0, 120)}` };
  }
}

module.exports = {
  CODE_TTL_SEC, RESEND_COOLDOWN_SEC, MAX_PER_HOUR, MAX_VERIFY_ATTEMPTS,
  normalizeEmail, maskEmail, smtpReady, loginEmailEnabled, userEmailMfaReady,
  issueEmailCode, verifyEmailCode, invalidateCodes, sendTestMail,
};
