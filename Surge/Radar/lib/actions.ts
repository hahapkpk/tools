// 高层动作：刷新基础数据 / 延迟 / 出口 IP / 测速（设置页和 AppIntent 共用）
import { fetch } from 'scripting'
import {
  getOutbound,
  testPolicy,
  type SurgeConfig,
  type OutboundMode,
} from './surge'
import { collectBase, findTestLatency, fetchExitInfo } from './collect'
import {
  loadSettings,
  saveSettings,
  loadKey,
  saveKey,
  loadSnapshot,
  saveSnapshot,
  loadExit,
  saveExit,
  loadSpeed,
  saveSpeed,
  type Snapshot,
  type ExitInfo,
  type SpeedRecord,
} from './store'

export function currentConfig(): SurgeConfig | null {
  const s = loadSettings()
  const key = loadKey()
  if (!key) return null
  return { host: s.host, port: s.port, key }
}

export type VerifyResult = { mode: OutboundMode; host: string; port: string }

/** 保存地址与 Key 并验证（用 /v1/outbound 试连接） */
export async function verifyAndSave(host: string, port: string, key: string): Promise<VerifyResult> {
  const cfg: SurgeConfig = { host: host.trim(), port: port.trim(), key: key.trim() }
  if (!cfg.key) throw new Error('请先填写 Key')
  const r = await getOutbound(cfg, 6)
  if (!r || !r.mode) throw new Error('响应异常')
  saveSettings({ host: cfg.host || '127.0.0.1', port: cfg.port || '6171', group: loadSettings().group })
  // 只有验证通过才保存 Key
  saveKey(cfg.key)
  return { mode: r.mode, host: cfg.host, port: cfg.port }
}

/** 刷新基础快照（不主动拉出口 IP） */
export async function refreshBase(): Promise<Snapshot> {
  const cfg = currentConfig()
  if (!cfg) throw new Error('请先设置 Surge HTTP API Key')
  const prev = loadSnapshot()
  const res = await collectBase(cfg, loadSettings().group, prev)
  saveSnapshot(res.snapshot)
  return res.snapshot
}

/** 出口 IP 超过 maxAge 才重新取；返回当前可用的 ExitInfo */
export async function refreshExit(force = false, maxAge = 30 * 60_000): Promise<ExitInfo | null> {
  const cfg = currentConfig()
  if (!cfg) return null
  const prev = loadExit()
  if (!force && prev?.at && Date.now() - prev.at < maxAge && prev.ip) return prev
  try {
    const info = await fetchExitInfo(cfg, loadSnapshot()?.nodeHash)
    saveExit(info)
    return info
  } catch {
    return prev
  }
}

/** 点击「节点延迟」：对当前选中节点做一次延迟测试 */
export async function refreshLatency(): Promise<number | null> {
  const cfg = currentConfig()
  if (!cfg) throw new Error('未配置')
  const snap = loadSnapshot()
  const node = snap?.node
  if (!node) return null
  // 测不通时 Surge 会回 503（空 body），这里当作「本次没测到」，不清掉上次的值
  let res: any = null
  try { res = await testPolicy(cfg, node) } catch { res = null }
  const ms = findTestLatency(res || undefined, node)
  if (snap && ms !== null) {
    snap.latency = ms
    snap.latencyAt = Date.now()
    saveSnapshot(snap)
  }
  return ms
}

/** 下载测速（经当前网络出口） */
export async function runSpeedTest(bytes = 4 * 1024 * 1024): Promise<SpeedRecord> {
  const url = `https://speed.cloudflare.com/__down?bytes=${Math.max(262144, Math.floor(bytes))}`
  const start = Date.now()
  let res: any
  try {
    res = await fetch(url, { timeout: 25, debugLabel: 'surge radar speed' })
  } catch {
    throw new Error('测速请求失败（网络超时）')
  }
  if (!res.ok) throw new Error('测速请求失败 HTTP ' + res.status)
  const text: string = await res.text()
  const ms = Math.max(1, Date.now() - start)
  const got = text.length
  const mbps = ((got * 8) / ms) * 1000 / 1_000_000
  const rec: SpeedRecord = { mbps: Math.round(mbps * 10) / 10, at: Date.now(), bytes: got, ms }
  saveSpeed(rec)
  return rec
}

export function lastSpeed(): SpeedRecord | null {
  return loadSpeed()
}
