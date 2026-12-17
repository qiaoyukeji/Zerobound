<template>
  <!-- 桌面客户端自绘标题栏：高度 40px，拖动区域 + 窗口控制按钮（Windows 11 风格） -->
  <header class="tb" :class="{ 'tb--blur': !focused }" @mousedown="onDown">
    <div class="tb__brand">
      <img class="tb__mark" src="/logo-mark.svg" alt="" draggable="false" />
      <span class="tb__name">{{ PRODUCT_NAME }}</span>
      <span class="tb__status" title="内置本地服务正在运行">
        <i class="tb__dot"></i>本地服务运行中
      </span>
    </div>
    <div class="tb__actions">
      <button type="button" class="tb__btn" title="最小化" aria-label="最小化" @mousedown.stop @click.stop="onMin">
        <svg viewBox="0 0 10 10" width="10" height="10" aria-hidden="true"><path d="M0.5 5.5h9" stroke="currentColor" stroke-width="1" fill="none" /></svg>
      </button>
      <button type="button" class="tb__btn" :title="maximized ? '向下还原' : '最大化'" :aria-label="maximized ? '向下还原' : '最大化'" @mousedown.stop @click.stop="onToggleMax">
        <svg v-if="maximized" viewBox="0 0 10 10" width="10" height="10" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1">
          <rect x="1.5" y="3" width="5.5" height="5.5" />
          <path d="M3.2 3V1.5h5.3V7H7" />
        </svg>
        <svg v-else viewBox="0 0 10 10" width="10" height="10" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1">
          <rect x="0.5" y="0.5" width="9" height="9" />
        </svg>
      </button>
      <button type="button" class="tb__btn tb__btn--close" title="关闭到系统托盘" aria-label="关闭到系统托盘" @mousedown.stop @click.stop="onClose">
        <svg viewBox="0 0 10 10" width="10" height="10" aria-hidden="true"><path d="M0.8 0.8l8.4 8.4M9.2 0.8L0.8 9.2" stroke="currentColor" stroke-width="1.1" fill="none" /></svg>
      </button>
    </div>
  </header>
</template>

<script setup>
/**
 * 桌面标题栏（仅 Tauri 桌面壳渲染）
 * - 拖动：按住空白区域调用 Rust 侧 window.start_dragging()；
 * - 双击：最大化 / 还原；
 * - 右侧：最小化、最大化 / 还原、关闭（隐藏到托盘，与原生标题栏行为一致）；
 * - 窗口失去焦点时降低前景色，模拟系统非活动窗口标题栏。
 */
import { ref, onMounted, onBeforeUnmount } from 'vue';
import { PRODUCT_NAME } from '../version';
import { winControl, winState } from '../desktop';

const maximized = ref(false);
const focused = ref(true);
let stateTimer = null;

function refreshState() {
  winState().then((v) => { maximized.value = Boolean(v); }).catch(() => {});
}
function scheduleRefresh() {
  clearTimeout(stateTimer);
  stateTimer = setTimeout(refreshState, 120);
}

function onDown(e) {
  if (e.button !== 0) return;
  if (e.target.closest('.tb__btn')) return;
  // 双击标题栏 = 最大化 / 还原（在窗口拖动循环之外单独判断 detail，避免第二次按下被拖动逻辑吞掉）
  if (e.detail >= 2) {
    onToggleMax();
    return;
  }
  winControl('start_dragging');
}
function onMin() { winControl('minimize'); }
function onToggleMax() {
  winControl('toggle_maximize').then(() => scheduleRefresh());
}
function onClose() { winControl('close'); }

function onFocus() { focused.value = true; }
function onBlur() { focused.value = false; }

onMounted(() => {
  refreshState();
  window.addEventListener('resize', scheduleRefresh);
  window.addEventListener('focus', onFocus);
  window.addEventListener('blur', onBlur);
});
onBeforeUnmount(() => {
  clearTimeout(stateTimer);
  window.removeEventListener('resize', scheduleRefresh);
  window.removeEventListener('focus', onFocus);
  window.removeEventListener('blur', onBlur);
});
</script>

<style scoped>
.tb {
  position: fixed; top: 0; left: 0; right: 0; z-index: 900;
  height: 40px;
  display: flex; align-items: center; justify-content: space-between;
  padding-left: 12px;
  background: var(--bg-surface);
  border-bottom: 1px solid var(--border-subtle);
  color: var(--text-primary);
  user-select: none;
  transition: color var(--dur-1) var(--ease-standard);
}
.tb--blur { color: var(--text-tertiary); }
.tb__brand { display: flex; align-items: center; gap: 8px; min-width: 0; pointer-events: none; }
.tb__mark { width: 18px; height: 18px; display: block; }
.tb__name { font-size: 12.5px; font-weight: 600; letter-spacing: .1px; white-space: nowrap; }
.tb__status {
  display: inline-flex; align-items: center; gap: 5px;
  margin-left: 6px; padding: 1px 8px 1px 6px;
  font-size: 11px; color: var(--text-tertiary); white-space: nowrap;
  border: 1px solid var(--border-subtle); border-radius: var(--radius-pill);
  background: var(--bg-surface-2);
}
.tb__dot { width: 6px; height: 6px; border-radius: 50%; background: var(--success-500, #2f855a); flex: none; }

.tb__actions { display: flex; align-items: stretch; height: 100%; }
.tb__btn {
  width: 46px; height: 100%;
  display: inline-flex; align-items: center; justify-content: center;
  border: none; margin: 0; padding: 0;
  background: transparent; color: inherit; cursor: default;
  transition: background var(--dur-1) var(--ease-standard), color var(--dur-1) var(--ease-standard);
}
.tb__btn:hover { background: var(--bg-hover); color: var(--text-primary); }
.tb__btn:active { background: var(--bg-active); }
.tb__btn:focus-visible { outline: 2px solid var(--brand-500); outline-offset: -2px; }
.tb__btn--close:hover { background: #c42b1c; color: #fff; }
.tb__btn--close:active { background: #a82417; color: #fff; }
</style>
