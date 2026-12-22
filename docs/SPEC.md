# 零界零信任WebVPN（ZeroBound）需求规格说明书（SPEC）

| 项 | 内容 |
|---|---|
| 文档状态 | 生效（与 `v2.7.1` 实现对齐，含 2026-12-22 首页介绍更新 / 域名模式 / 全量测试 / 操作手册） |
| 最近更新 | 2026-12-22 |
| 操作使用手册 | [`USER-MANUAL.md`](USER-MANUAL.md)（面向普通用户与管理员：日常使用、操作流程、第三方配合与示例） |
| 产品需求（背景与原始需求） | [`PRD.md`](PRD.md) |
| 实现原理与模块 | [`ARCHITECTURE.md`](ARCHITECTURE.md) |
| 部署与运维 | [`DEPLOY.md`](DEPLOY.md) |
| 桌面端构建 | [`TAURI-DESKTOP.md`](TAURI-DESKTOP.md) |
| Android 客户端构建 | [`ANDROID.md`](ANDROID.md) |
| 待办与规划 | `docs/internal/TODO.md`（内部文档，不公开导出） |
| 第三方单点登录评估 | [`SSO-INTEGRATION-ASSESSMENT.md`](SSO-INTEGRATION-ASSESSMENT.md)（评估结论，未实施；已列入后续计划、近期不实施） |
| 验收入口 | `cd server && npm test`（17 组套件、681 条断言）；`npm run test:ui`（界面冒烟测试 16 页）；`npm run test:mobile`（移动端后台走查 36 项）；`npm run build:android`（Android APK 构建与产物校验） |

> **修改约定**：需求、方案或验收标准发生变化时，先更新本文件，再改代码；禁止代码与 SPEC 不一致。本文档回答"做什么、选了什么方案、怎么算完成、边界与风险"，具体实现细节见 `ARCHITECTURE.md`。

---

## 1. 目标

### 1.1 用户要什么

面向企业、事业单位的**内网 B/S 业务系统远程访问**场景（OA、业务管理、监控后台、运维页面等），提供一套部署在内网服务器、轻量可控的应用级零信任访问系统：

1. **统一入口**：员工通过浏览器、Windows 桌面客户端或 Android 客户端登录一个门户，即可访问被授权的全部内网 Web 应用。
2. **最小权限**：管理员按角色或按账号给到"单个应用"粒度授权，未授权应用对用户不可见、不可达。
3. **网关代访**：所有访问经网关反向代理转发并逐请求鉴权，内网业务系统不直接暴露公网。
4. **安全接入**：图形验证码、失败锁定、TOTP 双因素、邮箱验证码、访问策略、网页水印、敏感数据脱敏、HTTPS 强制跳转。
5. **可观测可审计**：登录 / 访问 / 运行三类日志 + 导出 + 异常告警（Webhook / 邮件）。
6. **低门槛交付**：服务端 Node.js 部署即用；Windows 桌面客户端免装 Node，提供绿色版、单文件 EXE 与 Microsoft Store MSIX。

### 1.2 非目标（明确不做）

- 不做传统全流量 VPN、四层网络隧道，不支持 RDP / SSH / 数据库直连等非 HTTP(S) 流量。
- 不替代商用零信任平台，定位为轻量级自研应用门户，满足内部 Web 应用远程访问。
- 当前**不拆分**独立的「服务端版 / 客户端版」产品形态；Windows 桌面端双模式单包仅做可行性归档，暂不实施（见 [`FEASIBILITY-CLIENT-SERVER.md`](FEASIBILITY-CLIENT-SERVER.md)）。Android 客户端按「远程服务端地址 + 系统 WebView 壳」路线实现，不内置 Node 服务端。

### 1.3 成功判定

- 员工仅凭浏览器或桌面客户端即可完成登录、MFA、访问授权应用与退出；未授权应用无法通过 URL、重定向、Cookie 或 WebSocket 绕过鉴权访问。
- 管理员可完成账号、角色、应用、分类、公告、策略、日志、告警、服务访问与 SMTP 的全部日常配置。
- Android 客户端安装后填入服务端对外地址即可连接并登录使用：地址无效或不可达时给出可读错误并允许修改重试；已保存地址重启后自动复用；异常场景不出现纯白屏。
- `cd server && npm test` 全绿（681 条断言）且 `npm run test:ui` 全绿（16 个页面）、`npm run test:mobile` 全绿（36 项）；发行包可独立启动，商店提交材料完整；`npm run build:android` 产出经校验的 APK。
- 公网暴露前，§6 列出的 P0 加固项必须完成（当前为未决风险）。

---

## 2. 用户角色与交付形态

### 2.1 角色

| 角色 | 诉求 | 主要入口 |
|---|---|---|
| 员工（普通账号 / 临时账号） | 登录后快速找到并访问授权应用；修改密码、管理 MFA / 可信设备 / 邮箱；查看近期登录记录 | `/login`、`/portal`、`/profile` |
| 管理员 | 账号、角色、应用、分类、公告、访问策略、授权、日志审计、告警、系统与服务访问设置 | 管理后台 `/admin/*` |
| 部署 / 运维人员 | 内网服务器部署、HTTPS 与端口映射、备份升级、排查连通性 | `server/`、`docs/DEPLOY.md` |
| 商店审核与最终用户（桌面端） | 直接安装运行、托盘与单实例、无边框窗口体验 | Windows 客户端 / MSIX |
| 移动办公用户（Android） | 安装 APK 后填入服务端对外地址即可登录、访问受权应用；可更换服务器地址 | Android 客户端（`android/`） |

### 2.2 交付形态（当前事实，2026-12-19）

- **一体化形态**：对外发行物为 Windows 桌面客户端（Tauri v2 桌面壳，内置 Node.js 本地后端与 Vue 前端）；同一套后端与前端源码也可按 Node.js 方式部署到服务器，通过浏览器访问。
- **四种访问端**：桌面客户端（默认 `http://127.0.0.1:18080/login`）、服务端部署 + 浏览器访问、桌面端后台修改监听端口/IP 后浏览器/客户端跟随、**Android 客户端（填写服务端对外地址，如 `http://192.168.1.20:8080` 或 `https://vpn.example.com`）**。
- **发行物**：绿色版目录 / zip、单文件自解压 EXE、Microsoft Store MSIX（`F5E5ADD0.WebVPN`、四段版本 `2.7.1.0`）、Android APK（`dist-android/ZeroBound-Android-2.7.1.apk`，不入库）；v2.7.1 产物均已于 2026-12-22 重建。
- **尚未具备**：独立的服务端版/客户端版拆分安装包、macOS/Linux 桌面构建、iOS 客户端、Android 应用商店上架包（AAB / 软著 / 隐私表单）。

---

## 3. 方案与关键决策

| 领域 | 已定方案 | 理由 | 被否 / 备选方案 |
|---|---|---|---|
| 后端运行时 | Node.js 22 + Express 4 | 与前端同语言、代理改写中间件成熟（http-proxy-middleware 3）、Tauri sidecar 可直接内嵌；迭代速度快 | 原 PRD 曾推荐 Go 自研代理；Go 作为高并发演进备选保留，本期不采用（见 PRD §4.2 选型结论） |
| 存储 | SQLite（优先 `better-sqlite3`，不可用时回退内置 `node:sqlite`），WAL 模式 | 零外部部署、单文件、适合内网中小规模；双引擎兜底原生模块安装失败 | MySQL / PostgreSQL：百人以上规模化演进方向，当前不引入 |
| 前端 | Vue 3 + Vite 6 + Element Plus + TDesign（双库共存，令牌桥接） | 历史页面稳定、新页面采用 TDesign；自研 Fluent Design 令牌统一视觉 | 仅单 UI 库（迁移成本高）；React 系（无复用收益） |
| 反向代理 | 自研 `proxy.js` 鉴权链 + http-proxy-middleware，HTML/Location/Set-Cookie 改写 | 鉴权、策略、水印、脱敏、SSO 代填必须在代理层逐请求执行 | 纯 Nginx 反代：缺少账号鉴权、授权、审计、内容改写等业务能力 |
| 认证与会话 | 服务端会话表 + HttpOnly 签名 Cookie + 图形验证码 + 失败锁定 | 可即时失效、禁用账号 / 临时账号到期立即生效；不引入外部 IdP | JWT 无状态会话：无法即时吊销，不适合禁用即失效诉求；**第三方 SSO（OIDC/SAML/LDAP）当前未实现，可行性与工作量评估见 [`SSO-INTEGRATION-ASSESSMENT.md`](SSO-INTEGRATION-ASSESSMENT.md)（OIDC 最小可用 8–11 人日，全量 24–32 人日）；已列入后续计划，近期不实施** |
| 双因素 | 自研 TOTP（RFC 6238）+ 一次性恢复码 + 可信设备；可选邮箱验证码（SMTP） | 零外部依赖、兼容主流验证器；邮箱作为轻量备用因子 | 短信网关（需外部服务与费用）；SAML/OIDC 标准协议对接（需对接具体统一身份平台，表单代填先覆盖老系统） |
| 授权模型 | RBAC（用户—角色—应用）+ 账号直接授权 + 账号分组（树形多层嵌套，下级成员继承上级分组授权），三通道 UNION 并集生效 | 兼顾批量管理、组织架构式授权与例外调整；后台应用 / 账号 / 分组三侧配置一致 | 仅角色授权：例外调整成本高；仅 ACL：账号多时维护困难；仅两级分组：单位—部门—科室多级组织需扁平化硬塞
| 访问策略 | 主体 × 资源 × 条件（星期 / 时段 / IP CIDR）× 动作（allow / deny / require_mfa），优先级首命中 | 声明式、可预演；应用访问与登录 MFA 统一评估 | 代码内硬编码规则：不可运维 |
| 桌面端 | Tauri v2（Rust 启动器 + Node sidecar + WebView2） | 体积显著小于 Electron；内置 Node 运行时免用户装环境；托盘/单实例/窗口控制可控 | Electron（体积大）；纯浏览器部署（无托盘与本地免部署体验） |
| 桌面标题栏 | 无边框窗口 + 前端自绘 `TitleBar.vue` + `win_control` / `win_state` IPC | 视觉统一、与品牌/主题一致 | 系统原生标题栏（视觉割裂，v2.4.0 起改为自绘） |
| 打包分发 | 绿色版目录/zip、单文件自解压 EXE（Rust stub + 内嵌 ZIP）、MSIX、Android APK | 覆盖免安装、单文件便携、微软商店与安卓手机四种场景 | 仅 NSIS 安装包（已保留为构建能力）；仅商店分发（覆盖不足） |
| Android 客户端 | 纯 Java 系统 WebView 壳（远程页面方案 A）：引导页填服务端地址 → 校验 `/healthz` → 加载 `${server}/portal` 与 `/p/:id/`；无 AndroidX / 三方依赖 | 复用服务端现有 Web 前端与 Cookie 会话、包体小（约 1–2 MB）、构建快、与主项目同仓维护；可行性文档 §6.2 首选路线 | Tauri v2 mobile（需 Rust Android 目标链与 NDK，当前环境不具备）；独立原生 UI（成本高、功能滞后）；内嵌 Node 服务端（不可行且无意义） |
| 许可与合规 | Apache-2.0 + `NOTICE` + 自动生成的第三方许可清单 | 允许商用与再分发，合规资料齐全 | MIT（无专利授权条款）；闭源（不符合开源发布目标） |

---

## 4. 功能需求与验收标准

需求编号规则：`FR-<域><序号>`。每条均可在界面、接口或发行包上观察 / 测试。

### 4.1 身份认证与会话（FR-A）

| 编号 | 规格要求 | 验收标准 |
|---|---|---|
| FR-A1 | 账号密码登录 + 图形验证码；连续失败达到阈值锁定账号一段时间；会话超时失效 | 错误验证码 / 错误密码 / 锁定账号 / 禁用账号登录均被拒绝并给出明确提示；正确凭据建立会话并进入门户或管理后台；成功登录后失败计数清零 |
| FR-A2 | 初始管理员（`admin` / `Admin@123456`）首次登录强制改密；管理员重置密码后，该账号下次登录同样强制改密；新密码不得与原密码相同并满足复杂度策略；**首次登录 / 重置后的强制改密只要求输入新密码与确认，不再要求输入当前密码**；用户在个人中心主动改密仍需提供当前密码 | 初始密码未改时登录页可展示默认凭据并一键填入；改密前访问其它业务/管理接口返回 403；首次改密页无「当前密码」输入项，仅提交 `newPassword` 即可成功；弱密码、与当前密码相同被拒；改密成功后恢复正常访问且默认凭据提示消失；新账号首登不强制；个人中心主动改密缺当前密码或当前密码错误被拒 |
| FR-A3 | TOTP 双因素（RFC 6238，6 位 / 30 秒）：可启用/关闭、管理员强制、扫码绑定；一次性恢复码；可信设备 30 天内免二次验证。**绑定二维码生成的 SVG 必须符合 QR 规范（寻像 / 校正 / 时序 / 格式与版本信息、数据块交错正确），可被主流验证器 App 扫描导入** | 开启后登录进入第二步验证；错误验证码与重放验证码被拒；恢复码仅可成功使用一次；勾选"信任此设备"后同设备免验证，过期或撤销后重新要求；二维码可被解码还原为对应 `otpauth://` URI，扫码后验证器可生成可通过校验的 6 位动态码 |
| FR-A4 | 邮箱验证码二次验证：用户绑定邮箱（后台填写视为已验证）；可开关邮箱验证码登录；需管理员配置 SMTP | 验证码 10 分钟内有效、一次性消费、同一码最多 5 次错误尝试、60 秒重发冷却、每小时最多 5 条；未配置 SMTP 时不影响其他登录方式；后台可发送测试邮件 |
| FR-A5 | 账号生命周期：新增 / 编辑 / 禁用 / 删除、批量导入、密码重置、临时账号到期自动失效 | 禁用或到期账号无法登录且已有会话立即失效；批量导入结果逐条反馈；重置密码后用旧密码无法登录 |

### 4.2 授权与门户（FR-B）

| 编号 | 规格要求 | 验收标准 |
|---|---|---|
| FR-B1 | RBAC：角色增删改查、角色绑定应用、用户关联一个或多个角色 | 账号获得其所有角色所绑定应用的并集权限；角色变更后权限生效无需重新登录 |
| FR-B2 | 按账号直接授权应用，与角色授权自动合并；后台「应用 → 分配用户」与「用户 → 分配应用」双向一致 | 直接授权的应用在用户门户可见且可访问；取消授权后立即不可访问；任一后台入口修改后另一入口回显一致 |
| FR-B3 | 应用门户：仅展示"已启用且当前账号已授权"的应用（名称、图标、描述）；按分类分组展示；通知公告分区展示 | 未授权或已下线应用不出现在门户；直接拼接应用访问 URL 返回 403；分类排序与后台上报一致；公告支持置顶、草稿与预览 |
| FR-B4 | 个人中心：修改密码、MFA 管理（绑定/关闭/恢复码）、可信设备管理、邮箱绑定/解绑、近期登录记录、退出登录 | 各操作生效并可观察（如解绑 MFA 后登录不再要求 TOTP）；退出后旧会话 Cookie 失效，访问门户跳回登录页 |

### 4.3 反向代理网关（FR-C）

| 编号 | 规格要求 | 验收标准 |
|---|---|---|
| FR-C1 | 内网应用登记：名称、图标、描述、后端地址（HTTP/HTTPS、IP 或域名、可带端口与子路径）、超时、备注；可启用/下线；可检测连通性 | 带子路径或 hash 的后端地址保存时被规范化并提示；下线后所有用户访问被拒；连通性检测返回可达/不可达结果 |
| FR-C2 | 代理请求逐次鉴权：会话有效 → 应用启用 → 应用授权（角色 ∪ 直接授权）→ 访问策略；决定放行 / 拒绝 / 要求 MFA | 未登录、会话过期、应用下线、无权限、被策略拒绝分别返回对应错误码且不向后端转发；不存在"登录后即可访问任意应用"的路径 |
| FR-C3 | 内容与路径改写：HTML 内链接、`Location` 重定向头、`Set-Cookie` 均改写为 `/p/:id` 前缀；Cookie 按应用隔离 | 通过网关访问后页面内链接与重定向不跳出网关前缀；不同应用的 Cookie 互不覆盖；后端带路径前缀时不出现路径重复或丢失 |
| FR-C4 | 代理增强：WebSocket 代理；自定义 Header 规则（请求/响应，支持 `{username}` `{ip}` 等占位符）；内层 HTTP CONNECT 代理；后端异常超时兜底 | WebSocket 连接可建立与收发；Header 规则按应用配置生效；配置上游代理时可经代理访问后端；后端不可达返回友好错误页、不泄露内网地址堆栈 |
| FR-C5 | 访问策略引擎：主体（全体 / 用户 / 角色）× 资源（全局 / 应用）× 条件（星期、时段、源 IP / CIDR 等）× 动作（放行 / 拒绝 / 要求 MFA），优先级升序首个命中生效；支持策略预演 | 命中拒绝时访问被拦并记入日志；命中要求 MFA 时未完成二次验证不可访问；策略预演给出命中规则与最终动作；规则顺序调整后结果随之变化 |
| FR-C6 | 内容安全增强（按应用开启）：网页水印（账号 + 源 IP + 时间）；敏感数据脱敏（身份证 / 手机号 / 银行卡）；SSO 表单代填（凭据 AES-256-GCM 加密存储、字段映射、自动提交） | 开启水印后页面可见对应信息；开启脱敏后返回内容中敏感模式被遮蔽（不影响原始数据）；代填在登录页自动填充并提交（支持自动提交开关）；关闭后不再注入 |

### 4.4 审计、告警与运维（FR-D）

| 编号 | 规格要求 | 验收标准 |
|---|---|---|
| FR-D1 | 三类日志：登录日志（账号 / 时间 / 源 IP / UA / 结果）、应用访问日志（账号 / 应用 / 路径 / 源 IP / 状态 / 耗时）、运行日志（分级、文件 + 数据库），支持筛选与 CSV 导出；日志保留天数可配置（默认 180 天） | 每次登录、应用访问、系统运行事件均可在后台查到；按账号 / 应用 / 时间等条件筛选正确；导出 CSV 对公式注入字符做转义；超过保留期的日志被清理或可配置 |
| FR-D2 | 异常告警：新设备登录、新 IP 登录、登录失败超阈值、高频访问等；通知通道 Webhook（企业微信 / 自定义）与 SMTP 邮件；告警中心可查询、处理、清理；可发送测试通知 | 触发条件满足时生成告警并可收到通知；告警状态处理后可追踪；通道未配置时不影响主流程并给出提示 |
| FR-D3 | HTTPS 与传输安全：支持环境变量证书文件或后台上传 PEM 启用 HTTPS；支持强制 HTTP→HTTPS 跳转（`/healthz` 豁免）与对外域名（`public_origin`）配置；会话 Cookie 采用 HttpOnly / SameSite | 配置证书后以 HTTPS 启动；强制跳转打开时 HTTP 请求跳转到 HTTPS 地址；非法证书配置不启用 HTTPS 并提示；登录 Cookie 无法被脚本读取 |
| FR-D4 | 服务访问配置：后台上设监听端口（1024–65535）与绑定 IP（仅本机 / 所有网卡 / 指定本机网卡 IP），保存后热切换并展示所有可访问地址；端口占用 / 非法地址拒绝并回滚；环境变量 `HOST` / `PORT` 显式指定时后台只读 | 保存新端口/IP 后旧监听释放、新地址可访问、页面自动跳转；切换失败时保持原配置可用；环境变量指定时后台修改返回冲突提示；`localhost` 归一为 `127.0.0.1` |
| FR-D5 | 系统设置：SMTP、告警通道、日志保留、会话超时、密码策略、验证码开关、HTTPS、匿名访问范围等集中配置 | 设置保存后立即生效或明确提示需重启；敏感设置（如 SMTP 密码）不以明文回显 |

### 4.5 桌面客户端与发行（FR-E）

| 编号 | 规格要求 | 验收标准 |
|---|---|---|
| FR-E1 | Tauri v2 桌面客户端：内嵌 Node 后端（sidecar），默认仅监听 `127.0.0.1:18080`（端口被占自动顺延）；数据保存在 `%APPDATA%\com.workbuddy.ztportal`；启动直达登录页（不展示营销首页，浏览器形态保留首页）；单实例；系统托盘实时显示服务状态与菜单；关闭窗口隐藏托盘，托盘"退出"才结束后端；后台切换端口/IP 后窗口自动跟随 | 无需用户安装 Node 即可启动并访问登录页；重复启动唤起已有窗口不产生双后端；关闭窗口后进程驻留托盘；托盘退出后端口释放、后端进程结束；升级不丢数据 |
| FR-E2 | 自绘无边框标题栏：无边框 + 系统阴影；标题栏支持拖动、双击最大化/还原、最小化、最大化/还原、关闭（隐藏到托盘），焦点状态与最大化图标同步；仅桌面壳渲染，浏览器形态不出现；远程页面 IPC 已授权（FR-I1） | 启动 v2.5.0 绿色版后实机确认以上交互与关闭到托盘行为（IPC 权限已在 v2.5.0 修复，跟踪 TAPD 缺陷「【待验证】桌面端无边框标题栏 win_control / win_state IPC 需实机确认」）；浏览器访问时不出现自绘标题栏 |
| FR-E3 | 发行物与打包：绿色版目录 / zip、单文件自解压 EXE（解压到 `%LOCALAPPDATA%` 按版本复用）、MSIX（身份 `F5E5ADD0.WebVPN`、四段版本 `2.7.1.0`）；发行包仅包含运行必需内容（后端源码与依赖、前端产物、许可文件）；版本号六处同步 | 各发行包在干净 Windows 环境可独立启动并登录；发行包不包含测试脚本、开发日志、本地配置与商店身份文件；`LICENSE`、`NOTICE`、`THIRD-PARTY-NOTICES.md` 随包存在；重新打包命令执行成功 |
| FR-E4 | 微软商店与合规：`store/SUBMISSION.md` 覆盖列表文案、认证说明、IARC 问卷、截图、许可条款与提交步骤；6 张 1920×1080 商店截图可由 `npm run screenshots` 自动生成（演示数据虚构）；隐私政策 `docs/PRIVACY.md`（中英双语）并在 GitHub 可公开访问；Apache-2.0 许可完整 | 商店材料逐项可复制提交；`msix.identity.json` 仅保存在本地、不入库（模板 `msix.identity.example.json` 入库）；截图不含真实数据/个人邮箱/端口信息；第三方许可清单可用 `npm run notices` 重新生成（当前覆盖 618 个组件） |
| FR-E5 | 品牌与界面：面向用户统一完整名称「零界零信任WebVPN」；界面遵循 `ui-guidelines.html` 的 Fluent Design 令牌，支持浅/深/跟随系统主题、减少动效、高 DPI 与无障碍；登录页不展示开发者邮箱与端口；管理后台顶栏展示当前访问地址胶囊 | 各页面品牌名称一致无旧名残留；切换主题后刷新保持选择；桌面端登录页仅保留品牌、表单与必要页脚信息 |

### 4.6 审计与可追溯

- 需求 → 实现 → 测试的追踪见 §7。
- 需求新增或变更须更新本表并在 `CHANGELOG.md` 注明用户可见变化；已知未决项进入 `docs/internal/TODO.md` 与 TAPD 缺陷。

### 4.7 体验与性能优化（2026-12-18 已实现）

> 本轮新增：公告逐条管理、解释提示、账号分组多层嵌套与分组授权、后台导航分组、并发压测；压测数据与容量建议见 [`PERFORMANCE.md`](PERFORMANCE.md)。

| 编号 | 规格要求 | 验收标准 |
|---|---|---|
| FR-F1 | 通知公告逐条管理：可逐条发布（标题 + 正文）、逐条删除、逐条置顶 / 取消置顶；门户仅展示已发布公告，置顶优先、其余按发布时间倒序；删除全部公告后门户不回落显示旧版文本配置 | 后台可分别创建多条公告并编辑；置顶某条后门户与后台排序该条在最前，取消后恢复；逐条删除只移除目标公告且门户同步消失；全部删除后门户显示"暂无通知公告"而非旧 `notice_items` 文本 |
| FR-F2 | 界面解释文案：管理后台各页面标题 / 关键按钮 / 分栏及侧栏菜单项提供「?」提示或说明文字，解释板块与操作含义 | 登录管理员后，概览、账号、分组、角色、应用、分类、公告、策略、日志、告警、设置页面的标题或主要操作旁存在可聚焦的解释提示；侧栏各分组与菜单项有名称说明 |
| FR-F3 | 账号分组多层嵌套：账号分组为树形结构（如 单位 → 部门 → 科室 → 员工），支持多级子分组增删改、成员分配与按分组授权应用；对上级分组授权应用后，下级分组内成员自动继承；仍保留按角色（权限）与按账号直接授权，三种方式并集生效 | 可创建 4 层嵌套分组并禁止循环父子关系；删除含子分组的分组被拒；成员分配到子分组后可见上级分组授权的应用，取消分组授权或移出成员后立即不可见；无权限应用访问返回 403；按角色 / 直接授权的既有行为不变 |
| FR-F4 | 管理后台左侧导航按功能分组并拉开间距（概览 / 身份与权限 / 应用与内容 / 安全与审计 / 系统），折叠态仍可识别并保留提示 | 侧栏出现分组标题与分组间距；当前菜单高亮不因分组结构失效；折叠后仅图标并可展开；路由跳转正常 |
| FR-F5 | 并发性能压测：提供可重复执行的压测脚本，覆盖多用户会话 / 多应用端口访问 / 高并发 API 与登录突发，输出吞吐（RPS）、P50 / P95 / P99 延迟、错误率与资源占用；结果形成性能报告并给出容量与优化建议 | 本地隔离环境执行压测脚本成功，记录标准 / 压力场景指标；无错误或错误率在可接受范围；如发现明显瓶颈须修复或记录到 TODO / 性能报告（报告见 `docs/PERFORMANCE.md`，实测 30/100 并发零错误、登录校验异步化后事件循环不阻塞） |

### 4.8 桌面体验与界面细节优化（2026-12-18 已实现）

> 本轮修复与完善：门户「打开应用」在桌面客户端无响应、英文名与标语展示、底部版权信息、当前页面 URL 展示与浏览器打开、字体/图标/按钮上下挤压错位。

| 编号 | 规格要求 | 验收标准 |
|---|---|---|
| FR-G1 | 门户「打开应用」在桌面客户端与浏览器均可用：桌面端点击应用卡片或「打开应用」时，以内置会话打开独立的原生应用窗口（`/p/:id/`，共享主窗口登录态），关闭应用窗口不影响主窗口与托盘；浏览器端以新标签页打开；无法打开时给出明确错误提示而非静默无反应；后台「内网应用 → 打开」采用同一逻辑 | 桌面客户端点击应用卡片/「打开应用」弹出独立窗口并加载代理页面；关闭该窗口后主窗口仍在且托盘正常；浏览器端新标签打开；无会话或应用不可用时显示明确提示 |
| FR-G2 | 英文名与品牌标语展示：在登录页、门户顶栏、功能首页、个人中心/改密页及后台侧栏或页脚展示英文名 `ZeroBound` 与标语「以零信任重建访问边界」，文案统一取自 `web/src/version.js` 常量 | 登录页、门户、首页、后台与页脚均可见 `ZeroBound` 与「以零信任重建访问边界」；修改常量后界面同步变化；中英文混排不挤压换行 |
| FR-G3 | 软件底部常见信息：首页、登录页、门户、个人中心、修改密码页与后台底部展示版权 `© 2026 qiaoyukeji.cn`、`Apache-2.0` 许可、版本/版本类型/构建日期及隐私政策入口；隐私政策链接沿用公开仓库地址 | 各主页面底部可看到版权、许可、版本与隐私政策入口；点击隐私政策在桌面端调用系统浏览器打开、浏览器端新标签打开；窄窗口下自动换行不溢出 |
| FR-G4 | 当前页面 URL 展示与快捷操作：在页面底部/状态栏展示当前页面的完整 URL（随路由变化实时更新），提供「复制」与「浏览器打开」操作；桌面端通过系统默认浏览器打开当前 URL，浏览器端新标签打开 | 切换页面后 URL 文本同步更新；点击复制写入剪贴板并提示成功；点击「浏览器打开」在桌面端打开系统浏览器、浏览器端打开新标签页；长 URL 截断显示且悬浮可看完整地址 |
| FR-G5 | 排版与图标/按钮对齐修复：统一后台页面头部（标题/副标题/右侧操作按钮）、筛选栏、空状态与卡片布局；修复统计卡片标签与帮助图标换行挤压、日志页日期范围选择器宽度不足、侧栏菜单图标与文字对齐、个人中心卡片标题图标基线、表格操作列与分页/按钮间距；主要页面在 1366×768 与 1440×900 下文字、图标、按钮不上下重叠且不溢出 | `npm run build` 成功；主要页面（登录、门户、个人中心、概览、账号、分组、应用、分类、公告、策略、日志、告警、设置）截图走查无文字/图标/按钮上下压住；后台页面标题区操作按钮右侧对齐；统计卡片标签单行显示；日志日期范围选择器完整显示开始/结束日期与图标；侧栏分组/菜单图标居中 |

### 4.9 门户页面文案自定义（2026-12-19 已实现）

> 管理员可在后台「系统设置 → 门户文案」按本单位称谓调整员工门户展示内容，无需改动代码或重新构建；留空时自动回退默认文案。

| 编号 | 规格要求 | 验收标准 |
|---|---|---|
| FR-H1 | 门户文案可配置项：门户左上角名称（`portalBrandName`，留空沿用站点名称 `siteName`）、门户主标题（`portalTitle`，默认「应用门户」）、门户副标题/说明（`portalSubtitle`，默认「您可访问以下已授权的内网与公网应用，点击卡片打开」）、公告区标题（`portalNoticeTitle`，默认「通知公告」）、应用区标题（`portalAppsTitle`，默认「应用中心」）、门户页脚说明（`portalFooterText`，默认留空，可填单位名称、服务电话等，仅在门户页脚展示） | 后台「系统设置」新增「门户文案」标签页，逐项可编辑并附默认值占位提示；保存后门户页左上角名称、主标题/副标题、两个分区标题与页脚说明同步生效；留空的项使用默认文案/站点名称，不出现空白标题 |
| FR-H2 | 持久化与边界校验：上述配置存入 `settings` 表并通过 `/api/session` 下发给门户；登录/改密等其他页面不受门户文案影响；对超长内容与类型不合法请求拒绝保存 | 保存后刷新门户与重新登录仍生效；清空某项后恢复默认；`portalBrandName`/`portalFooterText` 上限 60/120 字，`portalTitle` 上限 40 字，`portalSubtitle` 上限 120 字，`portalNoticeTitle`/`portalAppsTitle` 上限 20 字；超长提交返回 400 且旧值保持 |

### 4.10 稳定性加固、界面冒烟测试与 v2.5.0 整理（2026-12-19 已实现）

> 面向「页面空白 / 卡死」做一轮系统性加固：修正桌面端远程页面 IPC 授权、补全渲染错误兜底、新增可重复执行的 UI 冒烟测试，并清理过期打包残留、升级版本号。

| 编号 | 规格要求 | 验收标准 |
|---|---|---|
| FR-I1 | 桌面端远程页面 IPC 授权修复：主窗口加载 `http://127.0.0.1:<port>/login` 等本地服务地址属于远程来源，需在 `src-tauri/capabilities/default.json` 声明本地回环 + 私有网段 `remote.urls`，并在 `src-tauri/build.rs` 通过 `AppManifest::commands` 生成应用命令权限，capability 显式允许 `allow-win-control` / `allow-win-state` / `allow-open-app-window` / `allow-open-external-url`；应用子窗口（`app-*`）不授予该 capability | 桌面端主窗口内 `win_state` 可返回、`win_control('toggle_maximize')` 可切换最大化；标题栏最小化/最大化/关闭到托盘、门户「打开应用」独立窗口、底部「浏览器打开 / 隐私政策」在发布构建中实际可用；子窗口无法调用主窗口命令 |
| FR-I2 | 页面空白 / 卡死兜底：保留首屏骨架与超时看门狗、路由懒加载 chunk 失败自动刷新一次（60 秒内不重复）；新增全局渲染错误边界：任意子页面渲染/生命周期异常时显示明确错误说明与「重新加载」「返回登录」操作，不再留下空白内容区；切换路由后自动恢复 | 正常路由页面均能渲染非空内容且 `#zt-boot` 被移除；模拟子组件渲染异常时显示错误兜底页（含错误摘要与两个按钮）而非白屏；路由切换后兜底状态清除 |
| FR-I3 | 界面冒烟测试脚本：新增 `npm run test:ui`（`scripts/ui-smoke-test.js`），以隔离临时数据库与随机端口启动后端、注入最小演示数据，使用无头 Chromium / Edge 遍历登录页、应用门户、个人中心、改密页及管理后台全部页面（当前 12 个，含 2026-12-21 新增的「公网应用」）；校验关键选择器、非空正文、无未捕获 JS 异常与无失败脚本资源；输出逐页 PASS/FAIL 与汇总并以退出码反映结果 | `npm run test:ui` 可重复运行且不污染运行时数据库与 `server/data`；全部页面 PASS（当前 16 页）、退出码 0；任一页面白屏、出现错误兜底或抛异常时脚本失败并输出页面信息 |
| FR-I4 | 仓库清理与版本升级：删除过期打包残留（旧版绿色包 / 单文件 EXE / MSIX 与 layout、`src-tauri/resources/.stale`、`store/screenshots/_work`、`*.miora`、空目录 `资料/`、`web/dist` 过期分块）；版本文档与产物更新为 `2.5.0`（构建日期 2026-12-19），六处版本号一致；`CHANGELOG.md` 将未发布条目归档为 `[2.5.0] - 2026-12-19`；文档目录与描述同步 | 工作区仅保留当前版本打包产物与必要源码/文档；`web/dist/assets` 内无孤立旧指纹文件；六处版本号为 `2.5.0` 且 `web/src/version.js` Build 日期为 `2026-12-19`；`CHANGELOG` 含 `[2.5.0]` 条目；提交推送至私有 Codeup 仓库并打 `v2.5.0` 标签 |

### 4.11 Android 客户端（远程服务端地址 + WebView 壳，2026-12-19 已实现）

> 需求原文：「我需要一个安卓版本的软件，填入服务端对外的地址，就能使用。」Android 端只做客户端，不内置 Node 服务端；连接已部署并可被手机访问的 ZeroBound 服务端（局域网或公网地址），复用现有 Web 前端与管理后台。

| 编号 | 规格要求 | 验收标准 |
|---|---|---|
| FR-J1 | 首次启动引导页：未保存服务端地址时进入本地引导页，输入服务端对外地址（接受 `host`、`host:port`、`http(s)://…`，可带路径前缀）；未写协议时先探测 `https://` 失败再回退 `http://`；以 `${base}/healthz`（2xx/3xx 视为可达）探测连通性；成功后保存并进入登录/门户；失败保留输入并显示可读原因（DNS 失败 / 连接被拒绝 / 超时 / 非 ZeroBound 服务等）与重试 | 输入 `192.168.1.20:8080` 自动识别为 HTTP 并连接成功；显式 `https://host` 只走 HTTPS；不可达地址提示原因且可直接修改重试；引导页在 360–430 dp 宽度下布局正常、不被键盘遮挡 |
| FR-J2 | 远程页面 WebView 壳：连接后加载 `${base}/portal`（未登录由前端守卫跳转 `/login`，已登录直接进入门户）；启用 JavaScript、DOM Storage、Cookie、第三方 Cookie、表单/文件选择上传（`<input type=file>`）、HTTP(S) 下载（系统下载管理器，带 Cookie 与 UA）、JS `alert/confirm/prompt` 原生对话框、手势缩放；`target=_blank` / 「打开应用」在壳内同窗口打开 `/p/:id/`；所有 `http/https` 导航留在壳内，`mailto:` / `tel:` 等交系统处理 | 登录后进入门户；点应用「打开应用」在壳内加载 `/p/:id/`，按返回回到门户；文件上传可选到本地文件并提交；下载开始并可在系统下载目录找到；`alert/confirm` 正常弹出；非 http 协议唤起系统应用 |
| FR-J3 | 异常与证书兜底：主框架加载失败（断网、DNS 失败、拒绝连接、超时、SSL 握手失败）或服务端返回 5xx 时显示本地错误页（服务端地址、错误说明与错误码、当前页面地址、「重新加载」「更换服务器地址」），不出现纯白屏；HTTPS 证书不受信任（自签名 / 过期 / 域名不匹配）时弹出风险说明，用户明确选择「继续访问（不推荐）」后可继续本次会话，选择「取消」显示错误页；同一主机的继续选择仅在本次进程内有效 | 飞行模式打开已保存地址显示错误页而非空白页，恢复网络后点「重新加载」恢复；自签 HTTPS 证书触发风险弹窗，取消可回到错误页，继续后可加载页面 |
| FR-J4 | 返回键与更换地址：返回键优先 WebView 历史（含门户内跳转、子页面）；位于 `/`、`/login`、`/portal` 或本地引导/错误页时弹出对话框（标题显示当前服务端地址；选项「更换服务器地址」「退出应用」「取消」）；更换服务器成功后清空旧 Cookie 与缓存并加载新地址；应用快捷方式提供「更换服务器」；连接中（探测状态）不重复提交 | 门户首页按返回出现含当前地址的对话框；选「更换服务器地址」进入引导页并预填当前地址；更换后旧登录态失效；桌面快捷方式可直达引导页 |
| FR-J5 | 持久化与安全：服务端地址保存于应用私有 `SharedPreferences`；`allowBackup=false`；默认允许明文 HTTP（内网常见部署）并在引导页提示公网建议 HTTPS；HTTPS 仅信任系统证书与用户手动安装的 CA，自签证书需用户显式确认；不声明多余权限（`INTERNET`、`ACCESS_NETWORK_STATE`，下载仅在 Android ≤9 请求存储权限）；应用名「零界零信任WebVPN」、与项目一致的图标 | 杀进程重启后自动进入上次服务端；`aapt2 dump badging` 权限仅含上述项；`allowBackup` 为 false；引导页含 HTTP/HTTPS 提示文案 |
| FR-J6 | 构建与交付：新增 `android/` Gradle 工程（纯 Java，`minSdk 26`、`targetSdk 34`、`compileSdk 34`，`versionName` 读取根 `package.json` 版本、`versionCode = major*10000+minor*100+patch`）；`npm run build:android`（`scripts/build-android.js`）自动定位 JDK 17 / Android SDK / Gradle，执行 release 构建并复制 `dist-android/ZeroBound-Android-<版本>.apk`；发布签名使用本机 `android/keystore.properties` + JKS（均 `.gitignore`，密钥与口令不入库），缺失时以调试签名兜底；构建脚本校验 APK 包名、版本、签名与关键组件 | `npm run build:android` 退出码 0 并输出 APK；`aapt2 dump badging` 显示包名 `cn.qiaoyukeji.zerobound`、`versionName=2.7.1`、`minSdk=26`、`targetSdk=34`；`apksigner verify` 通过；APK 内含 `assets/setup.html`、`assets/error.html` |
| FR-J7 | 移动端管理后台适配：在窄屏（WebView / 手机浏览器，视口宽度 ≤768px）打开管理后台全部页面（当前 12 个，含「公网应用」）时布局正常、不出现遮挡与裁切——侧栏改为抽屉（默认收起，顶栏按钮展开，点击遮罩 / 菜单项 / 返回键收起），主内容占满宽度；顶栏收敛（隐藏服务胶囊与头像等次要元素，标题可省略）；表格取消右侧固定列吸顶（避免遮住内容），改为整体横向滚动；弹窗宽度适配视口且内容区可滚动；表单标签在窄屏改为上下排布；筛选栏、工具栏、分页、卡片内边距随视口收缩，页面不出现整页横向滚动 | 360×640、390×844、430×932 三种视口下逐个打开 `/admin` 及 11 个子页面：`document.documentElement.scrollWidth ≤ innerWidth + 1`，侧栏默认不可见且点击按钮后可见（带遮罩），表格可横向滚动且操作列不再固定覆盖，弹窗完整显示在视口内，表单标签在控件上方，无元素重叠 |

### 4.12 首页介绍优化、公网应用与体验修复（2026-12-21，待发版）

| 编号 | 需求 | 验收标准 |
|---|---|---|
| FR-K1 | 首页介绍内容更新：公开首页 `/` 准确介绍产品定位与最新能力——统一应用门户、零信任逐请求鉴权、路径 / 域名双模式接入（业务系统零改造）、跨域会话与匿名回调、公网应用直达（不代理）、多因素认证、访问策略、审计告警、应用层防护，以及浏览器 / Windows 桌面 / Android 多端接入；底栏 CTA 按钮文案清晰可见；文案与实际实现一致，不夸大 | 首页首屏、能力卡片（含「两种接入方式」对比区）、访问流程与多端接入区、底部 CTA 内容完整；CTA 按钮白底深蓝字可读（非白底白字）；不含过时描述（如「仅支持内网应用」）；375px 手机视口到桌面宽屏布局正常、无横向滚动；浅色 / 深色主题对比度正常 |
| FR-K2 | 公网应用（不代理）：管理后台「应用与内容」新增「公网应用」菜单与列表，可新增 / 编辑 / 删除 / 启用停用公网应用，字段含名称、分类、图标、描述、公网地址（仅允许 `http://` / `https://`）、授权对象；公网应用**不经过反向代理**，`/p/:id/*` 不得转发；仍沿用角色 / 账号直连 / 分组三通道授权，授权后在内网应用门户分类中展示并标注「公网直达」，点击在原生门户新标签或桌面系统浏览器打开；后台不再展示与代理相关的超时 / Cookie / 水印 / 脱敏 / SSO 代填 / 代理增强配置 | 新增公网应用保存成功并出现在门户已授权分类下；未授权账号 `/api/my/apps` 不可见；`/p/<公网应用ID>/` 返回 403 且不发起任何上游请求；公网地址非 http(s) 或为空返回 400；内网应用原有列表、代理与授权行为不变；`/api/admin/apps?type=public` 与 `?type=proxy` 过滤正确 |
| FR-K3 | 双因素认证二维码修复：修正 `server/src/qrcode.js` 的寻像图形、校正图形、格式信息、数据块交错与功能模块占位，使生成的二维码可被主流验证器扫描；个人中心绑定弹窗展示清晰二维码、手动密钥与验证码输入 | 对生成二维码解码可完整还原 `otpauth://totp/...` URI，且与页面手动密钥一致；用该 URI 生成的动态码可完成绑定；弹窗宽度在移动端不溢出 |

### 4.13 域名模式接入、跨域会话与匿名回调（2026-12-22，待发版）

背景：生产内网服务 A、B 及第三方平台回调（企业微信、钉钉、支付等）要求**尽量不修改 A/B 的文件与配置**，且 A、B 与网关不一定同属一个父域。因此新增「域名模式」：公网 DNS 将 A/B 原域名指向网关，网关按 Host 路由并保留原 Host / 原路径 / 原响应头转发；登录后通过一次性票据在各绑定域名写入本地会话 Cookie（不依赖父域共享 Cookie），使 A 前端以原域名调用 B 时携带 B 域会话并沿用 B 原有 CORS 配置；第三方回调按「应用级匿名回调路径白名单」逐条放行。

| 编号 | 需求 | 验收标准 |
|---|---|---|
| FR-M1 | 域名模式接入：应用可配置一个或多个**接入域名**（可选，仅域名本身，不含协议/端口/路径，小写规范化；同一域名只能绑定一个应用）；开启后网关按请求 Host 命中应用并转发到原后端地址，与 `/p/:id/` 路径模式并存。域名模式**保留原始 Host、原路径、原查询串**，原样透传上游 `Location`、`Set-Cookie`（含 `Domain`）与 HTML，不做路径前缀改写；仅应用自定义响应 Header 规则与标准逐请求鉴权（会话/授权/策略/审计）生效；支持 HTTP 与 WebSocket。绑定域名下 `/login`、`/change-password` 及网关认证类接口（`/api/login*`、`/api/logout`、`/api/captcha`、`/api/session`、`/api/version`、`/api/service-info`、`/api/my/*`、`/__zb/*`）保留给网关，其余 `/api/*` 与页面路径归业务应用；管理后台弹窗可编辑接入域名并回显 | 保存非法域名（带协议/端口/路径）返回 400；域名冲突返回 400 并指明占用应用；未登录访问绑定域名 302 到当前域名的 `/login?redirect=...`；登录后访问绑定域名按原路径/查询串/原 Host 转发，上游收到 `Host` 为绑定域名且不含网关注入的会话 Cookie；上游 `Access-Control-Allow-Origin` 等 CORS 头与 `Set-Cookie: ...; Domain=...; Path=/` 原样返回；关闭/留空域名不影响路径模式 |
| FR-M2 | 跨域会话扇出（不依赖同父域）：登录或二次验证成功后，若存在其他已绑定域名，响应返回 `ssoSyncUrl`；浏览器依次访问每个绑定域名的一次性票据端点 `GET /__zb/sso/continue?t=...`，为当前域名写入本地会话 Cookie（同一服务端会话、各自域名独立 Cookie、HttpOnly），最终 302 回到登录前所在域名的回跳地址（`redirect` 仅允许站内相对路径，回跳默认：绑定域名下为 `/`，否则 `/portal`）；票据 90 秒过期、单次使用、绑定目标域名；无其他绑定域名时 `ssoSyncUrl` 为空，登录流程不变；服务端会话失效/登出后所有域的本地 Cookie 同时失效 | 中央域名登录返回指向首个绑定域名的 `ssoSyncUrl`；依次访问 A、B 两个绑定域名均下发与登录会话一致的 `zt_session` Cookie；最后一跳 Location 为登录源域名 + 回跳路径（如 `/portal`）；重复使用同一票据返回 400、无效/过期票据 400、非绑定域名 400；在 A 域名登录时同步地址跳过 A、从 B 开始；用户名密码错误、验证码、MFA 等原有登录逻辑不受影响 |
| FR-M3 | 匿名回调路径与跨域预检：应用可配置多条**匿名回调路径**（精确路径或以 `/*` 结尾的前缀 + 允许的方法集合 + 可选来源 IP/CIDR 白名单 + 备注），禁止 `/`、`/*`、`..`、查询串与非法方法；命中请求免登录会话直接转发到该应用，其余路径仍强制登录；网关对绑定域名的 `OPTIONS` 预检请求匿名放行（供 A 前端以原域名跨域调用 B，B 原有 CORS 响应不变）。安全护栏：匿名回调按「应用+来源 IP」限流 120 次/分钟、预检按 IP 限流 240 次/分钟，匿名回调请求体上限 1MB（超出 413），超限返回 429，审计日志记录为「匿名回调（备注）/匿名预检」 | 未登录 GET/POST 命中 `/wecom/callback` 可直通上游并保留原路径/查询串，未配置的方法（PUT）与子路径 `/wecom/callback/extra` 仍 302 登录；`/hook/*` 前缀 + `POST` + `127.0.0.0/8` 白名单命中生效；普通接口 `/api/private` 未登录仍跳转登录；跨域预检 OPTIONS 返回上游 204 且带 `Access-Control-Allow-Origin`；盲改/带 `..`/`CONNECT` 等非法配置返回 400；审计日志有对应匿名记录 |
| FR-M4 | 公网部署基础限流：登录、验证码、登录页提示接口按来源 IP 限流（登录 60 次/分钟、验证码 120 次/分钟、登录提示 60 次/分钟），超限返回 429；其余公网加固项（默认凭据提示收敛、强制 HTTPS、`TRUST_PROXY`、`public_origin`）沿用既有部署配置与 TODO 清单 | 同一 IP 高频请求 `/api/login`、`/api/captcha`、`/api/login-hint` 超出阈值返回 429；原有登录、验证码、修改密码、首次登录提示等测试全部仍通过 |

---

## 5. 非功能性需求

| 类别 | 要求 | 验证方式 |
|---|---|---|
| 安全 | 逐请求鉴权、最小权限、验证码 + 失败锁定 + MFA + 策略多层防护；口令 `scrypt` 加盐哈希；TOTP 防重放；CSV 导出防公式注入；强制 HTTPS 可启用；默认仅回环监听（桌面端） | `security-test.js`、`phase2-test.js`、`https-test.js` 等安全回归；安全审计项已纳入测试（强制 MFA 绕过、TOTP 重放、CSV 公式注入等） |
| 性能 | 满足内部员工并发使用；代理转发低延迟；异常请求超时断开；不同用户/应用会话隔离；单实例 500–1000 在线账号日常使用不卡死 | 代理超时与回退逻辑；`service-test.js` 监听切换；`npm run loadtest` 回归（30 并发：接口 2,356 RPS / 代理 615 RPS / 混合 1,085 RPS，0 错误；100 并发无错误，详见 `docs/PERFORMANCE.md`） |
| 兼容性 | 现代 Chromium / Edge / Firefox 浏览器；Node.js ≥ 22.5；桌面端 Windows 10 1809+ x64 / Windows 11；单文件 EXE 依赖系统自带 `tar.exe`（Win10 1803+）；WebView2 运行时 | 各构建产物在干净 Windows 环境启动验证；浏览器形态不渲染自绘标题栏 |
| 可运维性 | 后台上看代理连通性、服务状态与可访问地址；分级日志与落盘；环境变量可锁定配置；应用启停与账号批量管理 | `service-test.js`、`logger-test.js`、`functional-test.js` |
| 合规与隐私 | 日志默认保留 180 天可配、可导出；隐私政策中英双语；数据仅存本机/自管服务器，无遥测、无广告、无内购、无 UGC；Apache-2.0 许可及 NOTICE、第三方许可清单 | 隐私政策与商店材料一致性核对；`npm run notices` 生成结果 |
| 可用性 / 界面 | 浅/深主题与跟随系统、减少动效、高 DPI、无障碍；界面文案统一完整品牌名 | 界面走查与商店截图核对 |

---

## 6. 边界情况与已知风险

### 6.1 能力边界

- 仅支持 B/S 架构 Web 应用（HTTP/HTTPS）；不支持 RDP、SSH、数据库、C/S 客户端及任意 TCP/UDP 隧道。
- 非 UTF-8 编码、硬编码绝对地址、严格 CSP 的老旧 Web 系统可能需要应用侧配合或接受部分改写限制（详见 [`PROXY-SUPPORT.md`](PROXY-SUPPORT.md)）。
- 依赖内网服务器与各业务系统网络连通；服务器离线则全部应用不可访问。
- 桌面端仅构建 Windows 版本；单文件 EXE 与绿色版未做代码签名，部分杀毒软件可能误报（正式分发建议签名或走 MSIX）。
- 业务数据在 `%APPDATA%`（桌面端）或 `server/data`（服务端），绿色版与单文件 EXE 本身不实现便携数据目录。

### 6.2 已知风险与未决事项（对应 TODO / TAPD）

| 风险 / 未决项 | 影响 | 当前处置 |
|---|---|---|
| 公网暴露前未完成安全加固：`/api/login-hint` 默认凭据提示可被匿名读取、缺少按 IP 的登录/验证码限流、强制 HTTPS 与 `TRUST_PROXY` / `public_origin` 待按实际网络配置 | 直接暴露公网会放大撞库、枚举与初始凭据泄露风险 | 仅内网使用可接受；**公网部署前必须完成** `TODO.md` P0 项；TAPD 缺陷「【待加固】公网部署前关闭 `/api/login-hint` 并补充登录按 IP 限流」优先级 High |
| 桌面端无边框标题栏 `win_control` / `win_state` / `open_app_window` 等 IPC 权限 | 拖动、双击最大化、关闭到托盘、打开应用独立窗口异常 | **v2.5.0 已修复**：`build.rs` 声明命令清单 + capability `remote.urls` 授权远程页面 IPC（FR-I1）；待实机用 v2.5.0 绿色版确认交互；TAPD 缺陷「【待验证】…」Medium |
| 私有主库（Codeup）推送 | 私有库尚未成为远端事实来源（仅本地提交） | **已解决**：2026-12-19 个人访问令牌调为读写后以 `oauth2:<令牌>` 一次性 URL 推送 `main`（`3c05cc3`）与 `v2.5.0` 标签成功，远端与本地一致（令牌不入库） |
| 派生文档与截图尚未随公开库导出 | 公开库快照滞后于私有库 | 本地与 Codeup 均已打 `v2.5.0` 标签；执行 `scripts/export-public.ps1 -Tag v2.5.0 -DryRun` 确认后再 `-Push`（`TODO.md` P2） |
| 标准 SAML / OIDC 身份对接未实现 | 统一身份平台对接需定制 | 当前以 SSO 表单代填（FR-C6）覆盖无标准协议老系统；已输出评估 [`SSO-INTEGRATION-ASSESSMENT.md`](SSO-INTEGRATION-ASSESSMENT.md)：推荐 OIDC 授权码 + PKCE 优先、SAML 2.0 SP 其次、LDAP 仅做账号同步；P0 最小可用 8–11 人日、全量（P0–P2）24–32 人日。**已列入后续计划，近期不实施**，待有明确第三方身份平台对接需求后启动 |
| Android 客户端尚未在真机 / 模拟器实机验证（当前环境无设备与模拟器镜像） | 个别机型 WebView 版本差异、返回键 / 文件选择 / 下载 / 自签证书弹窗可能出现兼容问题 | 已完成 APK 构建、清单 / 签名 / 资源校验及本地引导页与错误页无头浏览器渲染检查；待用 Android 8+ 真机按 `docs/ANDROID.md` 验证清单确认，问题按缺陷修复 |
| Android 客户端默认允许明文 HTTP，且 HTTPS 允许用户手动确认自签证书 | 公网直连场景下存在被中间人窃听 / 劫持风险 | 引导页明确提示公网部署建议使用 HTTPS 正式证书；公网接入前仍须完成 §6.1 P0 加固（强制 HTTPS、限流等） |
| Android 未上架应用商店，仅提供 APK 侧载 | 分发需手动允许安装未知来源；大规模分发受限于签名与渠道 | 当前定位内部 / 小范围分发（`dist-android/`）；上架所需 AAB、软著、隐私表单列后续规划 |
| 通用客户端与双模式单包未实施 | 多终端/共享中心服务端场景暂不支持 | 仅可行性分析归档（25–37 人日估算），暂不排期 |
| 单进程容量边界：单机单 Node 进程 CPU 单核跑满后吞吐饱和（约接口 2,300 RPS / 代理 600 RPS），SQLite 单文件不支持多进程共享写入 | 超过 1,000 人同时在线或大量并发代理大页面时延迟升高 | 见 `docs/PERFORMANCE.md` §4：小规模单实例可直接用；更大规模加 Nginx、按部门拆分实例或按演进路线迁移 MySQL；已消除登录阻塞事件循环的瓶颈 |

---

## 7. 追踪矩阵（需求域 → 实现 → 回归）

| 需求域 | 主要实现位置 | 回归 / 验证 |
|---|---|---|
| FR-A1 / A2 / A5 登录、初始管理员、强制改密、账号生命周期 | `server/src/auth.js`、`server/src/api.js`、`web/src/views/Login.vue`、`ChangePassword.vue`、`admin/Users.vue` | `functional-test.js`、`first-login-test.js`、`password-policy-test.js`、`security-test.js` |
| FR-A3 / A4 MFA、恢复码、可信设备、邮箱验证码 | `server/src/mfa.js`、`email-otp.js`、`smtp.js`、`web/src/views/Profile.vue`、`Login.vue` | `phase2-test.js`、`email-otp-test.js` |
| FR-B1 / B2 RBAC 与直接授权 | `server/src/auth.js`、`api.js`、`db.js`、`web/src/views/admin/Roles.vue`、`Apps.vue` | `functional-test.js`、`grant-path-test.js`、`security-test.js` |
| FR-B3 / B4 门户、公告、分类、个人中心 | `server/src/api.js`、`web/src/views/Portal.vue`、`Profile.vue`、`admin/Announcements.vue`、`Categories.vue` | `functional-test.js`、`phase2-test.js` |
| FR-C1 ~ C4 反向代理、改写、WebSocket、Header、内层代理 | `server/src/proxy.js`、`proxy-agent.js`、`util.js`、`web/src/views/admin/Apps.vue` | `proxy-enhance-test.js`、`phase2-test.js`、`tests/proxy-rewrite-page/` 自检页 |
| FR-C5 访问策略引擎 | `server/src/policy.js`、`web/src/views/admin/Policies.vue` | `phase2-test.js` |
| FR-C6 水印、脱敏、SSO 代填 | `server/src/proxy.js`、`api.js` | `phase2-test.js` |
| FR-D1 / D2 日志审计、告警通知 | `server/src/logger.js`、`alert.js`、`smtp.js`、`api.js` | `logger-test.js`、`phase2-test.js`、`email-otp-test.js` |
| FR-D3 HTTPS / 强制跳转 | `server/src/index.js`、`api.js` | `https-test.js` |
| FR-D4 / D5 服务访问热切换、系统设置 | `server/src/service.js`、`api.js`、`web/src/views/admin/Settings.vue` | `service-test.js`、`phase2-test.js` |
| FR-E1 / E2 桌面端、托盘、单实例、标题栏 | `src-tauri/src/lib.rs`、`web/src/components/TitleBar.vue`、`web/src/desktop.js` | 构建与实机验证；`win_control`/`win_state` 待实机确认 |
| FR-E3 / E4 / E5 打包发行、商店材料、品牌界面 | `scripts/build-portable*.js`、`build-msix.js`、`prepare-tauri-resources.js`、`capture-store-screenshots.js`、`store/SUBMISSION.md`、`docs/PRIVACY.md` | `npm run build:*`、`npm run screenshots`、`npm run notices`、商店材料核对 |
| FR-F1 / F2 公告逐条管理、解释提示 | `server/src/api.js`、`web/src/views/admin/Announcements.vue`、`Layout.vue`、`Portal.vue`、各管理页 `HelpTip` | `group-announcement-test.js`、`functional-test.js`、`web` 构建 |
| FR-F3 账号分组多层嵌套与分组授权 | `server/src/db.js`（`user_groups`/`user_group_members`/`user_group_apps`）、`auth.js`（递归 CTE 三通道并集）、`api.js`、`web/src/views/admin/Groups.vue`、`Users.vue`、`Apps.vue` | `group-announcement-test.js`、`grant-path-test.js` |
| FR-F4 后台侧栏分组 | `web/src/views/admin/Layout.vue`、`router.js` | 前端构建与页面走查 |
| FR-F5 并发压测与性能优化 | `scripts/load-test.js`、`server/src/util.js`（异步密码校验）、`auth.js`/`proxy.js`（热路径预编译）、`db.js`（PRAGMA） | `npm run loadtest`、`docs/PERFORMANCE.md`、`npm test` |
| FR-G1 打开应用（桌面独立窗口 / 浏览器新标签） | `src-tauri/src/lib.rs`（`open_app_window`、窗口关闭事件仅拦截主窗口）、`web/src/desktop.js`（`openAppUrl`）、`Portal.vue`、`admin/Apps.vue` | 前端构建、Rust `cargo check`、页面走查 |
| FR-G2 英文名与标语展示 | `web/src/version.js`（`PRODUCT_NAME_EN`/`BRAND_SLOGAN`）、`BrandLogo.vue`、`Login.vue`、`Portal.vue`、`Home.vue`、`admin/Layout.vue`、`AppFooter.vue` | 前端构建与截图走查 |
| FR-G3 底部版权与常规信息 | `web/src/components/AppFooter.vue`、`CurrentUrl.vue`、各主页面与后台 `Layout.vue` | 前端构建与截图走查 |
| FR-G4 当前页面 URL 展示与浏览器打开 | `web/src/components/CurrentUrl.vue`、`openExternalUrl`（`desktop.js` + Rust `open_external_url`） | 前端构建、页面走查、Rust `cargo check` |
| FR-G5 排版与图标/按钮对齐修复 | `web/src/theme.css`（共享页头/筛选栏/表格样式）、`Dashboard.vue`、`Logs.vue`、`Profile.vue`、`Layout.vue`、`Apps.vue`、`Groups.vue` 等 | 前端构建、`npm run screenshots` 多页面走查 |
| FR-H1 门户文案自定义 | `server/src/db.js`（默认设置项）、`server/src/api.js`（`SETTING_MAP`/`SETTING_RULES`/`/api/session`）、`web/src/views/admin/Settings.vue`（「门户文案」标签页）、`web/src/views/Portal.vue`、`web/src/components/AppFooter.vue`（`note`） | 前端构建、`npm test`、页面走查 |
| FR-H2 门户文案持久化与边界 | `server/src/api.js`（设置保存校验）、`server/tests/functional-test.js`（门户文案保存/回退/超长拒绝用例） | `cd server && npm test` |
| FR-I1 桌面端远程页面 IPC 授权 | `src-tauri/build.rs`（`AppManifest::commands`）、`src-tauri/capabilities/default.json`（`remote.urls` + 四个 `allow-*` 权限）、`src-tauri/permissions/autogenerated/` | `cargo check` / 发布构建、桌面端 CDP 验证 `win_state` / `win_control` |
| FR-I2 渲染错误边界与空白兜底 | `web/src/App.vue`（`onErrorCaptured` + 兜底界面）、`web/src/main.js`、`web/index.html` | 前端构建、UI 冒烟测试、异常兜底走查 |
| FR-I3 界面冒烟测试 | `scripts/ui-smoke-test.js`、`package.json`（`test:ui`） | `npm run test:ui` |
| FR-I4 残留清理与 2.5.0 版本升级 | `dist-portable/`、`dist-msix/`、`web/dist/`、`src-tauri/resources/`、`store/screenshots/`、六处版本文件、`CHANGELOG.md`、文档 | 目录清理核对、构建、版本一致性检查、私有库推送与 `v2.5.0` 标签 |
| FR-J1 / J4 Android 引导页、地址规范化与探测、返回键 / 更换地址 | `android/app/src/main/java/cn/qiaoyukeji/zerobound/ServerAddress.java`、`MainActivity.java`、`android/app/src/main/assets/setup.html` | Gradle 构建、`scripts/build-android.js` 校验、无头浏览器渲染检查、真机走查 |
| FR-J2 Android WebView 远程壳（Cookie / 上传 / 下载 / JS 对话框 / 同窗口打开应用） | `android/app/src/main/java/cn/qiaoyukeji/zerobound/MainActivity.java`（`WebViewClient` / `WebChromeClient` / `DownloadListener`）、`AndroidManifest.xml` | Gradle 构建、真机走查（登录 → 门户 → 打开应用 → 上传 / 下载） |
| FR-J3 Android 异常页与证书确认 | `MainActivity.java`（`onReceivedError` / `onReceivedHttpError` / `onReceivedSslError`）、`android/app/src/main/assets/error.html` | Gradle 构建、无头浏览器渲染检查、真机走查 |
| FR-J5 / J6 Android 持久化、安全基线与构建交付 | `MainActivity.java`（SharedPreferences、`allowBackup=false`）、`AndroidManifest.xml`（权限 / `network_security_config`）、`android/app/build.gradle.kts`、`scripts/build-android.js`、`package.json`（`build:android`） | `npm run build:android`、`aapt2 dump badging`、`apksigner verify` |
| FR-J7 移动端管理后台适配 | `web/src/views/admin/Layout.vue`（移动端检测、抽屉侧栏与遮罩、顶栏按钮）、`web/src/theme.css`（≤768px 后台 / 表格 / 弹窗 / 表单 / 分页适配） | 无头浏览器 360×640 / 390×844 / 430×932 逐页走查（`scripts/ui-mobile-audit.js`）、`npm run test:ui`、`npm run build:android` 重新打包 |
| FR-K1 首页介绍内容 | `web/src/views/Home.vue` | 前端构建、页面走查（桌面 / 375px 视口） |
| FR-K2 公网应用（不代理） | `server/src/db.js`（`apps.app_type` / `public_url` 迁移）、`server/src/api.js`（`normalizeApp`、`/admin/apps`、`/my/apps`、连通检测）、`server/src/auth.js`（用户应用查询字段）、`server/src/proxy.js`（拒绝代理公网应用）、`web/src/views/admin/Apps.vue`、`PublicApps.vue`、`Layout.vue`、`router.js`、`Portal.vue`、`desktop.js` | `server/tests/public-apps-test.js`、`npm run test:ui`、`npm run test:mobile` |
| FR-K3 双因素二维码修复 | `server/src/qrcode.js`、`web/src/views/Profile.vue` | `server/tests/qrcode-test.js`、`phase2-test.js`、jsQR 解码验证（`otpauth://` 还原） |
| FR-M1 域名模式接入 | `server/src/db.js`（`apps.domains` 迁移）、`server/src/api.js`（域名规范化与冲突校验、应用读写）、`server/src/proxy.js`（按 Host 查找、域名模式保留 Host 不重写响应、WebSocket）、`server/src/index.js`（域名模式挂载、绑定域 `/api/*` 分流）、`web/src/views/admin/Apps.vue`（接入域名配置） | `server/tests/domain-mode-test.js`、`functional-test.js`、`grant-path-test.js`、`public-apps-test.js`、`npm run test:ui` |
| FR-M2 跨域会话扇出 | `server/src/db.js`（`sso_tickets` 表）、`server/src/api.js`（`ssoSyncUrlFor`、`ssoContinue`、登录/二次验证响应）、`server/src/index.js`（`/__zb/sso/continue` 路由）、`web/src/views/Login.vue`（登录/二次验证携带 redirect、收到 `ssoSyncUrl` 整页跳转） | `server/tests/domain-mode-test.js`、`first-login-test.js`、`security-test.js`、`email-otp-test.js` |
| FR-M3 匿名回调与跨域预检 | `server/src/api.js`（`normalizeBypassPaths`、应用读写）、`server/src/proxy.js`（`matchBypass`、OPTIONS 放行、匿名限流与审计）、`server/src/index.js`（绑定域 `/api/*` 归业务）、`web/src/views/admin/Apps.vue`（匿名回调路径配置） | `server/tests/domain-mode-test.js`、`public-apps-test.js` |
| FR-M4 公网基础限流 | `server/src/api.js`（`allowAuthRate`，登录/验证码/登录提示限流） | `functional-test.js`、`first-login-test.js`、`security-test.js`、`domain-mode-test.js` |
| 用户文档 · 操作使用手册 | `docs/USER-MANUAL.md`（角色与入口、快速上手、普通用户 / 管理员操作流程、与第三方软件配合、9 个场景示例、FAQ 与速查表）、`README.md` 文档导航 | 文档评审；功能或页面变更时同步核对手册中的菜单名、字段与默认值 |
| 第三方单点登录评估（未实施，已列入后续计划、近期不实施） | `docs/SSO-INTEGRATION-ASSESSMENT.md`（现状盘点、方案对比、OIDC 详细设计、数据模型、改动范围、工作量与风险） | 文档评审；启动时按 SPEC §8 新增 FR-L 条目再实施，当前不排期 |

**全局质量门禁**：

1. `cd server && npm test` —— 17 组套件 / 681 条断言全部通过；
2. `npm run test:ui` —— 界面冒烟测试全部页面通过（当前 16 页，无空白页、无未捕获异常）；界面 / 管理后台布局改动另需 `npm run test:mobile` —— 360×640 / 390×844 / 430×932 三个手机视口逐个走查管理后台 12 个页面与新增弹窗通过（36 项，FR-J7）；
3. 版本号同步（根 / `server/` / `web/` 的 `package.json`、`src-tauri/Cargo.toml`、`src-tauri/tauri.conf.json`、`web/src/version.js`，Android 构建脚本从根 `package.json` 读取版本）；
4. `npm run build:android` —— Android APK 构建成功并通过包名 / 版本 / 签名 / 资源校验；
5. 依赖变更后 `npm run notices` 更新第三方许可清单；
6. 公开发布前完成 `rules.md` §3.3 的导出演练与商店/隐私政策一致性核对。

---

## 8. 变更管理

1. **需求 / 方案变更**：更新 `docs/SPEC.md`（需求编号、验收标准、风险）→ 必要时同步 `docs/PRD.md` 与 `README.md` → 改代码 → 补测试 → 更新 `CHANGELOG.md`、`docs/internal/TODO.md` 并追加 `docs/internal/MEMORY.md` 全过程记录 → 按 Conventional Commits 提交。
2. **缺陷修复**：先定义复现与验收（可记入 TODO / TAPD 缺陷），修复后补回归断言并用测试证明；收尾补 CHANGELOG `Fixed`（安全类问题记 `Security`）。
3. **文档补录**：修正与代码不一致的文档时，在 `CHANGELOG.md` 的 `Unreleased → Changed` 注明，避免静默漂移。
4. **发布**：遵循 `rules.md` §3.3 的标签与公开导出流程；发布前核对版本号、商店材料、隐私政策链接、第三方许可与 TAPD 状态。
