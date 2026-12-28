// Surge HTTP API 客户端（文档：https://manual.nssurge.com/tools/http-api.html）
// 只依赖 Scripting 的 fetch；所有请求带 X-Key 头，明文 HTTP 用 allowInsecureRequest。
import { fetch } from 'scripting'

export type SurgeConfig = { host: string; port: string; key: string }

export const DEFAULT_HOST = '127.0.0.1'
export const DEFAULT_PORT = '6171'

export type OutboundMode = 'rule' | 'proxy' | 'direct'

export type PolicyOption = {
  isGroup?: boolean
  name: string
  typeDescription?: string
  lineHash?: string
  enabled?: boolean
}

/** GET /v1/policy_groups：组名 -> 选项列表 */
export type PolicyGroups = Record<string, PolicyOption[]>

export type TrafficEntry = {
  in?: number
  out?: number
  inCurrentSpeed?: number
  outCurrentSpeed?: number
  inMaxSpeed?: number
  outMaxSpeed?: number
  testBytes?: number
}

export type TrafficSnapshot = {
  connector?: Record<string, TrafficEntry>
  interface?: Record<string, TrafficEntry>
  startTime?: number
}

export type Benchmark = {
  lastTestScoreInMS?: number
  lastTestErrorMessage?: string | null
  testing?: number | boolean
  lastTestDate?: number
}

export type GroupTestEntry = { policy?: string; name?: string; score?: number; 'available-total'?: number }
export type GroupTestResult = Record<string, (string | GroupTestEntry)[]>

export type GeoInfo = { country?: string | null; asn?: number | null; organization?: string | null }

export type SurgeMetrics = {
  memoryBytes?: number
  uptimeSeconds?: number
  activeRequests?: number
  dnsCacheEntries?: number
  version?: string
  build?: string
}

export type SurgeErrorKind = 'auth' | 'timeout' | 'refused' | 'network' | 'http' | 'protocol'

export class SurgeError extends Error {
  kind: SurgeErrorKind
  constructor(kind: SurgeErrorKind, message: string) {
    super(message)
    this.name = 'SurgeError'
    this.kind = kind
  }
}

function hostForUrl(host: string): string {
  const h = host.trim().replace(/^https?:\/\//i, '').replace(/\/+$/, '')
  return h.includes(':') && !h.startsWith('[') ? `[${h}]` : h
}

export function baseUrl(c: SurgeConfig): string {
  return `http://${hostForUrl(c.host) || DEFAULT_HOST}:${(c.port || '').trim() || DEFAULT_PORT}`
}

function toSurgeError(e: unknown): SurgeError {
  if (e instanceof SurgeError) return e
  const s = String(e)
  if (/timeout|timed\s*out|超时|TimeoutError/i.test(s)) return new SurgeError('timeout', '连接超时')
  if (/refused|拒绝|ECONNREFUSED/i.test(s)) return new SurgeError('refused', '连接被拒绝')
  return new SurgeError('network', '无法连接 Surge HTTP API')
}

function checkStatus(status: number): void {
  if (status === 401 || status === 403) throw new SurgeError('auth', 'Key 无效或无权限')
  if (status < 200 || status >= 300) throw new SurgeError('http', `HTTP ${status}`)
}

/** 通用 GET/POST，返回解析后的 JSON。timeout 单位秒。 */
export async function api<T>(
  c: SurgeConfig,
  path: string,
  opts?: { method?: 'GET' | 'POST'; body?: unknown; timeout?: number }
): Promise<T> {
  const method = opts?.method ?? 'GET'
  const timeout = opts?.timeout ?? 6
  let res: any
  try {
    res = await fetch(baseUrl(c) + path, {
      method,
      headers: {
        'X-Key': c.key,
        ...(method === 'POST' ? { 'Content-Type': 'application/json' } : {}),
      },
      body: opts?.body !== undefined ? JSON.stringify(opts.body) : undefined,
      timeout,
      allowInsecureRequest: true,
      debugLabel: 'surge radar',
    })
  } catch (e) {
    throw toSurgeError(e)
  }
  checkStatus(res.status)
  const text: string = await res.text()
  if (!text || text === 'OK') return undefined as T
  try {
    return JSON.parse(text) as T
  } catch {
    throw new SurgeError('protocol', '响应不是 Surge HTTP API 的 JSON')
  }
}

export async function apiText(c: SurgeConfig, path: string, timeout = 6): Promise<string> {
  let res: any
  try {
    res = await fetch(baseUrl(c) + path, {
      headers: { 'X-Key': c.key },
      timeout,
      allowInsecureRequest: true,
      debugLabel: 'surge radar',
    })
  } catch (e) {
    throw toSurgeError(e)
  }
  checkStatus(res.status)
  return await res.text()
}

/** POST /v1/scripting/evaluate：在 Surge 脚本引擎里跑一段 JS（$httpClient 等 API 可用） */
export async function evaluateScript(c: SurgeConfig, scriptText: string, timeout = 8): Promise<any> {
  return api<any>(c, '/v1/scripting/evaluate', {
    method: 'POST',
    body: { script_text: scriptText, mock_type: 'generic', timeout },
    timeout: timeout + 4,
  })
}

export const getOutbound = (c: SurgeConfig, timeout = 4) =>
  api<{ mode: OutboundMode }>(c, '/v1/outbound', { timeout })

export const getPolicyGroups = (c: SurgeConfig, timeout = 4) =>
  api<PolicyGroups>(c, '/v1/policy_groups', { timeout })

export const getGroupSelection = (c: SurgeConfig, group: string, timeout = 4) =>
  api<{ policy: string }>(
    c,
    `/v1/policy_groups/select?group_name=${encodeURIComponent(group)}`,
    { timeout }
  )

export const getTraffic = (c: SurgeConfig, timeout = 4) =>
  api<TrafficSnapshot>(c, '/v1/traffic', { timeout })

export const getBenchmarks = (c: SurgeConfig, timeout = 4) =>
  api<Record<string, Benchmark>>(c, '/v1/policies/benchmark_results', { timeout })

export const getGroupTestResults = (c: SurgeConfig, timeout = 4) =>
  api<GroupTestResult>(c, '/v1/policy_groups/test_results', { timeout })

export const getGeoip = (c: SurgeConfig, ip: string, timeout = 4) =>
  api<GeoInfo>(c, `/v1/geoip?ip=${encodeURIComponent(ip)}`, { timeout })

/** 触发一次节点延迟测试（同步返回结果） */
export const testPolicy = (c: SurgeConfig, policyName: string, url = 'http://www.gstatic.com/generate_204') =>
  api<Record<string, GroupTestEntry>>(c, '/v1/policies/test', {
    method: 'POST',
    body: { policy_names: [policyName], url },
    timeout: 12,
  })

/** 触发自动策略组测速 */
export const testPolicyGroup = (c: SurgeConfig, groupName: string) =>
  api<{ available?: string[] }>(c, '/v1/policy_groups/test', {
    method: 'POST',
    body: { group_name: groupName, url: 'http://www.gstatic.com/generate_204' },
    timeout: 12,
  })

/** 解析 /v1/metrics 的 Prometheus 文本 */
export function parseMetrics(text: string): SurgeMetrics {
  const out: SurgeMetrics = {}
  const num = (name: string): number | undefined => {
    const m = new RegExp(`^${name}\\s+([0-9.eE+-]+)\\s*$`, 'm').exec(text)
    if (!m) return undefined
    const n = Number(m[1])
    return Number.isFinite(n) ? n : undefined
  }
  out.uptimeSeconds = num('surge_uptime_seconds')
  out.memoryBytes = num('surge_memory_bytes')
  out.activeRequests = num('surge_active_requests')
  out.dnsCacheEntries = num('surge_dns_cache_entries')
  const build = /surge_build_info\{([^}]*)\}/.exec(text)
  if (build) {
    const label = (k: string) => new RegExp(`${k}="([^"]*)"`).exec(build[1])?.[1]
    out.version = label('version')
    out.build = label('build')
  }
  return out
}

export async function getMetrics(c: SurgeConfig, timeout = 4): Promise<SurgeMetrics> {
  const text = await apiText(c, '/v1/metrics', timeout)
  return parseMetrics(text)
}

/** 从 /v1/policies/test 的返回里取一个可用的毫秒值 */
export function latencyFromTestResult(v: unknown): number | null {
  if (!v || typeof v !== 'object') return null
  const rec = v as Record<string, unknown>
  for (const key of ['available', 'tcp', 'round-one-total', 'receive']) {
    const n = Number(rec[key])
    if (Number.isFinite(n) && n > 0 && n < 60000) return n
  }
  return null
}

/** 当前选中节点在 benchmark_results / test_results 里的缓存延迟 */
export function cachedLatency(
  groups: PolicyGroups | undefined,
  groupName: string | undefined,
  node: string | undefined,
  benchmarks: Record<string, Benchmark> | undefined,
  testResults: GroupTestResult | undefined
): number | null {
  if (!groupName || !node) return null
  const opt = (groups?.[groupName] || []).find((o) => o && o.name === node)
  if (opt?.lineHash && benchmarks) {
    const bm = benchmarks[opt.lineHash]
    if (bm && typeof bm.lastTestScoreInMS === 'number' && bm.lastTestScoreInMS > 0 && bm.lastTestScoreInMS < 60000)
      return bm.lastTestScoreInMS
  }
  const arr = testResults?.[groupName]
  if (Array.isArray(arr)) {
    for (const it of arr) {
      if (!it || typeof it !== 'object') continue
      const rec = it as GroupTestEntry
      if ((rec.policy ?? rec.name) !== node) continue
      for (const key of ['score', 'available-total'] as const) {
        const n = Number(rec[key])
        if (Number.isFinite(n) && n > 0 && n < 60000) return n
      }
    }
  }
  return null
}
