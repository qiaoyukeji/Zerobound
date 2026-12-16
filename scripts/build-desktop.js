/**
 * 一键构建 Windows 桌面安装包
 * ---------------------------------------------------------------
 * 自动完成以下全流程（可重复执行，已完成的步骤会自动跳过）：
 *   1) 环境自检：Node / Rust / MSVC / WebView2 / 依赖
 *   2) 工具链补齐：缺失时通过 winget 静默安装 Rust、VS 生成工具、WebView2
 *   3) 安装前后端依赖（npm install）
 *   4) 生成图标 → 构建前端 → 暂存资源（node sidecar + server + web/dist）
 *   5) 调用 tauri build 产出 msi / nsis 安装包
 *   6) 汇总产物路径与体积
 *
 * 用法：
 *   node scripts/build-desktop.js               完整一键构建（自动装工具链）
 *   node scripts/build-desktop.js --no-install  跳过工具链安装（已装好时更快）
 *   node scripts/build-desktop.js --check       只做环境自检，不安装不构建
 *   node scripts/build-desktop.js --dev         构建后启动 tauri dev 调试窗口
 *   node scripts/build-desktop.js --portable    安装包构建后额外产出 Windows 绿色版 zip
 *   node scripts/build-desktop.js --target=dmg  指定打包目标（见 --help 的平台映射）
 *
 * 注意：自动安装系统级工具链需要管理员权限，请用 build-desktop.bat 双击运行，
 *       或在已提权的终端中执行本脚本。
 */
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const https = require('node:https');
const { spawnSync } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..');
const WEB = path.join(ROOT, 'web');
const TAURI = path.join(ROOT, 'src-tauri');
const IS_WIN = process.platform === 'win32';
const ARGS = process.argv.slice(2);

const FLAG = {
  noInstall: ARGS.includes('--no-install'),
  checkOnly: ARGS.includes('--check'),
  dev: ARGS.includes('--dev'),
  portable: ARGS.includes('--portable'),
  help: ARGS.includes('--help') || ARGS.includes('-h'),
};

// 跨平台打包目标映射。macOS/Linux 只需在对应系统安装 Rust 与系统依赖，
// 无需改动源码即可产出对应格式；Windows 绿色版由 build-portable.js 生成。
const TARGETS = {
  win32: ['nsis', 'msi', 'portable'],
  darwin: ['app', 'dmg'],
  linux: ['deb', 'rpm', 'appimage'],
};
const targetArg = ARGS.find((a) => a.startsWith('--target=')) || ARGS[ARGS.indexOf('--target') + 1];
const TARGET = targetArg && !targetArg.startsWith('--') ? targetArg : '';

const CARGO_BIN = path.join(os.homedir(), '.cargo', 'bin');
process.env.PATH = [CARGO_BIN, process.env.PATH || ''].join(path.delimiter);

// 国内网络加速：未显式设置时默认使用 RsProxy（Rust 工具链/crates）与 GitHub 镜像（WiX/NSIS 工具）。
// 这些变量只影响下载源，不影响产物；如需用官方源，构建前手动设置同名变量覆盖即可。
if (!process.env.RUSTUP_DIST_SERVER) process.env.RUSTUP_DIST_SERVER = 'https://rsproxy.cn';
if (!process.env.TAURI_BUNDLER_TOOLS_GITHUB_MIRROR) {
  process.env.TAURI_BUNDLER_TOOLS_GITHUB_MIRROR = 'https://gh-proxy.com/https://github.com';
}

/* ------------------------------ 日志 ------------------------------ */
const C = {
  reset: '\x1b[0m', dim: '\x1b[2m', bold: '\x1b[1m',
  red: '\x1b[31m', green: '\x1b[32m', yellow: '\x1b[33m', cyan: '\x1b[36m',
};
const info = (m) => console.log(`${C.cyan}[信息]${C.reset} ${m}`);
const ok = (m) => console.log(`${C.green}[完成]${C.reset} ${m}`);
const warn = (m) => console.log(`${C.yellow}[警告]${C.reset} ${m}`);
const err = (m) => console.error(`${C.red}[错误]${C.reset} ${m}`);

let STEP = 0;
const TOTAL = 6;
function step(title) {
  STEP += 1;
  console.log(`\n${C.bold}[${STEP}/${TOTAL}] ${title}${C.reset}`);
  console.log('─'.repeat(56));
}

/* --------------------------- 通用命令执行 --------------------------- */
function run(cmd, args = [], opts = {}) {
  const label = [cmd, ...args].join(' ').trim();
  info(`执行 ${C.dim}${label}${C.reset}`);
  const r = spawnSync(cmd, args, {
    cwd: opts.cwd || ROOT,
    env: { ...process.env, ...(opts.env || {}) },
    stdio: opts.quiet ? 'ignore' : 'inherit',
    shell: opts.shell !== undefined ? opts.shell : IS_WIN,
  });
  if (r.error) throw new Error(`命令启动失败：${label}（${r.error.message}）`);
  if (r.status !== 0) throw new Error(`命令失败（退出码 ${r.status}）：${label}`);
  return r;
}
function npm(args, opts = {}) { run('npm', args, opts); }

function exists(p) { return fs.existsSync(p); }
function cmdAvailable(cmd) {
  const checker = IS_WIN ? 'where' : 'which';
  return spawnSync(checker, [cmd], { stdio: 'ignore' }).status === 0;
}

/* ------------------------------ 环境检测 ------------------------------ */
function detect() {
  const cargoExe = path.join(CARGO_BIN, IS_WIN ? 'cargo.exe' : 'cargo');
  const env = {
    node: { ok: true, detail: process.version },
    rust: { ok: exists(cargoExe) || cmdAvailable('cargo'), detail: '' },
    msvc: { ok: false, detail: '' },
    webview2: { ok: false, detail: '' },
    rootDeps: { ok: exists(path.join(ROOT, 'node_modules', '@tauri-apps', 'cli')), detail: '' },
    webDeps: { ok: exists(path.join(WEB, 'node_modules', 'vue')), detail: '' },
    webDist: { ok: exists(path.join(WEB, 'dist', 'index.html')), detail: '' },
  };

  if (env.rust.ok) {
    const r = spawnSync(path.join(CARGO_BIN, IS_WIN ? 'rustc.exe' : 'rustc'), ['--version'], { encoding: 'utf8' });
    env.rust.detail = (r.stdout || '').trim() || '已安装';
  }

  // MSVC：检测 vswhere 是否能找到装有 C++ 工作负载的 VS
  const vswhere = path.join(process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)',
    'Microsoft Visual Studio', 'Installer', 'vswhere.exe');
  if (exists(vswhere)) {
    const r = spawnSync(vswhere, [
      '-latest', '-products', '*', '-requires', 'Microsoft.VisualStudio.Component.VC.Tools.x86.x64',
      '-property', 'installationPath',
    ], { encoding: 'utf8' });
    env.msvc.detail = (r.stdout || '').trim();
    env.msvc.ok = !!env.msvc.detail;
  }

  // WebView2：检测安装目录（避免依赖 reg.exe）
  if (IS_WIN) {
    const roots = [
      path.join(process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'Microsoft', 'EdgeWebView', 'Application'),
      path.join(process.env['ProgramFiles'] || 'C:\\Program Files', 'Microsoft', 'EdgeWebView', 'Application'),
    ];
    env.webview2.ok = roots.some((dir) => {
      if (!exists(dir)) return false;
      return fs.readdirSync(dir).some((name) => /^\d+\./.test(name));
    });
  } else {
    env.webview2.ok = true; // 非 Windows 构建时不影响
  }

  return env;
}

function report(env) {
  const mark = (b) => (b ? `${C.green}✔ 已就绪${C.reset}` : `${C.yellow}✘ 缺失${C.reset}`);
  console.log(`  Node.js           ${env.node.detail}`);
  console.log(`  Rust / cargo      ${mark(env.rust.ok)}  ${C.dim}${env.rust.detail}${C.reset}`);
  console.log(`  MSVC C++ 工具链   ${mark(env.msvc.ok)}  ${C.dim}${env.msvc.detail}${C.reset}`);
  console.log(`  WebView2 运行时   ${mark(env.webview2.ok)}`);
  console.log(`  Tauri CLI 依赖    ${mark(env.rootDeps.ok)}`);
  console.log(`  前端依赖          ${mark(env.webDeps.ok)}`);
  console.log(`  前端产物 dist     ${mark(env.webDist.ok)}`);
}

/* --------------------------- 工具链自动安装 --------------------------- */
function download(url, dest, redirects = 5) {
  return new Promise((resolve, reject) => {
    https.get(url, { headers: { 'User-Agent': 'Mozilla/5.0' } }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        res.resume();
        if (redirects <= 0) return reject(new Error('下载重定向次数过多'));
        return download(new URL(res.headers.location, url).href, dest, redirects - 1).then(resolve, reject);
      }
      if (res.statusCode !== 200) {
        res.resume();
        return reject(new Error(`HTTP ${res.statusCode}`));
      }
      const file = fs.createWriteStream(dest);
      res.pipe(file);
      file.on('finish', () => file.close(resolve));
      file.on('error', reject);
    }).on('error', reject);
  });
}

function wingetInstall(id, extra = []) {
  if (!cmdAvailable('winget')) return false;
  try {
    run('winget', ['install', '--id', id, '-e', '--silent',
      '--accept-source-agreements', '--accept-package-agreements', ...extra]);
    return true;
  } catch (e) {
    warn(`winget 安装 ${id} 失败：${e.message}`);
    return false;
  }
}

async function ensureRust(env) {
  if (env.rust.ok) { ok('Rust 已安装，跳过'); return; }
  info('尝试通过 winget 安装 Rustup ...');
  if (wingetInstall('Rustlang.Rustup')) {
    process.env.PATH = [CARGO_BIN, process.env.PATH].join(path.delimiter);
    ok('Rust 安装完成');
    return;
  }
  warn('winget 不可用，采用官方脚本安装（rustup-init）');
  const tmp = path.join(os.tmpdir(), 'rustup-init.exe');
  try {
    info('下载 rustup-init.exe ...');
    await download('https://static.rust-lang.org/rustup/dist/x86_64-pc-windows-msvc/rustup-init.exe', tmp);
    run(tmp, ['-y', '--profile', 'minimal', '--default-toolchain', 'stable'], { shell: false });
    process.env.PATH = [CARGO_BIN, process.env.PATH].join(path.delimiter);
    ok('Rust 安装完成');
  } catch (e) {
    throw new Error(`Rust 自动安装失败：${e.message}。请手动访问 https://rustup.rs/ 安装后重试。`);
  }
}

async function ensureMsvc(env) {
  if (env.msvc.ok) { ok('MSVC 生成工具已安装，跳过'); return; }
  info('尝试通过 winget 安装 Visual Studio 2022 生成工具（含 C++ 桌面开发）...');
  const okInstalled = wingetInstall('Microsoft.VisualStudio.2022.BuildTools', [
    '--override',
    '--wait --passive --norestart --add Microsoft.VisualStudio.Workload.VCTools --includeRecommended',
  ]);
  if (!okInstalled) {
    throw new Error('MSVC 自动安装失败：未找到 winget。请手动安装 Visual Studio 2022 生成工具并勾选"使用 C++ 的桌面开发"，或先安装 App Installer 后重试。');
  }
  ok('MSVC 生成工具安装完成');
}

async function ensureWebView2(env) {
  if (env.webview2.ok) { ok('WebView2 已安装，跳过'); return; }
  info('尝试通过 winget 安装 WebView2 运行时 ...');
  if (wingetInstall('Microsoft.EdgeWebView2Runtime')) {
    ok('WebView2 安装完成');
    return;
  }
  warn('WebView2 自动安装失败，但通常不影响编译；仅影响最终用户运行。可稍后手动安装。');
}

/* ------------------------------ 主流程 ------------------------------ */
function help() {
  console.log(`
零界零信任WebVPN · 一键构建脚本

用法：
  node scripts/build-desktop.js [选项]

选项：
  --no-install   跳过工具链自动安装（适合已装好 Rust/MSVC 的环境）
  --check        只做环境自检，不安装、不构建
  --dev          构建前置步骤完成后启动 tauri dev 调试窗口（不产出安装包）
  --portable     Windows 安装包构建后，额外产出免安装绿色版 zip
  --target=NAME  指定打包目标（默认沿用 tauri.conf.json 的 nsis）
                 Windows: nsis / msi / portable
                 macOS:   app / dmg
                 Linux:   deb / rpm / appimage
                 注意：跨平台产物须在对应操作系统上构建。
  -h, --help     显示本帮助

推荐：直接双击项目根目录的 build-desktop.bat（自动提权）。
`);
}

async function main() {
  if (FLAG.help) { help(); return; }

  console.log(`\n${C.bold}零界零信任WebVPN · 桌面版一键构建${C.reset}`);
  console.log(`项目目录：${ROOT}`);
  if (TARGET && !TARGETS[process.platform].includes(TARGET)) {
    throw new Error(`当前平台 ${process.platform} 不支持目标 ${TARGET}；可用：${TARGETS[process.platform].join(' / ')}`);
  }
  if (TARGET) info(`指定打包目标：${TARGET}`);

  step('环境自检');
  const env = detect();
  report(env);

  if (FLAG.checkOnly) {
    console.log(`\n${C.dim}（--check 模式：仅检测，未做任何安装或构建）${C.reset}`);
    const missing = [];
    if (!env.rust.ok) missing.push('Rust');
    if (!env.msvc.ok) missing.push('MSVC');
    if (!env.webview2.ok) missing.push('WebView2');
    if (missing.length) console.log(`\n待补齐：${missing.join('、')}`);
    else console.log(`\n${C.green}环境已就绪，可直接构建。${C.reset}`);
    return;
  }

  if (!FLAG.noInstall) {
    step('自动补齐工具链');
    await ensureRust(env);
    await ensureMsvc(env);
    await ensureWebView2(env);
  } else {
    step('工具链安装（已跳过 --no-install）');
    if (!env.rust.ok || !env.msvc.ok) {
      warn('当前缺少 Rust 或 MSVC，构建很可能失败；移除 --no-install 可自动安装。');
    }
  }

  step('安装项目依赖');
  if (!env.rootDeps.ok) npm(['install', '--no-audit', '--no-fund']);
  else ok('Tauri CLI 依赖已就绪');
  if (!env.webDeps.ok) npm(['install', '--no-audit', '--no-fund'], { cwd: WEB });
  else ok('前端依赖已就绪');

  step('生成图标与前端构建');
  npm(['run', 'icons']);
  npm(['run', 'build'], { cwd: WEB });
  if (!exists(path.join(WEB, 'dist', 'index.html'))) throw new Error('前端构建未产出 dist/index.html');
  ok('前端产物已构建');

  step('暂存桌面端资源');
  npm(['run', 'prepare:res']);
  if (!exists(path.join(TAURI, 'resources', 'app', 'server', 'src', 'index.js'))) {
    throw new Error('资源暂存失败：未找到暂存后的后端入口');
  }
  ok('后端 + 前端 + Node sidecar 已暂存');

  if (FLAG.dev) {
    step('启动开发调试窗口');
    npm(['run', 'tauri', 'dev']);
    return;
  }

  // 绿色版：先生成目录，再打包成单文件自解压 EXE（双击即运行）
  const buildGreen = () => {
    step('构建 Windows 绿色版目录');
    run(process.execPath, ['scripts/build-portable.js']);
    step('生成单文件自解压 EXE（双击即运行）');
    run(process.execPath, ['scripts/build-portable-exe.js']);
  };
  if (TARGET === 'portable') {
    buildGreen();
  } else {
    step('编译桌面安装包');
    const buildArgs = ['run', 'tauri', 'build'];
    if (TARGET) buildArgs.push('--', '--target', TARGET);
    npm(buildArgs);
    if (FLAG.portable && process.platform === 'win32') {
      buildGreen();
    }
  }

  // 产物汇总
  console.log(`\n${C.bold}构建产物${C.reset}`);
  const bundleRoot = path.join(TAURI, 'target', 'release', 'bundle');
  const found = [];
  for (const sub of ['msi', 'nsis', 'dmg', 'app', 'deb', 'rpm', 'appimage']) {
    const dir = path.join(bundleRoot, sub);
    if (!exists(dir)) continue;
    for (const f of fs.readdirSync(dir)) {
      if (/\.(msi|exe|dmg|deb|rpm|appimage|AppImage)$/i.test(f)) {
        const fp = path.join(dir, f);
        found.push({ path: fp, size: (fs.statSync(fp).size / 1024 / 1024).toFixed(1) });
      }
    }
  }
  if (found.length) {
    for (const f of found) console.log(`  ${C.green}▸${C.reset} ${f.path}  ${C.dim}(${f.size} MB)${C.reset}`);
  } else {
    warn('未在标准目录找到安装包，请检查 src-tauri/target/release/bundle/');
  }
  // 绿色版产物（目录 zip + 单文件 exe）
  const portableRoot = path.join(ROOT, 'dist-portable');
  if (exists(portableRoot)) {
    for (const f of fs.readdirSync(portableRoot)) {
      if (/\.(zip|exe)$/i.test(f) && !f.startsWith('.payload')) {
        const fp = path.join(portableRoot, f);
        console.log(`  ${C.green}▸${C.reset} ${fp}  ${C.dim}(${(fs.statSync(fp).size / 1024 / 1024).toFixed(1)} MB)${C.reset}`);
      }
    }
  }

  console.log(`\n${C.green}${C.bold}全部完成 ✔${C.reset}`);
  console.log(`${C.dim}安装包默认位于：src-tauri/target/release/bundle/；绿色版位于：dist-portable/${C.reset}`);
  console.log(`${C.dim}初始管理员：admin / Admin@123456，首次登录请立即改密。${C.reset}`);
}

main().catch((e) => {
  err(e.message || String(e));
  console.error(`${C.dim}可重新运行本脚本：已完成的步骤会自动跳过。${C.reset}`);
  process.exitCode = 1;
});
