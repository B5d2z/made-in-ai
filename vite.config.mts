import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { i18nVitePlugin } from './tools/i18n-plugin.mjs';

export default defineConfig({
  base: './',
  plugins: [i18nVitePlugin(), react()],
  build: {
    outDir: 'dist/renderer',
    emptyOutDir: true,
    target: 'chrome120',
    sourcemap: false,
    chunkSizeWarningLimit: 700,
  },
  server: {
    host: '127.0.0.1',
    port: 5173,
    strictPort: true,
  },
});
