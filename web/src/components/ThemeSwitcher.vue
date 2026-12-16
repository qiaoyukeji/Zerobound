<template>
  <el-dropdown trigger="click" @command="onCommand" popper-class="theme-popper">
    <button class="theme-toggle" :title="tooltip" :aria-label="tooltip" type="button">
      <el-icon :size="17">
        <Sunny v-if="!isDark" />
        <Moon v-else />
      </el-icon>
    </button>
    <template #dropdown>
      <el-dropdown-menu>
        <div class="theme-menu-head">外观</div>
        <el-dropdown-item command="theme:system" :disabled="appearance.theme === 'system'">
          <el-icon><Monitor /></el-icon><span>跟随系统</span>
          <el-icon v-if="appearance.theme === 'system'" class="chk"><Select /></el-icon>
        </el-dropdown-item>
        <el-dropdown-item command="theme:light" :disabled="appearance.theme === 'light'">
          <el-icon><Sunny /></el-icon><span>浅色</span>
          <el-icon v-if="appearance.theme === 'light'" class="chk"><Select /></el-icon>
        </el-dropdown-item>
        <el-dropdown-item command="theme:dark" :disabled="appearance.theme === 'dark'">
          <el-icon><Moon /></el-icon><span>深色</span>
          <el-icon v-if="appearance.theme === 'dark'" class="chk"><Select /></el-icon>
        </el-dropdown-item>

        <div class="theme-menu-divider"></div>
        <div class="theme-menu-head">动效</div>
        <el-dropdown-item command="motion:system" :disabled="appearance.motion === 'system'">
          <el-icon><MagicStick /></el-icon><span>跟随系统</span>
          <el-icon v-if="appearance.motion === 'system'" class="chk"><Select /></el-icon>
        </el-dropdown-item>
        <el-dropdown-item command="motion:on" :disabled="appearance.motion === 'on'">
          <el-icon><VideoPlay /></el-icon><span>开启动画</span>
          <el-icon v-if="appearance.motion === 'on'" class="chk"><Select /></el-icon>
        </el-dropdown-item>
        <el-dropdown-item command="motion:off" :disabled="appearance.motion === 'off'">
          <el-icon><VideoOff /></el-icon><span>关闭动画</span>
          <el-icon v-if="appearance.motion === 'off'" class="chk"><Select /></el-icon>
        </el-dropdown-item>
      </el-dropdown-menu>
    </template>
  </el-dropdown>
</template>

<script setup>
import { computed } from 'vue';
import { appearance, isDark, setTheme, setMotion } from '../theme';

const tooltip = computed(() => `外观：${isDark.value ? '深色' : '浅色'}（点击切换主题与动效）`);

function onCommand(command) {
  const [type, value] = String(command).split(':');
  if (type === 'theme') setTheme(value);
  else if (type === 'motion') setMotion(value);
}
</script>

<style scoped>
.theme-menu-head {
  padding: 6px 12px 4px;
  font-size: 11px;
  font-weight: 600;
  letter-spacing: .5px;
  color: var(--text-tertiary);
}
.theme-menu-divider { height: 1px; background: var(--border-subtle); margin: 6px 0; }
.chk { margin-left: auto; color: var(--brand-500); }
:deep(.el-dropdown-menu__item) {
  display: flex; align-items: center; gap: 8px;
  min-width: 180px; font-size: 13px;
}
:deep(.el-dropdown-menu__item.is-disabled) { opacity: 1; color: var(--text-primary); }
:deep(.el-dropdown-menu__item:not(.is-disabled):hover) { background: var(--bg-hover); }
</style>
