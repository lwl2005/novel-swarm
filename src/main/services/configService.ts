import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'fs'
import { join, resolve } from 'path'
import { DEFAULT_APP_CONFIG, type AppConfig, type ProviderConfig } from '@shared/types'
import { getPlatform } from '../platform'

const CONFIG_FILE = 'app-config.json'
const SECRETS_FILE = 'secrets.bin'

function configPath(): string {
  return join(getPlatform().userDataPath(), CONFIG_FILE)
}

function secretsPath(): string {
  return join(getPlatform().userDataPath(), SECRETS_FILE)
}

type SecretMap = Record<string, string>

function ensureUserData(): void {
  const dir = getPlatform().userDataPath()
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
}

function readSecrets(): SecretMap {
  ensureUserData()
  const p = secretsPath()
  if (!existsSync(p)) return {}
  try {
    const buf = readFileSync(p)
    const plat = getPlatform()
    if (!plat.isEncryptionAvailable()) {
      return JSON.parse(buf.toString('utf8')) as SecretMap
    }
    const plain = plat.decryptString(buf)
    return JSON.parse(plain) as SecretMap
  } catch {
    return {}
  }
}

function writeSecrets(map: SecretMap): void {
  ensureUserData()
  const json = JSON.stringify(map)
  const plat = getPlatform()
  if (plat.isEncryptionAvailable()) {
    writeFileSync(secretsPath(), plat.encryptString(json))
  } else {
    // 无系统加密时降级明文；标记 config 以便 UI 警告
    writeFileSync(secretsPath(), json, 'utf8')
    try {
      const cfg = loadRawConfigUnsafe()
      if (!cfg.secretsPlaintextWarned) {
        saveRawConfig({ ...cfg, secretsPlaintextWarned: true })
      }
    } catch {
      /* ignore */
    }
  }
}

/** avoid recursion with ensureUserData during first boot */
function loadRawConfigUnsafe(): AppConfig {
  const p = configPath()
  if (!existsSync(p)) return structuredClone(DEFAULT_APP_CONFIG)
  try {
    const parsed = JSON.parse(readFileSync(p, 'utf8')) as AppConfig
    return { ...DEFAULT_APP_CONFIG, ...parsed }
  } catch {
    return structuredClone(DEFAULT_APP_CONFIG)
  }
}

function stripKeys(cfg: AppConfig): AppConfig {
  return {
    ...cfg,
    providers: cfg.providers.map((p) => ({ ...p, apiKey: p.apiKey ? '***' : '' }))
  }
}

/**
 * 用户已有 providers 优先。
 * 历史：曾在「仅一条 default」时自动补预设供应商；现默认仅空白槽，不再塞预设。
 */
function mergeProviders(user: ProviderConfig[] | undefined): ProviderConfig[] {
  if (!user?.length) return structuredClone(DEFAULT_APP_CONFIG.providers)
  return user
}

function loadRawConfig(): AppConfig {
  ensureUserData()
  const p = configPath()
  if (!existsSync(p)) {
    writeFileSync(p, JSON.stringify(DEFAULT_APP_CONFIG, null, 2), 'utf8')
    return structuredClone(DEFAULT_APP_CONFIG)
  }
  try {
    const parsed = JSON.parse(readFileSync(p, 'utf8')) as AppConfig
    return {
      ...DEFAULT_APP_CONFIG,
      ...parsed,
      providers: mergeProviders(parsed.providers),
      agents: { ...DEFAULT_APP_CONFIG.agents, ...parsed.agents }
    }
  } catch {
    return structuredClone(DEFAULT_APP_CONFIG)
  }
}

function saveRawConfig(cfg: AppConfig): void {
  ensureUserData()
  const toSave: AppConfig = {
    ...cfg,
    providers: cfg.providers.map((p) => ({ ...p, apiKey: '' }))
  }
  writeFileSync(configPath(), JSON.stringify(toSave, null, 2), 'utf8')
}

/** Public API: keys masked for renderer */
export function getConfigMasked(): AppConfig {
  const cfg = loadRawConfig()
  const secrets = readSecrets()
  return {
    ...cfg,
    providers: cfg.providers.map((p) => ({
      ...p,
      apiKey: secrets[p.id] ? '***' : ''
    })),
    webSearchApiKey:
      secrets['webSearchApiKey'] || (cfg.webSearchApiKey && cfg.webSearchApiKey !== '')
        ? '***'
        : ''
  }
}

/** Internal: full config with real api keys */
export function getConfigInternal(): AppConfig {
  const cfg = loadRawConfig()
  const secrets = readSecrets()
  return {
    ...cfg,
    providers: cfg.providers.map((p) => ({
      ...p,
      apiKey: secrets[p.id] ?? ''
    })),
    webSearchApiKey: secrets['webSearchApiKey'] ?? cfg.webSearchApiKey ?? ''
  }
}

export function setConfig(patch: Partial<AppConfig>): AppConfig {
  const current = loadRawConfig()
  const secrets = readSecrets()

  let providers: ProviderConfig[] = current.providers
  if (patch.providers) {
    providers = patch.providers.map((p) => {
      // *** or empty means keep existing secret; only non-empty new key overwrites
      if (p.apiKey && p.apiKey !== '***') {
        secrets[p.id] = p.apiKey
      }
      return { ...p, apiKey: '' }
    })
  }

  if (patch.webSearchApiKey && patch.webSearchApiKey !== '***') {
    secrets['webSearchApiKey'] = patch.webSearchApiKey
  }

  const next: AppConfig = {
    ...current,
    ...patch,
    providers,
    agents: patch.agents ? { ...current.agents, ...patch.agents } : current.agents,
    recentProjects: patch.recentProjects ?? current.recentProjects,
    // 不把明文 key 写入 app-config.json
    webSearchApiKey: ''
  }

  writeSecrets(secrets)
  saveRawConfig(next)
  return getConfigMasked()
}

export function pushRecentProject(path: string): void {
  const cfg = loadRawConfig()
  const recent = [path, ...cfg.recentProjects.filter((p) => p !== path)].slice(0, 12)
  saveRawConfig({ ...cfg, recentProjects: recent })
}

export function removeRecentProject(path: string): void {
  const cfg = loadRawConfig()
  const norm = (p: string) =>
    process.platform === 'win32' ? resolve(p).toLowerCase() : resolve(p)
  const target = norm(path)
  const recent = cfg.recentProjects.filter((p) => norm(p) !== target)
  if (recent.length !== cfg.recentProjects.length) {
    saveRawConfig({ ...cfg, recentProjects: recent })
  }
}

export function getActiveProvider(): ProviderConfig {
  const cfg = getConfigInternal()
  const p = cfg.providers.find((x) => x.id === cfg.activeProviderId) ?? cfg.providers[0]
  if (!p) throw new Error('未配置任何 Provider')
  return p
}

export function getAgentLlmOptions(role: string): {
  provider: ProviderConfig
  model: string
  temperature: number
} {
  const cfg = getConfigInternal()
  const override = cfg.agents[role]
  const provider =
    cfg.providers.find((x) => x.id === (override?.providerId ?? cfg.activeProviderId)) ??
    cfg.providers[0]
  if (!provider) throw new Error('未配置 Provider')
  return {
    provider,
    model: override?.model || provider.defaultModel,
    temperature: override?.temperature ?? 0.5
  }
}

export function isEncryptionAvailable(): boolean {
  return getPlatform().isEncryptionAvailable()
}

export { stripKeys }