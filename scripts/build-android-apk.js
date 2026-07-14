/**
 * 组装 Android debug APK，复制到 release/，文件名带版本号。
 * 依赖：ANDROID_HOME 或 %LOCALAPPDATA%\\Android\\Sdk、JDK 17+。
 */
const { spawnSync } = require('child_process')
const fs = require('fs')
const path = require('path')

const root = path.resolve(__dirname, '..')
const androidDir = path.join(root, 'android')
const isDebug = process.argv.includes('--debug')
const task = isDebug ? 'assembleDebug' : 'assembleDebug' // 侧载先出 debug，免签名 keystore

function findSdk() {
  if (process.env.ANDROID_HOME && fs.existsSync(process.env.ANDROID_HOME)) {
    return process.env.ANDROID_HOME
  }
  if (process.env.ANDROID_SDK_ROOT && fs.existsSync(process.env.ANDROID_SDK_ROOT)) {
    return process.env.ANDROID_SDK_ROOT
  }
  const local = path.join(process.env.LOCALAPPDATA || '', 'Android', 'Sdk')
  if (fs.existsSync(local)) return local
  return null
}

function javaMajor(javaHome) {
  try {
    const r = spawnSync(path.join(javaHome, 'bin', 'java.exe'), ['-version'], {
      encoding: 'utf8'
    })
    const text = `${r.stderr || ''}\n${r.stdout || ''}`
    const m = text.match(/version "(\d+)/i)
    return m ? Number(m[1]) : 0
  } catch {
    return 0
  }
}

function findJavaHome() {
  // AGP 8.13 / Capacitor 8 编译插件需要 Java 21 toolchain
  // 注意：用户环境可能仍是 JAVA_HOME=17，不能盲目采用
  const candidates = []
  const pushIf = (p) => {
    if (p && fs.existsSync(path.join(p, 'bin', 'java.exe'))) candidates.push(p)
  }

  pushIf(process.env.JAVA_HOME)
  pushIf('C:\\Program Files\\Microsoft\\jdk-21.0.7.6-hotspot')
  pushIf('C:\\Program Files\\Eclipse Adoptium\\jdk-21')
  pushIf('C:\\Program Files\\Microsoft\\jdk-17.0.13.11-hotspot')
  pushIf('C:\\Program Files\\Eclipse Adoptium\\jdk-17.0.19.10-hotspot')

  for (const base of [
    'C:\\Program Files\\Microsoft',
    'C:\\Program Files\\Eclipse Adoptium'
  ]) {
    if (!fs.existsSync(base)) continue
    for (const n of fs.readdirSync(base)) {
      if (!/^jdk-/i.test(n)) continue
      pushIf(path.join(base, n))
    }
  }

  // 优先 21+，再退回 17
  const scored = candidates
    .map((home) => ({ home, major: javaMajor(home) }))
    .filter((x) => x.major > 0)
    .sort((a, b) => b.major - a.major || b.home.localeCompare(a.home))

  const j21 = scored.find((x) => x.major >= 21)
  if (j21) return j21.home
  return scored[0]?.home || null
}

function readGradleVersion() {
  const gradlePath = path.join(androidDir, 'app', 'build.gradle')
  const text = fs.readFileSync(gradlePath, 'utf8')
  const nameM = text.match(/versionName\s+"([^"]+)"/)
  const codeM = text.match(/versionCode\s+(\d+)/)
  return {
    versionName: nameM ? nameM[1] : '0.0.0',
    versionCode: codeM ? Number(codeM[1]) : 0
  }
}

function main() {
  if (!fs.existsSync(androidDir)) {
    console.error('缺少 android/ 工程。请先执行: npm run mobile:add')
    process.exit(1)
  }

  // 同步 UI 用版本文件（若此前未跑 sync）
  try {
    require('./sync-app-version.js')
  } catch {
    spawnSync(process.execPath, [path.join(__dirname, 'sync-app-version.js')], {
      cwd: root,
      stdio: 'inherit'
    })
  }

  const sdk = findSdk()
  if (!sdk) {
    console.error('未找到 Android SDK。请安装 SDK 或设置 ANDROID_HOME。')
    process.exit(1)
  }

  const javaHome = findJavaHome()
  const env = {
    ...process.env,
    ANDROID_HOME: sdk,
    ANDROID_SDK_ROOT: sdk,
    ...(javaHome
      ? {
          JAVA_HOME: javaHome,
          PATH: `${path.join(javaHome, 'bin')};${process.env.PATH || ''}`
        }
      : {})
  }

  const localProps = path.join(androidDir, 'local.properties')
  const sdkProp = `sdk.dir=${sdk.replace(/\\/g, '\\\\')}\n`
  fs.writeFileSync(localProps, sdkProp, 'utf8')
  console.log('SDK:', sdk)
  if (javaHome) console.log('JAVA_HOME:', javaHome)

  const { versionName, versionCode } = readGradleVersion()
  console.log(`版本: ${versionName} (versionCode ${versionCode})`)

  const isWin = process.platform === 'win32'
  const gradlew = path.join(androidDir, isWin ? 'gradlew.bat' : 'gradlew')
  if (!fs.existsSync(gradlew)) {
    console.error('未找到 gradlew，请确认 cap add android 成功')
    process.exit(1)
  }

  console.log('Gradle:', task)
  const r = spawnSync(gradlew, [task, '--stacktrace'], {
    cwd: androidDir,
    env,
    stdio: 'inherit',
    shell: isWin
  })
  if (r.status !== 0) {
    console.error('Gradle 构建失败')
    process.exit(r.status || 1)
  }

  const apkSrc = path.join(
    androidDir,
    'app',
    'build',
    'outputs',
    'apk',
    'debug',
    'app-debug.apk'
  )
  if (!fs.existsSync(apkSrc)) {
    console.error('未找到 APK:', apkSrc)
    process.exit(1)
  }

  const outDir = path.join(root, 'release')
  fs.mkdirSync(outDir, { recursive: true })

  // 带版本号：一眼看出是否新包
  const versionedName = `小说台-v${versionName}-c${versionCode}.apk`
  const versionedApk = path.join(outDir, versionedName)
  // 固定名：始终是「最新一次」产物，方便旧文档引用
  const latestApk = path.join(outDir, '小说台-android-debug.apk')

  fs.copyFileSync(apkSrc, versionedApk)
  fs.copyFileSync(apkSrc, latestApk)

  const sizeMb = (fs.statSync(versionedApk).size / 1024 / 1024).toFixed(2)
  const builtAt = new Date().toISOString().replace('T', ' ').slice(0, 19)

  const versionTxt = [
    `小说台 Android`,
    `versionName: ${versionName}`,
    `versionCode: ${versionCode}`,
    `builtAt: ${builtAt}`,
    `apk: ${versionedName}`,
    `alias: 小说台-android-debug.apk（与上者同一包）`,
    `安装：覆盖安装，勿卸载`
  ].join('\n')
  fs.writeFileSync(path.join(outDir, 'VERSION.txt'), versionTxt + '\n', 'utf8')

  console.log('')
  console.log('=== 安装包已生成 ===')
  console.log(`版本: ${versionName} (code ${versionCode})`)
  console.log(versionedApk)
  console.log(latestApk)
  console.log(`大小: ${sizeMb} MB`)
  console.log('手机：允许安装未知应用 → 传 APK 安装（看文件名里的版本号）')
}

main()