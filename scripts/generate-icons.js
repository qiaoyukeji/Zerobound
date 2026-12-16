/**
 * 生成 Tauri 应用图标（零依赖）
 * 绘制：靛蓝圆角底 + 白色盾牌 + 中心枢纽与三条接入链路
 * 语义：盾牌象征零信任守护访问边界，枢纽象征应用统一接入（品牌「零界 / Zerobound」）
 * 采用 4x 超采样抗锯齿，输出 PNG 多尺寸与 Windows ICO（内嵌 PNG）。
 */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');

const OUT = path.resolve(__dirname, '..', 'src-tauri', 'icons');
fs.mkdirSync(OUT, { recursive: true });

// ---------- 颜色 ----------
const BRAND_TOP = [91, 127, 212];
const BRAND_BOTTOM = [52, 80, 156];
const WHITE = [255, 255, 255];
const TEAL = [47, 143, 131];
const TEAL_LIGHT = [203, 233, 228];
const SS = 4; // 超采样倍率

function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
function lerp(a, b, t) { return a + (b - a) * t; }

// 圆角矩形内部判定（归一化坐标 0..1）
function inRoundRect(x, y, r) {
  const cx = clamp(x, r, 1 - r);
  const cy = clamp(y, r, 1 - r);
  const dx = x - cx, dy = y - cy;
  return dx * dx + dy * dy <= r * r || (x >= r && x <= 1 - r && y >= 0 && y <= 1);
}

// 盾牌形状判定：hw=半宽, ty/by=上下边界
function inShield(x, y, hw, ty, by) {
  if (y < ty || y > by) return false;
  const t = (y - ty) / (by - ty);
  let w;
  if (t < 0.62) {
    w = hw;
    // 顶部两角轻微圆化
    if (t < 0.08) w *= 0.86 + 0.14 * (t / 0.08);
  } else {
    const k = (t - 0.62) / 0.38;
    w = hw * Math.pow(1 - k, 0.62);
  }
  return Math.abs(x - 0.5) <= w;
}

// 点到线段距离
function distToSeg(px, py, ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay;
  const l2 = dx * dx + dy * dy;
  let t = l2 ? ((px - ax) * dx + (py - ay) * dy) / l2 : 0;
  t = clamp(t, 0, 1);
  const qx = ax + t * dx, qy = ay + t * dy;
  return Math.hypot(px - qx, py - qy);
}
// 枢纽三条接入链路：上 / 左下 / 右下（端点位于盾牌内部）
function inHub(x, y) {
  const w = 0.022;
  const up = distToSeg(x, y, 0.5, 0.53, 0.5, 0.395) < w;
  const left = distToSeg(x, y, 0.5, 0.53, 0.425, 0.625) < w;
  const right = distToSeg(x, y, 0.5, 0.53, 0.575, 0.625) < w;
  return up || left || right;
}
// 枢纽节点圆：中心 + 三个端点（半径按归一化坐标）
function inHubNode(x, y) {
  const nodes = [[0.5, 0.53, 0.052], [0.5, 0.385, 0.03], [0.417, 0.635, 0.03], [0.583, 0.635, 0.03]];
  return nodes.some(([cx, cy, r]) => (x - cx) ** 2 + (y - cy) ** 2 <= r * r);
}

// 单个子采样点颜色
function sampleColor(nx, ny) {
  if (!inRoundRect(nx, ny, 0.22)) return [0, 0, 0, 0];
  // 背景纵向渐变
  const t = clamp(ny, 0, 1);
  let c = [
    lerp(BRAND_TOP[0], BRAND_BOTTOM[0], t),
    lerp(BRAND_TOP[1], BRAND_BOTTOM[1], t),
    lerp(BRAND_TOP[2], BRAND_BOTTOM[2], t),
  ];
  // 盾牌：白色填充，内部绘制枢纽
  if (inShield(nx, ny, 0.205, 0.255, 0.77)) {
    c = WHITE;
    if (inHub(nx, ny)) c = BRAND_BOTTOM;      // 接入链路
    if (inHubNode(nx, ny)) {
      const center = (nx - 0.5) ** 2 + (ny - 0.53) ** 2 <= 0.052 ** 2;
      c = center ? [BRAND_BOTTOM[0], BRAND_BOTTOM[1], BRAND_BOTTOM[2], 255] : TEAL;
      if (center) {
        // 中心枢纽：外白环 + 青碧内核
        if ((nx - 0.5) ** 2 + (ny - 0.53) ** 2 <= 0.052 ** 2) c = WHITE;
        if ((nx - 0.5) ** 2 + (ny - 0.53) ** 2 <= 0.024 ** 2) c = TEAL;
      } else {
        c = TEAL_LIGHT;
      }
    }
  }
  return [c[0], c[1], c[2], 255];
}

function render(size) {
  const rowBytes = size * 4;
  const raw = Buffer.alloc((rowBytes + 1) * size);
  for (let y = 0; y < size; y++) {
    const rowStart = y * (rowBytes + 1);
    raw[rowStart] = 0; // filter: none
    for (let x = 0; x < size; x++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (let sy = 0; sy < SS; sy++) {
        for (let sx = 0; sx < SS; sx++) {
          const nx = (x + (sx + 0.5) / SS) / size;
          const ny = (y + (sy + 0.5) / SS) / size;
          const c = sampleColor(nx, ny);
          r += c[0]; g += c[1]; b += c[2]; a += c[3];
        }
      }
      const n = SS * SS;
      const o = rowStart + 1 + x * 4;
      raw[o] = Math.round(r / n);
      raw[o + 1] = Math.round(g / n);
      raw[o + 2] = Math.round(b / n);
      raw[o + 3] = Math.round(a / n);
    }
  }
  return raw;
}

// ---------- PNG 编码 ----------
const CRC_TABLE = (() => {
  const t = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
    t[n] = c;
  }
  return t;
})();
function crc32(buf) {
  let c = 0xFFFFFFFF;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xFF] ^ (c >>> 8);
  return (c ^ 0xFFFFFFFF) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length, 0);
  const t = Buffer.from(type, 'ascii');
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(Buffer.concat([t, data])), 0);
  return Buffer.concat([len, t, data, crc]);
}
function makePng(size) {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  const idat = zlib.deflateSync(render(size), { level: 9 });
  return Buffer.concat([sig, chunk('IHDR', ihdr), chunk('IDAT', idat), chunk('IEND', Buffer.alloc(0))]);
}

// ---------- ICO 编码（内嵌 PNG）----------
function makeIco(sizes) {
  const pngs = sizes.map((s) => ({ s, data: makePng(s) }));
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0); header.writeUInt16LE(1, 2); header.writeUInt16LE(pngs.length, 4);
  let offset = 6 + 16 * pngs.length;
  const entries = [];
  for (const { s, data } of pngs) {
    const e = Buffer.alloc(16);
    e[0] = s >= 256 ? 0 : s; e[1] = s >= 256 ? 0 : s;
    e[2] = 0; e[3] = 0;
    e.writeUInt16LE(1, 4); e.writeUInt16LE(32, 6);
    e.writeUInt32LE(data.length, 8); e.writeUInt32LE(offset, 12);
    entries.push(e);
    offset += data.length;
  }
  return Buffer.concat([header, ...entries, ...pngs.map((p) => p.data)]);
}

// ---------- 输出 ----------
fs.writeFileSync(path.join(OUT, '32x32.png'), makePng(32));
fs.writeFileSync(path.join(OUT, '128x128.png'), makePng(128));
fs.writeFileSync(path.join(OUT, '128x128@2x.png'), makePng(256));
fs.writeFileSync(path.join(OUT, 'icon.ico'), makeIco([16, 32, 48, 64, 128, 256]));
console.log('[icons] 已生成:', fs.readdirSync(OUT).join(', '));
