'use strict';

/**
 * 反向代理核心（零信任网关的心脏）
 * ------------------------------------------------------------------
 * 处理 /p/:id/* 请求：用户访问内网 Web 应用的唯一通道。每个请求的处理链：
 *   ① 解析应用 ID 并读取配置（含规范化的 origin/path_prefix）；
 *   ② 逐请求鉴权：会话 → 应用启用状态 → 应用授权（角色/直连）→ 访问策略；
 *   ③ 路径重写：把 /p/:id/xxx 映射为后端真实路径（normalizeTargetPath）；
 *   ④ Header 规则：按配置对请求/响应做 set/remove（applyHeaderRules）；
 *   ⑤ 内容改写：HTML 内 URL、Location、Set-Cookie、SSO 代填、水印、脱敏；
 *   ⑥ WebSocket upgrade 透传与内层 HTTP CONNECT 代理；
 *   ⑦ 写访问审计日志（access_logs）。
 *
 * 拦截场景：未登录跳登录页、无权限/策略拒绝返回 403、require_mfa 返回提示。
 * 所有改写都围绕「让后端以为请求来自本地」这一原则。
 */

const { createProxyMiddleware, responseInterceptor, fixRequestBody } = require('http-proxy-middleware');
const { db, getSetting, nowSec } = require('./db');
const config = require('./config');
const { escapeHtml, getClientIp, decryptSecret } = require('./util');
const { getSessionUser, hasAppPermission, getUserRoles, logAccess } = require('./auth');
const { evaluate } = require('./policy');
const alert = require('./alert');
const { createUpstreamAgent } = require('./proxy-agent');
const { logger } = require('./logger');

// 代理请求热路径：预编译应用查询，避免每个请求重复编译 SQL
const stmtEnabledApp = db.prepare('SELECT * FROM apps WHERE id = ? AND enabled = 1');

const HOP_BY_HOP = ['set-cookie', 'connection', 'keep-alive', 'proxy-authenticate',
  'proxy-authorization', 'te', 'trailers', 'transfer-encoding', 'upgrade'];

function proxyBase(appId) {
  return `/p/${appId}`;
}

function rewriteHtml(html, base) {
  let out = html;
  out = out.replace(/(<[^<>]*?\b(?:href|src|action|formaction)\s*=\s*)(["'])(\/[^"']*)\2/gi,
    (full, attr, quote, urlPath) => {
      if (/^\/p\/\d+(\/|$)/.test(urlPath)) return full;
      return `${attr}${quote}${base}${urlPath}${quote}`;
    });
  out = out.replace(/(\burl\(\s*)(["']?)(\/[^"')]*)\2(\s*\))/gi,
    (full, before, quote, urlPath, after) => {
      if (/^\/p\/\d+(\/|$)/.test(urlPath)) return full;
      return `${before}${quote}${base}${urlPath}${quote}${after}`;
    });
  return out;
}

function rewriteLocation(location, targetOrigin, base) {
  if (!location) return location;
  if (/^\/p\/\d+(\/|$)/.test(location)) return location;
  if (location.startsWith('/')) return base + location;
  try {
    const u = new URL(location, targetOrigin);
    if (u.origin === targetOrigin) return base + u.pathname + u.search + u.hash;
    return location;
  } catch {
    return location;
  }
}

function rewriteSetCookie(value, base) {
  const cookiePath = base + '/';
  const parts = String(value).split(';').map((s) => s.trim()).filter(Boolean);
  const out = [];
  let hasPath = false;
  for (const part of parts) {
    if (/^Domain=/i.test(part)) continue;
    if (/^Path=/i.test(part)) {
      out.push(`Path=${cookiePath}`);
      hasPath = true;
      continue;
    }
    out.push(part);
  }
  if (!hasPath) out.push(`Path=${cookiePath}`);
  return out.join('; ');
}

// ==================== 二期增强 ====================

/** 敏感数据脱敏：身份证 / 手机号 / 银行卡。仅处理标签外的文本节点，避免破坏脚本与属性 */
function maskSensitive(html) {
  // 用占位符保护 script/style 内容
  const protectedBlocks = [];
  let out = html.replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, (block) => {
    const idx = protectedBlocks.push(block) - 1;
    return `\u0000PROTECTED${idx}\u0000`;
  });
  // 身份证：18 位（末位可 X），且前 17 位为数字
  out = out.replace(/(?<!\d)(\d{17}[\dXx])(?!\d)/g, (m) => m.slice(0, 6) + '********' + m.slice(-4));
  // 手机号：1 开头 11 位
  out = out.replace(/(?<!\d)(1[3-9]\d{9})(?!\d)/g, (m) => m.slice(0, 3) + '****' + m.slice(-4));
  // 银行卡：16-19 位连续数字
  out = out.replace(/(?<!\d)(\d{16,19})(?!\d)/g, (m) => m.slice(0, 4) + '****' + m.slice(-4));
  // 还原受保护块
  out = out.replace(/\u0000PROTECTED(\d+)\u0000/g, (_, idx) => protectedBlocks[Number(idx)] || '');
  return out;
}

/**
 * 安全嵌入 <script> 的字符串字面量：JSON.stringify 后额外转义 < > & 与行分隔符，
 * 防止用户名/IP 中的 </script> 等字符逃逸脚本标签造成 XSS。
 */
function jsLiteral(value) {
  return JSON.stringify(String(value ?? ''))
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

/** 网页水印注入：斜向平铺、半透明、不可交互，含账号/IP/时间 */
function buildWatermarkScript(username, ip) {
  const text = `${username} · ${ip} · ${new Date().toLocaleString('zh-CN', { hour12: false })}`;
  const safeText = jsLiteral(text);
  return `<script>(function(){` +
    `try{if(document.getElementById('__zt_wm'))return;` +
    `var d=document.createElement('div');d.id='__zt_wm';` +
    `d.style.cssText='position:fixed;inset:0;z-index:2147483647;pointer-events:none;'+
      'overflow:hidden;opacity:.13;font:12px/1.4 -apple-system,Segoe UI,Microsoft YaHei,sans-serif;color:#000;';` +
    `var t=${safeText};var rows=Math.ceil(innerHeight/160)+2,cols=Math.ceil(innerWidth/320)+2;` +
    `var frag=document.createDocumentFragment();` +
    `for(var i=0;i<rows;i++){for(var j=0;j<cols;j++){` +
    `var s=document.createElement('div');` +
    `s.style.cssText='position:absolute;left:'+(j*320)+'px;top:'+(i*160)+'px;'+
      'transform:rotate(-30deg);white-space:nowrap;width:400px;text-align:center;';` +
    `s.textContent=t;frag.appendChild(s);}}` +
    `d.appendChild(frag);document.documentElement.appendChild(d);` +
    `}catch(e){}})();</script>`;
}

function injectBeforeBodyClose(html, snippet) {
  if (/<\/body\s*>/i.test(html)) return html.replace(/<\/body\s*>/i, snippet + '</body>');
  if (/<\/html\s*>/i.test(html)) return html.replace(/<\/html\s*>/i, snippet + '</html>');
  return html + snippet;
}

/** SSO 表单代填脚本：按字段名/ID 定位并填入凭据 */
function buildSsoScript(app, username, password) {
  const userField = jsLiteral(app.sso_user_field || '');
  const passField = jsLiteral(app.sso_pass_field || '');
  const userValue = jsLiteral(app.sso_username || username);
  const passValue = jsLiteral(password || '');
  const autoSubmit = app.sso_auto_submit ? 'true' : 'false';
  return `<script>(function(){` +
    `function set(el,v){var d=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value');` +
    `d.set.call(el,v);el.dispatchEvent(new Event('input',{bubbles:true}));el.dispatchEvent(new Event('change',{bubbles:true}));}` +
    `function pick(selector){return document.querySelector(selector);}` +
    `function attempt(){` +
    `var uf=${userField},pf=${passField},uv=${userValue},pv=${passValue};` +
    `var u=uf?(pick('input[name="'+uf+'"]')||pick('input[id="'+uf+'"]')):pick('input[type=text]');` +
    `var p=pf?(pick('input[name="'+pf+'"]')||pick('input[id="'+pf+'"]')):pick('input[type=password]');` +
    `p=p||pick('input[type=password]');` +
    `if(!u||!p)return false;` +
    `set(u,uv);set(p,pv);` +
    `if(${autoSubmit}){var f=p.form;if(f)setTimeout(function(){f.submit()},60);}` +
    `return true;` +
    `}` +
    `function run(){for(var i=0;i<12;i++){if(attempt())break;}setTimeout(function(){for(var j=0;j<12;j++){if(attempt())break;}},400);}` +
    `if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',function(){setTimeout(run,30)});` +
    `else run();` +
    `})();</script>`;
}

function parseHeaderRules(raw) {
  try {
    const parsed = JSON.parse(String(raw || '[]'));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

/** Header 值占位符替换：{username} / {userId} / {roles} / {ip} / {appId} / {appName} */
function interpolateHeader(value, req) {
  const user = req.ztUser || {};
  const app = req.ztApp || {};
  const vars = {
    username: user.username || '',
    userId: user.id || 0,
    roles: Array.isArray(req.ztRoles) ? req.ztRoles.join(',') : String(req.ztRoles || ''),
    ip: getClientIp(req, config.trustProxy),
    appId: app.id || 0,
    appName: app.name || '',
  };
  return String(value ?? '').replace(/\{(\w+)\}/g, (full, key) =>
    (Object.prototype.hasOwnProperty.call(vars, key) ? String(vars[key]) : full));
}

/** 将规则应用到响应 Header 持有者（内置 setHeader/removeHeader 的对象） */
function applyHeaderRules(holder, rules, direction, req) {
  for (const rule of rules) {
    if (!rule || rule.direction !== direction || !rule.name) continue;
    if (rule.action === 'remove') holder.removeHeader(rule.name);
    else holder.setHeader(rule.name, interpolateHeader(rule.value, req));
  }
}

/** 将请求规则直接写入 req.headers：http-proxy 会在创建上游请求时复制这些 Header */
function applyRequestHeaderObjectRules(headers, rules, req) {
  for (const rule of rules) {
    if (!rule || rule.direction !== 'request' || !rule.name) continue;
    const key = rule.name.toLowerCase();
    if (rule.action === 'remove') delete headers[key];
    else headers[key] = interpolateHeader(rule.value, req);
  }
}

function publicScheme(req) {
  if (process.env.PUBLIC_SCHEME) return process.env.PUBLIC_SCHEME;
  if (config.trustProxy) {
    const fwd = String(req.headers['x-forwarded-proto'] || req.protocol || 'http').split(',')[0].trim();
    return fwd || 'http';
  }
  return req.secure ? 'https' : 'http';
}

function sendErrorPage(res, status, title, detail) {
  const html = `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escapeHtml(title)}</title><style>
body{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;background:#f5f7fa;display:flex;
align-items:center;justify-content:center;min-height:100vh;margin:0;color:#303133}
.box{background:#fff;border-radius:12px;padding:40px;max-width:460px;box-shadow:0 8px 30px rgba(0,0,0,.08);text-align:center}
.code{font-size:48px;font-weight:700;color:#909399;margin:0 0 8px}
h2{font-size:20px;margin:0 0 12px}p{color:#606266;line-height:1.7;font-size:14px;margin:0}
</style></head><body><div class="box"><div class="code">${status}</div><h2>${escapeHtml(title)}</h2>
<p>${escapeHtml(detail)}</p></div></body></html>`;
  res.status(status).type('html').set('Cache-Control', 'no-store').send(html);
}

function createProxyHandler() {
  const cache = new Map();

  function middlewareFor(app) {
    // 缓存键包含全部影响代理行为的字段：避免同一秒内连续保存时 updated_at 相同导致命中旧配置
    const key = [app.id, app.updated_at, app.target_url, app.path_prefix, app.timeout_ms,
      app.skip_tls_verify, app.headers_json, app.upstream_proxy].join('|');
    if (cache.has(key)) return cache.get(key);
    const base = proxyBase(app.id);
    const headerRules = parseHeaderRules(app.headers_json);
    const upstreamAgent = createUpstreamAgent(app.upstream_proxy);
    let target;
    try {
      target = new URL(app.target_url);
    } catch {
      return null;
    }

    const intercept = responseInterceptor(async (responseBuffer, proxyRes, req, res) => {
      const targetOrigin = target.origin;
      if (proxyRes.headers.location) {
        res.setHeader('Location', rewriteLocation(proxyRes.headers.location, targetOrigin, base));
      }
      if (proxyRes.headers['set-cookie']) {
        res.setHeader('Set-Cookie', proxyRes.headers['set-cookie'].map((v) => rewriteSetCookie(v, base)));
      }
      // 自定义响应 Header（在 Location/Set-Cookie 改写之后，允许管理员精确覆盖）
      applyHeaderRules(res, headerRules, 'response', req);
      const contentType = String(proxyRes.headers['content-type'] || '');
      const status = proxyRes.statusCode || 200;
      if (!/text\/html/i.test(contentType) || status >= 400) return responseBuffer;
      let html = responseBuffer.toString('utf8');
      html = rewriteHtml(html, base);

      const ztApp = req.ztApp || app;
      const ztUser = req.ztUser;
      // 敏感数据脱敏
      if (ztApp.mask_sensitive) html = maskSensitive(html);
      // SSO 表单代填
      if (ztApp.sso_enabled && ztUser) {
        const password = decryptSecret(ztApp.sso_password_enc);
        html = injectBeforeBodyClose(html, buildSsoScript(ztApp, ztUser.username, password));
      }
      // 网页水印
      if (ztApp.watermark_enabled && ztUser) {
        const ip = getClientIp(req, config.trustProxy);
        html = injectBeforeBodyClose(html, buildWatermarkScript(ztUser.username, ip));
      }
      return Buffer.from(html, 'utf8');
    });

    // Express 挂载 /p 后 req.url 已剥离前缀，形如 /{appId}/xxx
    const mwPrefix = `/${app.id}`;
    // 防御性去重：后端地址(origin)自带路径与 path_prefix 语义重复时只保留一份，
    // 避免拼出 /token/prefix/assets 这类错误路径被 SPA 兜底成 HTML 导致白屏。
    const urlPath = String(target.pathname || '').replace(/\/+$/, '').replace(/^\/+/, '');
    const prefix = String(app.path_prefix || '').replace(/\/+$/, '').replace(/^\/+/, '');
    let baseSegments = [];
    if (urlPath && prefix) {
      if (urlPath === prefix || urlPath.endsWith('/' + prefix)) baseSegments = urlPath.split('/');
      else if (prefix.startsWith(urlPath + '/')) baseSegments = prefix.split('/');
      else baseSegments = urlPath.split('/'); // 两者无关时以地址中真实路径为准
    } else {
      baseSegments = (urlPath || prefix || '').split('/').filter(Boolean);
    }
    const rewriteTarget = baseSegments.length ? '/' + baseSegments.filter(Boolean).join('/') : '/';

    const middleware = createProxyMiddleware({
      target: target.origin,
      ...(upstreamAgent ? { agent: upstreamAgent } : {}),
      changeOrigin: true,
      selfHandleResponse: true,
      secure: !app.skip_tls_verify,
      ws: true,
      pathRewrite: (p) => {
        if (p === mwPrefix) return rewriteTarget;
        if (p.startsWith(mwPrefix + '/')) return rewriteTarget.replace(/\/$/, '') + p.slice(mwPrefix.length);
        return p;
      },
      proxyTimeout: app.timeout_ms || 30000,
      timeout: app.timeout_ms || 30000,
      on: {
        proxyReq: (proxyReq, req) => {
          // 请求 Header（含自定义规则）已在 proxyHandler 中写入 req.headers，
          // 这里只修复被 Express 解析消耗的请求体；不再操作 proxyReq Header，
          // 否则自定义 Agent（内层代理隧道）场景下可能遇到 headers 已发送错误。
          fixRequestBody(proxyReq, req);
        },
        proxyRes: (proxyRes, req, res) => intercept(proxyRes, req, res),
        error: (err, req, res) => {
          const timeout = err && (err.code === 'ETIMEDOUT' || /timeout/i.test(err.message || ''));
          if (!res.headersSent) {
            sendErrorPage(res, 504,
              timeout ? '应用响应超时' : '应用暂时不可用',
              timeout ? '后端应用处理超时，请稍后重试或联系管理员。' : '无法连接后端内网应用，请确认应用已启动且网络可达。');
          }
        },
      },
    });
    cache.set(key, middleware);
    return middleware;
  }

  function proxyHandler(req, res, next) {
    const started = Date.now();
    const match = req.path.match(/^\/(\d+)(?:\/(.*))?$/);
    const appId = match ? Number(match[1]) : 0;
    const appRow = stmtEnabledApp.get(appId);
    const user = getSessionUser(req);
    const detail = match && match[2] ? '/' + match[2] : '/';

    if (!appRow) return sendErrorPage(res, 404, '应用不存在或已下线', '该应用不存在，或已被管理员下线。');
    if (!user) return res.redirect(302, '/login?redirect=' + encodeURIComponent(req.originalUrl));
    // 强制 MFA 但未完成绑定的受限会话：必须先到个人中心完成绑定，不能访问任何内网应用
    if (user.mfa_required) {
      logAccess({ userId: user.id, username: user.username, appId, appName: appRow.name,
        method: req.method, path: detail.slice(0, 900), ip: getClientIp(req, config.trustProxy), status: 403, durationMs: Date.now() - started });
      return sendErrorPage(res, 403, '需要完成双因素认证绑定',
        '您的账号要求启用双因素认证，请先前往个人中心完成 MFA 绑定后再访问应用。');
    }
    if (!hasAppPermission(user.id, appId)) {
      logAccess({ userId: user.id, username: user.username, appId, appName: appRow.name,
        method: req.method, path: detail.slice(0, 900), ip: getClientIp(req, config.trustProxy), status: 403, durationMs: Date.now() - started });
      return sendErrorPage(res, 403, '无权访问该应用', '您的账号未被授权访问此应用，请联系管理员。');
    }

    // 二期：策略引擎（时段/IP/主体/URL 路径）
    const ip = getClientIp(req, config.trustProxy);
    const roleRows = getUserRoles(user.id);
    const roleIds = roleRows.map((r) => r.id);
    req.ztRoles = roleRows.map((r) => r.name);
    const decision = evaluate({ userId: user.id, roleIds, appId, ip });
    if (!decision.allowed) {
      logAccess({ userId: user.id, username: user.username, appId, appName: appRow.name,
        method: req.method, path: detail.slice(0, 900), ip, status: 403, durationMs: Date.now() - started });
      alert.raise({ type: 'policy_denied', severity: 'warning', title: '应用访问被策略拒绝',
        detail: `${user.username} 访问 ${appRow.name} 被策略「${decision.reason}」拒绝`,
        username: user.username, ip, appId, appName: appRow.name });
      return sendErrorPage(res, 403, '访问被策略限制', `当前时间或来源 IP 不允许访问该应用：${decision.reason}`);
    }
    if (decision.action === 'require_mfa' && !user.totp_enabled) {
      return sendErrorPage(res, 403, '需要二次验证', '该应用要求启用双因素认证后才能访问，请先在个人中心完成 MFA 绑定。');
    }

    // 二期：高频访问告警
    alert.checkHighFrequency(user, appId, appRow.name, ip);

    const middleware = middlewareFor(appRow);
    if (!middleware) return sendErrorPage(res, 502, '应用配置错误', '该应用后端地址配置不合法，请联系管理员。');

    res.on('finish', () => {
      logAccess({
        userId: user.id, username: user.username, appId, appName: appRow.name,
        method: req.method, path: (detail + (req.url.includes('?') ? '?' + req.url.split('?')[1] : '')).slice(0, 900),
        ip, status: res.statusCode, durationMs: Date.now() - started,
      });
    });

    req.ztApp = appRow;
    req.ztUser = user;

    // 上游请求头：标准转发头 → Cookie 过滤 → 管理员自定义规则（可覆盖标准头）
    const realIp = getClientIp(req, config.trustProxy);
    if (realIp) req.headers['x-forwarded-for'] = realIp;
    req.headers['x-forwarded-proto'] = publicScheme(req);
    const incomingCookie = String(req.headers.cookie || '');
    delete req.headers.cookie;
    if (appRow.pass_cookie && incomingCookie) {
      const kept = incomingCookie.split(';').map((s) => s.trim())
        .filter((s) => s && !s.toLowerCase().startsWith(config.cookieName + '='));
      if (kept.length) req.headers.cookie = kept.join('; ');
    }
    applyRequestHeaderObjectRules(req.headers, parseHeaderRules(appRow.headers_json), req);

    return middleware(req, res, (err) => {
      if (err) logger.error('proxy', err.message);
      if (!res.headersSent) sendErrorPage(res, 502, '代理转发失败', '请求未能转发至后端应用，请稍后重试。');
      else if (!res.writableEnded) res.end();
    });
  }

  // 暴露中间件获取器，供 WebSocket upgrade 复用同一份（带鉴权配置）的代理中间件
  proxyHandler.getMiddleware = middlewareFor;
  return proxyHandler;
}

/** WebSocket 升级处理：解析 cookie → 鉴权 → 策略校验 → 交给对应应用的代理中间件 */
function createUpgradeHandler(proxyHandler) {
  const cookieName = config.cookieName;
  const escaped = cookieName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const cookieRe = new RegExp('(?:^|;\\s*)' + escaped + '=([^;]+)');
  return function upgradeHandler(req, socket, head) {
    let pathname = '';
    try { pathname = new URL(req.url || '/', 'http://localhost').pathname; } catch { socket.destroy(); return; }
    const match = pathname.match(/^\/p\/(\d+)(?:\/(.*))?$/);
    if (!match) { socket.destroy(); return; }
    const appId = Number(match[1]);
    const appRow = stmtEnabledApp.get(appId);
    if (!appRow) { socket.destroy(); return; }

    const tokenMatch = String(req.headers.cookie || '').match(cookieRe);
    const token = tokenMatch ? decodeURIComponent(tokenMatch[1]) : '';
    const fakeReq = { cookies: { [cookieName]: token }, headers: req.headers, socket: req.socket };
    const user = getSessionUser(fakeReq);
    if (!user || !hasAppPermission(user.id, appId)) { socket.destroy(); return; }
    if (user.mfa_required) { socket.destroy(); return; }

    const ip = getClientIp(req, config.trustProxy);
    const roleIds = getUserRoles(user.id).map((r) => r.id);
    const wsDecision = evaluate({ userId: user.id, roleIds, appId, ip });
    if (!wsDecision.allowed) { socket.destroy(); return; }
    // 与 HTTP 代理保持一致：策略要求二次验证但账号尚未绑定 MFA 时拒绝升级
    if (wsDecision.action === 'require_mfa' && !user.totp_enabled) { socket.destroy(); return; }

    const mw = proxyHandler.getMiddleware(appRow);
    if (!mw || typeof mw.upgrade !== 'function') { socket.destroy(); return; }
    req.ztApp = appRow;
    req.ztUser = user;
    req.ztRoles = getUserRoles(user.id).map((r) => r.name);
    if (ip) req.headers['x-forwarded-for'] = ip;
    req.headers['x-forwarded-proto'] = publicScheme(req);
    const incomingCookie = String(req.headers.cookie || '');
    delete req.headers.cookie;
    if (appRow.pass_cookie && incomingCookie) {
      const kept = incomingCookie.split(';').map((s) => s.trim())
        .filter((s) => s && !s.toLowerCase().startsWith(cookieName + '='));
      if (kept.length) req.headers.cookie = kept.join('; ');
    }
    applyRequestHeaderObjectRules(req.headers, parseHeaderRules(appRow.headers_json), req);
    req.url = req.url.replace(proxyBase(appId), `/${appId}`);
    mw.upgrade(req, socket, head);
  };
}

module.exports = {
  createProxyHandler, rewriteHtml, rewriteLocation, sendErrorPage,
  maskSensitive, buildWatermarkScript, createUpgradeHandler,
};
