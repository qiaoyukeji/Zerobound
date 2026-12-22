'use strict';
/**
 * 回归测试：纯 JS QR 编码器（server/src/qrcode.js）
 * 不依赖第三方解码库，通过 QR 规范结构校验 + 已知矩阵哈希防止再次退化：
 *   1) 三个寻像图形、定位（时序）图案、暗模块位置符合规范
 *   2) 格式信息两处副本一致且 BCH(15,5) 校验通过，纠错级别为 M
 *   3) 版本 ≥ 7 时版本信息 BCH(18,6) 校验通过且与尺寸对应
 *   4) 固定输入（HELLO WORLD / otpauth URI）的模块矩阵 SHA-256 与已用 jsQR 解码验证过的基准一致
 *   5) SVG 输出包含完整白边静区、尺寸正确
 *   6) 超长内容抛出明确错误
 * 运行：cd server && node tests/qrcode-test.js
 */
const crypto = require('node:crypto');
const { encode, svg } = require('../src/qrcode');

const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok: Boolean(ok) });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
}
const matrixText = (m) => m.map((row) => row.map((v) => (v ? '1' : '0')).join('')).join('\n');
const sha = (m) => crypto.createHash('sha256').update(matrixText(m)).digest('hex');

// 黄金基准：以下两个矩阵已用独立解码器 jsQR 实际扫码验证，可还原出原始文本
const GOLDEN = {
  'HELLO WORLD': {
    size: 21, version: 1,
    sha: '1e387bd8b7a170bfa73b461bab560d96940b4421c42ed9c4d787a62c0a0166fa',
  },
  'otpauth://totp/ZeroBound:admin?secret=JBSWY3DPEHPK3PXP&issuer=ZeroBound': {
    size: 37, version: 5,
    sha: 'dd273db4f9027f1da0c408917e2796534641267538760757a01b518d8424d8de',
  },
};

function readFormatBits(m) {
  const n = m.length;
  let a = 0;
  let b = 0;
  for (let i = 0; i < 6; i += 1) if (m[i][8]) a |= 1 << i;
  if (m[7][8]) a |= 1 << 6;
  if (m[8][8]) a |= 1 << 7;
  if (m[8][7]) a |= 1 << 8;
  for (let i = 9; i < 15; i += 1) if (m[8][14 - i]) a |= 1 << i;
  for (let i = 0; i < 8; i += 1) if (m[8][n - 1 - i]) b |= 1 << i;
  for (let i = 8; i < 15; i += 1) if (m[n - 15 + i][8]) b |= 1 << i;
  return { a, b };
}

/** 解析格式信息：返回 { valid, eclBits, mask } */
function decodeFormat(bits) {
  let v = bits ^ 0x5412;
  for (let i = 14; i >= 10; i -= 1) {
    if ((v >>> i) & 1) v ^= 0x537 << (i - 10);
  }
  const payload = (bits ^ 0x5412) >>> 10;
  return { valid: v === 0, eclBits: (payload >>> 3) & 3, mask: payload & 7 };
}

/** 读取版本信息（仅版本 ≥ 7）：返回 { bits, valid, version } */
function readVersionInfo(m) {
  const n = m.length;
  let bits = 0;
  let bitsMirror = 0;
  for (let i = 0; i < 18; i += 1) {
    const a = n - 11 + (i % 3);
    const b = Math.floor(i / 3);
    if (m[b][a]) bits |= 1 << i;
    if (m[a][b]) bitsMirror |= 1 << i;
  }
  let v = bits;
  for (let i = 17; i >= 12; i -= 1) {
    if ((v >>> i) & 1) v ^= 0x1f25 << (i - 12);
  }
  return { bits, bitsMirror, valid: v === 0, version: bits >>> 12 };
}

/** 按 QR 规范校验矩阵静态结构（不依赖具体数据内容） */
function inspect(m) {
  const n = m.length;
  const issues = [];
  if ((n - 17) % 4 !== 0) issues.push(`尺寸 ${n} 不是 4*ver+17`);
  const ver = (n - 17) / 4;

  // 三个 7×7 寻像图形：外圈深、次圈白、中心 3×3 深
  for (const [cx, cy] of [[3, 3], [n - 4, 3], [3, n - 4]]) {
    for (let dy = -3; dy <= 3; dy += 1) {
      for (let dx = -3; dx <= 3; dx += 1) {
        const expectDark = Math.max(Math.abs(dx), Math.abs(dy)) !== 2;
        if (m[cy + dy][cx + dx] !== expectDark) {
          issues.push(`寻像图形 (${cx},${cy}) 偏差 dx=${dx} dy=${dy}`);
        }
      }
    }
  }
  // 定位（时序）图案：第 6 行 / 第 6 列（避开寻像图形区域）黑白交替，偶数为深
  for (let i = 8; i <= n - 9; i += 1) {
    if (m[6][i] !== (i % 2 === 0)) issues.push(`第 6 行定位图案偏差 i=${i}`);
    if (m[i][6] !== (i % 2 === 0)) issues.push(`第 6 列定位图案偏差 i=${i}`);
  }
  // 暗模块：固定为深色 (8, n-8)
  if (m[n - 8][8] !== true) issues.push('固定暗模块位置不是深色');

  // 格式信息：两处副本一致、BCH 合法
  const fmt = readFormatBits(m);
  const fmtDecoded = decodeFormat(fmt.a);
  if (fmt.a !== fmt.b) issues.push(`格式信息两处副本不一致 a=${fmt.a} b=${fmt.b}`);
  if (!fmtDecoded.valid) issues.push(`格式信息 BCH 校验失败 bits=${fmt.a}`);

  // 版本信息（版本 ≥ 7）
  let verInfo = null;
  if (ver >= 7) {
    verInfo = readVersionInfo(m);
    if (!verInfo.valid) issues.push('版本信息 BCH 校验失败');
    if (verInfo.version !== ver) issues.push(`版本信息 ${verInfo.version} 与尺寸推算版本 ${ver} 不一致`);
    if (verInfo.bits !== verInfo.bitsMirror) issues.push('版本信息两处副本不一致');
  }
  return { size: n, version: ver, format: fmtDecoded, issues };
}

// ---------- 1) 黄金矩阵 ----------
for (const [text, golden] of Object.entries(GOLDEN)) {
  const qr = encode(text);
  const actual = sha(qr.modules);
  check(`矩阵基准一致：${text.slice(0, 28)}${text.length > 28 ? '…' : ''}`,
    qr.size === golden.size && qr.version === golden.version && actual === golden.sha,
    `size=${qr.size} version=${qr.version} sha=${actual.slice(0, 16)}…`);
}

// ---------- 2) 结构规范校验（覆盖不同纠错容量与版本区间） ----------
const samples = [
  'A',
  'HELLO WORLD',
  'https://www.example.com/',
  'otpauth://totp/ZeroBound:admin?secret=JBSWY3DPEHPK3PXP&issuer=ZeroBound',
  '中文测试：零界零信任 WebVPN 双因素认证绑定二维码',
  'x'.repeat(120),
  'y'.repeat(260),
  'z'.repeat(500),
  `${'长文本'.repeat(80)}`,
];
for (const text of samples) {
  const qr = encode(text);
  const info = inspect(qr.modules);
  const label = text.length > 20 ? `${text.slice(0, 12)}…(${text.length})` : text;
  check(`结构符合 QR 规范：${label}（v${info.version}, ${info.size}×${info.size}）`,
    info.issues.length === 0 && info.format.eclBits === 0 && info.format.mask >= 0 && info.format.mask <= 7,
    info.issues.slice(0, 2).join('; ') || `mask=${info.format.mask}`);
}

// 版本 ≥ 7 的长内容确实触发版本信息写入
const longQr = encode('z'.repeat(500));
check('长内容自动选择版本 ≥ 7', longQr.version >= 7, `version=${longQr.version}`);

// 不同容量输入的尺寸随版本递增
const sizes = ['A', 'x'.repeat(60), 'x'.repeat(300), 'x'.repeat(700)].map((t) => encode(t).size);
check('数据越多二维码尺寸不减小',
  sizes.every((s, i) => i === 0 || s >= sizes[i - 1]) && sizes[sizes.length - 1] > sizes[0],
  `sizes=${sizes.join(',')}`);

// ---------- 3) SVG 输出 ----------
const uri = Object.keys(GOLDEN)[1];
const qrUri = encode(uri);
const svgOut = svg(uri);
check('svg 输出为合法 SVG 字符串', svgOut.startsWith('<svg ') && svgOut.includes('</svg>'));
check('svg() 与 encode().toSvg() 输出一致', svgOut === qrUri.toSvg());
const dim = (qrUri.size + 8) * 5;
check('svg 尺寸包含 4 模块白边静区', svgOut.includes(`width="${dim}"`) && svgOut.includes(`height="${dim}"`),
  `expect=${dim}`);

const coords = [...svgOut.matchAll(/M(\d+),(\d+)h5v5h-5z/g)].map((mm) => [Number(mm[1]), Number(mm[2])]);
const expectedDark = qrUri.modules.flat().filter(Boolean).length;
const minCoord = Math.min(...coords.flat());
const maxCoord = Math.max(...coords.flat());
check('svg 深色模块数量与矩阵一致', coords.length === expectedDark, `${coords.length}/${expectedDark}`);
check('svg 全部模块位于白边静区内部',
  minCoord >= 4 * 5 && maxCoord <= dim - 4 * 5,
  `min=${minCoord} max=${maxCoord} dim=${dim}`);
check('svg 使用白底深色前景', svgOut.includes('fill="#ffffff"') && svgOut.includes('fill="#1f2937"'));

// ---------- 4) 异常输入 ----------
let threw = false;
try { encode('a'.repeat(5000)); } catch (err) { threw = /过长/.test(String(err && err.message)); }
check('超长内容抛出明确错误', threw);

const passed = results.filter((x) => x.ok).length;
console.log(`\n结果：${passed}/${results.length} 通过`);
process.exit(passed === results.length ? 0 : 1);
