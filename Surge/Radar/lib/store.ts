// 配置与缓存：Key 放 Keychain，其余放 Storage（Scripting 按脚本隔离）
// 注意：Storage / Keychain 是 Scripting 运行时的全局对象，不从 'scripting' 导入
import * as S from 'scripting'
import { DEFAULT_HOST, DEFAULT_PORT } from './surge'

const G: any = globalThis as any
const Storage: any = G.Storage ?? (S as any).Storage
const Keychain: any = G.Keychain ?? (S as any).Keychain

const KEY_SLOT = 'surge.radar.key.v1'
const SETTINGS_KEY = 'surge.radar.settings.v1'
const SNAPSHOT_KEY = 'surge.radar.snapshot.v1'
const EXIT_KEY = 'surge.radar.exit.v1'
const SPEED_KEY = 'surge.radar.speed.v1'
const CHECKS_KEY = 'surge.radar.checks.v1'

export function loadKey(): string {
  try {
    const v = (Keychain as any).get(KEY_SLOT)
    return typeof v === 'string' ? v : ''
  } catch {
    return ''
  }
}

export function saveKey(key: string): boolean {
  try {
    ;(Keychain as any).set(KEY_SLOT, key)
    return true
  } catch {
    return false
  }
}

export function removeKey(): void {
  try {
    const k: any = Keychain as any
    if (typeof k.remove === 'function') k.remove(KEY_SLOT)
    else if (typeof k.delete === 'function') k.delete(KEY_SLOT)
    else k.set(KEY_SLOT, '')
  } catch {
    // ignore
  }
}

export type Settings = { host: string; port: string; group: string }

const DEFAULT_SETTINGS: Settings = { host: DEFAULT_HOST, port: DEFAULT_PORT, group: '' }

export function loadSettings(): Settings {
  const raw = Storage.get<Partial<Settings>>(SETTINGS_KEY)
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_SETTINGS }
  return {
    host: typeof raw.host === 'string' && raw.host.trim() ? raw.host.trim() : DEFAULT_HOST,
    port: typeof raw.port === 'string' && raw.port.trim() ? raw.port.trim() : DEFAULT_PORT,
    group: typeof raw.group === 'string' ? raw.group : '',
  }
}

export function saveSettings(s: Settings): boolean {
  try {
    Storage.set(SETTINGS_KEY, { host: s.host.trim(), port: s.port.trim(), group: s.group })
    return true
  } catch {
    return false
  }
}

export type ConnectorRow = { name: string; down: number; up: number }

export type Snapshot = {
  at: number
  mode?: string
  version?: string
  group?: string
  node?: string
  nodeHash?: string
  latency?: number | null
  latencyAt?: number
  ifaceIn?: number
  ifaceOut?: number
  connectors?: ConnectorRow[]
  memBytes?: number
  active?: number
  dnsCache?: number
  uptime?: number
}

export function loadSnapshot(): Snapshot | null {
  const v = Storage.get<Snapshot>(SNAPSHOT_KEY)
  return v && typeof v === 'object' && typeof v.at === 'number' ? v : null
}

export function saveSnapshot(s: Snapshot): void {
  try {
    Storage.set(SNAPSHOT_KEY, s)
  } catch {
    // ignore
  }
}

export type ExitInfo = {
  ip?: string
  cc?: string
  city?: string
  isp?: string
  asn?: string
  kind?: string
  score?: number | null
  risk?: string
  at?: number
}

export function loadExit(): ExitInfo | null {
  const v = Storage.get<ExitInfo>(EXIT_KEY)
  return v && typeof v === 'object' ? v : null
}

export function saveExit(v: ExitInfo): void {
  try {
    Storage.set(EXIT_KEY, v)
  } catch {
    // ignore
  }
}

export type SpeedRecord = { mbps: number; at: number; bytes?: number; ms?: number }

export function loadSpeed(): SpeedRecord | null {
  const v = Storage.get<SpeedRecord>(SPEED_KEY)
  return v && typeof v === 'object' && typeof v.mbps === 'number' ? v : null
}

export function saveSpeed(v: SpeedRecord): void {
  try {
    Storage.set(SPEED_KEY, v)
  } catch {
    // ignore
  }
}

/** 12 个平台的检测结果缓存，按平台序号存 */
export type CheckRecord = { state: string; cc?: string; reason?: string; when?: number }
export type CheckMap = Record<string, CheckRecord>

export function loadChecks(): CheckMap {
  const v = Storage.get<CheckMap>(CHECKS_KEY)
  return v && typeof v === 'object' ? v : {}
}

export function saveChecks(v: CheckMap): void {
  try {
    Storage.set(CHECKS_KEY, v)
  } catch {
    // ignore
  }
}
