# 代理改写自检页（HTML / CSS / JS 测试页）

这是一份用于验证「零界零信任WebVPN」反向代理改写能力的多文件测试页面，纯静态、零依赖、不引用任何外部 CDN，可离线运行。

## 包含文件

| 文件 | 作用 |
|---|---|
| `index.html` | 测试主页面；外链 `/style.css`、`/app.js`、`/logo.svg`，内联 `<style>` 中含 `url("/bg.svg")`，含表单、iframe、Canvas、敏感数据样例 |
| `style.css` | 外链样式（验证外链 CSS 是否生效；按代理行为，外链 CSS 不做 `url()` 改写，故其中不放绝对路径图片） |
| `app.js` | 外链脚本（验证外链 JS 是否执行，并自动完成全部自检、输出汇总与明细表） |
| `logo.svg` / `bg.svg` | 图片资源（验证 HTML 属性与内联 CSS `url()` 的路径改写） |
| `frame.html` | iframe 内嵌页（验证 iframe `src` 改写与加载） |
| `server.js` | 零依赖 Node 托管服务，提供静态文件与 `/api/*` 测试接口 |
| `README.md` | 本说明 |

## 快速开始

```bash
cd tests/proxy-rewrite-page
node server.js            # 默认 http://127.0.0.1:9000
# 或指定端口：node server.js 9100
```

### 方式一：直连查看基线

浏览器打开 `http://127.0.0.1:9000/`，页面会显示「直连模式」，资源、接口、Canvas、iframe 等应为通过；路径改写、水印、脱敏类检查显示为「提示」。

### 方式二：经 WebVPN 代理验证（推荐）

1. 登录零界零信任WebVPN 管理后台 → 应用管理 → 新增应用：
   - 名称：`改写自检页`
   - 后端地址：`http://127.0.0.1:9000`
   - 授权给当前管理员/测试账号
   - 可选：开启「网页水印」「敏感数据脱敏」以验证对应注入与替换
2. 浏览器访问 `http://<门户地址>/p/<应用ID>/`。
3. 页面顶部徽标变为「代理模式 · /p/&lt;id&gt;/」，自动运行自检并给出通过/失败/提示明细。

## 自检覆盖项

- **资源与路径改写**：logo 图片加载、logo `src` 属性改写、外链 CSS 生效、内联 CSS `url()` 改写、外链 JS 与内联 JS 执行、iframe 加载与 `src` 改写、表单 `action` 改写。
- **接口连通**：相对前缀 `/api/ping`、`/api/echo`、`XMLHttpRequest`；根路径 `/api/ping` 作为对照（经代理时根路径通常落到门户自身，属预期，提示 JS 中应使用相对路径）。
- **会话与存储**：后端 `Set-Cookie` 下发、`/api/cookie/whoami` 读回（验证 Cookie `Path` 改写生效）、`localStorage` / `sessionStorage`。
- **交互与绘图**：按钮点击计数、输入框事件回显、Canvas 2D 绘制像素采样。
- **安全特性**：敏感数据脱敏（手机号/身份证号/银行卡号是否被星号替换）、网页水印（是否注入 `#__zt_wm`）。

## 已知边界（页面上会以「提示」呈现，不判失败）

- 代理仅对 `Content-Type: text/html` 的响应改写 HTML 属性（`href/src/action/formaction`）与 HTML 文本中的 `url()`；**外链 CSS 文件与 JS 文件中写死的根绝对路径不会被改写**。因此测试页 JS 统一使用带前缀/相对路径，外部 CSS 不放绝对 `url()`。
- 根路径接口 `/api/...` 在代理下会命中门户自身路由，前端代码应使用相对路径或带 `/p/<id>` 前缀的路径。

## 接口一览（`server.js`）

| 路径 | 返回 | 用途 |
|---|---|---|
| `/api/ping` | `{ok, msg:"proxy-test-ok", ...}` | 连通性探测 |
| `/api/echo?msg=` | `{ok, echo, query}` | 参数回显 |
| `/api/cookie/set` | `Set-Cookie: pt_session=ok; Path=/; HttpOnly; SameSite=Lax` | Cookie 下发与 Path 改写验证 |
| `/api/cookie/whoami` | `{ok, cookieHeader, cookies}` | 回读请求携带的 Cookie |
| `/api/form?name=` | `{ok, method, query}` | 表单 action 改写验证 |
| `/api/cookie/clear` | `Set-Cookie: pt_session=; Max-Age=0` | 清理测试 Cookie |

## 停止服务

在运行 `node server.js` 的终端按 `Ctrl + C`。
