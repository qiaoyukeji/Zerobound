<template>
  <el-container class="admin-layout">
    <el-aside :width="collapsed ? '64px' : '208px'" class="admin-sidebar">
      <div class="logo">
        <BrandLogo variant="mark" />
        <span v-if="!collapsed" class="logo-name">零界零信任WebVPN</span>
        <VersionInfo v-if="!collapsed" variant="badge" />
      </div>
      <el-menu :default-active="route.path" router :collapse="collapsed" :collapse-transition="true">
        <el-menu-item index="/admin"><el-icon><DataBoard /></el-icon><template #title>运行概览</template></el-menu-item>
        <el-menu-item index="/admin/users"><el-icon><User /></el-icon><template #title>账号管理</template></el-menu-item>
        <el-menu-item index="/admin/roles"><el-icon><UserFilled /></el-icon><template #title>角色权限</template></el-menu-item>
        <el-menu-item index="/admin/apps"><el-icon><Grid /></el-icon><template #title>内网应用</template></el-menu-item>
        <el-menu-item index="/admin/categories"><el-icon><Files /></el-icon><template #title>应用分类</template></el-menu-item>
        <el-menu-item index="/admin/announcements"><el-icon><Memo /></el-icon><template #title>通知公告</template></el-menu-item>
        <el-menu-item index="/admin/logs"><el-icon><Document /></el-icon><template #title>日志审计</template></el-menu-item>
        <el-menu-item index="/admin/policies"><el-icon><Lock /></el-icon><template #title>访问策略</template></el-menu-item>
        <el-menu-item index="/admin/alerts"><el-icon><Bell /></el-icon><template #title>告警中心</template></el-menu-item>
        <el-menu-item index="/admin/settings"><el-icon><Setting /></el-icon><template #title>系统设置</template></el-menu-item>
      </el-menu>
      <div class="sidebar-footer" v-if="!collapsed">
        <VersionInfo variant="footer" />
      </div>
    </el-aside>

    <el-container>
      <el-header class="admin-header">
        <div class="left">
          <button class="collapse-btn" @click="collapsed = !collapsed" :title="collapsed ? '展开侧栏 (Alt+B)' : '收起侧栏 (Alt+B)'" aria-label="切换侧栏">
            <el-icon :size="18"><Expand v-if="collapsed" /><Fold v-else /></el-icon>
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
    </el-container>
  </el-container>
</template>

<script setup>
import { ref, computed, onMounted, onUnmounted } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import ThemeSwitcher from '../../components/ThemeSwitcher.vue';
import VersionInfo from '../../components/VersionInfo.vue';
import BrandLogo from '../../components/BrandLogo.vue';
import { api } from '../../api';
import { clearSessionCache } from '../../router';

const route = useRoute();
const router = useRouter();
const collapsed = ref(false);
const me = ref(null);
// 顶部展示当前服务监听地址（端口 / 绑定 IP），来源 /api/admin/service-info
const service = ref({ scheme: 'http', host: '', port: 0, desktop: false });

const crumb = computed(() => ({
  '/admin': '运行概览',
  '/admin/users': '账号管理',
  '/admin/roles': '角色权限',
  '/admin/apps': '内网应用',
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
    collapsed.value = !collapsed.value;
  }
}
onMounted(() => {
  window.addEventListener('keydown', onKey);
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
onUnmounted(() => window.removeEventListener('keydown', onKey));

async function logout() {
  await api.logout();
  clearSessionCache();
  router.replace('/login');
}
</script>

<style scoped>
/* 侧栏品牌名使用完整产品名，窄栏下缩小字号并允许折行，避免挤压版本徽标 */
.logo-name { flex: 1; min-width: 0; font-size: 12px; font-weight: 700; line-height: 1.2; color: var(--text-primary); }
.admin-sidebar { display: flex; flex-direction: column; }
.admin-sidebar .el-menu { flex: 1; overflow-y: auto; }
.sidebar-footer { margin-top: auto; padding: 8px 0 4px; border-top: 1px solid var(--border-subtle, #eceff5); }
.sidebar-footer :deep(.ver-footer) { padding: 8px 4px; font-size: 10px; gap: 4px; white-space: normal; flex-wrap: wrap; }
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
</style>
