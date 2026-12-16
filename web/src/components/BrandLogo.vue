<template>
  <!--
    BrandLogo：统一品牌标识组件
    - mark：仅盾形图标（用于顶栏 / 侧栏折叠态）
    - full：图标 + 中英文名称（用于登录页）
    图标取自 public/logo-mark.svg，深浅主题通用（固定品牌配色）。
  -->
  <span class="brand-logo" :class="`brand-logo--${variant}`">
    <img class="brand-logo__mark" src="/logo-mark.svg" alt="御枢 AegisGate 标识" />
    <span v-if="variant === 'full'" class="brand-logo__text">
      <strong>{{ name }}</strong>
      <small>AEGISGATE · ZERO TRUST WEBVPN</small>
    </span>
  </span>
</template>

<script setup>
/**
 * 品牌标识展示组件
 * @property {String} variant - 展示形态：mark（仅图标）| full（图标+文字），默认 mark
 * @property {String} name - 中文品牌名，默认取全局 PRODUCT_NAME（御枢）
 */
import { PRODUCT_NAME } from '../version';

defineProps({
  variant: { type: String, default: 'mark' },
  name: { type: String, default: PRODUCT_NAME },
});
</script>

<style scoped>
.brand-logo { display: inline-flex; align-items: center; gap: 10px; }
.brand-logo__mark { display: block; object-fit: contain; }
.brand-logo--mark .brand-logo__mark { width: 32px; height: 32px; }
.brand-logo--full .brand-logo__mark { width: 48px; height: 48px; }
.brand-logo__text { display: flex; flex-direction: column; line-height: 1.15; }
.brand-logo__text strong { font-size: 22px; font-weight: 700; color: var(--text-primary); letter-spacing: 1px; }
.brand-logo__text small {
  font-size: 9px; font-weight: 600; letter-spacing: 1.4px;
  color: var(--brand-500); margin-top: 3px; white-space: nowrap;
}
</style>
