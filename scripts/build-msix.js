/**
 * MSIX 商店包构建脚本（Microsoft Store 路线）
 * ------------------------------------------------------------------
 * 输入：Windows 绿色版目录（dist-portable/零界零信任WebVPN-vX.Y.Z-win-x64-green）
 *       它由 build-portable.js 产出，包含 ztportal.exe / node-server-*.exe / resources/app
 * 输出：dist-msix/
 *         layout/                 → MSIX 包目录（AppxManifest.xml + 运行时 + Assets 图标）
 *         ZeroBound-...-x64.msix  → 可直接上传 Partner Center 的商店包（本机装了 Windows SDK 时）
 *         README-提交说明.txt      → 商店身份参数与提交流程说明
 *
 * 说明：
 *   - 微软商店 MSIX 路线由微软认证后免费重签，无需自购代码签名证书；
 *   - 提交前必须把 Partner Center 预留应用后得到的 Identity Name / Publisher 传入本脚本。
 *     推荐在项目根目录创建 `msix.identity.json`（参考 `msix.identity.example.json`，已 gitignore）：
 *       { "identityName": "...", "publisher": "CN=...", "publisherDisplayName": "...",
 *         "displayName": "零界零信任WebVPN", "version": "2.2.2.0" }
 *     或直接传命令行参数（优先级高于配置文件，改名默认值会被忽略）：
 *       node scripts/build-msix.js --identity-name=12345Publisher.ZeroTrustPortal \
 *         --publisher="CN=xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx" \
 *         --publisher-display-name="你的发布者显示名" --display-name="零界零信任WebVPN"
 *     也可用 `--config=相对路径` 指定其他配置文件。
 *   - 未安装 Windows 10 SDK（无 makeappx.exe）时仍会生成 layout 与 AppxManifest.xml，
 *     安装 SDK 或设置环境变量 MAKEAPPX 后重跑即可打包。
 *   - 真正的「解压即运行」入口是绿色版 zip / 单文件 EXE；MSIX 是商店的免向导静默注册包。
 */
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..');
const PKG = require('../package.json');
const ARGS = process.argv.slice(2);
const GREEN_DIR = path.join(ROOT, 'dist-portable', `零界零信任WebVPN-v${PKG.version}-win-x64-green`);
const OUT_ROOT = path.join(ROOT, 'dist-msix');
// 按 MSIX 四段版本分目录输出，避免每次构建递归清理大量文件
const LAYOUT = path.join(OUT_ROOT, `layout-${appxVersion(PKG.version)}`);

function arg(name, fallback) {
  const hit = ARGS.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : fallback;
}
function log(m) { console.log('[msix]', m); }
function warn(m) { console.warn('[msix] 警告:', m); }
function fail(m) { console.error('[msix] 失败:', m); process.exit(1); }

/** 把 2.2.0 转成 MSIX 要求的四段版本 2.2.0.0 */
function appxVersion(v) {
  const parts = String(v || PKG.version).split('.').map((n) => Number.parseInt(n, 10) || 0);
  while (parts.length < 4) parts.push(0);
  return parts.slice(0, 4).join('.');
}
function xmlEscape(s) {
  return String(s).replace(/[<>&"']/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' }[c]));
}

/** 读取身份配置：优先 --config 指定文件，否则项目根目录 msix.identity.json（可选） */
function readIdentityConfig() {
  const custom = arg('config', '');
  const file = custom ? path.resolve(ROOT, custom) : path.join(ROOT, 'msix.identity.json');
  if (!fs.existsSync(file)) {
    if (custom) fail(`--config 指定的身份配置文件不存在: ${file}`);
    return {};
  }
  try {
    const raw = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('顶层需为 JSON 对象');
    return raw;
  } catch (e) {
    fail(`身份配置文件解析失败（${file}）：${e.message}`);
  }
}

const IDENTITY_CONFIG = readIdentityConfig();
const VERSION = arg('version', IDENTITY_CONFIG.version || appxVersion(PKG.version));
const IDENTITY_NAME = arg('identity-name', IDENTITY_CONFIG.identityName || 'ZeroBound.DevPortal');
const PUBLISHER = arg('publisher', IDENTITY_CONFIG.publisher || 'CN=ZeroBoundDev');
const DISPLAY_NAME = arg('display-name', IDENTITY_CONFIG.displayName || '零界零信任WebVPN');
const PUBLISHER_DISPLAY_NAME = arg('publisher-display-name', IDENTITY_CONFIG.publisherDisplayName || '零界零信任WebVPN');
const IS_DEFAULT_IDENTITY = IDENTITY_NAME === 'ZeroBound.DevPortal' || PUBLISHER === 'CN=ZeroBoundDev';
const SKIP_PACK = ARGS.includes('--layout-only');

if (!/^\d+\.\d+\.\d+\.\d+$/.test(VERSION)) fail(`--version 需为四段数字（如 2.2.0.0），当前：${VERSION}`);
if (!IDENTITY_NAME || /\s/.test(IDENTITY_NAME)) fail('--identity-name 不能为空且不能含空白字符（形如 12345Publisher.ZeroTrustPortal）');
if (!/^CN=.+/.test(PUBLISHER)) fail('--publisher 需为证书主题格式，例如 CN=xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx');

function copyDir(src, dest) {
  if (!fs.existsSync(src)) fail(`源目录不存在: ${src}`);
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, entry.name);
    const d = path.join(dest, entry.name);
    if (entry.isDirectory()) copyDir(s, d);
    else fs.copyFileSync(s, d);
  }
}

function findMakeAppx() {
  if (process.env.MAKEAPPX && fs.existsSync(process.env.MAKEAPPX)) return process.env.MAKEAPPX;
  const roots = [
    path.join(process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'Windows Kits', '10', 'bin'),
    path.join(process.env['ProgramFiles'] || 'C:\\Program Files', 'Windows Kits', '10', 'bin'),
  ];
  for (const root of roots) {
    if (!fs.existsSync(root)) continue;
    const versions = fs.readdirSync(root).filter((d) => /^10\./.test(d)).sort().reverse();
    for (const ver of versions) {
      for (const arch of ['x64', 'x86']) {
        const exe = path.join(root, ver, arch, 'makeappx.exe');
        if (fs.existsSync(exe)) return exe;
      }
    }
  }
  return '';
}

function buildManifest() {
  const desc = '零界零信任 WebVPN 应用安全接入门户：统一登录、双因素认证、权限授权与内网 Web 应用反向代理，内置本地服务与系统托盘状态。';
  return `<?xml version="1.0" encoding="utf-8"?>
<Package
  xmlns="http://schemas.microsoft.com/appx/manifest/foundation/windows10"
  xmlns:uap="http://schemas.microsoft.com/appx/manifest/uap/windows10"
  xmlns:rescap="http://schemas.microsoft.com/appx/manifest/foundation/windows10/restrictedcapabilities"
  IgnorableNamespaces="uap rescap">

  <Identity Name="${xmlEscape(IDENTITY_NAME)}" Publisher="${xmlEscape(PUBLISHER)}" Version="${VERSION}" ProcessorArchitecture="x64" />

  <Properties>
    <DisplayName>${xmlEscape(DISPLAY_NAME)}</DisplayName>
    <PublisherDisplayName>${xmlEscape(PUBLISHER_DISPLAY_NAME)}</PublisherDisplayName>
    <Logo>Assets\\StoreLogo.png</Logo>
    <Description>${xmlEscape(desc)}</Description>
  </Properties>

  <Resources>
    <Resource Language="zh-CN" />
  </Resources>

  <Dependencies>
    <TargetDeviceFamily Name="Windows.Desktop" MinVersion="10.0.17763.0" MaxVersionTested="10.0.22621.0" />
  </Dependencies>

  <Applications>
    <Application Id="App" Executable="ztportal.exe" EntryPoint="Windows.FullTrustApplication">
      <uap:VisualElements
        DisplayName="${xmlEscape(DISPLAY_NAME)}"
        Description="${xmlEscape(desc)}"
        BackgroundColor="#0B1220"
        Square150x150Logo="Assets\\Square150x150Logo.png"
        Square44x44Logo="Assets\\Square44x44Logo.png">
        <uap:DefaultTile Wide310x150Logo="Assets\\Wide310x150Logo.png" Square310x310Logo="Assets\\Square310x310Logo.png" ShortName="零界WebVPN" />
        <uap:SplashScreen Image="Assets\\SplashScreen.png" BackgroundColor="#0B1220" />
      </uap:VisualElements>
    </Application>
  </Applications>

  <Capabilities>
    <rescap:Capability Name="runFullTrust" />
    <Capability Name="internetClient" />
  </Capabilities>
</Package>
`;
}

function makeAssets() {
  const assetsDir = path.join(LAYOUT, 'Assets');
  fs.mkdirSync(assetsDir, { recursive: true });
  const source = path.join(ROOT, 'src-tauri', 'icons', '128x128@2x.png');
  if (!fs.existsSync(source)) fail(`缺少图标源文件: ${source}`);
  const ps1 = path.join(__dirname, 'msix-assets.ps1');
  const r = spawnSync('powershell.exe', [
    '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', ps1,
    '-Source', source, '-OutDir', assetsDir,
  ], { encoding: 'utf8' });
  if (r.status !== 0) {
    warn(`图标生成失败，将回退使用现有图标：${(r.stderr || r.stdout || '').trim().slice(0, 300)}`);
    // 回退：至少保证清单引用的文件存在（尺寸可能不符，仅供本机试验）
    for (const name of ['StoreLogo.png', 'Square44x44Logo.png', 'Square150x150Logo.png', 'Square310x310Logo.png', 'Wide310x150Logo.png', 'SplashScreen.png']) {
      const target = path.join(assetsDir, name);
      if (!fs.existsSync(target)) fs.copyFileSync(source, target);
    }
  }
}

function main() {
  if (process.platform !== 'win32') fail('MSIX 打包仅支持 Windows');
  if (!fs.existsSync(path.join(GREEN_DIR, 'ztportal.exe'))) {
    fail(`未找到绿色版目录 ${GREEN_DIR}。请先执行：node scripts/build-portable.js（以及 build-desktop 的 release 构建）`);
  }

  // 说明：LAYOUT 按版本号命名并增量覆盖复制，不做递归删除（避免误删与安全策略拦截）；
  // 仅清理旧版可能遗留的带三元组后缀 sidecar（MSIX 内同一份二进制只保留 node-server.exe）
  fs.mkdirSync(LAYOUT, { recursive: true });
  for (const f of fs.readdirSync(LAYOUT)) {
    if (/^node-server-.*\.exe$/i.test(f)) fs.rmSync(path.join(LAYOUT, f), { force: true });
  }
  for (const entry of fs.readdirSync(GREEN_DIR, { withFileTypes: true })) {
    // 绿色版的启动脚本/说明不属于 MSIX 包体
    if (entry.isFile() && /\.(bat|txt)$/i.test(entry.name)) continue;
    const src = path.join(GREEN_DIR, entry.name);
    const dst = path.join(LAYOUT, entry.name);
    if (entry.isDirectory()) copyDir(src, dst);
    else fs.copyFileSync(src, dst);
  }
  log(`已复制绿色版运行时到 layout（版本 ${VERSION}）`);

  // 2) 图标与清单
  makeAssets();
  const manifest = buildManifest();
  fs.writeFileSync(path.join(LAYOUT, 'AppxManifest.xml'), manifest, 'utf8');
  log('已生成 AppxManifest.xml 与 Assets 图标');

  // 3) 调用 makeappx 打包（Windows SDK）
  const makeappx = findMakeAppx();
  const msixName = `ZeroBound-${PKG.version}-x64.msix`;
  const msixPath = path.join(OUT_ROOT, msixName);
  let packed = false;
  if (!SKIP_PACK && makeappx) {
    log(`调用 makeappx 打包：${makeappx}`);
    const r = spawnSync(makeappx, ['pack', '/d', LAYOUT, '/p', msixPath, '/o'], { encoding: 'utf8' });
    if (r.status === 0 && fs.existsSync(msixPath)) {
      packed = true;
      log(`已生成 MSIX 包: ${msixPath}（${(fs.statSync(msixPath).size / 1024 / 1024).toFixed(1)} MB）`);
    } else {
      warn(`makeappx 打包失败（layout 仍可用于检查）：\n${(r.stdout || '').trim()}\n${(r.stderr || '').trim()}`);
    }
  } else if (!SKIP_PACK) {
    warn('未找到 makeappx.exe（Windows 10 SDK 工具），已生成 layout 与清单，跳过 .msix 打包。');
    warn('安装 Windows SDK 或设置环境变量 MAKEAPPX 指向 makeappx.exe 后重跑本脚本即可。');
  }

  // 4) 提交说明
  const readme = [
    '零界零信任WebVPN · MSIX 商店包提交说明',
    '==============================================',
    '',
    `构建时间：${new Date().toLocaleString('zh-CN', { hour12: false })}`,
    `应用版本：${PKG.version}（MSIX 四段版本 ${VERSION}）`,
    '',
    '一、当前清单身份参数',
    `  Identity Name : ${IDENTITY_NAME}`,
    `  Publisher     : ${PUBLISHER}`,
    `  显示名称      : ${DISPLAY_NAME}`,
    '  以上必须与 Partner Center 中「应用 → 产品标识」完全一致：',
    '    Package/Identity/Name、Package/Identity/Publisher、Package/DisplayName。',
    '',
    '二、提交步骤',
    '  1. 在 Partner Center 预留应用名称，记下产品标识（Identity Name / Publisher）；',
    '  2. 在项目根目录创建 msix.identity.json（格式见 msix.identity.example.json）填入：',
    '       { "identityName": "' + IDENTITY_NAME + '", "publisher": "' + PUBLISHER + '",',
    '         "publisherDisplayName": "你的发布者显示名", "displayName": "零界零信任WebVPN",',
    '         "version": "' + VERSION + '" }',
    '     保存后执行 npm run build:msix（也可继续用命令行参数 --identity-name/--publisher 等，命令行优先）；',
    '  3. 在 Partner Center 新建提交：选择「MSIX 或 Appx 包」→ 上传 dist-msix/' + msixName + '；',
    '     （无需自购代码签名证书，微软认证后免费重签；本机侧载测试才需要测试证书签名）',
    '  4. 填写隐私政策 URL、截图、年龄分级（IARC，无用户生成内容）、加密使用与数据收集说明；',
    '  5. 在「认证说明」写清：单机自托管演示版、默认测试账号 admin / Admin@123456、',
    '     无需访问内网即可体验，SMTP 与代理目标均可留空；',
    '  6. 提交认证（通常 1–3 个工作日）。',
    '',
    '三、绿色免安装版本',
    '  商店包之外，项目同时产出绿色版（无需安装、下载即运行）：',
    `    dist-portable/零界零信任WebVPN-v${PKG.version}-win-x64-green/  （目录）`,
    `    dist-portable/零界零信任WebVPN-v${PKG.version}-win-x64-green.zip  （压缩包）`,
    `    dist-portable/零界零信任WebVPN-v${PKG.version}-win-x64-单文件.exe （单文件自解压）`,
    '  桌面客户端右下角托盘图标显示运行状态与监听地址，关闭窗口最小化到托盘，托盘菜单可退出。',
    '',
    '四、注意事项',
    '  - 绿色版/未签名包用于直接分发时会触发 SmartScreen 未知发布者提示，商店渠道不受影响；',
    '  - 如需从本机直接安装 .msix 测试，需用测试证书签名（New-SelfSignedCertificate + signtool）；',
    '  - 桌面版首次启动默认仅监听 127.0.0.1:18080；可在「系统设置 → 服务访问」修改端口与绑定 IP。',
    '',
  ].join('\r\n');
  fs.writeFileSync(path.join(OUT_ROOT, 'README-提交说明.txt'), readme, 'utf8');

  if (IS_DEFAULT_IDENTITY) {
    warn('当前使用占位身份参数（ZeroBound.DevPortal / CN=ZeroBoundDev），不能直接提交商店；');
    warn('请从 Partner Center 复制真实 Identity Name 与 Publisher 后重跑本脚本。');
  }
  if (!packed) {
    log(`layout 已就绪: ${LAYOUT}`);
    process.exitCode = 0;
  }
  log('完成 ✔');
}

try { main(); } catch (e) { fail(e.message || String(e)); }
