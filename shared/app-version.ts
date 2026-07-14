/**
 * 由 scripts/sync-app-version.js 从 android/app/build.gradle 自动生成。
 * 勿手改；改版本请改 build.gradle 的 versionName / versionCode 后重新打包。
 */
export const APP_VERSION_NAME = '0.6.7'
export const APP_VERSION_CODE = 13

/** 界面展示：0.6.3 (8) */
export function formatAppVersion(): string {
  return `${APP_VERSION_NAME} (${APP_VERSION_CODE})`
}

/** 安装包文件名片段：v0.6.3-c8 */
export function apkVersionTag(): string {
  return `v${APP_VERSION_NAME}-c${APP_VERSION_CODE}`
}
