/**
 * 单文件绿色版打包：把整个绿色目录做成一个"双击即运行"的自解压 EXE
 * ------------------------------------------------------------------
 * 产物结构：[SFX stub exe][ZIP 数据][32B marker]（marker 在文件末尾）
 *   双击 exe → stub 读取尾部 ZIP → 用系统 tar.exe 解压到
 *   %LOCALAPPDATA%\ZeroboundPortable → 启动 ztportal.exe（首次稍慢，之后秒开）。
 *
 * 步骤：
 *   1) 用 7zip-bin 自带的 7za.exe 压缩绿色目录为 7z? 不——用标准 ZIP（tar 可解）；
 *   2) 读取编译好的 sfx-launcher.exe（scripts/sfx-launcher.rs 编译产物）；
 *   3) 追加 32 字节 marker（魔数 + zip 长度/偏移）与 ZIP 数据；
 *   4) 输出中文名 exe。
 *
 * 前置：
 *   - node scripts/build-portable.js --no-zip        生成绿色目录
 *   - rustc -O --edition 2021 -o sfx-launcher.exe sfx-launcher.rs   生成 stub
 * 用法：node scripts/build-portable-exe.js
 */
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const sevenZipBin = require('7zip-bin');

const ROOT = path.resolve(__dirname, '..');
const SCRIPTS = __dirname;
const VERSION = require('../package.json').version;
const GREEN_DIR = path.join(ROOT, 'dist-portable', `零界零信任WebVPN-v${VERSION}-win-x64-green`);
const STUB = path.join(SCRIPTS, 'sfx-launcher.exe');
const STUB_SRC = path.join(SCRIPTS, 'sfx-launcher.rs');
const OUT = path.join(ROOT, 'dist-portable', `零界零信任WebVPN-v${VERSION}-win-x64-单文件.exe`);
const TMP_ZIP = path.join(ROOT, 'dist-portable', `.payload-${VERSION}.zip`);
const MAGIC = Buffer.from('ZTPORTAL', 'ascii');

function log(m) { console.log('[sfx]', m); }
function fail(m) { console.error('[sfx] 失败:', m); process.exit(1); }

/** 确保 stub 已编译；缺失时尝试用 rustc 现场编译 */
function ensureStub() {
  if (fs.existsSync(STUB)) return;
  log('未找到 sfx-launcher.exe，尝试编译 ...');
  const rustc = path.join(process.env.USERPROFILE || 'C:\\Users\\kavin', '.cargo', 'bin', 'rustc.exe');
  const exe = fs.existsSync(rustc) ? rustc : 'rustc.exe';
  const r = spawnSync(exe, ['-O', '--edition', '2021', '-o', STUB, STUB_SRC], { cwd: SCRIPTS, encoding: 'utf8' });
  if (r.status !== 0 || !fs.existsSync(STUB)) {
    fail(`编译 SFX stub 失败：${(r.stderr || r.stdout || '').trim().slice(0, 400)}`);
  }
  log('SFX stub 编译完成');
}

function main() {
  if (process.platform !== 'win32') fail('单文件 EXE 打包仅支持 Windows');
  if (!fs.existsSync(GREEN_DIR)) fail(`未找到绿色目录 ${GREEN_DIR}，请先运行 node scripts/build-portable.js --no-zip`);
  ensureStub();

  // 1) 用 7za 压缩绿色目录为 ZIP（tar.exe 可解）
  log('压缩绿色目录为 ZIP ...');
  if (fs.existsSync(TMP_ZIP)) fs.rmSync(TMP_ZIP, { force: true });
  const r = spawnSync(sevenZipBin.path7za, ['a', '-tzip', '-mx=9', TMP_ZIP, path.join(GREEN_DIR, '*')],
    { cwd: GREEN_DIR, encoding: 'utf8', timeout: 600000, maxBuffer: 20 * 1024 * 1024 });
  if (r.status !== 0 || !fs.existsSync(TMP_ZIP)) {
    fail(`7za 压缩失败：${(r.stderr || r.stdout || '').trim().slice(0, 400)}`);
  }
  const zipSize = fs.statSync(TMP_ZIP).size;
  log(`ZIP 生成：${(zipSize / 1024 / 1024).toFixed(1)} MB`);

  // 2) 拼接 stub + marker + zip
  log('拼接自解压 EXE ...');
  const stub = fs.readFileSync(STUB);
  const zipData = fs.readFileSync(TMP_ZIP);
  // 结构：[stub][zip][marker]，marker 必须位于文件末尾（Rust 端从尾部读取）
  const zipOff = stub.length;
  const marker = Buffer.alloc(32);
  MAGIC.copy(marker, 0);
  marker.writeBigUInt64LE(BigInt(zipData.length), 8);
  marker.writeBigUInt64LE(BigInt(zipOff), 16);
  // 24..31 写入版本 ASCII（最多 7 字节 + 结尾 0），用于 stub 构造独立解压目录
  marker.write(VERSION.slice(0, 7), 24);

  const out = Buffer.concat([stub, zipData, marker]);
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  if (fs.existsSync(OUT)) fs.rmSync(OUT, { force: true });
  fs.writeFileSync(OUT, out);
  fs.rmSync(TMP_ZIP, { force: true });

  log(`完成 ✔ 单文件 EXE: ${OUT} (${(out.length / 1024 / 1024).toFixed(1)} MB)`);
  log('双击该 exe 即可运行；首次会解压到本地目录，之后秒开。');
}

try { main(); } catch (e) { fail(e.stack || e.message || String(e)); }
