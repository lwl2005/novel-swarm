import type { CapacitorConfig } from '@capacitor/cli'

const config: CapacitorConfig = {
  appId: 'com.xxs.novelagent',
  appName: '小说台',
  // electron-vite 构建后的 renderer 静态资源
  webDir: 'out/renderer',
  server: {
    androidScheme: 'https'
  },
  android: {
    allowMixedContent: true
  },
  plugins: {
    // 原生层发请求，绕过 WebView CORS（桌面 Electron 主进程同理不受 CORS 限制）
    CapacitorHttp: {
      enabled: true
    },
    Keyboard: {
      resize: 'body'
    }
  }
}

export default config