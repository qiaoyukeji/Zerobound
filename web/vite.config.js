import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';

export default defineConfig({
  plugins: [vue()],
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    chunkSizeWarningLimit: 1200,
    rollupOptions: {
      output: {
        // 将稳定不变的第三方库拆为独立 chunk，利于浏览器长期缓存、
        // 降低业务代码更新时的重新下载量（桌面端 WebView 同样受益）
        manualChunks(id) {
          if (!id.includes('node_modules')) return;
          if (id.includes('element-plus') || id.includes('@element-plus')) return 'element-plus';
          if (id.includes('tdesign-vue-next') || id.includes('tdesign-icons-vue-next')) return 'tdesign';
          if (id.includes('@vue') || id.includes('/vue/') || id.includes('vue-router')) return 'vue-vendor';
        },
      },
    },
  },
  server: {
    port: 5173,
    proxy: {
      '/api': 'http://127.0.0.1:8080',
      '/p': 'http://127.0.0.1:8080',
    },
  },
});
