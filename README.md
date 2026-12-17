# 零界零信任WebVPN · 应用安全接入门户

> **零界零信任WebVPN**（ZeroBound）—— 以应用级零信任重建内网访问边界，让每一次访问都经过身份鉴别、权限判定与策略校验。
>
> 一套部署在内网、可对内提供统一入口的 **应用级零信任访问网关（WebVPN）**：员工只需一个统一入口完成身份认证与授权即可安全访问被授权的内网 Web 应用；管理员通过细粒度 RBAC、访问策略、MFA、审计与告警持续管控所有访问。同时提供基于 Tauri v2 的 Windows 桌面客户端（绿色版 / 单文件 EXE / MSIX）。

![零界零信任WebVPN](web/public/logo-full.svg)

## 界面预览

| 登录 | 应用门户 |
|---|---|
| ![登录](store/screenshots/01-login.png) | ![应用门户](store/screenshots/02-portal.png) |

| 管理后台 · 运行概览 | 管理后台 · 账号管理 |
|---|---|
| ![运行概览](store/screenshots/03-admin-dashboard.png) | ![账号管理](store/screenshots/04-admin-users.png) |

| 管理后台 · 内网应用 | 管理后台 · 系统设置 |
|---|---|
| ![内网应用](store/screenshots/05-admin-apps.png) | ![系统设置](store/screenshots/06-admin-settings.png) |

## 文档导航

| 文档 | 用途 |
|---|---|
| [`docs/DEPLOY.md`](docs/DEPLOY.md) | 服务端部署、HTTPS 配置、桌面客户端打包与升级 |
| [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) | 技术栈选型、模块划分与关键实现原理 |
| [`docs/PROXY-SUPPORT.md`](docs/PROXY-SUPPORT.md) | 代理能力矩阵、受限场景与增强方向 |
| [`docs/TAURI-DESKTOP.md`](docs/TAURI-DESKTOP.md) | 桌面端架构、资源白名单与构建说明 |
| [`docs/PRD.md`](docs/PRD.md) | 产品需求文档 |
| [`docs/ui-guidelines.html`](docs/ui-guidelines.html) | 界面设计规范 |
| [`docs/phase2-features.html`](docs/phase2-features.html) | 二期功能说明 |
| [`docs/PRIVACY.md`](docs/PRIVACY.md) | 隐私政策（Microsoft Store 隐私政策 URL 使用此页） |
| [`docs/FEASIBILITY-CLIENT-SERVER.md`](docs/FEASIBILITY-CLIENT-SERVER.md) | **未来规划（暂不实施）**：通用客户端（Windows / Android）与服务端 / 客户端双模式单包的可行性分析 |
| [`store/SUBMISSION.md`](store/SUBMISSION.md) | 微软商店提交材料：列表文案、认证说明、截图、许可与提交清单 |
| [`tests/proxy-rewrite-page/`](tests/proxy-rewrite-page/) | 代理改写自检页（HTML/CSS/JS 多文件测试页，离线可运行） |
| [`CHANGELOG.md`](CHANGELOG.md) | 版本变更记录 |

---

## 一、它解决什么问题

传统 VPN 一旦接入，终端往往获得整个内网网段的访问能力，权限粗放、难以审计。零界零信任WebVPN 把访问控制下沉到**每一个应用**：

- **先认证、后授权、再连接**：每个代理请求都实时校验会话、应用授权与访问策略，而不是一次登录放行所有流量。
- **用应用而不是网络做边界**：用户只看到被授权的应用，访问粒度到单个 Web 应用。
- **无需安装 VPN 客户端**：浏览器即可访问；也可选用 Tauri 桌面客户端获得原生桌面应用体验。
- **可观测**：登录、访问、运行三类日志 + 异常告警，满足等保与审计要求。

## 二、核心特性

| 分类 | 能力 |
|---|---|
| 身份认证 | 账号密码 + 图形验证码、失败锁定、TOTP 双因素认证（MFA）、恢复码、可信设备，可选邮箱验证码二次验证；默认管理员凭据提示与首次登录强制改密 |
| 授权模型 | RBAC（用户/角色/应用）+ Direct Grant（按账号直接分配应用），两种授权方式自动合并 |
| 应用接入 | 反向代理任意内网 Web 应用，路径前缀重写、HTML/Location/Set-Cookie 改写、WebSocket、自定义 Header 规则、内层 HTTP 代理、连通性检测 |
| 安全增强 | 基于 IP/CIDR 与时段、URL 的访问策略引擎；网页水印；敏感数据脱敏；SSO 表单代填 |
| 审计与告警 | 登录日志、应用访问日志、运行日志（分级 + 文件）、CSV 导出；登录失败/高频访问等告警，支持 Webhook（企业微信）与邮件通知 |
| 传输安全 | 可选 HTTPS（环境变量或后台粘贴证书）、强制 HTTPS 跳转、安全 Cookie |
| 服务访问配置 | 后台可视化设置监听端口与绑定 IP（仅本机 / 所有网卡 / 指定网卡 IP），热切换并自动回滚，环境变量锁定只读 |
| 桌面客户端 | Tauri v2 无边框窗口 + 自绘标题栏、内嵌 Node sidecar、默认 `127.0.0.1:18080`；托盘状态显示、单实例、关闭最小化托盘；支持绿色免安装（目录 / 单文件 EXE / MSIX） |
| 界面 | Vue 3 + Element Plus + TDesign，Fluent 设计令牌，浅/深主题与系统跟随、减少动效、高 DPI 与无障碍适配 |

## 三、技术栈

| 层 | 技术 |
|---|---|
| 后端 | Node.js 22 + Express 4 + http-proxy-middleware 3 + helmet + cookie-parser + svg-captcha |
| 存储 | SQLite（优先 `better-sqlite3`，不可用时回退 Node 内置 `node:sqlite`），WAL 模式 |
| 前端 | Vue 3 + Vite 6 + Vue Router 4 + Element Plus + TDesign Vue Next |
| 桌面端 | Tauri v2（Rust 启动器 + Node sidecar + 托盘/单实例/自绘标题栏；NSIS 安装包 / 绿色版 / MSIX） |
| 测试 | 11 组 Node 端到端回归脚本（`server/tests/`，`npm test` 一键执行并汇总）+ 1 组手动烟测 |

详细实现原理见 [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md)。

## 四、目录结构

```
.
├── README.md / CHANGELOG.md      # 产品介绍与版本变更记录
├── LICENSE                       # Apache License 2.0 全文
├── NOTICE                        # 版权与商标声明（Apache-2.0 §4d）
├── THIRD-PARTY-NOTICES.md        # 第三方组件许可清单（自动生成）
├── .gitignore / .gitattributes   # Git 忽略与换行约定
├── msix.identity.example.json    # 商店身份配置模板（复制为 msix.identity.json 后填写，本地文件不入库）
├── package.json                  # 根脚本与版本定义
├── build-desktop.bat             # 一键构建入口（Windows）
├── docs/                         # 文档
│   ├── ARCHITECTURE.md           # 架构与实现原理
│   ├── DEPLOY.md                 # 部署、HTTPS、打包与升级
│   ├── PROXY-SUPPORT.md          # 代理能力矩阵
│   ├── TAURI-DESKTOP.md          # 桌面端构建说明
│   ├── PRIVACY.md                # 隐私政策（中英双语）
│   ├── PRD.md                    # 产品需求文档
│   ├── ui-guidelines.html        # UI 设计规范
│   └── phase2-features.html      # 二期功能说明
├── store/                        # 微软商店提交材料
│   ├── SUBMISSION.md             # 列表文案、认证说明、IARC、许可、提交步骤
│   └── screenshots/              # 商店截图（1920×1080 PNG）
├── server/                       # 后端服务
│   ├── src/                      # 后端模块（入口 / API / 鉴权 / 数据库 / 代理 / 策略 / 告警等）
│   ├── tests/                    # 端到端测试（run-all.js 汇总入口）
│   └── data/                     # SQLite 数据库（运行时生成，勿提交）
├── web/                          # 前端（Vue3 + Vite）
│   ├── public/logo-*.svg         # 品牌 Logo
│   └── src/
│       ├── views/                # 首页、登录、门户、个人中心、管理后台各页
│       ├── components/           # TitleBar / BrandLogo / VersionInfo / HelpTip / ThemeSwitcher
│       ├── desktop.js            # 桌面壳探测与窗口控制封装
│       ├── theme.css / tdesign.css / styles.css
│       └── version.js            # 品牌与版本常量（全站统一名称来源）
├── src-tauri/                    # Tauri v2 桌面客户端
│   ├── src/                      # Rust 启动器：sidecar + 托盘 + 窗口 + 标题栏命令
│   ├── tauri.conf.json           # 打包配置（NSIS）
│   ├── capabilities/             # 权限能力
│   ├── icons/                    # 应用图标
│   └── resources/                # 打包时注入的运行时资源（gitignore）
├── scripts/
│   ├── build-desktop.js          # 一键构建：工具链 + 资源 + Tauri 打包
│   ├── build-portable.js         # Windows 目录绿色版（zip）
│   ├── build-portable-exe.js     # 单文件自解压 EXE
│   ├── build-msix.js             # MSIX 打包（商店提交 / 绿色免安装）
│   ├── capture-store-screenshots.js  # 演示数据 + 无头浏览器截取商店截图
│   ├── generate-third-party-notices.js # 生成 THIRD-PARTY-NOTICES.md
│   ├── msix-assets.ps1           # MSIX 商店图标生成
│   ├── sfx-launcher.rs           # 单文件 EXE 自解压 stub
│   ├── generate-icons.js         # 生成应用图标（零依赖）
│   └── prepare-tauri-resources.js# 打包前暂存运行时资源（白名单）
├── tests/
│   └── proxy-rewrite-page/       # 代理改写自检页（离线测试页面）
└── dist-portable/ · dist-msix/   # 绿色版与 MSIX 产物（gitignore，不入仓库）
```

**不入库内容**：依赖（`node_modules/`）、构建产物（`dist/`、`src-tauri/target/`、`src-tauri/resources/`、`src-tauri/binaries/`、`dist-portable/`、`dist-msix/`）、运行数据（`server/data/*.db`、日志）、本地凭据/证书（`.env`、`*.pem`、`msix.identity.json` 等）与工具会话产物（`.miora`、`.workbuddy/`、`store/screenshots/_work/`）。

**发行包内容白名单**：绿色版 / MSIX / NSIS 只包含 `server/src`、`server/package.json`、`server/node_modules`、`web/dist`、`LICENSE`、`NOTICE`、`THIRD-PARTY-NOTICES.md`；测试脚本与临时日志不会进入发行包。

## 五、快速开始

**环境要求**：Node.js ≥ 22.5（需内置 `node:sqlite`）。

```bash
# 1) 启动后端
cd server
npm install
npm start

# 2) 另开终端，启动前端开发服务器（可选；生产可直接用后端托管的 dist）
cd web
npm install
npm run dev
```

浏览器访问 `http://127.0.0.1:8080/login`。

**初始账号**：`admin` / `Admin@123456`。初始管理员仍使用默认密码时登录页会显示该账号密码并支持一键填入；**首次登录须强制修改初始密码**，改密后提示自动隐藏。

> 若 `web/dist` 已构建，后端会直接托管前端静态文件，访问 `http://127.0.0.1:8080/` 即可，无需单独启动 Vite。

**回归测试**：`cd server && npm test`（11 组套件顺序执行并汇总；各套件自带临时端口与数据库，不影响正在运行的服务）。

## 六、桌面客户端与商店发布

- **构建**：`npm run build:desktop:fast` → `npm run build:portable` → `npm run build:portable-exe` → `npm run build:msix`，详见 [`docs/TAURI-DESKTOP.md`](docs/TAURI-DESKTOP.md) 与 [`docs/DEPLOY.md`](docs/DEPLOY.md)。
- **商店材料**：列表文案、认证说明、年龄分级、截图与提交步骤见 [`store/SUBMISSION.md`](store/SUBMISSION.md)。
- **隐私政策**：<https://github.com/qiaoyukeji/Zerobound/blob/main/docs/PRIVACY.md>
- **截图重制**：`npm run screenshots`（独立演示数据库 + 无头 Chromium，输出到 `store/screenshots/`）。
- **界面约定**：桌面客户端启动直接进入登录页（不展示营销首页）；标题栏由前端自绘；登录页不展示开发者邮箱与端口信息；浏览器部署形态仍保留产品介绍首页与运行信息展示。

## 七、品牌与访问路径

产品名称 **零界零信任WebVPN**：「零」取自零信任（Never Trust, Always Verify），「界」指网络访问边界——以应用级零信任重建访问边界，取代传统 VPN 一旦接入即全网打通的粗放模式；后缀「零信任WebVPN」直接说明产品形态。所有文档、界面、安装包与日志统一使用该完整名称。Logo 为盾形内嵌接入枢纽，位于 `web/public/logo-mark.svg`、`web/public/logo-full.svg`。

访问路径：浏览器部署时，根路径 `/` 为产品功能介绍页，点击「登录门户」进入 `/login`，登录成功后进入 `/portal` 应用门户；桌面客户端启动后直接进入登录页。

## 八、版本管理（Git）

- 远程仓库：`origin` → <https://gitee.com/qiaoyukeji/Zerobound>；`github` → <https://github.com/qiaoyukeji/Zerobound>（`main` 为稳定主线）。
- **换行约定**：`.gitattributes` 统一文本为 LF（`.bat` 保留 CRLF），二进制资源禁用转换。
- **分支与提交**：功能分支 `feature/xxx`、修复 `fix/xxx`，发布打 `vX.Y.Z` 标签；提交信息采用 `type: 描述`（如 `feat: 新增应用直连授权`）。
- **目录约定**：文档统一放 `docs/`，商店相关放 `store/`，测试放 `server/tests/` 与 `tests/`；根目录只保留入口文件（README、LICENSE、NOTICE、CHANGELOG 与构建配置）。

## 九、许可证

本项目以 **Apache License 2.0** 许可发布，版权归 **查文文（Zha Wenwen）** 所有。

- 许可全文：[`LICENSE`](LICENSE) ｜ <https://www.apache.org/licenses/LICENSE-2.0>
- 版权与商标声明：[`NOTICE`](NOTICE)（「零界」「零界零信任WebVPN」「ZeroBound」为版权人的产品名称与商标，Apache-2.0 不授予商标使用权）
- 第三方组件许可：[`THIRD-PARTY-NOTICES.md`](THIRD-PARTY-NOTICES.md)（含内置 Node.js 运行时、npm 依赖与 Rust crates；可用 `npm run notices` 重新生成）

在遵守 Apache-2.0 的前提下，你可以自由使用、修改与再分发本软件（包括商业用途），需保留版权声明、许可文本与 NOTICE，并对修改过的文件作出说明。软件按「现状」提供，不附带任何明示或暗示的担保。

## 十、未来规划（暂不实施）

以下方向仅完成可行性分析并归档，**当前版本（v2.4.0）不实施**，保持现有「服务端与桌面端一体」的交付形态。启动实施前需先拍板方案并补齐公网安全前置项，详见 [`docs/FEASIBILITY-CLIENT-SERVER.md`](docs/FEASIBILITY-CLIENT-SERVER.md)。

| 规划项 | 概要 | 状态 |
|---|---|---|
| 通用客户端（Windows / Android 等） | 客户端填写服务端公网 IP 或域名即可登录并使用门户、应用与功能配置；服务端仍是唯一数据源与策略中心，内网应用仍经服务端反向代理 | 📋 未来规划 · 暂不实施 |
| 桌面端服务端 / 客户端双模式单包 | 一个安装包首次启动选择「服务端」或「客户端」，隐藏另一套页面，设置（托盘 / 后台）中可切换并重启生效 | 📋 未来规划 · 暂不实施 |
| 可行性结论 | 技术可行，估算 25–37 人日（桌面双模式 + 服务端跨端改造 + Android MVP），不含软著与商店审核周期；关键前置：按 IP 限流、公网关闭 `/api/login-hint`、强制 HTTPS、桌面标题栏 IPC 实机验证 | ✅ 分析已完成 |
