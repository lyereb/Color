import { defineConfig } from 'vite';
import path from 'node:path';

export default defineConfig(({ mode }) => ({
  base: './',
  plugins: [{
    name: 'offline-entry',
    apply: 'build',
    transformIndexHtml: {
      order: 'post',
      // 使用普通脚本，让浏览器直接打开本地 index.html。
      handler: (html) => {
        const entry = html.replace('<script type="module" crossorigin src=', '<script defer src=');
        if (mode !== 'release') return entry;
        return {
          html: entry,
          tags: [{
            tag: 'script',
            attrs: { async: true, src: 'https://h5-app.whackgroup.com/games/baidu.total.js' },
            injectTo: 'body',
          }],
        };
      },
    },
  }],
  resolve: {
    alias: {
      '@shared': path.resolve(__dirname, 'shared'),
    },
  },
  server: {
    port: 5173,
    host: true,
  },
  build: {
    outDir: mode === 'release' ? 'dist-release' : 'dist',
    modulePreload: false,
    rollupOptions: { output: { format: 'iife' } },
    sourcemap: false,
  },
}));
