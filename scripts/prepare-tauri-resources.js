/**
 * 打包前置脚本 · 为 Tauri 准备资源
 * ---------------------------------------------------------------
 * 1) 将 server/ 与 web/dist/ 暂存到 src-tauri/resources/app/
 * 2) 将当前 Node 运行时复制为 sidecar：binaries/node-server-<target-triple>[.exe]
 *
 * triple 优先取 rustc --print host-tuple，可用 TAURI_TRIPLE 环境变量覆盖；
 * 无 Rust 时按平台回退（Windows: x86_64-pc-windows-msvc / macOS: aarch64-apple-darwin
 * / Linux: x86_64-unknown-linux-gnu），从而支持后续在 macOS、Linux 上打包。
 */
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { execSync } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..');
const TAURI = path.join(ROOT, 'src-tauri');
const APP_RES = path.join(TAURI, 'resources', 'app');
const BIN_DIR = path.join(TAURI, 'binaries');

function log(msg) { console.log('[prepare]', msg); }

function copyDir(src, dest, filter) {
  if (!fs.existsSync(src)) throw new Error(`源目录不存在: ${src}`);
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    if (filter && !filter(entry)) continue;
    const s = path.join(src, entry.name);
    const d = path.join(dest, entry.name);
    if (entry.isDirectory()) copyDir(s, d, filter);
    else fs.copyFileSync(s, d);
  }
}

function fallbackTriple() {
  const arch = process.arch === 'arm64' ? 'aarch64' : 'x86_64';
  if (process.platform === 'win32') return arch === 'aarch64' ? 'aarch64-pc-windows-msvc' : 'x86_64-pc-windows-msvc';
  if (process.platform === 'darwin') return `${arch}-apple-darwin`;
  return `${arch}-unknown-linux-gnu`;
}

function detectTriple() {
  if (process.env.TAURI_TRIPLE) return process.env.TAURI_TRIPLE;
  try {
    const t = execSync('rustc --print host-tuple', { stdio: ['ignore', 'pipe', 'ignore'] })
      .toString().trim();
    if (t) return t;
  } catch { /* 无 Rust，使用平台回退值 */ }
  return fallbackTriple();
}

function findNodeBinary() {
  // 直接使用当前 Node 运行时；跨平台均可用，无需依赖 node.exe 文件名
  if (!fs.existsSync(process.execPath)) throw new Error(`未找到 Node 运行时: ${process.execPath}`);
  return process.execPath;
}

function main() {
  log('准备后端资源 ...');
  // 增量同步：直接覆盖暂存文件，避免批量删除带来误删风险；过期的旧文件不影响运行。
  fs.mkdirSync(APP_RES, { recursive: true });

  // 复制后端（排除开发/测试文件与数据库）
  const ignore = (e) => !['data', '.git'].includes(e.name)
    && !['smoke-test.js', 'debug-api.js'].includes(e.name);
  copyDir(path.join(ROOT, 'server'), path.join(APP_RES, 'server'), ignore);
  log('  后端已就绪 (含 node_modules)');

  // 复制前端产物
  const dist = path.join(ROOT, 'web', 'dist');
  if (!fs.existsSync(path.join(dist, 'index.html'))) {
    throw new Error('前端尚未构建，请先在 web/ 执行 npm run build');
  }
  copyDir(dist, path.join(APP_RES, 'web', 'dist'));
  log('  前端已就绪 (web/dist)');

  // 复制 sidecar 二进制
  fs.mkdirSync(BIN_DIR, { recursive: true });
  const triple = detectTriple();
  const ext = process.platform === 'win32' ? '.exe' : '';
  const target = path.join(BIN_DIR, `node-server-${triple}${ext}`);
  fs.copyFileSync(findNodeBinary(), target);
  log(`  Node sidecar 已就绪: ${path.basename(target)}`);

  log('资源准备完成 ✔');
}

try { main(); } catch (e) { console.error('[prepare] 失败:', e.message); process.exit(1); }
