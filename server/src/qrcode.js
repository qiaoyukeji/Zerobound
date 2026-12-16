'use strict';
/**
 * 轻量 QR Code 生成器（Byte 模式，自动选版本，纠错级别 M），输出 SVG。
 * 纯 JS 实现，无第三方依赖，用于 MFA otpauth URI 扫码。
 * 算法参考 Nayuki/qrcodegen 的 QR 规范实现（MIT）。
 */

const ECC_CODEWORDS_PER_BLOCK = {
  L: [-1, 7, 10, 15, 20, 26, 18, 20, 24, 30, 18, 20, 24, 26, 30, 22, 24, 28, 30, 28, 28, 28, 30, 30, 26, 28, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
  M: [-1, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26, 30, 22, 22, 24, 24, 28, 28, 26, 26, 26, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28],
  Q: [-1, 13, 22, 18, 26, 18, 24, 18, 22, 20, 24, 28, 26, 24, 20, 30, 24, 28, 28, 26, 30, 28, 30, 30, 30, 30, 28, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
  H: [-1, 17, 28, 22, 16, 22, 28, 26, 26, 24, 28, 24, 28, 22, 24, 24, 30, 28, 28, 26, 28, 30, 24, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
};
const NUM_ERROR_CORRECTION_BLOCKS = {
  L: [-1, 1, 1, 1, 1, 1, 2, 2, 2, 2, 4, 4, 4, 4, 4, 6, 6, 6, 6, 7, 8, 8, 9, 9, 10, 12, 12, 12, 13, 14, 15, 16, 17, 18, 19, 19, 20, 21, 22, 24, 25],
  M: [-1, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5, 5, 8, 9, 9, 10, 10, 11, 13, 14, 16, 17, 17, 18, 20, 21, 23, 25, 26, 28, 29, 31, 33, 35, 37, 38, 40, 43, 45, 47, 49],
  Q: [-1, 1, 1, 2, 2, 4, 4, 6, 6, 8, 8, 8, 10, 12, 16, 12, 17, 16, 18, 21, 20, 23, 23, 25, 27, 29, 34, 34, 35, 38, 40, 43, 45, 48, 51, 53, 56, 59, 62, 65, 68],
  H: [-1, 1, 1, 2, 4, 4, 4, 5, 6, 8, 8, 11, 11, 16, 16, 18, 16, 19, 21, 25, 25, 25, 34, 30, 32, 35, 37, 40, 42, 45, 48, 51, 54, 57, 60, 63, 66, 70, 74, 77, 81],
};

function getNumRawDataModules(ver) {
  let result = (16 * ver + 128) * ver + 64;
  if (ver >= 2) {
    const numAlign = Math.floor(ver / 7) + 2;
    result -= (25 * numAlign - 10) * numAlign - 55;
    if (ver >= 7) result -= 36;
  }
  return result;
}

function getNumDataCodewords(ver, ecl) {
  return Math.floor(getNumRawDataModules(ver) / 8)
    - ECC_CODEWORDS_PER_BLOCK[ecl][ver] * NUM_ERROR_CORRECTION_BLOCKS[ecl][ver];
}

// Reed-Solomon 伽罗华域运算
function gfMultiply(x, y) {
  let z = 0;
  for (let i = 7; i >= 0; i--) {
    z = ((z << 1) ^ ((z >>> 7) * 0x11d)) & 0xff;
    z ^= ((y >>> i) & 1) * x;
  }
  return z;
}
function gfDiv(x, y) {
  let z = 0;
  for (let i = 0; i < 8; i++) {
    z = (z << 1) ^ ((z >>> 7) * 0x11d);
    z ^= ((z >>> 7) ^ ((x >>> (7 - i)) & 1)) * y;
  }
  return z & 0xff;
}
function reedSolomonComputeDivisor(degree) {
  const result = new Array(degree).fill(0);
  result[degree - 1] = 1;
  let root = 1;
  for (let i = 0; i < degree; i++) {
    for (let j = 0; j < result.length; j++) {
      result[j] = gfMultiply(result[j], root);
      if (j + 1 < result.length) result[j] ^= result[j + 1];
    }
    root = gfMultiply(root, 2);
  }
  return result;
}
function reedSolomonComputeRemainder(data, divisor) {
  const result = new Array(divisor.length).fill(0);
  for (const b of data) {
    const factor = b ^ result.shift();
    result.push(0);
    divisor.forEach((coef, i) => { result[i] ^= gfMultiply(coef, factor); });
  }
  return result;
}

class QrCode {
  constructor(version, ecl) {
    this.version = version;
    this.ecl = ecl;
    this.size = version * 4 + 17;
    this.modules = Array.from({ length: this.size }, () => new Array(this.size).fill(false));
    this.isFunction = Array.from({ length: this.size }, () => new Array(this.size).fill(false));
  }
  setFunctionModule(x, y, isDark) {
    this.modules[y][x] = isDark;
    this.isFunction[y][x] = true;
  }
  setupFunctionModules() {
    const n = this.size;
    for (let i = 0; i < n; i++) {
      this.setFunctionModule(6, i, i % 7 === 0);
      this.setFunctionModule(i, 6, i % 7 === 0);
    }
    for (let i = 0; i < 9; i++) {
      for (let j = 0; j < 9; j++) {
        this.setFunctionModule(i, j, (i >= 0 && i <= 6 && j >= 0 && j <= 6 && (i === 0 || i === 6 || j === 0 || j === 6)) ||
          (i >= 2 && i <= 4 && j >= 2 && j <= 4));
      }
    }
    for (let i = 0; i < 9; i++) {
      for (let j = n - 8; j < n; j++) {
        this.setFunctionModule(i, j, (i === 0 || i === 6 || j === n - 8 || j === n - 1) || (i >= 2 && i <= 4 && j >= n - 6 && j <= n - 4));
      }
    }
    for (let j = 0; j < 9; j++) {
      for (let i = n - 8; i < n; i++) {
        this.setFunctionModule(i, j, (i === n - 8 || i === n - 1 || j === 0 || j === 6) || (i >= n - 6 && i <= n - 4 && j >= 2 && j <= 4));
      }
    }
    if (this.version >= 2) {
      const numAlign = Math.floor(this.version / 7) + 2;
      const step = this.version === 32 ? 26 : Math.ceil((this.version * 4 + numAlign * 2 + 1) / (numAlign * 2 - 2)) * 2;
      const pos = Array.from({ length: numAlign }, (_, i) => n - 7 - i * step).reverse();
      let i = 0;
      for (const y of pos) {
        let j = 0;
        for (const x of pos) {
          if ((i === 0 && j === 0) || (i === 0 && j === numAlign - 1) || (i === numAlign - 1 && j === 0)) { j++; continue; }
          for (let dy = -2; dy <= 2; dy++) {
            for (let dx = -2; dx <= 2; dx++) {
              this.setFunctionModule(x + dx, y + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
            }
          }
          j++;
        }
        i++;
      }
    }
    for (let i = 0; i < n - 16; i++) {
      if ((i >> 3) % 2 === 0) { this.setFunctionModule(8 + i, 6, true); this.setFunctionModule(6, 8 + i, true); }
    }
    this.setFunctionModule(n - 8, 8, true);
  }
  drawCodewords(data) {
    let i = 0;
    for (let right = this.size - 1; right >= 1; right -= 2) {
      if (right === 6) right = 5;
      for (let vert = 0; vert < this.size; vert++) {
        for (let j = 0; j < 2; j++) {
          const x = right - j;
          const upward = ((right + 1) & 2) === 0;
          const y = upward ? this.size - 1 - vert : vert;
          if (!this.isFunction[y][x] && i < data.length * 8) {
            this.modules[y][x] = ((data[i >>> 3] >>> (7 - (i & 7))) & 1) === 1;
            i++;
          }
        }
      }
    }
  }
  applyMask(mask) {
    const n = this.size;
    const invert = (x, y) => {
      switch (mask) {
        case 0: return (x + y) % 2 === 0;
        case 1: return y % 2 === 0;
        case 2: return x % 3 === 0;
        case 3: return (x + y) % 3 === 0;
        case 4: return (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0;
        case 5: return (x * y) % 2 + (x * y) % 3 === 0;
        case 6: return ((x * y) % 2 + (x * y) % 3) % 2 === 0;
        case 7: return ((x + y) % 2 + (x * y) % 3) % 2 === 0;
        default: return false;
      }
    };
    for (let y = 0; y < n; y++) {
      for (let x = 0; x < n; x++) {
        if (!this.isFunction[y][x] && invert(x, y)) this.modules[y][x] = !this.modules[y][x];
      }
    }
    // 格式信息
    const data = this.ecl === 'L' ? 1 : this.ecl === 'M' ? 0 : this.ecl === 'Q' ? 3 : 2;
    let rem = data;
    for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
    const bits = ((data << 10) | rem) ^ 0x5412;
    for (let i = 0; i <= 5; i++) this.setFunctionModule(8, i, getBit(bits, i));
    this.setFunctionModule(8, 7, getBit(bits, 6));
    this.setFunctionModule(8, 8, getBit(bits, 7));
    this.setFunctionModule(7, 8, getBit(bits, 8));
    for (let i = 9; i < 15; i++) this.setFunctionModule(14 - i, 8, getBit(bits, i));
    for (let i = 0; i < 8; i++) this.setFunctionModule(n - 1 - i, 8, getBit(bits, i));
    for (let i = 8; i < 15; i++) this.setFunctionModule(8, n - 15 + i, getBit(bits, i));
    this.setFunctionModule(8, n - 8, true);
    if (this.version >= 7) {
      let vrem = this.version;
      for (let i = 0; i < 12; i++) vrem = (vrem << 1) ^ ((vrem >>> 11) * 0x1f25);
      const vbits = this.version << 12 | vrem;
      for (let i = 0; i < 18; i++) {
        const bit = getBit(vbits, i);
        const a = n - 11 + i % 3;
        const b = Math.floor(i / 3);
        this.setFunctionModule(a, b, bit);
        this.setFunctionModule(b, a, bit);
      }
    }
  }
  toSvg(border = 4, scale = 5, dark = '#1f2937', light = '#ffffff') {
    const n = this.size;
    const dim = (n + border * 2) * scale;
    let path = '';
    for (let y = 0; y < n; y++) {
      for (let x = 0; x < n; x++) {
        if (this.modules[y][x]) path += `M${(x + border) * scale},${(y + border) * scale}h${scale}v${scale}h-${scale}z`;
      }
    }
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${dim}" height="${dim}" viewBox="0 0 ${dim} ${dim}" shape-rendering="crispEdges"><rect width="100%" height="100%" fill="${light}"/><path d="${path}" fill="${dark}"/></svg>`;
  }
}

function getBit(x, i) { return ((x >>> i) & 1) !== 0; }

function encode(text, ecl = 'M') {
  const data = Buffer.from(String(text), 'utf8');
  let version = 0;
  for (let v = 1; v <= 40; v++) {
    const capacity = getNumDataCodewords(v, ecl) * 8;
    if (capacity >= 4 + 8 * data.length + (data.length >= 16 ? 16 : 0)) { version = v; break; }
  }
  if (!version) throw new Error('内容过长，无法生成二维码');

  const dataCodewords = getNumDataCodewords(version, ecl);
  const bits = [];
  const append = (val, len) => { for (let i = len - 1; i >= 0; i--) bits.push((val >>> i) & 1); };
  append(0b0100, 4); // byte mode
  append(data.length, version <= 9 ? 8 : 16);
  for (const b of data) append(b, 8);
  const capBits = dataCodewords * 8;
  for (let i = 0; i < 4 && bits.length < capBits; i++) bits.push(0);
  while (bits.length % 8 !== 0) bits.push(0);
  const codewords = [];
  for (let i = 0; i < bits.length; i += 8) {
    let b = 0;
    for (let j = 0; j < 8; j++) b = (b << 1) | bits[i + j];
    codewords.push(b);
  }
  for (let i = 0; codewords.length < dataCodewords; i++) codewords.push(i % 2 === 0 ? 0xec : 0x11);

  const numBlocks = NUM_ERROR_CORRECTION_BLOCKS[ecl][version];
  const blockEccLen = ECC_CODEWORDS_PER_BLOCK[ecl][version];
  const rawCodewords = Math.floor(getNumRawDataModules(version) / 8);
  const numShortBlocks = numBlocks - rawCodewords % numBlocks;
  const shortBlockLen = Math.floor(rawCodewords / numBlocks);
  const blocks = [];
  let k = 0;
  for (let i = 0; i < numBlocks; i++) {
    const datLen = shortBlockLen - blockEccLen + (i < numShortBlocks ? 0 : 1);
    const dat = codewords.slice(k, k + datLen);
    k += datLen;
    blocks.push({ dat, ecc: reedSolomonComputeDivisor(blockEccLen), short: i < numShortBlocks });
  }
  for (const b of blocks) b.ecc = reedSolomonComputeRemainder(b.dat, b.ecc);
  const result = [];
  for (let i = 0; i < blocks[0].dat.length; i++) {
    for (const b of blocks) result.push(b.dat[i]);
  }
  for (let i = 0; blocks[0].ecc.length && i < blocks[0].ecc.length; i++) {
    for (const b of blocks) result.push(b.ecc[i]);
  }

  let best = null;
  let bestScore = Infinity;
  for (let mask = 0; mask < 8; mask++) {
    const qr = new QrCode(version, ecl);
    qr.setupFunctionModules();
    qr.drawCodewords(result);
    qr.applyMask(mask);
    const score = penaltyScore(qr);
    if (score < bestScore) { bestScore = score; best = qr; }
  }
  return best;
}

function penaltyScore(qr) {
  let result = 0;
  const n = qr.size;
  const m = qr.modules;
  for (let i = 0; i < n; i++) {
    let runColor = false; let runLen = 0;
    for (let j = 0; j < n; j++) {
      if (m[i][j] === runColor) runLen++;
      else { result += penaltyN(runLen); runColor = m[i][j]; runLen = 1; }
    }
    result += penaltyN(runLen);
    runColor = false; runLen = 0;
    for (let j = 0; j < n; j++) {
      if (m[j][i] === runColor) runLen++;
      else { result += penaltyN(runLen); runColor = m[j][i]; runLen = 1; }
    }
    result += penaltyN(runLen);
  }
  for (let y = 0; y < n - 1; y++) {
    for (let x = 0; x < n - 1; x++) {
      const c = m[y][x];
      if (c === m[y][x + 1] && c === m[y + 1][x] && c === m[y + 1][x + 1]) result += 3;
    }
  }
  return result;
}
function penaltyN(n) { return Math.floor(n / 5) * 2 + (n % 5 === 0 ? 1 : 0); }

function svg(text) { return encode(text).toSvg(); }

module.exports = { encode, svg };
