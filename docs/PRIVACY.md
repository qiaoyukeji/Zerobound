# 零界零信任WebVPN · 隐私政策 / Privacy Policy

> 生效日期：2026 年 12 月 17 日 ｜ 最近更新：2026 年 12 月 17 日
> 适用产品：零界零信任WebVPN（ZeroBound）Windows 桌面客户端及其内置的本地 Web 服务与门户界面
> 发布地址（用于 Microsoft Store 隐私政策 URL）：<https://github.com/qiaoyukeji/Zerobound/blob/main/docs/PRIVACY.md>

**核心说明**：零界零信任WebVPN 是一款运行在用户设备上的本地应用，所有账号、配置、日志与访问数据均保存在用户本人的设备中，**开发者不收集、不上传、不共享任何个人数据**，应用不包含遥测、统计 SDK、广告或内购。

---

## 一、适用范围

本隐私政策适用于「零界零信任WebVPN」Windows 桌面客户端及其内置的本地 Web 服务与门户界面（以下简称「本应用」）。本应用由个人开发者（以下简称「我们」）提供并在 Microsoft Store 分发。

## 二、我们如何处理数据

- **不联网收集数据**：本应用启动、登录、使用过程中，不会向开发者或任何第三方分析平台发送设备信息、遥测、崩溃统计或使用记录。
- **数据仅存储在本地**：账号信息、角色与应用配置、登录与访问日志、运行日志、系统设置（含可选的 SMTP / Webhook 配置）均保存在本机用户数据目录（默认 `%APPDATA%\com.workbuddy.ztportal`，MSIX 安装版本可能由系统映射至应用本地数据目录）下的 SQLite 数据库与日志文件中。
- **口令与密钥保护**：用户口令、TOTP 密钥、恢复码等以哈希或加密形式存储；会话 Cookie 默认启用 HttpOnly 等安全属性。
- **用户完全控制**：用户可随时在应用内查看、导出、修改或删除相关数据，也可通过卸载应用或手动删除上述数据目录彻底清除本地数据。

## 三、需要说明的网络行为

本应用的核心功能是「反向代理用户自行配置的内网 Web 应用」，因此以下网络连接均由用户主动配置并触发，数据仅在用户设备与用户指定的目标之间传输，不经过开发者服务器：

- **用户登记的应用后端**：当用户访问已授权的应用时，本应用会将请求转发至用户填写的后端地址。
- **可选的 SMTP 邮件服务**：仅当管理员在后台填写 SMTP 服务器后，才用于发送登录邮箱验证码、测试邮件或告警邮件；SMTP 凭据仅存本机。
- **可选的 Webhook 通知**：仅当管理员配置 Webhook（如企业微信机器人）后，才会向该地址推送告警消息。

上述功能默认关闭或为空，不配置时本应用不会向任何外部地址发起请求。

## 四、权限说明

- **本地网络监听**：用于提供本地登录门户与反向代理服务；默认仅绑定 `127.0.0.1`，管理员可自行改为局域网网卡地址。
- **文件读写**：仅用于在用户数据目录写入本地数据库、日志与运行时配置。
- **系统托盘**：用于显示服务运行状态并支持关闭窗口后继续在后台运行。

本应用不申请摄像头、麦克风、位置、通讯录、照片或系统级管理权限。

## 五、数据共享与披露

我们不会出售、出租、交易或以其他方式向任何第三方共享用户数据。仅在以下情形下可能涉及数据披露：

- 用户主动配置并启用 SMTP / Webhook 等通知功能时，相关邮件或消息由该第三方服务传输；
- 用户自行导出日志或备份文件并对外提供；
- 法律法规另有强制要求时。

## 六、数据保留与删除

数据由用户本机保存，保留期限由用户自行决定。删除应用或清除数据目录即可完成删除；若用户自行配置了外部备份或导出的 CSV 文件，请自行妥善保管或删除。

## 七、未成年人保护

本应用面向企业、机构及个人用户提供内网应用安全接入能力，不面向未成年人设计，也不会有意收集未成年人信息。

## 八、本政策的更新

如本政策发生变更，我们会在本页面更新「最近更新」日期，并在重要变更时通过应用更新说明予以提示。继续使用本应用即表示接受更新后的政策。

## 九、联系我们

如对本隐私政策或数据处理方式有任何疑问，请通过以下方式联系我们：

- 联系邮箱：<wenwenzha@outlook.com>
- 支持页面 / 问题反馈：<https://github.com/qiaoyukeji/Zerobound/issues>

---

## English Summary

**ZeroBound Zero-Trust WebVPN** is a local, self-hosted desktop application. It does not collect, transmit, or share any personal data with the developer. All configuration, credentials, logs, and access records are stored solely on the user's own device. Network requests occur only to backends, SMTP servers, or webhooks that the user explicitly configures. The app contains no telemetry, analytics, ads, or in-app purchases. To delete local data, remove the application or its data directory. Contact: <wenwenzha@outlook.com>.

### Scope

This policy applies to the ZeroBound Zero-Trust WebVPN Windows desktop client and its built-in local web service and portal UI (the "App"), provided by the individual developer and distributed via the Microsoft Store.

### Data Handling

- **No online collection**: The App does not send device information, telemetry, crash reports, or usage records to the developer or any third-party analytics platform.
- **Local storage only**: Accounts, roles, app configurations, login/access logs, runtime logs, and settings (including optional SMTP / webhook configuration) are stored in a local SQLite database and log files under the user's data directory (default `%APPDATA%\com.workbuddy.ztportal`; MSIX installations may be redirected by Windows to the app's local data folder).
- **Credential protection**: Passwords, TOTP secrets, and recovery codes are stored hashed or encrypted; session cookies use HttpOnly and related security attributes.
- **User control**: Users can view, export, modify, or delete their data in the App, or remove all local data by uninstalling the App or deleting the data directory.

### Network Behavior

The App's core feature is a reverse proxy for internal web apps that the user configures. The following connections are initiated only by user configuration, and data flows only between the user's device and the destinations the user specifies — never through developer servers:

- **Registered app backends**: Requests are forwarded to the backend addresses entered by the user.
- **Optional SMTP**: Used only after an administrator configures an SMTP server, to send login email codes, test emails, or alert emails. SMTP credentials stay on the local device.
- **Optional Webhook**: Used only after an administrator configures a webhook URL (e.g., a WeCom bot) for alert notifications.

These features are disabled or empty by default; the App sends no external requests unless the user configures them.

### Permissions

- **Local network listening**: Provides the local portal and reverse proxy. Binds to `127.0.0.1` by default; administrators may switch to a LAN adapter address.
- **File access**: Writes the local database, logs, and runtime configuration in the user's data directory.
- **System tray**: Shows service status and keeps the local service running after the window is closed.

The App does not request camera, microphone, location, contacts, photos, or system-wide administrative permissions.

### Data Sharing, Retention and Deletion

We do not sell, rent, trade, or otherwise share user data with third parties. Disclosure may occur only when the user enables SMTP/webhook notifications (messages are transmitted by that third-party service), when the user exports logs or backups, or when required by law. Users control retention and can delete all data by removing the App or its data directory.

### Children's Privacy

The App is designed for organizations and individual users for secure internal app access. It is not directed to children and does not knowingly collect information from children.

### Policy Updates

Changes will be reflected by updating the "Last updated" date on this page, with notices in release notes for material changes. Continued use of the App constitutes acceptance of the updated policy.

### Contact

Email: <wenwenzha@outlook.com> ｜ Issues: <https://github.com/qiaoyukeji/Zerobound/issues>
