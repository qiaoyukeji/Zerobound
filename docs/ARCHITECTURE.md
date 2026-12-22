# 零界零信任WebVPN · 技术栈与功能实现说明

本文档面向开发者，说明系统架构、技术选型、各功能模块的实现原理与关键代码位置。与 [`README.md`](../README.md)（产品介绍）、[`SPEC.md`](SPEC.md)（需求规格与验收标准）和 [`DEPLOY.md`](DEPLOY.md)（部署）配套阅读。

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

约 90 个路由，分为四类：

| 类别 | 代表路由 |
|---|---|
| 公共 | `/version`、`/captcha`、`/login`、`/login/mfa`、`/logout`、`/session`、`/service-info` |
| 用户自助 | `/my/apps`、`/my/roles`、`/my/login-logs`、`/my/password`、`/my/mfa/*` |
| 管理-身份与权限 | `/admin/users`、`/admin/groups`（分组 CRUD / 成员 / 应用授权）、`/admin/roles`、`/admin/apps`（含 `/admin/apps/:id/groups`）及批量导入、密码重置 |
| 管理-安全与运维 | `/admin/announcements`（逐条发布 / 置顶 / 编辑 / 删除）、`/admin/logs/*`、`/admin/policies`、`/admin/alerts`、`/admin/settings`（含 TLS）、`/admin/service-info` |

- `ok()/fail()` 统一响应格式 `{ ok, ... }`；前端 axios 拦截器据此提示。
- `normalizeApp()` 保存应用时调用 `util.normalizeBackend()`，把 `http://host/base/#/x` 规范为 origin + path_prefix，并给出 warning，从根源上避免"应用打不开"。
- 应用授权三通道：角色授权、账号直连（`/admin/apps/:id/users` ↔ `/admin/users/:id/apps` 双向回显）与账号分组授权（`/admin/groups/:id/apps` ↔ `/admin/apps/:id/groups`、`/admin/users` 的 `groupIds`），三侧配置一致、并集生效。

### 3.3 会话、RBAC 与应用授权 — `server/src/auth.js`

- **会话**：随机 32 字节 token 存入 `sessions` 表与 HttpOnly Cookie；`getSessionUser()` 校验过期、账号状态与临时账号有效期。
- **验证码**：内存 Map 存储，`svg-captcha` 生成 SVG，5 分钟过期，达到阈值自动清理。
- **失败锁定**：超过 `max_failed` 次失败锁定 `lock_minutes` 分钟，成功后清零。
- **RBAC**：用户—角色—应用，通过 `user_roles` / `role_apps` 关联。
- **应用授权**：`hasAppPermission()` 与 `getUserApps()` 用 `UNION` 合并"角色继承"、"账号直接授权"与"账号分组授权"三条路径；分组授权通过递归 CTE（`GROUP_TREE_CTE`）向上收集账号所属分组及全部祖先分组，因此对上级分组授权后下级成员自动继承。`effectiveGroupIds()` 供账号侧 / 应用侧回显 `viaGroup`。
- **登录密码校验**：`POST /api/login` 使用 `util.verifyPasswordAsync()`（`crypto.scrypt` 异步版本，在线程池执行），并发登录不阻塞事件循环；热路径 SQL（会话、权限、应用、角色、访问日志）均预编译复用。
- **MFA 触发判定** `mfaReasonFor()`：综合策略强制、系统强制、账号强制、用户已启用且非可信设备四因素。

### 3.4 反向代理核心 — `server/src/proxy.js`

这是零信任网关的心脏，每个请求的处理链：

1. **解析目标**：`/p/:id/*` 取出应用 ID，查库得到规范化后的后端 origin + path_prefix；域名模式下则按请求 Host 匹配应用绑定的接入域名（`apps.domains`），**保留原 Host、原路径与原查询串**直接转发（不重写 Location/Set-Cookie/HTML，上游 CORS 与 Cookie Domain 原样透传），仅应用自定义响应 Header 规则与完整逐请求鉴权生效；绑定域名下 `/login`、`/change-password` 与网关认证类接口保留给网关，其余 `/api/*` 归业务应用。
1.1 **跨域会话**：登录/二次验证成功后由 `ssoSyncUrlFor()` 生成指向其他绑定域名的一次性票据（`sso_tickets`，90s、单次、绑定目标域名），浏览器依次经 `/__zb/sso/continue?t=...` 在各域写入本地会话 Cookie（同一服务端会话，无需同父域），最后跳回源域名回跳地址。
1.2 **匿名回调与预检**：域名模式下 `OPTIONS` 预检匿名放行；应用 `bypass_paths` 白名单（路径 + 方法 + 可选 IP/CIDR）命中的请求免会话转发并记录「匿名回调」审计，按 IP 限流 120 次/分钟、请求体上限 1MB。
2. **逐请求鉴权**：校验会话 → 校验应用启用 → **公网应用直接返回 403（「公网应用不经过网关代理」，不转发上游；WebSocket 升级直接断开）** → `hasAppPermission()` → `evaluateApp()` 访问策略 → 决定是否 require_mfa / deny。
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
- 二维码由 `qrcode.js`（零依赖纯 JS QR 编码器，Byte 模式自动选版本、纠错级别 M）生成 SVG，供前端以 `<img>` 直接渲染；实现包含寻像 / 校正 / 定位图案、格式信息 BCH(15,5) 与版本信息 BCH(18,6)、掩码评分与数据块交错，`qrcode-test.js` 做结构校验与已知矩阵哈希回归（已用独立解码器验证可还原 `otpauth://` URI）。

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
- 启动时创建全部表并 `INSERT OR IGNORE` 默认设置；所有结构变更通过幂等迁移完成（含历史脏数据 `target_url` 拆分、站点名品牌升级、旧默认门户文案迁移）。
- 应用类型：`apps.app_type`（`proxy` 内网代理应用 / `public` 公网直达应用，默认 `proxy`）与 `apps.public_url`（仅公网应用使用）；公网应用保存时强制清空 `target_url` / `path_prefix` 与全部代理增强字段，`PUT` 不允许切换类型。
- 账号分组三表：`user_groups`（`id/name/parent_id/sort_order/description` 树形结构）、`user_group_members`（账号—分组，多对多）、`user_group_apps`（分组—应用授权），并为 `parent_id`、`group_id`、`app_id` 建索引；分组树最多 10 层、禁止循环父子关系、含子分组的分组不可直接删除。
- 性能设置：WAL + `PRAGMA synchronous = NORMAL` + `busy_timeout = 5000`；`getSetting/setSetting` 使用模块级预编译语句。
- `transaction()` 兼容层抹平两种引擎的事务 API 差异。
- 定时清理过期会话、MFA pending、可信设备与超期日志。

### 3.10 工具 — `server/src/util.js`

- `normalizeBackend()`：地址规范化（origin / path_prefix / warning）。
- `passwordIssue()`：密码复杂度校验（长度、字符类别、是否含账号名）。
- `hashPassword()` / `verifyPassword()`：同步 `scrypt` 口令哈希与校验；`verifyPasswordAsync()` 为登录入口提供异步版本（线程池执行，不阻塞事件循环）；`randomToken()` 随机令牌。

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
| `desktop.js` | 桌面壳（Tauri）探测 `window.__TAURI_INTERNALS__`，封装窗口控制命令 `win_control` / `win_state`、应用窗口 `openAppUrl(appId, name)`（桌面 `open_app_window` / 浏览器新标签）与系统浏览器 `openExternalUrl(url)`（桌面 `open_external_url` / 浏览器新标签，仅 http/https），以及隐藏 `<a>` 新标签打开 `openNewTab` |
| `TitleBar.vue` | 桌面端自绘标题栏（仅桌面壳渲染）：拖动、双击最大化、最小化 / 最大化 / 关闭到托盘、服务状态指示 |
| `theme.js` / `theme.css` | 主题初始化（防闪烁）、明暗令牌、Fluent 视觉规范、共享页面版式（`.page-head` / `.table-card` / `.stat-grid` 响应式栅格 / 登录页居中纵排 / 顶栏两行品牌） |
| `tdesign.css` | TDesign → Fluent 令牌桥接，保证两套组件视觉一致 |
| `version.js` / `VersionInfo.vue` | 品牌与版本信息（全站统一常量：中文名、英文名 `ZeroBound`、标语「以零信任重建访问边界」、版权 / 许可 / 隐私政策 URL、版本号与构建日期），版本徽标 + 简短版本信息 |
| `BrandLogo.vue` | 统一品牌标识（mark / full 两种形态；full 形态在主名称下展示英文名与标语） |
| `HelpTip.vue` | TDesign Tooltip 实现的字段说明提示，全站按钮/板块旁解释（固定 14px 尺寸避免与文字基线错位） |
| `AppFooter.vue` | 全站底部信息栏（`full` 含品牌行 + URL + 版权 / 许可 / 隐私政策 / 版本；`compact` 用于登录、改密与后台底栏），内嵌 `CurrentUrl`；可选 `note` prop 在版权行前显示门户页脚说明 |
| `CurrentUrl.vue` | 当前页面 URL 展示（路由 + origin 实时拼接、长地址截断 tooltip）、一键复制（剪贴板失败回退 `execCommand`）与在系统浏览器打开 |
| `views/Login.vue` | 登录页（TDesign 表单 + 两步登录：密码 → MFA），品牌区展示英文名与标语，底部为紧凑信息栏 |
| `views/Portal.vue` | 员工应用橱窗，卡片式展示已授权应用；内网应用点击「打开应用」在桌面端弹出独立应用窗口（浏览器端新标签），公网应用标注「公网直达」并在浏览器新标签 / 桌面端系统浏览器打开公网地址（不经过代理）；左上角名称、主标题/副标题、公告区/应用区标题与页脚说明读取 `/api/session` 的 `settings.portal*`（后台「系统设置 → 门户文案」可配，留空回退默认：门户副标题「您可访问以下已授权的内网与公网应用，点击卡片打开」、应用区标题「应用中心」） |
| `views/Profile.vue` | 个人中心：改密、MFA 管理、可信设备、登录记录 |
| `views/admin/*.vue` | 管理后台 12 个页面（概览、账号、账号分组、角色、内网应用、公网应用、分类、公告、日志、策略、告警、设置）；「公网应用」(`PublicApps.vue`) 复用 `Apps.vue`，按路由名 `admin-public-apps` 切换为公网直达模式（仅展示名称 / 分类 / 公网地址 / 授权 / 状态等字段，隐藏代理增强配置）；侧栏由 `Layout.vue` 的 `navGroups` 按功能分组渲染（底部展示英文名与标语），内容区底部为紧凑信息栏，各页标题 / 关键按钮使用 `HelpTip` 解释 |

---

## 5. 桌面客户端实现（`src-tauri/`）

- `src/lib.rs`：Rust 启动器与桌面壳。
  - **单实例**：绑定回环占位端口 `47831`，失败时连接该端口发送 `zerobound-show` 唤起已有窗口后退出，避免双实例双后端。
  - **启动**：定位资源目录（可执行文件旁 `resources/app` 或 `app`）→ 解析 sidecar `node-server`（运行时为 `node-server.exe`）→ 以 `ZT_DESKTOP=1`、`ZT_RUNTIME_FILE`、`DB_PATH`、`STATIC_DIR` 启动 → 等待/轮询 `runtime.json` → 创建窗口加载 `http://127.0.0.1:<port>/login`。
  - **端口跟随**：后台线程每约 1.2 秒读取 `runtime.json`（同时监听 sidecar 退出事件），地址或端口变化时更新托盘状态并 `navigate` 主窗口；sidecar 退出后托盘状态变为「后端已停止」。
  - **托盘与窗口**：启用 `tray-icon` feature，托盘图标 tooltip 与禁用态状态项实时显示「启动中 / 运行中 host:port / 后端已停止」；菜单含「打开主窗口」「在浏览器中打开」「退出」；左键单击（抬起）/双击唤起窗口，主窗口关闭事件（仅 `label == "main"`）`prevent_close` 后隐藏到托盘，选择「退出」才真正结束进程与 sidecar。
  - **无边框窗口与自绘标题栏**：主窗口以 `.decorations(false).shadow(true)` 创建（保留系统阴影、边缘缩放与最大化不遮挡任务栏），由前端 `TitleBar.vue` 自绘标题栏；Rust 侧注册 `win_control`（minimize / toggle_maximize / close / start_dragging）与 `win_state` 命令，供标题栏通过 IPC 调用。
  - **打开应用与外部浏览器**：`open_app_window(url, title)` 以 `WebviewWindowBuilder::new(&app, label, WebviewUrl::External(...))` 创建独立应用窗口（label `app-{pid}-{seq}`、标题 `{应用名} · 零界零信任WebVPN`、1180×780、最小 720×480、居中、可缩放、系统原生标题栏），与主窗口同 WebView2 用户数据目录共享会话 Cookie；子窗口关闭不受 `prevent_close` 拦截。`open_external_url(url)` 校验仅 `http/https`（`is_http_url`）后经 `open_url_in_system_browser`（Windows `cmd /C start "" url` / macOS `open` / Linux `xdg-open`）交由系统默认浏览器打开，托盘「在浏览器中打开」`open_in_browser` 复用同一函数。
- `tauri.conf.json`：产品名「零界零信任WebVPN」，版本 `2.7.1`，`externalBin: binaries/node-server`，`resources: resources/app`，`beforeBuildCommand` 调用资源准备脚本，`targets: [nsis]`。
- `build.rs` 与远程页面 IPC 授权：主窗口加载 `http://127.0.0.1:<port>/login` 属 Tauri `Origin::Remote`，默认 ACL 会拒绝 `invoke`。`build.rs` 以 `tauri_build::Attributes::new().app_manifest(AppManifest::new().commands(&["win_control", "win_state", "open_app_window", "open_external_url"]))` 声明命令清单，`tauri-build` 自动生成 `permissions/autogenerated/allow-*.toml`；`capabilities/default.json` 使用 `windows: ["main"]` + `remote.urls`（`http://127.0.0.1:*`、`localhost`、`10.*`、`172.*`、`192.168.*` 的 http/https）+ 对应的 `allow-win-control` 等权限，仅授予主窗口；`app-*` 子窗口由独立 `WebviewWindowBuilder` 创建，不继承该 capability（子窗口页面无需调用壳命令）。
- 全局渲染错误边界：`web/src/App.vue` 通过 `onErrorCaptured` 捕获子树渲染异常，显示 `.zt-fallback` 兜底页（错误摘要、「重新加载」`location.reload()`、「返回登录」），路由切换时自动清除；与 `web/index.html` 首屏骨架 / 看门狗、`main.js` 的 `router.onError` 分块重试和 `app.mount` try/catch 共同防止白屏。
- 前端配合：桌面壳下根路径直接进入登录页，浏览器部署形态仍保留产品首页；`Login.vue` / `Portal.vue` 已移除端口、运行信息与开发者邮箱展示；`admin/Layout.vue` 顶栏服务胶囊展示 `host:port`；`admin/Settings.vue` 提供绑定 IP/端口配置并在切换后自动跳转新地址、「门户文案」标签页（`portalBrandName` / `portalTitle` / `portalSubtitle` / `portalNoticeTitle` / `portalAppsTitle` / `portalFooterText`，经 `SETTING_MAP` 落库并通过 `/api/session` 下发）；`zt_device_id` 使用 Cookie（同主机名跨端口共享）。
- `scripts/prepare-tauri-resources.js`：打包前按**白名单**把后端运行所需内容（`server/src`、`server/package.json`、`server/node_modules`）、`web/dist/` 与 `LICENSE`/`NOTICE`/`THIRD-PARTY-NOTICES.md` 同步到 `src-tauri/resources/app`；测试脚本、测试日志与 `data/` 不进入发行包。
- `scripts/build-desktop.js`：一键脚本（环境自检 → 工具链安装 → 依赖 → 图标/前端构建 → 资源暂存 → Tauri 打包），内置国内镜像。
- `scripts/build-portable.js`：生成绿色版目录（`ztportal.exe` + `node-server.exe` + `resources/app` + 许可文件）；`scripts/build-msix.js`：基于绿色版目录生成 `AppxManifest.xml`、`Assets` 图标与 `.msix` 包，支持 `--identity-name/--publisher/--display-name/--version/--layout-only`。

---

## 5A. Android 客户端实现（`android/`）

Android 客户端采用「远程服务端地址 + 系统 WebView 壳」路线（`docs/FEASIBILITY-CLIENT-SERVER.md` §6.2 路线 A）：纯 Java + 系统 WebView，不引入 AndroidX 与任何三方依赖，**不内置 Node 服务端**，所有数据、鉴权、授权、代理与页面仍由 ZeroBound 服务端提供。

| 组件 | 位置 | 职责 |
|---|---|---|
| `MainActivity` | `android/app/src/main/java/cn/qiaoyukeji/zerobound/MainActivity.java` | 唯一 Activity。配置 WebView（JS / DOM Storage / Cookie / 手势缩放 / 禁用文件跨域访问、`allowFileAccess=false`），拦截 `zb://` 协议（`save` / `retry` / `setup`），管理错误页、自签证书确认、返回键（逐级回退 → 登录页 / 门户弹「更换服务器地址 / 退出应用」）、文件选择上传、下载（`DownloadManager` 附带 Cookie 与 UA）、JS 对话框 |
| `ServerAddress` | `.../ServerAddress.java` | 地址规范化与连通性探测：接受 `host`、`host:port`、`http(s)://host[:port][/path]`；无协议时先生成 HTTPS 再生成 HTTP 两个候选；探测 `/healthz`（响应含 `zero-trust-web-portal`）或回退 `/login`（页面含「零界零信任」/`zerobound`）；探测阶段对 HTTPS 采用 trust-all socket，实际页面加载由 WebView 的 SSL 错误回调交用户确认；异常映射为中文提示 |
| 引导页 / 错误页 | `android/app/src/main/assets/setup.html`、`error.html` | 本地资产页。引导页提交后跳转 `zb://save?url=…`，由 `MainActivity.shouldOverrideUrlLoading` 接管；错误页显示错误标题、描述、请求地址、服务端地址与错误码，按钮 `zb://retry` / `zb://setup` |
| 资源 | `android/app/src/main/res/` | 主题（无 ActionBar，浅色状态栏 / 导航栏）、自适应图标（gradient 背景 + 前景 PNG）、`network_security_config.xml`（允许明文 HTTP + 信任系统与用户 CA）、`shortcuts.xml`（长按图标「连接服务端」→ `ACTION_SETUP`）|
| 持久化 | `SharedPreferences("zerobound")` | 仅保存 `server_url`；`allowBackup=false`；更换服务器地址时清理 Cookie、缓存、历史与 WebStorage |
| 构建脚本 | `scripts/build-android.js` | 定位 JDK 17 与 Android SDK 34 → 调用 Gradle `assembleRelease`（优先本机缓存的 Gradle 8.7 发行版）→ 复制 APK 到 `dist-android/ZeroBound-Android-<version>.apk` → 依次用 `aapt2 dump badging`、`aapt2 dump xmltree`、APK 字节扫描、`apksigner verify` 校验包名 / 版本 / 权限 / `allowBackup=false` / 资产 / 签名 |

- 版本：`android/app/build.gradle.kts` 读取仓库根 `package.json` 的 `version` 作为 `versionName`，`versionCode = major*10000 + minor*100 + patch`。
- 签名：发布签名读取 `android/keystore.properties`（不入库）；文件缺失时自动回退 debug 签名并提示。
- 与桌面端差异：不内置本地后端、不提供托盘 / 多窗口；`window.open` / `target=_blank` 在当前 WebView 窗口打开（「打开应用」同一逻辑）；`blob:` / `data:` 下载不受支持。

---

## 6. 安全设计要点

1. **持续验证**：代理层每请求鉴权，而非一次登录放行所有流量。
2. **最小权限**：授权粒度到单个应用，角色批量 + 用户直连 + 账号分组（上级分组授权向下级成员继承）三通道。
3. **纵深防御**：验证码、失败锁定、MFA、可信设备、访问策略、密码复杂度多层叠加。
4. **会话安全**：HttpOnly Cookie、过期清理、临时账号到期失效。
5. **传输安全**：可选 HTTPS + 强制跳转 + 安全 Cookie。
6. **数据防护**：网页水印、敏感信息脱敏、Cookie 路径隔离。
7. **可审计**：三类日志 + 告警，满足合规追溯。
8. **供应链稳定**：核心能力零依赖自研，国内镜像加速构建。

---

## 7. 测试

`server/tests/` 目录下 17 组端到端脚本（另含手动烟测 `smoke-test.js`），累计 681 条断言全部通过：

**界面冒烟测试**：`scripts/ui-smoke-test.js`（根目录 `npm run test:ui`）在系统临时目录建隔离数据库，以环境变量注入端口、`DB_PATH`、`STATIC_DIR` 启动后端，写入测试管理员、分类、内网应用、公网应用与一个需改密测试账号；随后启动无头 Chromium（CDP `Runtime` / `Log` / `Network` 域），逐页校验 16 个页面（登录、门户、个人中心、修改密码与后台 12 页）的关键内容、非空正文、路由一致、无 `#zt-boot` / `.zt-fallback`、无未捕获异常 / `console.error` / 脚本资源加载失败，结束时关闭浏览器并清理临时目录。移动端后台走查 `scripts/ui-mobile-audit.js`（`npm run test:mobile`）在 360×640 / 390×844 / 430×932 三个视口逐页检查后台 12 页与新增弹窗，共 36 项。

| 脚本 | 覆盖 |
|---|---|
| `functional-test.js` | 账号/角色/应用 CRUD 与授权（33） |
| `first-login-test.js` | 首次登录强制改密（免当前密码）、默认凭据提示、重置密码强制改密、主动改密校验当前密码（26） |
| `qrcode-test.js` | QR 编码器结构规范（寻像/时序/格式/版本信息）与已知矩阵基准（20） |
| `public-apps-test.js` | 公网应用校验、代理字段清空、类型过滤、门户可见性、`/p/:id` 拦截且不转发、连通检测（29） |
| `phase2-test.js` | MFA/策略/水印/脱敏/SSO/告警（54） |
| `https-test.js` | HTTPS 与强制跳转（23） |
| `proxy-enhance-test.js` | Header 规则与内层代理（19） |
| `password-policy-test.js` | 密码复杂度（12） |
| `logger-test.js` | 分级与文件日志（11） |
| `grant-path-test.js` | 双通道授权路径（14） |
| `group-announcement-test.js` | 4 层分组嵌套、防环/删除校验、分组继承授权与三通道并集、公告逐条发布/置顶/编辑/删除（43） |
| `security-test.js` | 会话失效、MFA 限次、重置密码后旧会话失效等（20） |
| `email-otp-test.js` | SMTP 配置、邮箱绑定、验证码登录与限速（46） |
| `service-test.js` | 监听地址/端口热切换、旧端口释放、非法值/占用拒绝、失败回滚、环境变量锁定（36） |
| `smoke-test.js` | 基础健康检查与登录（需手动先启动服务） |

运行方式：`cd server && npm test`（总入口 `tests/run-all.js` 依次执行并汇总），或 `node tests/<脚本名>`。各脚本自行拉起独立子进程与临时数据库，无需手动先启动服务。

**并发压测**：`scripts/load-test.js`（根目录 `npm run loadtest`）以隔离临时库和模拟上游执行门户接口、多应用代理、混合负载与登录突发场景，输出 RPS / P50 / P95 / P99 / 错误率 / RSS / CPU；结果与容量建议见 [`PERFORMANCE.md`](PERFORMANCE.md)。

---

## 8. 扩展指引

- **新增安全能力**：在 `proxy.js` 的请求/响应改写链中插入处理函数，并在 `api.js` 增加对应配置项与前端页面。
- **接入新应用**：管理后台「内网应用」登记后端地址与路径前缀 → 「分配用户」或「分配分组」授权 → 门户点击打开（桌面端创建独立原生应用窗口并共享登录会话，浏览器端新标签打开）；仅需在门户统一展示并跳转的公网系统在「公网应用」登记公网地址即可（不经过网关代理，`/p/:id/*` 返回 403）。
- **接入第三方单点登录**：当前未实现，方案、改动范围与工作量见 [`SSO-INTEGRATION-ASSESSMENT.md`](SSO-INTEGRATION-ASSESSMENT.md)（推荐 OIDC 授权码 + PKCE 优先、SAML 2.0 其次、LDAP 仅做账号同步）。
- **增加 TDesign 组件**：组件已在 `main.js` 按需注册，模板中直接使用 `t-*` 标签；视觉由 `tdesign.css` 桥接层统一。
- **更换数据库**：如需 PostgreSQL/MySQL，可替换 `db.js` 中的查询实现（当前大量 SQL 集中在 `db.js` 与各模块）。
