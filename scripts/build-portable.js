/**
 * Windows 绿色版（免安装便携包）打包脚本
 * ------------------------------------------------------------------
 * 与 NSIS 安装包共用同一套运行时资源，只是不写入注册表、不创建开始菜单：
 *
 *   零界零信任WebVPN-vX.Y.Z-win-x64-green/
 *     ztportal.exe                        主程序
 *     node-server.exe                     Node 后端 sidecar（重命名自二进制 sidecar）
 *     resources/app/server/src            后端源码
 *     resources/app/server/node_modules   后端生产依赖
 *     resources/app/web/dist/...          前端静态产物
 *     resources/app/LICENSE 等            许可与第三方声明
 *     启动.bat                            一键启动
 *     使用说明.txt
 *     LICENSE / NOTICE / THIRD-PARTY-NOTICES.md
 *
 * 前置条件：已执行 node scripts/build-desktop.js --no-install 产出 release 主程序。
 * 用法：node scripts/build-portable.js [--no-zip]
 */
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..');
const TAURI = path.join(ROOT, 'src-tauri');
const RELEASE = path.join(TAURI, 'target', 'release');
const RESOURCES = path.join(TAURI, 'resources', 'app');
const VERSION = require('../package.json').version;
const OUT_ROOT = path.join(ROOT, 'dist-portable');
const DIR_NAME = `零界零信任WebVPN-v${VERSION}-win-x64-green`;
const OUT_DIR = path.join(OUT_ROOT, DIR_NAME);
const ARGS = process.argv.slice(2);
const NO_ZIP = ARGS.includes('--no-zip');

function log(m) { console.log('[green]', m); }
function fail(m) { console.error('[green] 失败:', m); process.exit(1); }
function copyDir(src, dest) {
  if (!fs.existsSync(src)) fail(`源目录不存在: ${src}`);
  fs.mkdirSync(dest, { recursive: true });
  for (const e of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, e.name);
    const d = path.join(dest, e.name);
    if (e.isDirectory()) copyDir(s, d);
    else fs.copyFileSync(s, d);
  }
}

function main() {
  if (process.platform !== 'win32') fail('绿色版脚本目前仅支持 Windows；macOS/Linux 请使用 --target appimage|dmg|deb');

  const exe = path.join(RELEASE, 'ztportal.exe');
  if (!fs.existsSync(exe)) fail(`未找到主程序 ${exe}，请先运行 node scripts/build-desktop.js --no-install`);
  if (!fs.existsSync(path.join(RESOURCES, 'server', 'src', 'index.js'))) {
    fail('未找到运行时资源，请先执行 node scripts/prepare-tauri-resources.js');
  }

  // 说明：不递归删除输出目录（大批量删除会触发宿主安全策略）；
  // 改为增量覆盖：清理旧版遗留的 node-server-*.exe（sidecar 现统一命名为 node-server.exe），
  // 其余资源文件逐层覆盖更新；全新版本号对应全新目录，不存在串版本污染。
  fs.mkdirSync(OUT_ROOT, { recursive: true });
  if (fs.existsSync(OUT_DIR)) {
    for (const f of fs.readdirSync(OUT_DIR)) {
      if (/^node-server-.*\.exe$/i.test(f)) fs.rmSync(path.join(OUT_DIR, f), { force: true });
    }
  } else {
    fs.mkdirSync(OUT_DIR, { recursive: true });
  }
  log(`输出目录: ${OUT_DIR}`);

  // 主程序与 sidecar
  fs.copyFileSync(exe, path.join(OUT_DIR, 'ztportal.exe'));
  const binDir = path.join(TAURI, 'binaries');
  const sidecars = fs.existsSync(binDir)
    ? fs.readdirSync(binDir).filter((f) => f.startsWith('node-server-') && /\.exe$/i.test(f))
    : [];
  if (!sidecars.length) fail('未找到 node-server sidecar，请先执行 prepare-tauri-resources.js');
  // 关键：Tauri 运行时按 `node-server.exe` 解析 sidecar（不带平台三元组后缀）。
  // 打包器（NSIS/MSIX）会自动去掉三元组；绿色版脚本需自行重命名，否则启动时报「系统找不到指定的文件」。
  fs.copyFileSync(path.join(binDir, sidecars[0]), path.join(OUT_DIR, 'node-server.exe'));
  log(`已复制主程序与 sidecar（重命名为 node-server.exe）`);

  // 运行时资源（后端 + 前端产物）
  copyDir(RESOURCES, path.join(OUT_DIR, 'resources', 'app'));
  log('已复制后端与前端静态资源');

  // 启动脚本
  const bat = [
    '@echo off',
    'chcp 65001 >nul',
    'cd /d "%~dp0"',
    'title 零界零信任WebVPN',
    'start "" ".\\ztportal.exe"',
    '',
  ].join('\r\n');
  fs.writeFileSync(path.join(OUT_DIR, '启动.bat'), Buffer.from(bat, 'utf8'));

  const readme = [
    '零界零信任WebVPN · Windows 绿色版（v' + VERSION + '）',
    '================================================================',
    '',
    '启动：双击「启动.bat」（或直接运行 ztportal.exe），稍候片刻自动打开登录窗口。',
    '退出：点击主窗口右上角 × 会隐藏到系统托盘（右下角图标），本地服务继续运行；',
    '      如需彻底退出，请右键托盘图标选择「退出」。',
    '',
    '初始管理员：admin / Admin@123456（首次登录后必须修改初始密码）。',
    '',
    '目录说明：',
    '  ztportal.exe                     主程序（桌面窗口，内嵌 WebView2）',
    '  node-server.exe                  内置 Node 后端（本地服务，仅监听本机）',
    '  resources/app/server/src         后端源码',
    '  resources/app/server/node_modules 后端依赖',
    '  resources/app/web/dist           前端界面',
    '  LICENSE / NOTICE                 开源许可（Apache-2.0）与版权声明',
    '  THIRD-PARTY-NOTICES.md           第三方组件许可清单',
    '',
    '数据位置：数据库与日志保存在当前用户目录 %APPDATA%\\com.workbuddy.ztportal，',
    '          不随绿色包存放；迁移或备份时复制该目录即可。',
    '',
    '隐私说明：本软件不收集、不上传任何数据；所有账号、配置与日志仅保存在本机。',
    '隐私政策：https://github.com/qiaoyukeji/Zerobound/blob/main/docs/PRIVACY.md',
    '项目主页：https://github.com/qiaoyukeji/Zerobound',
    '',
  ].join('\r\n');
  fs.writeFileSync(path.join(OUT_DIR, '使用说明.txt'), Buffer.from(readme, 'utf8'));

  // 许可与第三方声明：同时放在绿色包根目录，便于用户直接查看
  for (const name of ['LICENSE', 'NOTICE', 'THIRD-PARTY-NOTICES.md']) {
    const from = path.join(ROOT, name);
    if (!fs.existsSync(from)) fail(`缺少许可文件: ${name}`);
    fs.copyFileSync(from, path.join(OUT_DIR, name));
  }
  log('已复制许可文件 (LICENSE / NOTICE / THIRD-PARTY-NOTICES.md)');

  if (NO_ZIP) {
    log('已跳过压缩（--no-zip）');
  } else {
    const zip = path.join(OUT_ROOT, `${DIR_NAME}.zip`);
    if (fs.existsSync(zip)) fs.rmSync(zip, { force: true });
    // PowerShell 的 Compress-Archive 为 Windows 内置能力，无需额外依赖
    const ps = spawnSync('powershell.exe', [
      '-NoProfile', '-NonInteractive', '-Command',
      `Compress-Archive -LiteralPath "${OUT_DIR}" -DestinationPath "${zip}" -CompressionLevel Optimal -Force`,
    ], { cwd: ROOT, encoding: 'utf8' });
    if (ps.status !== 0) fail(`压缩失败：${(ps.stderr || '').trim() || '未知错误'}`);
    log(`压缩包: ${zip}`);
  }

  const size = fs.statSync(path.join(OUT_DIR, 'ztportal.exe')).size / 1024 / 1024;
  log(`完成 ✔ 主程序 ${size.toFixed(1)} MB`);
}

try { main(); } catch (e) { fail(e.message || String(e)); }
