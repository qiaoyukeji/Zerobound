'use strict';

/**
 * 数据访问层
 * ------------------------------------------------------------------
 * 双引擎设计：优先加载第三方 better-sqlite3；若原生模块编译失败，
 * 自动回退到 Node 22 内置的 node:sqlite（实验特性），保证零编译也能运行。
 *
 * 职责：
 *   - 建库建表、索引与外键约束；
 *   - 幂等迁移：新增字段/表、历史脏数据修复（如 target_url 拆分）；
 *   - 默认设置注入与品牌名升级；
 *   - 提供 getSetting/setSetting/nowSec/transaction 等公共能力；
 *   - 定时清理过期会话、MFA pending、可信设备与超期日志。
 *
 * transaction() 抹平两种引擎的事务 API 差异，业务代码无需关心底层引擎。
 */

const fs = require('node:fs');
const path = require('node:path');
const config = require('./config');
const { hashPassword, verifyPassword, normalizeBackend } = require('./util');

// 优先使用第三方 better-sqlite3；若原生模块在此平台编译失败，回退到 Node 内置 SQLite。
let DatabaseCtor;
let engine;
try {
  DatabaseCtor = require('better-sqlite3');
  const probe = new DatabaseCtor(':memory:');
  probe.close();
  engine = 'better-sqlite3';
} catch {
  DatabaseCtor = require('node:sqlite').DatabaseSync;
  engine = 'node:sqlite (内置回退)';
}

fs.mkdirSync(path.dirname(config.dbPath), { recursive: true });

const db = new DatabaseCtor(config.dbPath);
db.exec('PRAGMA journal_mode = WAL;');
db.exec('PRAGMA synchronous = NORMAL;');
db.exec('PRAGMA busy_timeout = 5000;');
db.exec('PRAGMA foreign_keys = ON;');

db.exec(`
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  real_name TEXT NOT NULL DEFAULT '',
  status INTEGER NOT NULL DEFAULT 1,
  is_admin INTEGER NOT NULL DEFAULT 0,
  must_change_password INTEGER NOT NULL DEFAULT 0,
  failed_attempts INTEGER NOT NULL DEFAULT 0,
  locked_until INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS roles (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE,
  description TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS user_roles (
  user_id INTEGER NOT NULL,
  role_id INTEGER NOT NULL,
  PRIMARY KEY (user_id, role_id),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (role_id) REFERENCES roles(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS apps (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  icon TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  target_url TEXT NOT NULL,
  path_prefix TEXT NOT NULL DEFAULT '',
  timeout_ms INTEGER NOT NULL DEFAULT 30000,
  pass_cookie INTEGER NOT NULL DEFAULT 1,
  skip_tls_verify INTEGER NOT NULL DEFAULT 0,
  enabled INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS role_apps (
  role_id INTEGER NOT NULL,
  app_id INTEGER NOT NULL,
  PRIMARY KEY (role_id, app_id),
  FOREIGN KEY (role_id) REFERENCES roles(id) ON DELETE CASCADE,
  FOREIGN KEY (app_id) REFERENCES apps(id) ON DELETE CASCADE
);

-- 直接授权：账号 ↔ 应用（无需先建角色）
CREATE TABLE IF NOT EXISTS user_apps (
  user_id INTEGER NOT NULL,
  app_id INTEGER NOT NULL,
  PRIMARY KEY (user_id, app_id),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (app_id) REFERENCES apps(id) ON DELETE CASCADE
);

-- 应用分类：后台可创建/排序，前台门户按分类分组展示应用
CREATE TABLE IF NOT EXISTS app_categories (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

-- 通知公告：独立发布系统，支持富文本正文、置顶、发布/草稿
CREATE TABLE IF NOT EXISTS announcements (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  content TEXT NOT NULL DEFAULT '',
  pinned INTEGER NOT NULL DEFAULT 0,
  published INTEGER NOT NULL DEFAULT 1,
  author TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  ip TEXT NOT NULL DEFAULT '',
  ua TEXT NOT NULL DEFAULT '',
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS login_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL DEFAULT '',
  ip TEXT NOT NULL DEFAULT '',
  ua TEXT NOT NULL DEFAULT '',
  result TEXT NOT NULL,
  reason TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS access_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL DEFAULT 0,
  username TEXT NOT NULL DEFAULT '',
  app_id INTEGER NOT NULL DEFAULT 0,
  app_name TEXT NOT NULL DEFAULT '',
  method TEXT NOT NULL DEFAULT '',
  path TEXT NOT NULL DEFAULT '',
  ip TEXT NOT NULL DEFAULT '',
  status INTEGER NOT NULL DEFAULT 0,
  duration_ms INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions(expires_at);
CREATE INDEX IF NOT EXISTS idx_login_logs_created ON login_logs(created_at);
CREATE INDEX IF NOT EXISTS idx_access_logs_created ON access_logs(created_at);
CREATE INDEX IF NOT EXISTS idx_access_logs_user ON access_logs(user_id, created_at);

/* ==================== 二期扩展表 ==================== */

-- MFA 待验证会话（密码通过、二次验证未完成时短期存在）
CREATE TABLE IF NOT EXISTS mfa_pending (
  token TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  ip TEXT NOT NULL DEFAULT '',
  ua TEXT NOT NULL DEFAULT '',
  device_id TEXT NOT NULL DEFAULT '',
  reason TEXT NOT NULL DEFAULT '',
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

-- TOTP 恢复码（一次性，哈希存储）
CREATE TABLE IF NOT EXISTS recovery_codes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  code_hash TEXT NOT NULL,
  used INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

-- 可信设备（勾选后 N 天免二次验证）
CREATE TABLE IF NOT EXISTS trusted_devices (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  device_id TEXT NOT NULL,
  ip TEXT NOT NULL DEFAULT '',
  ua TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_trusted_device ON trusted_devices(user_id, device_id);

-- 邮箱验证码：绑定邮箱 / 登录二次验证。验证码仅存 SHA-256 摘要，一次性使用并限制尝试次数
CREATE TABLE IF NOT EXISTS email_codes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  email TEXT NOT NULL DEFAULT '',
  purpose TEXT NOT NULL,
  code_hash TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  consumed INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_email_codes_user ON email_codes(user_id, purpose, created_at);

-- 访问策略：主体(用户/角色/全体) × 资源(全局/应用) × 条件(时段/IP/星期) → 动作
CREATE TABLE IF NOT EXISTS policies (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1,
  scope TEXT NOT NULL DEFAULT 'global',
  app_id INTEGER NOT NULL DEFAULT 0,
  subject_type TEXT NOT NULL DEFAULT 'all',
  subject_id INTEGER NOT NULL DEFAULT 0,
  days TEXT NOT NULL DEFAULT '',
  time_start TEXT NOT NULL DEFAULT '',
  time_end TEXT NOT NULL DEFAULT '',
  time_mode TEXT NOT NULL DEFAULT 'within',
  ip_whitelist TEXT NOT NULL DEFAULT '',
  action TEXT NOT NULL DEFAULT 'deny',
  priority INTEGER NOT NULL DEFAULT 100,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_policies_enabled ON policies(enabled, priority);

-- 告警记录
CREATE TABLE IF NOT EXISTS alerts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  type TEXT NOT NULL,
  severity TEXT NOT NULL DEFAULT 'warning',
  title TEXT NOT NULL DEFAULT '',
  detail TEXT NOT NULL DEFAULT '',
  username TEXT NOT NULL DEFAULT '',
  ip TEXT NOT NULL DEFAULT '',
  app_id INTEGER NOT NULL DEFAULT 0,
  app_name TEXT NOT NULL DEFAULT '',
  handled INTEGER NOT NULL DEFAULT 0,
  notify_sent INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_alerts_created ON alerts(created_at);
CREATE INDEX IF NOT EXISTS idx_alerts_handled ON alerts(handled);

/* ==================== 账号分组（多层嵌套）==================== */

-- 账号分组：树形层级（parent_id=0 为顶层，如 单位 → 部门 → 科室）；对上级分组授权应用后，下级成员自动继承
CREATE TABLE IF NOT EXISTS user_groups (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  parent_id INTEGER NOT NULL DEFAULT 0,
  sort_order INTEGER NOT NULL DEFAULT 0,
  description TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_user_groups_parent ON user_groups(parent_id);

-- 分组—账号成员关系（支持一个账号属于多个分组）
CREATE TABLE IF NOT EXISTS user_group_members (
  user_id INTEGER NOT NULL,
  group_id INTEGER NOT NULL,
  PRIMARY KEY (user_id, group_id),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (group_id) REFERENCES user_groups(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_user_group_members_group ON user_group_members(group_id);

-- 分组—应用授权（与角色授权、账号直接授权并集生效）
CREATE TABLE IF NOT EXISTS user_group_apps (
  group_id INTEGER NOT NULL,
  app_id INTEGER NOT NULL,
  PRIMARY KEY (group_id, app_id),
  FOREIGN KEY (group_id) REFERENCES user_groups(id) ON DELETE CASCADE,
  FOREIGN KEY (app_id) REFERENCES apps(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_user_group_apps_app ON user_group_apps(app_id);

-- 域名模式跨域会话扇出：一次性短时效票据（登录后依次在各绑定域名写入本地会话 Cookie）
CREATE TABLE IF NOT EXISTS sso_tickets (
  token TEXT PRIMARY KEY,
  session_token TEXT NOT NULL,
  remaining TEXT NOT NULL DEFAULT '[]',
  next_path TEXT NOT NULL DEFAULT '/',
  origin TEXT NOT NULL DEFAULT '',
  expires_at INTEGER NOT NULL
);
`);

// 幂等加列：兼容已有数据库（ALTER TABLE ADD COLUMN 在列已存在时会报错）
function addColumnIfMissing(table, column, ddl) {
  try {
    const cols = db.prepare(`PRAGMA table_info(${table})`).all();
    if (!cols.some((c) => c.name === column)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${ddl}`);
  } catch (err) {
    console.error(`[migrate] ${table}.${column}: ${err.message}`);
  }
}

// 首次登录强制改密：初始管理员默认口令登录后必须先修改密码（记录新库是否已有该列，供老库升级迁移判断）
const hadMustChangeColumn = db.prepare('PRAGMA table_info(users)').all().some((c) => c.name === 'must_change_password');
addColumnIfMissing('users', 'must_change_password', 'INTEGER NOT NULL DEFAULT 0');
addColumnIfMissing('users', 'totp_secret', "TEXT NOT NULL DEFAULT ''");
addColumnIfMissing('users', 'totp_enabled', 'INTEGER NOT NULL DEFAULT 0');
addColumnIfMissing('users', 'force_mfa', 'INTEGER NOT NULL DEFAULT 0');
addColumnIfMissing('users', 'account_type', "TEXT NOT NULL DEFAULT 'permanent'");
addColumnIfMissing('users', 'valid_from', 'INTEGER NOT NULL DEFAULT 0');
addColumnIfMissing('users', 'valid_until', 'INTEGER NOT NULL DEFAULT 0');
addColumnIfMissing('users', 'last_ip', "TEXT NOT NULL DEFAULT ''");
addColumnIfMissing('users', 'last_device', "TEXT NOT NULL DEFAULT ''");
// 安全加固：记录最后一次成功消费的 TOTP 时间步（防重放）；会话标记是否必须先完成 MFA 绑定
addColumnIfMissing('users', 'totp_last_step', 'INTEGER NOT NULL DEFAULT 0');
addColumnIfMissing('sessions', 'mfa_required', 'INTEGER NOT NULL DEFAULT 0');
addColumnIfMissing('mfa_pending', 'attempts', 'INTEGER NOT NULL DEFAULT 0');
// 邮箱验证码：绑定邮箱（email_verified=1 表示已验证）与「登录时使用邮箱验证码」(email_mfa)
addColumnIfMissing('users', 'email', "TEXT NOT NULL DEFAULT ''");
addColumnIfMissing('users', 'email_verified', 'INTEGER NOT NULL DEFAULT 0');
addColumnIfMissing('users', 'email_mfa', 'INTEGER NOT NULL DEFAULT 0');

addColumnIfMissing('apps', 'watermark_enabled', 'INTEGER NOT NULL DEFAULT 0');
addColumnIfMissing('apps', 'mask_sensitive', 'INTEGER NOT NULL DEFAULT 0');
addColumnIfMissing('apps', 'sso_enabled', 'INTEGER NOT NULL DEFAULT 0');
addColumnIfMissing('apps', 'sso_user_field', "TEXT NOT NULL DEFAULT ''");
addColumnIfMissing('apps', 'sso_pass_field', "TEXT NOT NULL DEFAULT ''");
addColumnIfMissing('apps', 'sso_username', "TEXT NOT NULL DEFAULT ''");
addColumnIfMissing('apps', 'sso_password_enc', "TEXT NOT NULL DEFAULT ''");
addColumnIfMissing('apps', 'sso_auto_submit', 'INTEGER NOT NULL DEFAULT 1');
// 代理增强：自定义 Header 规则（JSON）+ 内层正向代理地址
addColumnIfMissing('apps', 'headers_json', "TEXT NOT NULL DEFAULT ''");
addColumnIfMissing('apps', 'upstream_proxy', "TEXT NOT NULL DEFAULT ''");
// 应用分类：0 表示"未分类"，兼容存量应用
addColumnIfMissing('apps', 'category_id', 'INTEGER NOT NULL DEFAULT 0');
// 应用类型：proxy=经网关反向代理的内网应用（默认），public=仅在门户展示并直接跳转的公网应用（不代理）
addColumnIfMissing('apps', 'app_type', "TEXT NOT NULL DEFAULT 'proxy'");
// 公网应用直达地址（完整 http/https URL，仅 app_type='public' 使用）
addColumnIfMissing('apps', 'public_url', "TEXT NOT NULL DEFAULT ''");
// 域名模式：应用可绑定的接入域名（逗号分隔，小写、不含协议/端口/路径）与匿名回调路径白名单（JSON 数组）
addColumnIfMissing('apps', 'domains', "TEXT NOT NULL DEFAULT ''");
addColumnIfMissing('apps', 'bypass_paths', "TEXT NOT NULL DEFAULT '[]'");

// 迁移：旧版本允许把带路径/hash 的完整 URL 填入 target_url，且 path_prefix 可能重复，
// 导致代理把两段路径叠加而白屏。启动时统一规范化为「origin + 单一基础路径」。
(function migrateAppTargets() {
  try {
    const rows = db.prepare('SELECT id, target_url, path_prefix FROM apps').all();
    const update = db.prepare('UPDATE apps SET target_url = ?, path_prefix = ? WHERE id = ?');
    for (const row of rows) {
      const normalized = normalizeBackend(row.target_url, row.path_prefix);
      if (!normalized) continue;
      if (normalized.targetUrl !== row.target_url || normalized.pathPrefix !== row.path_prefix) {
        update.run(normalized.targetUrl, normalized.pathPrefix, row.id);
        console.log(`[migrate] 应用 #${row.id} 后端地址已规范化: ${row.target_url} -> ${normalized.targetUrl}${normalized.pathPrefix}`);
      }
    }
  } catch (err) {
    console.error(`[migrate] 应用地址规范化失败: ${err.message}`);
  }
})();

const defaultSettings = {
  site_name: '零界零信任WebVPN',
  session_hours: String(config.sessionHours),
  max_failed: String(config.maxFailed),
  lock_minutes: String(config.lockMinutes),
  password_min_len: '8',
  password_min_classes: '2',
  captcha_enabled: '1',
  log_retention_days: String(config.logRetentionDays),
  // 运行日志：分级 + 文件日志
  log_level: 'info',
  file_log_enabled: '0',
  // 二期：MFA / 告警 / 访问策略
  mfa_mode: 'optional',
  trusted_days: '30',
  alert_login_fail_min: '3',
  alert_high_freq: '120',
  alert_webhook: '',
  alert_webhook_type: 'wecom',
  alert_email: '',
  smtp_host: '',
  smtp_port: '465',
  smtp_secure: '1',
  smtp_user: '',
  smtp_pass: '',
  smtp_from: '',
  // 邮箱验证码登录二次验证开关（依赖 SMTP 配置；'1' 允许，'0' 关闭）
  email_otp_login: '1',
  // 传输安全：强制 HTTPS 跳转与后台证书/域名配置
  force_https: '0',
  public_origin: '',
  https_cert: '',
  https_key: '',
  // 门户通知公告：enabled 控制是否展示；items 每行一条，格式为「标题|正文」
  notice_enabled: '1',
  notice_items: '欢迎使用零界零信任WebVPN|内网应用统一经本门户鉴权访问，请勿共享账号。\n安全提醒|离开工位请锁屏；发现异常访问请及时联系网信部门。',
  // 门户文案自定义（后台「系统设置 → 门户文案」维护；留空回退默认文案/站点名称）
  portal_brand_name: '',
  portal_title: '应用门户',
  portal_subtitle: '您可访问以下已授权的内网与公网应用，点击卡片打开',
  portal_notice_title: '通知公告',
  portal_apps_title: '应用中心',
  portal_footer_text: '',
  // 服务监听：绑定 IP 与端口（后台「系统设置 → 服务访问」可修改；环境变量 HOST/PORT 优先并锁定）
  // 桌面客户端默认仅监听本机回环 127.0.0.1:18080，避免防火墙弹窗与暴露到局域网
  bind_host: config.desktop ? '127.0.0.1' : '0.0.0.0',
  bind_port: config.desktop ? '18080' : '8080',
};

const insertSetting = db.prepare('INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)');
for (const [key, value] of Object.entries(defaultSettings)) insertSetting.run(key, value);

// 老库升级：门户文案默认值中的「仅内网应用」表述更新为「内网与公网应用」（仅当仍是旧默认值，不覆盖管理员自定义）
try {
  db.prepare("UPDATE settings SET value = ? WHERE key = 'portal_subtitle' AND value = ?")
    .run('您可访问以下已授权的内网与公网应用，点击卡片打开', '您可访问以下已授权的内网应用，点击卡片将在新窗口打开');
  db.prepare("UPDATE settings SET value = ? WHERE key = 'portal_apps_title' AND value = ?")
    .run('应用中心', '内网应用');
} catch (err) {
  console.error(`[migrate] 门户默认文案更新失败: ${err.message}`);
}

const userCount = db.prepare('SELECT COUNT(*) AS n FROM users').get().n;
if (userCount === 0) {
  const now = Math.floor(Date.now() / 1000);
  db.prepare(`
    INSERT INTO users (username, password_hash, real_name, status, is_admin, must_change_password, created_at)
    VALUES (?, ?, ?, 1, 1, 1, ?)
  `).run(config.initAdminUser, hashPassword(config.initAdminPass), '系统管理员', now);
  console.log(`[init] 已创建初始管理员: ${config.initAdminUser} / ${config.initAdminPass}（首次登录须修改初始密码）`);
}

// 老库升级：仍在使用默认口令的初始管理员，首次登录同样强制修改密码
if (!hadMustChangeColumn) {
  try {
    const admins = db.prepare('SELECT id, password_hash FROM users WHERE username = ? AND is_admin = 1').all(config.initAdminUser);
    const mark = db.prepare('UPDATE users SET must_change_password = 1 WHERE id = ?');
    for (const row of admins) {
      if (verifyPassword(config.initAdminPass, row.password_hash)) mark.run(row.id);
    }
  } catch (err) {
    console.error(`[migrate] 初始管理员强制改密标记失败: ${err.message}`);
  }
}

// 设置读取复用预编译语句（/api/session 等热路径每次会读取多项设置，避免反复 prepare 带来额外开销）
const stmtGetSetting = db.prepare('SELECT value FROM settings WHERE key = ?');
const stmtSetSetting = db.prepare(
  'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
);

function getSetting(key) {
  const row = stmtGetSetting.get(key);
  return row ? row.value : '';
}

function setSetting(key, value) {
  stmtSetSetting.run(key, String(value));
}

// 幂等品牌迁移：历史默认站点名升级为当前品牌「零界零信任WebVPN」；
// 用户自定义过的名称保持不变。
try {
  const legacyNames = ['零信任应用门户', '御枢', '御枢零信任WebVPN', '零界', '零界 Zerobound', '零界Zerobound', 'Zerobound'];
  if (legacyNames.includes(getSetting('site_name'))) setSetting('site_name', '零界零信任WebVPN');
} catch { /* 迁移失败不影响启动 */ }

// 幂等公告迁移：首次升级时，把旧的 notice_items 文本配置转成独立的公告记录，
// 之后以 announcements 表为准；已迁移过（有任意公告记录或打过标记）则跳过，避免重复。
(function migrateAnnouncements() {
  try {
    if (getSetting('announcements_migrated') === '1') return;
    const existing = db.prepare('SELECT COUNT(*) AS n FROM announcements').get().n;
    if (existing === 0) {
      const items = String(getSetting('notice_items') || '')
        .split(/\r?\n/).map((s) => s.trim()).filter(Boolean).slice(0, 20);
      const now = Math.floor(Date.now() / 1000);
      const ins = db.prepare(`INSERT INTO announcements
        (title, content, pinned, published, author, created_at, updated_at)
        VALUES (?, ?, 0, 1, 'system', ?, ?)`);
      for (let i = 0; i < items.length; i++) {
        const at = items[i].indexOf('|');
        const title = at > 0 ? items[i].slice(0, at).trim() : '公告';
        const content = at > 0 ? items[i].slice(at + 1).trim() : items[i];
        if (content) ins.run(title.slice(0, 120), content.slice(0, 4000), now + i, now + i);
      }
    }
    setSetting('announcements_migrated', '1');
  } catch (err) {
    console.error(`[migrate] 公告迁移失败: ${err.message}`);
  }
})();

function nowSec() {
  return Math.floor(Date.now() / 1000);
}

function cleanExpired() {
  const now = nowSec();
  db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(now);
  db.prepare('DELETE FROM mfa_pending WHERE expires_at < ?').run(now);
  db.prepare('DELETE FROM email_codes WHERE expires_at < ?').run(now);
  db.prepare('DELETE FROM trusted_devices WHERE expires_at < ?').run(now);
  const retentionDays = Number.parseInt(getSetting('log_retention_days') || '180', 10);
  const cutoff = now - retentionDays * 86400;
  db.prepare('DELETE FROM login_logs WHERE created_at < ?').run(cutoff);
  db.prepare('DELETE FROM access_logs WHERE created_at < ?').run(cutoff);
  db.prepare('DELETE FROM alerts WHERE created_at < ?').run(cutoff);
}

cleanExpired();
setInterval(cleanExpired, 60 * 60 * 1000).unref();

// 兼容事务封装：better-sqlite3 自带 transaction，Node 内置 SQLite 用 BEGIN/COMMIT 手动实现
function transaction(fn) {
  if (typeof db.transaction === 'function') return db.transaction(fn);
  return (...args) => {
    db.exec('BEGIN');
    try {
      const result = fn(...args);
      db.exec('COMMIT');
      return result;
    } catch (err) {
      try { db.exec('ROLLBACK'); } catch { /* ignore */ }
      throw err;
    }
  };
}

module.exports = { db, getSetting, setSetting, nowSec, engine, transaction };
