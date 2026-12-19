<template>
  <!-- 帮助提示：TDesign Tooltip 包裹一个可聚焦的问号图标，键盘与读屏可达 -->
  <t-tooltip :content="content" placement="top" :show-delay="180" :width="typeof width === 'number' ? `${width}px` : width">
    <span class="help-tip" tabindex="0" role="note" :aria-label="content">
      <THelpCircleIcon :size="14" />
    </span>
  </t-tooltip>
</template>

<script setup>
/**
 * 通用字段/板块说明提示组件（TDesign 版）
 * 在按钮、表单标签、分区标题旁展示一个「?」图标，悬浮或聚焦时显示解释文案。
 * @property {String}  content - 提示文案
 * @property {Number|String} width - 提示气泡宽度，默认 260px
 */
defineProps({
  content: { type: String, default: '' },
  width: { type: [Number, String], default: 260 },
});
</script>

<style scoped>
.help-tip {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: none;
  width: 14px;
  height: 14px;
  margin-left: 5px;
  color: var(--text-tertiary, #8a94a6);
  cursor: help;
  vertical-align: middle;
  line-height: 1;
  position: relative;
  top: -1px;
  transition: color var(--dur-1, 120ms) var(--ease-standard, ease);
}
.help-tip :deep(svg) { display: block; }
.help-tip:hover,
.help-tip:focus-visible { color: var(--brand-500, #4062b8); outline: none; }
</style>
