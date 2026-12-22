# Android 客户端（ZeroBound Android）

> 适用版本：`v2.6.0` 起（当前源码 `v2.7.1`；本机已构建 `dist-android/ZeroBound-Android-2.7.1.apk`，versionName `2.7.1` / versionCode `20701`）｜ 产物：`dist-android/ZeroBound-Android-<版本>.apk` ｜ 源码：`android/`
>
> 客户端的日常登录与门户操作见 [`USER-MANUAL.md`](USER-MANUAL.md) §3.1–3.2 与 §5.10。

Android 客户端是「远程服务端地址 + 系统 WebView 壳」的轻量客户端：安装后填入 ZeroBound 服务端对外可访问的地址（如 `http://192.168.1.20:8080` 或 `https://vpn.example.com`），校验连通后即进入服务端登录页，登录、门户、打开应用、管理后台全部复用服务端现有 Web 前端与会话，Android 端不内置 Node 服务端。

---

## 1. 功能概览

| 能力 | 说明 |
|---|---|
| 首次引导 | 输入服务端地址（`host`、`host:port`、`http(s)://…`，可带路径前缀）；未写协议时先尝试 HTTPS，不通自动回退 HTTP；以 `/healthz` 识别 ZeroBound 服务（反代屏蔽时回退检查 `/login`），成功后保存地址并进入 `${server}/portal`（未登录自动跳 `/login`） |
| 远程页面壳 | 所有 `http/https` 页面在系统 WebView 内打开：JavaScript、DOM Storage、Cookie / 第三方 Cookie、表单与文件上传（`<input type=file>`）、HTTP(S) 下载（系统下载管理器，自动附带 Cookie 与 UA）、JS `alert/confirm/prompt` 原生对话框、手势缩放 |
| 打开应用 | 门户「打开应用」（浏览器形态以新标签页打开）在当前 WebView 同窗口加载 `/p/:id/`，返回键回到门户；会话 Cookie 与主页面共享，无需二次登录 |
| 异常兜底 | 主框架断网 / DNS 失败 / 连接被拒绝 / 超时 / HTTP 5xx 显示本地错误页（服务端地址、访问地址、错误说明与错误码、「重新加载」「更换服务器地址」），不出现纯白屏 |
| HTTPS 证书 | 自签 / 过期 / 域名不匹配时弹出风险说明；选择「继续访问（不推荐）」后本次进程内该主机放行，选择「取消」显示错误页。默认信任系统根证书与用户手动安装的 CA（便于内网自建 CA） |
| 返回键 | 优先 WebView 历史（门户 → 应用等）；在 `/`、`/login`、`/portal` 或本地引导/错误页按返回弹出对话框（显示当前服务端地址）：更换服务器地址 / 退出应用 / 取消 |
| 更换服务器 | 引导页、错误页「更换服务器地址」、退出对话框、桌面长按图标快捷方式「更换服务器」均可进入；更换成功后清空旧 Cookie / 缓存 / WebStorage 再加载新地址 |
| 持久化与安全 | 服务端地址存于应用私有 `SharedPreferences`；`allowBackup=false`；不声明多余权限（见 §5）；默认允许明文 HTTP（内网常见）并在引导页提示公网建议 HTTPS |
| 返回/退出 | 退出对话框「退出应用」结束进程；托盘/后台无常驻服务 |

---

## 2. 环境要求

| 项 | 要求 |
|---|---|
| 手机系统 | Android 8.0（API 26）及以上；系统 WebView 建议为近两年 Chromium 版本（Android System WebView / 厂商内置内核） |
| 服务端 | 已按 [`DEPLOY.md`](DEPLOY.md) 部署 ZeroBound 服务端，**监听地址允许手机访问**（默认 `0.0.0.0:8080`；如用反向代理或防火墙需放行对应端口），且手机能访问到该 IP / 域名 |
| 构建环境（仅构建时需要） | JDK 17、Android SDK（`platforms;android-34` + `build-tools;34.0.0`）、Gradle 8.7（本机缓存或 wrapper 自动下载）、Node.js 22（仅用于 `npm run build:android` 调度与校验） |

> Android 客户端为纯 Java + Android 平台 API，**不使用 AndroidX 与第三方库**，APK 约 65 KB；`minSdk 26 / targetSdk 34 / compileSdk 34`。

---

## 3. 构建

```bash
# 在仓库根目录执行（自动定位 JDK 17 / Android SDK / Gradle 并校验产物）
npm run build:android

# 仅用本机已缓存依赖离线构建（依赖均已缓存时可用）
node scripts/build-android.js --offline
```

产物输出：`dist-android/ZeroBound-Android-<版本>.apk`（不入库，`.gitignore` 已忽略 `dist-android/`）。

构建脚本 `scripts/build-android.js` 做的事：

1. 定位 JDK 17：`JAVA_HOME` → `~/.workbuddy/binaries/jdk/*` → 常见安装目录；
2. 定位 Android SDK：`ANDROID_HOME` / `ANDROID_SDK_ROOT` → `~/.workbuddy/binaries/android-sdk` → 默认安装目录；
3. 定位 Gradle：`~/.gradle/wrapper/dists` 缓存 → `android/gradlew` → `PATH` 中的 `gradle`；
4. 在 `android/` 执行 `assembleRelease`（版本号读取根 `package.json`：`versionName = version`，`versionCode = major*10000+minor*100+patch`，例如 `2.6.0` → `20600`）；
5. 复制 APK 到 `dist-android/ZeroBound-Android-<版本>.apk`；
6. 校验并输出摘要：包名 `cn.qiaoyukeji.zerobound`、`versionName` 与 `package.json` 一致、`minSdk 26 / targetSdk 34`、非 debuggable、权限白名单、`allowBackup=false`、APK 内含 `assets/setup.html` / `assets/error.html` / `classes.dex`、`apksigner verify` 签名通过。

也可以在 Android Studio 中直接打开 `android/` 目录（Gradle 同步后选 `app` 模块运行 / 打包）。

### 3.1 发布签名

发布签名材料**不入库**（`android/.gitignore` 已忽略）：

```
android/keystore.properties        # storeFile / storePassword / keyAlias / keyPassword
android/keystore/zerobound-release.jks
```

首次生成（口令请自行妥善保存；丢失后无法覆盖升级已安装的 APK）：

```bash
cd android
mkdir -p keystore
keytool -genkeypair -v -keystore keystore/zerobound-release.jks -storetype PKCS12 \
  -alias zerobound -keyalg RSA -keysize 2048 -validity 10000 \
  -dname "CN=ZeroBound, OU=ZeroBound, O=qiaoyukeji.cn, L=Hefei, ST=Anhui, C=CN"

# 将 <口令> 与 <别名> 写入 android/keystore.properties（勿提交）
cat > keystore.properties <<'EOF'
storeFile=keystore/zerobound-release.jks
storePassword=<口令>
keyAlias=<别名>
keyPassword=<口令>
EOF
```

- 已有 `keystore.properties`：`app/build.gradle.kts` 使用其中的发布签名配置（当前仓库在本机已生成，机器迁移时需一并带走或重新生成）。
- 缺失 `keystore.properties`（例如新克隆仓库直接构建）：Gradle 自动回退到调试签名，构建脚本会给出提示——适合内部快速验证，**正式分发请使用发布签名**。

---

## 4. 安装与使用

1. 将 `dist-android/ZeroBound-Android-<版本>.apk` 发到 Android 手机（数据线 / 网盘 / 企业分发均可），点击安装；首次需在系统设置中允许「安装未知来源应用」。
2. 打开「零界零信任WebVPN」，首次进入引导页：
   - 输入服务端对外地址，例如 `192.168.1.20:8080`（自动先试 HTTPS 再回退 HTTP）或 `https://vpn.example.com`；
   - 点「连接服务端」，校验通过后自动进入服务端登录页。
3. 登录后进入应用门户，点应用卡片「打开应用」即在应用内打开被代理的内网应用；按系统返回键回到门户。
4. 更换服务端：在门户 / 登录页按返回键 → 选择「更换服务器地址」；或在桌面长按应用图标 → 「更换服务器」；或在错误页点「更换服务器地址」。
5. 管理后台同样可在应用内（或手机浏览器）访问（`${server}/admin`），并已适配窄屏（视口 ≤768px）：侧栏改为抽屉（顶栏按钮展开、点遮罩 / 菜单项 / 返回键收起）、顶栏精简、表格取消固定列遮挡改为横向滚动、表单标签上下排布、弹窗与分页适配屏幕；WebView 内忽略系统字体缩放（`setTextZoom(100)`），避免大字体重排错位。屏幕复杂度较高的批量配置（如策略编辑、日志排查）仍建议在 PC 电脑上完成。

### 4.1 服务端对接检查

| 检查项 | 说明 |
|---|---|
| 监听地址 | 服务端默认 `HOST=0.0.0.0`、`PORT=8080`；若只绑定 `127.0.0.1` 手机无法连接（可在后台「系统设置 → 服务访问」修改，或检查环境变量 `HOST`） |
| 防火墙 / 端口映射 | Windows 防火墙放行 Node / 对应端口；跨网段需端口映射或反向代理 |
| 地址填写 | 手机访问用**服务端对外地址**（局域网 IP 或域名），不是 `127.0.0.1` |
| HTTPS | 正式证书最佳；自签证书会在连接后弹出风险确认，确认后可继续 |
| 公网暴露 | 先完成 [`SPEC.md`](../docs/SPEC.md) §6.1 的 P0 加固（关闭 `/api/login-hint`、按 IP 限流、强制 HTTPS 等）再暴露公网 |

---

## 5. 权限与安全说明

| 权限 | 用途 | 说明 |
|---|---|---|
| `INTERNET` | 访问服务端与被代理应用 | 必需 |
| `ACCESS_NETWORK_STATE` | 网络状态判断 | 普通权限 |
| `WRITE_EXTERNAL_STORAGE`（`maxSdkVersion=28`） | Android 9 及以下保存下载文件 | Android 10+ 不需要；仅在点击下载时按需申请 |

- `allowBackup=false`：禁止通过系统备份导出应用数据（WebView Cookie / 缓存不会随备份外泄）。
- 不声明相机 / 麦克风 / 定位 / 通讯录 / 短信等权限；网页中的相应请求会被拒绝。
- 明文 HTTP：`res/xml/network_security_config.xml` 显式允许 `cleartextTrafficPermitted="true"`，用于内网 HTTP 部署；公网场景请使用 HTTPS 正式证书。
- HTTPS 信任：系统根证书 + 用户手动安装的 CA；自签证书由 `onReceivedSslError` 弹窗要求显式确认，不静默放行，放行仅限当前进程内同一主机。
- 地址探测阶段（`ServerAddress.probe`）会以不校验证书的方式请求 `/healthz` 与 `/login` 仅用于连通性与服务识别，不带任何账号凭据；真正加载页面后证书校验恢复由 WebView 弹窗把控。
- 服务端地址仅保存在应用私有存储；更换服务器时清空 WebView Cookie、缓存与 WebStorage。

---

## 6. 目录结构

```
android/
├── app/
│   ├── build.gradle.kts                 # 版本读取根 package.json；签名配置；minSdk 26 / targetSdk 34
│   └── src/main/
│       ├── AndroidManifest.xml          # 权限、allowBackup=false、networkSecurityConfig、快捷方式
│       ├── assets/
│       │   ├── setup.html               # 本地引导页（品牌化、错误提示、示例 chips、版本号）
│       │   └── error.html               # 本地错误页（重新加载 / 更换服务器地址）
│       ├── java/cn/qiaoyukeji/zerobound/
│       │   ├── MainActivity.java        # WebView 壳：拦截 zb://、Cookie、上传/下载、JS 对话框、证书确认、返回键
│       │   └── ServerAddress.java       # 地址规范化、https→http 探测、/healthz 与 /login 服务识别
│       └── res/
│           ├── values/ strings.xml colors.xml themes.xml （values-v27 导航栏浅色）
│           ├── xml/ network_security_config.xml shortcuts.xml
│           ├── drawable/ic_launcher_background.xml
│           └── mipmap-*/ ic_launcher.png ic_launcher_foreground.png （自适应图标）
├── build.gradle.kts / settings.gradle.kts / gradle.properties
├── gradlew / gradlew.bat / gradle/wrapper/   # Gradle 8.7 wrapper
├── keystore.properties / keystore/           # 本机发布签名（gitignored，不入库）
└── .gitignore
```

本地页面通过自定义协议与原生交互（不暴露 JS Bridge）：

| 链接 | 动作 |
|---|---|
| `zb://save?url=<编码后的地址>` | 引导页提交：规范化 + 探测 → 成功保存并加载 `/portal`；失败带错误信息返回引导页 |
| `zb://retry` | 错误页「重新加载」：重新加载上次失败的 URL（无则回到门户 / 引导页） |
| `zb://setup` | 错误页「更换服务器地址」：进入引导页并预填当前地址 |

---

## 7. 已知限制

- **未上架应用商店**：仅提供 APK 侧载（内部 / 小范围分发）；上架所需 AAB、软著、隐私表单等列后续规划。
- **真机验证**：当前构建环境没有 Android 设备 / 模拟器，已完成 APK 清单、权限、签名、资源校验，引导页 / 错误页在无头浏览器的移动视口（390×844、360×640）与深色模式下检查，以及 `ServerAddress` 地址规范化 / 探测逻辑在 JVM 上用本地 HTTP 服务验证；管理后台 11 个页面在 360×640 / 390×844 / 430×932 三种视口下已通过 `npm run test:mobile` 无头走查（抽屉开合、表格横向滚动、弹窗与表单适配，33 项全过），但**WebView 实机交互（登录、打开应用、上传 / 下载、JS 弹窗、自签证书确认、返回键、后台各页面目视）需在 Android 8+ 真机按 §8 清单走查**。
- **`window.open`**：壳不启用多窗口（`setSupportMultipleWindows(false)`），`target=_blank` 链接与门户「打开应用」在当前 WebView 打开；部分被代理应用用脚本直接 `window.open` 的新窗口请求可能被拦截（后续可按需注入兼容脚本）。
- **下载**：支持 `http(s)` 链接走系统下载管理器；`blob:` / `data:` 直链下载暂不支持。
- **文件上传**：使用系统文件选择器（`ACTION_GET_CONTENT`），支持单选 / 多选；相机拍照上传未接入。
- **手机号 / 短信等系统能力**：不提供 JS Bridge，仅 Web 页面能力。

---

## 8. 真机验证清单（发布前走查）

| 序号 | 场景 | 预期 |
|---|---|---|
| 1 | 首次安装打开 | 显示引导页（无白屏），页脚显示版本号 |
| 2 | 输入 `192.168.1.20:8080` 连接可访问的 HTTP 服务端 | 自动回退 HTTP 并进入登录页 |
| 3 | 输入错误端口 / 不可达地址 | 引导页显示可读错误原因，可直接修改重试 |
| 4 | 输入 `https://` 自签证书地址 | 弹出证书风险说明；取消回到错误页，继续可加载；同主机后续不再重复弹窗 |
| 5 | 登录并进入门户，点应用「打开应用」 | 壳内打开 `/p/:id/`，返回键回到门户 |
| 6 | 门户根页按返回 | 弹出含当前服务端地址的对话框（更换服务器地址 / 退出应用 / 取消） |
| 7 | 更换服务器地址 | 旧登录态失效，加载新地址登录页；预填原地址；杀进程重启后记住新地址 |
| 8 | 打开飞行模式后访问 | 显示本地错误页（地址 / 错误码 / 重新加载 / 更换服务器地址）；恢复网络点重新加载可恢复 |
| 9 | 含 `<input type=file>` 的页面 | 系统文件选择器可选文件并上传 |
| 10 | 页面触发 `alert/confirm/prompt` | 弹出原生对话框并正确返回结果 |
| 11 | 点击 http(s) 下载链接 | 系统下载管理器开始下载，系统下载目录可见文件 |
| 12 | `mailto:` / `tel:` 链接 | 交给系统应用处理，不留在 WebView |
| 13 | 桌面长按应用图标 →「更换服务器」 | 直接进入引导页并预填当前地址 |
| 14 | 深色模式 / 旋转屏幕 / 输入法弹出 | 引导页与 WebView 正常显示，输入框不被键盘遮挡 |
| 15 | 登录管理员账号打开 `/admin` 及各子页面（含新增 / 编辑弹窗） | 无遮挡与裁切：侧栏默认收起，点顶栏按钮以抽屉展开、点遮罩或菜单项收起；表格可横向滚动且操作列不覆盖内容；弹窗完整显示在屏内、表单标签在控件上方；整页无横向滚动条；系统开启「大字体」后页面布局仍正常 |

验证发现问题请登记 `docs/internal/TODO.md` 并提交修复；界面或行为变更同步本文件与 [`SPEC.md`](SPEC.md) §4.11。
