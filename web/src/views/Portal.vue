<template>
  <div>
    <header class="topbar">
      <div class="brand">
        <BrandLogo variant="mark" />
        {{ siteName }}
        <VersionInfo variant="badge" />
      </div>
      <div class="actions">
        <ThemeSwitcher />
        <el-button text @click="router.push('/profile')">个人中心</el-button>
        <el-button v-if="user?.isAdmin" text @click="router.push('/admin')">管理后台</el-button>
        <div class="header-user" v-if="user">
          <span class="header-avatar">{{ (user.realName || user.username || 'U').slice(0, 1) }}</span>
        </div>
        <el-button text type="danger" @click="logout">退出</el-button>
      </div>
    </header>

    <main class="portal-main">
      <h1 class="portal-title">应用橱窗</h1>
      <p class="portal-subtitle">您可访问以下已授权的内网应用，点击卡片将在新窗口打开</p>

      <!-- 骨架屏：加载态有呼吸感，避免布局跳动 -->
      <div v-if="loading" class="app-grid" aria-busy="true">
        <div v-for="n in 6" :key="n" class="skeleton-card">
          <div class="sk sk-icon"></div>
          <div class="sk sk-line w60"></div>
          <div class="sk sk-line w90"></div>
          <div class="sk sk-line w40"></div>
        </div>
      </div>

      <div v-else class="app-grid">
        <div
          v-for="(app, idx) in apps"
          :key="app.id"
          class="app-card"
          role="button"
          tabindex="0"
          :style="{ animationDelay: Math.min(idx * 30, 240) + 'ms' }"
          @click="openApp(app)"
          @keydown.enter="openApp(app)"
          @keydown.space.prevent="openApp(app)"
        >
          <div class="icon">
            <img v-if="iconKind(app.icon) === 'image'" :src="iconUrl(app.icon)" :alt="app.name"
              @error="app.icon = ''" />
            <el-icon v-else><component :is="iconComponent(app.icon)" /></el-icon>
          </div>
          <h3>{{ app.name }}</h3>
          <p>{{ app.description || '暂无应用描述' }}</p>
          <div class="open">打开应用 <el-icon><Right /></el-icon></div>
        </div>
        <el-empty v-if="!apps.length" description="暂无授权应用，请联系管理员开通权限" style="grid-column: 1 / -1;" />
      </div>
    </main>

    <footer class="portal-footer">
      <VersionInfo variant="footer" />
    </footer>
  </div>
</template>

<script setup>
import { ref, onMounted } from 'vue';
import { useRouter } from 'vue-router';
import ThemeSwitcher from '../components/ThemeSwitcher.vue';
import { api } from '../api';
import { iconKind, iconUrl, iconComponent } from '../icon';
import { clearSessionCache } from '../router';
import VersionInfo from '../components/VersionInfo.vue';
import BrandLogo from '../components/BrandLogo.vue';

const router = useRouter();
const apps = ref([]);
const user = ref(null);
const loading = ref(true);
const siteName = ref('零信任应用门户');

async function load() {
  try {
    const [a, s] = await Promise.all([api.myApps(), api.session()]);
    apps.value = a.apps;
    user.value = s.user;
    if (s.settings?.siteName) siteName.value = s.settings.siteName;
  } catch { /* 已由拦截器处理 */ } finally {
    loading.value = false;
  }
}

function openApp(app) {
  window.open(`/p/${app.id}/`, '_blank');
}

async function logout() {
  await api.logout();
  clearSessionCache();
  router.replace('/login');
}

onMounted(load);
</script>

<style scoped>
.portal-footer { border-top: 1px solid var(--border-subtle, #eceff5); margin-top: 24px; }
</style>
