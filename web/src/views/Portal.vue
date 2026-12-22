<template>
  <div class="portal-page">
    <header class="topbar">
      <div class="brand">
        <BrandLogo variant="mark" />
        <span class="brand-text">
          <span class="brand-name" :title="brandName">{{ brandName }}</span>
          <span class="brand-sub">{{ PRODUCT_NAME_EN }} · {{ BRAND_SLOGAN }}</span>
        </span>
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
      <h1 class="portal-title">{{ portalTitleText }}</h1>
      <p class="portal-subtitle">{{ portalSubtitleText }}</p>

      <!-- ========== 分区一：通知公告 ========== -->
      <section class="portal-section notice-section" :aria-label="noticeTitleText">
        <div class="section-head">
          <span class="section-head__bar"></span>
          <span class="section-head__icon">公</span>
          <h2>{{ noticeTitleText }}</h2>
          <span class="section-head__count">{{ notices.length }} 条</span>
        </div>

        <div v-if="notices.length" class="notice-list">
          <article
            v-for="n in notices"
            :key="n.id"
            class="notice-item"
            :class="{ 'notice-item--pinned': n.pinned }"
          >
            <div class="notice-item__line">
              <span v-if="n.pinned" class="pin-badge">置顶</span>
              <span v-else class="notice-item__tag">公告</span>
              <b class="notice-item__title">{{ n.title }}</b>
              <time class="notice-item__time">{{ fmtDate(n.created_at) }}</time>
            </div>
            <!-- 正文支持管理员发布的富文本（受控白名单标签），已做 sanitize -->
            <div class="notice-item__body" v-html="n.safeContent"></div>
          </article>
        </div>
        <div v-else class="section-empty">暂无通知公告</div>
      </section>

      <!-- 分区分隔线：公告区与应用区明确分界 -->
      <div class="section-divider" role="separator"><span>以下为已授权应用</span></div>

      <!-- ========== 分区二：内网应用（按分类分组）========== -->
      <section class="portal-section app-section" :aria-label="appsTitleText">
        <div class="section-head">
          <span class="section-head__bar section-head__bar--apps"></span>
          <span class="section-head__icon section-head__icon--apps">应</span>
          <h2>{{ appsTitleText }}</h2>
          <span class="section-head__count">{{ apps.length }} 个</span>
        </div>

        <!-- 骨架屏：加载态有呼吸感，避免布局跳动 -->
        <div v-if="loading" class="app-grid" aria-busy="true">
          <div v-for="n in 6" :key="n" class="skeleton-card">
            <div class="sk sk-icon"></div>
            <div class="sk sk-line w60"></div>
            <div class="sk sk-line w90"></div>
            <div class="sk sk-line w40"></div>
          </div>
        </div>

        <template v-else>
          <!-- 按分类分组渲染；每个分类一个小标题 -->
          <div v-for="group in groupedApps" :key="group.id" class="app-group">
            <div class="app-group__head">
              <h3>{{ group.name }}</h3>
              <span class="app-group__count">{{ group.apps.length }}</span>
            </div>
            <div class="app-grid">
              <div
                v-for="app in group.apps"
                :key="app.id"
                class="app-card"
                :class="{ 'app-card--public': app.appType === 'public' }"
                role="button"
                tabindex="0"
                @click="openApp(app)"
                @keydown.enter="openApp(app)"
                @keydown.space.prevent="openApp(app)"
              >
                <span v-if="app.appType === 'public'" class="public-badge">公网直达</span>
                <div class="icon">
                  <img v-if="iconKind(app.icon) === 'image'" :src="iconUrl(app.icon)" :alt="app.name"
                    @error="app.icon = ''" />
                  <el-icon v-else><component :is="iconComponent(app.icon)" /></el-icon>
                </div>
                <h3>{{ app.name }}</h3>
                <p>{{ app.description || '暂无应用描述' }}</p>
                <div class="open">{{ app.appType === 'public' ? '访问网站' : '打开应用' }} <el-icon><Right /></el-icon></div>
              </div>
            </div>
          </div>

          <el-empty v-if="!apps.length" description="暂无授权应用，请联系管理员开通权限" />
        </template>
      </section>
    </main>

    <AppFooter :note="footerNote" />
  </div>
</template>

<script setup>
/**
 * 员工应用门户
 * - 分区一：通知公告（来自后台「公告管理」，置顶优先，正文支持受控富文本）。
 * - 分区二：内网应用（角色继承 + 用户直连授权双通道），按后台定义的分类分组展示。
 * - 顶栏右侧展示登录用户姓名/账号，点击可进入个人中心。
 */
import { ref, reactive, computed, onMounted } from 'vue';
import { useRouter } from 'vue-router';
import { ElMessage } from 'element-plus';
import ThemeSwitcher from '../components/ThemeSwitcher.vue';
import { api } from '../api';
import { iconKind, iconUrl, iconComponent } from '../icon';
import { clearSessionCache } from '../router';
import { openAppUrl, openExternalUrl } from '../desktop';
import BrandLogo from '../components/BrandLogo.vue';
import AppFooter from '../components/AppFooter.vue';
import { PRODUCT_NAME_EN, BRAND_SLOGAN } from '../version';

const router = useRouter();
const apps = ref([]);
const categories = ref([]);
const user = ref(null);
const loading = ref(true);
const notices = ref([]);
const siteName = ref('零界零信任WebVPN');

// 门户文案（后台「系统设置 → 门户文案」可配置；留空回退默认文案）
const portalCopy = reactive({
  brand: '', title: '', subtitle: '', noticeTitle: '', appsTitle: '', footerText: '',
});
const PORTAL_DEFAULT_SUBTITLE = '您可访问以下已授权的内网与公网应用，点击卡片打开';
const brandName = computed(() => portalCopy.brand.trim() || siteName.value);
const portalTitleText = computed(() => portalCopy.title.trim() || '应用门户');
const portalSubtitleText = computed(() => portalCopy.subtitle.trim() || PORTAL_DEFAULT_SUBTITLE);
const noticeTitleText = computed(() => portalCopy.noticeTitle.trim() || '通知公告');
const appsTitleText = computed(() => portalCopy.appsTitle.trim() || '应用中心');
const footerNote = computed(() => portalCopy.footerText.trim());

const displayName = computed(() => user.value?.realName || user.value?.username || '用户');
const initial = computed(() => displayName.value.slice(0, 1).toUpperCase());

/** 富文本白名单清洗：仅保留安全的基础排版标签与属性，防止存储型 XSS */
function sanitizeHtml(html) {
  const raw = String(html || '');
  if (typeof document === 'undefined') return escapeText(raw);
  const box = document.createElement('div');
  box.innerHTML = raw;
  const allowTags = new Set(['P', 'BR', 'B', 'STRONG', 'I', 'EM', 'U', 'UL', 'OL', 'LI', 'DIV', 'SPAN']);
  const walk = (node) => {
    for (const child of Array.from(node.children || [])) {
      if (!allowTags.has(child.tagName)) {
        child.replaceWith(document.createTextNode(child.textContent || ''));
        continue;
      }
      for (const attr of Array.from(child.attributes || [])) child.removeAttribute(attr.name);
      walk(child);
    }
  };
  walk(box);
  return box.innerHTML;
}
function escapeText(s) {
  return String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
}

function fmtDate(ts) {
  if (!ts) return '';
  const d = new Date(Number(ts) * 1000);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** 兼容：若未来 session 未下发 announcements，回退解析旧 notice_items */
function parseLegacyNotices(settings) {
  if (!settings?.noticeEnabled) return [];
  return String(settings.noticeItems || '')
    .split(/\r?\n/).map((line) => line.trim()).filter(Boolean).slice(0, 20)
    .map((line, i) => {
      const at = line.indexOf('|');
      const title = at > 0 ? line.slice(0, at).trim() : '公告';
      const text = at > 0 ? line.slice(at + 1).trim() : line;
      return { id: 'legacy-' + i, title, content: text, pinned: 0, created_at: 0 };
    });
}

/** 公告列表：置顶优先（后端已排序），正文清洗后用于 v-html
 *  注意：以 announcements 数组为准（即使为空也代表管理员已删除全部公告），
 *  仅当接口未下发 announcements 字段时才兼容旧版 notice_items 文本配置。 */
function buildNotices(session) {
  const raw = session?.announcements;
  const list = Array.isArray(raw)
    ? raw
    : parseLegacyNotices(session?.settings);
  return list.map((n) => ({ ...n, safeContent: sanitizeHtml(n.content || n.text || '') }));
}

/** 应用按分类分组：先按后台分类顺序，再放"其他应用"（未分类） */
const groupedApps = computed(() => {
  const groups = [];
  const byCat = new Map();
  for (const app of apps.value) {
    const id = app.categoryId || 0;
    if (!byCat.has(id)) byCat.set(id, []);
    byCat.get(id).push(app);
  }
  for (const c of categories.value) {
    if (byCat.has(c.id)) {
      groups.push({ id: c.id, name: c.name, apps: byCat.get(c.id) });
      byCat.delete(c.id);
    }
  }
  // 未分类 或 分类已删除的应用
  const other = [];
  for (const [id, list] of byCat.entries()) if (id !== 0) other.push(...list);
  if (byCat.has(0)) other.unshift(...byCat.get(0));
  if (other.length) groups.push({ id: 'other', name: '其他应用', apps: other });
  return groups;
});

async function load() {
  try {
    const [a, s] = await Promise.all([api.myApps(), api.session()]);
    apps.value = a.apps || [];
    categories.value = a.categories || [];
    user.value = s.user;
    if (s.settings?.siteName) siteName.value = s.settings.siteName;
    const st = s.settings || {};
    portalCopy.brand = st.portalBrandName || '';
    portalCopy.title = st.portalTitle || '';
    portalCopy.subtitle = st.portalSubtitle || '';
    portalCopy.noticeTitle = st.portalNoticeTitle || '';
    portalCopy.appsTitle = st.portalAppsTitle || '';
    portalCopy.footerText = st.portalFooterText || '';
    notices.value = buildNotices(s);
  } catch { /* 已由拦截器处理 */ } finally {
    loading.value = false;
  }
}

async function openApp(app) {
  try {
    // 公网应用不经过网关，直接在新标签页 / 系统浏览器打开登记地址
    if (app.appType === 'public' || app.publicUrl) {
      await openExternalUrl(app.publicUrl);
      return;
    }
    // 内网应用：桌面端独立 WebView 窗口打开 /p/:id/；浏览器端新标签页打开
    await openAppUrl(app.id, app.name);
  } catch (err) {
    ElMessage.error(err?.message || '打开应用失败，请稍后重试');
  }
}

async function logout() {
  await api.logout();
  clearSessionCache();
  router.replace('/login');
}

onMounted(load);
</script>

<style scoped>
.portal-page { min-height: 100%; display: flex; flex-direction: column; background: var(--bg-app); }
.portal-page .portal-main { flex: 1 1 auto; width: 100%; }
.brand-name { font-size: 13.5px; font-weight: 650; white-space: nowrap; max-width: 46vw; overflow: hidden; text-overflow: ellipsis; }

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

/* ===== 分区通用样式：公告区与应用区明确分界 ===== */
.portal-section {
  background: var(--bg-surface); border: 1px solid var(--border);
  border-radius: var(--radius-md); box-shadow: var(--shadow-1);
  padding: 18px 22px 20px; margin-bottom: 22px;
}
.section-head { display: flex; align-items: center; gap: 10px; margin-bottom: 14px; }
.section-head__bar { width: 4px; height: 18px; border-radius: 2px; background: var(--brand-500); }
.section-head__bar--apps { background: #2f8f83; }
.section-head__icon {
  width: 24px; height: 24px; border-radius: 6px; display: grid; place-items: center;
  background: var(--brand-500); color: #fff; font-size: 12px; font-weight: 700;
}
.section-head__icon--apps { background: #2f8f83; }
.section-head h2 { font-size: 16px; margin: 0; color: var(--text-primary); }
.section-head__count { margin-left: auto; font-size: 12px; color: var(--text-tertiary); }
.section-empty { color: var(--text-tertiary); font-size: 13px; padding: 8px 0; }

/* 公告区：淡色底突出"公告"属性，与应用卡片形成对比 */
.notice-section { border-left: 3px solid var(--brand-500); }
.notice-list { display: flex; flex-direction: column; gap: 8px; }
.notice-item {
  padding: 10px 14px; border: 1px solid var(--border-subtle);
  border-radius: var(--radius-sm, 8px); background: var(--bg-surface-2, var(--bg-page, transparent));
}
.notice-item--pinned { background: rgba(74, 109, 196, .07); border-color: rgba(74, 109, 196, .28); }
.notice-item__line { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
.pin-badge {
  flex: none; font-size: 10px; padding: 2px 7px; border-radius: 4px;
  background: #d97706; color: #fff; font-weight: 600;
}
.notice-item__tag {
  flex: none; font-size: 10px; padding: 2px 6px; border-radius: 4px;
  background: var(--brand-50); color: var(--brand-600); font-weight: 600;
}
.notice-item__title { color: var(--text-primary); font-size: 14px; }
.notice-item__time { margin-left: auto; font-size: 11px; color: var(--text-tertiary); }
.notice-item__body { margin-top: 6px; font-size: 13px; line-height: 1.7; color: var(--text-secondary); }
.notice-item__body :deep(p) { margin: 0 0 4px; }
.notice-item__body :deep(ul), .notice-item__body :deep(ol) { margin: 4px 0; padding-left: 20px; }

/* 分区分隔线 */
.section-divider {
  display: flex; align-items: center; gap: 12px; margin: 4px 0 22px;
  color: var(--text-tertiary); font-size: 12px;
}
.section-divider::before, .section-divider::after {
  content: ''; flex: 1; height: 1px; background: var(--border);
}

/* 应用分组 */
.app-group { margin-bottom: 22px; }
.app-group:last-child { margin-bottom: 0; }
.app-group__head { display: flex; align-items: center; gap: 8px; margin-bottom: 12px; }
.app-group__head h3 { font-size: 14px; margin: 0; color: var(--text-primary); }
.app-group__count {
  font-size: 11px; color: var(--text-tertiary);
  background: var(--bg-surface-2, transparent); border-radius: 999px; padding: 1px 8px;
}

/* 公网直达标识：与内网代理应用区分，位于卡片右上角 */
.public-badge {
  position: absolute; top: 12px; right: 12px; padding: 1px 7px; border-radius: 999px;
  font-size: 10px; line-height: 18px; font-weight: 600;
  color: #166534; background: #dcfce7; border: 1px solid #bbf7d0;
}
/* 复用主题中的应用卡片样式（theme.css 定义 .app-grid/.app-card 等） */
@media (max-width: 760px) {
  .brand-category, .brand-divider, .user-name { display: none; }
  .portal-page .brand-sub { display: none; }
  .portal-section { padding: 14px; }
}
</style>
