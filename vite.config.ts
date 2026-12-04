import { defineConfig } from 'vite';
import path from 'node:path';

export default defineConfig({
  base: './',
  plugins: [{
    name: 'offline-entry',
    apply: 'build',
    transformIndexHtml: {
      order: 'post',
      // 使用普通脚本，让浏览器直接打开本地 index.html。
      handler: (html) => html.replace('<script type="module" crossorigin src=', '<script defer src='),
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
    outDir: 'dist',
    modulePreload: false,
    rollupOptions: { output: { format: 'iife' } },
    sourcemap: false,
  },
});
