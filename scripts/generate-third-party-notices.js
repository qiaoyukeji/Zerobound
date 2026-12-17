/**
 * 生成 THIRD-PARTY-NOTICES.md（第三方组件许可证清单）
 * ------------------------------------------------------------------
 * 数据来源：
 *   - 后端：server/node_modules 中已安装的生产依赖（含传递依赖）
 *   - 前端：web/node_modules 中已安装的生产依赖（打包进 web/dist 的部分）
 *   - 桌面端：`cargo metadata` 解析 src-tauri/Cargo.lock 依赖图（Rust crates）
 * 用法：node scripts/generate-third-party-notices.js
 */
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { execFileSync } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..');
const OUT = path.join(ROOT, 'THIRD-PARTY-NOTICES.md');

/** 读取 node_modules 下的产品版本与许可证（含 @scope 包） */
function collectNodeModules(dir) {
  const map = new Map();
  const nm = path.join(dir, 'node_modules');
  if (!fs.existsSync(nm)) return map;
  const readPkg = (pkgDir) => {
    const pj = path.join(pkgDir, 'package.json');
    if (!fs.existsSync(pj)) return;
    try {
      const p = JSON.parse(fs.readFileSync(pj, 'utf8'));
      if (!p.name || !p.version) return;
      const license = typeof p.license === 'string'
        ? p.license
        : (p.license && p.license.type) || (Array.isArray(p.licenses) ? p.licenses.map((l) => l.type || l).join(' OR ') : '');
      map.set(`${p.name}@${p.version}`, { name: p.name, version: p.version, license: license || '未声明' });
    } catch { /* ignore */ }
  };
  for (const e of fs.readdirSync(nm, { withFileTypes: true })) {
    if (!e.isDirectory()) continue;
    if (e.name.startsWith('.')) continue;
    const full = path.join(nm, e.name);
    if (e.name.startsWith('@')) {
      for (const s of fs.readdirSync(full, { withFileTypes: true })) {
        if (s.isDirectory()) readPkg(path.join(full, s.name));
      }
    } else {
      readPkg(full);
    }
  }
  return map;
}

/** 通过 cargo metadata 收集 Rust 依赖 */
function collectRust() {
  const cargo = process.env.CARGO
    || (fs.existsSync(path.join(os.homedir(), '.cargo', 'bin', process.platform === 'win32' ? 'cargo.exe' : 'cargo'))
      ? path.join(os.homedir(), '.cargo', 'bin', process.platform === 'win32' ? 'cargo.exe' : 'cargo')
      : 'cargo');
  const raw = execFileSync(cargo, [
    'metadata', '--format-version', '1', '--locked',
    '--manifest-path', path.join(ROOT, 'src-tauri', 'Cargo.toml'),
  ], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  const meta = JSON.parse(raw);
  const ws = meta.workspace_members || [];
  return meta.packages
    .filter((p) => !ws.includes(p.id))
    .map((p) => ({ name: p.name, version: p.version, license: p.license || '未声明' }))
    .sort((a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version));
}

function table(rows) {
  const lines = ['| 组件 | 版本 | 许可证 |', '|---|---|---|'];
  for (const r of rows) lines.push(`| ${r.name} | ${r.version} | ${r.license} |`);
  return lines.join('\n');
}

function summarize(rows) {
  const map = new Map();
  for (const r of rows) map.set(r.license, (map.get(r.license) || 0) + 1);
  return [...map.entries()].sort((a, b) => b[1] - a[1]).map(([k, v]) => `\`${k}\` × ${v}`).join('；');
}

function main() {
  const server = [...collectNodeModules(path.join(ROOT, 'server')).values()]
    .sort((a, b) => a.name.localeCompare(b.name));
  const web = [...collectNodeModules(path.join(ROOT, 'web')).values()]
    .sort((a, b) => a.name.localeCompare(b.name));
  const rust = collectRust();

  const out = `# 第三方组件许可声明（THIRD-PARTY NOTICES）

> 零界零信任WebVPN（ZeroBound）以 [Apache License 2.0](LICENSE) 发布。
> 本文件列出发行包中实际包含或链接的第三方组件及其许可证，以满足 MIT、BSD、Apache-2.0、MPL-2.0 等许可证的署名与声明保留要求。
> 由 \`node scripts/generate-third-party-notices.js\` 自动生成（2026-12-17）。

## 一、随包分发的运行时

| 组件 | 版本 | 许可证 | 说明 |
|---|---|---|---|
| Node.js（node-server sidecar） | 22.x | MIT | 内置 V8（BSD-3-Clause）、OpenSSL（Apache-2.0）、zlib、libuv（MIT）、ICU 等组件，详见 Node.js 发行版 LICENSE |
| WebView2 Runtime | 系统提供 | Microsoft 许可条款 | Windows 11 与已更新的 Windows 10 自带，本应用不单独分发 |
| SQLite（经 better-sqlite3 / node:sqlite） | 3.x | Public Domain | SQLite 官方声明为公有领域 |

## 二、后端依赖（server/node_modules，共 ${server.length} 个）

许可证分布：${summarize(server) || '—'}

${table(server)}

## 三、前端依赖（web/node_modules，共 ${web.length} 个）

> 其中 Vite、@vitejs/plugin-vue 等仅在构建期使用，不进入发行包；其余组件打包进 \`web/dist\`。
> 许可证分布：${summarize(web) || '—'}

${table(web)}

## 四、桌面端 Rust 依赖（src-tauri/Cargo.toml，共 ${rust.length} 个）

> 许可证分布：${summarize(rust) || '—'}
> 采用 \`MIT OR Apache-2.0\` 等双许可的组件，本项目按 MIT / Apache-2.0 任一许可使用；MPL-2.0 组件的源码可在 crates.io 获取，本项目未修改其源代码。

${table(rust)}

## 五、许可证文本获取

- MIT：https://opensource.org/license/mit
- Apache-2.0：https://www.apache.org/licenses/LICENSE-2.0
- BSD-2-Clause / BSD-3-Clause：https://opensource.org/licenses
- MPL-2.0：https://www.mozilla.org/en-US/MPL/2.0/
- Unicode License v3：https://www.unicode.org/license.txt
- Zlib：https://opensource.org/license/zlib

以上组件的完整许可证文本随各组件发行包分发，也可从上述链接或组件官网获取。如对本清单有疑问，请联系：wenwenzha@outlook.com。
`;

  fs.writeFileSync(OUT, out, 'utf8');
  console.log(`已生成 ${path.basename(OUT)}：后端 ${server.length} / 前端 ${web.length} / Rust ${rust.length} 个组件`);
}

try { main(); } catch (e) { console.error('生成失败:', e.message); process.exit(1); }
