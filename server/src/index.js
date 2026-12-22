'use strict';

/**
 * 服务入口
 * ------------------------------------------------------------------
 * 职责：
 *   1. 组装 Express 中间件（安全头、Cookie、JSON、强制 HTTPS）。
 *   2. 挂载路由：/api（REST）、/p（反向代理）、静态资源与 SPA fallback。
 *   3. 解析 TLS 证书决定 HTTP / HTTPS 启动模式。
 *   4. 全局错误处理与优雅关闭。
 *
 * 中间件顺序至关重要：强制 HTTPS 跳转必须在路由之前；
 * /p 代理必须在静态资源之前，否则应用路径会被 SPA fallback 吞掉。
 */

const fs = require('node:fs');
const http = require('node:http');
const https = require('node:https');
const path = require('node:path');
const express = require('express');
const helmet = require('helmet');
const cookieParser = require('cookie-parser');
const config = require('./config');
const service = require('./service');
const apiRouter = require('./api');
const { createProxyHandler, createUpgradeHandler } = require('./proxy');
const { engine, getSetting } = require('./db');
const { logger, configure } = require('./logger');

configure({
  // 环境变量优先，便于容器/桌面 sidecar 临时覆盖后台设置
  level: process.env.LOG_LEVEL || getSetting('log_level') || 'info',
  fileEnabled: process.env.FILE_LOG_ENABLED !== undefined
    ? process.env.FILE_LOG_ENABLED === '1'
    : getSetting('file_log_enabled') === '1',
});

const app = express();

// 安全响应头：禁用 CSP，避免拦截被代理内网应用自身的脚本与样式
app.disable('x-powered-by');
app.use(helmet({
  contentSecurityPolicy: false,
  crossOriginEmbedderPolicy: false,
  crossOriginResourcePolicy: false,
}));
app.use(cookieParser());
app.use(express.json({ limit: '2mb' }));

/**
 * 解析 TLS 证书：环境变量（文件路径）优先，其次后台配置的 PEM 文本（存于数据库）。
 * 返回 null 表示未启用 HTTPS，服务将以 HTTP 模式启动。
 */
function resolveTls() {
  // 1) 环境变量指定的证书文件
  if (config.httpsCert && config.httpsKey
    && fs.existsSync(config.httpsCert) && fs.existsSync(config.httpsKey)) {
    return { cert: fs.readFileSync(config.httpsCert), key: fs.readFileSync(config.httpsKey), source: '环境变量文件' };
  }
  // 2) 后台配置的 PEM 文本
  const certPem = String(getSetting('https_cert') || '').trim();
  const keyPem = String(getSetting('https_key') || '').trim();
  if (certPem && keyPem
    && certPem.startsWith('-----BEGIN') && keyPem.startsWith('-----BEGIN')) {
    try {
      // 提前用 createServer 校验 PEM 合法性（构造时不监听端口）
      https.createServer({ cert: certPem, key: keyPem });
      return { cert: certPem, key: keyPem, source: '后台配置' };
    } catch (err) {
      logger.error('tls', `后台证书无效，已忽略: ${err.message}`);
      return null;
    }
  }
  return null;
}

const tls = resolveTls();

/** 规范化对外域名：仅保留域名[:端口]，剥离协议与路径，避免开放重定向 */
function normalizeOrigin(raw) {
  let s = String(raw || '').trim();
  if (!s) return '';
  s = s.replace(/^https?:\/\//i, '').replace(/\/.*$/, '');
  if (!/^[A-Za-z0-9.\-:\[\]]+$/.test(s)) return '';
  return s;
}

// 强制 HTTPS 跳转（在路由之前）。注意：仅在证书已启用或已配置对外域名时生效，
// 避免服务处于纯 HTTP 且无反代时出现「跳转循环」导致永久不可访问。
app.use((req, res, next) => {
  if (getSetting('force_https') !== '1') return next();
  if (req.path === '/healthz') return next(); // 健康检查豁免，避免监控探针失败
  const forwarded = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim();
  const isSecure = req.secure === true || forwarded === 'https';
  if (isSecure) return next();
  const origin = normalizeOrigin(getSetting('public_origin'));
  if (!origin && !tls) return next(); // 未配置域名且无证书：跳过跳转，防止死循环
  const host = origin || req.headers.host || `localhost:${service.current().port}`;
  return res.redirect(301, `https://${host}${req.originalUrl}`);
});

app.get('/healthz', (req, res) => res.json({ ok: true, service: 'zero-trust-web-portal' }));

// 域名模式跨域登录扇出：一次性票据端点（每个绑定域名各自设置本地会话 Cookie）
app.get('/__zb/sso/continue', (req, res) => apiRouter.ssoContinue(req, res));
const proxyHandler = createProxyHandler();
const domainProxy = createProxyHandler({ mode: 'domain' });

// 绑定域名下的 /api/* 默认属于业务应用（如 B 的 /api/data），仅以下网关自身认证/自助接口保留给网关：
// 登录页、二次验证、验证码、会话、改密与 MFA 绑定等（均以 /api/my 开头），其余交由域名代理转发。
const GATEWAY_API_PATHS = [
  '/api/login', '/api/logout', '/api/captcha', '/api/login-hint',
  '/api/session', '/api/version', '/api/service-info',
];
function isGatewayApiPath(p) {
  if (GATEWAY_API_PATHS.some((prefix) => p === prefix || p.startsWith(prefix + '/'))) return true;
  return p === '/api/my' || p.startsWith('/api/my/');
}
app.use((req, res, next) => {
  if (!req.path.startsWith('/api/')) return next();
  if (isGatewayApiPath(req.path)) return next();
  return domainProxy(req, res, next);
});
app.use('/api', apiRouter);
app.use('/p', proxyHandler);

const hasStatic = fs.existsSync(path.join(config.staticDir, 'index.html'));
if (hasStatic) {
  app.use(express.static(config.staticDir, {
    index: false,
    maxAge: '1h',
    setHeaders(res, filePath) {
      // 入口页不允许缓存：否则升级后可能拿到旧 index.html，引用已不存在的带指纹 chunk 导致白屏
      if (/\.html?$/i.test(filePath)) res.setHeader('Cache-Control', 'no-store');
    },
  }));
}

// 域名模式反向代理：按 Host 命中绑定域名的应用（网关登录页/改密页等由 domainHandler 放行给后续 SPA）
app.use(domainProxy);

app.get('*', (req, res) => {
  if (req.path.startsWith('/api/') || req.path.startsWith('/p/')) {
    return res.status(404).type('text').send('Not Found');
  }
  if (!hasStatic) {
    return res.status(200).type('html').send(`<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8">
<title>门户前端尚未构建</title><style>body{font-family:sans-serif;text-align:center;padding:80px;color:#303133}
code{background:#f5f7fa;padding:4px 8px;border-radius:4px}</style></head><body>
<h2>前端尚未构建</h2><p>请在 <code>web</code> 目录执行 <code>npm install &amp;&amp; npm run build</code> 后刷新。</p>
</body></html>`);
  }
  // SPA 入口始终不缓存，确保端口切换/版本升级后立刻加载新资源
  res.set('Cache-Control', 'no-store');
  return res.sendFile(path.join(config.staticDir, 'index.html'));
});

app.use((err, req, res, next) => {
  logger.error('http', `${req.method} ${req.originalUrl}: ${err.message}`);
  if (res.headersSent) return next(err);
  // 不把 body-parser 的内部解析细节（V8 报错文本）直接透给客户端
  const parseFailed = err.type === 'entity.parse.failed' || err instanceof SyntaxError;
  const tooLarge = err.type === 'entity.too.large';
  if (req.path.startsWith('/api/')) {
    const message = parseFailed ? '请求体不是合法的 JSON' : (tooLarge ? '请求体过大' : (err.message || '请求处理失败'));
    return res.status(400).json({ ok: false, error: message });
  }
  // 被代理应用/域名回调路径上的请求体解析错误：同样返回 4xx，避免把客户端错误放大成 500
  if (parseFailed) return res.status(400).type('text').send('请求体不是合法的 JSON');
  if (tooLarge) return res.status(413).type('text').send('请求体过大');
  return res.status(500).type('text').send('服务器内部错误');
});

// 监听地址/端口：显式环境变量 > 后台设置（bind_host/bind_port）> 模式默认值
// （桌面客户端默认 127.0.0.1:18080；服务器部署默认 0.0.0.0:8080）
const initialHost = config.hostEnv || getSetting('bind_host')
  || (config.desktop ? '127.0.0.1' : '0.0.0.0');
const initialPort = Number.parseInt(config.portEnv || getSetting('bind_port') || '', 10)
  || (config.desktop ? 18080 : 8080);

// WebSocket 升级请求不经过 Express 中间件栈，单独挂载并复用代理鉴权
const upgradeHandler = createUpgradeHandler(proxyHandler, domainProxy);

// 启动监听并注册升级处理器（service 内部负责端口占用顺延/热切换/runtime.json）
service.start({
  app,
  tlsOptions: tls ? { cert: tls.cert, key: tls.key } : null,
  host: initialHost,
  port: initialPort,
  onUpgrade: upgradeHandler,
  runtimeFile: config.runtimeFile,
  desktop: config.desktop,
}).then((info) => {
  logger.info('start', `零界零信任WebVPN · 应用安全接入门户已启动: ${info.url}（监听 ${info.host}:${info.port}）`);
  logger.info('start', `数据库引擎: ${engine}`);
  logger.debug('start', `数据库: ${config.dbPath}`);
  logger.debug('start', `前端目录: ${config.staticDir}`);
  for (const item of info.urls) logger.info('start', `访问地址 · ${item.label}: ${item.url}`);
  if (config.hostEnv || config.portEnv) {
    logger.info('start', `监听参数由环境变量固定：HOST=${config.hostEnv || '(未设置)'} PORT=${config.portEnv || '(未设置)'}（后台不可修改）`);
  }
  logger.info('start', '增强模块: MFA / 访问策略 / 水印 / 脱敏 / SSO代填 / WebSocket / 告警 / 传输安全 / 代理 Header');
}).catch((err) => {
  const msg = err?.code === 'EADDRINUSE'
    ? `端口 ${initialPort} 已被占用`
    : (err?.code === 'EACCES' ? `没有权限监听 ${initialHost}:${initialPort}` : (err?.message || '未知错误'));
  logger.error('start', `服务启动失败: ${msg}`);
  console.error(`[start] 服务启动失败: ${msg}（监听 ${initialHost}:${initialPort}）`);
  process.exit(1);
});

for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => {
    logger.info('stop', '正在关闭服务...');
    service.stop().finally(() => process.exit(0));
  });
}
