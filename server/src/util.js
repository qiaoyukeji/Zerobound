'use strict';

/**
 * 通用工具模块
 * ------------------------------------------------------------------
 * 提供各模块共用的纯函数，无业务状态：
 *   - HTTP 响应：sendJson / ok / fail
 *   - 安全：hashPassword（PBKDF2 加盐）、randomToken、decryptSecret
 *   - 验证码：createCaptcha（基于 svg-captcha）
 *   - 地址处理：normalizeBackend / normalizeTargetPath（应用地址规范化）
 *   - 密码策略：passwordIssue（复杂度校验）
 *   - 其它：escapeHtml、getClientIp、formatBytes 等
 *
 * normalizeBackend 是「应用打不开」问题的关键：把用户填写的
 * http://host/base/#/route 拆成干净的 origin + path_prefix，避免路径重复。
 */

const crypto = require('node:crypto');
const svgCaptcha = require('svg-captcha');

function sendJson(res, status, data, extraHeaders = {}) {
  const body = JSON.stringify(data);
  res.status(status).set({
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...extraHeaders,
  }).send(body);
}

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(String(password), salt, 64).toString('hex');
  return `scrypt$${salt}$${hash}`;
}

function verifyPassword(password, stored) {
  try {
    const [scheme, salt, expected] = String(stored).split('$');
    if (scheme !== 'scrypt' || !salt || !expected) return false;
    const actual = crypto.scryptSync(String(password), salt, 64);
    const expectedBuf = Buffer.from(expected, 'hex');
    return actual.length === expectedBuf.length && crypto.timingSafeEqual(actual, expectedBuf);
  } catch {
    return false;
  }
}

/**
 * 异步校验密码：scrypt 在 libuv 线程池执行，不阻塞事件循环。
 * 用于登录等并发入口，避免多个登录同时进行时把整个服务卡住。
 */
function verifyPasswordAsync(password, stored) {
  return new Promise((resolve) => {
    try {
      const [scheme, salt, expected] = String(stored).split('$');
      if (scheme !== 'scrypt' || !salt || !expected) return resolve(false);
      const expectedBuf = Buffer.from(expected, 'hex');
      if (!expectedBuf.length) return resolve(false);
      crypto.scrypt(String(password), salt, 64, (err, actual) => {
        if (err) return resolve(false);
        try {
          resolve(actual.length === expectedBuf.length && crypto.timingSafeEqual(actual, expectedBuf));
        } catch {
          resolve(false);
        }
      });
    } catch {
      resolve(false);
    }
  });
}

/**
 * 密码复杂度校验：最少长度 + 至少 N 类字符（小写/大写/数字/符号）。
 * 返回空字符串表示通过，否则返回可直接展示给用户的提示。
 */
function passwordIssue(password, { minLen = 8, minClasses = 2, username = '' } = {}) {
  const pwd = String(password || '');
  const length = Math.max(1, Math.min(Math.trunc(Number(minLen) || 8), 128));
  const classes = Math.max(0, Math.min(Math.trunc(Number(minClasses) || 0), 4));
  if (pwd.length < length) return `密码长度不能少于 ${length} 位`;
  let found = 0;
  if (/[a-z]/.test(pwd)) found += 1;
  if (/[A-Z]/.test(pwd)) found += 1;
  if (/\d/.test(pwd)) found += 1;
  if (/[^A-Za-z0-9]/.test(pwd)) found += 1;
  if (found < classes) {
    return `密码至少需要包含 ${classes} 类字符（小写字母、大写字母、数字、符号）`;
  }
  const name = String(username || '').trim();
  if (name.length >= 3 && pwd.toLowerCase().includes(name.toLowerCase())) {
    return '密码不能包含账号名称';
  }
  return '';
}

function randomToken(bytes = 32) {
  return crypto.randomBytes(bytes).toString('hex');
}

function buildCookie(name, value, { maxAge, secure, path = '/' } = {}) {
  const parts = [`${name}=${value}`, `Path=${path}`, 'HttpOnly', 'SameSite=Lax'];
  if (maxAge !== undefined) parts.push(`Max-Age=${Math.max(0, Math.floor(maxAge))}`);
  if (secure) parts.push('Secure');
  return parts.join('; ');
}

function getClientIp(req, trustProxy) {
  if (trustProxy) {
    const forwarded = req.headers['x-forwarded-for'];
    if (forwarded) return String(forwarded).split(',')[0].trim();
  }
  return req.socket?.remoteAddress || '';
}

function escapeHtml(input) {
  return String(input ?? '').replace(/[&<>"']/g, (ch) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[ch]);
}

function createCaptcha() {
  const captcha = svgCaptcha.create({ size: 4, noise: 3, color: true, background: '#f4f7fb', width: 130, height: 44 });
  return { text: captcha.text, svg: captcha.data };
}

function nowSec() {
  return Math.floor(Date.now() / 1000);
}

function csvCell(value) {
  let text = String(value ?? '');
  // 防 CSV 公式注入：以 = + - @ 或制表符/回车开头的单元格前置单引号，避免 Excel/WPS 当公式执行
  if (/^[=+\-@\t\r]/.test(text) || /^\s+[=+\-@]/.test(text)) text = `'${text}`;
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

// AES-256-GCM 加解密：用于 SSO 代填密码等敏感配置落库加密。
// 主密钥优先取环境变量 APP_SECRET，否则使用本机数据目录下的持久化密钥文件。
let _cipherKey = null;
function cipherKey() {
  if (_cipherKey) return _cipherKey;
  const envKey = process.env.APP_SECRET || '';
  if (envKey) {
    _cipherKey = crypto.createHash('sha256').update(envKey).digest();
    return _cipherKey;
  }
  const fs = require('node:fs');
  const path = require('node:path');
  const keyPath = path.resolve(__dirname, '..', 'data', '.app-secret');
  fs.mkdirSync(path.dirname(keyPath), { recursive: true });
  if (!fs.existsSync(keyPath)) fs.writeFileSync(keyPath, crypto.randomBytes(32).toString('hex'), { mode: 0o600 });
  _cipherKey = crypto.createHash('sha256').update(fs.readFileSync(keyPath, 'utf8').trim()).digest();
  return _cipherKey;
}

function encryptSecret(plaintext) {
  if (plaintext === undefined || plaintext === null || plaintext === '') return '';
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', cipherKey(), iv);
  const enc = Buffer.concat([cipher.update(String(plaintext), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1.${iv.toString('base64url')}.${tag.toString('base64url')}.${enc.toString('base64url')}`;
}

function decryptSecret(stored) {
  try {
    const [version, ivB64, tagB64, encB64] = String(stored || '').split('.');
    if (version !== 'v1' || !ivB64 || !tagB64 || !encB64) return '';
    const decipher = crypto.createDecipheriv('aes-256-gcm', cipherKey(), Buffer.from(ivB64, 'base64url'));
    decipher.setAuthTag(Buffer.from(tagB64, 'base64url'));
    return Buffer.concat([decipher.update(Buffer.from(encB64, 'base64url')), decipher.final()]).toString('utf8');
  } catch {
    return '';
  }
}

/**
 * 规范化应用的后端地址与路径前缀。
 *
 * 背景：管理员常把浏览器地址栏里的完整 URL（含子路径与 #hash）粘到「后端地址」，
 * 同时又填了「路径前缀」，导致代理把两段路径叠加，请求落到错误路径；
 * 后端是 SPA 时会对错误路径返回 index.html，JS 资源拿到 HTML 后页面白屏。
 *
 * 规则：
 *  - 后端地址只保留协议+域名+端口（origin），丢弃 query 与 #hash；
 *  - 地址自带的路径作为后端基础路径；若与「路径前缀」语义重复则去重；
 *    两者互不相关时以地址中的路径为准，并返回 warning 提示管理员。
 *  - 最终统一存为 target_url=origin、path_prefix=基础路径，代理只需拼一段。
 */
function normalizeBackend(rawUrl, rawPrefix = '') {
  let u;
  try { u = new URL(String(rawUrl || '').trim()); } catch { return null; }
  if (!['http:', 'https:'].includes(u.protocol)) return null;

  const urlPath = String(u.pathname || '').replace(/\/+$/, '').replace(/^\/+/, '');
  const prefix = String(rawPrefix || '').replace(/^\/+/, '').replace(/\/+$/, '');
  let path = '';
  let warning = '';

  if (urlPath && prefix) {
    if (urlPath === prefix || urlPath.endsWith('/' + prefix)) {
      path = urlPath; // 前缀已包含在地址路径中
    } else if (prefix.startsWith(urlPath + '/')) {
      path = prefix; // 前缀是地址路径的延伸
    } else {
      path = urlPath; // 两者无关：以地址中的真实路径为准
      warning = `后端地址已包含路径 /${urlPath}，已忽略单独的「路径前缀」/${prefix}`;
    }
  } else {
    path = urlPath || prefix;
  }

  return {
    targetUrl: u.origin,
    pathPrefix: path ? '/' + path : '',
    warning,
    hadHash: Boolean(u.hash),
  };
}

module.exports = {
  sendJson, hashPassword, verifyPassword, verifyPasswordAsync, passwordIssue, randomToken, buildCookie,
  getClientIp, escapeHtml, createCaptcha, nowSec, csvCell, encryptSecret, decryptSecret,
  normalizeBackend,
};
