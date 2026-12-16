# 零界零信任WebVPN · 部署与安装文档

本文档覆盖三种使用方式：**服务端部署**（Web 访问）、**本机开发调试**、**桌面客户端打包与安装**（Windows 安装包 / Windows 绿色版，并预留 macOS、Linux 目标）。

---

## 0. 环境要求

| 组件 | 版本要求 | 说明 |
|---|---|---|
| Node.js | ≥ 22.5 | 需内置 `node:sqlite`（Experimental）。若 `better-sqlite3` 原生模块可用则优先使用它 |
| npm | 随 Node | 依赖安装 |
| 浏览器 | 现代 Chromium / Edge / Firefox | 前端使用 ES2020+ 特性 |
| （可选）Rust stable + MSVC | Tauri 桌面打包需要 | 一键脚本可自动安装 |
| （可选）WebView2 | Windows 桌面运行时 | Win11 内置；Win10 多已预装 |

> 后端默认监听 `0.0.0.0:8080`，数据库文件 `server/data/portal.db`（运行时自动生成）。

---

## 1. 服务端部署（推荐：内网服务器 + 公网可达）

### 1.1 安装与启动

```bash
cd server
npm install
npm start          # 生产启动
# 或 npm run dev   # 修改代码后自动重启
```

前端需要构建一次（构建产物由后端托管，无需单独的 Web 服务器）：

```bash
cd web
npm install
npm run build
```

构建完成后，`web/dist` 会被后端自动托管。访问：

```
http://<服务器IP>:8080/login
```

初始账号：`admin` / `Admin@123456`。**首次登录后请立即修改密码。**

### 1.2 前台访问流程

1. 浏览器打开登录页，输入账号、密码、图形验证码。
2. 如管理员开启了 MFA，输入验证器中的 6 位动态口令（或恢复码）。
3. 进入应用门户，点击有权限的内网应用即可通过反向代理访问。

### 1.3 后台管理

管理员登录后，右上角进入「管理后台」，可管理：账号、角色权限、内网应用、日志审计、访问策略、告警中心、系统设置。

---

## 2. 环境变量配置

所有配置项均可通过环境变量设置（便于容器 / systemd 部署）。后端配置定义在 `server/src/config.js`：

| 变量 | 默认值 | 说明 |
|---|---|---|
| `PORT` | `8080` | 监听端口 |
| `HOST` | `0.0.0.0` | 监听地址 |
| `STATIC_DIR` | `../web/dist` | 前端静态目录 |
| `HTTPS_CERT` / `HTTPS_KEY` | 空 | PEM 证书/私钥文件路径，配置后以 HTTPS 启动 |
| `LOG_LEVEL` | 取后台设置 | `debug/info/warn/error` |
| `FILE_LOG_ENABLED` | 取后台设置 | `1` 开启文件日志 |

额外的安全与会话策略在后台「系统设置」中配置并存入数据库，例如 `session_hours`、`max_failed`、`lock_minutes`、`password_min_len`、`force_https`、`public_origin` 等。

**systemd 示例**（`/etc/systemd/system/aegisgate.service`）：

```ini
[Unit]
Description=Zerobound Zero Trust Portal
After=network.target

[Service]
Type=simple
WorkingDirectory=/opt/aegisgate/server
ExecStart=/usr/bin/node src/index.js
Restart=on-failure
Environment=PORT=8080
Environment=NODE_ENV=production

[Install]
WantedBy=multi-user.target
```

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now aegisgate
sudo systemctl status aegisgate
```

---

## 3. HTTPS 配置

可选两种方式：

**方式 A — 环境变量（推荐，适合反代/容器）**

```bash
export HTTPS_CERT=/etc/ssl/aegisgate.crt
export HTTPS_KEY=/etc/ssl/aegisgate.key
npm start
```

**方式 B — 后台粘贴 PEM**

管理后台 →「系统设置」→「传输安全」→ 粘贴证书与私钥文本，点击保存。系统会在启动时校验 PEM 合法性。

配合「强制 HTTPS 跳转」与「对外域名（public_origin）」，可将所有明文请求 301 跳转到 HTTPS。健康检查 `/healthz` 豁免跳转，不影响监控探针。

---

## 4. 数据与备份

- 数据库：`server/data/portal.db`（WAL 模式，配套 `-wal`/`-shm` 文件）。
- 文件日志：`server/data/logs/`（开启文件日志后生成）。
- 备份建议：停止服务后拷贝整个 `server/data` 目录；或在低峰期对 SQLite 做在线备份。
- 恢复：将备份的 `data` 目录还原到相同路径后启动即可。

> 升级代码不会覆盖数据库：所有表结构变更通过 `db.js` 中的幂等迁移自动完成。

---

## 5. Windows 桌面客户端（Tauri v2）

### 5.1 一键构建

在项目根目录执行：

```bash
npm run check          # 环境自检：Rust / MSVC / WebView2
node scripts/build-desktop.js            # 完整构建（自动补齐工具链）
node scripts/build-desktop.js --no-install  # 已装好工具链时跳过安装，更快
node scripts/build-desktop.js --dev      # 构建前置步骤 + 启动调试窗口
node scripts/build-desktop.js --portable # 安装包 + Windows 绿色版 zip
npm run build:portable                   # 仅打包绿色版（已有 release 主程序时）
node scripts/build-desktop.js --help     # 查看帮助
```

也可双击根目录的 `build-desktop.bat`。

一键脚本会自动完成：

1. 环境自检并补齐 Rust、MSVC 生成工具、WebView2；
2. 安装根/前端依赖（`npm install`）；
3. 生成应用图标（`npm run icons`）与前端构建（`npm run build`）；
4. 暂存前后端产物与 Node sidecar 到 `src-tauri/resources/app`（`npm run prepare:res`）；
5. 执行 `npm run tauri build` 产出安装包。

**国内网络加速**已内置在脚本中：

- `RUSTUP_DIST_SERVER=https://rsproxy.cn`（Rust 工具链镜像）
- `TAURI_BUNDLER_TOOLS_GITHUB_MIRROR=https://gh-proxy.com/https://github.com`（打包工具下载镜像）

### 5.2 构建产物

```
src-tauri/target/release/bundle/nsis/零界零信任WebVPN_2.1.0_x64-setup.exe      # 安装包
dist-portable/零界零信任WebVPN-v2.1.0-win-x64-单文件.exe                       # 绿色版（单文件，双击即运行）
dist-portable/零界零信任WebVPN-v2.1.0-win-x64-green.zip                        # 绿色版（目录压缩包）
```

安装包默认仅打 NSIS（Windows 安装程序），因中文产品名在 WiX/MSI 下存在兼容问题。核心程序为 `src-tauri/target/release/ztportal.exe`。

**绿色版两种形态**：
- **单文件 EXE（推荐）**：`零界零信任WebVPN-v2.1.0-win-x64-单文件.exe`，约 40 MB。**双击即可运行**，无需解压、无需找 bat。首次双击会自解压到 `%LOCALAPPDATA%\ZeroboundPortable-<版本>`（约 120 MB，含 Node 运行时），之后再次双击秒开。自解压器由 `scripts/sfx-launcher.rs`（Rust 标准库，零依赖）编译，使用系统自带 `tar.exe` 释放内置 ZIP。
- **目录压缩包**：`...-green.zip`，解压后可直接双击 `ztportal.exe`（或 `启动.bat`）；数据库写入当前用户 AppData 目录，不写注册表。

单文件 EXE 由 `scripts/build-portable-exe.js` 生成：用 7zip-bin 的 7za 压缩绿色目录 → 拼接 `[stub][zip][marker]`。若需单独重打：`node scripts/build-portable-exe.js`。

### 5.3 客户端工作原理

- Tauri（Rust）启动时以随机端口拉起内置 Node sidecar（即后端服务）。
- 待 `/healthz` 就绪后，创建 WebView 窗口加载 `http://127.0.0.1:<随机端口>/login`（桌面端直接进入登录页；浏览器访问根路径会先看到产品功能介绍页）。
- 用户看到的是原生窗口体验，实际运行的仍是同一套后端 + 前端。

### 5.4 安装与使用

1. 双击 `零界零信任WebVPN_2.1.0_x64-setup.exe` 安装；绿色版单文件 EXE 直接双击即可运行（首次需稍等解压），目录版则解压后双击 `ztportal.exe`。
2. 首次启动会自动解压并启动本地服务（约 1–3 秒）。
3. 使用与 Web 版相同的账号密码登录；服务端地址为本机回环，无需额外配置。
4. 卸载：通过「控制面板 / 设置 → 应用」正常卸载即可。

### 5.5 macOS / Linux 打包（已预留）

代码与脚本已做平台适配：`scripts/prepare-tauri-resources.js` 会按当前平台自动选择 Node sidecar 后缀与 target triple，
`scripts/build-desktop.js` 通过 `--target` 指定打包格式。只需在对应系统安装 Rust 与系统 WebView 依赖，即可构建：

```bash
# macOS：应用包 / dmg
node scripts/build-desktop.js --target=app
node scripts/build-desktop.js --target=dmg

# Linux：deb / rpm / AppImage
node scripts/build-desktop.js --target=deb
node scripts/build-desktop.js --target=rpm
node scripts/build-desktop.js --target=appimage
```

目标映射写在 `scripts/build-desktop.js` 的 `TARGETS` 常量中；不在当前平台支持列表内的目标会直接报错提示，不会误构建。
如果要在 macOS Apple Silicon 上打包，可设置 `TAURI_TRIPLE=aarch64-apple-darwin` 覆盖自动探测。

---

## 6. 常见问题排查

| 现象 | 原因 / 处理 |
|---|---|
| 启动报 `node:sqlite is not available` | Node 版本过低，需 ≥ 22.5；或安装 `better-sqlite3` 原生模块 |
| 前端页面空白 / 提示「前端尚未构建」 | 未在 `web/` 执行 `npm run build`，或 `STATIC_DIR` 指向错误 |
| 登录后应用打不开、返回登录页 | 检查应用「后端地址」是否填写为 `协议://主机:端口`；如后端地址含路径，请确认「路径前缀」配置正确（系统会自动规范化，避免路径重复） |
| 证书无效被忽略 | 后台粘贴的 PEM 未以 `-----BEGIN` 开头或内容不完整；检查后重新粘贴 |
| 强制 HTTPS 出现跳转循环 | 未配置证书且未设置对外域名时会跳过跳转；如使用反代，请在后台正确设置 `public_origin` 并让反代传递 `X-Forwarded-Proto: https` |
| 桌面端构建失败（Rust/WiX） | 先跑 `npm run check`；缺 MSVC 时用完整构建脚本自动安装；已内置镜像，勿手动改回官方源 |
| 端口被占用 | 设置环境变量 `PORT` 为其他端口后重启 |

---

## 7. 安全加固建议（生产）

1. **立即修改初始管理员密码**，并开启 MFA。
2. 通过 HTTPS 对外提供服务，开启强制跳转。
3. 限制管理后台访问来源（防火墙 / 反向代理 IP 白名单）。
4. 定期备份 `server/data`，并配置日志保留天数。
5. 为不同岗位建立角色，按应用最小化授权；优先使用「角色批量授权」而非逐用户授权。
6. 关注「告警中心」，配置企业微信 / 邮件通知，及时处置登录失败与高频访问告警。
