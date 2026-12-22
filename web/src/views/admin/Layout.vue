<template>
  <el-container class="admin-layout" :class="{ 'is-drawer-open': isMobile && drawerOpen }">
    <!-- 窄屏（手机 / Android WebView）：遮罩，点击关闭抽屉侧栏 -->
    <div v-if="isMobile && drawerOpen" class="admin-mask" aria-hidden="true" @click="drawerOpen = false"></div>
    <el-aside :width="asideWidth" class="admin-sidebar" :class="{ 'is-drawer': isMobile }">
      <div class="logo">
        <BrandLogo variant="mark" />
        <span v-if="!menuCollapsed" class="logo-name">零界零信任WebVPN</span>
        <VersionInfo v-if="!menuCollapsed" variant="badge" />
      </div>
      <!-- 左侧导航按功能分组：组间留白 + 分组标题，避免菜单拥挤难找 -->
      <el-menu
        :default-active="route.path"
        router
        :collapse="menuCollapsed"
        :collapse-transition="true"
        class="admin-menu"
      >
        <template v-for="group in navGroups" :key="group.title">
          <li v-if="!menuCollapsed" class="nav-group__title">{{ group.title }}</li>
          <li v-else class="nav-group__divider" :title="group.title"></li>
          <el-menu-item
            v-for="item in group.items"
            :key="item.path"
            :index="item.path"
            :title="item.hint"
            :aria-label="`${item.label}：${item.hint}`"
            @click="onMenuClick"
          >
            <el-icon><component :is="item.icon" /></el-icon>
            <template #title>{{ item.label }}</template>
          </el-menu-item>
        </template>
      </el-menu>
      <div class="sidebar-footer" v-if="!menuCollapsed">
        <div class="sidebar-brand-en">{{ PRODUCT_NAME_EN }}</div>
        <div class="sidebar-slogan">{{ BRAND_SLOGAN }}</div>
        <VersionInfo variant="footer" />
      </div>
    </el-aside>

    <el-container class="admin-main">
      <el-header class="admin-header">
        <div class="left">
          <button class="collapse-btn" @click="toggleSidebar" :title="toggleTitle" :aria-label="toggleTitle">
            <el-icon :size="18">
              <Menu v-if="isMobile && !drawerOpen" />
              <Expand v-else-if="!isMobile && collapsed" />
              <Fold v-else />
            </el-icon>
          </button>
          <span class="crumb">{{ crumb }}</span>
        </div>
        <div class="actions">
          <!-- 管理后台门口常驻展示当前服务监听端口与 IP，点击进入「服务访问」设置 -->
          <el-tooltip
            :content="`当前服务监听 ${service.host || '…'}:${service.port || '…'}（${(service.scheme || 'http').toUpperCase()}）· 点击前往设置`"
            placement="bottom"
          >
            <button class="service-chip" type="button" @click="router.push('/admin/settings')">
              <span class="dot" :class="{ desktop: service.desktop }"></span>
              <span class="service-chip-text">{{ service.host || '127.0.0.1' }}:{{ service.port || '—' }}</span>
            </button>
          </el-tooltip>
          <ThemeSwitcher />
          <el-button text @click="router.push('/portal')">返回门户</el-button>
          <div class="header-user">
            <span class="header-avatar">{{ (me?.realName || me?.username || 'A').slice(0, 1) }}</span>
          </div>
          <el-button text type="danger" @click="logout">退出</el-button>
        </div>
      </el-header>
      <el-main class="admin-content"><router-view /></el-main>
      <el-footer class="admin-footer" height="auto">
        <AppFooter variant="compact" />
      </el-footer>
    </el-container>
  </el-container>
</template>

<script setup>
import { ref, computed, watch, onMounted, onUnmounted } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import ThemeSwitcher from '../../components/ThemeSwitcher.vue';
import VersionInfo from '../../components/VersionInfo.vue';
import BrandLogo from '../../components/BrandLogo.vue';
import AppFooter from '../../components/AppFooter.vue';
import { PRODUCT_NAME_EN, BRAND_SLOGAN } from '../../version';
import { api } from '../../api';
import { clearSessionCache } from '../../router';

const route = useRoute();
const router = useRouter();
const collapsed = ref(false);
// 窄屏（手机 / Android WebView ≤768px）：侧栏改为抽屉，默认收起，内容区占满宽度
const MOBILE_QUERY = '(max-width: 768px)';
const mq = typeof window !== 'undefined' && window.matchMedia ? window.matchMedia(MOBILE_QUERY) : null;
const isMobile = ref(Boolean(mq && mq.matches));
const drawerOpen = ref(false);
const menuCollapsed = computed(() => collapsed.value && !isMobile.value);
const asideWidth = computed(() => (isMobile.value ? '236px' : (collapsed.value ? '64px' : '208px')));
const toggleTitle = computed(() => (isMobile.value
  ? (drawerOpen.value ? '关闭导航菜单' : '打开导航菜单')
  : (collapsed.value ? '展开侧栏 (Alt+B)' : '收起侧栏 (Alt+B)')));

function onViewportChange(e) {
  isMobile.value = e.matches;
  drawerOpen.value = false;
}
function toggleSidebar() {
  if (isMobile.value) drawerOpen.value = !drawerOpen.value;
  else collapsed.value = !collapsed.value;
}
function onMenuClick() {
  if (isMobile.value) drawerOpen.value = false;
}
// 路由切换（含返回键浏览器后退）后收起抽屉，避免遮挡新页面
watch(() => route.path, () => { drawerOpen.value = false; });
const me = ref(null);
// 顶部展示当前服务监听地址（端口 / 绑定 IP），来源 /api/admin/service-info
const service = ref({ scheme: 'http', host: '', port: 0, desktop: false });

// 左侧导航按功能域分组；hint 同时作为菜单项悬浮提示与无障碍说明
const navGroups = [
  {
    title: '概览',
    items: [
      { path: '/admin', label: '运行概览', icon: 'DataBoard', hint: '查看系统运行状态与关键指标' },
    ],
  },
  {
    title: '身份与权限',
    items: [
      { path: '/admin/users', label: '账号管理', icon: 'User', hint: '管理登录账号、角色、分组与直接授权应用' },
      { path: '/admin/groups', label: '账号分组', icon: 'OfficeBuilding', hint: '按单位 / 部门 / 科室多层嵌套分组，并按分组批量授权应用' },
      { path: '/admin/roles', label: '角色权限', icon: 'UserFilled', hint: '用角色批量管理应用访问权限，成员自动继承' },
    ],
  },
  {
    title: '应用与内容',
    items: [
      { path: '/admin/apps', label: '内网应用', icon: 'Grid', hint: '登记内网 Web 应用、代理地址与安全增强，并分配授权' },
      { path: '/admin/public-apps', label: '公网应用', icon: 'Link', hint: '登记公网 Web 应用，在门户统一展示并授权直接跳转（不经过网关代理）' },
      { path: '/admin/categories', label: '应用分类', icon: 'Files', hint: '维护门户应用分组展示的分类与排序' },
      { path: '/admin/announcements', label: '通知公告', icon: 'Memo', hint: '逐条发布、置顶或删除门户通知公告' },
    ],
  },
  {
    title: '安全与审计',
    items: [
      { path: '/admin/policies', label: '访问策略', icon: 'Lock', hint: '按主体、时段与来源 IP 配置放行 / 拒绝 / 要求 MFA 策略' },
      { path: '/admin/logs', label: '日志审计', icon: 'Document', hint: '查询与导出登录、应用访问及运行日志' },
      { path: '/admin/alerts', label: '告警中心', icon: 'Bell', hint: '集中查看并处置异常登录、高频访问等安全告警' },
    ],
  },
  {
    title: '系统',
    items: [
      { path: '/admin/settings', label: '系统设置', icon: 'Setting', hint: '配置安全策略、邮件、告警通知、服务访问与证书' },
    ],
  },
];

const crumb = computed(() => ({
  '/admin': '运行概览',
  '/admin/users': '账号管理',
  '/admin/groups': '账号分组',
  '/admin/roles': '角色权限',
  '/admin/apps': '内网应用',
  '/admin/public-apps': '公网应用',
  '/admin/categories': '应用分类',
  '/admin/announcements': '通知公告',
  '/admin/logs': '日志审计',
  '/admin/policies': '访问策略',
  '/admin/alerts': '告警中心',
  '/admin/settings': '系统设置',
}[route.path] || '管理后台'));

function onKey(e) {
  if (e.altKey && e.key.toLowerCase() === 'b') {
    e.preventDefault();
    toggleSidebar();
    return;
  }
  if (e.key === 'Escape' && drawerOpen.value) drawerOpen.value = false;
}
onMounted(() => {
  window.addEventListener('keydown', onKey);
  if (mq) {
    if (mq.addEventListener) mq.addEventListener('change', onViewportChange);
    else if (mq.addListener) mq.addListener(onViewportChange);
  }
  api.session().then((s) => { me.value = s.user; }).catch(() => {});
  api.admin.serviceInfo().then((d) => {
    if (d.service) {
      service.value = {
        scheme: d.service.scheme, host: d.service.host,
        port: d.service.port, desktop: Boolean(d.service.desktop),
      };
    }
  }).catch(() => {});
});
onUnmounted(() => {
  window.removeEventListener('keydown', onKey);
  if (mq) {
    if (mq.removeEventListener) mq.removeEventListener('change', onViewportChange);
    else if (mq.removeListener) mq.removeListener(onViewportChange);
  }
});

async function logout() {
  await api.logout();
  clearSessionCache();
  router.replace('/login');
}
</script>

<style scoped>
/* 侧栏品牌名使用完整产品名，窄栏下缩小字号并允许折行，避免挤压版本徽标 */
.logo-name { flex: 1; min-width: 0; font-size: 12px; font-weight: 700; line-height: 1.2; color: var(--text-primary); }
.admin-layout { min-width: 0; }
.admin-main { min-width: 0; }
.admin-mask { position: fixed; inset: 0; z-index: 2000; background: rgba(15, 23, 42, .45); }
.admin-sidebar { display: flex; flex-direction: column; }
.admin-sidebar .admin-menu { flex: 1; overflow-y: auto; padding: 4px 8px 10px; border-right: none; background: transparent; }
.admin-sidebar :deep(.el-menu-item) {
  height: 38px; line-height: 38px; border-radius: 8px; margin: 2px 0;
  display: flex; align-items: center;
}
.admin-sidebar :deep(.el-menu-item .el-icon) {
  width: 16px; height: 16px; margin-right: 8px; flex: none;
  font-size: 16px; vertical-align: middle;
}
.admin-sidebar :deep(.el-menu-item .el-menu-tooltip__trigger) { display: flex; align-items: center; }
.nav-group__title {
  list-style: none;
  margin: 14px 10px 6px;
  padding: 0;
  font-size: 11px;
  font-weight: 600;
  letter-spacing: .08em;
  color: var(--text-tertiary, #8a94a6);
  user-select: none;
}
.nav-group__title:first-child { margin-top: 4px; }
.nav-group__divider {
  list-style: none;
  height: 1px;
  margin: 10px 12px;
  background: var(--border-subtle, #eceff5);
}
.sidebar-footer {
  margin-top: auto; padding: 10px 6px 6px;
  border-top: 1px solid var(--border-subtle, #eceff5);
  display: flex; flex-direction: column; align-items: center;
}
.sidebar-brand-en { font-size: 12px; font-weight: 700; letter-spacing: .06em; color: var(--brand-500); line-height: 1.4; }
.sidebar-slogan { font-size: 10.5px; color: var(--text-tertiary); line-height: 1.5; margin-top: 1px; white-space: nowrap; }
.sidebar-footer :deep(.ver-footer) {
  padding: 5px 4px 0; font-size: 10px; gap: 4px;
  white-space: normal; flex-wrap: wrap; justify-content: center;
}
.admin-footer {
  height: auto !important; padding: 0; flex: none;
  background: var(--bg-surface);
  border-top: 1px solid var(--border-subtle);
}
.admin-footer :deep(.app-footer) {
  padding: 7px 16px; gap: 4px;
}
.admin-footer :deep(.app-footer__meta) { justify-content: flex-end; }
.admin-footer :deep(.app-footer__url) { align-self: auto; }
@media (max-width: 900px) {
  .admin-footer :deep(.app-footer__meta) { justify-content: center; }
}
.admin-header .left { display: flex; align-items: center; gap: 12px; }
.admin-header .actions { display: flex; align-items: center; gap: 6px; }
.collapse-btn {
  width: 34px; height: 34px; border: 1px solid transparent; background: transparent;
  color: var(--text-secondary); border-radius: var(--radius-sm); cursor: pointer;
  display: inline-flex; align-items: center; justify-content: center;
  transition: background var(--dur-1) var(--ease-standard), color var(--dur-1) var(--ease-standard);
}
.collapse-btn:hover { background: var(--bg-hover); color: var(--text-primary); }
/* 顶部服务状态胶囊：展示监听 IP:端口，点击跳到系统设置 */
.service-chip {
  display: inline-flex; align-items: center; gap: 6px; height: 28px; padding: 0 10px;
  border: 1px solid var(--border); border-radius: 999px; background: var(--bg-surface-2, #f8fafc);
  color: var(--text-secondary); font-size: 12px; cursor: pointer;
  font-variant-numeric: tabular-nums; transition: border-color .15s ease, color .15s ease;
}
.service-chip:hover { border-color: var(--brand-400, #60a5fa); color: var(--text-primary); }
.service-chip .dot { width: 7px; height: 7px; border-radius: 50%; background: #10b981; box-shadow: 0 0 0 2px rgba(16, 185, 129, .18); }
.service-chip .dot.desktop { background: #3b82f6; box-shadow: 0 0 0 2px rgba(59, 130, 246, .18); }
.service-chip-text { max-width: 150px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
@media (max-width: 900px) { .service-chip-text { display: none; } }

/* 窄屏（手机 / Android WebView）：侧栏为抽屉，默认隐藏，展开时浮于内容之上并配遮罩 */
@media (max-width: 768px) {
  .admin-sidebar.is-drawer {
    position: fixed; top: 0; left: 0; bottom: 0; z-index: 2100;
    height: 100%; max-width: 82vw;
    transform: translateX(-100%);
    box-shadow: none;
    transition: transform .22s var(--ease-standard, ease), box-shadow .22s ease;
    will-change: transform;
  }
  .admin-layout.is-drawer-open .admin-sidebar.is-drawer {
    transform: translateX(0);
    box-shadow: 0 12px 32px rgba(15, 23, 42, .24);
  }
  .admin-header { padding: 0 10px; gap: 8px; }
  .admin-header .left { gap: 6px; flex: 1; min-width: 0; }
  .admin-header .crumb { font-size: 15px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .admin-header .actions { gap: 2px; flex: none; }
  .admin-header .actions .service-chip,
  .admin-header .actions .header-user { display: none; }
  .admin-header .actions .el-button { padding: 5px 7px; margin-left: 0; }
  .admin-footer :deep(.app-footer) { padding: 7px 10px; }
}
@media (prefers-reduced-motion: reduce) {
  .admin-sidebar.is-drawer { transition: none; }
}
</style>
