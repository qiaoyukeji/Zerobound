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

/** 浏览器端新标签页打开（用临时 <a> 触发，避免弹窗拦截器把 window.open 误判为弹窗） */
function openNewTab(url) {
  const link = document.createElement('a');
  link.href = url;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  link.remove();
}

/**
 * 打开内网应用：
 * - 桌面端：调用 Rust 命令创建独立应用窗口（/p/:id/），与主窗口共享 WebView2 会话 Cookie；
 * - 浏览器端：新标签页打开。
 * @returns {Promise<void>} 桌面端调用失败时 reject，便于页面提示。
 */
export function openAppUrl(appId, name) {
  const url = `${window.location.origin}/p/${appId}/`;
  if (isDesktopShell) {
    return invoke('open_app_window', { url, title: name || '内网应用' });
  }
  openNewTab(url);
  return Promise.resolve();
}

/**
 * 打开外部链接 / 当前页面地址：
 * - 桌面端：由 Rust 调用系统默认浏览器打开；
 * - 浏览器端：新标签页打开。
 */
export function openExternalUrl(url) {
  const target = String(url || '').trim();
  if (!/^https?:\/\//i.test(target)) {
    return Promise.reject(new Error('仅支持打开 http/https 地址'));
  }
  if (isDesktopShell) {
    return invoke('open_external_url', { url: target });
  }
  openNewTab(target);
  return Promise.resolve();
}
