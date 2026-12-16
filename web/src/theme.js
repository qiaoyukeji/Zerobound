/**
 * 主题引擎 · Fluent Design
 * ---------------------------------------------------------------
 * 职责：
 *  1. 颜色主题三态：跟随系统 / 浅色 / 深色（持久化）
 *  2. 动效开关：开启 / 关闭（默认跟随系统 prefers-reduced-motion）
 *  3. 在 <html> 上切换 .dark / .reduce-motion 类，供 CSS 令牌响应
 * ---------------------------------------------------------------
 * 桌面打包无关：仅依赖浏览器标准 API（localStorage / matchMedia），
 * Tauri / Electron / NW.js 均可直接运行，无需条件编译。
 */

import { reactive, computed } from 'vue';

const KEY_THEME = 'ztp.theme.mode';   // system | light | dark
const KEY_MOTION = 'ztp.motion.mode'; // system | off | on

function safeGet(key) {
  try { return localStorage.getItem(key); } catch { return null; }
}
function safeSet(key, value) {
  try { localStorage.setItem(key, value); } catch { /* file:// 或隐私模式忽略 */ }
}

const darkQuery = window.matchMedia('(prefers-color-scheme: dark)');
const reduceQuery = window.matchMedia('(prefers-reduced-motion: reduce)');

/** 全局外观状态（供组件读取 / 展示） */
export const appearance = reactive({
  theme: safeGet(KEY_THEME) || 'system',
  motion: safeGet(KEY_MOTION) || 'system',
  systemDark: darkQuery.matches,
  systemReduce: reduceQuery.matches,
});

/** 当前是否为深色（计算属性，组件可直接使用） */
export const isDark = computed(() =>
  appearance.theme === 'dark' ||
  (appearance.theme === 'system' && appearance.systemDark)
);

/** 当前是否应关闭动效 */
export const motionDisabled = computed(() =>
  appearance.motion === 'off' ||
  (appearance.motion === 'system' && appearance.systemReduce)
);

/** 将当前状态同步到 DOM（单一职责，可被重复调用） */
function applyToDom() {
  const root = document.documentElement;
  root.classList.toggle('dark', isDark.value);
  root.classList.toggle('reduce-motion', motionDisabled.value);
}

/** 设置颜色主题模式 */
export function setTheme(mode) {
  if (!['system', 'light', 'dark'].includes(mode)) return;
  appearance.theme = mode;
  safeSet(KEY_THEME, mode);
  applyToDom();
}

/** 设置动效模式 */
export function setMotion(mode) {
  if (!['system', 'off', 'on'].includes(mode)) return;
  appearance.motion = mode;
  safeSet(KEY_MOTION, mode);
  applyToDom();
}

/** 快捷切换：在浅色 / 深色之间切换（顶栏按钮用） */
export function toggleDark() {
  setTheme(isDark.value ? 'light' : 'dark');
}

/**
 * 初始化：注册系统主题 / 系统动效监听，首次同步 DOM。
 * 在 createApp 之后、mount 之前调用。
 */
export function initTheme() {
  const onDarkChange = (e) => { appearance.systemDark = e.matches; applyToDom(); };
  const onReduceChange = (e) => { appearance.systemReduce = e.matches; applyToDom(); };

  // 现代浏览器 addEventListener；旧内核 fallback 到 addListener
  if (darkQuery.addEventListener) darkQuery.addEventListener('change', onDarkChange);
  else if (darkQuery.addListener) darkQuery.addListener(onDarkChange);

  if (reduceQuery.addEventListener) reduceQuery.addEventListener('change', onReduceChange);
  else if (reduceQuery.addListener) reduceQuery.addListener(onReduceChange);

  applyToDom();
}
