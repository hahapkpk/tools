// Magpie 额度：GET http://<host>:<port>/v1/magpie/quotas（Authorization: Bearer <key>）
// 返回 {"data":[ {provider,name,kind,plan,user,alias,windows:[...]} ]}
import { fetch } from 'scripting'

export type MagpieConfig = { host: string; port: string; key: string }

export const DEFAULT_HOST = '100.122.222.26'
export const DEFAULT_PORT = '3425'

export type QWindow = {
  name?: string
  used?: number
  remaining?: number
  resetsAt?: string
  display?: string
  amount?: number
  limit?: number
  unit?: string
  aside?: boolean
  error?: string
}

export type QEntry = {
  provider?: string
  name?: string
  kind?: string
  plan?: string
  user?: string
  alias?: string
  windows?: QWindow[]
  error?: string
  lastServedAt?: string
  readAt?: string
  last?: boolean
}

export type AccountView = { label: string; pct: number | null; text: string; err?: boolean }
export type ProviderView = {
  id: string
  name: string
  pct: number | null
  remainText: string
  accounts: AccountView[]
  errorCount: number
  resetText: string
}
export type QuotaSnapshot = { at: number; providers: ProviderView[]; accounts: number }

export function urlOf(c: MagpieConfig): string {
  const host = String(c.host || DEFAULT_HOST).trim().replace(/^https?:\/\//i, '').replace(/\/+$/, '')
  const port = String(c.port || DEFAULT_PORT).trim()
  return 'http://' + host + ':' + port + '/v1/magpie/quotas'
}

export async function fetchQuotaEntries(c: MagpieConfig): Promise<QEntry[]> {
  let res: any
  try {
    res = await fetch(urlOf(c), {
      headers: { Authorization: 'Bearer ' + c.key, Accept: 'application/json' },
      timeout: 8,
      allowInsecureRequest: true,
      debugLabel: 'magpie radar',
    })
  } catch (e) {
    throw new Error('连不上 Magpie 网关')
  }
  if (res.status === 401 || res.status === 403) throw new Error('Key 不对')
  if (!res.ok) throw new Error('HTTP ' + res.status)
  const text: string = await res.text()
  let json: any
  try { json = JSON.parse(text) } catch { throw new Error('响应不是 JSON') }
  const arr = Array.isArray(json) ? json : json && json.data
  if (!Array.isArray(arr)) throw new Error('响应格式不对')
  return arr as QEntry[]
}

/** 主窗口：跳过 aside 的辅助窗口（如 Extra credits、token 估算） */
export function mainWindow(e: QEntry): QWindow | null {
  const ws = (e.windows || []).filter((w) => w && typeof w === 'object')
  if (!ws.length) return null
  for (const w of ws) if (w.aside !== true) return w
  return ws[0]
}

/** 剩余百分比 0-100（Magpie 的 remaining 就是百分比） */
export function pctOf(w: QWindow | null | undefined): number | null {
  if (!w) return null
  const r = Number(w.remaining)
  if (Number.isFinite(r)) return Math.max(0, Math.min(100, r))
  return null
}

export function labelOf(e: QEntry): string {
  if (e.alias) return String(e.alias)
  const u = String(e.user || '')
  if (!u) return '—'
  const at = u.indexOf('@')
  if (at > 0) return u.slice(0, at)
  const k = u.lastIndexOf('user:')
  if (k >= 0) return u.slice(k + 5)
  return u.length > 16 ? u.slice(0, 16) : u
}

export function fmtAmt(n: number): string {
  if (!Number.isFinite(n)) return '—'
  if (n >= 1000) return Math.round(n).toLocaleString('en-US')
  if (n >= 100) return String(Math.round(n))
  if (n >= 10) return String(Math.round(n * 10) / 10)
  return String(Math.round(n * 100) / 100)
}

export function fmtReset(iso?: string): string {
  if (!iso) return ''
  const d = new Date(iso)
  if (isNaN(d.getTime())) return ''
  const p = (x: number) => (x < 10 ? '0' : '') + x
  return p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' 重置'
}

export function buildProviders(entries: QEntry[]): ProviderView[] {
  const order: string[] = []
  const groups: Record<string, QEntry[]> = {}
  for (const e of entries) {
    const id = e.provider || 'other'
    if (!groups[id]) { groups[id] = []; order.push(id) }
    groups[id].push(e)
  }
  return order.map((id) => {
    const list = groups[id]
    let name = id
    for (const x of list) if (x.name) { name = x.name; break }
    const accounts: AccountView[] = []
    let limitSum = 0
    let remainSum = 0
    let errorCount = 0
    let soonest = 0
    for (const e of list) {
      const w = mainWindow(e)
      if (!w) {
        errorCount += 1
        accounts.push({ label: labelOf(e), pct: null, text: '异常', err: true })
        continue
      }
      const pct = pctOf(w)
      accounts.push({ label: labelOf(e), pct, text: w.display || '' })
      if (pct !== null && typeof w.limit === 'number' && w.limit > 0) {
        limitSum += w.limit
        remainSum += (w.limit * pct) / 100
      }
      if (w.resetsAt) {
        const t = new Date(w.resetsAt).getTime()
        if (Number.isFinite(t) && (soonest === 0 || t < soonest)) soonest = t
      }
    }
    const pctAll = limitSum > 0 ? (remainSum / limitSum) * 100 : null
    return {
      id,
      name,
      pct: pctAll,
      remainText: limitSum > 0 ? '余 ' + fmtAmt(remainSum) + ' / ' + fmtAmt(limitSum) : '',
      accounts,
      errorCount,
      resetText: soonest ? fmtReset(new Date(soonest).toISOString()) : '',
    }
  })
}

export function buildSnapshot(entries: QEntry[], at = Date.now()): QuotaSnapshot {
  const providers = buildProviders(entries)
  let accounts = 0
  for (const p of providers) accounts += p.accounts.length
  return { at, providers, accounts }
}
