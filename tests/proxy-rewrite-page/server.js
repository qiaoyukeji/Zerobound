#!/usr/bin/env node
'use strict';

/**
 * 代理改写测试页 · 本地托管服务（零依赖）
 * 用法：
 *   node server.js            # 默认 127.0.0.1:9000
 *   node server.js 9100       # 指定端口
 *   PORT=9100 HOST=0.0.0.0 node server.js
 *
 * 在零界零信任WebVPN 管理后台新增应用，后端地址填 http://127.0.0.1:9000，
 * 然后用 /p/<应用ID>/ 访问本页查看「代理改写自检页」。
 */

const http = require('http');
const fs = require('fs');
const path = require('path');

const ROOT = __dirname;
const PORT = parseInt(process.argv[2] || process.env.PORT || '9000', 10);
const HOST = process.env.HOST || '127.0.0.1';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8'
};

function sendJson(res, status, obj, extraHeaders) {
  const body = JSON.stringify(obj);
  res.writeHead(status, Object.assign({
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Length': Buffer.byteLength(body)
  }, extraHeaders || {}));
  res.end(body);
}

function parseCookies(header) {
  const out = {};
  String(header || '').split(';').forEach((pair) => {
    const idx = pair.indexOf('=');
    if (idx === -1) return;
    const k = pair.slice(0, idx).trim();
    const v = pair.slice(idx + 1).trim();
    if (k) out[k] = decodeURIComponent(v);
  });
  return out;
}

const server = http.createServer((req, res) => {
  let url;
  try {
    url = new URL(req.url, `http://${req.headers.host || '127.0.0.1'}`);
  } catch {
    res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end('bad request');
  }
  const pathname = decodeURIComponent(url.pathname);

  // ------- 测试接口 -------
  if (pathname === '/api/ping') {
    return sendJson(res, 200, {
      ok: true,
      msg: 'proxy-test-ok',
      time: new Date().toISOString(),
      path: pathname,
      host: req.headers.host || ''
    });
  }

  if (pathname === '/api/echo') {
    return sendJson(res, 200, {
      ok: true,
      echo: url.searchParams.get('msg') || '',
      query: Object.fromEntries(url.searchParams.entries())
    });
  }

  if (pathname === '/api/cookie/set') {
    const setCookie = 'pt_session=ok; Path=/; HttpOnly; SameSite=Lax';
    res.writeHead(200, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'Set-Cookie': setCookie
    });
    return res.end(JSON.stringify({ ok: true, setCookie, note: '已签发 Cookie，请接着请求 /api/cookie/whoami' }));
  }

  if (pathname === '/api/cookie/whoami') {
    return sendJson(res, 200, {
      ok: true,
      cookieHeader: req.headers.cookie || '',
      cookies: parseCookies(req.headers.cookie)
    });
  }

  if (pathname === '/api/form') {
    return sendJson(res, 200, {
      ok: true,
      method: req.method,
      query: Object.fromEntries(url.searchParams.entries()),
      contentType: req.headers['content-type'] || ''
    });
  }

  if (pathname === '/api/cookie/clear') {
    res.writeHead(200, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'Set-Cookie': 'pt_session=; Path=/; Max-Age=0'
    });
    return res.end(JSON.stringify({ ok: true }));
  }

  // ------- 静态文件 -------
  let rel = pathname === '/' ? '/index.html' : pathname;
  const filePath = path.join(ROOT, path.normalize(rel).replace(/^(\.\.[/\\])+/, ''));
  if (!filePath.startsWith(ROOT)) {
    res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end('forbidden');
  }

  fs.stat(filePath, (err, stat) => {
    if (err || !stat.isFile()) {
      // 简单回退：无扩展名路径尝试 index.html（模拟单页应用）
      if (!path.extname(rel)) {
        const fallback = path.join(ROOT, 'index.html');
        return fs.readFile(fallback, (e2, buf) => {
          if (e2) {
            res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
            return res.end('not found');
          }
          res.writeHead(200, { 'Content-Type': MIME['.html'], 'Cache-Control': 'no-store' });
          res.end(buf);
        });
      }
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end('not found');
    }

    const type = MIME[path.extname(filePath).toLowerCase()] || 'application/octet-stream';
    res.writeHead(200, {
      'Content-Type': type,
      'Cache-Control': 'no-store',
      'Content-Length': stat.size
    });
    fs.createReadStream(filePath).pipe(res);
  });
});

server.listen(PORT, HOST, () => {
  console.log(`代理改写测试页已启动：http://${HOST}:${PORT}/`);
  console.log(`将后端地址配置为 http://${HOST}:${PORT} 后，通过 WebVPN 的 /p/<应用ID>/ 访问即可查看自检结果。`);
});

server.on('error', (err) => {
  if (err.code === 'EADDRINUSE') {
    console.error(`端口 ${PORT} 已被占用，请换一个端口：node server.js <端口>`);
    process.exit(1);
  }
  throw err;
});
