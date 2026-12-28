// 12 平台检测的调度与缓存
import { probe } from './probes'
import { PLATFORMS } from './platforms'
import { loadChecks, saveChecks, type CheckMap } from './store'

export function checkTtl(state?: string): number {
  if (!state) return 0
  if (['限流', '验证', '异常', '超时', '连接失败'].includes(state)) return 3600_000
  if (['可达', '受限', '不可用', '拒绝', '部分', '跳转', '未知'].includes(state)) return 3 * 3600_000
  return 6 * 3600_000
}

export function checkDue(map: CheckMap, now = Date.now()): number[] {
  const out: number[] = []
  for (let i = 0; i < PLATFORMS.length; i++) {
    const r = map[String(i)]
    if (!r || !r.when || now - r.when >= checkTtl(r.state)) out.push(i)
  }
  return out
}

export type CheckRun = { updated: number; measured: number }

/**
 * 检测未测/过期的平台。auto=true 时单请求上限约 3.2 秒（小组件意图用），
 * 否则用 8.5 秒（App 内手动完整检测）。到 deadline 就停止，剩余下次继续。
 */
export async function runChecks(opt: { force?: boolean; auto?: boolean; deadlineMs?: number } = {}): Promise<CheckRun> {
  const deadline = Date.now() + (opt.deadlineMs ?? 18000)
  const map = loadChecks()
  let updated = 0
  for (let i = 0; i < PLATFORMS.length; i++) {
    const cur = map[String(i)]
    if (!opt.force && cur && cur.when && Date.now() - cur.when < checkTtl(cur.state)) continue
    if (Date.now() >= deadline - 400) break
    try {
      const r = await probe(i, opt.auto !== false, async () => true, false, deadline)
      map[String(i)] = { state: r.state, cc: r.cc || '', reason: r.reason || '', when: Date.now() }
      updated += 1
      saveChecks(map)
    } catch (e) {
      if (String(e).includes('budget')) break
    }
  }
  return { updated, measured: Object.values(map).filter((x) => x && x.state && x.state !== '未测').length }
}

/** 已测数量 + 成功数量（解锁/可用） */
export function checkStats(map: CheckMap): { measured: number; ok: number } {
  let measured = 0
  let ok = 0
  for (let i = 0; i < PLATFORMS.length; i++) {
    const st = map[String(i)]?.state
    if (st && st !== '未测') measured += 1
    if (st === '解锁' || st === '可用') ok += 1
  }
  return { measured, ok }
}

export function clearChecks(): void {
  saveChecks({})
}
