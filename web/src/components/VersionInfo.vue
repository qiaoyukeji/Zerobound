<template>
  <!-- 左上角品牌旁的紧凑徽标 -->
  <span v-if="variant === 'badge'" class="ver-badge" :title="VERSION_FULL">{{ VERSION_LABEL }}</span>
  <!-- 页面底部的版本信息（简短版，完整名称与说明放在 title 提示中，避免窄栏折行拥挤） -->
  <div v-else class="ver-footer" :title="VERSION_FULL">
    <span class="ver-dot"></span>
    {{ VERSION_SHORT }} · Build {{ BUILD_DATE }}
  </div>
</template>

<script setup>
import { VERSION_LABEL, VERSION_SHORT, VERSION_FULL, BUILD_DATE } from '../version';
defineProps({
  variant: { type: String, default: 'badge' }, // badge | footer
});
</script>

<style scoped>
.ver-badge {
  display: inline-flex;
  align-items: center;
  padding: 1px 6px;
  font-size: 10px;
  font-weight: 600;
  line-height: 1.6;
  color: var(--brand-600, #34509c);
  background: var(--brand-50, #eef2fb);
  border: 1px solid var(--brand-200, #b9c9ee);
  border-radius: 5px;
  white-space: nowrap;
  vertical-align: middle;
}
.ver-footer {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  padding: 14px 16px 20px;
  font-size: 11px;
  color: var(--text-tertiary, #8a94a6);
  line-height: 1.5;
  text-align: center;
  flex-wrap: nowrap;
  white-space: nowrap;
}
.ver-dot {
  width: 5px;
  height: 5px;
  border-radius: 50%;
  background: var(--accent-500, #2f8f83);
  flex: none;
}
</style>
