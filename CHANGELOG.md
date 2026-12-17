# 更新日志

本文件记录零界零信任WebVPN 的所有重要变更。格式参考 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)，版本号遵循[语义化版本](https://semver.org/lang/zh-CN/)。

---

## [未排期] - 未来规划（暂不实施）

### 新增
- **通用客户端与服务端 / 客户端双模式 · 可行性分析**：新增 `docs/FEASIBILITY-CLIENT-SERVER.md`，覆盖需求拆解（R1–R6）、现状对照、客户端承载路线 A/B 对比、服务端跨端改造清单（Token/CORS、客户端引导接口、IP 限流等）、公网安全专项、风险与 25–37 人日分期估算、待拍板问题；`README.md` 增加「十、未来规划（暂不实施）」与文档导航条目。**仅规划留档，当前版本不实施任何改造。**

---

## [2.4.0] - 2026-12-17

### 新增
- **自绘无边框标题栏（桌面端）**：Tauri 主窗口改为无边框 + 系统阴影（`decorations(false)` + `shadow(true)`），新增 `web/src/components/TitleBar.vue` 与 Rust 命令 `win_control` / `win_state`（最小化、最大化 / 还原、关闭、拖动；双击最大化；焦点态与最大化图标同步）；前端经 `web/src/desktop.js` 探测桌面壳（`window.__TAURI_INTERNALS__`）。关闭按钮沿用隐藏到托盘逻辑；边缘缩放与最大化贴靠由系统窗口过程处理。
- **桌面端跳过营销首页**：桌面壳下路由 `/` 直接跳转 `/login`；浏览器部署形态保留产品首页。
- **商店截图自动生成**：新增 `scripts/capture-store-screenshots.js`（`npm run screenshots`），以独立演示数据库 + 桌面模式本地服务 + 无头 Chromium / Edge（CDP）在 1920×1080 下截取登录页、应用门户、运行概览、账号管理、内网应用、系统设置 6 张截图到 `store/screenshots/`；演示数据经 REST API 与 SQL 播种（分类 / 应用 / 角色 / 账号 / 公告 / 策略 / 告警 / 日志）。
- **Apache-2.0 开源合规资料**：新增 `LICENSE`（Apache License 2.0 全文，版权行 `Copyright 2026 查文文 (Zha Wenwen)`）、`NOTICE`、`THIRD-PARTY-NOTICES.md`（由 `scripts/generate-third-party-notices.js` / `npm run notices` 生成：后端 125、前端 93、Rust 400 个组件及内置 Node.js 运行时）；`package.json`、`server/package.json`、`web/package.json`、`src-tauri/Cargo.toml` 标注 `Apache-2.0` 与仓库信息，`tauri.conf.json` 补版权；绿色版 / 单文件版 / MSIX 发行包随附三个许可文件。
- **隐私政策文档**：新增 `docs/PRIVACY.md`（中英双语，由原 HTML 版整理），公网地址 `https://github.com/qiaoyukeji/Zerobound/blob/main/docs/PRIVACY.md`，用于微软商店「隐私政策 URL」。

### 变更
- **去网页化界面收敛**：登录页移除渐变光晕与卡片入场动画，改为紧凑 392px 卡片；顶栏由 60px 毛玻璃改为 52px 纯色；应用卡片去掉上浮位移动画与错峰入场，收紧内边距与图标；管理后台布局 `height: 100%`、侧栏 logo 与顶栏 52px、内容区留白收紧；首屏骨架配色对齐品牌靛蓝。
- **登录页精简**：移除开发者邮箱、服务端口行与「返回首页」（仅浏览器形态保留），页脚改为「禁止共享账号 · 离席请退出」+ 版本信息；不再请求 `/api/service-info`。
- **应用门户精简**：顶栏仅保留品牌标识与名称（去掉分类副标题与版本文徽章），移除页脚服务端口 / 版本行。
- **侧栏版本信息**：`VersionInfo` 页脚变体改为简短版 `vX.Y.Z · 版本类型 · Build 日期`（完整信息保留在 title 提示），避免窄侧栏折行拥挤。
- **Tauri 运行时资源白名单**：`scripts/prepare-tauri-resources.js` 仅暂存 `server/src`、`server/package.json`、`server/node_modules`（排除 `.cache`，按 stamp 增量复用）、`web/dist` 与 `LICENSE` / `NOTICE` / `THIRD-PARTY-NOTICES.md`；旧内容重命名移入 `resources/.stale/`（不入包）。
- **目录结构重组**：`ARCHITECTURE.md` / `DEPLOY.md` / `PROXY-SUPPORT.md` 移入 `docs/`；`资料/产品需求文档.txt` → `docs/PRD.md`，`资料/UI设计规范.html` → `docs/ui-guidelines.html`，`资料/二期功能说明.html` → `docs/phase2-features.html`，`资料/Tauri桌面版构建说明.md` → `docs/TAURI-DESKTOP.md`，`资料/微软商店提交材料.md` → `store/SUBMISSION.md`；`资料/代理改写测试页/` → `tests/proxy-rewrite-page/`；12 个后端测试脚本移入 `server/tests/` 并新增汇总入口 `server/tests/run-all.js`（`cd server && npm test`）；过程报告与 `.miora` 归档至 `.workbuddy/local-archive/`（不入库）。
- **文档更新**：重写 `README.md`（界面预览、目录结构、文档导航、桌面与商店发布、许可证章节）与 `docs/TAURI-DESKTOP.md`；同步更新 `docs/ARCHITECTURE.md`、`docs/DEPLOY.md` 的路径与版本；`store/SUBMISSION.md` 更新至 v2.4.0（Apache-2.0 定稿条款、GitHub 隐私政策链接、6 张截图清单、What's new）。
- **版本号统一升级至 2.4.0**：`package.json`、`server/package.json`、`web/package.json`、`src-tauri/Cargo.toml`、`src-tauri/tauri.conf.json`、`web/src/version.js` 同步；MSIX 四段版本 `2.4.0.0`。

---

## [2.3.1] - 2026-12-17

### 修复
- **偶发白屏修复（多项加固）**：
  - 首屏增加内联加载骨架（品牌 + 进度动画 + 文案），不依赖任何外部资源，在双 UI 库 JS/CSS 解析与页面请求期间不再出现纯白画面；
  - 新增首屏看门狗：12 秒内 Vue 未挂载成功时自动刷新一次（60 秒内不重复，避免死循环），仍失败则显示错误原因与「重新加载」按钮；
  - 路由懒加载 chunk 请求失败（如端口热切换 / 后端重启瞬间资源被中断）时自动刷新一次，避免 `<router-view>` 无内容造成的空白页；
  - 前端挂载异常与渲染错误统一捕获并记录，挂载失败时显示可重试的提示页；
  - 入口页 HTML 响应改为 `Cache-Control: no-store`（含 `/index.html`），避免升级后命中旧缓存、引用已不存在的带指纹 chunk 导致白屏；
  - 桌面端：后台热切换端口/IP 后，仅在窗口仍停留在旧地址时才导航到新地址，避免与前端自身跳转竞争、打断页面加载；从托盘/最小化恢复窗口时若仍停留在加载骨架或空白，自动重载一次；
  - 桌面端内置后端日志落盘至 `%APPDATA%\com.workbuddy.ztportal\logs\backend.log`（超过 2MB 启动时截断），便于排查后端启动失败或异常退出。

### 变更
- **版本号统一升级至 2.3.1**：MSIX 四段版本 `2.3.1.0`；重新生成绿色版、单文件 EXE 与 `dist-msix/ZeroBound-2.3.1-x64.msix`（真实商店身份 `F5E5ADD0.WebVPN`）。

---

## [2.3.0] - 2026-12-17

### 新增
- **登录页默认管理员提示**：当初始管理员仍使用默认密码且尚未完成首次改密时，登录页展示默认账号密码（`admin / Admin@123456`）并支持「一键填入」；新增公共只读接口 `GET /api/login-hint`，完成改密后返回 `defaultAdmin: null`，提示自动隐藏。
- **首次登录强制修改密码**：初始管理员首次登录（以及管理员重置密码后该用户下次登录）返回 `mustChangePassword`，服务端拦截除「修改密码」外的所有业务/管理接口并返回 403「首次登录须先修改初始密码」；前端新增独立改密页 `/change-password` 并加路由守卫强制跳转，改密成功后解除限制；后台用户列表展示「待改密」标记。老库升级时自动识别仍使用默认密码的初始管理员并打标。
- **首次改密回归测试**：新增 `server/first-login-test.js`（23 项断言），覆盖提示下发/隐藏、接口拦截、弱密码与同密码拒绝、改密恢复访问、重置密码强制改密、新建账号不强制等。

### 变更
- **反馈邮箱**：问题反馈/支持邮箱统一为 `wenwenzha@outlook.com`（登录页页脚、隐私政策页与微软商店提交材料）。
- **禁止新密码与原密码相同**：`POST /api/my/password` 拒绝新旧密码相同的提交，确保改密真实生效。
- **版本号统一升级至 2.3.0**：MSIX 四段版本 `2.3.0.0`；重新生成绿色版、单文件 EXE 与 `dist-msix/ZeroBound-2.3.0-x64.msix`（真实商店身份）。

---

## [2.2.0] - 2026-12-17

### 新增
- **服务端口与绑定 IP 可视化配置（v2.2.0）**：后端新增统一监听控制器 `server/src/service.js`，管理后台「系统设置 → 服务访问 · 端口与关联 IP」可设置监听端口（1024–65535）与绑定地址（仅本机 `127.0.0.1` / 所有网卡 `0.0.0.0` / 各本机网卡 IP），并即时热切换生效；同时展示所有可访问地址（本机 / 局域网网卡）与一键复制入口。登录页页脚、门户页脚与后台顶栏均展示当前访问地址、端口与协议。环境变量 `HOST`/`PORT` 显式指定时后台锁定只读并返回 409，端口被占用、非法 IP（如非本机网卡地址）会拒绝并回滚，其他设置保持原子性。
- **开放服务信息接口**：新增匿名只读 `GET /api/service-info` 与管理员 `GET /api/admin/service-info`（含环境变量锁定状态、可选项列表）。
- **桌面端托盘状态与单实例**：Tauri 启用 `tray-icon`，托盘图标与菜单实时显示服务状态（启动中 / 运行中地址与端口 / 后端已停止），左键单击或双击唤起主窗口，右键菜单提供「打开主窗口」「在浏览器中打开」「退出」；关闭窗口默认隐藏到托盘。新增基于回环占位端口（47831）的单实例保护，重复启动会直接唤起已有窗口。
- **桌面端端口跟随**：桌面端不再传随机 `PORT`，默认绑定 `127.0.0.1:18080`（端口被占时自动顺延），sidecar 写出 `runtime.json`，主程序轮询并在后台热改端口/地址时自动导航窗口到新地址。
- **绿色版修复与 MSIX 打包**：修复绿色版 sidecar 文件名（`node-server.exe`）导致 Tauri 找不到内嵌后端的问题；新增 `scripts/build-msix.js` + `scripts/msix-assets.ps1`，可按 MSIX / 微软商店要求生成 `dist-msix/` 布局与 `.msix` 包（占位身份可演练，`--identity-name`/`--publisher` 替换为 Partner Center 真实值即可提交），交付形态保持绿色免安装、下载即运行。支持 `msix.identity.json` 身份配置（模板 `msix.identity.example.json`，命令行参数优先），并补充 `资料/微软商店提交材料.md`。
- **设备 ID 持久化**：登录页 `zt_device_id` 由 `localStorage` 改为 Cookie 存储（同主机名跨端口生效且重启不丢失），配合端口热切换保持可信设备识别稳定。
- **服务生命周期测试**：新增 `server/service-test.js`（36 项断言），覆盖桌面默认端口、权限边界、端口/地址热切换、旧端口释放、非法值拒绝、端口占用、失败原子性、环境变量锁定。
- **邮箱验证码（SMTP）**：管理员在「系统设置 → 告警通知」配置 SMTP 并可使用「发送测试邮件」验证配置；用户在个人中心绑定/更换/解绑邮箱（邮箱验证码校验），开启「登录二次验证」后，登录 MFA 步骤可选择「邮箱验证码」（与 TOTP 验证器并列）。验证码 10 分钟有效、一次性消费、同一码最多 5 次错误尝试，发送侧 60 秒冷却 + 每小时 5 条上限。
- **账号邮箱字段**：后台新增/编辑账号可填写邮箱（管理员填写视为已验证），账号列表展示邮箱与「验证码」标记；批量导入亦支持邮箱字段。
- **安全回归测试**：新增 `server/email-otp-test.js`（本地假 SMTP 服务器，46 项断言），覆盖 SMTP 配置与测试邮件、邮箱绑定、邮箱验证码登录、限速、验证码重放与权限边界。

### 修复
- 修复绿色版与单文件版启动时 Tauri 解析 sidecar 失败（`系统找不到指定的文件 (os error 2)`）的问题：打包时统一输出为不带 target triple 后缀的 `node-server.exe`。
- 修复桌面端 `zt_device_id` 仅存 `localStorage` 导致后台修改端口后可信设备失效、需重新验证的问题，改为 Cookie 持久化。
- 修复 `server/src/smtp.js` 中 `command()` 形参遮蔽同名内部函数导致所有 SMTP 发信失败（`expectCode is not a function`），以及未先消费服务端 220 问候语导致协议错位的问题；告警邮件与测试邮件均恢复可用。
- 修复登录二次验证勾选「信任此设备」时因解构变量遮蔽 `trustDevice()` 函数导致的 500 错误（TOTP 与邮箱验证码两条路径）。
- 修复后台设置页未导入 `ElMessageBox` 导致证书上传/清除弹窗报错的问题。

### 变更
- **版本号统一升级至 2.2.0**：`package.json`、`server/package.json`、`web/package.json`、`src-tauri/Cargo.toml`、`src-tauri/tauri.conf.json`、前端 `web/src/version.js` 同步，MSIX 版本使用四段 `2.2.0.0`。
- **桌面端默认端口**：由随机端口改为默认 `127.0.0.1:18080`（被占用时自动顺延查找可用端口）；绿色版目录结构保持 `ztportal.exe` + `node-server.exe` + `resources/app`。
- **构建脚本**：`build-portable.js` 改为增量覆盖（不再整目录递归删除），`package.json` 增加 `npm run build:msix`；新增 `.gitignore` 忽略 `dist-msix/` 与 `scripts/sfx-launcher.pdb`。
- **品牌统一**：所有文档、界面、Logo、安装包、 systemd 示例、MFA 签发方与日志通知统一使用完整名称「零界零信任WebVPN」；不再使用简称「零界 Zerobound」或英文名「Zerobound」作为面向用户的品牌展示。
- **文档整理**：README 增加文档导航与目录说明；补充本变更日志与代理能力矩阵索引。
- **目录整理**：统一部署示例中的技术标识为 `ztportal`（与可执行文件名、crate 名一致）；单文件绿色版解压目录由 `ZeroboundPortable` 改为 `ZTPortalPortable`。
- **Git 规范**：完善 `.gitignore`，补充构建中间件、临时载荷与编辑器产物的忽略规则。

---

## [2.1.0] - 2026-12-16

### 新增
- **门户分区与分类**：通知公告与内网应用分区展示；后台支持应用分类的创建、编辑、删除与排序，前台按分类分组展示应用。
- **公告系统**：管理员可发布、编辑、删除公告，支持富文本工具、预览、草稿与置顶/取消置顶；公告数据在 `/api/session` 中下发至门户。
- **桌面交付**：Tauri v2（NSIS）安装包、Windows 目录绿色版、双击即运行的单文件自解压 EXE（Rust 零依赖 stub）。
- **代理能力说明**：新增 `PROXY-SUPPORT.md`，说明可代理的应用类型、受限场景与后续增强方向。
- **产品首页**：根路径新增产品介绍页，用户手动进入登录页；登录页改用 TDesign 组件并优化验证码间距。
- **个人中心入口**：门户右上角显示当前用户名，点击进入个人资料页。
- **品牌与版本**：新增品牌 Logo（盾形枢纽）、品牌组件、左上角版本徽标与页脚完整版本信息；产品名统一为「零界零信任WebVPN」。
- **二期能力**：TOTP 双因素与恢复码、可信设备、IP/CIDR 与时段访问策略、网页水印、数据脱敏、SSO 表单代填、自定义 Header 规则、内层 HTTP CONNECT 代理、WebSocket 代理、分级日志与文件日志、Webhook/邮件告警。
- **授权模型**：在 RBAC（用户/角色/应用）之外新增按账号直连分配应用（`user_apps`），后台双向授权弹窗，两种授权自动合并。
- **HTTPS**：支持环境变量或后台粘贴证书启用 HTTPS，支持强制跳转与对外域名配置。

### 修复
- 修复带路径或 hash 的 `target_url` 导致应用打不开、路径前缀重复的问题（统一由 `normalizeBackend()` 拆分 origin 与路径前缀，并改写 Location/Set-Cookie）。
- 修复应用授权入口过于隐蔽、授权后无法访问的问题。
- 修复单文件自解压启动器在栈上分配 1 MB 缓冲导致的 `0xC00000FD` 栈溢出，改为堆分配；修正尾部 marker 偏移与解压目录版本化。
- 修复 Tauri 构建中 Rust handle 所有权冲突、镜像源与 NSIS/WiX 下载问题。

### 文档
- 新增 `README.md`、`DEPLOY.md`、`ARCHITECTURE.md`、`PROXY-SUPPORT.md`，覆盖产品介绍、部署、技术实现与代理能力矩阵。
- 主要源码补充详细中文注释。

---

## 历史提交节点

| 提交 | 说明 |
|---|---|
| `e660a56` | v2.1.0 初始版本全量入库（后端 / 前端 / Tauri 客户端 / 文档） |
| `6f3ab7e` | 补充 Git 分支与提交约定 |
| `1c2135c` | 产品首页、门户公告、用户入口、品牌与绿色版打包 |
| `46d78da` | 品牌更名为零界 Zerobound 并重新打包客户端（历史名称，现已统一） |
| `56378fd` | 门户分区、应用分类/公告发布、单文件绿色版、代理能力文档 |

> 说明：`46d78da` 中的品牌名称是历史迭代产物，当前版本已全部统一为「零界零信任WebVPN」。
