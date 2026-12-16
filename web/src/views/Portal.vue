<template>
  <div>
    <header class="topbar">
      <div class="brand">
        <BrandLogo variant="mark" />
        <span class="brand-name">{{ siteName }}</span>
        <span class="brand-divider"></span>
        <span class="brand-category">零信任 WebVPN 应用门户</span>
        <VersionInfo variant="badge" />
      </div>
      <div class="actions">
        <ThemeSwitcher />
        <el-button v-if="user?.isAdmin" text @click="router.push('/admin')">管理后台</el-button>
        <!-- 点击头像或姓名直接进入个人中心 -->
        <button class="user-entry" type="button" :title="`${displayName} · 进入个人中心`" @click="router.push('/profile')">
          <span class="header-avatar">{{ initial }}</span>
          <span class="user-name">{{ displayName }}</span>
          <span class="user-caret" aria-hidden="true">▾</span>
        </button>
        <el-button text type="danger" @click="logout">退出</el-button>
      </div>
    </header>

    <main class="portal-main">
      <h1 class="portal-title">应用门户</h1>
      <p class="portal-subtitle">您可访问以下已授权的内网应用，点击卡片将在新窗口打开</p>

      <!-- 通知公告：位于应用列表上方，内容由后台“门户公告”设置维护 -->
      <section v-if="notices.length" class="notice-panel" aria-label="通知公告">
        <div class="notice-head">
          <span class="notice-head__icon">公</span>
          <strong>通知公告</strong>
          <span class="notice-head__count">{{ notices.length }} 条</span>
        </div>
        <div class="notice-list">
          <div v-for="(n, idx) in notices" :key="idx" class="notice-item">
            <span class="notice-item__tag">公告</span>
            <div class="notice-item__body">
              <b>{{ n.title }}</b>
              <span>{{ n.text }}</span>
            </div>
          </div>
        </div>
      </section>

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
/**
 * 员工应用门户
 * - 显示当前用户被授权访问的内网应用（角色继承 + 用户直连授权双通道）。
 * - 顶栏右侧展示登录用户姓名/账号，点击可进入个人中心。
 * - 通知公告来自后台设置 notice_items，按「标题|正文」逐行解析。
 */
import { ref, computed, onMounted } from 'vue';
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
const notices = ref([]);
const siteName = ref('零界零信任WebVPN');

// 优先展示真实姓名，未填写时回退到账号
const displayName = computed(() => user.value?.realName || user.value?.username || '用户');
const initial = computed(() => displayName.value.slice(0, 1).toUpperCase());

/** 将后台配置的「标题|正文」多行文本解析为公告数组 */
function parseNotices(settings) {
  if (!settings?.noticeEnabled) return [];
  return String(settings.noticeItems || '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .slice(0, 20)
    .map((line) => {
      const at = line.indexOf('|');
      return at > 0
        ? { title: line.slice(0, at).trim(), text: line.slice(at + 1).trim() }
        : { title: '公告', text: line };
    })
    .filter((n) => n.text);
}

async function load() {
  try {
    const [a, s] = await Promise.all([api.myApps(), api.session()]);
    apps.value = a.apps;
    user.value = s.user;
    if (s.settings?.siteName) siteName.value = s.settings.siteName;
    notices.value = parseNotices(s.settings);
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
.brand-name { font-size: 16px; font-weight: 650; white-space: nowrap; }
.brand-divider { width: 1px; height: 16px; background: var(--border); margin: 0 2px; }
.brand-category { font-size: 12px; color: var(--text-tertiary); white-space: nowrap; }

/* 用户入口：头像 + 姓名整体可点击，明确提示可进入个人中心 */
.user-entry {
  display: inline-flex; align-items: center; gap: 8px;
  margin: 0 4px; padding: 4px 8px 4px 4px;
  border: 1px solid transparent; border-radius: 999px;
  background: transparent; color: var(--text-primary);
  font: inherit; font-size: 13px; cursor: pointer;
  transition: background var(--dur-1) var(--ease-standard), border-color var(--dur-1) var(--ease-standard);
}
.user-entry:hover { background: var(--bg-surface-2); border-color: var(--border); }
.user-name { font-weight: 600; max-width: 110px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.user-caret { font-size: 10px; color: var(--text-tertiary); }
.user-entry :deep(.header-avatar) { width: 28px; height: 28px; }

/* 通知公告面板 */
.notice-panel {
  max-width: 100%; margin: 0 0 26px; padding: 0 20px;
  background: var(--bg-surface); border: 1px solid var(--border);
  border-left: 3px solid var(--brand-500); border-radius: var(--radius-md);
  box-shadow: var(--shadow-1);
}
.notice-head { display: flex; align-items: center; gap: 8px; padding: 14px 0 10px; font-size: 14px; }
.notice-head__icon {
  width: 22px; height: 22px; border-radius: 6px; display: grid; place-items: center;
  background: var(--brand-500); color: #fff; font-size: 12px; font-weight: 700;
}
.notice-head__count { margin-left: auto; font-size: 11px; color: var(--text-tertiary); }
.notice-list { padding-bottom: 12px; }
.notice-item { display: flex; align-items: baseline; gap: 12px; padding: 8px 0; border-top: 1px dashed var(--border-subtle); }
.notice-item__tag {
  flex: none; font-size: 10px; padding: 2px 6px; border-radius: 4px;
  background: var(--brand-50); color: var(--brand-600); font-weight: 600;
}
.notice-item__body { display: flex; gap: 12px; align-items: baseline; flex-wrap: wrap; font-size: 13px; }
.notice-item__body b { color: var(--text-primary); }
.notice-item__body span { color: var(--text-secondary); }
.portal-footer { border-top: 1px solid var(--border-subtle, #eceff5); margin-top: 24px; }

@media (max-width: 760px) {
  .brand-category, .brand-divider, .user-name { display: none; }
}
</style>
