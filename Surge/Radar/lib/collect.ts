// 从 Surge HTTP API 采集小组件需要的数据
import {
  getOutbound,
  getPolicyGroups,
  getGroupSelection,
  getTraffic,
  getBenchmarks,
  getGroupTestResults,
  getMetrics,
  getGeoip,
  cachedLatency,
  baseUrl,
  type SurgeConfig,
  type PolicyGroups,
  type TrafficSnapshot,
  type Benchmark,
  type GroupTestResult,
  type SurgeMetrics,
} from './surge'
import type { Snapshot, ConnectorRow, ExitInfo } from './store'
import { fetch as request } from 'scripting'

type Settled<T> = { ok: true; value: T } | { ok: false }

function settle<T>(p: Promise<T>): Promise<Settled<T>> {
  return p.then(
    (value) => ({ ok: true as const, value }),
    () => ({ ok: false as const })
  )
}

/** 选一个主策略组：优先用户配置，其次名字像出口选择的，最后第一个 */
export function pickGroupNames(groups: PolicyGroups | undefined | null): string[] {
  return Object.keys(groups || {}).filter((k) => Array.isArray((groups as any)[k]))
}

export function pickDefaultGroup(groups: PolicyGroups | undefined | null, preferred?: string): string {
  const names = pickGroupNames(groups)
  if (preferred && names.includes(preferred)) return preferred
  const heur = names.find((n) => /节点|选择|手动|代理|Proxy|proxy|Select|select/.test(n))
  return heur || names[0] || ''
}

export function summarizeTraffic(t: TrafficSnapshot | undefined | null): {
  inBytes: number
  outBytes: number
  connectors: ConnectorRow[]
} {
  const iface = Object.values(t?.interface || {})
  const conn = Object.values(t?.connector || {})
  const source = iface.length ? iface : conn
  let inBytes = 0
  let outBytes = 0
  for (const e of source) {
    if (!e) continue
    inBytes += Number(e.in) > 0 ? Number(e.in) : 0
    outBytes += Number(e.out) > 0 ? Number(e.out) : 0
  }
  const connectors: ConnectorRow[] = Object.entries(t?.connector || {})
    .map(([name, e]) => ({
      name,
      down: Number(e?.in) > 0 ? Number(e.in) : 0,
      up: Number(e?.out) > 0 ? Number(e.out) : 0,
    }))
    .filter((r) => r.down + r.up > 0)
    .sort((a, b) => b.down + b.up - (a.down + a.up))
  return { inBytes, outBytes, connectors }
}

/** 从 /v1/policies/test 的返回里找该节点的延迟 */
export function findTestLatency(result: Record<string, any> | undefined, node: string): number | null {
  if (!result || typeof result !== 'object') return null
  const rec = result[node]
  if (!rec || typeof rec !== 'object') return null
  for (const key of ['available', 'tcp', 'round-one-total', 'receive']) {
    const n = Number(rec[key])
    if (Number.isFinite(n) && n > 0 && n < 60000) return n
  }
  return null
}

export type CollectResult = {
  snapshot: Snapshot
  groups: PolicyGroups | null
  benchmarks: Record<string, Benchmark> | null
  testResults: GroupTestResult | null
  metrics: SurgeMetrics | null
}

/** 采集基础数据（不包含出口 IP / 测速 / 平台检测） */
export async function collectBase(
  cfg: SurgeConfig,
  preferredGroup: string,
  prev?: Snapshot | null
): Promise<CollectResult> {
  const [out, grp, traf, met, bench, test] = await Promise.all([
    settle(getOutbound(cfg)),
    settle(getPolicyGroups(cfg)),
    settle(getTraffic(cfg)),
    settle(getMetrics(cfg)),
    settle(getBenchmarks(cfg)),
    settle(getGroupTestResults(cfg)),
  ])

  // 出站都读不到，说明连接/Key 有问题，交给上层报错
  if (!out.ok) throw new Error('无法读取 Surge 状态，请检查 HTTP API 与 Key')

  const groups = grp.ok ? grp.value : null
  const metrics = met.ok ? met.value : null
  const benchmarks = bench.ok ? bench.value : null
  const testResults = test.ok ? test.value : null

  const group = pickDefaultGroup(groups, preferredGroup)
  let node = ''
  if (group) {
    try {
      const sel = await getGroupSelection(cfg, group)
      if (sel && typeof sel.policy === 'string') node = sel.policy
    } catch {
      const arr = testResults?.[group]
      const first = Array.isArray(arr) && arr.length ? arr[0] : undefined
      node = typeof first === 'string' ? first : (first as any)?.policy || ''
    }
  }

  const snapshot: Snapshot = {
    at: Date.now(),
    mode: out.value?.mode || '',
    version: metrics?.version || undefined,
    group,
    node,
    latency: cachedLatency(groups || undefined, group, node, benchmarks || undefined, testResults || undefined),
    latencyAt: prev?.node === node ? prev?.latencyAt : undefined,
  }

  if (traf.ok) {
    const s = summarizeTraffic(traf.value)
    snapshot.ifaceIn = s.inBytes
    snapshot.ifaceOut = s.outBytes
    snapshot.connectors = s.connectors
  } else if (prev) {
    snapshot.ifaceIn = prev.ifaceIn
    snapshot.ifaceOut = prev.ifaceOut
    snapshot.connectors = prev.connectors
  }

  if (metrics) {
    snapshot.memBytes = metrics.memoryBytes
    snapshot.active = metrics.activeRequests
    snapshot.dnsCache = metrics.dnsCacheEntries
    snapshot.uptime = metrics.uptimeSeconds
  } else if (prev) {
    snapshot.memBytes = prev.memBytes
    snapshot.active = prev.active
    snapshot.dnsCache = prev.dnsCache
    snapshot.uptime = prev.uptime
  }

  return { snapshot, groups, benchmarks, testResults, metrics }
}

// ---------------------------------------------------------------------------
// 出口 IP 与纯净度（权重思路来自 Egern 雷达 / LoonRadar）
// ---------------------------------------------------------------------------

export function classifyExit(v: any): Partial<ExitInfo> | null {
  const clean = (s: unknown) =>
    typeof s === 'string' && /^[\p{L}\p{N} .,&()'-]{1,100}$/u.test(s) && !/\d+\.\d+\.\d+\.\d+/.test(s)
      ? s.trim()
      : ''
  const code = /^[A-Z]{2}$/.test(v?.location?.country_code) ? v.location.country_code : ''
  if (!code || v?.error) return null
  const city = clean(v?.location?.city) || clean(v?.city) || ''
  const isp = clean(v?.asn?.org) || clean(v?.company?.name) || ''
  const asnRaw = Number(v?.asn?.asn)
  const asn = Number.isFinite(asnRaw) && asnRaw > 0 ? 'AS' + asnRaw : undefined

  const dc = v?.is_datacenter === true
  const mobile = v?.is_mobile === true
  const orgTypes = new Map([
    ['isp', '运营商'], ['hosting', '托管服务商'], ['business', '其他机构'], ['government', '政务机构'],
    ['banking', '金融机构'], ['education', '教育机构'],
  ])
  const orgLabels = [v?.company?.type, v?.asn?.type]
    .map((x) => orgTypes.get(String(x || '').toLowerCase()))
    .filter(Boolean) as string[]
  const kind = dc ? '商业机房' : mobile ? '移动网络' : orgLabels.length === 1 ? orgLabels[0] : ''

  const base: Partial<ExitInfo> = { cc: code, city, isp, asn, kind: kind || undefined }
  if (!['is_tor', 'is_abuser', 'is_proxy', 'is_vpn', 'is_datacenter'].every((k) => typeof v?.[k] === 'boolean'))
    return { ...base, score: null, risk: '未知' }

  const n = Number(v.is_proxy) + Number(v.is_vpn)
  let score = dc ? 78 : mobile ? 92 : 72
  score -= (dc ? 8 : 0) + (v.is_tor ? 55 : 0) + (v.is_abuser ? 35 : 0) + (n === 2 ? 30 : n === 1 ? 16 : 0)
  if (mobile && !n && !v.is_tor && !v.is_abuser) score += 3
  score = Math.max(0, score)
  const risk =
    v.is_tor || v.is_abuser || score < 45 || (n === 2 && score < 60)
      ? '高风险'
      : score < 75 || dc || n
        ? '中风险'
        : '低风险'
  return { ...base, score, risk }
}

function trace(text: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const line of text.split(/\r?\n/)) {
    const i = line.indexOf('=')
    if (i > 0) out[line.slice(0, i).trim()] = line.slice(i + 1).trim()
  }
  return out
}

/** 经当前网络出口取 IP 与纯净度。成功返回新的 ExitInfo，整体失败抛错 */
export async function fetchExitInfo(cfg: SurgeConfig): Promise<ExitInfo> {
  const at = Date.now()
  // 主来源：ipapi.is（字段最全，可算纯净度）
  try {
    const res = await request('https://api.ipapi.is/', {
      method: 'GET',
      timeout: 4,
      debugLabel: 'surge radar exit',
    })
    if (res.ok) {
      const j: any = await res.json()
      const c = classifyExit(j)
      if (c && j?.ip) {
        return { ...c, ip: String(j.ip), at }
      }
    }
  } catch {
    // 落到 cloudflare trace
  }
  // 兜底：Cloudflare trace + Surge 本地 GeoIP
  const res = await request('https://www.cloudflare.com/cdn-cgi/trace', {
    method: 'GET',
    timeout: 4,
    debugLabel: 'surge radar exit',
  })
  if (!res.ok) throw new Error('出口 IP 读取失败')
  const t = trace(await res.text())
  const ip = t.ip || ''
  if (!ip) throw new Error('出口 IP 读取失败')
  const info: ExitInfo = { ip, cc: t.loc || '', at, score: null, risk: '未知' }
  try {
    const geo = await getGeoip(cfg, ip)
    if (geo?.organization) info.isp = String(geo.organization)
    if (geo?.asn) info.asn = 'AS' + geo.asn
    if (geo?.country && !info.cc) info.cc = String(geo.country)
  } catch {
    // GeoIP 是锦上添花
  }
  return info
}
