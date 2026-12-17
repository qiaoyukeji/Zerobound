# 零界零信任WebVPN · 应用安全接入门户

> **零界零信任WebVPN**（零信任 · 访问边界）—— 以应用级零信任重建内网访问边界，让每一次访问都经过身份鉴别、权限判定与策略校验。
>
> 一套部署在内网、可访问公网的 **应用级零信任访问网关（WebVPN）**。员工只需一个统一入口完成身份认证与授权，即可安全访问各类内网 Web 应用；管理员通过细粒度 RBAC、访问策略、MFA、审计与告警对所有访问进行持续管控。同时提供基于 Tauri 的 Windows 桌面客户端。

![零界零信任WebVPN](web/public/logo-full.svg)

## 文档导航

| 文档 | 用途 |
|---|---|
| [`README.md`](README.md) | 产品介绍、核心能力、快速开始与目录说明 |
| [`DEPLOY.md`](DEPLOY.md) | 服务端部署、HTTPS 配置、桌面客户端打包与升级 |
| [`ARCHITECTURE.md`](ARCHITECTURE.md) | 技术栈选型、模块划分与关键实现原理 |
| [`PROXY-SUPPORT.md`](PROXY-SUPPORT.md) | 代理能力矩阵、受限场景与增强方向 |
| [`CHANGELOG.md`](CHANGELOG.md) | 版本变更记录 |
| [`资料/`](资料/) | 产品需求文档、UI 设计规范、测试报告与二期功能说明 |

---

## 一、它解决什么问题

传统 VPN 一旦接入，终端往往获得整个内网网段的访问能力，权限粗放、难以审计。零界零信任WebVPN 把访问控制下沉到**每一个应用**：

- **先认证、后授权、再连接**：每个代理请求都实时校验会话、应用授权与访问策略，而不是一次登录放行所有流量。
- **用应用而不是网络做边界**：用户只看到被授权的应用，访问粒度到单个 Web 应用。
- **无需安装 VPN 客户端**：浏览器即可访问；也可选用 Tauri 桌面客户端获得类似桌面应用的体验。
- **可观测**：登录、访问、运行三类日志 + 异常告警，满足等保与审计要求。

## 二、核心特性

| 分类 | 能力 |
|---|---|
| 身份认证 | 账号密码 + 图形验证码、失败锁定、TOTP 双因素认证（MFA）、恢复码、可信设备、密码复杂度策略 |
| 授权模型 | RBAC（用户/角色/应用）+ Direct Grant（按账号直接分配应用），两种授权方式自动合并 |
| 应用接入 | 反向代理任意内网 Web 应用，路径前缀重写、HTML/Location/Set-Cookie 改写、WebSocket、自定义 Header 规则、内层 HTTP 代理、连通性检测 |
| 安全增强 | 基于 IP/CIDR 与时段、URL 的访问策略引擎；网页水印；敏感数据脱敏；SSO 表单代填 |
| 审计与告警 | 登录日志、应用访问日志、运行日志（分级 + 文件）、CSV 导出；登录失败/高频访问等告警，支持 Webhook（企业微信）与邮件通知 |
| 传输安全 | 可选 HTTPS（环境变量或后台粘贴证书）、强制 HTTPS 跳转、安全 Cookie |
| 体验 | Vue3 + Element Plus + TDesign 双组件库，Fluent 设计令牌，浅/深主题，高 DPI 与无障碍适配 |
| 客户端 | Tauri v2 桌面壳，内嵌 Node sidecar，默认 `127.0.0.1:18080`、加载本地回环；托盘图标实时显示服务状态、单实例、关闭最小化托盘；支持绿色免安装（目录 / 单文件 EXE / MSIX） |
| 服务访问配置 | 后台可视化设置监听端口与绑定 IP（仅本机 / 所有网卡 / 指定网卡 IP），热切换并自动回滚；登录页、门户页、后台顶栏展示当前访问地址与端口 |

## 三、技术栈

| 层 | 技术 |
|---|---|
| 后端 | Node.js 22 + Express 4 + http-proxy-middleware 3 + helmet + cookie-parser + svg-captcha |
| 存储 | SQLite（优先 `better-sqlite3`，不可用时回退 Node 内置 `node:sqlite`），WAL 模式 |
| 前端 | Vue 3 + Vite 6 + Vue Router 4 + Element Plus + TDesign Vue Next |
| 桌面端 | Tauri v2（Rust 启动器 + Node sidecar + 托盘/单实例；NSIS 安装包 / 绿色版 / MSIX） |
| 测试 | 11 组 Node 端到端脚本（smoke / functional / phase2 / https / proxy-enhance / password-policy / logger / grant-path / security / email-otp / service） |

详细实现原理见 [`ARCHITECTURE.md`](ARCHITECTURE.md)。

## 四、目录结构

```
.
├── README.md / CHANGELOG.md      # 产品介绍与版本变更记录
├── DEPLOY.md                     # 部署安装文档
├── ARCHITECTURE.md               # 技术栈与功能实现说明
├── PROXY-SUPPORT.md              # 代理能力矩阵
├── .gitignore / .gitattributes   # Git 忽略与换行约定
├── msix.identity.example.json    # 微软商店身份配置模板（复制为 msix.identity.json 后填写）
├── package.json                  # 根脚本与版本定义
├── server/                       # 后端服务
│   ├── src/                      # 14 个模块（入口 / API / 鉴权 / 数据库 / 代理 / 策略 / 告警等）
│   └── data/                     # SQLite 数据库（运行时生成，勿提交）
├── web/                          # 前端（Vue3 + Vite）
│   ├── public/logo-*.svg         # 品牌 Logo（零界零信任WebVPN）
│   └── src/
│       ├── views/                # 首页、登录、门户、个人中心、管理后台各页
│       ├── components/           # BrandLogo / VersionInfo / HelpTip / ThemeSwitcher
│       ├── theme.css / tdesign.css / styles.css
│       └── version.js            # 品牌与版本常量（全站统一名称来源）
├── src-tauri/                    # Tauri v2 桌面客户端
│   ├── src/                      # Rust 启动器：拉起 Node sidecar + 创建窗口
│   ├── tauri.conf.json           # 打包配置（NSIS）
│   ├── icons/                    # 应用图标（由 scripts/generate-icons.js 生成）
│   ├── resources/app/            # 打包时注入的 server + web/dist
│   └── target/                   # 构建产物（勿提交）
├── scripts/
│   ├── build-desktop.js          # 一键构建：工具链 + 资源 + Tauri 打包
│   ├── build-portable.js         # Windows 目录绿色版
│   ├── build-portable-exe.js     # 单文件自解压 EXE
│   ├── build-msix.js             # MSIX 打包（微软商店提交 / 绿色免安装）
│   ├── msix-assets.ps1           # MSIX 商店图标生成
│   ├── sfx-launcher.rs           # Rust 零依赖自解压 stub
│   ├── generate-icons.js         # 生成应用图标（零依赖）
│   └── prepare-tauri-resources.js# 打包前拷贝前后端产物
├── 资料/
│   ├── 产品需求文档.txt          # PRD 原文
│   ├── UI设计规范.html           # 界面设计规范
│   ├── Tauri桌面版构建说明.md    # 桌面端构建备忘
│   ├── 二期功能说明.html         # 二期对标功能说明
│   ├── 功能测试与优化报告.html   # 一轮功能测试记录
│   ├── 功能完善度对照报告.html   # 功能对照检查
│   ├── 微软商店提交材料.md       # 商店列表文案、认证说明、截图清单与提交检查表
│   └── 隐私政策.html             # 可发布的隐私政策页面（用于商店隐私政策 URL）
└── dist-portable/ · dist-msix/   # 绿色版与 MSIX 产物（gitignore，不入仓库）
```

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

## 六、核心能力一览

- **统一门户与反向代理**：登记内网 Web 应用，路径级代理访问，HTML/Location/Cookie 改写、WebSocket 升级、自定义 Header、内层代理。
- **身份与权限**：账号密码 + 图形验证码、失败锁定、RBAC 角色授权 + 用户直连授权双通道、会话管理。
- **零信任增强**：TOTP 双因素 + 恢复码 + 可信设备、IP/CIDR/时段访问策略、网页水印、数据脱敏、SSO 表单代填。
- **审计与运维**：登录/访问/运行三类日志、分级日志 + 文件日志、CSV 导出、异常行为告警与通知。
- **传输安全**：可选 HTTPS（后台粘贴证书或环境变量）、强制 HTTPS 跳转。
- **桌面客户端**：Tauri v2 封装，默认 `127.0.0.1:18080` 启动本地服务并内嵌 WebView；托盘图标显示运行状态、单实例、关闭最小化到托盘；提供绿色版目录 / 单文件 EXE / MSIX（免安装，下载即运行，可上架微软商店）。
- **服务端口与绑定 IP 可配**：管理后台「系统设置 → 服务访问」可修改监听端口与绑定 IP 并热生效，展示所有可访问地址；登录页、门户与后台顶栏同步展示当前访问地址。
- **门户分区与分类**：门户将"通知公告"与"内网应用"分区展示，应用可按后台自定义分类分组；公告支持富文本编辑与置顶。

> 关于"能代理哪些应用、不支持哪些、后续可增强什么"，详见 [PROXY-SUPPORT.md](PROXY-SUPPORT.md)（代理能力矩阵）。

## 七、品牌说明

产品名称 **零界零信任WebVPN**："零"取自零信任（Never Trust, Always Verify），"界"指网络访问边界——产品以应用级零信任重建访问边界，取代传统 VPN 一旦接入即全网打通的粗放模式；后缀"零信任WebVPN"直接说明产品形态，确保一眼看懂用途。所有文档、界面、安装包与日志统一使用该完整名称，不再使用简称或英文名。Logo 为盾形内嵌接入枢纽，象征"以零信任守护内网应用接入边界"。品牌资源位于 `web/public/logo-mark.svg`、`web/public/logo-full.svg`。

访问路径：浏览器打开根路径 `/` 首先看到**产品功能介绍页**，点击"登录门户"进入 `/login`；登录成功后进入 `/portal` 应用门户。桌面客户端启动后直接进入登录页。

## 八、版本管理（Git）

仓库已初始化，默认分支为 `main`，首次提交为 `e660a56`（v2.1.0 全量入库）。

- **不入库内容**：由 `.gitignore` 统一排除 `node_modules/`、构建产物（`dist/`、`src-tauri/target/`、`src-tauri/binaries/`、`src-tauri/resources/`）、运行数据库 `server/data/*.db`、日志与 `.env`/证书等凭据。运行数据请勿提交，避免泄露账号哈希或 MFA 密钥。
- **换行约定**：`.gitattributes` 统一文本为 LF（Windows 批处理文件 `.bat` 保留 CRLF），二进制资源禁用转换。
- **分支约定**：`main` 为稳定主线；功能开发使用 `feature/xxx`，修复使用 `fix/xxx`，发布打 `vX.Y.Z` 标签。
- **提交信息**：采用 `type: 描述` 形式，例如 `feat: 新增应用直连授权`、`fix: 修复代理路径重复`、`docs: 补充部署文档`。
- **常用命令**：

```bash
git status                      # 查看工作区状态
git add -A && git commit -m "feat: 描述"   # 提交变更
git tag -a v2.1.0 -m "发布 2.1.0"          # 打发布标签
git log --oneline --graph --decorate       # 查看提交历史
```

如需推送到远端：`git remote add origin <仓库地址>`，然后 `git push -u origin main`。

## 九、许可证

本项目为内部/演示用途，依赖的第三方开源组件（Express、Vue、Element Plus、TDesign、http-proxy-middleware 等）各自遵循其开源许可证。
