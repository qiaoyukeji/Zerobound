<template>
  <!-- 软件底部常规信息：品牌英文名 / 标语、当前页面 URL、版权、许可、版本与隐私政策入口 -->
  <footer class="app-footer" :class="`app-footer--${variant}`">
    <div v-if="variant === 'full'" class="app-footer__brand">
      <img class="app-footer__mark" src="/logo-mark.svg" alt="" />
      <span class="app-footer__name">{{ PRODUCT_NAME }}</span>
      <span class="app-footer__en">{{ PRODUCT_NAME_EN }}</span>
      <span class="app-footer__sep" aria-hidden="true">·</span>
      <span class="app-footer__slogan">{{ BRAND_SLOGAN }}</span>
    </div>
    <CurrentUrl class="app-footer__url" />
    <div class="app-footer__meta">
      <template v-if="note">
        <span class="app-footer__note">{{ note }}</span>
        <span class="app-footer__sep" aria-hidden="true">·</span>
      </template>
      <span>© {{ COPYRIGHT_YEAR }} {{ COPYRIGHT_OWNER }}</span>
      <span class="app-footer__sep" aria-hidden="true">·</span>
      <span>{{ LICENSE_NAME }} 许可</span>
      <span class="app-footer__sep" aria-hidden="true">·</span>
      <button type="button" class="app-footer__link" @click="openPrivacy">隐私政策</button>
      <span class="app-footer__sep" aria-hidden="true">·</span>
      <span>{{ VERSION_LABEL }} · {{ EDITION }} · Build {{ BUILD_DATE }}</span>
    </div>
  </footer>
</template>

<script setup>
/**
 * 页脚组件
 * variant="full"：带品牌行（中文名 + 英文名 ZeroBound + 标语），用于首页 / 门户 / 个人中心；
 * variant="compact"：仅 URL 与版权信息行，用于登录 / 改密 / 管理后台底部。
 */
import { ElMessage } from 'element-plus';
import CurrentUrl from './CurrentUrl.vue';
import { openExternalUrl } from '../desktop';
import {
  PRODUCT_NAME, PRODUCT_NAME_EN, BRAND_SLOGAN,
  COPYRIGHT_YEAR, COPYRIGHT_OWNER, LICENSE_NAME,
  VERSION_LABEL, EDITION, BUILD_DATE, PRIVACY_URL,
} from '../version';

defineProps({
  variant: { type: String, default: 'full' },
  // 门户页脚附加说明（后台「门户文案」可配，如单位名称 / 服务电话）
  note: { type: String, default: '' },
});

async function openPrivacy() {
  try {
    await openExternalUrl(PRIVACY_URL);
  } catch {
    ElMessage.warning(`无法打开浏览器，请访问：${PRIVACY_URL}`);
  }
}
</script>

<style scoped>
.app-footer {
  width: 100%;
  box-sizing: border-box;
  padding: 18px 24px 20px;
  border-top: 1px solid var(--border-subtle);
  background: var(--bg-surface);
  color: var(--text-tertiary);
  font-size: 12px;
  line-height: 1.6;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.app-footer--compact {
  padding: 8px 16px;
  gap: 5px;
  background: transparent;
  border-top-color: var(--border-subtle);
}
.app-footer__brand {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  flex-wrap: wrap;
  color: var(--text-secondary);
  font-size: 12.5px;
  line-height: 1.5;
}
.app-footer__mark { width: 18px; height: 18px; display: block; flex: none; }
.app-footer__name { font-weight: 650; color: var(--text-primary); }
.app-footer__en { font-weight: 700; letter-spacing: .04em; color: var(--brand-500); }
.app-footer__slogan { color: var(--text-secondary); }
.app-footer__sep { color: var(--border-strong); user-select: none; }
.app-footer__url { align-self: center; }
.app-footer__meta {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  flex-wrap: wrap;
  text-align: center;
  font-size: 11.5px;
  color: var(--text-tertiary);
}
.app-footer__note { color: var(--text-secondary); }
.app-footer__link {
  border: none;
  background: none;
  padding: 0;
  font: inherit;
  color: var(--brand-500);
  cursor: pointer;
  line-height: 1.6;
}
.app-footer__link:hover { text-decoration: underline; }
.app-footer__link:focus-visible { outline: 2px solid var(--brand-500); outline-offset: 2px; border-radius: 3px; }
</style>
