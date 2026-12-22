/**
 * 路由与鉴权守卫
 * ------------------------------------------------------------------
 * 路由分层：
 *   /                   产品功能介绍首页（公开）
 *   /login              登录页（公开）
 *   /portal             员工应用门户（需登录）
 *   /profile            个人中心（需登录）
 *   /admin/*            管理后台（需登录 + 管理员），嵌套在 Layout 中
 *
 * beforeEach 守卫：
 *   1. 登录页直接放行；
 *   2. 首次访问时拉取一次 session 并缓存（clearSessionCache 在登录/退出时清空）；
 *   3. 未登录跳转 /login 并通过 redirect 记录原始目标；
 *   4. 非管理员访问 /admin/* 重定向回门户。
 */
import { createRouter, createWebHistory } from 'vue-router';
import { api } from './api';
import { isDesktopShell } from './desktop';

const routes = [
  { path: '/', name: 'home', component: () => import('./views/Home.vue') },
  { path: '/login', name: 'login', component: () => import('./views/Login.vue') },
  { path: '/portal', name: 'portal', component: () => import('./views/Portal.vue'), meta: { auth: true } },
  { path: '/profile', name: 'profile', component: () => import('./views/Profile.vue'), meta: { auth: true } },
  { path: '/change-password', name: 'change-password', component: () => import('./views/ChangePassword.vue'), meta: { auth: true } },
  {
    path: '/admin',
    name: 'admin',
    component: () => import('./views/admin/Layout.vue'),
    meta: { auth: true, admin: true },
    children: [
      { path: '', name: 'admin-dashboard', component: () => import('./views/admin/Dashboard.vue') },
      { path: 'users', name: 'admin-users', component: () => import('./views/admin/Users.vue') },
      { path: 'groups', name: 'admin-groups', component: () => import('./views/admin/Groups.vue') },
      { path: 'roles', name: 'admin-roles', component: () => import('./views/admin/Roles.vue') },
      { path: 'apps', name: 'admin-apps', component: () => import('./views/admin/Apps.vue') },
      { path: 'public-apps', name: 'admin-public-apps', component: () => import('./views/admin/PublicApps.vue') },
      { path: 'categories', name: 'admin-categories', component: () => import('./views/admin/Categories.vue') },
      { path: 'announcements', name: 'admin-announcements', component: () => import('./views/admin/Announcements.vue') },
      { path: 'logs', name: 'admin-logs', component: () => import('./views/admin/Logs.vue') },
      { path: 'policies', name: 'admin-policies', component: () => import('./views/admin/Policies.vue') },
      { path: 'alerts', name: 'admin-alerts', component: () => import('./views/admin/Alerts.vue') },
      { path: 'settings', name: 'admin-settings', component: () => import('./views/admin/Settings.vue') },
    ],
  },
];

const router = createRouter({
  history: createWebHistory(),
  routes,
});

let sessionCache = null;

router.beforeEach(async (to) => {
  // 桌面客户端不展示营销首页：直接进入登录页（浏览器部署仍保留产品介绍首页）
  if (to.path === '/' && isDesktopShell) return { path: '/login' };
  // 首页与登录页公开访问，其余路由统一鉴权
  if (to.path === '/' || to.path === '/login') return true;
  if (!sessionCache) {
    try {
      sessionCache = await api.session();
    } catch {
      sessionCache = { user: null };
    }
  }
  if (!sessionCache.user) {
    return { path: '/login', query: { redirect: to.fullPath } };
  }
  // 首次登录（或密码被管理员重置）未完成改密的账号，强制进入修改初始密码页面
  if (sessionCache.user.mustChangePassword && to.path !== '/change-password') {
    return { path: '/change-password' };
  }
  if (to.meta.admin && !sessionCache.user.isAdmin) return { path: '/portal' };
  return true;
});

export function clearSessionCache() { sessionCache = null; }
export default router;
