# ZeroBound 测试报告（功能 / 安全 / 压力）

- 日期：2026-12-22
- 版本：2.6.2（工作区含域名模式 / 跨域会话 / 匿名回调改动）
- 范围：后端 API 与代理网关、管理后台、桌面/移动端界面回归（非桌面安装包与 Android 真机）
- 结论：**功能与安全回归全部通过（17 组套件 / 681 条断言 + UI 16/16 + 移动端 36/36）**；过程中发现并修复 **2 个安全缺陷**（1 个高危、1 个中危）；压力测试在单机单进程下表现稳定，未出现 5xx、连接错误或内存异常。

---

## 1. 测试环境与口径

| 项目 | 配置 |
|---|---|
| 操作系统 | Windows 11（win32 x64） |
| Node.js | v22.23.4（内置 `node:sqlite`） |
| CPU / 内存 | AMD Ryzen 7 7840HS（16 线程）/ 23.7 GB |
| 服务形态 | 单进程 Express + SQLite，每项测试独立临时库与临时端口，不污染运行实例 |
| 压测口径 | 客户端与服务端同机共享 CPU，数值为保守下限；RPS 为单进程实测 |
| 测试数据 | 全部使用临时数据与模拟上游，不动生产数据 |

---

## 2. 功能测试

### 2.1 总体结果

| 层次 | 命令 | 结果 |
|---|---|---|
| 后端端到端回归（17 组） | `cd server && npm test` | **PASS 681 / FAIL 0** |
| 新增全量功能套件 | `node tests/full-functional-test.js` | **201 / 201** |
| 新增安全审计套件 | `node tests/security-audit-test.js` | **66 / 66** |
| 桌面界面冒烟 | `npm run test:ui` | **16 / 16 页面** |
| 移动端后台适配 | `npm run test:mobile` | **36 / 36 项** |

### 2.2 功能覆盖矩阵（按功能域）

| 功能域 | 覆盖内容 | 主要套件 |
|---|---|---|
| 公共接口 | healthz、version、service-info、login-hint、captcha | full-functional、first-login |
| 认证与会话 | 登录/错误密码/不存在账号同提示、验证码开关、会话、注销、临时账号有效期、强制改密（首次/重置/主动）、改密撤销其他会话 | full-functional、first-login、security-audit |
| 门户自助 | 我的应用（分类/公网/代理）、我的角色、我的登录日志、邮箱状态与发送提示 | full-functional |
| 多因素认证 | 绑定、二维码 SVG、启用、恢复码一次性与重新生成、登录二次验证（TOTP/恢复码）、可信设备增删、管理员重置 MFA | full-functional、qrcode、phase2、security |
| 邮箱验证码 | 绑定/校验/开关/解绑、登录邮箱二次验证、SMTP 配置与测试邮件、限频 | email-otp、full-functional（接口级） |
| 用户管理 | 创建（密码策略/重复/邮箱/临时账号窗口）、更新、禁用、删除、重置密码、导入、重置 MFA、管理员自我保护 | full-functional、password-policy、security、security-audit |
| 角色与授权 | 角色 CRUD、角色授权应用、用户直连授权、角色/应用/用户三向授权视图 | full-functional、grant-path |
| 账号分组 | 多级嵌套 CRUD、环检测、层级限制、删除保护、成员维护、授权继承（三级）、应用/分组双向视图 | full-functional、group-announcement |
| 应用管理 | 代理/公网应用 CRUD、地址规范化、Header 规则、内层代理校验、水印/脱敏/SSO 配置、域名规范化与冲突、匿名回调校验、连通性检查 | full-functional、public-apps、proxy-enhance |
| 应用分类 / 公告 | 分类 CRUD 与回退未分类；公告草稿/发布/置顶/排序/删除 | full-functional、group-announcement |
| 日志审计 | 登录/访问日志分页与过滤、CSV 导出（BOM/公式转义/遵循筛选）、运行日志查询/文本导出/清空 | full-functional、logger |
| 系统设置 | 设置项类型/范围校验、门户文案、公告开关、站点名称、监听信息查询、TLS 证书校验/清除、测试邮件 | full-functional、service、https |
| 访问策略 | 策略 CRUD、参数校验、预演 evaluate、应用级 deny / require_mfa 生效 | full-functional、phase2 |
| 告警中心 | 测试告警触发与频控、列表与筛选、单条/全部处理、删除、Webhook 通道 | full-functional、phase2 |
| 代理网关（路径模式） | 未登录 302、授权校验、HTML/Location/Set-Cookie 改写、Header 规则与占位符、Cookie 过滤、水印、脱敏、SSO 代填、POST/查询串、公网应用 403、不存在应用 404、不可达上游、WebSocket 升级（已授权/未登录/未授权） | full-functional、functional、proxy-enhance |
| 代理网关（域名模式） | Host 路由、保留 Host 与原路径、不改写 HTML、匿名回调白名单、未配置方法仍需登录、`/api/*` 业务透传与网关接口保留、OPTIONS 预检放行、`/login` 保留、未绑定域名不命中、审计匿名标记 | full-functional、domain-mode |
| 跨域会话扇出 | 登录后 `ssoSyncUrl`、逐跳票据、一次性票据、非法/过期票据 400、回跳地址、当前域不参与扇出 | domain-mode |
| 传输安全 | HTTPS 证书加载、强制 HTTPS 跳转、HSTS、Secure Cookie、真实 IP 信任策略 | https、security-audit |
| 界面 | 桌面 16 页逐页冒烟；3 个手机视口 × 12 个后台页面 | test:ui、test:mobile |

> 说明：功能测试通过 HTTP 端到端驱动真实服务进程与模拟上游，覆盖 `server/src/api.js` 全部 82 个路由及 `proxy.js` 两条处理链；未覆盖桌面安装包/Android 真机安装行为（属构建与发版验证范畴）。

---

## 3. 安全性测试

### 3.1 测试项与结果（66 / 66 通过）

| 类别 | 检查项 | 结果 |
|---|---|---|
| 安全配置（A05） | 安全响应头（nosniff / X-Frame-Options / Referrer-Policy / HSTS）、无 `X-Powered-By`、API `no-store`、无 CORS 通配、未知路径不回显堆栈 | 通过 |
| 会话与 Cookie（A02/A07） | `HttpOnly`、`SameSite=Lax`、`Path=/`、`Max-Age`；64 位十六进制高熵令牌；两次登录令牌不同；注销后令牌失效 | 通过 |
| 审计可信度 | 关闭 `TRUST_PROXY` 时伪造 `X-Forwarded-For` 不影响登录日志真实 IP | 通过 |
| 垂直越权（A01） | 普通用户遍历 **40 个管理接口全部 403**；不能自提权、不能新建管理员、不能改自身状态 | 通过 |
| 水平越权（A01） | 未授权应用（路径/域名模式）403；我的应用不泄露未授权应用；不能删除他人可信设备（404 且数据未变）；我的登录日志仅本人 | 通过 |
| 匿名回调白名单绕过（A01） | `/cb/../private`、`/cb/%2e%2e/private`、`/cb/..%2fprivate`、双重编码均被阻断；非白名单方法需登录；IP 白名单生效；>1MB 413；非法 JSON 400 | 通过（**含本轮修复**） |
| 注入（A03） | 登录账号/密码 SQLi、日志过滤参数 SQLi、应用名 `DROP TABLE` 载荷（表保持完好） | 通过 |
| XSS / CSV 注入 | 公告以 JSON 下发；策略名称进入 403 页面 HTML 转义；水印脚本用户名安全转义；CSV 以 `=` 开头账号前置单引号 | 通过 |
| 输入健壮性（A08） | 非法 JSON 通用 400；>2MB 请求体被拒且服务保持健康 | 通过 |
| 敏感数据（A02） | SSO 密码不以下发密文/明文（仅 `ssoPasswordSet`）；设置接口不回传 SMTP 密码与私钥 | 通过 |
| 账号状态（A04） | 禁用账号旧会话立即 401；连续 5 次密码错误锁定 423；管理员不能禁用/降权/删除自己 | 通过 |
| 限流护栏（A04） | 登录 60/min/IP、验证码 120/min/IP、`login-hint` 60/min/IP、匿名回调 120/min/IP、预检 240/min/IP 均触发 429 | 通过 |
| 审计留痕（A09） | 越权访问代理 403 写入访问日志；失败登录写入登录日志并带原因 | 通过 |

### 3.2 本轮发现并修复的缺陷

| 编号 | 级别 | 问题 | 根因 | 修复 | 回归 |
|---|---|---|---|---|---|
| SEC-01 | **高** | 匿名回调白名单可被路径穿越绕过：无会话请求 `Host: 绑定域名` 访问 `/cb/../private`（或 `%2e%2e`、`..%2f` 变体）可免登录命中 `/cb/*` 白名单，上游 Web 框架归一化路径后访问到 `/private` 等非白名单路径 | `matchBypass` 直接对原始 `req.path` 做前缀比较，未解码、未做点段归一化校验 | `proxy.js` 新增 `canonicalBypassPath()`：循环解码后拒绝 `.`/`..` 段、反斜杠与控制字符，未通过则一律不走匿名豁免（走标准鉴权） | `security-audit-test.js` 4 条（含双重编码变体） |
| SEC-02 | **中** | 被代理应用/匿名回调路径收到非法 JSON 请求体时返回 500「服务器内部错误」：全局 `express.json()` 解析失败后，错误处理仅对 `/api/*` 返回 400，其余路径落入 500 | 错误处理分支只区分是否 `/api/` | `index.js` 错误中间件：非 `/api` 路径的解析失败返回 400、请求体过大返回 413，不再放大为 500 | `security-audit-test.js` 1 条 |

> 说明：修复均保持匿名回调功能正常（正常 `/cb/hook` 仍 200、未配置方法仍 302），`domain-mode-test.js` 28 条与 `full-functional-test.js` 域名模式 20 条全部回归通过。

### 3.3 未修复的风险提示与建议

| 风险 | 说明 | 建议 |
|---|---|---|
| 限流为单进程内存固定窗口 | 重启或多实例部署后计数不共享；固定窗口存在临界点双倍突发 | 公网部署前置 WAF/网关统一限流；多实例使用共享计数（Redis）；必要时把阈值做成后台设置项 |
| 登录限流按来源 IP | 大团体共用出口 IP 时 60 次/分钟可能误伤 | 结合账号维度计数或按部署调整阈值 |
| 全局 `express.json()` 解析所有 `application/json` | 路径模式代理的业务 JSON 请求会被解析后重放（`fixRequestBody`）；>2MB 的业务 JSON 请求体将被 413 拒绝 | 后续可对 `/p/*` 与域名模式业务路径跳过 JSON 解析（需同步调整代理体处理），或提高上限并做可配置 |
| 域名模式 OPTIONS 预检匿名放行 | 任意路径的 OPTIONS 均匿名转发，应答完全由上游决定 | 属 CORS 预检固有需求；确保上游对 OPTIONS 不返回敏感数据 |
| 其他域本地 Cookie 清理 | 某域注销后会话已失效，但浏览器在其它绑定域仍保留指向该会话的 `zt_session`（下次访问失效 401） | 后续可在退出时广播 `/__zb/sso/logout` 清理各域 Cookie |
| 生产传输安全配置 | 当前默认 HTTP，`Secure` Cookie 需 `SECURE_COOKIE=1` 且启用 HTTPS | 公网部署按 DEPLOY 文档启用 HTTPS、`TRUST_PROXY=1`、`PUBLIC_ORIGIN`，收敛 `/api/login-hint` |

---

## 4. 压力测试

### 4.1 正常业务负载（`npm run loadtest`，40 用户 / 20 应用 / 25 并发 / 8 秒）

| 场景 | 并发 | 总请求 | RPS | P50(ms) | P95(ms) | P99(ms) | 错误率 | RSS(MB) | CPU% |
|---|---|---|---|---|---|---|---|---|---|
| 门户接口并发（`/api/session` + `/api/my/apps`） | 25 | 18,845 | **2,352.7** | 10.1 | 15.2 | 24.2 | 0% | 78.5→142.5 | 110.8 |
| 多应用代理转发（20 应用轮流） | 25 | 4,496 | **560.0** | 44.2 | 66.2 | 78.7 | 0% | 142.5→145.0 | 105.1 |
| 混合业务负载（70% 门户 + 30% 代理） | 25 | 10,163 | **1,267.7** | 15.9 | 39.3 | 51.8 | 0% | 145.0→145.3 | 101.2 |
| 登录突发（60 并发，独立来源 IP） | 60 | 60 | 66.7 | 486.9 | 860.8 | 897.2 | **0 失败**（60/60 成功，900ms） | 145.3→152.7 | 397.6 |

- 登录突发期间 `/healthz` 探针 29 次，P95 **24ms**、最大 24.2ms：scrypt 走 libuv 线程池异步校验，未阻塞事件循环，探针与登录互不拖垮。
- 内存稳定在 145MB 左右，无泄漏趋势；错误率 0%。
- 容量瓶颈：单进程单核 CPU 接近饱和；代理转发因 HTML/响应拦截改写链路开销，吞吐约为门户 JSON 接口的 1/4；登录受 scrypt 计算量限制（60 并发 0.9s，约 66 次/秒/进程）。

### 4.2 异常流量与限流护栏（`node scripts/stress-guards.js`）

| 场景 | 并发 | 请求数 | 状态分布 | RPS | P95(ms) | 异常 | 结论 |
|---|---|---|---|---|---|---|---|
| 匿名回调洪泛（同 IP `/cb/x`） | 30 | 150 | 200×119 / 429×31 | 470.2 | 94.8 | 0 | 120 次/分钟后精确 429 |
| 跨域预检洪泛（同 IP OPTIONS） | 30 | 300 | 204×240 / 429×60 | 677.2 | 67.2 | 0 | 240 次/分钟后精确 429 |
| 登录接口洪泛（同 IP 错误密码） | 30 | 120 | 401×59 / 429×61 | 1,463.4 | 41.8 | 0 | 含已有 1 次登录共 60 次后 429；期间健康探针 P95 18.8ms |
| 不存在应用 404 洪泛 | 40 | 600 | 404×600 | 3,030.3 | 19.6 | 0 | 错误页路径稳定，无 5xx |
| 超大请求体 | - | 2 | 回调 413 / 登录 400 | - | - | 0 | 之后 `/healthz` 200 |

- 全程无连接错误、无 5xx、无进程崩溃；限流返回均为可预期 429 错误页/JSON。

---

## 5. 本轮代码与测试变更

| 文件 | 变更 |
|---|---|
| `server/src/proxy.js` | 新增 `canonicalBypassPath()`，`matchBypass` 拒绝路径穿越（SEC-01 修复） |
| `server/src/index.js` | 全局错误处理：非 `/api` 路径非法 JSON → 400、过大 → 413（SEC-02 修复） |
| `server/tests/full-functional-test.js` | 新增全量功能套件（201 条断言） |
| `server/tests/security-audit-test.js` | 新增安全审计套件（66 条断言） |
| `server/tests/run-all.js` | 纳入上述 2 个套件（共 17 组 / 681 条） |
| `scripts/load-test.js` | 登录突发场景支持独立来源 IP（`TRUST_PROXY=1`）并单列 429 计数，避免限流掩盖真实并发能力 |
| `scripts/stress-guards.js` | 新增异常流量/限流护栏压力脚本 |
| `docs/testing/perf-result-2026-12-22.json` | 压测原始结果 |
| `docs/testing/stress-result-2026-12-22.json` | 护栏压测原始结果 |

---

## 6. 复现命令

```bash
cd server && npm test                              # 17 组 / 681 条断言
node server/tests/full-functional-test.js          # 全量功能 201 条
node server/tests/security-audit-test.js           # 安全审计 66 条
node scripts/load-test.js --users 40 --apps 20 --concurrency 25 --duration 8 --login-burst 60 \
  --out docs/testing/perf-result-2026-12-22.json   # 正常业务压测
node scripts/stress-guards.js --out docs/testing/stress-result-2026-12-22.json  # 异常流量护栏压测
npm run test:ui && npm run test:mobile             # 界面 16 页 / 移动端 36 项
```
