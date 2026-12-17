/**
 * 应用入口
 * ------------------------------------------------------------------
 * UI 组件库策略：Element Plus 与 TDesign 双库并存，渐进迁移。
 *   - Element Plus：承载既有、已通过测试的管理后台复杂页面（表格 / 表单 / 弹窗）；
 *   - TDesign：用于登录页与新增/改造页面，逐步替换，统一到 TDesign 设计语言。
 * 两者通过 tdesign.css 中的设计令牌桥接层对齐品牌色、圆角与明暗主题，视觉保持一致。
 */
import { createApp } from 'vue';
import ElementPlus from 'element-plus';
import 'element-plus/dist/index.css';
import 'element-plus/theme-chalk/dark/css-vars.css';
import * as ElementPlusIconsVue from '@element-plus/icons-vue';

import {
  Button, Form, FormItem, Input, InputNumber, Checkbox, Radio, RadioGroup,
  Select, Option, Switch, Tag, Tooltip, Alert, Card, Dialog, Divider,
  Tabs, TabPanel, Table, Pagination, DatePicker, Descriptions, DescriptionsItem,
  Dropdown, DropdownItem, Empty, Loading, Space, Progress, Popconfirm, Slider,
  MessagePlugin, NotifyPlugin,
} from 'tdesign-vue-next';
import 'tdesign-vue-next/es/style/index.css';
import * as TDesignIconsVue from 'tdesign-icons-vue-next';

// 按需注册常用 TDesign 组件（组件自带 T 前缀 name，如 TButton / TForm）
const TDesignComponents = {
  Button, Form, FormItem, Input, InputNumber, Checkbox, Radio, RadioGroup,
  Select, Option, Switch, Tag, Tooltip, Alert, Card, Dialog, Divider,
  Tabs, TabPanel, Table, Pagination, DatePicker, Descriptions, DescriptionsItem,
  Dropdown, DropdownItem, Empty, Loading, Space, Progress, Popconfirm, Slider,
};

import App from './App.vue';
import router from './router';
import { initTheme } from './theme';
import { isDesktopShell } from './desktop';
import './theme.css';
import './tdesign.css';
import './styles.css';

// 尽早应用主题，避免首屏闪烁
initTheme();
// 桌面客户端：为标题栏预留顶部空间（TitleBar 为 fixed 定位）
if (isDesktopShell) document.documentElement.classList.add('tauri-shell');

const app = createApp(App);

// 注册 Element Plus 图标（保持历史页面可用）
for (const [key, component] of Object.entries(ElementPlusIconsVue)) {
  app.component(key, component);
}
// 注册 TDesign 图标：以 T 前缀暴露，避免与 Element Plus 图标重名
for (const [key, component] of Object.entries(TDesignIconsVue)) {
  app.component(`T${key}`, component);
}

// 注册按需 TDesign 组件
for (const comp of Object.values(TDesignComponents)) {
  if (comp?.name) app.component(comp.name, comp);
}
// 全局挂载通知 API，便于任意页面通过 this.$message / inject 使用
app.config.globalProperties.$tdMessage = MessagePlugin;
app.config.globalProperties.$tdNotify = NotifyPlugin;

// 全局渲染错误只记录，避免整页无提示；首屏挂载异常由 index.html 的看门狗兜底提示
app.config.errorHandler = (err, _instance, info) => {
  console.error('[zt] 渲染错误:', info, err);
};

// 路由懒加载 chunk 失败（如端口热切换/后端重启中断资源请求）时自动刷新一次，
// 防止 <router-view> 无内容导致白屏；10 秒内不重复刷新，避免死循环。
router.onError((error) => {
  const msg = String((error && error.message) || error || '');
  if (/Failed to fetch dynamically imported module|Importing a module script failed|Loading chunk|ChunkLoadError/i.test(msg)) {
    const KEY = 'zt.chunk.retry.at';
    let last = 0;
    try { last = parseInt(sessionStorage.getItem(KEY) || '0', 10) || 0; } catch { /* ignore */ }
    if (Date.now() - last > 10000) {
      try { sessionStorage.setItem(KEY, String(Date.now())); } catch { /* ignore */ }
      location.reload();
    }
  }
});

app.use(ElementPlus);
app.use(router);

// 挂载应用；成功后移除首屏加载骨架（避免 Vue 未清空容器时残留）
try {
  app.mount('#app');
  const boot = document.getElementById('zt-boot');
  if (boot) boot.remove();
} catch (err) {
  window.__ztBootError = String((err && err.message) || err || '未知错误');
  const boot = document.getElementById('zt-boot');
  const tip = document.getElementById('zt-boot-tip');
  if (boot) boot.className = (boot.className ? boot.className + ' ' : '') + 'is-error';
  if (tip) tip.textContent = '应用初始化失败，请点击「重新加载」重试。';
  console.error('[zt] 应用挂载失败:', err);
}
