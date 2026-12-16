'use strict';

/**
 * MFA 模块：RFC 6238 TOTP（基于时间的一次性口令）+ 恢复码 + 可信设备。
 * 纯 Node crypto 实现，无第三方依赖。
 */
const crypto = require('node:crypto');
const { db, getSetting, nowSec } = require('./db');
const { randomToken } = require('./util');

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

function base32Encode(buffer) {
  let bits = '';
  for (const byte of buffer) bits += byte.toString(2).padStart(8, '0');
  let out = '';
  for (let i = 0; i < bits.length; i += 5) {
    out += BASE32_ALPHABET[Number.parseInt(bits.slice(i, i + 5).padEnd(5, '0'), 2)];
  }
  return out;
}

function base32Decode(str) {
  const clean = String(str || '').toUpperCase().replace(/=+$/, '').replace(/[^A-Z2-7]/g, '');
  let bits = '';
  for (const ch of clean) {
    const idx = BASE32_ALPHABET.indexOf(ch);
    if (idx < 0) continue;
    bits += idx.toString(2).padStart(5, '0');
  }
  const bytes = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) bytes.push(Number.parseInt(bits.slice(i, i + 8), 2));
  return Buffer.from(bytes);
}

function generateSecret() {
  return base32Encode(crypto.randomBytes(20));
}

function totpAt(secretBuffer, counter) {
  const buf = Buffer.alloc(8);
  buf.writeBigUInt64BE(BigInt(counter));
  const hmac = crypto.createHmac('sha1', secretBuffer).update(buf).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const code = ((hmac[offset] & 0x7f) << 24) |
    ((hmac[offset + 1] & 0xff) << 16) |
    ((hmac[offset + 2] & 0xff) << 8) |
    (hmac[offset + 3] & 0xff);
  return String(code % 1000000).padStart(6, '0');
}

function generateCode(secret, atMs = Date.now()) {
  const counter = Math.floor(atMs / 1000 / 30);
  return totpAt(base32Decode(secret), counter);
}

/**
 * 校验 TOTP，默认允许前后各 1 个时间窗（±30 秒）容错。
 * 返回 { ok, step }：step 为命中的时间步，用于防重放（同一码不允许重复使用）。
 */
function verifyCodeWithStep(secret, code, { window = 1 } = {}) {
  const input = String(code || '').replace(/\D/g, '');
  if (input.length !== 6) return { ok: false, step: 0 };
  const buf = base32Decode(secret);
  const counter = Math.floor(Date.now() / 1000 / 30);
  for (let delta = -window; delta <= window; delta += 1) {
    const step = counter + delta;
    const candidate = totpAt(buf, step);
    if (candidate.length === input.length && crypto.timingSafeEqual(Buffer.from(candidate), Buffer.from(input))) {
      return { ok: true, step };
    }
  }
  return { ok: false, step: 0 };
}

/** 兼容旧调用：只返回布尔值 */
function verifyCode(secret, code, options = {}) {
  return verifyCodeWithStep(secret, code, options).ok;
}

function otpauthUri(secret, username, issuer = '零界零信任WebVPN') {
  const label = encodeURIComponent(`${issuer}:${username}`);
  const params = new URLSearchParams({ secret, issuer, algorithm: 'SHA1', digits: '6', period: '30' });
  return `otpauth://totp/${label}?${params.toString()}`;
}

function hashCode(code) {
  return crypto.createHash('sha256').update(String(code).toUpperCase()).digest('hex');
}

function generateRecoveryCodes(count = 10) {
  return Array.from({ length: count }, () => {
    const raw = crypto.randomBytes(6).toString('base64url').toUpperCase();
    return `${raw.slice(0, 4)}-${raw.slice(4, 8)}`;
  });
}

function saveRecoveryCodes(userId, codes) {
  const now = nowSec();
  const del = db.prepare('DELETE FROM recovery_codes WHERE user_id = ?');
  const ins = db.prepare('INSERT INTO recovery_codes (user_id, code_hash, used, created_at) VALUES (?, ?, 0, ?)');
  del.run(userId);
  for (const code of codes) ins.run(userId, hashCode(code), now);
}

/** 消费一个恢复码（一次性） */
function consumeRecoveryCode(userId, code) {
  if (!code) return false;
  const row = db.prepare('SELECT id FROM recovery_codes WHERE user_id = ? AND code_hash = ? AND used = 0')
    .get(userId, hashCode(code));
  if (!row) return false;
  db.prepare('UPDATE recovery_codes SET used = 1 WHERE id = ?').run(row.id);
  return true;
}

/** 校验 TOTP 或恢复码；TOTP 记录已用时间步，拒绝同一码重放 */
function verifyMfa(userId, secret, code) {
  const checked = verifyCodeWithStep(secret, code);
  if (checked.ok) {
    const row = db.prepare('SELECT totp_last_step FROM users WHERE id = ?').get(userId);
    if (row && checked.step <= Number(row.totp_last_step || 0)) {
      return { ok: false, replay: true };
    }
    db.prepare('UPDATE users SET totp_last_step = ? WHERE id = ?').run(checked.step, userId);
    return { ok: true, method: 'totp' };
  }
  if (consumeRecoveryCode(userId, code)) return { ok: true, method: 'recovery' };
  return { ok: false };
}

// ---------- 可信设备 ----------
function isTrustedDevice(userId, deviceId) {
  if (!deviceId) return false;
  return Boolean(db.prepare(`
    SELECT 1 FROM trusted_devices WHERE user_id = ? AND device_id = ? AND expires_at > ? LIMIT 1
  `).get(userId, deviceId, nowSec()));
}

function trustDevice(userId, deviceId, ip, ua) {
  if (!deviceId) return;
  const days = Math.min(Math.max(Number.parseInt(getSetting('trusted_days') || '30', 10) || 30, 1), 365);
  const now = nowSec();
  db.prepare(`
    INSERT INTO trusted_devices (user_id, device_id, ip, ua, created_at, expires_at)
    VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT DO NOTHING
  `).run(userId, deviceId, String(ip || '').slice(0, 100), String(ua || '').slice(0, 500), now, now + days * 86400);
}

function listTrustedDevices(userId) {
  return db.prepare(`
    SELECT id, device_id, ip, ua, created_at, expires_at FROM trusted_devices
    WHERE user_id = ? AND expires_at > ? ORDER BY id DESC
  `).all(userId, nowSec());
}

function removeTrustedDevice(userId, id) {
  return db.prepare('DELETE FROM trusted_devices WHERE user_id = ? AND id = ?').run(userId, Number(id)).changes > 0;
}

// ---------- MFA 待验证会话 ----------
function createMfaPending(user, ip, ua, deviceId, reason, ttlSec = 300) {
  const token = randomToken(32);
  const now = nowSec();
  db.prepare(`
    INSERT INTO mfa_pending (token, user_id, created_at, expires_at, ip, ua, device_id, reason)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(token, user.id, now, now + ttlSec, String(ip || '').slice(0, 100),
    String(ua || '').slice(0, 500), String(deviceId || '').slice(0, 200), String(reason || ''));
  return token;
}

function getMfaPending(token) {
  if (!token) return null;
  const row = db.prepare(`
    SELECT mp.*, u.totp_secret, u.totp_enabled, u.username, u.status
    FROM mfa_pending mp JOIN users u ON u.id = mp.user_id
    WHERE mp.token = ? AND mp.expires_at > ? AND u.status = 1
  `).get(String(token), nowSec());
  return row || null;
}

function consumeMfaPending(token) {
  db.prepare('DELETE FROM mfa_pending WHERE token = ?').run(String(token));
}

/**
 * 记录一次二次验证失败；达到上限（默认 5 次）后直接销毁 pending，
 * 防止对 6 位 TOTP 做暴力尝试。
 */
function recordMfaPendingFailure(token, maxAttempts = 5) {
  const row = db.prepare('SELECT attempts FROM mfa_pending WHERE token = ?').get(String(token));
  if (!row) return 0;
  const next = Number(row.attempts || 0) + 1;
  if (next >= maxAttempts) {
    db.prepare('DELETE FROM mfa_pending WHERE token = ?').run(String(token));
  } else {
    db.prepare('UPDATE mfa_pending SET attempts = ? WHERE token = ?').run(next, String(token));
  }
  return next;
}

module.exports = {
  base32Encode, base32Decode, generateSecret, generateCode, verifyCode, verifyCodeWithStep,
  otpauthUri, generateRecoveryCodes, saveRecoveryCodes, consumeRecoveryCode, verifyMfa,
  isTrustedDevice, trustDevice, listTrustedDevices, removeTrustedDevice,
  createMfaPending, getMfaPending, consumeMfaPending, recordMfaPendingFailure, hashCode,
};
