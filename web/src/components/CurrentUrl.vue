<template>
  <!-- 当前页面地址：桌面客户端无浏览器地址栏，底部/状态栏展示 URL 便于复制或在浏览器打开 -->
  <div class="page-url" :title="`当前页面地址：${currentUrl}`">
    <span class="page-url__label"><el-icon><Link /></el-icon>当前地址</span>
    <span class="page-url__value" role="textbox" aria-readonly="true" :aria-label="`当前页面地址 ${currentUrl}`">{{ currentUrl }}</span>
    <span class="page-url__actions">
      <el-tooltip content="复制当前页面地址到剪贴板" placement="top">
        <button type="button" class="page-url__btn" @click="copy">
          <el-icon><CopyDocument /></el-icon>复制
        </button>
      </el-tooltip>
      <el-tooltip :content="openTip" placement="top">
        <button type="button" class="page-url__btn page-url__btn--primary" @click="openInBrowser">
          <el-icon><TopRight /></el-icon>浏览器打开
        </button>
      </el-tooltip>
    </span>
  </div>
</template>

<script setup>
/**
 * 当前页面 URL 展示与快捷操作
 * - 地址随路由变化实时更新（route.fullPath，包含查询参数）；
 * - 复制：优先 Clipboard API，失败回退 execCommand；
 * - 浏览器打开：桌面端由 Rust 调用系统默认浏览器，浏览器端新标签打开。
 */
import { computed } from 'vue';
import { useRoute } from 'vue-router';
import { ElMessage } from 'element-plus';
import { Link, CopyDocument, TopRight } from '@element-plus/icons-vue';
import { openExternalUrl, isDesktopShell } from '../desktop';

const route = useRoute();
const currentUrl = computed(() => {
  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  const path = route.fullPath || '/';
  return `${origin}${path.startsWith('/') ? path : `/${path}`}`;
});
const openTip = isDesktopShell
  ? '在系统默认浏览器中打开当前地址（浏览器中需重新登录）'
  : '在新标签页中打开当前地址';

async function copy() {
  const text = currentUrl.value;
  let ok = false;
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      ok = true;
    }
  } catch { /* 回退到 execCommand */ }
  if (!ok) {
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.top = '-1000px';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      ok = document.execCommand('copy');
      ta.remove();
    } catch { ok = false; }
  }
  if (ok) ElMessage.success('已复制当前页面地址');
  else ElMessage.warning('复制失败，请手动选择地址复制');
}

async function openInBrowser() {
  try {
    await openExternalUrl(currentUrl.value);
  } catch (err) {
    ElMessage.error(err?.message || '无法打开浏览器，请先复制地址后手动访问');
  }
}
</script>

<style scoped>
.page-url {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  max-width: 100%;
  flex-wrap: wrap;
  font-size: 12px;
  color: var(--text-tertiary);
}
.page-url__label {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  flex: none;
  white-space: nowrap;
  line-height: 22px;
  color: var(--text-tertiary);
}
.page-url__label .el-icon { font-size: 13px; }
.page-url__value {
  flex: 1 1 200px;
  min-width: 0;
  max-width: 460px;
  height: 24px;
  line-height: 22px;
  padding: 0 9px;
  border: 1px solid var(--border-subtle);
  border-radius: 5px;
  background: var(--bg-surface-2);
  color: var(--text-secondary);
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 11.5px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.page-url__actions {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  flex: none;
}
.page-url__btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 24px;
  padding: 0 8px;
  border: 1px solid var(--border);
  border-radius: 5px;
  background: var(--bg-surface);
  color: var(--text-secondary);
  font: inherit;
  font-size: 11.5px;
  line-height: 1;
  white-space: nowrap;
  cursor: pointer;
  transition: color var(--dur-1) var(--ease-standard), border-color var(--dur-1) var(--ease-standard), background var(--dur-1) var(--ease-standard);
}
.page-url__btn .el-icon { font-size: 12px; flex: none; }
.page-url__btn:hover {
  border-color: var(--brand-300);
  color: var(--brand-600);
  background: var(--brand-50);
}
.page-url__btn--primary { color: var(--brand-600); border-color: var(--brand-200); }
.page-url__btn--primary:hover { color: var(--brand-700); border-color: var(--brand-400); }
.page-url__btn:focus-visible { outline: 2px solid var(--brand-500); outline-offset: 1px; }
</style>
