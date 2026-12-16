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
import './theme.css';
import './tdesign.css';
import './styles.css';

// 尽早应用主题，避免首屏闪烁
initTheme();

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

app.use(ElementPlus);
app.use(router);
app.mount('#app');
