'use strict';

// 零依赖的内层 HTTP 代理（CONNECT 隧道）支持。
// 场景：门户服务器不能直接访问某些内网应用，需要先经一台正向代理（如内网 Squid / Nginx CONNECT 代理）。
// 仅使用 Node 内置 http / https / tls 模块，避免额外原生依赖。

const http = require('node:http');
const https = require('node:https');
const tls = require('node:tls');

const HOP_BY_HOP = new Set([
  'connection', 'keep-alive', 'proxy-authenticate', 'proxy-authorization',
  'te', 'trailers', 'transfer-encoding', 'upgrade',
]);

/** 判断是否为禁止自定义的逐跳Header或会破坏代理语义的Header */
function isForbiddenHeader(name, direction) {
  const lower = String(name || '').toLowerCase();
  if (HOP_BY_HOP.has(lower)) return true;
  if (lower === 'host' || lower === 'content-length') return true;
  if (direction === 'response' && lower === 'set-cookie') return true;
  return false;
}

/** 校验正向代理地址，只允许 http/https 协议 */
function normalizeProxyUrl(raw) {
  if (!raw) return '';
  try {
    const u = new URL(String(raw));
    if (!['http:', 'https:'].includes(u.protocol)) return '';
    if (!u.hostname) return '';
    return u.toString();
  } catch {
    return '';
  }
}

/**
 * 创建通过 CONNECT 隧道访问目标的 Agent。
 * HTTP 目标：隧道建立后直接复用 socket；HTTPS 目标：在隧道上再包一层 TLS。
 */
function createUpstreamAgent(proxyUrl) {
  const normalized = normalizeProxyUrl(proxyUrl);
  if (!normalized) return null;
  const proxy = new URL(normalized);
  const proxyIsTls = proxy.protocol === 'https:';
  const transport = proxyIsTls ? https : http;
  const port = Number(proxy.port) || (proxyIsTls ? 443 : 80);
  const auth = (proxy.username || proxy.password)
    ? 'Basic ' + Buffer.from(
      `${decodeURIComponent(proxy.username)}:${decodeURIComponent(proxy.password)}`, 'utf8',
    ).toString('base64')
    : '';

  class TunnelAgent extends (proxyIsTls ? https.Agent : http.Agent) {
    createConnection(options, callback) {
      // 延迟一拍再交出 socket：给 http-proxy 的 proxyReq 钩子留出修改 Header 的窗口，
      // 否则同步回调会导致 headers 已发送，removeHeader/setHeader 报 ERR_HTTP_HEADERS_SENT。
      const done = (...args) => setImmediate(() => callback(...args));
      const targetHost = options.host || options.hostname || 'localhost';
      const targetPort = Number(options.port) || (options.secureEndpoint ? 443 : 80);
      const headers = { Host: `${targetHost}:${targetPort}` };
      if (auth) headers['Proxy-Authorization'] = auth;
      const connectReq = transport.request({
        host: proxy.hostname,
        port,
        method: 'CONNECT',
        path: `${targetHost}:${targetPort}`,
        headers,
        rejectUnauthorized: proxyIsTls ? options.rejectUnauthorized : undefined,
      });
      const fail = (err) => {
        connectReq.destroy();
        done(err);
      };
      connectReq.once('connect', (proxyRes, socket, head) => {
        if (proxyRes.statusCode !== 200) {
          socket.destroy();
          done(new Error(`内层代理 CONNECT 失败：HTTP ${proxyRes.statusCode}`));
          return;
        }
        if (head && head.length) socket.unshift(head);
        if (!options.secureEndpoint) {
          done(null, socket);
          return;
        }
        const secure = tls.connect({
          socket,
          servername: options.servername || targetHost,
          rejectUnauthorized: options.rejectUnauthorized !== false,
        });
        secure.once('secureConnect', () => done(null, secure));
        secure.once('error', (err) => {
          secure.destroy();
          done(err);
        });
      });
      connectReq.once('error', fail);
      connectReq.once('timeout', () => fail(new Error('内层代理连接超时')));
      connectReq.setTimeout(15000);
      connectReq.end();
    }
  }

  return new TunnelAgent({ keepAlive: false });
}

module.exports = {
  HOP_BY_HOP, isForbiddenHeader, normalizeProxyUrl, createUpstreamAgent,
};
