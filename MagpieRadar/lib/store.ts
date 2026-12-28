// 配置与缓存：Key 放 Keychain，其余放 Storage（Scripting 按脚本隔离）
// 注意：Storage / Keychain 是 Scripting 运行时的全局对象，不从 'scripting' 导入
import * as S from 'scripting'
import { DEFAULT_HOST, DEFAULT_PORT, type QuotaSnapshot } from './quota'

const G: any = globalThis as any
const Storage: any = G.Storage ?? (S as any).Storage
const Keychain: any = G.Keychain ?? (S as any).Keychain

const KEY_SLOT = 'magpie.radar.key.v1'
const SETTINGS_KEY = 'magpie.radar.settings.v1'
const SNAPSHOT_KEY = 'magpie.radar.snapshot.v1'

export function loadKey(): string {
  try {
    const v = Keychain?.get(KEY_SLOT)
    return typeof v === 'string' ? v : ''
  } catch {
    return ''
  }
}

export function saveKey(key: string): boolean {
  try {
    Keychain.set(KEY_SLOT, key)
    return true
  } catch {
    return false
  }
}

export type Settings = { host: string; port: string }
export const DEFAULT_SETTINGS: Settings = { host: DEFAULT_HOST, port: DEFAULT_PORT }

export function loadSettings(): Settings {
  const raw = Storage?.get(SETTINGS_KEY)
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_SETTINGS }
  return {
    host: typeof raw.host === 'string' && raw.host.trim() ? raw.host.trim() : DEFAULT_HOST,
    port: typeof raw.port === 'string' && raw.port.trim() ? raw.port.trim() : DEFAULT_PORT,
  }
}

export function saveSettings(s: Settings): boolean {
  try {
    Storage.set(SETTINGS_KEY, { host: String(s.host || DEFAULT_HOST).trim(), port: String(s.port || DEFAULT_PORT).trim() })
    return true
  } catch {
    return false
  }
}

export function loadSnapshot(): QuotaSnapshot | null {
  const v = Storage?.get(SNAPSHOT_KEY)
  if (v && typeof v === 'object' && typeof v.at === 'number' && Array.isArray(v.providers)) return v as QuotaSnapshot
  return null
}

export function saveSnapshot(s: QuotaSnapshot): void {
  try { Storage.set(SNAPSHOT_KEY, s) } catch { /* ignore */ }
}
