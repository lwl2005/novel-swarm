/**
 * 从 android/app/build.gradle 读取 versionName / versionCode，
 * 写入 shared/app-version.ts，供界面与打包产物文件名使用。
 * 单一真相源：build.gradle；本脚本只同步，不改 gradle。
 */
const fs = require('fs')
const path = require('path')

const root = path.resolve(__dirname, '..')
const gradlePath = path.join(root, 'android', 'app', 'build.gradle')
const outTs = path.join(root, 'shared', 'app-version.ts')

function readGradleVersion() {
  if (!fs.existsSync(gradlePath)) {
    return { versionName: '0.0.0', versionCode: 0 }
  }
  const text = fs.readFileSync(gradlePath, 'utf8')
  const nameM = text.match(/versionName\s+"([^"]+)"/)
  const codeM = text.match(/versionCode\s+(\d+)/)
  return {
    versionName: nameM ? nameM[1] : '0.0.0',
    versionCode: codeM ? Number(codeM[1]) : 0
  }
}

function main() {
  const { versionName, versionCode } = readGradleVersion()
  const body = `/**
 * 由 scripts/sync-app-version.js 从 android/app/build.gradle 自动生成。
 * 勿手改；改版本请改 build.gradle 的 versionName / versionCode 后重新打包。
 */
export const APP_VERSION_NAME = '${versionName}'
export const APP_VERSION_CODE = ${versionCode}

/** 界面展示：0.6.3 (8) */
export function formatAppVersion(): string {
  return \`\${APP_VERSION_NAME} (\${APP_VERSION_CODE})\`
}

/** 安装包文件名片段：v0.6.3-c8 */
export function apkVersionTag(): string {
  return \`v\${APP_VERSION_NAME}-c\${APP_VERSION_CODE}\`
}
`
  fs.mkdirSync(path.dirname(outTs), { recursive: true })
  fs.writeFileSync(outTs, body, 'utf8')
  console.log(`[sync-app-version] ${versionName} / code ${versionCode} → shared/app-version.ts`)
}

main()