/**
 * Android 客户端（远程服务端地址 + WebView 壳）构建脚本
 * ------------------------------------------------------------------
 * 产物：dist-android/ZeroBound-Android-<版本>.apk
 *   - 版本号读取根 package.json（versionName），versionCode = major*10000+minor*100+patch
 *   - 纯 Java + Android 平台 API，无 AndroidX / 第三方依赖
 *   - 发布签名：android/keystore.properties + JKS（均 gitignore，不入库）；
 *     缺失时由 Gradle 自动回退调试签名（仅适合内部测试）
 *
 * 工具链定位顺序：
 *   JDK    ：JAVA_HOME → ~/.workbuddy/binaries/jdk/* → 常见安装目录
 *   SDK    ：ANDROID_HOME / ANDROID_SDK_ROOT → ~/.workbuddy/binaries/android-sdk → 常见默认目录
 *   Gradle ：android/gradlew.bat（优先）→ PATH 中的 gradle
 *
 * 用法：node scripts/build-android.js [--offline]
 */
'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..');
const ANDROID_DIR = path.join(ROOT, 'android');
const VERSION = require('../package.json').version;
const PACKAGE_NAME = 'cn.qiaoyukeji.zerobound';
const MIN_SDK = '26';
const TARGET_SDK = '34';
const ALLOWED_PERMISSIONS = [
  'android.permission.INTERNET',
  'android.permission.ACCESS_NETWORK_STATE',
  // 仅 Android 9 及以下下载文件时按需申请（maxSdkVersion=28）；READ 由 aapt2 随 WRITE 自动隐含
  'android.permission.WRITE_EXTERNAL_STORAGE',
  'android.permission.READ_EXTERNAL_STORAGE',
];
const LEGACY_STORAGE_PERMISSIONS = [
  'android.permission.WRITE_EXTERNAL_STORAGE',
  'android.permission.READ_EXTERNAL_STORAGE',
];
const REQUIRED_ENTRIES = [
  'AndroidManifest.xml',
  'classes.dex',
  'assets/setup.html',
  'assets/error.html',
];
const OUT_ROOT = path.join(ROOT, 'dist-android');
const OUT_APK = path.join(OUT_ROOT, `ZeroBound-Android-${VERSION}.apk`);
const OFFLINE = process.argv.includes('--offline');

function log(m) { console.log('[android]', m); }
function fail(m) { console.error('[android] 失败:', m); process.exit(1); }

function firstExisting(candidates) {
  for (const p of candidates) {
    if (p && fs.existsSync(p)) return p;
  }
  return '';
}

function findJdk() {
  const home = os.homedir();
  const candidates = [];
  if (process.env.JAVA_HOME) candidates.push(process.env.JAVA_HOME);
  const jdkBase = path.join(home, '.workbuddy', 'binaries', 'jdk');
  if (fs.existsSync(jdkBase)) {
    for (const name of fs.readdirSync(jdkBase)) candidates.push(path.join(jdkBase, name));
  }
  candidates.push(
    'C:/Program Files/Java/jdk-17',
    'C:/Program Files/Eclipse Adoptium/jdk-17',
    'C:/Program Files/Microsoft/jdk-17',
  );
  const exe = process.platform === 'win32' ? 'java.exe' : 'java';
  for (const dir of candidates) {
    if (dir && fs.existsSync(path.join(dir, 'bin', exe))) return dir;
  }
  return '';
}

function findSdk() {
  const home = os.homedir();
  const candidates = [
    process.env.ANDROID_HOME,
    process.env.ANDROID_SDK_ROOT,
    path.join(home, '.workbuddy', 'binaries', 'android-sdk'),
    path.join(home, 'AppData', 'Local', 'Android', 'Sdk'),
    path.join(home, 'Android', 'Sdk'),
    'C:/Android/Sdk',
  ];
  for (const dir of candidates) {
    if (dir && fs.existsSync(path.join(dir, 'platforms')) && fs.existsSync(path.join(dir, 'build-tools'))) {
      return dir;
    }
  }
  return '';
}

function findBuildTool(sdkDir, name) {
  const base = path.join(sdkDir, 'build-tools');
  const versions = fs.readdirSync(base).filter((v) => /^\d+\./.test(v)).sort((a, b) => {
    const pa = a.split('.').map(Number);
    const pb = b.split('.').map(Number);
    for (let i = 0; i < 3; i++) {
      if ((pa[i] || 0) !== (pb[i] || 0)) return (pb[i] || 0) - (pa[i] || 0);
    }
    return 0;
  });
  for (const v of versions) {
    const file = path.join(base, v, name);
    if (fs.existsSync(file)) return file;
  }
  return '';
}

function findCachedGradle() {
  // 优先使用本机已缓存的 Gradle 发行版（离线可用），避免 wrapper 重新下载
  const dists = path.join(os.homedir(), '.gradle', 'wrapper', 'dists');
  if (!fs.existsSync(dists)) return '';
  const binName = process.platform === 'win32' ? 'gradle.bat' : 'gradle';
  const distNames = fs.readdirSync(dists).filter((n) => /^gradle-\d/.test(n)).sort().reverse();
  for (const dist of distNames) {
    const distDir = path.join(dists, dist);
    for (const hash of fs.readdirSync(distDir)) {
      const hashDir = path.join(distDir, hash);
      if (!fs.statSync(hashDir).isDirectory()) continue;
      for (const ver of fs.readdirSync(hashDir)) {
        const bat = path.join(hashDir, ver, 'bin', binName);
        if (fs.existsSync(bat)) return bat;
      }
    }
  }
  return '';
}

function run(command, args, options = {}) {
  const res = spawnSync(command, args, {
    cwd: options.cwd || ROOT,
    env: options.env || process.env,
    encoding: 'utf8',
    timeout: options.timeout || 600000,
    windowsHide: true,
  });
  if (res.error) return { ok: false, status: -1, out: '', err: String(res.error.message || res.error) };
  const out = `${res.stdout || ''}${res.stderr || ''}`;
  return { ok: res.status === 0, status: res.status, out, err: res.stderr || '' };
}

function main() {
  if (!fs.existsSync(path.join(ANDROID_DIR, 'app', 'build.gradle.kts'))) {
    fail(`未找到 Android 工程：${ANDROID_DIR}`);
  }

  const jdk = findJdk();
  if (!jdk) fail('未找到 JDK 17。请安装 JDK 17 并设置 JAVA_HOME，或放到 ~/.workbuddy/binaries/jdk/ 下');
  const sdk = findSdk();
  if (!sdk) fail('未找到 Android SDK。请安装 Android SDK（platforms + build-tools）并设置 ANDROID_HOME');

  const env = { ...process.env };
  env.JAVA_HOME = jdk;
  env.ANDROID_HOME = sdk;
  env.ANDROID_SDK_ROOT = sdk;
  const jdkBin = path.join(jdk, 'bin');
  env.PATH = `${jdkBin}${path.delimiter}${env.PATH || ''}`;

  log(`构建 零界零信任WebVPN Android v${VERSION}`);
  log(`JDK: ${jdk}`);
  log(`SDK: ${sdk}`);

  if (!fs.existsSync(path.join(ANDROID_DIR, 'keystore.properties'))) {
    log('提示：未配置 android/keystore.properties，发布包将使用调试签名（仅适合内部测试；正式分发请先生成本地签名密钥，见 docs/ANDROID.md）');
  }

  const cachedGradle = findCachedGradle();
  const wrapper = path.join(ANDROID_DIR, process.platform === 'win32' ? 'gradlew.bat' : 'gradlew');
  const gradleArgs = ['--no-daemon', '--console=plain'];
  if (OFFLINE) gradleArgs.push('--offline');
  gradleArgs.push('assembleRelease');

  // 通过 shell 执行 .bat / 命令（cmd 不识别 Node 对引号的转义），命令中仅含 ASCII 工具路径
  let gradleCommand;
  if (cachedGradle) {
    log(`Gradle: ${cachedGradle}`);
    gradleCommand = `"${cachedGradle}" ${gradleArgs.join(' ')}`;
  } else if (fs.existsSync(wrapper)) {
    log('Gradle: gradlew（wrapper）');
    gradleCommand = `"${wrapper}" ${gradleArgs.join(' ')}`;
  } else {
    log('Gradle: PATH 中的 gradle');
    gradleCommand = `gradle ${gradleArgs.join(' ')}`;
  }

  const build = spawnSync(gradleCommand, [], {
    shell: true,
    cwd: ANDROID_DIR,
    env,
    stdio: 'inherit',
    timeout: 900000,
    windowsHide: true,
  });
  if (build.error) fail(`Gradle 启动失败：${build.error.message || build.error}`);
  if (build.status !== 0) fail(`Gradle 构建失败（退出码 ${build.status}）`);

  const builtApk = path.join(ANDROID_DIR, 'app', 'build', 'outputs', 'apk', 'release', 'app-release.apk');
  if (!fs.existsSync(builtApk)) fail(`未找到构建产物：${builtApk}`);

  fs.mkdirSync(OUT_ROOT, { recursive: true });
  fs.copyFileSync(builtApk, OUT_APK);
  log(`已输出 APK：${path.relative(ROOT, OUT_APK)}（${(fs.statSync(OUT_APK).size / 1024).toFixed(1)} KB）`);

  verify(sdk, jdk, env);
  log('构建与校验完成');
}

function verify(sdk, jdk, env) {
  const aapt2 = findBuildTool(sdk, process.platform === 'win32' ? 'aapt2.exe' : 'aapt2');
  if (!aapt2) fail('未找到 Android SDK build-tools 中的 aapt2');

  // 1) 清单：包名 / 版本 / SDK / 权限 / 非调试
  const badgingRes = run(aapt2, ['dump', 'badging', OUT_APK], { env });
  if (!badgingRes.ok) fail(`aapt2 dump badging 失败：${badgingRes.out}`);
  const badging = badgingRes.out;
  const pkgMatch = badging.match(/package: name='([^']+)' versionCode='(\d+)' versionName='([^']+)'/);
  if (!pkgMatch) fail('无法解析 APK 包信息');
  const [, pkgName, versionCode, versionName] = pkgMatch;
  if (pkgName !== PACKAGE_NAME) fail(`包名不符：${pkgName}（期望 ${PACKAGE_NAME}）`);
  if (versionName !== VERSION) fail(`versionName 不符：${versionName}（期望 ${VERSION}）`);
  if (!badging.includes(`sdkVersion:'${MIN_SDK}'`)) fail(`minSdk 不符（期望 ${MIN_SDK}）`);
  if (!badging.includes(`targetSdkVersion:'${TARGET_SDK}'`)) fail(`targetSdk 不符（期望 ${TARGET_SDK}）`);
  if (/application-debuggable/.test(badging)) fail('发布包不应为 debuggable');

  const permLines = [...badging.matchAll(/^uses-permission: name='([^']+)'(.*)$/gm)]
    .map((m) => ({ name: m[1], rest: m[2] || '' }));
  const perms = permLines.map((p) => p.name);
  const unexpected = perms.filter((p) => !ALLOWED_PERMISSIONS.includes(p));
  if (unexpected.length) fail(`存在未预期权限：${unexpected.join(', ')}`);
  for (const legacy of LEGACY_STORAGE_PERMISSIONS) {
    const line = permLines.find((p) => p.name === legacy);
    if (line && !/maxSdkVersion='28'/.test(line.rest)) fail(`${legacy} 必须限制 maxSdkVersion='28'`);
  }

  // 2) 清单属性：allowBackup=false
  const xmltreeRes = run(aapt2, ['dump', 'xmltree', '--file', 'AndroidManifest.xml', OUT_APK], { env });
  if (!xmltreeRes.ok) fail(`aapt2 dump xmltree 失败：${xmltreeRes.out}`);
  if (!/allowBackup\([^)]*\)=false/.test(xmltreeRes.out)) fail('AndroidManifest 未设置 allowBackup=false');

  // 3) 关键资源 / 资产
  const apkBuf = fs.readFileSync(OUT_APK);
  for (const entry of REQUIRED_ENTRIES) {
    if (!apkBuf.includes(Buffer.from(entry, 'utf8'))) fail(`APK 缺少必需条目：${entry}`);
  }

  // 4) 签名校验（直接调用 apksigner.jar，避免 .bat 编码问题）
  const apksignerJar = path.join(path.dirname(aapt2), 'lib', 'apksigner.jar');
  if (!fs.existsSync(apksignerJar)) fail(`未找到 apksigner.jar：${apksignerJar}`);
  const javaExe = path.join(jdk, 'bin', process.platform === 'win32' ? 'java.exe' : 'java');
  const signRes = run(javaExe, ['-jar', apksignerJar, 'verify', '--verbose', '--print-certs', OUT_APK], { env });
  if (!signRes.ok) fail(`APK 签名校验失败：${signRes.out}`);
  const dn = (signRes.out.match(/Signer #1 certificate DN: (.+)/) || [])[1] || '(未知)';
  const sha256 = (signRes.out.match(/Signer #1 certificate SHA-256 digest: ([0-9a-f]+)/) || [])[1] || '(未知)';
  const v2 = /Verified using v2 scheme \(APK Signature Scheme v2\): true/.test(signRes.out);

  log(`包名 ${pkgName} · versionName ${versionName} · versionCode ${versionCode} · minSdk ${MIN_SDK} · targetSdk ${TARGET_SDK}`);
  log(`权限 ${perms.join(', ')}`);
  log(`签名 ${dn}（v2=${v2}，SHA-256 ${sha256.slice(0, 16)}…）`);
  log('校验通过：清单 / 权限 / allowBackup / 资产 / 签名');
}

main();
