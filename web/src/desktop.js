/**
 * 桌面壳（Tauri）环境探测与窗口控制
 * ---------------------------------------------------------------
 * 本应用同时支持两种运行形态：
 *   - 桌面客户端：由 Tauri WebView 加载本地服务（注入 window.__TAURI_INTERNALS__），
 *     窗口为无边框模式，标题栏由 TitleBar.vue 自绘（拖动 / 最小化 / 最大化 / 关闭）；
 *   - 浏览器部署：通过浏览器访问服务端，沿用页面自身的顶栏，不渲染桌面标题栏。
 *
 * 窗口控制走 Rust 侧自定义命令（lib.rs 的 win_control / win_state），
 * 不依赖 @tauri-apps/api 与核心窗口插件权限，浏览器环境下调用会静默失败。
 */

/** 是否运行在 Tauri 桌面壳中 */
export const isDesktopShell = typeof window !== 'undefined' && Boolean(window.__TAURI_INTERNALS__);

function invoke(cmd, args) {
  const internals = typeof window !== 'undefined' ? window.__TAURI_INTERNALS__ : null;
  if (!internals || typeof internals.invoke !== 'function') {
    return Promise.reject(new Error('not tauri'));
  }
  return internals.invoke(cmd, args || {});
}

/** 窗口控制：minimize | toggle_maximize | close | start_dragging */
export function winControl(action) {
  return invoke('win_control', { action }).catch(() => {});
}

/** 查询窗口当前是否最大化 */
export function winState() {
  return invoke('win_state').catch(() => false);
}
