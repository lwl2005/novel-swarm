import { resolve } from 'path'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

/**
 * 仅打 renderer 静态资源，供 Capacitor Android 使用。
 * 与 electron-vite 的 renderer 配置对齐（alias / React）。
 */
export default defineConfig({
  root: resolve('src/renderer'),
  base: './',
  publicDir: false,
  plugins: [react()],
  resolve: {
    alias: {
      '@renderer': resolve('src/renderer'),
      '@shared': resolve('shared')
    }
  },
  build: {
    outDir: resolve('out/renderer'),
    emptyOutDir: true,
    sourcemap: false,
    target: 'es2022',
    rollupOptions: {
      input: resolve('src/renderer/index.html')
    }
  },
  server: {
    port: 5173,
    strictPort: true
  }
})