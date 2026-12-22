# 零界零信任WebVPN · Microsoft Store（微软商店）提交材料

> 适用版本：v2.7.1（MSIX 四段版本 `2.7.1.0`）｜ 更新日期：2026-12-22
> 上传包：`dist-msix/ZeroBound-2.7.1-x64.msix`
> **v2.7.1 发版说明（2026-12-22）**：版本号已升级至 `v2.7.1`，MSIX 四段版本 `2.7.1.0`（见 `msix.identity.json`）。2026-12-22 已按 v2.7.1 重建全部发行物：`node scripts/build-desktop.js --no-install --portable` 产出 NSIS 安装包、绿色版目录 / zip 与单文件 EXE；`npm run build:msix` 产出 `dist-msix/ZeroBound-2.7.1-x64.msix`（43.8 MB，布局 `layout-2.7.1.0/`）；`npm run build:android` 产出 `dist-android/ZeroBound-Android-2.7.1.apk`（versionCode 20701）。v2.7.1 用户可见变化见 [`CHANGELOG.md`](../CHANGELOG.md)（首页介绍更新、底部按钮与窄屏顶栏修复）。
> **说明**：`store/screenshots/` 仍为 2.5.0 时抓取的 6 张截图（页面样式未大变，可按需 `npm run screenshots` 重抓）。Android 端暂未上架任何应用商店（APK 直接分发）。
> 本文件按 Partner Center「提交 → 各页面」顺序整理，标注「可直接复制」的段落可原样粘贴。

---

## 0. 提交前检查清单

| 项目 | 状态 | 说明 |
|---|---|---|
| MSIX 提交包 | ✅ 已完成 | `dist-msix/ZeroBound-2.7.1-x64.msix`，清单身份与 Partner Center 一致，无占位警告 |
| 产品标识（Identity / Publisher） | ✅ 已完成 | 已写入本地 `msix.identity.json`（不入库），详见第 1 节 |
| 商店列表文案 | ✅ 已完成 | 见第 2 节，可直接复制 |
| 认证说明（中 / 英） | ✅ 已完成 | 见第 3 节，可直接复制 |
| 年龄分级问卷答案 | ✅ 已完成 | 见第 4 节（预期 3+ / Everyone） |
| 隐私政策链接 | ✅ 已完成 | 直接使用 GitHub 仓库文档：`https://github.com/qiaoyukeji/Zerobound/blob/main/docs/PRIVACY.md`（源文件 `docs/PRIVACY.md`） |
| 支持邮箱 / 支持页面 | ✅ 已填写 | `wenwenzha@outlook.com` / `https://github.com/qiaoyukeji/Zerobound`（如需更换请同步改隐私政策） |
| 商店截图 | ✅ 已完成 | 6 张 1920×1080 PNG，位于 `store/screenshots/`，可用 `npm run screenshots` 重新生成，见第 5 节 |
| 许可证方案 | ✅ 已采用 Apache-2.0 | 已补充 `LICENSE`、`NOTICE`、`THIRD-PARTY-NOTICES.md`，各 `package.json` / `Cargo.toml` 已标注 `Apache-2.0`；Partner Center「附加许可条款」按 7.3 填写 |

---

## 1. 包与产品标识

### 1.1 上传包

| 项 | 值 |
|---|---|
| 文件 | `dist-msix/ZeroBound-2.7.1-x64.msix`（43.8 MB） |
| 架构 | x64 |
| 版本 | `2.7.1.0` |
| 签名 | 无需自签（微软认证通过后由 Store 重签） |
| 最低系统 | Windows 10 1809（17763）x64 及以上 / Windows 11 |
| 运行时依赖 | 随包内置 Node.js 运行时与 SQLite；WebView2 Runtime（Windows 11 及已更新 Windows 10 自带） |
| 受限能力 | `rescap:runFullTrust`（桌面桥接应用启动随包本地后端所需，属标准用法，说明见 3.3） |

### 1.2 Partner Center 产品标识（已核对一致）

| 字段 | 值 |
|---|---|
| Package/Identity/Name | `F5E5ADD0.WebVPN` |
| Package/Identity/Publisher | `CN=DAFF72A7-C861-4CA0-A51D-46A21512EF66` |
| Package/Properties/PublisherDisplayName | `查文文` |
| Package Family Name（PFN） | `F5E5ADD0.WebVPN_cccrbn06xtbny` |
| Package SID | `S-1-15-2-3857592621-1753747129-1876041375-3273069663-2578494343-3164227798-3948172576` |

> 重新打包命令：`npm run build:msix`（读取根目录 `msix.identity.json`）。清单文件 `dist-msix/layout-2.7.1.0/AppxManifest.xml` 的 `Identity`、`DisplayName`、`PublisherDisplayName` 应与上表一致。

---

## 2. 商店列表（Store listing）

### 2.1 字段总表

| Partner Center 字段 | 填写内容 | 限制 | 状态 |
|---|---|---|---|
| 产品名称 | `零界零信任WebVPN` | 已预留 | ✅ |
| 简短描述 | 见 2.2 | ≤256 字符 | ✅ |
| 详细描述 | 见 2.3 | ≤10,000 字符 | ✅ |
| 此版本中的新增功能 | 见第 8 节 | ≤1,500 字符 | ✅ |
| 产品功能 | 见 2.4（10 条） | 最多 10 条 | ✅ |
| 关键词 | 见 2.5（7 个） | 每个 ≤40 字符，最多 7 个，总唯一词 ≤21 | ✅ |
| 版权和商标信息 | 见 2.6 | ≤200 字符 | ✅ |
| 开发者（Developed by） | `查文文` | ≤255 字符 | ✅ |
| 类别 | `Business`（商务）→ 子类 `Productivity`（生产力）；备选 `Utilities & tools` | 二选一 | ✅ |
| 定价 | 免费 | — | ✅ |
| 可用市场 | 所有 Microsoft Store 覆盖市场（默认） | — | ✅ |
| 语言 | `简体中文 (zh-CN)` | 至少 1 种 | ✅ |
| 隐私政策 URL | `https://github.com/qiaoyukeji/Zerobound/blob/main/docs/PRIVACY.md` | 必填 | ✅ |
| 支持邮箱 | `wenwenzha@outlook.com` | 公开展示 | ✅ |
| 支持页面 | `https://github.com/qiaoyukeji/Zerobound` | 可选 | ✅ |
| 附加许可条款 | 见 7.3（Apache License 2.0 声明文本，可填文本或链接） | ≤10,000 字符 | ✅ |
| 年龄分级 | 按第 4 节作答，预期 3+ / Everyone | IARC 问卷 | ⬜ 提交时点选 |
| 截图 | 第 5 节 6 张（1920×1080 PNG） | 至少 1 张，建议 4 张以上 | ✅ |
| 预告片 | 无 | 可选 | — |
| 受限功能声明 | 见 3.3 | 必填 | ✅ |
| 认证说明 | 见第 3 节 | 可选 | ✅ |

### 2.2 简短描述（可直接复制）

```
应用级零信任安全接入门户：统一登录、双因素认证、细粒度授权与内网 Web 应用反向代理，内置本地服务与系统托盘状态。
```

### 2.3 详细描述（可直接复制）

```
零界零信任WebVPN 是一套面向内网 Web 应用访问场景的应用级零信任接入门户。它用「应用级边界」取代传统 VPN 全网打通的粗放模式：员工只需一个统一入口完成身份认证与授权，即可安全访问被授权的内网 Web 应用；管理员通过细粒度权限、访问策略、双因素认证、审计与告警，对每一次访问持续管控。

桌面客户端内置完整服务端与前端界面，以绿色免安装形态运行，所有数据保存在本机，不依赖任何云端账号或开发者服务器。

【核心能力】
• 统一门户：登录后只展示被授权的应用，支持应用分类与公告展示。
• 身份认证：账号密码 + 图形验证码、失败锁定、密码复杂度策略、TOTP 双因素认证、恢复码、可信设备，可选邮箱验证码二次验证。
• 细粒度授权：RBAC 角色授权与按账号直连授权双通道，权限实时生效。
• 安全接入：反向代理任意内网 Web 应用，路径前缀、HTML 链接、重定向与 Cookie 自动改写，支持 WebSocket、自定义 Header 规则与内层 HTTP 代理。
• 零信任增强：基于 IP / CIDR / 时段 / URL 的访问策略，网页水印、敏感数据脱敏、SSO 表单代填。
• 审计与告警：登录日志、应用访问日志、分级运行日志，CSV 导出；异常登录与高频访问告警，支持 Webhook 与邮件通知。
• 服务可配置：管理后台可视化设置监听端口与绑定 IP（仅本机 / 所有网卡 / 指定网卡），热切换并自动回滚，避免误配置导致服务失联。
• 桌面体验：自绘原生风格无边框标题栏（拖动、最小化、最大化 / 还原、关闭），系统托盘图标实时显示服务状态，关闭窗口最小化到托盘，单实例运行，关闭窗口不中断代理服务。

【适用场景】
• 中小企业、政务与事业单位内网 Web 系统的统一安全入口；
• 运维、财务、OA 等系统仅需对特定人员或特定时段开放；
• 需要留存登录与访问审计记录、满足等保与合规检查的场景。

【隐私说明】
本应用不收集、不上传任何用户数据到开发者服务器；账号、配置与审计日志均保存在本机用户目录。仅在您主动配置后，应用才会访问您指定的内网应用地址，或通过您填写的 SMTP / Webhook 发送通知。
```

### 2.4 产品功能（可直接复制，10 条）

```
1. 统一身份认证与图形验证码
2. TOTP 双因素认证、恢复码与可信设备
3. RBAC 角色授权 + 按账号直连授权
4. 内网 Web 应用反向代理与链接 / Cookie 改写
5. WebSocket 代理、自定义 Header 规则、内层 HTTP 代理
6. 基于 IP / 时段 / URL 的访问策略引擎
7. 网页水印、敏感数据脱敏、SSO 表单代填
8. 登录 / 访问 / 运行日志与 CSV 导出
9. 异常登录与高频访问告警（Webhook / 邮件）
10. 后台配置监听端口与绑定 IP、系统托盘状态显示
```

### 2.5 关键词（可直接复制，7 个）

```
WebVPN
零信任
反向代理
双因素认证
内网安全接入
TOTP 验证器
访问审计
```

> 说明：商店关键词不对外展示，仅用于搜索；避免填写"免费""最好"等违规词，也无需重复应用名称中的品牌词以外的第三方品牌。

### 2.6 版权和商标信息 / 开发者

- **版权和商标信息（≤200 字符）**：
  ```
  © 2026 qiaoyukeji.cn。保留所有权利。「零界」「零界零信任WebVPN」「ZeroBound」为 qiaoyukeji.cn 的产品名称与商标标识，未经书面许可不得使用。
  ```
- **开发者（Developed by）**：`查文文`

---

## 3. 认证说明（Notes for certification）

> 建议中文、英文各粘贴一份（或合并为一段），方便不同语言审核员理解。**提交前请确认包为全新安装状态：初始管理员为 `admin / Admin@123456`，验证码需按页面图形输入；首次登录后应用会强制要求修改初始密码，审核员可设置任意合规新密码（如 `Review@2026`，至少 8 位且含 2 类字符）后继续。**

### 3.1 中文版（可直接粘贴）

```
本应用为本地自托管的零信任 WebVPN 应用接入门户，桌面客户端自带完整本地服务（内置 Node.js 运行时与 SQLite 数据库），无需联网即可完成全部审核体验，不依赖任何开发者服务器或第三方账号。

【测试步骤】
1. 启动应用，窗口自动打开本地登录页（默认 http://127.0.0.1:18080/login），首次启动等待约 1–3 秒。窗口采用应用自绘标题栏（无系统边框，右上角为最小化 / 最大化 / 关闭按钮，可拖动、双击最大化）。
2. 输入默认账号 admin、密码 Admin@123456，并按页面提示输入图形验证码，点击登录。首次登录会强制进入「修改初始密码」页面，请设置新密码（如 `Review@2026`，至少 8 位且包含 2 类字符）后自动进入管理后台。
3. 返回门户（默认没有已登记的内网应用，属于正常情况）。
4. 点击右上角用户名进入个人中心，可查看/修改资料、修改密码、开启 TOTP 双因素认证（页面内展示二维码与密钥，可用任意验证器 App 扫码）。
5. 返回门户，通过右上角菜单进入「管理后台」：
   - 账号管理：查看/新增账号；
   - 角色与应用：可新建一个测试应用（后端地址填任意公网或本机 HTTP 地址，例如 https://example.com）验证配置流程；
   - 系统设置 → 服务访问：可修改监听端口与绑定 IP，保存后页面自动跳转新地址；默认仅监听本机 127.0.0.1:18080；
   - 系统设置：可配置 SMTP 与告警 Webhook 等可选功能，全部留空不影响核心使用。
6. 点击主窗口右上角关闭按钮，应用会最小化到系统托盘（右下角图标），托盘右键菜单可「打开主窗口」或「退出」；托盘图标已显示当前服务状态（运行中 · 地址:端口）。

【说明】
- 应用所有数据（账号、配置、日志）仅保存在本机用户目录（%APPDATA%\com.workbuddy.ztportal），不上传互联网；无遥测、无广告、无内购、无用户生成内容。
- 应用核心功能为本地反向代理，只有在用户主动登记内网应用并访问后，才会向用户指定的后端地址发起请求；审核时可留空。
- 默认未配置 SMTP、Webhook 与邮箱验证码，相关外发能力仅在管理员自行填写配置后启用。
- 若审核环境禁止回环地址监听，可在「系统设置 → 服务访问」中选择绑定「所有网卡（0.0.0.0）」并保存。
- 应用声明 runFullTrust 受限能力，用于启动随包分发的本地后端进程并读写本机 SQLite 数据库；不访问系统敏感目录、不提升管理员权限。
```

### 3.2 English version（for reviewers，可直接粘贴）

```
ZeroBound Zero-Trust WebVPN is a locally self-hosted, application-level zero-trust access portal for internal web apps. The desktop client bundles its complete local service (embedded Node.js runtime + SQLite database). No internet connection, developer server, or third-party account is required to complete the review.

[Test steps]
1. Launch the app. It opens the local login page automatically (default: http://127.0.0.1:18080/login). First launch takes about 1-3 seconds. The window uses a custom title bar (no system frame; minimize / maximize / close buttons at the top-right; drag to move, double-click to maximize).
2. Sign in with username "admin" and password "Admin@123456", and enter the graphic captcha shown on the page. On the first login the app requires changing the initial password; set any compliant new password (e.g. `Review@2026`, at least 8 characters with at least 2 character classes) to continue.
3. Return to the portal. It is normal that no internal apps are registered initially.
4. Click the username at the top-right to open the profile page, where you can edit your profile, change the password, or enable TOTP two-factor authentication (a QR code and secret are shown on the page and work with any authenticator app).
5. Return to the portal and open "Admin Console" from the top-right menu:
   - Accounts: view or create accounts.
   - Roles & Apps: create a test app (target URL can be any HTTP(S) address, e.g. https://example.com) to verify the configuration flow.
   - Settings -> Service Access: change the listening port and bind IP; the page redirects to the new address after saving. The default is loopback only (127.0.0.1:18080).
   - Settings: SMTP and alert Webhook are optional; leaving them empty does not affect core functionality.
6. Click the close button of the main window: the app minimizes to the system tray (bottom-right icon). Right-click the tray icon to reopen the window or quit. The tray tooltip shows the current service status (running, address and port).

[Notes]
- All data (accounts, configuration, audit logs) is stored only in the local user profile (%APPDATA%\com.workbuddy.ztportal). Nothing is uploaded to the internet. There is no telemetry, advertising, in-app purchase, or user-generated content.
- The core feature is a local reverse proxy. Outbound requests are made only after the reviewer/user registers an internal app and opens it; the reviewer may leave this empty.
- SMTP, Webhook notifications, and email OTP are disabled by default and only work after the administrator configures them.
- If the review environment disallows loopback listening, open Settings -> Service Access and choose "All interfaces (0.0.0.0)".
- The app declares the runFullTrust restricted capability to launch the bundled local backend process and read/write the local SQLite database. It does not access sensitive system folders and does not request administrator elevation.
```

### 3.3 受限功能声明（runFullTrust）

```
受限功能：runFullTrust
用途：本应用为 MSIX 桌面桥接应用，需要启动随包分发的本地后端进程（node-server.exe）并提供本机 Web 管理界面，同时读写本机 SQLite 数据库文件。应用以当前用户权限运行，不请求管理员提权，不修改系统设置，不安装驱动或服务。关闭窗口时进程驻留系统托盘以保持本地服务运行，可通过托盘菜单「退出」完全退出。
```

---

## 4. 年龄分级问卷（IARC）参考答案

| 问卷问题（常见项） | 作答 |
|---|---|
| 是否包含暴力、血腥或恐怖内容 | 否 |
| 是否包含性内容或裸露 | 否 |
| 是否包含粗俗语言 | 否 |
| 是否包含毒品、酒精、烟草相关 | 否 |
| 是否包含赌博或真钱交易 | 否 |
| 是否包含用户生成内容（UGC）或社交互动 | 否 |
| 是否允许用户互相交流 / 分享位置 | 否 |
| 是否收集或分享个人身份信息 | 否（数据仅存本机，开发者不收集，不上传） |
| 是否包含广告 | 否 |
| 是否包含应用内购买 / 数字购买 | 否 |
| 是否包含网络浏览或未受控外链 | 否（仅访问用户自行登记的内网应用地址） |
| 是否可能让用户接触不受控内容 | 否 |

**预期分级**：3+ / Everyone（全年龄）。以 IARC 问卷实际生成的最终分级为准。

---

## 5. 截图与视觉素材

### 5.1 商店截图（已生成 6 张，1920×1080 PNG）

| 序号 | 文件 | 画面 | 操作路径（桌面端默认 `127.0.0.1:18080`） | 画面要点 |
|---|---|---|---|---|
| 1 | `store/screenshots/01-login.png` | 登录页 | 启动桌面应用（自动进入 `/login`，自绘无边框标题栏） | 品牌标识与账号 / 密码 / 验证码表单，页脚为安全提示与版本信息（不含开发者邮箱与端口信息） |
| 2 | `store/screenshots/02-portal.png` | 应用门户 | 登录后 `/portal` | 通知公告（置顶 + 普通）+ 按分类分组的内网应用卡片（办公协同：OA协同办公、会议预约系统、知识库Wiki、合同管理系统；业务与运维：财务报销系统、人力资源系统、监控大屏、日志检索平台），顶栏头像与「管理后台」入口 |
| 3 | `store/screenshots/03-admin-dashboard.png` | 管理后台 → 运行概览 | `/admin` | 8 项关键指标（账号总数、内网应用、角色数量、近 24 小时登录 / 访问、未处理告警、已启用 MFA、生效策略）与快捷操作入口 |
| 4 | `store/screenshots/04-admin-users.png` | 管理后台 → 账号管理 | `/admin/users` | 演示账号（`demo_admin` 等）列表：角色标签、管理员 / MFA 标记、邮箱、状态与创建时间 |
| 5 | `store/screenshots/05-admin-apps.png` | 管理后台 → 内网应用 | `/admin/apps` | 8 个演示应用（`*.demo.internal` 虚构后端地址）、分类、启用状态与水印 / 脱敏 / 授权标记 |
| 6 | `store/screenshots/06-admin-settings.png` | 管理后台 → 系统设置 | `/admin/settings` | 「服务访问 · 端口与关联 IP」卡片（桌面客户端标识、当前监听、可访问地址、监听端口与绑定 IP 下拉）及基础设置表单 |

**截图规范**
- 6 张均为 1920×1080（满足 1366×768 至 3840×2160）、PNG 格式、单张 ≤200 KB；画面为应用页面直接渲染，不含「Windows 激活」水印、其他应用窗口边框或第三方品牌 Logo。
- 演示数据全部为虚构内容：应用后端地址统一为 `*.demo.internal`，邮箱为 `example.com`，账号为 `demo_admin` 与虚构人名；登录页截图不含任何已填密码。
- 截图中的监听端口为 18081：生成截图时本机已有实例占用默认端口 18080，桌面客户端按设计自动顺延至下一个可用端口（属正常行为）。

**重新生成**
```bash
cd web && npm run build       # 前端有改动时先重新构建
cd .. && npm run screenshots  # 独立演示库 + 无头 Chromium / Edge，输出到 store/screenshots/
```
> 脚本 `scripts/capture-store-screenshots.js` 会在 `store/screenshots/_work/`（已 gitignore）创建一份全新演示数据库，以桌面模式启动本地服务，经接口播种演示数据（分类 / 应用 / 角色 / 账号 / 公告，并以 SQL 补充策略 / 告警 / 日志），再用无头 Chromium（优先 Playwright 缓存，其次系统 Edge / Chrome）在 1920×1080 视口依次截取以上 6 张图；可用 `--browser=<路径>` 指定浏览器。

### 5.2 包内图标（已由 `scripts/msix-assets.ps1` 生成，无需另做）

| 资源 | 尺寸 |
|---|---|
| StoreLogo.png | 50×50 |
| Square44x44Logo.png | 44×44 |
| Square150x150Logo.png | 150×150 |
| Square310x310Logo.png | 310×310 |
| Wide310x150Logo.png | 310×150 |
| SplashScreen.png | 620×300 |

> 若 Partner Center 商店列表「商店徽标」另要求 300×300 PNG，可由 `src-tauri/icons/icon.png`（512×512）等比缩放导出后上传。

---

## 6. 隐私与合规声明

- **开发者服务器**：无。应用不包含任何统计 SDK、崩溃上报、广告 SDK 或远程配置。
- **数据存储位置**：账号、角色、应用配置、策略、日志全部写入本机用户目录 `%APPDATA%\com.workbuddy.ztportal\portal.db`（SQLite）。
- **联网行为（仅在用户主动配置后）**：
  1. 反向代理：访问用户登记的内网应用后端地址（含 WebSocket）；
  2. SMTP：用户填写服务器后发送邮箱验证码 / 告警邮件；
  3. Webhook：用户填写 URL 后推送告警通知；
  4. TLS 后端证书校验：默认开启，跳过校验需管理员显式配置。
- **默认监听**：`127.0.0.1:18080`（仅本机回环），不弹防火墙；管理员可在后台改为所有网卡或指定网卡 IP。
- **密码与密钥**：口令使用哈希存储；SMTP 密码、TOTP 密钥等敏感配置加密存储于本机数据库。
- **隐私政策**：仓库内 `docs/PRIVACY.md`（中英双语，已注明联系邮箱 `wenwenzha@outlook.com` 与问题反馈入口），公网地址 `https://github.com/qiaoyukeji/Zerobound/blob/main/docs/PRIVACY.md`，已直接填入 Partner Center「隐私政策 URL」。
- **支持渠道**：`wenwenzha@outlook.com`、`https://github.com/qiaoyukeji/Zerobound`。登录页不再展示开发者邮箱，该邮箱仅用于商店支持信息与隐私政策。

---

## 7. 许可证与开源合规（Apache-2.0，已完成）

> **结论**：本项目采用 **Apache License 2.0** 开源发布，并已完成合规落地——根目录 `LICENSE`（全文，版权行 `Copyright 2026 qiaoyukeji.cn`）、`NOTICE`、`THIRD-PARTY-NOTICES.md`（由 `npm run notices` 生成，覆盖后端 / 前端 / Rust 依赖与内置 Node.js 运行时），四个清单文件的 `license` 字段均标注 `Apache-2.0`，绿色版 / 单文件版 / MSIX 发行包均随附上述许可文件。

### 7.1 为什么选择 Apache-2.0（评估记录）

| 你的目标 | Apache-2.0 是否合适 | 建议 |
|---|---|---|
| 开源发布、建立技术信任、允许企业/他人使用与改造 | ✅ 合适 | 采用 Apache-2.0；它是安全类基础软件最常见的许可之一（专利授权明确、对商业使用友好） |
| 想防止他人直接复制去卖或做竞品 | ❌ 不合适 | Apache-2.0 只要求保留版权与许可声明，允许闭源衍生与商业再分发；应改用专有许可（不开源）或 AGPL-3.0（网络使用也触发开源义务，但与商店分发配合较复杂） |
| 想卖授权 / 未来做商业版 | ⚠️ 需谨慎 | 可采用「开源核心 + 商业版」或双许可（如 AGPL-3.0 + 商业授权），不要把全部代码以 Apache-2.0 放出后再指望靠同一份代码收费 |
| 已经公开推送了 Gitee/GitHub 仓库 | ✅ 可行 | 公开仓库若无 LICENSE 默认「保留所有权利」；补上 Apache-2.0 的 `LICENSE`、`NOTICE` 后才算正式开源 |

**关键提醒**：Apache-2.0 与微软商店并不冲突（商店有大量 Apache-2.0 应用），但有两点必须处理：
1. **默认商店条款冲突**：Partner Center 留空「附加许可条款」时会适用微软《Standard Application License Terms》（禁止复制/再分发/反向工程），与 Apache-2.0 赋予用户的权利不一致。若采用 Apache-2.0，请在「附加许可条款」填写 Apache 许可说明或链接（见 7.3）。
2. **署名与声明**：Apache-2.0 要求分发时保留版权、许可文本与 NOTICE（如有），修改过的文件需说明已修改；且**不授予商标权**（「零界」「零界零信任WebVPN」品牌仍归你）。

### 7.2 Apache-2.0 合规清单（均已完成）

- [x] 根目录 `LICENSE`：Apache License 2.0 英文全文，末尾版权行 `Copyright 2026 qiaoyukeji.cn`。
- [x] 根目录 `NOTICE`：产品名、版权、Apache-2.0 声明、源码地址（GitHub / Gitee）与商标声明（对应 Apache-2.0 第 6 条不授予商标权）。
- [x] 根目录 `THIRD-PARTY-NOTICES.md`：由 `npm run notices`（`scripts/generate-third-party-notices.js`）生成，列出内置 Node.js 运行时、后端与前端全部 npm 依赖、Rust crate 的许可证；发行包（`resources/app/` 与绿色版根目录）随附 `LICENSE` / `NOTICE` / `THIRD-PARTY-NOTICES.md`。
- [x] `package.json`、`server/package.json`、`web/package.json` 均设 `"license": "Apache-2.0"`、作者与仓库地址；`src-tauri/Cargo.toml` 设 `license = "Apache-2.0"`；`tauri.conf.json` 设版权信息。
- [x] 许可信息展示：登录页页脚、门户与管理后台均显示产品名与版本；绿色版 `使用说明.txt` 列出许可证、源码地址与许可文件位置，README 设「许可证」章节。
- [x] Partner Center「附加许可条款」按 7.3 文本填写。
- [x] 演示数据与文档检查：截图演示数据均为虚构（`*.demo.internal`、`example.com`），仓库内不含第三方受限素材。

### 7.3 「附加许可条款」字段（直接复制，已按 Apache-2.0 定稿）

```
本应用以 Apache License, Version 2.0 许可发布。
许可证全文：https://www.apache.org/licenses/LICENSE-2.0
源代码：https://github.com/qiaoyukeji/Zerobound
Copyright 2026 qiaoyukeji.cn

除非适用法律要求或书面同意，本软件按「现状」提供，不附带任何明示或暗示的担保或条件。详见许可证全文。
```
> 也可只填一行 URL：`https://github.com/qiaoyukeji/Zerobound/blob/main/LICENSE`（需确保仓库公开可访问）。`LICENSE`、`NOTICE` 与 `THIRD-PARTY-NOTICES.md` 已随安装包分发。
>
> ⚠️ 不要留空该字段：留空会适用微软《Standard Application License Terms》（禁止复制 / 再分发 / 反向工程），与 Apache-2.0 授予用户的权利相冲突。

### 7.4 第三方组件许可证

完整清单已生成到 [`THIRD-PARTY-NOTICES.md`](../THIRD-PARTY-NOTICES.md)（由 `npm run notices` 自动扫描 `node_modules` 与 `cargo metadata` 生成；当前版本覆盖后端 125 个、前端 93 个 npm 包与 400 个 Rust crate，另含内置 Node.js 运行时与 WebView2 / SQLite 说明）。许可证以 MIT、Apache-2.0 及「MIT OR Apache-2.0」为主，另含少量 MPL-2.0 / BSD / ISC / Unicode 等宽松许可组件，均允许商用与再分发，只需保留版权与许可声明。

| 组件 | 用途 | 许可证 |
|---|---|---|
| Node.js 运行时（随桌面端打包） | 本地后端运行时 | MIT |
| WebView2 Runtime（系统组件） | 桌面界面渲染 | 微软许可条款（随 Windows 分发） |
| SQLite（better-sqlite3 / node:sqlite） | 本地数据库 | Public Domain |
| express / helmet / cookie-parser / http-proxy-middleware / svg-captcha 等 | 后端服务 | MIT（个别 ISC / BSD） |
| Vue 3 / vue-router / Element Plus / TDesign Vue Next / axios | 前端界面 | MIT（个别 BSD / ISC） |
| Tauri v2 / @tauri-apps/cli 及 Rust 依赖（tauri、serde、tray-icon 等） | 桌面壳与构建工具 | MIT OR Apache-2.0 为主 |

> 新增或升级依赖后请重新执行 `npm run notices` 并提交更新后的 `THIRD-PARTY-NOTICES.md`。

---

## 8. 版本更新说明（What's new，可直接复制）

**中文**
```
v2.7.1
• 首页介绍更新：重写产品介绍首屏与核心能力说明，更清楚展示零信任逐请求鉴权、路径 / 域名双模式接入、多因素认证、访问策略、数据防护与审计告警，并补充「两种接入方式，业务系统零改造」对比说明。
• 界面修复：修复首页底部按钮在部分主题下文字不可见的问题，优化手机窄屏下的首页顶栏显示。
• 稳定性与兼容性同步更新，建议升级到 v2.7.1。
```

**English**
```
v2.7.1
- Updated home page: redesigned the product introduction with a clearer overview of per-request zero-trust authorization, path/domain dual integration modes, MFA, access policies, data protection and audit alerts, plus a side-by-side comparison of the two integration modes.
- UI fixes: fixed invisible button text in the home page call-to-action area on some themes and improved the header on narrow phone screens.
- General stability improvements; upgrading to v2.7.1 is recommended.
```

**历史版本**
```
v2.7.0
• 新增域名模式接入：内网应用可绑定原域名，网关按 Host 转发并保留原域名、路径与 Cookie / CORS 响应头，应用无需改造；登录后自动在各绑定域名同步会话，适合多系统互调。
• 新增匿名回调路径：企业微信、钉钉、支付等第三方回调可免登录直达业务应用，支持指定请求方法与来源 IP，网关侧限流并记录审计。
• 安全加固：登录、验证码等接口增加频率限制；匿名回调增加路径穿越防护与 1MB 请求体上限；修复非法 JSON 请求体导致的异常。
• 体验与文档：管理后台内网应用新增「接入域名」与「匿名回调路径」配置；新增《软件操作使用手册》。
```

**English**
```
v2.7.0
- Domain mode: bind one or more original domains to an intranet app; the gateway routes by Host and preserves the original host, path, cookies and CORS headers, so apps need no changes. Sessions are synchronized across bound domains after login.
- Anonymous callback paths: allow third-party callbacks (WeCom, DingTalk, payments, etc.) to reach the app without login, with per-path HTTP methods and optional source IP allowlists, plus rate limiting and audit logging.
- Security hardening: rate limits on login and captcha endpoints, path traversal protection and a 1 MB body limit for anonymous callbacks, and safer handling of malformed JSON bodies.
- Admin UI now configures domains and callback paths per app; new user operation manual included.
```

```
v2.6.1
• 管理后台移动端适配：在窄屏窗口 / 手机浏览器打开管理后台时，侧栏改为可展开收起的抽屉，表格改为整体横向滚动不再遮挡内容，弹窗与表单随屏幕宽度自适应，表单标签改为上下排布。
• 稳定性提升：桌面端修复端口被通配地址占用时切换端口仍冲突的问题；桌面壳忽略系统字体缩放，避免大字体下页面错位。
```

**English**
```
v2.6.1
- Mobile-friendly admin: on narrow windows and phone browsers the sidebar becomes a slide-in drawer, tables scroll horizontally instead of being covered, dialogs and forms adapt to the viewport, and form labels stack above inputs.
- Stability: fixed desktop port switching when the wildcard address is already occupied; the desktop shell ignores system font scaling to prevent misaligned pages.
```

---

## 9. Partner Center 提交步骤

1. **创建提交**：Partner Center → 应用与游戏 → 零界零信任WebVPN → 新提交（Products → New submission）。
2. **包**：上传 `dist-msix/ZeroBound-2.7.1-x64.msix` → 等待验证通过（若提示身份不一致，核对是否为本地 `msix.identity.json` 重新打包的产物）。
3. **商店列表**：按第 2 节逐项粘贴（简短描述、详细描述、新增功能、产品功能、关键词、版权、开发者、支持信息、隐私政策 URL、附加许可条款）。
4. **年龄分级**：按第 4 节作答 IARC 问卷并保存。
5. **定价与可用性**：免费；市场默认全部；发布计划立即。
6. **提交选项**：粘贴第 3 节认证说明（中/英）；受限功能说明填 3.3；不要勾选审核后自动发布，建议先「认证后手动发布」。
7. **认证前本地复核**（可选但推荐）：确认安装包能在干净环境启动，`/healthz` 正常，默认账号可登录。
8. **提交认证** → 等待审核（通常 1–3 个工作日）→ 通过后点击发布。

---

## 10. 常见退回原因与处理

| 退回事由 | 处理方式 |
|---|---|
| 清单身份与 Partner Center 不一致 | 确认 `msix.identity.json` 为真实值后 `npm run build:msix` 重打包再上传 |
| 隐私政策链接无法访问 / 内容不符 | 确认仓库已公开且 `https://github.com/qiaoyukeji/Zerobound/blob/main/docs/PRIVACY.md` 可直接访问，内容与第 6 节行为声明一致 |
| 审核员无法登录 | 认证说明中写明默认账号 `admin / Admin@123456` 与验证码步骤；说明首次启动需等待 1–3 秒 |
| 应用启动后空白 / 报错 | 确认上传包由 `dist-msix/layout-2.7.1.0/` 经 `makeappx` 打包，`node-server.exe` 与 `resources/app` 完整 |
| 截图数量不足 / 分辨率不符 | 使用 `store/screenshots/` 下 6 张 1920×1080 PNG；如页面有改动可 `npm run screenshots` 重新生成 |
| 声明收集数据但隐私政策未覆盖 | 保持「不收集数据」声明，隐私政策中明确所有数据仅存本机 |
| 「附加许可条款」与开源许可证冲突 | 已采用 Apache-2.0，务必填写 7.3 的声明文本（或 LICENSE 链接），不要留空 |
| runFullTrust 未说明用途 | 粘贴 3.3 受限功能声明；说明仅启动随包后端进程，不提权（该能力为 MSIX 桌面桥接应用常规用法） |
| 关键词违规 | 不使用「免费」「最佳」等词，不包含第三方品牌；每个 ≤40 字符，总数 ≤7 |

---

## 11. 后续版本维护

- **版本号规则**：每次提交新包必须递增 MSIX 四段版本（如 `2.2.1.0`）；同时更新 `package.json` 等版本并重跑 `npm run build:msix`（脚本会自动把 `2.2.1` 转为 `2.2.1.0`）。
- **提交材料复用**：只需更新第 8 节「此版本中的新增功能」与第 2.3 节中的差异描述；隐私政策如有变化须同步更新其页面与「最近更新」日期。
- **支持可达性**：`wenwenzha@outlook.com` 与隐私政策链接需长期有效；如更换请同步更新 Partner Center 与隐私政策页。

---

### 附：本次改动记录

| 日期 | 内容 |
|---|---|
| 2026-12-22 | v2.7.1：版本号升级（六处同步 `2.7.1`、`msix.identity.json` 目标 `2.7.1.0`）；首页介绍内容更新（首屏、9 张能力卡、路径 / 域名双模式对比区、多端与流程文案）并修复底部按钮白底白字与窄屏顶栏；**已按 v2.7.1 重建全部发行物**：NSIS 安装包（28.1 MB）、绿色版目录 / zip（42.5 MB）、单文件 EXE（40.5 MB）、MSIX `dist-msix/ZeroBound-2.7.1-x64.msix`（43.8 MB，清单 `2.7.1.0`）、Android APK `ZeroBound-Android-2.7.1.apk`（versionCode 20701）；第 8 节更新为 v2.7.1 更新说明 |
| 2026-12-22 | v2.7.0：版本号升级（六处同步 `2.7.0`、`buildDate` 2026-12-22、`msix.identity.json` 目标 `2.7.0.0`）；新增域名模式接入、跨域会话同步、匿名回调与登录限流；新增《软件操作使用手册》（`docs/USER-MANUAL.md`）与 2026-12-22 测试报告；**已按 v2.7.0 重建全部发行物**：NSIS 安装包（28.1 MB）、绿色版目录 / zip（42.5 MB）、单文件 EXE（40.5 MB）、MSIX `dist-msix/ZeroBound-2.7.0-x64.msix`（43.8 MB，清单 `2.7.0.0`）、Android APK `ZeroBound-Android-2.7.0.apk`（versionCode 20700）；第 8 节更新为 v2.7.0 更新说明 |
| 2026-12-19 | v2.6.1 桌面端产物重建：`npm run build:desktop:fast -- --portable` + `npm run build:msix` 产出 NSIS 安装包（28.1 MB）、绿色版目录 / zip（42.5 MB）、单文件 EXE（40.5 MB）、MSIX `dist-msix/ZeroBound-2.6.1-x64.msix`（43.8 MB，清单 `2.6.1.0`）；第 8 节更新为 v2.6.1 更新说明 |
| 2026-12-19 | v2.6.1：移动端管理后台适配（窄屏抽屉侧栏、表格横向滚动、弹窗 / 表单上下排布）、Android 客户端忽略系统字体缩放、桌面端端口探测避开通配地址占用、新增 `npm run test:mobile` 移动端走查；本商店 MSIX 包未改动，仍为 `2.5.0.0`（下次桌面构建随 `2.6.1` 重新生成） |
| 2026-12-19 | v2.6.0：新增 Android 客户端（APK，填写服务端对外地址即可使用，`npm run build:android` 构建并校验）；本商店 MSIX 包未改动，仍为 `2.5.0.0`（下次桌面构建随 `2.6.0` 重新生成） |
| 2026-12-19 | v2.5.0：稳定性加固（渲染错误兜底、首屏看门狗、界面冒烟测试）、桌面端远程页面 IPC 授权修复（标题栏 / 独立应用窗口 / 外部浏览器）、公告逐条管理与置顶、解释提示、账号分组多层嵌套授权、后台侧栏分组、门户文案自定义、当前页面 URL 与统一页脚、版本号与构建日期同步为 `2.5.0` / `2026-12-19`（MSIX `2.5.0.0`） |
| 2026-12-17 | v2.4.0：去网页化界面与自绘无边框标题栏；登录页移除开发者邮箱与端口信息；Apache-2.0 许可资料（`LICENSE` / `NOTICE` / `THIRD-PARTY-NOTICES.md`）与清单 license 字段；隐私政策改为 GitHub 链接 `docs/PRIVACY.md`；生成 6 张 1920×1080 商店截图；目录结构重组（`docs/`、`store/`、`tests/`） |
| 2026-12-17 | 按真实产品标识 `F5E5ADD0.WebVPN` 重新打包；补充关键词、版权、开发者、受限功能声明、英文认证说明、IARC 答案、许可证方案与第三方许可清单；隐私政策页填入联系邮箱与支持页面 |
