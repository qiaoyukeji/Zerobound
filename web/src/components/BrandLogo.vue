<template>
  <!--
    BrandLogo：统一品牌标识组件
    - mark：仅盾形图标（用于顶栏 / 侧栏折叠态）
    - full：图标 + 中文名称 + 英文名 ZeroBound 与品牌标语（用于登录 / 改密页）
    图标取自 public/logo-mark.svg，深浅主题通用（固定品牌配色）。
  -->
  <span class="brand-logo" :class="`brand-logo--${variant}`">
    <img class="brand-logo__mark" src="/logo-mark.svg" :alt="`${PRODUCT_NAME}（${PRODUCT_NAME_EN}）标识`" />
    <span v-if="variant === 'full'" class="brand-logo__text">
      <strong>{{ name }}</strong>
      <span class="brand-logo__en">{{ PRODUCT_NAME_EN }} · {{ BRAND_SLOGAN }}</span>
    </span>
  </span>
</template>

<script setup>
/**
 * 品牌标识展示组件
 * @property {String} variant - 展示形态：mark（仅图标）| full（图标+文字），默认 mark
 * @property {String} name - 品牌名，默认取全局 PRODUCT_NAME（零界零信任WebVPN）
 */
import { PRODUCT_NAME, PRODUCT_NAME_EN, BRAND_SLOGAN } from '../version';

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
.brand-logo__text { display: flex; flex-direction: column; line-height: 1.15; min-width: 0; text-align: left; }
.brand-logo__text strong { font-size: 22px; font-weight: 700; color: var(--text-primary); letter-spacing: 1px; }
.brand-logo__en {
  font-size: 10.5px;
  font-weight: 600;
  letter-spacing: .3px;
  color: var(--brand-500);
  margin-top: 4px;
  line-height: 1.4;
}
</style>
