# 零界零信任WebVPN · 部署与安装文档

本文档覆盖三种使用方式：**服务端部署**（Web 访问）、**本机开发调试**、**桌面客户端打包与安装**（Windows 安装包 / Windows 绿色版，并预留 macOS、Linux 目标）。日常使用、管理流程与第三方配合请见 [`USER-MANUAL.md`](USER-MANUAL.md)。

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

初始账号：`admin` / `Admin@123456`。登录页会在初始管理员仍使用默认密码时展示该账号密码；**首次登录须强制修改初始密码**，修改完成后提示自动隐藏。

### 1.2 前台访问流程

1. 浏览器打开登录页，输入账号、密码、图形验证码。
2. 如管理员开启了 MFA，输入验证器中的 6 位动态口令（或恢复码）。
3. 进入应用门户，点击有权限的内网应用即可通过反向代理访问；被登记为「公网应用」的卡片标注「公网直达」，点击在浏览器新标签（桌面端调用系统浏览器）直接打开对应公网地址，不经过网关代理。

### 1.2.1 域名模式接入（A/B 零改造）

若希望内网应用（如 A、B）**不改代码、不改配置**地收敛到网关，可在「内网应用」中为该应用填写「接入域名」（如 `a.example.com`、`b.example.com`），并完成以下网络侧调整：

1. **公网 DNS**：把 A、B 原域名的 A 记录从原公网 IP 改为网关公网 IP（提前降低 TTL 便于回滚）；网关证书需覆盖这些域名（推荐通配符或多域名证书）。
2. **回滚预案**：验收通过前保留原公网映射，异常时把 DNS 改回即可恢复。
3. **A 后端调用 B**：在 A 所在主机的 hosts（或内网 DNS 拆分）把 B 域名解析到 B 内网 IP，走内网直连，不改 A 程序配置；不建议全局改内网 DNS（否则内网用户会绕过网关）。
4. **第三方回调**：在 B 的「匿名回调路径」中逐条登记平台回调的精确路径与允许方法（可选来源 IP 白名单，如企业微信 `/wecom/callback` GET+POST），第三方后台回调地址无需变更；验签仍由 B 完成，网关侧限流 120 次/分钟/IP、请求体上限 1MB。
5. **会话**：登录后浏览器会依次在各绑定域名写入本地会话 Cookie（`/__zb/sso/continue` 一次性票据），不同父域也能保持同一登录态；A 前端以原域名请求 B 时沿用 B 原有 CORS 与 Cookie。
6. 说明：绑定域名下 `/login`、`/change-password` 为网关保留路径，`/api/login*`、`/api/logout`、`/api/captcha`、`/api/session`、`/api/version`、`/api/service-info`、`/api/my/*` 为网关认证接口，其余 `/api/*` 均转发给业务应用。

### 1.3 后台管理

管理员登录后，右上角进入「管理后台」，可管理：账号、角色权限、账号分组、内网应用、公网应用、应用分类、通知公告、日志审计、访问策略、告警中心、系统设置。

---

## 2. 环境变量配置

所有配置项均可通过环境变量设置（便于容器 / systemd 部署）。后端配置定义在 `server/src/config.js`：

| 变量 | 默认值 | 说明 |
|---|---|---|
| `PORT` | `8080`（桌面端默认 `18080`） | 监听端口；显式设置后后台锁定只读 |
| `HOST` | `0.0.0.0`（桌面端默认 `127.0.0.1`） | 监听地址；显式设置后后台锁定只读 |
| `ZT_DESKTOP` | 空 | `1` 表示桌面端模式（默认仅本机回环、自动写 `runtime.json`） |
| `ZT_RUNTIME_FILE` | 空 | 运行时信息文件路径（桌面端由主程序传入数据目录下的 `runtime.json`） |
| `STATIC_DIR` | `../web/dist` | 前端静态目录 |
| `HTTPS_CERT` / `HTTPS_KEY` | 空 | PEM 证书/私钥文件路径，配置后以 HTTPS 启动 |
| `LOG_LEVEL` | 取后台设置 | `debug/info/warn/error` |
| `FILE_LOG_ENABLED` | 取后台设置 | `1` 开启文件日志 |

额外的安全与会话策略在后台「系统设置」中配置并存入数据库，例如 `session_hours`、`max_failed`、`lock_minutes`、`password_min_len`、`force_https`、`public_origin` 等。

**systemd 示例**（`/etc/systemd/system/ztportal.service`）：

```ini
[Unit]
Description=零界零信任WebVPN 应用安全接入门户
After=network.target

[Service]
Type=simple
WorkingDirectory=/opt/ztportal/server
ExecStart=/usr/bin/node src/index.js
Restart=on-failure
Environment=PORT=8080
Environment=NODE_ENV=production

[Install]
WantedBy=multi-user.target
```

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now ztportal
sudo systemctl status ztportal
```

---

## 3. HTTPS 配置

可选两种方式：

**方式 A — 环境变量（推荐，适合反代/容器）**

```bash
export HTTPS_CERT=/etc/ssl/ztportal.crt
export HTTPS_KEY=/etc/ssl/ztportal.key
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

> 发布前建议先在源码树执行回归验证：`cd server && npm test`（17 组套件 / 681 条断言）、根目录 `npm run test:ui`（隔离临时数据 + 无头浏览器 16 页界面冒烟）与 `npm run test:mobile`（移动端后台 12 页走查 36 项），全部通过后再打包与推送。

**国内网络加速**已内置在脚本中：

- `RUSTUP_DIST_SERVER=https://rsproxy.cn`（Rust 工具链镜像）
- `TAURI_BUNDLER_TOOLS_GITHUB_MIRROR=https://gh-proxy.com/https://github.com`（打包工具下载镜像）

### 5.2 构建产物

```
src-tauri/target/release/bundle/nsis/零界零信任WebVPN_2.7.1_x64-setup.exe      # 安装包（可选）
dist-portable/零界零信任WebVPN-v2.7.1-win-x64-green/                            # 绿色版目录（免安装）
dist-portable/零界零信任WebVPN-v2.7.1-win-x64-green.zip                         # 绿色版（目录压缩包）
dist-portable/零界零信任WebVPN-v2.7.1-win-x64-单文件.exe                        # 绿色版（单文件，双击即运行）
dist-msix/ZeroBound-2.7.1-x64.msix                                             # MSIX 包（绿色免安装，可上架微软商店）
dist-msix/layout-2.7.1.0/                                                      # MSIX 布局目录（供 makeappx 二次打包）
dist-msix/README-提交说明.txt                                                  # 微软商店提交前替换真实身份的说明
```

> 产物文件名按根 `package.json` 版本（当前 `2.7.1`）生成。本机 `dist-portable/`、`dist-msix/`、`dist-android/` 中 v2.7.1 产物已于 2026-12-22 重建（`node scripts/build-desktop.js --no-install --portable`、`npm run build:msix`、`npm run build:android`）。后续每次升级版本号后需按同样命令重新生成，并同步更新本节与 `store/SUBMISSION.md` 中的产物名和体积。

安装包默认仅打 NSIS（Windows 安装程序），因中文产品名在 WiX/MSI 下存在兼容问题。核心程序为 `src-tauri/target/release/ztportal.exe`。绿色版与 MSIX 均为**免安装、下载即运行**：无需管理员权限、不写注册表，数据写入当前用户 `%APPDATA%\com.workbuddy.ztportal`。

**绿色版两种形态**：
- **单文件 EXE（推荐）**：`零界零信任WebVPN-v2.7.1-win-x64-单文件.exe`，约 42 MB。**双击即可运行**，无需解压、无需找 bat。首次双击会自解压到 `%LOCALAPPDATA%\ZTPortalPortable-<版本>`（含 Node 运行时），之后再次双击秒开。自解压器由 `scripts/sfx-launcher.rs`（Rust 标准库，零依赖）编译，使用系统自带 `tar.exe` 释放内置 ZIP。绿色版目录与单文件包内 sidecar 固定命名为 `node-server.exe`（Tauri 运行时按此名解析，不能带 target triple 后缀）。
- **目录压缩包**：`...-green.zip`，解压后可直接双击 `ztportal.exe`（或 `启动.bat`）；数据库写入当前用户 AppData 目录，不写注册表。

单文件 EXE 由 `scripts/build-portable-exe.js` 生成：用 7zip-bin 的 7za 压缩绿色目录 → 拼接 `[stub][zip][marker]`。若需单独重打：`node scripts/build-portable-exe.js`。

### 5.3 客户端工作原理

- Tauri（Rust）启动时以默认 `127.0.0.1:18080` 拉起内置 Node sidecar（端口被占时自动顺延查找可用端口；也支持通过环境变量 `HOST`/`PORT` 覆盖）。后端统一由 `server/src/service.js` 管理监听，启动就绪后写出 `runtime.json` 到数据目录。
- 主程序轮询 `runtime.json`（并监听 sidecar 退出状态），就绪后创建 WebView 窗口加载 `http://127.0.0.1:<port>/login`；在后台修改端口或绑定地址后，主程序会自动导航到新地址并更新托盘提示。
- 单实例：通过回环占位端口（47831）实现，重复启动会唤醒已有实例并退出，不会产生双份后端。
- 窗口关闭默认隐藏到系统托盘，托盘图标与菜单实时显示服务状态（启动中 / 运行中 · 地址:端口 / 后端已停止）；托盘左键单击或双击打开主窗口，右键可「在浏览器中打开」或「退出」。
- 用户看到的是原生窗口体验，实际运行的仍是同一套后端 + 前端。

### 5.4 后台设置服务端口与绑定 IP

管理员登录后台进入「系统设置 → 服务访问 · 端口与关联 IP」：

- 页面会列出当前服务可访问的全部地址（本机访问、各网卡对应的局域网地址）与当前页面来源，并可一键复制。
- **绑定 IP**：下拉选择「仅本机（127.0.0.1）」「所有网卡（0.0.0.0）」或某个具体的本机网卡 IP，也可手动输入本机已存在的 IP；输入非本机地址会被拒绝。
- **监听端口**：1024–65535；保存后后端先将新监听起好再关闭旧端口，浏览器自动跳转到新地址，已有会话 Cookie 同主机名跨端口有效。切换失败（端口被占用等）自动回滚，不会丢失原监听。
- 桌面绿色版的默认绑定为「仅本机」，不会触发防火墙弹窗、不对局域网暴露；如需给同网段设备访问，可改为「所有网卡」或某个网卡 IP，同时在防火墙放行对应端口。
- 若启动时通过环境变量 `HOST` / `PORT` 显式指定了监听地址或端口，后台对应项会锁定为只读并提示来源，尝试修改返回 409；此时请修改环境变量后重启。
- 管理后台顶栏的服务胶囊实时展示当前访问地址与端口，点击可进入「服务访问」设置；登录页与应用门户保持简洁，不展示内部端口与地址信息。

### 5.5 MSIX 打包与微软商店提交

MSIX 走绿色免安装路线：下载 `.msix` 后双击即可安装/运行，无需管理员权限（`runFullTrust` 完整信任桌面桥），也可直接上传 Partner Center 上架微软商店。

```bash
# 1) 先产出绿色版（如尚未打包）
node scripts/build-portable.js

# 2) 演练打包（使用占位身份 ZeroBound.DevPortal / CN=ZeroBoundDev，仅本地可运行，不能提交商店）
npm run build:msix
# 或：node scripts/build-msix.js --layout-only   # 只生成布局目录与清单，不调用 makeappx

# 3) 使用 Partner Center 的真实身份打包（提交商店时必须）
# 方式 A（推荐）：复制模板并填写 msix.identity.json，然后直接打包
copy msix.identity.example.json msix.identity.json   # 编辑其中的 identityName / publisher / publisherDisplayName
npm run build:msix

# 方式 B：命令行传参（优先级高于 msix.identity.json）
node scripts/build-msix.js \
  --identity-name="你的 Partner Center Identity Name" \
  --publisher="CN=你的 Publisher ID（Partner Center → 产品标识 → Package/Identity 中查看）" \
  --publisher-display-name="你注册的发布者显示名" \
  --display-name="零界零信任WebVPN" \
  --version=2.7.1.0

# 可选：--config=相对路径 指定其他身份配置文件
```

- 身份字段说明：`identityName` 对应 `Package/Identity/Name`，`publisher` 必须为 `CN=<Publisher GUID>`（与 Partner Center 产品标识逐字一致），`publisherDisplayName` 对应发布者显示名，`displayName` 对应 `Package/DisplayName`，`version` 为四段数字。`msix.identity.json` 已加入 `.gitignore`，不会被提交；模板见 `msix.identity.example.json`。
- 商店列表文案、隐私政策链接、认证测试说明与截图清单见 [`store/SUBMISSION.md`](../store/SUBMISSION.md)，截图位于 `store/screenshots/`。

- 依赖 Windows SDK 的 `makeappx.exe`（脚本会自动探测 `Windows Kits\10\bin\*\x64\makeappx.exe`，并生成 6 张商店图标到 `Assets/`）；未安装 SDK 时仍可产出 `dist-msix/layout-2.7.1.0/` 与 `AppxManifest.xml`。
- 脚本产物：`dist-msix/ZeroBound-2.7.1-x64.msix`（约 43.8 MB，含 Node 运行时与完整前端）以及 `dist-msix/README-提交说明.txt`。
- **提交前必须替换** `AppxManifest.xml` 中的 `Identity Name`、`Publisher`（必须与 Partner Center 注册信息逐字一致，否则签名/上传校验失败）；`PublisherDisplayName` 与 `DisplayName` 可按需修改。版本号使用四段（如 `2.7.1.0`），每次提交需递增。
- 商店要求代码签名：本脚本产出的 `.msix` 为未签名包，上传 Partner Center 后由微软重新签名；本地侧载测试需先以受信任证书签名（`signtool sign /fd SHA256 /a /f cert.pfx /p 密码 包路径`）。`assets` 图标由 `scripts/msix-assets.ps1` 从 `src-tauri/icons/128x128@2x.png` 生成（纯 ASCII 脚本，避免 PowerShell 编码问题）。
- 完整提交步骤：在 Partner Center 创建应用 → 保留/记录 Identity Name 与 Publisher → 用上面的命令重新打包 → 在「程序包」页上传 `.msix` → 填写商店信息（隐私政策 URL、支持联系方式、类别等）→ 提交认证。应用内下载/登录/数据保存在本地 AppData，不依赖额外服务；被审核时请提供可离线演示的初始账号（`admin` / 初始密码，首次登录后修改）。

### 5.6 安装与使用

1. 绿色版：解压 `...-green.zip` 后双击 `ztportal.exe`，或直接双击单文件 `...-单文件.exe`（首次需稍等自解压）；MSIX：双击 `ZeroBound-2.7.1-x64.msix` 安装后从开始菜单启动（需已启用 Windows 的「开发人员模式」或受信任证书）。
2. 首次启动会自动启动本地服务（约 1–3 秒），默认地址 `http://127.0.0.1:18080`。
3. 使用与 Web 版相同的账号密码登录；服务端地址为本机回环，无需额外配置。可在「系统设置 → 服务访问」修改端口与绑定 IP。
4. 关闭窗口会最小化到托盘，右键托盘图标选择「退出」才会真正结束后端进程；卸载 MSIX 通过「设置 → 应用」卸载即可，绿色版直接删除目录（数据目录 `%APPDATA%\com.workbuddy.ztportal` 如需保留可备份后删除）。

### 5.7 macOS / Linux 打包（已预留）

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
| 端口被占用（服务端） | 在管理后台「系统设置 → 服务访问」改用其他端口并保存（热切换），或设置环境变量 `PORT` 后重启；桌面端默认端口被占会自动顺延，无需处理 |

---

## 7. 安全加固建议（生产）

1. **立即修改初始管理员密码**，并开启 MFA。
2. 通过 HTTPS 对外提供服务，开启强制跳转。
3. 限制管理后台访问来源（防火墙 / 反向代理 IP 白名单）。
4. 定期备份 `server/data`，并配置日志保留天数。
5. 为不同岗位建立角色，按应用最小化授权；优先使用「角色批量授权」而非逐用户授权。
6. 关注「告警中心」，配置企业微信 / 邮件通知，及时处置登录失败与高频访问告警。

---

## 8. Android 客户端

Android 客户端为独立 APK，**不内置服务端**，安装后填写 ZeroBound 服务端的对外地址即可使用（服务端仍按第 1～3 节部署；手机需能访问该地址，局域网直连或 HTTPS 反向代理域名均可）。

```bash
npm run build:android            # 产物：dist-android/ZeroBound-Android-2.7.1.apk（发布签名；缺签名材料回退调试签名）
npm run build:android -- --offline   # 复用 Gradle 本地缓存离线构建
```

- **构建环境**：JDK 17 与 Android SDK Platform 34 / Build-Tools 34.0.0（脚本自动在 `JAVA_HOME`、`ANDROID_HOME` 与用户目录 `~/.workbuddy/binaries/` 下探测；可用环境变量 `JAVA_HOME` / `ANDROID_SDK_ROOT` 指定）。
- **发布签名**：用 JDK 自带 `keytool` 生成 `.jks`（存放于 `android/keystore/`）并写入 `android/keystore.properties`（`storeFile` / `storePassword` / `keyAlias` / `keyPassword`），两文件均已在 `.gitignore` 中排除，不入库；未提供时脚本使用调试签名并在输出中提示。
- **分发**：APK 通过内网文件共享、MDM 或企业应用市场直接分发安装（需允许「安装未知来源应用」）；当前未上架 Google Play / 国内应用商店，如需上架需另出 AAB 并完成软著与隐私合规材料。
- **服务端对接检查**：手机浏览器能打开 `http(s)://<服务端地址>/login` 即可；若反代屏蔽 `/healthz`，客户端会自动回退检查登录页识别 ZeroBound。
- **常见问题**：地址不可达 / 连接被拒绝 / 超时 / 非 ZeroBound 服务 / 自签证书提示，均见 [`ANDROID.md`](ANDROID.md) §4 与 §7。

> 版本说明：`dist-portable/`、`dist-msix/` 与 `dist-android/` 均已按 v2.7.1 重建（2026-12-22 构建）：NSIS 安装包 `零界零信任WebVPN_2.7.1_x64-setup.exe`（28.1 MB）、绿色版目录 / zip（42.5 MB）、单文件 EXE（40.5 MB）、`dist-msix/ZeroBound-2.7.1-x64.msix`（43.8 MB，清单 `2.7.1.0`）、`dist-android/ZeroBound-Android-2.7.1.apk`（66 KB，versionCode 20701）。目录中保留的 `2.5.0`、`2.6.1`、`2.7.0` 文件为历史产物，可按需清理。
