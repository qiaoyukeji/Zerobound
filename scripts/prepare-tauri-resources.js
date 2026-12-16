/**
 * 打包前置脚本 · 为 Tauri 准备资源
 * ---------------------------------------------------------------
 * 1) 将 server/ 与 web/dist/ 暂存到 src-tauri/resources/app/
 * 2) 将 node.exe 复制为 sidecar：binaries/node-server-<target-triple>.exe
 *
 * 因为本机未安装 Rust，target triple 采用 Windows x64 通用值：
 *   x86_64-pc-windows-msvc
 * 若后续用 GNU 工具链编译，将 TRIPLE 环境变量改为 x86_64-pc-windows-gnu。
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

function detectTriple() {
  if (process.env.TAURI_TRIPLE) return process.env.TAURI_TRIPLE;
  try {
    const t = execSync('rustc --print host-tuple', { stdio: ['ignore', 'pipe', 'ignore'] })
      .toString().trim();
    if (t) return t;
  } catch { /* 无 Rust，使用回退值 */ }
  return 'x86_64-pc-windows-msvc';
}

function findNodeExe() {
  // 优先用当前运行时的 node.exe
  const candidate = path.join(path.dirname(process.execPath), 'node.exe');
  if (fs.existsSync(candidate)) return candidate;
  if (process.platform === 'win32') return process.execPath;
  throw new Error('未找到 node.exe，请在 Windows x64 Node 环境下运行本脚本');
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
  const target = path.join(BIN_DIR, `node-server-${triple}.exe`);
  fs.copyFileSync(findNodeExe(), target);
  log(`  Node sidecar 已就绪: ${path.basename(target)}`);

  log('资源准备完成 ✔');
}

try { main(); } catch (e) { console.error('[prepare] 失败:', e.message); process.exit(1); }
