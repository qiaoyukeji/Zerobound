/**
 * 打包前置脚本 · 为 Tauri 准备资源
 * ---------------------------------------------------------------
 * 1) 将后端与前端产物暂存到 src-tauri/resources/app/：
 *      server/src            后端源码
 *      server/package.json   后端清单
 *      server/node_modules   后端生产依赖
 *      web/dist              前端静态产物
 *      LICENSE / NOTICE / THIRD-PARTY-NOTICES.md  许可与第三方声明（随发行包分发）
 *    （测试脚本、测试日志、data 等开发文件一律不进入发行包）
 * 2) 将当前 Node 运行时复制为 sidecar：binaries/node-server-<target-triple>[.exe]
 *
 * 过期内容不递归删除，而是整体移到 src-tauri/resources/.stale/（不在打包范围、被 gitignore），
 * 保证每次暂存都是全新内容，同时避免大批量删除带来的误删风险。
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
const STALE_ROOT = path.join(TAURI, 'resources', '.stale');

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

/** 把过期目录整体移到 resources/.stale/（单次重命名，不递归删除；不在发行包与 Git 中） */
function discardDir(dir) {
  if (!fs.existsSync(dir)) return;
  fs.mkdirSync(STALE_ROOT, { recursive: true });
  const dest = path.join(STALE_ROOT, `${path.basename(dir)}-${Date.now()}`);
  fs.renameSync(dir, dest);
  log(`  旧内容已移至 resources/.stale/${path.basename(dest)}（不入包，可随时手动清理）`);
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

/** 白名单暂存后端：仅 src + package.json + node_modules，并清理旧布局遗留的测试脚本/日志 */
function stageServer() {
  const src = path.join(ROOT, 'server');
  const dst = path.join(APP_RES, 'server');
  fs.mkdirSync(dst, { recursive: true });

  // 1) 清理白名单以外的遗留条目（旧版打包带入的测试脚本、临时日志、data 等，通常仅十余个文件）
  const keep = new Set(['src', 'package.json', 'node_modules']);
  for (const name of fs.readdirSync(dst)) {
    if (!keep.has(name)) fs.rmSync(path.join(dst, name), { recursive: true, force: true });
  }

  // 2) 后端源码：整体替换（旧目录移入 .stale 后复制全新一份，避免已删除模块残留）
  discardDir(path.join(dst, 'src'));
  copyDir(path.join(src, 'src'), path.join(dst, 'src'));

  // 3) 清单
  fs.copyFileSync(path.join(src, 'package.json'), path.join(dst, 'package.json'));

  // 4) 生产依赖：package.json / node_modules 锁文件变化或暂存缺失时重建，否则沿用暂存
  const srcModules = path.join(src, 'node_modules');
  const dstModules = path.join(dst, 'node_modules');
  const marker = path.join(STALE_ROOT, 'node_modules.stamp');
  const stamp = JSON.stringify({
    pkg: fs.statSync(path.join(src, 'package.json')).mtimeMs,
    lock: fs.existsSync(path.join(srcModules, '.package-lock.json'))
      ? fs.statSync(path.join(srcModules, '.package-lock.json')).mtimeMs : 0,
  });
  let prev = '';
  try { prev = fs.readFileSync(marker, 'utf8'); } catch { /* 首次 */ }
  if (prev !== stamp || !fs.existsSync(dstModules)) {
    discardDir(dstModules);
    copyDir(srcModules, dstModules, (e) => e.name !== '.cache');
    fs.mkdirSync(STALE_ROOT, { recursive: true });
    fs.writeFileSync(marker, stamp, 'utf8');
    log('  后端 node_modules 已更新');
  } else {
    log('  后端 node_modules 未变化，沿用暂存');
  }
  log('  后端已就绪 (仅 src + package.json + node_modules)');
}

function main() {
  log('准备后端资源 ...');
  fs.mkdirSync(APP_RES, { recursive: true });
  stageServer();

  // 前端产物：旧产物整体移出后复制全新一份（避免历史哈希文件堆积进发行包）
  const dist = path.join(ROOT, 'web', 'dist');
  if (!fs.existsSync(path.join(dist, 'index.html'))) {
    throw new Error('前端尚未构建，请先在 web/ 执行 npm run build');
  }
  const distDst = path.join(APP_RES, 'web', 'dist');
  discardDir(distDst);
  copyDir(dist, distDst);
  log('  前端已就绪 (web/dist)');

  // 许可与第三方声明（Apache-2.0 要求随发行包分发）
  for (const name of ['LICENSE', 'NOTICE', 'THIRD-PARTY-NOTICES.md']) {
    const from = path.join(ROOT, name);
    if (!fs.existsSync(from)) throw new Error(`缺少许可文件: ${name}`);
    fs.copyFileSync(from, path.join(APP_RES, name));
  }
  log('  许可文件已就绪 (LICENSE / NOTICE / THIRD-PARTY-NOTICES.md)');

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
