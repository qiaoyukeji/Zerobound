# 零界零信任WebVPN · 应用安全接入门户

> **零界零信任WebVPN**（ZeroBound）—— 以应用级零信任重建内网访问边界，让每一次访问都经过身份鉴别、权限判定与策略校验。
>
> 一套部署在内网、可对内提供统一入口的 **应用级零信任访问网关（WebVPN）**：员工只需一个统一入口完成身份认证与授权即可安全访问被授权的内网 Web 应用；管理员通过细粒度 RBAC、访问策略、MFA、审计与告警持续管控所有访问。同时提供基于 Tauri v2 的 Windows 桌面客户端（绿色版 / 单文件 EXE / MSIX）与 Android 客户端（APK，填写服务端对外地址即可使用）。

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
| [`docs/USER-MANUAL.md`](docs/USER-MANUAL.md) | **软件操作使用手册**：日常使用、操作流程、与第三方软件配合、典型场景示例与常见问题（面向普通用户与管理员） |
| [`docs/SPEC.md`](docs/SPEC.md) | **需求规格说明书**：目标、方案决策、功能验收标准、非功能要求、边界风险与追踪矩阵 |
| [`docs/PERFORMANCE.md`](docs/PERFORMANCE.md) | **并发性能压测报告**：测试方法、实测 RPS / 延迟 / 资源占用、容量建议与优化措施 |
| [`docs/testing/TEST-REPORT-2026-12-22.md`](docs/testing/TEST-REPORT-2026-12-22.md) | **2026-12-22 测试报告**：全量功能（201 条）、安全性审计（66 条）与压力测试结果、缺陷与建议 |
| [`docs/DEPLOY.md`](docs/DEPLOY.md) | 服务端部署、HTTPS 配置、桌面客户端打包与升级 |
| [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) | 技术栈选型、模块划分与关键实现原理 |
| [`docs/PROXY-SUPPORT.md`](docs/PROXY-SUPPORT.md) | 代理能力矩阵、受限场景与增强方向 |
| [`docs/TAURI-DESKTOP.md`](docs/TAURI-DESKTOP.md) | 桌面端架构、资源白名单与构建说明 |
| [`docs/PRD.md`](docs/PRD.md) | 产品需求文档（项目背景、目标与原始需求） |
| [`docs/ui-guidelines.html`](docs/ui-guidelines.html) | 界面设计规范 |
| [`docs/phase2-features.html`](docs/phase2-features.html) | 二期功能说明 |
| [`docs/PRIVACY.md`](docs/PRIVACY.md) | 隐私政策（Microsoft Store 隐私政策 URL 使用此页） |
| [`docs/FEASIBILITY-CLIENT-SERVER.md`](docs/FEASIBILITY-CLIENT-SERVER.md) | 通用客户端与双模式单包可行性分析（Android 客户端已按路线 A 于 v2.6.0 实现，Windows 双模式仍暂不实施） |
| [`docs/ANDROID.md`](docs/ANDROID.md) | **Android 客户端**：构建、安装、填写服务端地址与真机验证清单 |
| [`docs/SSO-INTEGRATION-ASSESSMENT.md`](docs/SSO-INTEGRATION-ASSESSMENT.md) | **第三方单点登录（SSO）接入评估**：现状缺口、OIDC / SAML / LDAP 方案对比、改动范围与工作量（评估结论，当前未实施；已列入后续计划、近期不实施） |
| [`store/SUBMISSION.md`](store/SUBMISSION.md) | 微软商店提交材料：列表文案、认证说明、截图、许可与提交清单 |
| [`tests/proxy-rewrite-page/`](tests/proxy-rewrite-page/) | 代理改写自检页（HTML/CSS/JS 多文件测试页，离线可运行） |
| [`CHANGELOG.md`](CHANGELOG.md) | 版本变更记录（Keep a Changelog 格式） |
| [`rules.md`](rules.md) | 文档维护与协作规则（命名统一 `rules.md`；SPEC / CHANGELOG / TODO / 记忆文档与收尾检查） |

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
| 授权模型 | RBAC（用户/角色/应用）+ Direct Grant（按账号直接分配应用）+ 账号分组（单位 / 部门 / 科室多层嵌套，下级成员自动继承上级分组授权），三种授权方式 UNION 自动合并 |
| 门户与后台体验 | 通知公告逐条发布 / 编辑 / 删除 / 置顶，门户置顶优先；后台「系统设置 → 门户文案」可自定义门户左上角名称、主标题 / 副标题、公告区 / 应用区标题与页脚说明（留空回退默认）；管理后台左侧导航按功能分组拉开间距；页面标题、按钮与侧栏菜单提供「?」解释提示；登录页、门户、个人中心与后台统一底部信息栏（版权、Apache-2.0 许可、隐私政策、版本与构建日期）并实时展示当前页面 URL，支持复制与在系统浏览器打开；品牌英文名 `ZeroBound` 与标语「以零信任重建访问边界」全站展示 |
| 应用接入 | 反向代理任意内网 Web 应用，路径前缀重写、HTML/Location/Set-Cookie 改写、WebSocket、自定义 Header 规则、内层 HTTP 代理、连通性检测；**域名模式**可按 Host 接入原域名（保留 Host/路径/响应头，应用零改造，登录后跨域会话扇出）；**匿名回调路径**支持企业微信/钉钉/支付等第三方回调免登录直达（限流+审计）；**公网应用**可登记后在门户统一展示与授权，点击直接跳转（不经过网关代理） |
| 第三方单点登录 | 当前支持代理层 **SSO 表单代填**（面向不支持标准协议的老系统）；标准 OIDC / SAML 2.0 / LDAP 对接**尚未实现**，方案与工作量见 [`docs/SSO-INTEGRATION-ASSESSMENT.md`](docs/SSO-INTEGRATION-ASSESSMENT.md)（**已列入后续计划，近期不实施**） |
| 安全增强 | 基于 IP/CIDR 与时段、URL 的访问策略引擎；网页水印；敏感数据脱敏；SSO 表单代填 |
| 审计与告警 | 登录日志、应用访问日志、运行日志（分级 + 文件）、CSV 导出；登录失败/高频访问等告警，支持 Webhook（企业微信）与邮件通知 |
| 传输安全 | 可选 HTTPS（环境变量或后台粘贴证书）、强制 HTTPS 跳转、安全 Cookie |
| 服务访问配置 | 后台可视化设置监听端口与绑定 IP（仅本机 / 所有网卡 / 指定网卡 IP），热切换并自动回滚，环境变量锁定只读 |
| 桌面客户端 | Tauri v2 无边框窗口 + 自绘标题栏、内嵌 Node sidecar、默认 `127.0.0.1:18080`；托盘状态显示、单实例、关闭最小化托盘；门户 / 后台「打开应用」创建独立原生应用窗口（共享登录会话，关闭不影响主窗口与托盘），当前 URL 与隐私政策可用系统默认浏览器打开；支持绿色免安装（目录 / 单文件 EXE / MSIX） |
| 界面 | Vue 3 + Element Plus + TDesign，Fluent 设计令牌，浅/深主题与系统跟随、减少动效、高 DPI 与无障碍适配 |

## 三、技术栈

| 层 | 技术 |
|---|---|
| 后端 | Node.js 22 + Express 4 + http-proxy-middleware 3 + helmet + cookie-parser + svg-captcha |
| 存储 | SQLite（优先 `better-sqlite3`，不可用时回退 Node 内置 `node:sqlite`），WAL 模式 |
| 前端 | Vue 3 + Vite 6 + Vue Router 4 + Element Plus + TDesign Vue Next |
| 桌面端 | Tauri v2（Rust 启动器 + Node sidecar + 托盘/单实例/自绘标题栏；NSIS 安装包 / 绿色版 / MSIX） |
| 测试 | 17 组 Node 端到端回归脚本（`server/tests/`，`npm test` 一键执行并汇总，681 条断言）+ 界面冒烟测试（`npm run test:ui`，无头浏览器逐页检查 16 个页面，防白屏 / 卡死回归）+ 移动端后台走查（`npm run test:mobile`，3 个手机视口 × 12 个后台页面）；并发压测脚本 `npm run loadtest` |

详细实现原理见 [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md)。

## 四、目录结构

```
.
├── README.md / CHANGELOG.md      # 产品介绍与版本变更记录（Keep a Changelog）
├── rules.md                      # 文档维护与发布协作规则（统一命名）
├── LICENSE                       # Apache License 2.0 全文
├── NOTICE                        # 版权与商标声明（Apache-2.0 §4d）
├── THIRD-PARTY-NOTICES.md        # 第三方组件许可清单（自动生成）
├── .gitignore / .gitattributes   # Git 忽略与换行约定
├── msix.identity.example.json    # 商店身份配置模板（复制为 msix.identity.json 后填写，本地文件不入库）
├── package.json                  # 根脚本与版本定义
├── build-desktop.bat             # 一键构建入口（Windows）
├── docs/                         # 文档
│   ├── USER-MANUAL.md            # 软件操作使用手册（日常使用、操作流程、第三方配合与示例）
│   ├── SPEC.md                   # 需求规格、验收标准与追踪矩阵
│   ├── PERFORMANCE.md            # 并发压测报告与容量建议
│   ├── ARCHITECTURE.md           # 架构与实现原理
│   ├── DEPLOY.md                 # 部署、HTTPS、打包与升级
│   ├── PROXY-SUPPORT.md          # 代理能力矩阵
│   ├── TAURI-DESKTOP.md          # 桌面端构建说明
│   ├── PRIVACY.md                # 隐私政策（中英双语）
│   ├── PRD.md                    # 产品需求文档
│   ├── ANDROID.md                # Android 客户端构建、使用与真机验证
│   ├── SSO-INTEGRATION-ASSESSMENT.md  # 第三方单点登录（SSO）接入评估（未实施）
│   ├── FEASIBILITY-CLIENT-SERVER.md  # 通用客户端与双模式单包可行性分析
│   ├── internal/                 # 内部文档（TODO.md、MEMORY.md，不随公开库导出）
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
│       ├── components/           # TitleBar / BrandLogo / AppFooter / CurrentUrl / VersionInfo / HelpTip / ThemeSwitcher
│       ├── desktop.js            # 桌面壳探测、窗口控制、打开应用窗口与外部浏览器封装
│       ├── theme.css / tdesign.css / styles.css
│       └── version.js            # 品牌与版本常量（全站统一名称来源）
├── src-tauri/                    # Tauri v2 桌面客户端
│   ├── src/                      # Rust 启动器：sidecar + 托盘 + 窗口 + 标题栏命令
│   ├── build.rs                  # 构建脚本：声明命令清单（自动生成 ACL 权限，供远程页面 IPC 授权）
│   ├── tauri.conf.json           # 打包配置（NSIS）
│   ├── capabilities/             # 权限能力（主窗口 + 本机回环 / 私有网段 remote.urls 授权）
│   ├── permissions/              # 自动生成的命令权限定义（allow-win-control 等）
│   ├── icons/                    # 应用图标
│   └── resources/                # 打包时注入的运行时资源（gitignore）
├── android/                      # Android 客户端（纯 Java + 系统 WebView 壳，无三方依赖）
│   ├── app/src/main/java/        # MainActivity（WebView 壳）与 ServerAddress（地址规范化与探测）
│   ├── app/src/main/assets/      # setup.html 引导页、error.html 错误页
│   ├── app/src/main/res/         # 图标、主题、网络与快捷方式配置
│   └── gradle/ · gradlew          # Gradle 8.7 Wrapper（Android Gradle Plugin 8.5.2）
├── scripts/
│   ├── build-desktop.js          # 一键构建：工具链 + 资源 + Tauri 打包
│   ├── build-portable.js         # Windows 目录绿色版（zip）
│   ├── build-portable-exe.js     # 单文件自解压 EXE
│   ├── build-msix.js             # MSIX 打包（商店提交 / 绿色免安装）
│   ├── build-android.js          # Android 客户端构建与交付校验（输出 dist-android/*.apk）
│   ├── export-public.ps1         # 公开发布：从标签导出过滤后的干净快照到 GitHub / Gitee
│   ├── load-test.js              # 并发性能压测（隔离临时库 + 模拟上游，输出 RPS / 延迟 / 资源）
│   ├── capture-store-screenshots.js  # 演示数据 + 无头浏览器截取商店截图
│   ├── generate-third-party-notices.js # 生成 THIRD-PARTY-NOTICES.md
│   ├── msix-assets.ps1           # MSIX 商店图标生成
│   ├── sfx-launcher.rs           # 单文件 EXE 自解压 stub
│   ├── generate-icons.js         # 生成应用图标（零依赖）
│   ├── ui-smoke-test.js          # 界面冒烟测试（隔离临时库 + 无头 Chromium 逐页校验）
│   ├── ui-mobile-audit.js        # 移动端布局走查（3 个手机视口 × 12 个后台页面 + 弹窗）
│   └── prepare-tauri-resources.js# 打包前暂存运行时资源（白名单）
├── tests/
│   └── proxy-rewrite-page/       # 代理改写自检页（离线测试页面）
└── dist-portable/ · dist-msix/ · dist-android/   # 绿色版、MSIX 与 Android APK 产物（gitignore，不入仓库）
```

**不入库内容**：依赖（`node_modules/`）、构建产物（`dist/`、`src-tauri/target/`、`src-tauri/resources/`、`src-tauri/binaries/`、`dist-portable/`、`dist-msix/`）、运行数据（`server/data/*.db`、日志）、本地凭据/证书（`.env`、`*.pem`、`msix.identity.json` 等）与工具会话产物（`.miora`、`.workbuddy/`、`store/screenshots/_work/`）。其中 `docs/internal/` 属内部文档，仅保留在私有开发库，公开导出时会被剔除。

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

**回归测试**：`cd server && npm test`（17 组套件 / 681 条断言顺序执行并汇总；各套件自带临时端口与数据库，不影响正在运行的服务）。

**界面冒烟测试**：根目录 `npm run test:ui`（隔离临时数据库 + 无头 Chromium，遍历登录页、应用门户、个人中心、修改密码页及管理后台 12 个页面共 16 页，校验关键内容、非空正文、无未捕获异常 / `console.error` / 脚本资源加载失败；任一页面白屏或异常即非零退出）。前端另有渲染错误兜底页（`App.vue` `onErrorCaptured`）与首屏看门狗 / 分块重试机制。

**移动端布局走查**：根目录 `npm run test:mobile`（隔离临时数据库 + 无头 Chromium，在 360×640 / 390×844 / 430×932 三个手机视口下逐个打开管理后台 12 个页面与新增弹窗，校验无横向溢出、侧栏抽屉、固定列不遮挡、弹窗与表单适配；`AUDIT_SHOTS=<目录>` 可保存截图）。

**并发压测**：根目录执行 `npm run loadtest`（可加 `--users 50 --apps 30 --concurrency 30 --duration 10`），使用临时数据库与临时端口模拟多账号、多应用与登录突发，结束后自动清理；实测结果见 [`docs/PERFORMANCE.md`](docs/PERFORMANCE.md)。

**Android 客户端**：根目录执行 `npm run build:android`，产物为 `dist-android/ZeroBound-Android-2.7.1.apk`（不入库；需要 JDK 17 与 Android SDK 34，详见 [`docs/ANDROID.md`](docs/ANDROID.md)）。安装后填写 ZeroBound 服务端的对外地址（如 `192.168.1.20:8080` 或 `https://vpn.example.com`）即可连接并登录使用，无需在手机上部署任何服务端组件。

## 六、桌面客户端与商店发布

- **构建**：`npm run build:desktop:fast` → `npm run build:portable` → `npm run build:portable-exe` → `npm run build:msix`，详见 [`docs/TAURI-DESKTOP.md`](docs/TAURI-DESKTOP.md) 与 [`docs/DEPLOY.md`](docs/DEPLOY.md)。
- **商店材料**：列表文案、认证说明、年龄分级、截图与提交步骤见 [`store/SUBMISSION.md`](store/SUBMISSION.md)。
- **隐私政策**：<https://github.com/qiaoyukeji/Zerobound/blob/main/docs/PRIVACY.md>
- **截图重制**：`npm run screenshots`（独立演示数据库 + 无头 Chromium，输出到 `store/screenshots/`）。
- **界面约定**：桌面客户端启动直接进入登录页（不展示营销首页）；标题栏由前端自绘；登录页不展示开发者邮箱与端口信息；浏览器部署形态仍保留产品介绍首页与运行信息展示。

### Android 客户端

- **获取**：`npm run build:android` 生成 `dist-android/ZeroBound-Android-2.7.1.apk`（发布构建；缺发布签名材料时自动回退调试签名），详见 [`docs/ANDROID.md`](docs/ANDROID.md)。
- **连接方式**：首次打开填写 ZeroBound 服务端对外地址，客户端先校验该地址确为 ZeroBound 服务端（`/healthz`，被反代屏蔽时回退检查登录页），通过后进入远程登录页；登录后门户、公告、应用打开均在应用内完成。
- **地址规则**：支持 `IP`、`IP:端口`、`https://域名`、`http://主机:端口/子路径`；未写协议时先尝试 HTTPS、失败自动回退 HTTP；自签 HTTPS 证书需在应用内确认。
- **更换服务端**：在登录页 / 门户按返回键选择「更换服务器地址」，或从桌面图标长按快捷方式直达引导页。
- **最低系统**：Android 8.0（API 26），目标 Android 14（API 34）；仅申请网络与状态权限（Android 9 及以下额外申请存储权限用于下载文件）。

## 七、品牌与访问路径

产品名称 **零界零信任WebVPN**：「零」取自零信任（Never Trust, Always Verify），「界」指网络访问边界——以应用级零信任重建访问边界，取代传统 VPN 一旦接入即全网打通的粗放模式；后缀「零信任WebVPN」直接说明产品形态。所有文档、界面、安装包与日志统一使用该完整名称。Logo 为盾形内嵌接入枢纽，位于 `web/public/logo-mark.svg`、`web/public/logo-full.svg`。

访问路径：浏览器部署时，根路径 `/` 为产品功能介绍页，点击「登录门户」进入 `/login`，登录成功后进入 `/portal` 应用门户；桌面客户端启动后直接进入登录页。

## 八、版本管理与发布（Git）

- **双库结构**：日常开发与提交在**私有主库**（阿里云 Codeup，远端名 `codeup`）进行，私有库是唯一事实来源；**公开库**为 GitHub（远端名 `github`，主发布站）与 Gitee（远端名 `origin`，国内镜像），只接收经审核导出的版本快照，不接受日常提交或回写。
- **分支与提交**：`main` 为稳定主线，功能分支 `feature/xxx`、修复 `fix/xxx`；提交遵循 Conventional Commits（`feat:` / `fix:` / `docs:` / `refactor:` / `test:` / `chore:` / `perf:` / `security:`），一次提交一个逻辑变更；禁止提交密钥、证书、商店身份配置与运行数据。
- **版本与标签**：遵循语义化版本；发布时在发布提交上打 `vX.Y.Z` 标签；版本号需六处同步（`package.json`、`server/package.json`、`web/package.json`、`src-tauri/Cargo.toml`、`src-tauri/tauri.conf.json`、`web/src/version.js`），MSIX 使用四段 `X.Y.Z.0`。
- **公开导出**：
  ```powershell
  # 先演练：查看将被剔除的内部 / 凭据 / 构建产物清单
  powershell -NoProfile -ExecutionPolicy Bypass -File scripts/export-public.ps1 -Tag vX.Y.Z -DryRun
  # 确认后导出快照并推送到 GitHub 与 Gitee（不 force-push，不改写公开历史）
  powershell -NoProfile -ExecutionPolicy Bypass -File scripts/export-public.ps1 -Tag vX.Y.Z -Push
  ```
- **变更与文档约定**：`CHANGELOG.md` 遵循 Keep a Changelog；需求与验收标准见 [`docs/SPEC.md`](docs/SPEC.md)；文档维护、收尾检查与发布门禁见 [`rules.md`](rules.md)。
- **换行约定**：`.gitattributes` 统一文本为 LF（`.bat` 保留 CRLF），二进制资源禁用转换。
- **目录约定**：文档统一放 `docs/`（内部文档放 `docs/internal/`），商店相关放 `store/`，回归测试放 `server/tests/` 与 `tests/`，打包脚本放 `scripts/`；根目录保留入口文件（README、rules、LICENSE、NOTICE、CHANGELOG 与构建配置）。

## 九、许可证

本项目以 **Apache License 2.0** 许可发布，版权归 **qiaoyukeji.cn** 所有。

- 许可全文：[`LICENSE`](LICENSE) ｜ <https://www.apache.org/licenses/LICENSE-2.0>
- 版权与商标声明：[`NOTICE`](NOTICE)（「零界」「零界零信任WebVPN」「ZeroBound」为版权人的产品名称与商标，Apache-2.0 不授予商标使用权）
- 第三方组件许可：[`THIRD-PARTY-NOTICES.md`](THIRD-PARTY-NOTICES.md)（含内置 Node.js 运行时、npm 依赖与 Rust crates；可用 `npm run notices` 重新生成）

在遵守 Apache-2.0 的前提下，你可以自由使用、修改与再分发本软件（包括商业用途），需保留版权声明、许可文本与 NOTICE，并对修改过的文件作出说明。软件按「现状」提供，不附带任何明示或暗示的担保。

## 十、未来规划（暂不实施）

以下方向**暂不实施**：通用客户端中的 **Android 客户端已按「远程服务端地址 + 系统 WebView 壳」路线于 v2.6.0 实现**（见 [`docs/ANDROID.md`](docs/ANDROID.md)），Windows 双模式单包等其余方向（当前版本 v2.7.1）仍不实施，保持现有「服务端与桌面端一体」的交付形态。启动实施前需先拍板方案并补齐公网安全前置项，详见 [`docs/FEASIBILITY-CLIENT-SERVER.md`](docs/FEASIBILITY-CLIENT-SERVER.md)。

| 规划项 | 概要 | 状态 |
|---|---|---|
| 通用客户端（Windows / Android 等） | 客户端填写服务端公网 IP 或域名即可登录并使用门户、应用与功能配置；服务端仍是唯一数据源与策略中心，内网应用仍经服务端反向代理 | 📋 未来规划 · 暂不实施 |
| 桌面端服务端 / 客户端双模式单包 | 一个安装包首次启动选择「服务端」或「客户端」，隐藏另一套页面，设置（托盘 / 后台）中可切换并重启生效 | 📋 未来规划 · 暂不实施 |
| 可行性结论 | 技术可行，估算 25–37 人日（桌面双模式 + 服务端跨端改造 + Android MVP），不含软著与商店审核周期；关键前置：按 IP 限流、公网关闭 `/api/login-hint`、强制 HTTPS、桌面标题栏 IPC 实机验证（IPC 远程页面授权已在 v2.5.0 修复，待实机确认交互） | ✅ 分析已完成 |
