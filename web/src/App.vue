<template>
  <TitleBar v-if="desktopShell" />
  <!-- 全局渲染错误兜底：子页面渲染/生命周期异常时显示明确提示，避免出现整页空白 -->
  <div v-if="fatalError" class="zt-fallback" role="alert">
    <div class="zt-fallback__card">
      <div class="zt-fallback__mark" aria-hidden="true">零</div>
      <h1 class="zt-fallback__title">页面渲染出现异常</h1>
      <p class="zt-fallback__desc">已拦截该错误，避免页面空白。请先尝试重新加载；如反复出现，请查看运行日志或联系管理员。</p>
      <pre class="zt-fallback__detail">{{ fatalError }}</pre>
      <div class="zt-fallback__actions">
        <button type="button" class="zt-fallback__btn zt-fallback__btn--primary" @click="reload">重新加载</button>
        <button type="button" class="zt-fallback__btn" @click="goLogin">返回登录</button>
      </div>
    </div>
  </div>
  <router-view v-else v-slot="{ Component }">
    <transition name="fade-slide" mode="out-in">
      <component :is="Component" />
    </transition>
  </router-view>
</template>

<script setup>
import { ref, watch, onErrorCaptured } from 'vue';
import { useRoute } from 'vue-router';
import TitleBar from './components/TitleBar.vue';
import { isDesktopShell as desktopShell } from './desktop';

const route = useRoute();
const fatalError = ref('');

onErrorCaptured((err, _instance, info) => {
  const message = String((err && err.message) || err || '未知错误');
  console.error('[zt] 页面渲染异常:', info, err);
  fatalError.value = `${info || 'render'}：${message}`.slice(0, 240);
  // 阻止继续向上冒泡；同时由当前兜底界面接管渲染，避免内容区空白
  return false;
});

// 路由切换后清除兜底状态，便于用户通过地址栏/菜单恢复
watch(() => route.fullPath, () => { fatalError.value = ''; });

function reload() {
  location.reload();
}
function goLogin() {
  location.href = '/login';
}
</script>

<style scoped>
.zt-fallback {
  min-height: 100vh;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 24px;
  box-sizing: border-box;
  background: var(--bg-app, #f3f5f9);
  color: var(--text-primary, #1b2434);
}
.zt-fallback__card {
  width: 100%;
  max-width: 520px;
  padding: 28px 30px 24px;
  border: 1px solid var(--border, #dfe3ea);
  border-radius: var(--radius-md, 12px);
  background: var(--bg-surface, #fff);
  box-shadow: var(--shadow-1, 0 8px 24px rgba(27, 36, 52, .08));
  text-align: center;
}
.zt-fallback__mark {
  width: 44px;
  height: 44px;
  margin: 0 auto 12px;
  border-radius: 12px;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 20px;
  font-weight: 700;
  color: #fff;
  background: var(--brand-500, #4062b8);
}
.zt-fallback__title {
  margin: 0 0 8px;
  font-size: 18px;
  font-weight: 650;
}
.zt-fallback__desc {
  margin: 0 0 14px;
  font-size: 13px;
  line-height: 1.7;
  color: var(--text-secondary, #4b5563);
}
.zt-fallback__detail {
  margin: 0 0 18px;
  padding: 10px 12px;
  max-height: 120px;
  overflow: auto;
  text-align: left;
  font-size: 12px;
  line-height: 1.6;
  color: var(--text-tertiary, #6b7280);
  background: var(--bg-surface-2, #f5f7fa);
  border: 1px solid var(--border-subtle, #ebeef5);
  border-radius: 8px;
  white-space: pre-wrap;
  word-break: break-word;
}
.zt-fallback__actions {
  display: flex;
  justify-content: center;
  gap: 10px;
  flex-wrap: wrap;
}
.zt-fallback__btn {
  padding: 7px 18px;
  border-radius: 6px;
  border: 1px solid var(--border, #dfe3ea);
  background: var(--bg-surface, #fff);
  color: var(--text-primary, #1b2434);
  font: inherit;
  font-size: 13px;
  cursor: pointer;
}
.zt-fallback__btn:hover { border-color: var(--brand-500, #4062b8); color: var(--brand-500, #4062b8); }
.zt-fallback__btn--primary {
  border-color: var(--brand-500, #4062b8);
  background: var(--brand-500, #4062b8);
  color: #fff;
}
.zt-fallback__btn--primary:hover { color: #fff; filter: brightness(1.06); }
</style>
