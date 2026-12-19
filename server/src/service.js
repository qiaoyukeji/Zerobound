'use strict';

/**
 * 服务监听控制器
 * ------------------------------------------------------------------
 * 统一负责「监听地址 / 端口」的解析、启动、运行时热切换与状态快照，
 * 供 index.js（启动）、api.js（后台修改/展示）共享，避免两边各算一套。
 *
 * 设计要点：
 *   - 起始监听端口/地址来自环境变量（部署锁定）或数据库设置；
 *   - 桌面客户端（ZT_DESKTOP=1）端口被占用时自动顺延，避免小白用户无法启动；
 *   - 后台修改端口：先在新端口成功监听，再延迟释放旧监听并返回新地址；
 *   - 后台修改绑定 IP（同端口）：响应发出后切换，失败则自动回滚旧地址；
 *   - 桌面版把实际监听信息写入 runtime.json，供 Tauri 启动器读取/跟随。
 */

const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const net = require('node:net');
const http = require('node:http');
const https = require('node:https');

const state = {
  app: null,
  tlsOptions: null,
  onUpgrade: null,
  server: null,
  scheme: 'http',
  host: '0.0.0.0',
  port: 8080,
  desktop: false,
  runtimeFile: '',
  startedAt: 0,
};

/** 桌面版默认值：只监听本机回环，端口 18080（避开常见 8080 冲突） */
const DESKTOP_DEFAULT_HOST = '127.0.0.1';
const DESKTOP_DEFAULT_PORT = 18080;
const SERVER_DEFAULT_HOST = '0.0.0.0';
const SERVER_DEFAULT_PORT = 8080;

function defaultHost(desktop) {
  return desktop ? DESKTOP_DEFAULT_HOST : SERVER_DEFAULT_HOST;
}

function defaultPort(desktop) {
  return desktop ? DESKTOP_DEFAULT_PORT : SERVER_DEFAULT_PORT;
}

/** 是否为合法绑定地址：IPv4 字面量、localhost 或 IPv6 通配/回环 */
function isValidHost(raw) {
  const s = String(raw || '').trim();
  if (!s) return false;
  if (s === 'localhost' || s === '::' || s === '::1') return true;
  const parts = s.split('.');
  if (parts.length !== 4) return false;
  return parts.every((p) => /^\d{1,3}$/.test(p) && Number(p) >= 0 && Number(p) <= 255);
}

/** 归一化绑定地址：localhost 统一记为 127.0.0.1 */
function normalizeHost(raw) {
  const s = String(raw ?? '').trim();
  return s === 'localhost' ? '127.0.0.1' : s;
}

/** 客户端实际连接地址：监听 0.0.0.0/:: 时走回环，其余按绑定地址连接 */
function connectHostFor(host) {
  const h = normalizeHost(host);
  return (h === '0.0.0.0' || h === '::') ? '127.0.0.1' : h;
}

function isValidPort(n) {
  return Number.isInteger(n) && n >= 1024 && n <= 65535;
}

function portSuffix(scheme, port) {
  if (scheme === 'https' && port === 443) return '';
  if (scheme === 'http' && port === 80) return '';
  return `:${port}`;
}

/** 枚举本机非回环 IPv4 地址（用于后台选择绑定网卡与展示局域网访问地址） */
function lanAddresses() {
  const result = [];
  const interfaces = os.networkInterfaces();
  for (const [name, addrs] of Object.entries(interfaces)) {
    for (const item of addrs || []) {
      if (item.family === 'IPv4' && !item.internal) result.push({ name, address: item.address });
    }
  }
  return result;
}

/** 根据给定 host/port 计算可访问 URL 列表（本机 + 局域网） */
function accessUrlsFor(scheme, host, port) {
  const suffix = portSuffix(scheme, port);
  const h = normalizeHost(host);
  const urls = [];
  if (h === '0.0.0.0' || h === '::') {
    urls.push({ label: '本机访问', url: `${scheme}://127.0.0.1${suffix}` });
    for (const it of lanAddresses()) {
      urls.push({ label: `局域网 · ${it.name}`, url: `${scheme}://${it.address}${suffix}` });
    }
  } else if (h === '127.0.0.1' || h === '::1' || h === 'localhost') {
    urls.push({ label: '仅本机访问', url: `${scheme}://127.0.0.1${suffix}` });
  } else {
    urls.push({ label: '指定网卡访问', url: `${scheme}://${h}${suffix}` });
    // 指定 IP 时，本机回环与局域网都可通过该 IP 访问
    urls.push({ label: '局域网访问', url: `${scheme}://${h}${suffix}` });
  }
  // 去重（指定网卡时两条 URL 相同，只保留一条）
  return urls.filter((item, idx) => urls.findIndex((x) => x.url === item.url) === idx);
}

function baseUrlFor(scheme, host, port) {
  return `${scheme}://${connectHostFor(host)}${portSuffix(scheme, port)}`;
}

/** 把实际监听信息原子写入 runtime.json（桌面启动器读取；服务器模式可不写） */
function writeRuntime() {
  if (!state.runtimeFile) return;
  const payload = {
    host: state.host,
    port: state.port,
    scheme: state.scheme,
    connectHost: connectHostFor(state.host),
    url: baseUrlFor(state.scheme, state.host, state.port),
    pid: process.pid,
    updatedAt: Date.now(),
  };
  try {
    fs.mkdirSync(path.dirname(state.runtimeFile), { recursive: true });
    const tmp = `${state.runtimeFile}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(payload), 'utf8');
    fs.renameSync(tmp, state.runtimeFile);
  } catch (err) {
    console.error(`[service] 写入运行时信息失败: ${err.message}`);
  }
}

function createServer() {
  return state.tlsOptions
    ? https.createServer(state.tlsOptions, state.app)
    : http.createServer(state.app);
}

function attachUpgrade(server) {
  if (typeof state.onUpgrade === 'function') server.on('upgrade', state.onUpgrade);
}

function listen(server, host, port) {
  return new Promise((resolve, reject) => {
    const onError = (err) => {
      server.removeListener('listening', onListening);
      reject(err);
    };
    const onListening = () => {
      server.removeListener('error', onError);
      resolve(server);
    };
    server.once('error', onError);
    server.once('listening', onListening);
    server.listen(port, host);
  });
}

/** 把底层监听错误翻译为可操作的中文提示（后台直接展示给管理员） */
function describeListenError(err, host, port) {
  const code = err?.code;
  if (code === 'EADDRINUSE') return `端口 ${port} 已被其它程序占用，请更换端口后重试`;
  if (code === 'EACCES') return `没有权限监听 ${host}:${port}，请改用 1024 以上端口或更换绑定地址`;
  if (code === 'EADDRNOTAVAIL' || code === 'ENOTFOUND') return `绑定地址 ${host} 不属于本机，请选择本机已有网卡 IP`;
  return `监听 ${host}:${port} 失败：${err?.message || '未知错误'}`;
}

/**
 * 探测端口在通配地址上是否空闲。
 * Windows 允许 127.0.0.1:port 与 0.0.0.0:port（或指定网卡地址）同时绑定：
 * 当已有实例以服务器模式监听 0.0.0.0:18080 时，桌面端仅尝试绑定 127.0.0.1:18080 仍会成功，
 * 导致发往 127.0.0.1:18080 的请求可能被旧进程接走。因此顺延选端口前先用 0.0.0.0 探测占用。
 */
function isWildcardAvailable(port) {
  return new Promise((resolve) => {
    const probe = net.createServer();
    probe.once('error', () => resolve(false));
    probe.once('listening', () => probe.close(() => resolve(true)));
    probe.listen(port, '0.0.0.0');
  });
}

/** 兼容异步/同步关闭监听：尽力断开空闲与活跃连接，确保释放端口 */
function closeServer(server) {
  return new Promise((resolve) => {
    if (!server) return resolve();
    let done = false;
    const finish = () => { if (!done) { done = true; resolve(); } };
    try { server.close(finish); } catch { finish(); }
    // 活跃 keep-alive 连接会阻止 close 回调；给 500ms 宽限后强制断开
    setTimeout(() => {
      try { server.closeAllConnections?.(); } catch { /* ignore */ }
      finish();
    }, 500);
  });
}

/**
 * 启动监听。
 * @param {object} opts { app, tlsOptions, host, port, onUpgrade, runtimeFile, desktop, fallbackOnBusy }
 * @returns {Promise<object>} 当前监听快照
 */
async function start(opts) {
  Object.assign(state, {
    app: opts.app,
    tlsOptions: opts.tlsOptions || null,
    onUpgrade: typeof opts.onUpgrade === 'function' ? opts.onUpgrade : null,
    scheme: opts.tlsOptions ? 'https' : 'http',
    desktop: Boolean(opts.desktop),
    runtimeFile: opts.runtimeFile || '',
    server: null,
    startedAt: 0,
  });

  const wantedHost = normalizeHost(opts.host) || defaultHost(state.desktop);
  const wantedPort = isValidPort(Number(opts.port)) ? Number(opts.port) : defaultPort(state.desktop);
  const allowFallback = state.desktop && opts.fallbackOnBusy !== false;

  // 候选端口：配置端口 →（桌面版）顺序顺延最多 40 个 → 随机空闲端口
  const candidates = [wantedPort];
  if (allowFallback) {
    for (let i = 1; i <= 40; i++) {
      const p = wantedPort + i;
      if (p <= 65535) candidates.push(p);
    }
    candidates.push(0);
  }

  let lastErr = null;
  for (const port of candidates) {
    // 桌面端/指定地址绑定时：同端口若已被通配地址上的其他监听占用，Windows 仍允许绑定，
    // 会与已有服务（如服务器模式监听 0.0.0.0:18080）冲突；先探测占用，冲突则顺延到下一个端口。
    if (allowFallback && port !== 0 && wantedHost !== '0.0.0.0' && wantedHost !== '::') {
      const wildcardFree = await isWildcardAvailable(port);
      if (!wildcardFree) {
        lastErr = Object.assign(new Error(`端口 ${port} 已被其它程序占用`), { code: 'EADDRINUSE' });
        continue;
      }
    }
    const server = createServer();
    attachUpgrade(server);
    try {
      await listen(server, wantedHost, port);
      state.server = server;
      state.host = wantedHost;
      state.port = server.address().port;
      lastErr = null;
      break;
    } catch (err) {
      lastErr = err;
      try { server.close(); } catch { /* ignore */ }
      // 非端口占用类错误（如地址不属于本机/无权限）不做顺延，直接失败
      if (!allowFallback || err?.code !== 'EADDRINUSE') break;
    }
  }

  if (!state.server) throw lastErr || new Error('无法启动监听');

  if (state.port !== wantedPort) {
    console.warn(`[service] 配置端口 ${wantedPort} 不可用，已自动改用 ${state.port}`);
  }
  state.startedAt = Date.now();
  writeRuntime();
  return snapshot();
}

/**
 * 尝试把监听切换到新 host/port。
 * 返回值：
 *   { ok:false, error }                         切换失败，原监听保持不变
 *   { ok:true, changed:false, ... }             未变化
 *   { ok:true, changed:true, samePort:false, targetUrl, previous } 新端口已就绪（旧端口稍后释放）
 *   { ok:true, changed:true, samePort:true, pendingHost, targetUrl } 同端口换 IP，需在响应后调用 switchHostOnSamePort
 */
async function rebind({ host, port }) {
  if (!state.server) return { ok: false, error: '服务尚未启动' };
  const nextHost = normalizeHost(host);
  const nextPort = Number(port);
  if (!isValidHost(nextHost)) return { ok: false, error: '绑定 IP 地址不合法（需为 IPv4 或 127.0.0.1）' };
  if (!isValidPort(nextPort)) return { ok: false, error: '端口需为 1024–65535 之间的整数' };
  // 仅允许通配地址、回环地址或本机现有网卡 IP，避免绑定外部地址后才异步失败
  const localHosts = new Set(['0.0.0.0', '::', '127.0.0.1', '::1', ...lanAddresses().map((it) => it.address)]);
  if (!localHosts.has(nextHost)) {
    return { ok: false, error: `绑定地址 ${nextHost} 不属于本机网卡，请从下拉列表选择或填写本机 IP` };
  }

  if (nextHost === state.host && nextPort === state.port) {
    return {
      ok: true, changed: false, samePort: false,
      targetUrl: baseUrlFor(state.scheme, state.host, state.port),
      url: baseUrlFor(state.scheme, state.host, state.port),
    };
  }

  if (nextPort !== state.port) {
    // 不同端口：先让新监听就绪，再释放旧端口，失败时原监听完全不受影响
    const nextServer = createServer();
    attachUpgrade(nextServer);
    try {
      await listen(nextServer, nextHost, nextPort);
    } catch (err) {
      try { nextServer.close(); } catch { /* ignore */ }
      return { ok: false, error: describeListenError(err, nextHost, nextPort) };
    }
    const oldServer = state.server;
    const previous = { host: state.host, port: state.port };
    state.server = nextServer;
    state.host = nextHost;
    state.port = nextPort;
    writeRuntime();
    // 延迟关闭旧监听，确保触发本次变更的 HTTP 响应完整发出后再释放
    setTimeout(() => { closeServer(oldServer).catch(() => {}); }, 400);
    return {
      ok: true, changed: true, samePort: false,
      previous,
      targetUrl: baseUrlFor(state.scheme, nextHost, nextPort),
      url: baseUrlFor(state.scheme, nextHost, nextPort),
    };
  }

  // 同端口只换绑定地址：必须先关闭旧监听，由路由层在响应发出后调用 switchHostOnSamePort
  return {
    ok: true, changed: true, samePort: true,
    pendingHost: nextHost,
    targetUrl: baseUrlFor(state.scheme, nextHost, nextPort),
    url: baseUrlFor(state.scheme, nextHost, nextPort),
  };
}

/**
 * 同端口切换绑定地址（响应发出后调用）。失败时自动回滚到 oldHost 并恢复监听。
 * @returns {Promise<{ok:boolean, host?:string, error?:string}>}
 */
async function switchHostOnSamePort(nextHost, oldHost) {
  const port = state.port;
  const oldServer = state.server;
  await closeServer(oldServer);
  try {
    const nextServer = createServer();
    attachUpgrade(nextServer);
    await listen(nextServer, nextHost, port);
    state.server = nextServer;
    state.host = nextHost;
    writeRuntime();
    return { ok: true, host: nextHost };
  } catch (err) {
    // 回滚：尽量在旧地址恢复监听，避免服务中断
    try {
      const rollbackServer = createServer();
      attachUpgrade(rollbackServer);
      await listen(rollbackServer, oldHost, port);
      state.server = rollbackServer;
      state.host = oldHost;
      writeRuntime();
    } catch (err2) {
      console.error(`[service] 回滚监听 ${oldHost}:${port} 失败: ${err2.message}`);
    }
    return { ok: false, error: describeListenError(err, nextHost, port) };
  }
}

/** 当前监听快照（供后台与公共接口展示） */
function snapshot() {
  const urls = accessUrlsFor(state.scheme, state.host, state.port);
  return {
    scheme: state.scheme,
    host: state.host,
    port: state.port,
    desktop: state.desktop,
    url: baseUrlFor(state.scheme, state.host, state.port),
    urls,
    lanIps: lanAddresses(),
    startedAt: state.startedAt,
  };
}

/** 服务端当前实际监听端口（force-https 中间件等处使用） */
function current() {
  return {
    scheme: state.scheme, host: state.host, port: state.port,
    desktop: state.desktop, startedAt: state.startedAt,
  };
}

/** 关闭当前监听（进程退出前调用） */
async function stop() {
  await closeServer(state.server);
  state.server = null;
}

module.exports = {
  start,
  rebind,
  switchHostOnSamePort,
  snapshot,
  current,
  stop,
  writeRuntime,
  // 纯函数导出便于单元测试
  isValidHost,
  normalizeHost,
  isValidPort,
  defaultHost,
  defaultPort,
  lanAddresses,
};
