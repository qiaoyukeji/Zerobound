'use strict';

/**
 * 全局配置模块
 * ------------------------------------------------------------------
 * 集中读取环境变量并提供合理默认值，便于容器 / systemd / 桌面 sidecar
 * 在不修改代码的情况下覆盖配置。所有配置项均为纯值，不产生副作用。
 *
 * 主要分组：
 *   - 网络：host / port（监听地址与端口）
 *   - 存储：dbPath（SQLite 文件）、staticDir（前端产物目录）
 *   - 会话安全：sessionHours / maxFailed / lockMinutes / captchaMinutes
 *   - 初始账号：initAdminUser / initAdminPass（仅首次启动建库时生效）
 *   - 传输安全：httpsCert / httpsKey（PEM 文件路径）、secureCookie / trustProxy
 */

const path = require('node:path');

function intEnv(name, fallback) {
  const value = Number.parseInt(process.env[name] || '', 10);
  return Number.isFinite(value) ? value : fallback;
}

module.exports = {
  // 监听地址/端口：显式环境变量视为「部署锁定」，后台不可改；未设置时由后台设置决定
  host: process.env.HOST || '0.0.0.0',
  port: intEnv('PORT', 8080),
  hostEnv: process.env.HOST || '',
  portEnv: process.env.PORT || '',
  // 桌面客户端（Tauri sidecar）标识与运行时信息文件（写入实际端口/访问地址）
  desktop: process.env.ZT_DESKTOP === '1',
  runtimeFile: process.env.ZT_RUNTIME_FILE || '',
  dbPath: process.env.DB_PATH || path.resolve(__dirname, '..', 'data', 'portal.db'),
  staticDir: process.env.STATIC_DIR || path.resolve(__dirname, '..', '..', 'web', 'dist'),
  sessionHours: intEnv('SESSION_HOURS', 8),
  maxFailed: intEnv('MAX_FAILED', 5),
  lockMinutes: intEnv('LOCK_MINUTES', 15),
  captchaMinutes: intEnv('CAPTCHA_MINUTES', 5),
  logRetentionDays: intEnv('LOG_RETENTION_DAYS', 180),
  cookieName: process.env.COOKIE_NAME || 'zt_session',
  secureCookie: process.env.SECURE_COOKIE === '1',
  initAdminUser: process.env.INIT_ADMIN_USER || 'admin',
  initAdminPass: process.env.INIT_ADMIN_PASS || 'Admin@123456',
  httpsCert: process.env.HTTPS_CERT || '',
  httpsKey: process.env.HTTPS_KEY || '',
  trustProxy: process.env.TRUST_PROXY === '1',
  maxBodyBytes: intEnv('MAX_BODY_BYTES', 2 * 1024 * 1024),
};
