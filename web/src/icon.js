import {
  Monitor, Grid, Document, Folder, Tools, Setting, Link, DataLine,
  PieChart, Reading, HomeFilled, Star, Platform, Collection, Connection,
} from '@element-plus/icons-vue';

// 应用图标：内置图标名（白名单）或图片地址（http/https、站内路径、data:image/*）
const GLYPHS = {
  Monitor, Grid, Document, Folder, Tools, Setting, Link, DataLine,
  PieChart, Reading, HomeFilled, Star, Platform, Collection, Connection,
};

export const ICON_NAMES = Object.keys(GLYPHS);

export function iconKind(icon) {
  const value = String(icon || '').trim();
  if (/^(https?:\/\/|\/|\.\/|data:image\/(png|jpe?g|gif|webp|svg\+xml);)/i.test(value)) return 'image';
  return 'glyph';
}

export function iconComponent(icon) {
  return GLYPHS[String(icon || '')] || Monitor;
}

export function iconUrl(icon) {
  const value = String(icon || '').trim();
  return iconKind(value) === 'image' ? value : '';
}
