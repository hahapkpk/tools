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
  evaluateScript,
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
  for (const cand of ['Global', 'Proxy', '节点选择', '手动选择']) {
    if (names.includes(cand)) return cand
  }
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

  let nodeHash: string | undefined
  if (group && node) {
    const opt = (groups?.[group] || []).find((o) => o && o.name === node)
    if (opt?.lineHash) nodeHash = opt.lineHash
  }

  const snapshot: Snapshot = {
    at: Date.now(),
    mode: out.value?.mode || '',
    version: metrics?.version || undefined,
    group,
    node,
    nodeHash,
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

export type ExitFlags = {
  is_tor?: boolean
  is_abuser?: boolean
  is_proxy?: boolean
  is_vpn?: boolean
  is_datacenter?: boolean
  is_mobile?: boolean
}

/** 按风险标记估算纯净度（0-100）与风险等级 */
export function scoreExit(flags: ExitFlags): { score: number | null; risk: string } {
  const need = ['is_tor', 'is_proxy', 'is_vpn', 'is_datacenter'] as const
  if (!need.every((k) => typeof (flags as any)[k] === 'boolean')) return { score: null, risk: '未知' }
  const dc = flags.is_datacenter === true
  const mobile = flags.is_mobile === true
  const tor = flags.is_tor === true
  const abuser = flags.is_abuser === true
  const n = Number(flags.is_proxy === true) + Number(flags.is_vpn === true)
  let score = dc ? 78 : mobile ? 92 : 72
  score -= (dc ? 8 : 0) + (tor ? 55 : 0) + (abuser ? 35 : 0) + (n === 2 ? 30 : n === 1 ? 16 : 0)
  if (mobile && !n && !tor && !abuser) score += 3
  score = Math.max(0, score)
  const risk =
    tor || abuser || score < 45 || (n === 2 && score < 60)
      ? '高风险'
      : score < 75 || dc || n
        ? '中风险'
        : '低风险'
  return { score, risk }
}

const ORG_TYPE_LABELS: Record<string, string> = {
  isp: '运营商', hosting: '托管服务商', business: '其他机构', government: '政务机构',
  banking: '金融机构', education: '教育机构',
}

export type ExitMeta = {
  ip: string
  cc?: string
  city?: string
  isp?: string
  asn?: string
  orgType?: string
  flags: ExitFlags
  at: number
}

export function makeExit(meta: ExitMeta): ExitInfo {
  const { score, risk } = scoreExit(meta.flags)
  const out: ExitInfo = { ip: meta.ip, at: meta.at, score, risk }
  if (meta.cc && /^[A-Za-z]{2}$/.test(meta.cc)) out.cc = meta.cc.toUpperCase()
  if (meta.city) out.city = meta.city
  if (meta.isp) out.isp = meta.isp
  if (meta.asn) out.asn = meta.asn
  const label = meta.orgType ? ORG_TYPE_LABELS[String(meta.orgType).toLowerCase()] : undefined
  const kind = meta.flags.is_datacenter === true ? '商业机房' : meta.flags.is_mobile === true ? '移动网络' : label
  if (kind) out.kind = kind
  return out
}

function cleanStr(s: unknown): string {
  return typeof s === 'string' && /^[\p{L}\p{N} .,&()'-]{1,100}$/u.test(s) && !/\d+\.\d+\.\d+\.\d+/.test(s)
    ? s.trim()
    : ''
}

function trace(text: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const line of text.split(/\r?\n/)) {
    const i = line.indexOf('=')
    if (i > 0) out[line.slice(0, i).trim()] = line.slice(i + 1).trim()
  }
  return out
}

function exitFromIpscope(d: any, at: number): ExitInfo | null {
  if (!d || !d.ip) return null
  return makeExit({
    ip: String(d.ip),
    cc: d.geo?.country_code || d.geo?.declared_country_code,
    city: cleanStr(d.geo?.city),
    isp: cleanStr(d.network?.organization),
    asn: d.network?.asn ? 'AS' + d.network.asn : undefined,
    flags: {
      is_tor: d.security?.is_tor_exit,
      is_proxy: d.security?.is_proxy,
      is_vpn: d.security?.is_vpn,
      is_datacenter: d.connection?.is_hosting ?? d.security?.is_hosting,
      is_mobile: d.connection?.is_mobile,
    },
    at,
  })
}

/**
 * 让 $httpClient 走「主策略组当前选中的节点」去取 ipscope。
 * 注意：外部订阅节点不能用名字（policy 只认 identifier / lineHash），所以传 nodeHash。
 */
async function exitViaScript(cfg: SurgeConfig, policyId: string): Promise<any | null> {
  const code =
    "$httpClient.get({url:'https://api.ipscope.io/v1/ip/me', policy:" +
    JSON.stringify(policyId) +
    ", timeout:5}, function(e,r,d){ $done({ok: !e && !!r && r.status === 200, data: String(d || '')}); });"
  try {
    const res = await evaluateScript(cfg, code, 8)
    const out = res && (res as any).result
    if (!out || !out.ok) return null
    return JSON.parse(out.data)
  } catch {
    return null
  }
}

/**
 * 取出口 IP 与纯净度。
 * 传了 policyId（节点 lineHash）时，先经 Surge 脚本引擎把请求钉在该节点上；
 * 失败再走普通 fetch：IPScope → ipwho.is → Cloudflare trace + Surge GeoIP
 */
export async function fetchExitInfo(cfg: SurgeConfig, policyId?: string): Promise<ExitInfo> {
  const at = Date.now()

  if (policyId) {
    const d = await exitViaScript(cfg, policyId)
    if (d) {
      const e = exitFromIpscope(d, at)
      if (e) return e
    }
  }

  // 1) IPScope：免费且有 is_proxy / is_vpn / is_tor_exit / is_hosting / is_mobile
  try {
    const res = await request('https://api.ipscope.io/v1/ip/me', {
      method: 'GET',
      timeout: 4,
      debugLabel: 'surge radar exit',
    })
    if (res.ok) {
      const e = exitFromIpscope(await res.json(), at)
      if (e) return e
    }
  } catch {
    // 换下一个来源
  }

  // 2) ipwho.is：免费返回 country_code / connection（security 字段可能需要 Key）
  try {
    const res = await request('https://ipwho.is/?lang=zh-CN', {
      method: 'GET',
      timeout: 4,
      debugLabel: 'surge radar exit',
    })
    if (res.ok) {
      const j: any = await res.json()
      if (j?.success !== false && j?.ip) {
        const sec = j.security || {}
        return makeExit({
          ip: String(j.ip),
          cc: j.country_code,
          city: cleanStr(j.city),
          isp: cleanStr(j.connection?.isp) || cleanStr(j.connection?.org),
          asn: j.connection?.asn ? 'AS' + j.connection.asn : undefined,
          orgType: j.connection?.type,
          flags: {
            is_tor: sec.tor,
            is_proxy: sec.proxy,
            is_vpn: sec.vpn,
            is_datacenter: sec.hosting ?? (j.connection?.type === 'hosting' ? true : undefined),
            is_mobile: sec.mobile ?? j.mobile,
            is_abuser: sec.abuser,
          },
          at,
        })
      }
    }
  } catch {
    // 换下一个来源
  }

  // 3) 兜底：Cloudflare trace + Surge 本地 GeoIP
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
