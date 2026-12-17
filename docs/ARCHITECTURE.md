# 零界零信任WebVPN · 技术栈与功能实现说明

本文档面向开发者，说明系统架构、技术选型、各功能模块的实现原理与关键代码位置。与 [`README.md`](../README.md)（产品介绍）和 [`DEPLOY.md`](DEPLOY.md)（部署）配套阅读。

---

## 1. 整体架构

```
┌─────────────────────────────────────────────────────────────┐
│  访问端                                                      │
│  ├─ 浏览器：登录门户 / 应用橱窗 / 管理后台                    │
│  └─ Tauri 桌面端：Rust 启动器 + WebView + Node sidecar        │
└───────────────┬─────────────────────────────────────────────┘
                │ HTTPS / HTTP
┌───────────────▼─────────────────────────────────────────────┐
│  Node 服务（Express）  server/src/index.js                   │
│  ├─ /api/*     REST API（api.js）→ 鉴权 / 业务 / 管理          │
│  ├─ /p/:id/*   反向代理（proxy.js）→ 内网 Web 应用            │
│  ├─ /*         托管前端静态资源 web/dist                      │
│  └─ /healthz   健康检查                                      │
│        │               │               │                     │
│   auth.js        policy.js       alert.js / logger.js         │
│   会话/RBAC      访问策略        告警/日志                     │
│        │                                                      │
│   db.js（better-sqlite3 / node:sqlite 双引擎 + 幂等迁移）      │
└─────────────────────────────────────────────────────────────┘
                │ 反向代理转发
┌───────────────▼─────────────────────────────────────────────┐
│  内网业务系统（OA / ERP / 监控 / 各类 Web 后台）              │
└─────────────────────────────────────────────────────────────┘
```

核心设计思想：**用户只与门户交互，门户在服务端代替用户访问内网应用**（反向代理模型），从而在每个请求上实施身份校验、策略判断与内容改写，实现"应用级零信任"。

---

## 2. 技术栈选型

| 层 | 技术 | 选型理由 |
|---|---|---|
| 前端框架 | Vue 3 + Vite + Vue Router | 组合式 API、构建快、生态成熟 |
| UI 组件 | Element Plus + TDesign Vue Next（双库并存，渐进迁移） | 历史页面稳定；新组件与登录页采用 TDesign，通过令牌桥接统一视觉 |
| 图标 | @element-plus/icons-vue + tdesign-icons-vue-next | 两套图标库分别以原名 / `T` 前缀注册，避免冲突 |
| 主题 | 自研 Fluent Design 令牌（`theme.css`）+ TDesign 桥接层（`tdesign.css`） | 浅/深双主题、跟随系统、高 DPI、无障碍 |
| HTTP 客户端 | axios | 请求拦截统一处理错误与会话失效 |
| 后端 | Node.js + Express 4 | 轻量、中间件生态完善 |
| 反向代理 | http-proxy-middleware 3 + 自定义 http.Agent | 路径重写、内容改写、WebSocket、内层代理 |
| 数据库 | SQLite（better-sqlite3 优先，node:sqlite 回退） | 零部署、单文件、适合内网中小型场景 |
| 日志 | 自研 logger（分级 + 文件日志） | 轻量可控，写入数据库 runtime_logs 与文件 |
| 安全 | helmet、cookie-parser、svg-captcha、自研 TOTP/RBAC/策略引擎 | 关键安全能力自主可控，减少外部依赖 |
| 桌面端 | Tauri v2（Rust + WebView2） | 体积小于 Electron，系统集成度高 |
| 构建/打包 | Vite + Tauri CLI + NSIS | 一键脚本自动补齐工具链（含国内镜像） |

**零依赖策略**：二维码（`qrcode.js`）、SMTP 客户端（`smtp.js`）、图标生成（`generate-icons.js`）均为自研实现，避免 npm registry 波动导致构建失败。

---

## 3. 后端模块与实现原理

### 3.1 服务入口 — `server/src/index.js`

- 使用 Express 构建，`helmet` 设置安全响应头（关闭 CSP 以免拦截被代理内网应用自身的脚本/样式）。
- 启动时 `resolveTls()` 优先读取环境变量证书文件，其次读取后台配置的 PEM 文本；合法则以 HTTPS 启动，否则 HTTP。
- 监听统一交给 `service.js`：初始地址/端口的优先级为 环境变量 `HOST`/`PORT` → 后台设置 `bind_host`/`bind_port` → 模式默认（桌面 `127.0.0.1:18080`，服务端 `0.0.0.0:8080`）；桌面端端口被占用时自动顺延查找可用端口。
- 中间件顺序：强制 HTTPS 跳转（路由前，`/healthz` 豁免；使用 `service.current().port` 判断）→ `/api` 路由 → `/p` 代理 → 静态资源 → SPA fallback → 错误处理。
- `normalizeOrigin()` 规范化对外域名，避免开放重定向。
- 进程退出（SIGINT/SIGTERM）时通过 `service.stop()` 优雅关闭 HTTP(S) 服务器。

### 3.2 REST API — `server/src/api.js`

约 50 个路由，分为四类：

| 类别 | 代表路由 |
|---|---|
| 公共 | `/version`、`/captcha`、`/login`、`/login/mfa`、`/logout`、`/session`、`/service-info` |
| 用户自助 | `/my/apps`、`/my/roles`、`/my/login-logs`、`/my/password`、`/my/mfa/*` |
| 管理-身份与权限 | `/admin/users`、`/admin/roles`、`/admin/apps` 及批量导入、密码重置 |
| 管理-安全与运维 | `/admin/logs/*`、`/admin/policies`、`/admin/alerts`、`/admin/settings`（含 TLS）、`/admin/service-info` |

- `ok()/fail()` 统一响应格式 `{ ok, ... }`；前端 axios 拦截器据此提示。
- `normalizeApp()` 保存应用时调用 `util.normalizeBackend()`，把 `http://host/base/#/x` 规范为 origin + path_prefix，并给出 warning，从根源上避免"应用打不开"。
- 应用授权双通道：`/admin/apps/:id/users` 与 `/admin/users/:id/apps` 双向回显，数据落 `user_apps` 表。

### 3.3 会话、RBAC 与应用授权 — `server/src/auth.js`

- **会话**：随机 32 字节 token 存入 `sessions` 表与 HttpOnly Cookie；`getSessionUser()` 校验过期、账号状态与临时账号有效期。
- **验证码**：内存 Map 存储，`svg-captcha` 生成 SVG，5 分钟过期，达到阈值自动清理。
- **失败锁定**：超过 `max_failed` 次失败锁定 `lock_minutes` 分钟，成功后清零。
- **RBAC**：用户—角色—应用，通过 `user_roles` / `role_apps` 关联。
- **应用授权**：`hasAppPermission()` 与 `getUserApps()` 用 `UNION` 合并"角色继承"与"直接授权"两条路径，兼容两种授权方式。
- **MFA 触发判定** `mfaReasonFor()`：综合策略强制、系统强制、账号强制、用户已启用且非可信设备四因素。

### 3.4 反向代理核心 — `server/src/proxy.js`

这是零信任网关的心脏，每个请求的处理链：

1. **解析目标**：`/p/:id/*` 取出应用 ID，查库得到规范化后的后端 origin + path_prefix。
2. **逐请求鉴权**：校验会话 → 校验应用启用 → `hasAppPermission()` → `evaluateApp()` 访问策略 → 决定是否 require_mfa / deny。
3. **路径重写**：`normalizeTargetPath()` 拼接 path_prefix 与请求剩余路径，避免重复/丢失（这是"应用打不开"问题的修复点）。
4. **请求改写** `applyHeaderRules()`：按应用配置的 Header 规则对请求/响应做 set/remove，支持占位符。
5. **内容改写**：
   - HTML 中绝对/相对 URL 重写为 `/p/:id/...` 前缀，保证页面内资源仍走网关；
   - `Location` 响应头重写，避免重定向跳出网关；
   - `Set-Cookie` 加 `Path=/p/:id` 前缀并隔离不同应用的 Cookie；
   - SSO 表单代填：在返回的 HTML 中注入脚本，自动填写账号密码并提交；
   - 网页水印、敏感数据脱敏：注入脚本 / 响应体替换。
6. **WebSocket**：`createUpgradeHandler()` 处理 `upgrade` 事件，透传 WS 到后端并复用鉴权。
7. **内层代理** `proxy-agent.js`：当应用配置了 `upstream_proxy`，用自定义 `http.Agent` 通过 HTTP CONNECT 隧道转发，支持需经出网代理才能到达的内网应用。
8. **审计**：每次访问写 `access_logs`（用户、应用、方法、路径、IP、状态、耗时）。

### 3.5 双因素认证 — `server/src/mfa.js`

- 基于 RFC 6238 TOTP：HMAC-SHA1、6 位、30 秒周期；`otpauthUri()` 生成可扫码的跳转链接。
- 恢复码：一次性、哈希存储、可重新生成。
- 可信设备：`trusted_devices` 表，30 天有效期，登录时可勾选免除二次验证。
- 二维码由 `qrcode.js`（零依赖）生成 SVG，供前端直接渲染。

### 3.5.1 邮箱验证码 — `server/src/email-otp.js`

- 依赖后台 SMTP 配置（`smtp_host/smtp_user/smtp_pass`），与 TOTP 并列作为登录第二因子，也可用于个人中心绑定邮箱时的归属校验。
- `email_codes` 表仅存 SHA-256 摘要：`purpose` 区分 `bind`（绑定邮箱）与 `login`（登录二次验证）。
- 安全参数：10 分钟有效、一次性消费（`UPDATE ... WHERE consumed = 0` 原子更新，防并发重复使用）、同一验证码最多 5 次错误尝试、60 秒重发冷却 + 每小时 5 条上限、`timingSafeEqual` 比较摘要。
- 账号字段：`users.email`、`email_verified`（是否已验证）、`email_mfa`（用户是否开启邮箱验证码登录）；后台 `email_otp_login` 为总开关。
- 接口：登录流程 `POST /api/login/mfa/email/send|verify`（需有效 `mfaToken`）；个人中心 `GET/POST/DELETE /api/my/email*`；后台 `POST /api/admin/settings/test-mail` 验证 SMTP 配置。

### 3.6 访问策略引擎 — `server/src/policy.js`

- 模型：主体（全体/用户/角色）× 资源（全局/应用）× 条件（星期、时段、源 IP CIDR）× 动作（deny / require_mfa / allow）。
- 命中规则：按 `priority` 升序、`id` 升序，首个命中决定动作；无命中默认放行。
- `ipInWhitelist()` 手写 IPv4 + CIDR 位运算，支持单个 IP 与 `192.168.1.0/24` 网段。
- `evaluateGlobal()` 在登录时评估是否强制 MFA；`evaluateApp()` 在每次应用访问时评估。

### 3.7 告警与通知 — `server/src/alert.js`

- 检测场景：新设备登录、新 IP 登录、登录失败达阈值、高频访问等。
- 通知渠道：Webhook（企业微信/自定义）与 SMTP 邮件（`smtp.js` 零依赖实现）。
- 告警落 `alerts` 表，支持批量处理、清理与手动测试通知。

### 3.8 日志 — `server/src/logger.js`

- 分级：`debug/info/warn/error`，级别与文件日志开关来自后台设置或环境变量。
- 双输出：控制台 + 文件（`server/data/logs/`），同时运行日志入库 `runtime_logs` 供后台检索与下载。
- 登录日志、访问日志分别入 `login_logs` / `access_logs`，支持 CSV 导出。

### 3.9 数据库层 — `server/src/db.js`

- 双引擎：优先 `better-sqlite3`；若原生模块不可用，回退 Node 22 内置 `node:sqlite`（实验特性）。
- 启动时创建全部表并 `INSERT OR IGNORE` 默认设置；所有结构变更通过幂等迁移完成（含历史脏数据 `target_url` 拆分、站点名品牌升级）。
- `transaction()` 兼容层抹平两种引擎的事务 API 差异。
- 定时清理过期会话、MFA pending、可信设备与超期日志。

### 3.10 工具 — `server/src/util.js`

- `normalizeBackend()`：地址规范化（origin / path_prefix / warning）。
- `passwordIssue()`：密码复杂度校验（长度、字符类别、是否含账号名）。
- `hashPassword()` / `randomToken()`：口令哈希与随机令牌。

### 3.11 监听控制器 — `server/src/service.js`

统一管理 HTTP(S) 服务器的启动、热切换端口/绑定地址与运行时信息，避免 `index.js` 与后台设置各维护一套监听状态。

- **状态**：`current()` 返回当前 `{host, port, scheme}`；`snapshot()` 返回协议、host、port、可访问 URL 列表（`0.0.0.0` 时展开本机回环 + 各网卡局域网地址）、`desktop` 标记与启动时间；`desktop` 模式下绑定 `127.0.0.1` 与端口被占时自动顺延查找可用端口。
- **校验**：端口限定 `1024–65535`；绑定地址仅允许 `0.0.0.0`、`::`、`127.0.0.1`、`::1` 及本机实际网卡 IP（`lanAddresses()` 读取 `os.networkInterfaces()`），否则拒绝为「不属于本机网卡」。`normalizeHost()` 将 `localhost` 归一为 `127.0.0.1`。
- **热切换** `rebind({ host, port })`：
  - 仅改端口：先启动新端口监听并等待 `listening`，成功后再关闭旧监听；新端口被占用时保持旧监听不变并返回失败。
  - 同端口换 IP：返回 `samePort: true`，由 `api.js` 在响应发出后调用 `switchHostOnSamePort()` 关闭旧监听并监听新地址；新地址失败时重新监听原地址并回滚数据库中的 `bind_host`。
  - 端口与 host 同时变化：直接按新地址/端口重建监听，失败则恢复原监听。
- **环境变量锁定**：`config.hostEnv` / `config.portEnv` 非空时，后台对应字段只读（`service-info` 的 `envLocked`/`envValues` 标识），修改请求返回 409，避免后台与启动参数冲突。
- **运行时文件**：启动/切换成功后写出 `runtime.json`（`host/port/scheme/connectHost/url/pid/updatedAt`），路径由 `ZT_RUNTIME_FILE` 指定；桌面端主程序轮询该文件以加载或跟随新地址。
- **退出**：`stop()` 关闭监听，供 `index.js` 在 SIGINT/SIGTERM 时调用。

---

## 4. 前端模块与实现

| 文件 | 职责 |
|---|---|
| `main.js` | 应用入口；Element Plus 全量 + TDesign 按需注册；图标分别以原名 / `T` 前缀注册 |
| `router.js` | 路由与鉴权守卫：未登录跳登录页并记录 redirect；非管理员拦截后台路由；桌面壳下根路径直接进入登录页 |
| `api.js` | axios 封装，统一 baseURL、错误处理与会话失效跳转 |
| `desktop.js` | 桌面壳（Tauri）探测 `window.__TAURI_INTERNALS__`，封装窗口控制命令 `win_control` / `win_state` |
| `TitleBar.vue` | 桌面端自绘标题栏（仅桌面壳渲染）：拖动、双击最大化、最小化 / 最大化 / 关闭到托盘、服务状态指示 |
| `theme.js` / `theme.css` | 主题初始化（防闪烁）、明暗令牌、Fluent 视觉规范 |
| `tdesign.css` | TDesign → Fluent 令牌桥接，保证两套组件视觉一致 |
| `version.js` / `VersionInfo.vue` | 品牌与版本信息（全站统一名称与版本常量），版本徽标 + 简短页脚（`vX.Y.Z · 版本类型 · Build 日期`） |
| `BrandLogo.vue` | 统一品牌标识（mark / full 两种形态） |
| `HelpTip.vue` | TDesign Tooltip 实现的字段说明提示，全站按钮/板块旁解释 |
| `views/Login.vue` | **TDesign 示范页**：t-form / t-input / t-button / t-checkbox + 两步登录（密码 → MFA） |
| `views/Portal.vue` | 员工应用橱窗，卡片式展示已授权应用 |
| `views/Profile.vue` | 个人中心：改密、MFA 管理、可信设备、登录记录 |
| `views/admin/*.vue` | 管理后台 10 个页面（概览、账号、角色、应用、分类、公告、日志、策略、告警、设置） |

---

## 5. 桌面客户端实现（`src-tauri/`）

- `src/lib.rs`：Rust 启动器与桌面壳。
  - **单实例**：绑定回环占位端口 `47831`，失败时连接该端口发送 `zerobound-show` 唤起已有窗口后退出，避免双实例双后端。
  - **启动**：定位资源目录（可执行文件旁 `resources/app` 或 `app`）→ 解析 sidecar `node-server`（运行时为 `node-server.exe`）→ 以 `ZT_DESKTOP=1`、`ZT_RUNTIME_FILE`、`DB_PATH`、`STATIC_DIR` 启动 → 等待/轮询 `runtime.json` → 创建窗口加载 `http://127.0.0.1:<port>/login`。
  - **端口跟随**：后台线程每约 1.2 秒读取 `runtime.json`（同时监听 sidecar 退出事件），地址或端口变化时更新托盘状态并 `navigate` 主窗口；sidecar 退出后托盘状态变为「后端已停止」。
  - **托盘与窗口**：启用 `tray-icon` feature，托盘图标 tooltip 与禁用态状态项实时显示「启动中 / 运行中 host:port / 后端已停止」；菜单含「打开主窗口」「在浏览器中打开」「退出」；左键单击（抬起）/双击唤起窗口，关闭窗口事件 `prevent_close` 后隐藏到托盘，选择「退出」才真正结束进程与 sidecar。
  - **无边框窗口与自绘标题栏**：主窗口以 `.decorations(false).shadow(true)` 创建（保留系统阴影、边缘缩放与最大化不遮挡任务栏），由前端 `TitleBar.vue` 自绘标题栏；Rust 侧注册 `win_control`（minimize / toggle_maximize / close / start_dragging）与 `win_state` 命令，供标题栏通过 IPC 调用。
- `tauri.conf.json`：产品名「零界零信任WebVPN」，版本 `2.4.0`，`externalBin: binaries/node-server`，`resources: resources/app`，`beforeBuildCommand` 调用资源准备脚本，`targets: [nsis]`。
- 前端配合：桌面壳下根路径直接进入登录页，浏览器部署形态仍保留产品首页；`Login.vue` / `Portal.vue` 已移除端口、运行信息与开发者邮箱展示；`admin/Layout.vue` 顶栏服务胶囊展示 `host:port`；`admin/Settings.vue` 提供绑定 IP/端口配置并在切换后自动跳转新地址；`zt_device_id` 使用 Cookie（同主机名跨端口共享）。
- `scripts/prepare-tauri-resources.js`：打包前按**白名单**把后端运行所需内容（`server/src`、`server/package.json`、`server/node_modules`）、`web/dist/` 与 `LICENSE`/`NOTICE`/`THIRD-PARTY-NOTICES.md` 同步到 `src-tauri/resources/app`；测试脚本、测试日志与 `data/` 不进入发行包。
- `scripts/build-desktop.js`：一键脚本（环境自检 → 工具链安装 → 依赖 → 图标/前端构建 → 资源暂存 → Tauri 打包），内置国内镜像。
- `scripts/build-portable.js`：生成绿色版目录（`ztportal.exe` + `node-server.exe` + `resources/app` + 许可文件）；`scripts/build-msix.js`：基于绿色版目录生成 `AppxManifest.xml`、`Assets` 图标与 `.msix` 包，支持 `--identity-name/--publisher/--display-name/--version/--layout-only`。

---

## 6. 安全设计要点

1. **持续验证**：代理层每请求鉴权，而非一次登录放行所有流量。
2. **最小权限**：授权粒度到单个应用，角色批量 + 用户直连双通道。
3. **纵深防御**：验证码、失败锁定、MFA、可信设备、访问策略、密码复杂度多层叠加。
4. **会话安全**：HttpOnly Cookie、过期清理、临时账号到期失效。
5. **传输安全**：可选 HTTPS + 强制跳转 + 安全 Cookie。
6. **数据防护**：网页水印、敏感信息脱敏、Cookie 路径隔离。
7. **可审计**：三类日志 + 告警，满足合规追溯。
8. **供应链稳定**：核心能力零依赖自研，国内镜像加速构建。

---

## 7. 测试

`server/tests/` 目录下 11 组端到端脚本（另含手动烟测 `smoke-test.js`），累计约 290 条断言全部通过：

| 脚本 | 覆盖 |
|---|---|
| `functional-test.js` | 账号/角色/应用 CRUD 与授权（29） |
| `first-login-test.js` | 首次登录强制改密、默认凭据提示、重置密码强制改密（23） |
| `phase2-test.js` | MFA/策略/水印/脱敏/SSO/告警（54） |
| `https-test.js` | HTTPS 与强制跳转（23） |
| `proxy-enhance-test.js` | Header 规则与内层代理（19） |
| `password-policy-test.js` | 密码复杂度（12） |
| `logger-test.js` | 分级与文件日志（11） |
| `grant-path-test.js` | 双通道授权路径（14） |
| `security-test.js` | 会话失效、MFA 限次、重置密码后旧会话失效等（20） |
| `email-otp-test.js` | SMTP 配置、邮箱绑定、验证码登录与限速（46） |
| `service-test.js` | 监听地址/端口热切换、旧端口释放、非法值/占用拒绝、失败回滚、环境变量锁定（36） |
| `smoke-test.js` | 基础健康检查与登录（需手动先启动服务） |

运行方式：`cd server && npm test`（总入口 `tests/run-all.js` 依次执行并汇总），或 `node tests/<脚本名>`。各脚本自行拉起独立子进程与临时数据库，无需手动先启动服务。

---

## 8. 扩展指引

- **新增安全能力**：在 `proxy.js` 的请求/响应改写链中插入处理函数，并在 `api.js` 增加对应配置项与前端页面。
- **接入新应用**：管理后台「内网应用」登记后端地址与路径前缀 → 「分配用户」授权 → 门户点击打开。
- **增加 TDesign 组件**：组件已在 `main.js` 按需注册，模板中直接使用 `t-*` 标签；视觉由 `tdesign.css` 桥接层统一。
- **更换数据库**：如需 PostgreSQL/MySQL，可替换 `db.js` 中的查询实现（当前大量 SQL 集中在 `db.js` 与各模块）。
