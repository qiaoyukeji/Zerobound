# 零信任应用门户 · Tauri 桌面版构建说明

## 一、架构说明（为什么这样设计）

本应用不是一个纯静态网站，它包含 **Node 后端（Express + 反向代理网关）+ Vue 前端 + SQLite 数据库**。因此桌面化不能只打包前端，采用 Tauri v2 的标准做法：

```
┌─────────────────────────────────────────────┐
│  Tauri 桌面外壳 (Rust, WebView2)             │
│                                             │
│   WebView 窗口  ──加载──> http://127.0.0.1:<随机端口>/  │
│        │                          │          │
│        │ 同源 /api、/p 请求        │          │
│        └────────────────────────> │          │
│                             Node 后端 sidecar│
│                             (node.exe 内嵌)  │
│                                  │          │
│                          SQLite (用户数据目录)│
└─────────────────────────────────────────────┘
```

- **Node 运行时**：以 sidecar 形式内嵌，用户机器无需安装 Node。
- **随机端口**：启动时向系统申请空闲端口，避免与浏览器预览的 8080 冲突。
- **数据持久化**：数据库放在 `%APPDATA%/com.workbuddy.ztportal/`，升级不丢数据，不写入只读安装目录。
- **进程生命周期**：Tauri 启动时拉起后端、就绪后开窗；退出时自动 kill 后端进程。

## 二、已完成的准备工作（无需你操作）

| 项目 | 状态 | 位置 |
|---|---|---|
| Tauri v2 配置 | ✅ | `src-tauri/tauri.conf.json` |
| Rust 启动器 | ✅ | `src-tauri/src/lib.rs`、`main.rs` |
| 权限能力 | ✅ | `src-tauri/capabilities/default.json` |
| Cargo 依赖 | ✅ | `src-tauri/Cargo.toml` |
| 应用图标（含 .ico） | ✅ | `src-tauri/icons/` |
| 资源暂存脚本 | ✅ | `scripts/prepare-tauri-resources.js` |
| **一键构建脚本 + 双击入口** | ✅ | `scripts/build-desktop.js`、`build-desktop.bat` |
| Node sidecar | ✅ | `src-tauri/binaries/node-server-x86_64-pc-windows-msvc.exe`（84MB） |
| 后端 + 前端资源 | ✅ | `src-tauri/resources/app/`（23MB） |
| 构建脚本入口 | ✅ | 根目录 `package.json` |

## 三、一键构建（推荐）

项目根目录已提供**一键脚本**，自动检测环境、静默补齐缺失工具链、跑完全部构建步骤并汇总产物。

### 方式一：双击运行（推荐，自动提权）

直接双击项目根目录的 **`build-desktop.bat`**：

1. 若未以管理员身份运行，脚本会弹 UAC 请求自动提权（安装系统级工具链必需）。
2. 自动检测 Node / Rust / MSVC / WebView2 / 依赖，缺什么装什么（通过 winget 静默安装，失败时 Rust 回退官方脚本）。
3. 自动依次执行：装依赖 → 生成图标 → 构建前端 → 暂存资源 → `tauri build`。
4. 结束后在窗口内列出安装包路径与体积（窗口会停留，方便查看结果）。

### 方式二：命令行

```bash
# 完整一键构建（会自动请求管理员权限）
npm run build:desktop

# 只做环境自检，不安装不构建（先看看缺什么）
npm run check:env

# 工具链已装好，跳过检测直接构建（更快）
npm run build:desktop:fast

# 构建前置步骤后启动 dev 调试窗口（不产出安装包）
node scripts/build-desktop.js --dev
```

### 脚本特性

- **可重复执行**：每一步都有幂等检测，已完成的自动跳过；中断后重跑不返工。
- **工具链自动补齐**：Rust 用 `Rustlang.Rustup`，MSVC 用 `Microsoft.VisualStudio.2022.BuildTools`（含 C++ 桌面开发工作负载），WebView2 用 `Microsoft.EdgeWebView2Runtime`；winget 不可用时 Rust 回退到 `rustup-init` 官方脚本。
- **产物自动汇总**：构建完扫描 `msi/` 与 `nsis/` 目录，打印绝对路径与体积。

> 前提：脚本依赖 `winget`（Windows 11 / Win10 装有「应用安装程序」即自带）。若系统精简版无 winget，脚本会给出手动安装指引——按下方第四节手动装好工具链后，用 `npm run build:desktop:fast` 即可。

## 四、构建前必须安装的工具链（当前环境缺失）

当前机器 **未安装 Rust**，无法编译 Tauri。请依次安装：

### 1. Rust 工具链
- 访问 <https://rustup.rs/>，下载并运行 `rustup-init.exe`，默认选项安装即可。
- 安装完成后验证：`rustc --version` 与 `cargo --version` 能输出版本号。

### 2. Microsoft C++ Build Tools（MSVC）
Tauri 在 Windows 上链接需要 MSVC：
- 访问 <https://visualstudio.microsoft.com/visual-cpp-build-tools/>
- 下载「生成工具」，安装时勾选 **“使用 C++ 的桌面开发” (Desktop development with C++)**。
- 或安装完整 Visual Studio 2022 并勾选该工作负载。

> WebView2 运行时本机已安装（版本 159），无需额外操作。

### 3. （可选）Windows 应用签名证书
- 不签名也能构建出安装包，但安装时会有 SmartScreen 提示。
- 有代码签名证书时，在 `tauri.conf.json` 的 `bundle.windows.certificateThumbprint` 填入证书指纹即可自动签名。

## 五、手动构建步骤（供参考，推荐用一键脚本）

工具链就绪后，在项目根目录执行：

```bash
# 1) 安装前端依赖（若尚未安装）
cd web && npm install && npm run build && cd ..

# 2) 安装 Tauri CLI（根目录）
npm install

# 3) 生成图标（如需更换品牌图标，可改 scripts/generate-icons.js 后重跑）
npm run icons

# 4) 准备资源（把 server + web/dist + node.exe 暂存进 src-tauri）
npm run prepare:res

# 5) 开发调试（可选，会启动一个 Tauri 开发窗口）
npm run tauri dev

# 6) 构建安装包（产物在 src-tauri/target/release/bundle/）
npm run tauri build
```

构建成功后，安装包位于：

```
src-tauri/target/release/bundle/
├── msi/  零信任应用门户_1.0.0_x64_en-US.msi
└── nsis/ 零信任应用门户_1.0.0_x64-setup.exe
```

## 六、常见问题

**Q: 提示 `rustc` 找不到 / linker `link.exe` 失败**
A: Rust 或 MSVC Build Tools 未装好，回到第四节安装并重启终端；或直接双击 `build-desktop.bat` 一键补齐。

**Q: 开发模式 `tauri dev` 窗口空白**
A: 确认 `web/dist/index.html` 存在（先执行前端 build），且 `npm run prepare:res` 已执行。

**Q: 修改了前端或后端代码后，桌面端没变化**
A: 重新执行 `npm run build`（前端）与 `npm run prepare:res`（同步资源），再 `npm run tauri build`。

**Q: 想改用其他端口 / 数据库位置**
A: 端口在 `src-tauri/src/lib.rs` 的 `pick_free_port()` 逻辑；数据库路径在同文件 `data_dir.join("portal.db")`。

**Q: GNU 工具链编译**
A: 设置环境变量 `TAURI_TRIPLE=x86_64-pc-windows-gnu` 后重跑 `npm run prepare:res`，会生成对应命名的 node sidecar。

## 七、安全与合规提示

- 桌面端仅监听 `127.0.0.1`（回环地址），不对外暴露端口，符合内网零信任定位。
- 初始管理员 `admin / Admin@123456`，首次登录请立即改密。
- 数据库含登录/访问日志，随应用数据目录留存，请按单位要求设置备份与清理策略（后端 `LOG_RETENTION_DAYS` 默认 180 天）。
