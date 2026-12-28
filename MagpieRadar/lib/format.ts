// 纯格式化函数（无 scripting 依赖）

export function fmtClock(ts?: number | null): string {
  if (!ts || !Number.isFinite(ts)) return '—'
  try {
    return new Date(ts).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })
  } catch {
    const d = new Date(ts)
    const p = (x: number) => String(x).padStart(2, '0')
    return `${p(d.getHours())}:${p(d.getMinutes())}`
  }
}
