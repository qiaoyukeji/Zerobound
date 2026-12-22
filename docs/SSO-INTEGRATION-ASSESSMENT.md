# 第三方单点登录（SSO）接入评估

| 项 | 内容 |
|---|---|
| 评估对象 | 零界零信任WebVPN（ZeroBound）v2.6.1 服务端 / Web 前端 / 桌面端 / Android 客户端（评估基线；v2.7.0 未改变账号 / 会话 / 认证模型与 SSO 实施状态） |
| 评估日期 | 2026-12-21 |
| 需求原文 | 「本软件是否可以支持接入第三方的单点登录，请评估一下工作量与改动范围」 |
| 结论文档 | 本文档（评估结论，未实施；实施前按 `docs/SPEC.md` §8 先补需求条目再改代码） |
| 计划状态 | **已列入后续计划，近期不实施**（用户 2026-12-21 确认；仅保留规划与评估，不排期、不改代码、不引入 OIDC/SAML/LDAP 依赖） |

---

## 1. 结论摘要

**可以支持，但当前版本尚未实现标准协议的第三方单点登录。**

- 当前已有的「SSO」仅指**代理层表单代填**（FR-C6）：对不支持标准协议的老系统，由网关把账号密码自动填入上游登录页。它是「本系统 → 上游应用」的单点体验，**不是**「第三方身份平台 → 本系统」的登录对接。
- 系统已具备接入第三方 SSO 所需的大部分底座：服务端会话表 + HttpOnly Cookie、账号/角色/分组/三通道授权、访问策略引擎、TOTP/邮箱双因素、审计日志与告警；缺少的是**外部身份协议客户端**（OIDC / SAML / LDAP）、**外部身份与本地账号的映射模型**、**登录入口与配置界面**。
- 推荐路线：**OIDC（授权码 + PKCE）优先 → SAML 2.0 SP 其次 → LDAP/AD 仅做账号同步（可选）**；不建议把「信任上游注入的 HTTP 头」作为默认方案。
- 工作量估算（含测试与文档，1 人日 ≈ 6–7 小时有效开发）：

| 阶段 | 范围 | 估算 |
|---|---|---|
| **P0 最小可用** | OIDC 授权码 + PKCE 对接 1 个 IdP、登录页「第三方登录」按钮、账号映射 + 首次自动建号/绑定、后台 IdP 配置页、端到端测试与文档 | **8–11 人日** |
| **P1 企业完整** | SAML 2.0 SP、多 IdP、IdP 分组/角色映射为本地分组/角色、个人中心绑定/解绑、LDAP/AD 只读账号同步（可选） | **10–13 人日** |
| **P2 进阶** | 单点登出（RP-initiated / back-channel）、信任 IdP 的 MFA 结果（AMR/ACR）与 step-up、代理头信任模式、桌面端回调端口适配、审计告警细化 | **6–8 人日** |
| **合计** | P0 → P2 | **24–32 人日**（P0 可独立上线交付，约 1.5–2 周单人开发） |

> 若只需要对接**一个**常见 IdP（如 Keycloak / Azure Entra ID / Authing / 企业自建 OIDC），做到「能登录、能自动建号、能授权」的 P0 即可，**约 2 周**；若单位统一身份是政务/高校常见的 SAML（ADFS、Keycloak SAML、统一身份认证平台），需追加 P1 的 SAML 部分（+4–6 人日）。

---

## 2. 现状盘点

### 2.1 已具备的能力（可直接复用）

| 能力 | 现有实现 | 对 SSO 的价值 |
|---|---|---|
| 本地账号体系 | `users` 表（`username` 唯一、scrypt 密码哈希、状态、`is_admin`、临时账号有效期、`force_mfa`、`must_change_password`） | 外部身份最终仍映射到本地 `users`，授权与审计模型不变 |
| 会话管理 | `sessions` 表 + `zt_session` HttpOnly Cookie；`createSession` / `completeLogin`；改密与禁用即时失效 | SSO 登录成功后直接复用现有建会话链路 |
| 双因素 | TOTP（RFC 6238）+ 恢复码 + 可信设备 + 邮箱验证码；`mfa_mode=optional/required`、`force_mfa` | SSO 登录后仍可叠加本地 MFA（策略引擎 `require_mfa` 不变） |
| 访问策略 | 主体 × 资源 × 条件（星期/时段/IP）× 动作；`evaluateGlobal` 在登录链路已生效 | SSO 登录同样受时段/IP 策略约束 |
| 授权模型 | 角色 + 账号直连 + 多层分组三通道并集；`getUserApps` | SSO 建号后可按 IdP 属性自动赋默认角色/分组 |
| 代理层 | 逐请求鉴权、水印/脱敏/表单代填、Header 规则（支持 `{username}` 占位符） | 下游应用无需感知上游 SSO；代理行为不变 |
| 审计与告警 | 登录日志（结果/原因/IP/UA）、访问日志、异常告警 | SSO 失败/新设备登录可直接记入现有日志与告警 |
| 传输安全 | 后台上传 PEM 证书启用 HTTPS、强制 HTTPS 跳转、`public_origin` 对外域名 | 满足 IdP 对 HTTPS 回调地址的要求（公网/非回环场景） |

### 2.2 缺口（本次评估需要新增的）

1. **协议客户端**：无 OIDC / SAML / LDAP 依赖与代码，当前 `server/package.json` 仅 `express`、`cookie-parser`、`helmet`、`http-proxy-middleware`、`svg-captcha`、`better-sqlite3`。
2. **外部身份映射**：`users` 只有本地 `username`，没有「某 IdP 下的 subject → 本地 user」的绑定表；一个用户也不能绑定多个 IdP。
3. **登录入口**：登录页只有账号密码 + 验证码 + 二次验证，没有第三方登录按钮或按邮箱域名路由。
4. **后台配置**：无 IdP 管理页面（元数据地址、Client ID/Secret、回调地址、属性映射、自动建号与默认角色）。
5. **协议回调与状态**：无 `/api/sso/*` 路由，无 `state`/`nonce`/PKCE 暂存与一次性校验，无 JWKS 缓存与签名校验。
6. **账号生命周期联动**：IdP 禁用账号后本地不会自动禁用（当前仅能本地禁用/临时账号到期）。
7. **退出联动**：本地退出仅清本地会话，未通知 IdP，也未处理 IdP 发起的单点登出。
8. **多端回调**：桌面端监听 `127.0.0.1:<端口>`，端口可变；Android 端为 WebView 壳，需验证跨域跳转与 Cookie 写入（详见 §6.3）。

### 2.3 已有方案中的相关决策

`docs/SPEC.md` §3 已明确：认证与会话采用「服务端会话表 + HttpOnly 签名 Cookie」，不引入外部 IdP；双因素方案中把「SAML/OIDC 标准协议对接」列为**后续按需扩展**，原因写的是「需对接具体统一身份平台，表单代填先覆盖老系统」。本次评估正是对该未决项的落地分析。

---

## 3. 可选技术路线对比

| 方案 | 协议/标准 | 典型 IdP | 优点 | 缺点/风险 | 建议 |
|---|---|---|---|---|---|
| **A. OIDC（OpenID Connect，授权码 + PKCE）** | OAuth 2.0 / OIDC 1.0 | Keycloak、Azure Entra ID（原 Azure AD）、Okta、Authing、阿里云 IDaaS、自建 OIDC | 现代标准、JSON/JWT 易实现与排障、支持 PKCE 防授权码拦截、可拿到 `email`/`preferred_username`/`groups` | 部分国产 IdP 只兼容 OAuth2 未完整实现 OIDC；企业微信/钉钉/飞书属 OAuth2 变体需单独适配（通常只给 `openid`，需额外 API 换取身份） | **首选（P0）** |
| **B. SAML 2.0 SP** | SAML 2.0 Web Browser SSO | ADFS、Keycloak SAML、高校/政务统一身份平台、CAS(需额外适配) | 政企/高校统一身份最普及；IdP 侧配置成熟 | XML 签名/加密校验复杂，必须引入成熟库（如 `@node-saml/node-saml`）；属性格式因 IdP 差异大；排障成本高于 OIDC | **P1（按需）** |
| **C. LDAP / Active Directory** | LDAP v3 | OpenLDAP、Microsoft AD（LDAP/GC） | 可直接复用域账号密码校验与组织架构同步 | 浏览器端不是「无跳转 SSO」；需维护绑定 DN/过滤器、TLS/StartTLS；AD 常需配合 Kerberos 才能真无感登录 | **仅做账号同步（P1 可选）**，不做交互式登录 |
| **D. 信任上游注入头（`X-Forwarded-User` 等）** | 自定义 HTTP 头 | 前置 Nginx / 网关 / oauth2-proxy | 改动最小（只读一个头） | 一旦来源 IP 校验或前置代理配置失误即可伪造任意账号登录，风险极高；需严格可信代理白名单 + `TRUST_PROXY` 配合 | **不推荐默认**；仅作为内网高级选项（P2） |
| **E. 继续仅用代理层表单代填** | 无 | — | 零改动 | 只解决「登录后访问老系统」的代填，不是身份对接 | 维持现状能力，不视为 SSO 对接 |

**推荐组合**：P0 实现 A（OIDC）并保留本地密码登录作为兜底；P1 按单位 IdP 类型补 B（SAML）与多 IdP；LDAP 仅在需要组织架构同步时加入 C；D 仅在客户明确要求且可保证可信代理时作为高级选项。

---

## 4. 推荐设计（P0 详细方案）

### 4.1 数据模型（新增表 / 列）

| 对象 | 字段（示意） | 说明 |
|---|---|---|
| `users`（加列） | `auth_source TEXT NOT NULL DEFAULT 'local'` | `local` / `sso` / `mixed`；`sso` 且未设本地密码时禁用密码登录，防止空密码/随机密码登录 |
| `idp_configs`（新表） | `id, name, type('oidc'\|'saml'), enabled, sort_order`<br>`issuer, discovery_url, authorization_url, token_url, userinfo_url, jwks_uri, client_id, client_secret_enc, scopes`<br>`username_claim, email_claim, display_name_claim, groups_claim`<br>`auto_provision, default_role_id(s), default_group_id(s), allowed_email_domains, bind_by_email`<br>`sso_only, trust_idp_mfa, logout_url, created_at, updated_at` | 一行一个 IdP；`client_secret_enc` 复用现有 AES-256-GCM 密钥加密存储，后台不下发明文；SAML 字段（`sp_entity_id`/`acs_url`/`idp_entity_id`/`idp_sso_url`/`idp_cert_pem`）可放在同一表或 `idp_saml_configs` |
| `user_identities`（新表） | `id, user_id, idp_id, subject, external_username, email, linked_at, last_login_at`，唯一约束 `(idp_id, subject)` | 外部身份与本地账号的绑定关系；`subject` 为 OIDC `sub`（不可变） |
| `sso_states`（新表） | `state PK, idp_id, nonce, code_verifier, redirect_path, device_id, created_at, expires_at, consumed_at` | 授权请求的临时状态，10 分钟过期、一次性消费，防 CSRF / 重放 |
| `sso_group_mappings` / `sso_role_mappings`（P1） | `idp_id, claim_value, target_type('role'\|'group'), target_id` | 把 IdP 的组声明映射为本地角色或账号分组 |
| `sessions`（加列，可选） | `auth_source`, `idp_id`, `id_token_hint_enc`（仅用于登出） | 审计区分本地/SSO 会话；`id_token_hint` 加密短存以便 RP-initiated logout |

> 迁移方式沿用现有 `addColumnIfMissing` + `CREATE TABLE IF NOT EXISTS`，对老库无损升级；不修改任何既有表的主键与约束。

### 4.2 关键登录流程（OIDC 授权码 + PKCE）

```
浏览器/桌面/Android
   │  点击登录页「使用 <IdP 名称> 登录」
   ▼
GET /api/sso/oidc/:id/start?redirect=/portal
   │ 生成 state + nonce + code_verifier(S256)
   │ 保存 sso_states（10 分钟一次性）
   ▼ 302 到 IdP authorization_endpoint
      （client_id, redirect_uri=https://<public_origin>/api/sso/oidc/:id/callback,
        response_type=code, scope=openid profile email, state, nonce, code_challenge, code_challenge_method=S256）
   ▼
IdP 完成认证（其自身的密码/短信/MFA/扫码由 IdP 负责）
   ▼ 302 回 /api/sso/oidc/:id/callback?code=...&state=...
服务端：
  1. 校验 state 存在、未过期、未消费 → 标记已消费
  2. 用 code + code_verifier + client_secret 换 token（POST token_endpoint）
  3. 校验 id_token：JWKS 验签（iss/aud/exp/iat/nonce），必要时补 userinfo
  4. 身份映射与建号（见 4.3）
  5. 复用本地登录后置链路：
     - 账号状态（status=1）、临时账号有效期
     - 全局访问策略 evaluateGlobal（时段/IP 拒绝）
     - MFA 判定（mfa_mode / force_mfa / require_mfa / 可信设备）；若 IdP 声明了 MFA 且配置 trust_idp_mfa 可免本地二次验证
     - completeLogin(user, ip, ua, device) 建会话 + Set-Cookie
     - logLogin(username, ip, ua, 'success', 'SSO:<IdP 名称>')
  6. 302 回 redirect_path（仅允许站内相对路径，防开放重定向）
  失败：记失败日志 + 告警，跳转 /login?sso_error=<可读原因>
```

**安全要点**

- 仅接受授权码模式 + PKCE（`S256`），拒绝隐式流与 `response_type=token`；回调地址白名单在后台展示、需在 IdP 侧登记。
- `state` 一次性消费 + 10 分钟过期；`nonce` 与 `id_token` 绑定，防重放与 token 注入。
- `redirect_path` 仅允许 `/…` 相对路径并过滤 `//`、`\` 与协议头，避免开放重定向。
- `client_secret` 与令牌不落明文：复用现有 AES-256-GCM 加密工具；IdP 返回的 `access_token/refresh_token` **不持久化**（P0 只拿 id_token/userinfo 即弃）。
- 错误信息不向浏览器暴露 IdP 返回的原始错误体或内部地址。
- SSO 登录后同样受现有登录失败锁定、验证码策略约束的是**本地密码登录**；SSO 侧防爆破由 IdP 负责，但需对 `/callback` 做基础限流，防止 state 枚举。

### 4.3 身份映射规则（建议三选一配置）

| 顺序 | 规则 | 行为 |
|---|---|---|
| 1 | `user_identities(idp_id, subject)` 已存在 | 直接对应本地用户，更新 `last_login_at` 与邮箱 |
| 2 | 未绑定但 `email` 与本地已验证邮箱一致且 IdP 声明 `email_verified=true`，且开启 `bind_by_email` | 自动绑定到已有账号（仅首次登录）；建议在个人中心提示「已绑定 XXX 登录」 |
| 3 | `auto_provision=true` | 自动建号：`username` 取 `preferred_username`（冲突时加 `@idp` 或数字后缀）或管理员预导入；`auth_source='sso'`；随机不可用密码哈希；分配 `default_role_id(s)`/`default_group_id(s)`（**默认不授予任何应用**，遵循最小权限）；`must_change_password=0` |
| 4 | 以上均不满足 | 拒绝登录，提示「账号尚未开通，请联系管理员」，并记录 `login_logs` fail/原因 |
| 5 | IdP 组/角色声明（P1） | 按 `sso_group_mappings` 把 `groups`/`roles` 声明映射到本地分组或角色；冲突时并集，取消映射时下次登录回收（需定策略） |

**默认属性映射（OIDC）**：`username ← preferred_username || email`、`email ← email`、`real_name ← name || nickname`、`subject ← sub`；均可在后台按 IdP 实际声明调整字段名。

### 4.4 后台与门户改动

- **管理后台**：新增「身份认证 → 第三方登录」（或挂在「系统设置」新标签页）：
  - IdP 列表（启用/停用、排序、类型、最近使用时间）；新增/编辑弹窗：
    - OIDC：名称、Issuer / 发现地址（自动拉取 `authorization_endpoint` 等并校验）、Client ID、Client Secret（不回显）、Scopes（默认 `openid profile email`）、回调地址（只读展示，可一键复制）、属性映射字段、自动建号开关、默认角色/分组、允许的邮箱域名、是否仅允许 SSO 登录；
    - SAML（P1）：SP Entity ID、ACS 地址、IdP Entity ID、IdP SSO URL、IdP 证书（PEM），提供「下载 SP 元数据」；
    - 「测试连接」：拉取 discovery / 校验 JWKS / 校验元数据可用性；「预览登录」：以未登录浏览器验证跳转可达。
  - 外部账号列表（可查看绑定关系、解绑、禁用建号）。
- **登录页**：读取 `GET /api/sso/providers`（公开，仅返回 `id/name/type/logo/startUrl`，不泄露 secret 与内部地址）；有可用 IdP 时在账号表单下方展示分隔线与「使用 XXX 登录」按钮；本地密码登录保留（可在 IdP 上配置 `sso_only` 关闭密码框，但**必须保留至少一个应急本地管理员账号**）。
- **个人中心**：显示当前账号绑定的第三方身份；支持解绑（需有其他登录方式，避免锁死）；支持管理员在账号页查看 `auth_source`。
- **桌面端（Tauri）**：登录页位于本地 sidecar `http://127.0.0.1:<port>`，点击 SSO 时在同一 WebView 跳转到 IdP（需允许外部域名导航与回跳）或在系统浏览器完成；回调落在 sidecar 的 `/callback` 并写 Cookie，WebView 随后跳回 `/portal`。注意见 §6.3 的端口问题。
- **Android 客户端**：登录页加载的是远程服务端地址（`${base}`），OIDC 跳转与回调均在 WebView 内同一源（服务端域名）完成，Cookie 由服务端写入，**理论无需改动 Android 代码**；需真机验证 IdP 域名在 WebView 内可正常加载、回跳后 Cookie 生效、返回键行为正常；若 IdP 页面禁用 WebView（部分 IdP 会拦截），则需评估 Custom Tabs 或系统浏览器 + 深度链接回调（额外 2–4 人日）。

---

## 5. 改动范围清单

### 5.1 后端（`server/`）

| 文件 | 改动 | 阶段 |
|---|---|---|
| `src/sso.js`（新） | OIDC 客户端：discovery 缓存、PKCE、state/nonce 管理、code 换 token、JWKS 获取与缓存、JWT 签名与 claims 校验、userinfo 拉取；SAML SP 客户端封装（P1） | P0 / P1 |
| `src/db.js` | 新表 `idp_configs`、`user_identities`、`sso_states`（+ P1 `sso_group_mappings`）；`users.auth_source`、`sessions` 可选列；`settings` 默认项（如 `sso_enabled`、`sso_show_on_login`） | P0 / P1 |
| `src/api.js` | 公开路由：`GET /api/sso/providers`、`GET /api/sso/oidc/:id/start`、`GET /api/sso/oidc/:id/callback`、登出跳转；管理路由：`/api/admin/idps` CRUD、测试、外部账号查询/解绑；`/api/my/identities` 绑定/解绑；`handleLogin` 无需改动（SSO 独立回调），抽出可复用的「登录后置校验 + 建会话」函数供两条链路共用；登录日志/告警接入；设置项校验 | P0 / P1 |
| `src/auth.js` | 抽出/复用 `completeLogin`、`createSession`、`logLogin`、全局策略与 MFA 判定辅助函数（避免在 `api.js` 重复实现）；`getSessionUser` 不变 | P0 |
| `src/mfa.js` / `src/util.js` | 复用现有 AES-256-GCM 加解密工具与密码工具；如需新增密钥用途（client secret / id_token_hint）区分 AAD | P0 |
| `src/config.js` | 新增/确认 `PUBLIC_ORIGIN`、`TRUST_PROXY` 用于生成回调地址（缺失时按请求 Host 推导并告警）；可选 `SSO_ENABLED` 紧急开关 | P0 |
| `src/index.js` / `api.js`（安全头） | 确保 OIDC 跳转与回调路径不被 CSP / 强制 HTTPS 跳转误拦（回调必须保持 HTTPS）；补 `/api/sso/*` 限流 | P0 |
| `src/proxy.js` | 无需改动（SSO 不改变代理鉴权）；可选：`Header 规则` 已支持 `{username}`，可在文档中说明可向下游注入用户标识 | P2 可选 |
| `src/policy.js` | 复用，无改动（SSO 登录仍走 `evaluateGlobal`） | — |
| `package.json` | 若采用现成库：OIDC 可用内置 `fetch` + `crypto` 自研（0 新依赖，约 250–350 行）或 `openid-client`；SAML 建议 `@node-saml/node-saml`（+ 传递依赖，需更新 `THIRD-PARTY-NOTICES.md`）；LDAP 用 `ldapts`。若新增依赖，需跑 `npm run notices` 且同步 `NOTICE`/第三方清单 | P0/P1 |

### 5.2 前端（`web/`）

| 文件 | 改动 | 阶段 |
|---|---|---|
| `src/api.js` | 新增 `sso.providers()`、`admin.idps()` CRUD / 测试、`my.identities()` 等接口封装 | P0 |
| `src/views/Login.vue` | 拉取可用 IdP（失败/为空时静默不显示，保证离线与现有 UI 冒烟测试不受影响）；增加分隔线与 SSO 按钮；展示 `sso_error` 可读错误；保留验证码与本地登录 | P0 |
| `src/views/admin/Sso.vue`（新）+ `router.js` + `Layout.vue` | 「第三方登录」管理页：IdP 列表、新增/编辑弹窗、回调地址一键复制、测试连接、启用停用；侧栏「身份与权限」或「系统」分组下加入菜单与面包屑 | P0（SAML 字段 P1） |
| `src/views/admin/Users.vue` | 账号列表显示登录来源（本地 / SSO / 混合）、绑定 IdP；可选按来源筛选 | P1 |
| `src/views/Profile.vue` | 显示/解绑第三方身份；解绑前校验是否保留本地密码或其他绑定 | P1 |
| 样式 / 移动端 | 登录页 SSO 按钮在 375px 不溢出；管理页纳入 `test:mobile` 走查 | P0 |

### 5.3 测试、文档与交付

| 类别 | 内容 | 阶段 |
|---|---|---|
| 后端测试 | 新增 `server/tests/sso-test.js`：本地起一个**模拟 OIDC IdP**（discovery / authorize / token / jwks / userinfo），覆盖：授权码 + PKCE 成功登录、state 重放/过期拒绝、nonce 不匹配拒绝、错误签名 id_token 拒绝、首次自动建号 + 默认角色、邮箱自动绑定、未开通账号拒绝、IdP 停用/删除后不可登录、`sso_only` 下本地密码被拒而应急管理员保留、策略拒绝（时段/IP）、强制 MFA 仍生效、解绑与外部账号查询、开放重定向防护；纳入 `server/tests/run-all.js` | P0（SAML 用例 P1） |
| 界面测试 | `scripts/ui-smoke-test.js` 增加第三方登录配置页；登录页在无 IdP 时行为不变 | P0 |
| 回归 | 现有 14 组套件（386 断言）、`test:ui`（16 页）、`test:mobile`（36 项）全部保持通过 | 每个阶段 |
| 文档 | `docs/SPEC.md` 新增 FR 条目与追踪矩阵、移除「标准 SSO 未实现」风险；`docs/ARCHITECTURE.md` 补认证链路；`docs/DEPLOY.md` 补各主流 IdP 配置步骤（回调地址、HTTPS、端口）；`README.md`、`CHANGELOG.md`、`docs/internal/TODO.md`/`MEMORY.md` | 每阶段 |
| 版本与构建 | 若实施：建议作为 **v2.7.0**（新增可见功能）发版；前端构建、桌面端资源同步、Android 无需重新打包（除非验证发现 WebView 兼容问题） | 实施时 |

### 5.4 预计不动的部分

- 授权模型（角色/直连/分组三通道）、应用管理（含公网应用）、代理网关改写、水印/脱敏/表单代填、告警与日志表结构、桌面端 Rust 壳（除可能的导航白名单配置检查）、Android Java 代码（P0 预期不动）。

---

## 6. 风险、前置条件与注意事项

### 6.1 部署前置条件

1. **对外地址稳定**：OIDC/SAML 的 `redirect_uri` 必须与 IdP 登记完全一致，由 `public_origin` + 路径生成。若后台频繁改端口/域名，需同步在 IdP 增改回调；建议上线 SSO 前固定域名并启用 HTTPS。
2. **HTTPS**：除 `localhost`/`127.0.0.1` 外，主流 IdP 要求 HTTPS 回调；系统已有后台上传证书与强制 HTTPS（FR-D3），可直接复用；反向代理部署时 `TRUST_PROXY` 必须正确，否则客户端 IP、协议与回调地址推导可能错误。
3. **时间同步**：服务器时间偏差会影响 JWT `exp`、SAML `NotOnOrAfter` 与本地 TOTP；内网需保证 NTP 同步。
4. **内网 IdP**：若客户内网无外网，需部署内网 IdP（如 Keycloak），系统只需能访问 IdP 的 discovery/JWKS/token 地址；离线环境需提前放通。
5. **应急通道**：启用 `sso_only` 前必须确认至少一个本地管理员可绕过 SSO 登录（break-glass），避免 IdP 故障导致系统不可管理。

### 6.2 账号生命周期

- **离职/禁用联动**：仅在登录时校验 IdP 身份，不会实时禁用本地账号；如需及时回收，需 LDAP/SCIM 同步（P1/P2）或管理员手动禁用。建议实施时同时提供「禁用同 IdP 来源账号」的批量操作。
- **建号权限最小化**：自动建号默认不授予任何应用，仅给基础角色/分组（可配置）；管理员仍按现有三通道授权。
- **用户名冲突**：本地已存在同名 `username` 时不自动合并，追加后缀或要求管理员在后台预先建立绑定。

### 6.3 桌面端与 Android 的特有问题

| 端 | 问题 | 影响与建议 |
|---|---|---|
| 桌面客户端（Tauri） | 本地服务监听 `127.0.0.1:18080`（被占会顺延；用户可在后台改端口） | IdP 通常要求精确回调地址：可选①在 IdP 只登记默认 `http://127.0.0.1:18080/api/sso/...`，并提示桌面端勿改端口；②IdP 支持 RFC 8252 回环端口通配时放宽；③桌面端仅作为「客户端」连接中心化服务端使用 SSO，本地 sidecar 模式保留密码登录。需在 P0 明确产品策略（建议默认回调 `http://127.0.0.1:18080/...` 并在桌面端修改端口时提示 SSO 需重新配置） |
| Android 客户端 | WebView 内跳转 IdP 域名、Cookie 写入、部分 IdP 拦截 WebView UA | P0 预期不改 Java 代码；实施时按 `docs/ANDROID.md` 真机验证：登录页 SSO 按钮、IdP 登录跳转、回跳 `/portal`、返回键、自签证书场景；若 IdP 禁止 WebView，需追加自定义 Tabs / 系统浏览器回调（+2–4 人日） |
| 浏览器部署 | 跨站 Cookie（`SameSite`）与 IdP 回跳 | 系统 Cookie 为 `SameSite=Lax` 且为顶层 GET 跳转回跳，可正常携带；无需改为 `None` |

### 6.4 安全与合规

- 外部登录不改变「零信任逐请求鉴权」：SSO 只是入口身份源，应用访问仍按本地角色/分组/策略判定，不做隐式授权。
- 最小化存储外部数据：仅保存 `subject`、邮箱、外部用户名；不保存 IdP 的 access/refresh token（P0）；日志中不记录 token/断言原文。
- 失败与异常事件（签名失败、state 重放、未开通账号尝试）建议接入现有告警中心。
- 数据本地化：登录元数据仅存本地/自管数据库，无新增外发遥测。

---

## 7. 实施建议与决策清单

### 7.1 推荐排期

1. **需求确认（0.5 人日）**：确认目标 IdP 类型与数量、是否需要 SAML/LDAP、自动建号策略与默认角色、是否保留本地登录、桌面端/Android 是否需要本阶段覆盖。
2. **SPEC 与设计评审（0.5 人日）**：在 `docs/SPEC.md` 新增 FR-L 系列条目（第三方登录），更新追踪矩阵与风险表。
3. **P0 实现与测试（8–11 人日）**：按 §4–§5 落地 OIDC + 管理页 + 登录页 + 端到端测试。
4. **试点对接（1–2 天，含在测试内）**：用真实 IdP 测试账号联调（回调地址、属性映射、自动建号、禁用账号、策略拒绝）。
5. **P1 / P2 按需追加**：SAML、多 IdP、分组映射、单点登出、LDAP 同步。

### 7.2 需要业务方确认的问题

1. 单位的统一身份平台是什么？（Keycloak / Azure Entra ID / ADFS / Authing / 企业微信 / 钉钉 / 飞书 / 自研 OIDC / CAS）
2. 是否必须支持 **SAML 2.0**？是否同时存在多个 IdP？
3. 是否允许**首次 SSO 登录自动创建本地账号**？默认分配什么角色/分组？
4. 启用 SSO 后是否**关闭本地密码登录**（建议保留应急管理员例外）？
5. 是否需要**同步 IdP 的组织架构/角色**到本地分组/角色？是否需要 LDAP/AD 同步？
6. 是否需要**单点登出**（退出门户时同时退出 IdP）？
7. 主要使用端是浏览器访问服务端，还是桌面单机 / Android？桌面端端口是否允许固定为 18080？
8. 是否接受为此引入少量经过审计的第三方依赖（SAML 库等）并更新第三方许可清单？

### 7.3 工作量汇总（再次确认）

| 交付内容 | 范围 | 估算（人日） | 累计 |
|---|---|---|---|
| P0：OIDC 单点登录（后台配置 + 登录页 + 映射/建号 + 测试 + 文档） | 1 个 OIDC IdP 可用，浏览器/桌面/Android 基本可用 | 8–11 | 8–11 |
| P1：SAML 2.0 SP + 多 IdP + 角色/分组映射 + 绑定解绑 + LDAP 同步（可选） | 适配政企/高校统一身份与组织同步 | 10–13 | 18–24 |
| P2：单点登出 + 信任 IdP MFA + 头信任可选 + 多端适配与审计增强 | 完整体验与运维 | 6–8 | 24–32 |

> 估算不含客户 IdP 侧的配置协调与网络开通等待时间；不含为公网暴露补做 `docs/SPEC.md` §6.2 P0 安全加固（`/api/login-hint` 关闭、登录按 IP 限流等）的工作量——若 SSO 用于公网访问，该加固必须同步完成。
