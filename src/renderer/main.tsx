/**
 * 手机壳启动：Capacitor 原生环境注入 window.api，再挂载 React。
 * Electron 仍用 preload 注入，不走此分支。
 */
import React from 'react'
import ReactDOM from 'react-dom/client'
import { Capacitor } from '@capacitor/core'
import App from './App'
import './index.css'
import { createMobileApi } from './mobile/api'

async function boot(): Promise<void> {
  if (Capacitor.isNativePlatform()) {
    window.api = await createMobileApi()
    try {
      const { StatusBar, Style } = await import('@capacitor/status-bar')
      await StatusBar.setStyle({ style: Style.Dark })
    } catch {
      /* 非 Android 或插件不可用 */
    }
  }

  if (!window.api) {
    const el = document.getElementById('root')
    if (el) {
      el.innerHTML =
        '<div style="padding:24px;color:#efe9dc;font-family:sans-serif">未检测到 API：请使用 Electron 桌面版或 Capacitor 安装包。</div>'
    }
    return
  }

  ReactDOM.createRoot(document.getElementById('root')!).render(
    <React.StrictMode>
      <App />
    </React.StrictMode>
  )
}

void boot()