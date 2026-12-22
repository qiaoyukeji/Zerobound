# rules.md — 文档维护与协作规则（项目常驻）

> 适用项目：**零界零信任WebVPN（ZeroBound）** ｜ 规则版本：v3（2026-12-18，基于通用 rules 模板优化；v3 统一命名 `rules.md` 并新增记忆文档规则）
> 本文件由 AI 编码助手在每个会话开始时读取，人类协作者同样遵循。每次工作收尾前请对照「§7 收尾检查」。

---

## 0. 总原则

- **私有主库是唯一事实来源**：日常开发、提交、版本标签在私有主库完成；公开库（GitHub / Gitee）只接收经审核导出的版本快照，不接受日常提交或回写。
- **文件即记忆**：需求规格（`docs/SPEC.md`）、变更日志（`CHANGELOG.md`）、待办（`docs/internal/TODO.md`）、记忆文档（`docs/internal/MEMORY.md`）全部是仓库内的 Markdown，人与 AI 都直接读写，不依赖外部数据库。
- **文档命名统一**：规则文件统一命名为 `rules.md`（仓库根目录），一眼可识别用途；其余文档固定命名——规格 `docs/SPEC.md`、变更日志 `CHANGELOG.md`、待办 `docs/internal/TODO.md`、记忆 `docs/internal/MEMORY.md`，不另起别名或改名。
- **先文档后代码**：凡新增功能、改变方案、调整验收标准，必须先更新 `docs/SPEC.md` 再改代码；纯缺陷修复或措辞类小改可先改代码，收尾时补齐 CHANGELOG / TODO / MEMORY。
- **验收标准驱动**：任务开始前必须明确「怎么算完成」。需求在 SPEC 中有编号与可观察的验收标准；没有验收标准的任务不准开工，不确定就问，不要替用户拍板。
- **需求确认先行**：收到用户开发需求后，须先复述需求并给出精简选项确认范围与边界，用户确认同意后再开始编写代码（流程见 §0.1）。

### 0.1 需求受理流程（开发需求必走）

1. **自然语言复述**：先用自然语言复述理解到的需求——目标是什么、涉及哪些模块 / 页面 / 接口、关键行为与预期结果、明确的「做什么 / 不做什么」；若需求较长或含多个子项，按条目逐项复述并编号，请用户确认理解一致。
2. **精简询问选项**：提供少量、清晰的选项（每个问题 2–4 个互斥选项；可组合时注明多选；推荐项放首位并标注「推荐」），说明各选项的范围与影响，引导用户收敛范围、明确边界（例如：改动深度、兼容性要求、是否连带测试/文档/发版、优先级与排期、验收口径、不纳入本次的内容）。避免开放式追问，一次聚焦最关键的 1–4 个决策点。
3. **确认后再写代码**：待用户确认同意（或明确选定选项、答复澄清问题）后，再按「先文档后代码」开始修改代码、测试与文档；用户未确认前不得改代码，也不得擅自扩大范围。
4. **例外**：用户已明确指出且无歧义的单点小修（如错别字、明确指定的某行文案/数值修改），仍须至少复述需求；涉及新增功能、行为变更、跨模块改动或多方案取舍时，必须完成上述 3 步。

---

## 1. 项目速览（事实卡）

| 项 | 内容 |
|---|---|
| 产品 | 零界零信任WebVPN（ZeroBound）——应用级零信任访问网关 + Windows 桌面客户端 + Android 客户端 |
| 当前版本 | `2.7.1`（2026-12-22，Apache-2.0，版权人 qiaoyukeji.cn） |
| 后端 | `server/`：Node.js 22 + Express 4 + http-proxy-middleware 3 + SQLite（18 表 / 15 模块 / 约 80 API） |
| 前端 | `web/`：Vue 3 + Vite 6 + Element Plus + TDesign（含桌面自绘标题栏、门户、管理后台） |
| 桌面端 | `src-tauri/`：Tauri v2（Rust 启动器 + Node sidecar + 托盘 / 单实例 / 无边框标题栏） |
| Android 端 | `android/`：纯 Java + 系统 WebView 壳（无 AndroidX / 三方依赖）；`scripts/build-android.js` 构建并校验 |
| 发行物 | `dist-portable/` 绿色版（目录 / zip）、单文件自解压 EXE、`dist-msix/` MSIX、`dist-android/` APK（均不入库）；本机现有产物已按 2.7.1 重建（2026-12-22：NSIS 28.1 MB、绿色版 zip 42.5 MB、单文件 EXE 40.5 MB、MSIX 43.8 MB、APK 66 KB） |
| 测试入口 | `cd server && npm test`（17 组套件 / 681 条断言）；`npm run test:ui`（界面冒烟测试，16 个页面）；`npm run test:mobile`（360×640 / 390×844 / 430×932 手机视口走查管理后台 12 页 + 弹窗）；`npm run build:android`（Android 构建 + 交付校验） |
| 商店材料 | `store/SUBMISSION.md`、`store/screenshots/`（`npm run screenshots` 可重生成） |
| 隐私政策 | `docs/PRIVACY.md`（公网地址见 README） |
| 任务跟踪 | TAPD 项目「零界ZeroBound」（workspace_id `61090059`）；需求 / 缺陷状态变化时同步 |
| 规则文件 | 本文件 `rules.md`（项目专用文档维护与协作规则，替代通用 rules 模板） |

**文档地图**：`README.md`（产品介绍 / 快速开始）｜ `docs/USER-MANUAL.md`（软件操作使用手册：日常使用、操作流程、第三方配合与示例）｜ `docs/SPEC.md`（需求规格与验收标准）｜ `docs/PRD.md`（产品需求背景）｜ `docs/ARCHITECTURE.md`（架构与实现原理）｜ `docs/DEPLOY.md`（部署与运维）｜ `docs/TAURI-DESKTOP.md`（桌面端构建）｜ `docs/ANDROID.md`（Android 客户端构建与使用）｜ `docs/PROXY-SUPPORT.md`（代理能力矩阵）｜ `docs/PRIVACY.md`（隐私政策）｜ `docs/testing/`（测试报告与压测原始结果）｜ `store/SUBMISSION.md`（商店提交）｜ `CHANGELOG.md`（变更日志）｜ `docs/internal/TODO.md`（内部待办，不导出）｜ `docs/internal/MEMORY.md`（内部记忆文档，不导出）。

---

## 2. SPEC.md（需求规格说明书）

存放位置：`docs/SPEC.md`

- **职责**：回答「做什么、选了什么方案、怎么算完成、边界与风险是什么」；`docs/PRD.md` 保留产品背景与原始需求，两者冲突时以实现对齐后的 `SPEC.md` 为准，并回头修正 PRD。
- **任何功能开始前**，先产出或更新 `docs/SPEC.md`，至少包含：
  - 目标（用户要什么，不写实现细节）
  - 方案与关键决策（选了什么、为什么、被否的备选及原因）
  - 验收标准（可测试、可观察，带需求编号如 `FR-A1`）
  - 边界情况、已知风险与未决项（对应到 TODO / TAPD 缺陷）
  - 实现与测试的追踪关系（需求域 → 代码位置 → 回归套件）
- 开发中发现方案要变：**先更新 SPEC，再写代码**，禁止代码与 SPEC 不一致。
- 新功能开发前先用访谈方式补齐信息：可选技术方案及代价、UI/UX 预期、边界情况、风险点。不确定就问，不要自己拍板。
- 每个功能对应的 SPEC 编号要能在 `ARCHITECTURE.md` 或测试中得到落点；没有落点的需求视为未完成。

---

## 3. Git 管理与公开导出

### 3.1 双库结构

| 角色 | 远端 | 说明 |
|---|---|---|
| 私有主库（唯一事实来源） | `codeup` → 阿里云 Codeup `qiaoyukeji/work/ZeroBound` | 日常开发、提交、分支、标签与内部文档（如 `docs/internal/`）均在此维护；远端已配置，**2026-12-19 已首次推送** `main`（`3c05cc3`）与 `v2.5.0` 标签（个人访问令牌调为读写后以 `oauth2:<令牌>` 一次性 URL 推送成功）；凭据仅在执行时一次性使用，不写入 remote URL、文件或日志 |
| 公开主库（开源发布） | `github` → GitHub `qiaoyukeji/Zerobound` | 对外发布主站；商店隐私政策、README 等链接指向 GitHub |
| 公开镜像 | `origin` → Gitee `qiaoyukeji/Zerobound` | 国内公开镜像，与 GitHub 接收同一份导出的快照 |

> 历史说明：v2.4.0 及之前的提交已直接存在于 GitHub / Gitee，**不重写、不删除**；自本规则启用起，新的开发提交先入 Codeup，公开库只通过 `scripts/export-public.ps1` 导出快照更新（v2.7.1 起按优化版本导出）。

### 3.2 提交规范（私有主库 / 本地）

- 采用 Conventional Commits：`feat:` / `fix:` / `docs:` / `refactor:` / `test:` / `chore:` / `perf:` / `security:`，可加范围，如 `feat(v2.4.0):`、`docs(store):`。
- 一个提交一个逻辑变更；禁止在提交信息中写入密钥、内部地址、真实凭据。
- 禁止提交：`.env`（`*.example` 除外）、证书与私钥（`*.pem` / `*.key` / `*.p12` / `*.pfx` / `*.jks` / `*.keystore`）、签名配置与口令（`msix.identity.json`、`android/keystore.properties`）、数据库与日志（`*.db` / `server/data/`）、构建产物与依赖（`dist-portable/`、`dist-msix/`、`dist-android/`、`android/app/build/`、`android/.gradle/`、`src-tauri/target/`、`node_modules/`）、`.workbuddy/`、`*.miora`。
- 提交前用 `git diff --cached` 自查敏感信息；本机如可用 `gitleaks` / `trufflehog` 应扫描暂存区，命中即拒绝提交。
- 分支约定：`main` 为稳定主线；功能 `feature/xxx`、修复 `fix/xxx`、文档 `docs/xxx`；发布在发布提交上打语义化标签 `vX.Y.Z`。

### 3.3 公开导出（私有库 → 公开库）

- 仅以下两类版本导出到公开库：
  1. **大版本**（如 `v3.0.0`）：功能完整、有里程碑意义；
  2. **优化版本**（如 `v2.4.x`）：打磨稳定、经真实使用验证、值得对外发布。
- 导出流程（**禁止双 remote 直接推送日常提交**）：
  1. 在私有主库确认 `main` 干净、`CHANGELOG.md` 已有对应条目、相关 SPEC / README 已更新，在发布提交上打标签 `vX.Y.Z`；
  2. 演练并核对剔除清单：`powershell -NoProfile -ExecutionPolicy Bypass -File scripts/export-public.ps1 -Tag vX.Y.Z -DryRun`；
  3. 确认无误后执行 `... -Tag vX.Y.Z -Push`：脚本从标签导出干净快照，在公开库 `main` 之上生成发布提交并推送同名标签，默认推送到 `github` 与 `origin`（Gitee）；
  4. **不 force-push、不改写任何已发布历史，不向已有公开标签重新推送**；公开库的修改只能回到私有库进行，禁止从公开库回写私有库。
- **公开快照过滤清单**（由 `scripts/export-public.ps1` 落实，变更时同步更新脚本与本节）：
  - 必须剔除：`docs/internal/**`（含 TODO.md、MEMORY.md 等内部文档）、`.workbuddy/**`、`*.miora`、`msix.identity.json`、`.env` / `.env.*`（`.env.example` 除外）、证书私钥与签名材料（`*.pem` / `*.key` / `*.p12` / `*.pfx` / `*.jks` / `*.keystore` / `android/keystore.properties` / `certs/` / `ssl/` / `tls/`）、运行时数据（`*.db` / `*.log` / `server/data/`）、构建产物与依赖（`node_modules/` / `dist-*/` / `android/app/build/` / `android/.gradle/` / `android/local.properties` / `src-tauri/target/` / `src-tauri/resources/` / `scripts/sfx-launcher.exe` / `scripts/sfx-launcher.pdb`）、`store/screenshots/_work/`、`*.tmp`。
  - 公开库必备：`README.md`、`LICENSE`、`NOTICE`、`THIRD-PARTY-NOTICES.md`、`CHANGELOG.md`、`docs/USER-MANUAL.md`、`docs/SPEC.md`、`docs/PRD.md`、`docs/ARCHITECTURE.md`、`docs/DEPLOY.md`、`docs/PRIVACY.md`、`docs/TAURI-DESKTOP.md`、`docs/ANDROID.md`、`docs/PROXY-SUPPORT.md`、`store/SUBMISSION.md`、`store/screenshots/`、源码（含 `android/` 客户端源码，不含签名材料）、`rules.md`。
- 发布前核对：版本号六处同步（见 §10）、CHANGELOG 新条目、导出脚本过滤清单、商店材料中的版本与隐私政策链接、TAPD 需求/缺陷状态、`docs/USER-MANUAL.md` 中的菜单名 / 字段 / 默认值是否与当前实现一致。

---

## 4. CHANGELOG.md（更新日志）

存放位置：项目根目录 `CHANGELOG.md`（公开库与私有库共用，**全篇按用户视角书写，可直接公开**）

- 遵循 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/) 与[语义化版本](https://semver.org/lang/zh-CN/)；只在顶部追加新版本条目，不改写历史版本条目。
- 顶部维护 `## [Unreleased]`，发布时改为 `## [X.Y.Z] - YYYY-MM-DD` 并新开 `Unreleased`。
- 每个版本使用标准分类标题（英文，便于工具解析），无内容的分类省略：
  `### Added`（新增）、`### Changed`（变更）、`### Deprecated`（弃用）、`### Removed`（移除）、`### Fixed`（修复）、`### Security`（安全）。
- 描述面向用户与使用效果（例："修复了升级后可能加载旧入口页导致白屏的问题"），不写内部函数名、表名等实现黑话；**破坏性变更放在该版本最前面**，并附迁移说明。
- 每条变更尽量关联对应提交 / PR / Issue；**组内重要的改动排在前面**。
- 版本号规则：破坏性变更升 major、新增功能升 minor、修复升 patch；纯文档/构建维护不单独发版。
- 不要把 `git log` 内部提交流水账粘进 CHANGELOG；实现细节保留在 `docs/ARCHITECTURE.md` 与提交历史中。
- 内部文档自审计的修正可在 `Unreleased` 的 `Changed` 中以「文档补录」注明。

---

## 5. TODO.md（待办与下一步规划）

存放位置：`docs/internal/TODO.md`（内部文档，不进入公开库；适用于原规则的 `docs/TODO.md`，因本项目同库公开导出，特意移入 `docs/internal/` 以便整体剔除）

- 结构固定三区：
  - `[进行中]`：当前正在做的任务；
  - `[下一步]`：按优先级（P0 / P1 / P2）排序，每项标注工作量估算；
  - `[Changelog 已完成]`：已完成事项注明所属版本并回链 `CHANGELOG.md` 对应版本条目。
- 每个未完成任务必须写清：**背景、验收标准、优先级、依赖项、工作量估算**；涉及代码的注明目标文件/模块，涉及跟踪系统的注明 TAPD 缺陷/需求 ID。
- 每次会话结束时更新：已完成项移入「已完成」并注明版本；未完成项按上述格式重写；已作废的任务删除并说明原因。
- 规划下一阶段时：基于 `TODO.md` 和 `docs/SPEC.md` 给出 2–3 个候选方向（各标注工作量、风险），推荐一个并拆成可验收的小任务写入 TODO。
- `TODO.md` 与 TAPD 保持同步：需求/缺陷的创建、关闭、状态变更在两边都体现（TAPD 项目 `61090059`）。

---

## 6. MEMORY.md（变化式修改 / 记忆文档）

存放位置：`docs/internal/MEMORY.md`（内部文档，不进入公开库；与 `docs/internal/TODO.md` 同目录整体剔除）

- **职责**：保存**全过程内容与要求**——用户原话与明确要求、方案取舍及理由、踩过的坑与平台限制、环境/凭据约束、临时约定、未决风险与验证结论。它补齐 `SPEC.md`（当前有效规格）、`CHANGELOG.md`（对外版本变化）、`TODO.md`（未来待办）之外的「过程上下文」，回答「当时为什么这么定、此前发生过什么」。
- **变化式写法（只追加、不改写历史）**：
  - 在文件「变更记录」中按时间**倒序**新增条目；已有条目只允许补充关联链接或更正事实，禁止删除、重写，保证全过程可追溯；
  - 每条固定写清：**日期 / 主题 / 需求来源（用户原话或文档出处）/ 本轮做了什么 / 决策与理由（含被否方案）/ 影响文件或链接 / 验证结果 / 遗留事项**；
  - 对话中出现但未进入 SPEC 的要求、口头约定、外部限制（如凭据待配置、暂不推送、暂不实施）必须落到本文件，不能只留在聊天记录或本地 `.workbuddy/` 日志中。
- **何时追加**：每轮产生实质变更、方案决策、需求澄清或环境限制时，在收尾检查前追加一条；即使无实质变化，也可记录「确认无变化」的核对结果。
- **边界**：当前有效规格 → `docs/SPEC.md`（可覆盖更新）；对外版本变化 → `CHANGELOG.md`；未完成任务 → `docs/internal/TODO.md`；已发生全过程 → 本文件（只追加）。
- **初始化与延续**：首次建立时回填本文件启用前的关键全过程要求（交付形态、远端约定、TAPD / 资料库归档、历史约束等）；后续每轮按上述格式追加。

---

## 7. 收尾检查（每轮工作结束前必做）

1. **文档同步**：确认以下文件与本次改动一致——`docs/SPEC.md`（需求/方案/验收是否变化）、`CHANGELOG.md`（本轮用户可见变更）、`docs/internal/TODO.md`（状态重排）、`docs/internal/MEMORY.md`（追加本轮全过程记录）、按需更新 `README.md` / 相关 `docs/*.md`；确认版本号是否需升级（六处，见 §10）。
2. **验证**：代码/测试/依赖变更必须运行 `cd server && npm test`（17 组套件 / 681 条断言全绿）与 `npm run test:ui`（界面冒烟测试全绿）；纯文档变更做一致性检查（路径、版本号、链接、示例是否过期）。
3. **提交自查**：`git status` 与 `git diff` 逐项确认；所有变更已按 Conventional Commits 提交；没有误把敏感文件、构建产物、运行时数据加入暂存区。
4. **文档与代码一致**：本次改动是否有未写入 SPEC 的行为变化、未写入 CHANGELOG 的用户可见变化、未登记 TAPD 的需求/缺陷状态变化。
5. **不擅自推送**：除用户明确要求或执行公开发布流程外，不 push 到任何远端；发布只走 §3.3 导出脚本。

---

## 8. 文档自审计（每周或每阶段结束一次）

| 检查项 | 方法 | 不一致时处理 |
|---|---|---|
| SPEC 的每个需求是否真实存在实现 | 对照 `server/src`、`web/src`、`src-tauri/src` 与测试套件 | 补实现、移入 TODO，或标注为未实施/已废弃 |
| CHANGELOG 条目是否对应当真实提交/版本 | `git log` 对照版本条目 | 修正条目或补记提交说明 |
| TODO 状态是否过期 | 核对 `docs/internal/TODO.md` 与 TAPD | 关闭已完成项、重排优先级 |
| MEMORY 是否完整记录全过程要求 / 决策 / 遗留 | 对照近期对话与提交记录检查 `docs/internal/MEMORY.md` | 补记缺失条目（只追加，不改写历史） |
| 文档中的路径/版本号/链接是否有效 | `grep` 检查旧路径、旧版本、`资料/`、`AGENTS.md` 等历史引用 | 修正链接与版本引用 |
| 私有库最新版本是否已导出公开库 | 核对标签与公开库 `main` | 补导出或登记 TODO |
| 导出脚本过滤清单是否过期 | 对照 §3.3 清单与仓库新增文件类型 | 更新脚本与规则 |
| TAPD 项目 61090059 的需求 / 缺陷 / Wiki 是否与现状一致 | 查询 TAPD 对应模块 | 同步更新 |

发现不一致：**修正文档或代码，并在 `CHANGELOG.md` 的 `Unreleased → Changed` 注明文档补录；涉及产品行为的按 §2/§7 处理**。

---

## 9. 提示词速查（一次性任务用）

- **需求受理（每次开发需求先做）**：先用自然语言复述需求确认理解一致 → 给出精简询问选项收敛范围、明确边界 → 用户确认同意后再开始写代码（详见 §0.1）；未确认前不改代码。
- **访谈生成 / 更新 SPEC**：先读 `docs/PRD.md`、`docs/SPEC.md` 与相关代码，再采访我直到能写出完整规格；问清方案选项、代价、边界情况、风险；写入 `docs/SPEC.md` 并输出验收标准与测试计划。
- **从 git 历史生成 changelog**：整理 `v<上版本>..HEAD` 的提交为 Keep a Changelog 新条目：六类分组、链接提交、用户视角、破坏性变更在前并附迁移说明。
- **一轮收尾**：更新 `docs/SPEC.md`（如有需求/方案变化）→ `CHANGELOG.md`（本轮用户可见变更）→ `docs/internal/TODO.md`（状态重排）→ `docs/internal/MEMORY.md`（追加全过程记录）→ 按需更新 README/其他文档 → 运行 `cd server && npm test`（如涉及代码）→ `git commit`（Conventional Commits）。
- **下一阶段规划**：基于 `docs/internal/TODO.md` 和 `docs/SPEC.md` 给出 2–3 个候选方向、各自工作量与风险，推荐一个并拆成可验收小任务，更新 TODO（必要时同步 TAPD）。
- **公开发布**：确认标签 `vX.Y.Z` → 更新 CHANGELOG / 版本六处 / 商店材料 → `scripts/export-public.ps1 -Tag vX.Y.Z -DryRun` 展示将剔除的清单给我确认 → `-Push` 推送到 GitHub / Gitee → 核对公开库内容与标签。

---

## 10. 项目特定质量门禁（补充）

- **版本号六处同步**：`package.json`、`server/package.json`、`web/package.json`、`src-tauri/Cargo.toml`、`src-tauri/tauri.conf.json`、`web/src/version.js`；Android 客户端在构建时读取根 `package.json` 的 `version` 生成 `versionName`（`versionCode = major*10000 + minor*100 + patch`）；MSIX 使用四段 `X.Y.Z.0`（本地 `msix.identity.json` 的 `version` 若已固定旧值须一并改为 `X.Y.Z.0`），重新执行 `npm run build:msix`。
- **依赖变更**后执行 `npm run notices` 重新生成 `THIRD-PARTY-NOTICES.md` 并提交；发行包必须随附 `LICENSE`、`NOTICE`、`THIRD-PARTY-NOTICES.md`。
- **测试命令**：`cd server && npm test`（17 组套件 / 681 条断言顺序执行、临时数据库，不污染运行时数据）；界面相关改动还需 `npm run test:ui`（临时数据库 + 无头浏览器逐页冒烟，16 页全部 PASS）并重新 `npm run screenshots` 核对商店截图；管理后台布局 / 移动端适配改动另需 `npm run test:mobile`（3 个手机视口 × 12 个后台页面与弹窗，36 项全部 PASS）；Android 改动执行 `npm run build:android`（自动校验包名 / 版本 / 权限 / 禁止备份 / 内嵌页面 / 签名）。
- **安全基线**：不得在文档、示例、提交中写入真实密钥、证书、商店身份凭据；`msix.identity.json` 仅本地保存（模板 `msix.identity.example.json` 入库）；`docs/PRIVACY.md` 与商店隐私政策链接需保持一致并公网可达。
- **品牌与交付形态表述**：面向用户统一使用完整名称「零界零信任WebVPN」；当前交付形态为「服务端部署 + 桌面客户端（内置本地后端）一体化」，另提供 Android 客户端（填写服务端对外地址 + 系统 WebView 壳，不内置服务端），发行物为绿色版 / 单文件 EXE / MSIX / Android APK；桌面端尚未拆分为独立的服务端版 / 客户端版产品，Windows 双模式单包属未来规划（暂不实施）。
- **命名规范**：规则文件统一为根目录 `rules.md`；文档类型保持固定文件名（`SPEC.md` / `CHANGELOG.md` / `TODO.md` / `MEMORY.md`），引用时使用现行名称，不保留旧名 `AGENTS.md` 的路径引用（历史提交说明与记忆文档除外）。
- **规则维护**：本文件随项目演进更新；流程调整先改本文件，并同步更新 README 的「版本管理与发布」小节。
