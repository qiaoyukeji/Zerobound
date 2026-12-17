# 零界零信任WebVPN · Tauri 桌面版构建说明

> 面向开发者的桌面端构建与运行说明。部署与打包命令见 [`DEPLOY.md`](DEPLOY.md)；Windows 商店材料见 [`../store/SUBMISSION.md`](../store/SUBMISSION.md)。

## 一、架构（为什么这样设计）

应用包含 **Node 后端（Express + 反向代理网关 + SQLite）+ Vue 前端 + Tauri 桌面壳**。桌面化采用 Tauri v2 的标准做法：把 Node 运行时作为 sidecar 内嵌，Rust 壳负责单实例、托盘与窗口，WebView2 直接加载本地后端提供的界面。

```
┌─────────────────────────────────────────────┐
│  Tauri 桌面外壳（Rust + WebView2）            │
│   无边框窗口 + 前端自绘标题栏 TitleBar.vue     │
│        │                                    │
│        │ 加载 http://127.0.0.1:18080/login    │
│        ▼                                    │
│   Node 后端 sidecar（node-server.exe）        │
│    Express + 反向代理 + SQLite（用户数据目录）  │
└─────────────────────────────────────────────┘
```

- **Node 运行时**：以 sidecar（`node-server.exe`，由当前 Node 运行时复制并重命名）内嵌，用户机器无需安装 Node。
- **监听地址**：默认 `127.0.0.1:18080`（仅本机回环），端口被占用时自动顺延；管理员可在后台「系统设置 → 服务访问」热切换端口与绑定 IP，桌面端跟随 `runtime.json` 自动跳转。
- **数据目录**：`%APPDATA%\com.workbuddy.ztportal\`（`portal.db`、`runtime.json`、`logs\backend.log`），升级不丢数据，不写入安装目录。
- **进程生命周期**：Tauri 启动时拉起后端，就绪后创建窗口；关闭窗口仅隐藏到托盘，托盘「退出」才结束后端；重复启动通过回环占位端口 `47831` 唤起已有窗口。

## 二、关键文件

| 项目 | 位置 |
|---|---|
| Tauri 配置（产品名、版本、图标、NSIS 打包） | `src-tauri/tauri.conf.json` |
| Rust 启动器（sidecar、托盘、单实例、窗口、`win_control`/`win_state` 命令） | `src-tauri/src/lib.rs`、`src-tauri/src/main.rs` |
| 权限能力（shell sidecar、窗口） | `src-tauri/capabilities/default.json` |
| Cargo 依赖与版本 | `src-tauri/Cargo.toml` |
| 应用图标（含 `.ico`） | `src-tauri/icons/`（`node scripts/generate-icons.js` 生成） |
| 资源暂存脚本 | `scripts/prepare-tauri-resources.js` |
| 一键构建脚本 | `scripts/build-desktop.js`、`build-desktop.bat` |

## 三、资源暂存规则（发行包内容白名单）

`node scripts/prepare-tauri-resources.js` 只把运行必需的内容同步到 `src-tauri/resources/app/`：

```
resources/app/
├── server/
│   ├── src/                    后端源码
│   ├── package.json            后端清单
│   └── node_modules/           后端生产依赖（排除 .cache）
├── web/dist/                   前端构建产物
├── LICENSE                     Apache-2.0 许可全文
├── NOTICE                      版权与商标声明
└── THIRD-PARTY-NOTICES.md      第三方组件许可清单
```

- **不会进入发行包**：`server/tests/`、`data/`、`*.log`、`node_modules/.cache`、`docs/`、`store/` 等开发/文档/测试文件。
- 每次暂存都会清理旧文件（源码、`web/dist` 全量替换；`node_modules` 在 `package.json` 未变化时沿用并跳过重复复制）。
- 修改依赖后请重新执行 `npm run prepare:res`（或直接重新打包）。

## 四、常用命令

```bash
npm run prepare:res        # 仅准备资源（不打包）
npm run build:desktop      # 环境自检 + 依赖 + 前端构建 + Tauri 打包（NSIS）
npm run build:desktop:fast # 跳过工具链安装，直接打包
npm run build:portable     # 生成绿色版目录与 zip（依赖上一步产出的 release 主程序）
npm run build:portable-exe # 生成单文件自解压 EXE
npm run build:msix         # 生成 MSIX（读取 msix.identity.json，可用参数覆盖）
```

也可直接双击根目录 `build-desktop.bat`（自动检测并按需安装 Rust / MSVC / WebView2 工具链）。

## 五、桌面窗口说明

- 主窗口以 `.decorations(false).shadow(true)` 创建：无系统标题栏，但保留系统阴影、边缘拖拽缩放与最大化不遮挡任务栏。
- 标题栏由 `web/src/components/TitleBar.vue` 自绘（仅在 Tauri WebView 中渲染，浏览器部署形态不显示）：
  - 左侧：品牌标识、产品名、本地服务状态；
  - 右侧：最小化、最大化/还原、关闭（隐藏到托盘）；
  - 拖动：按住空白区域调用 Rust 命令 `win_control("start_dragging")`；双击切换最大化。
- 在浏览器中直接访问服务时，页面沿用自身的顶栏，不受桌面壳影响。

## 六、常见问题

**Q: 提示 `rustc` 找不到 / linker `link.exe` 失败**
A: Rust 或 MSVC Build Tools 未装好，双击 `build-desktop.bat` 一键补齐，或手动安装后重开终端。

**Q: 修改了前端或后端代码后，桌面端没变化**
A: 重新执行 `cd web && npm run build`，再 `npm run prepare:res` 同步资源，最后 `npm run tauri build`（或 `npm run build:desktop:fast`）。

**Q: 想改用其他端口 / 数据库位置**
A: 端口在后台「系统设置 → 服务访问」修改（写入数据库并热切换），或启动前用环境变量 `HOST`/`PORT` 指定；数据库位于 `data_dir.join("portal.db")`（见 `src-tauri/src/lib.rs`）。

**Q: GNU 工具链编译**
A: 设置环境变量 `TAURI_TRIPLE=x86_64-pc-windows-gnu` 后重跑 `npm run prepare:res`，会生成对应命名的 node sidecar。

## 七、安全与合规提示

- 桌面端默认仅监听 `127.0.0.1`（回环地址），不对外暴露端口，符合内网零信任定位。
- 初始管理员 `admin / Admin@123456`，首次登录强制修改密码。
- 数据库含登录/访问日志，随应用数据目录留存，请按单位要求设置备份与清理策略（后端 `LOG_RETENTION_DAYS` 默认 180 天）。
- 发行包会随附 `LICENSE`、`NOTICE`、`THIRD-PARTY-NOTICES.md`，涉及开源合规请勿删除。
