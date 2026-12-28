// 纯格式化函数（无 scripting 依赖，可在 Node 里单测）

export function fmtBytes(n?: number | null): string {
  if (n === undefined || n === null || !Number.isFinite(n) || n < 0) return '—'
  if (n === 0) return '0 B'
  const u = ['B', 'KB', 'MB', 'GB', 'TB']
  const i = Math.max(0, Math.min(u.length - 1, Math.floor(Math.log(n) / Math.log(1024))))
  const x = n / 1024 ** i
  const digits = i === 0 || x >= 999.95 ? 0 : i >= 3 && x < 9.995 ? 2 : 1
  return x.toFixed(digits) + ' ' + u[i]
}

/** 132.5 -> "133 Mbps" */
export function fmtSpeed(mbps?: number | null): string {
  if (mbps === undefined || mbps === null || !Number.isFinite(mbps) || mbps < 0) return '—'
  return (mbps >= 100 ? mbps.toFixed(0) : mbps.toFixed(1)) + ' Mbps'
}

export function fmtMs(ms?: number | null): string {
  if (ms === undefined || ms === null || !Number.isFinite(ms) || ms <= 0) return '—'
  return Math.round(ms) + ' ms'
}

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

export function ccFlag(cc?: string | null): string {
  const code = String(cc || '').trim().toUpperCase()
  if (!/^[A-Z]{2}$/.test(code)) return ''
  return Array.from(code)
    .map((c) => String.fromCodePoint(127397 + c.charCodeAt(0)))
    .join('')
}

const CC_NAMES: Record<string, string> = {
  HK: '香港', SG: '新加坡', TW: '台湾', JP: '日本', US: '美国', KR: '韩国', GB: '英国', DE: '德国',
  CN: '中国', CA: '加拿大', AU: '澳洲', FR: '法国', MO: '澳门', NL: '荷兰', FI: '芬兰', SE: '瑞典',
  CH: '瑞士', IT: '意大利', ES: '西班牙', RU: '俄罗斯', IN: '印度', TR: '土耳其', AE: '阿联酋',
  BR: '巴西', TH: '泰国', VN: '越南', MY: '马来西亚', PH: '菲律宾', ID: '印尼', NZ: '新西兰',
  IE: '爱尔兰', BE: '比利时', AT: '奥地利', PL: '波兰', UA: '乌克兰', IL: '以色列', AR: '阿根廷',
  MX: '墨西哥', ZA: '南非', EG: '埃及', SA: '沙特', PK: '巴基斯坦', BD: '孟加拉', KZ: '哈萨克',
  PT: '葡萄牙', CZ: '捷克', NO: '挪威', DK: '丹麦', HU: '匈牙利', RO: '罗马尼亚', GR: '希腊',
}

export function ccName(cc?: string | null): string {
  const code = String(cc || '').trim().toUpperCase()
  if (!/^[A-Z]{2}$/.test(code)) return ''
  return CC_NAMES[code] || code
}

/** "🇭🇰 香港" */
export function ccLabel(cc?: string | null): string {
  const code = String(cc || '').trim().toUpperCase()
  const name = ccName(code)
  if (!name) return ccFlag(code) || ''
  return `${ccFlag(code)} ${name}`.trim()
}

export function fmtUptime(sec?: number | null): string {
  if (sec === undefined || sec === null || !Number.isFinite(sec) || sec < 0) return '—'
  const s = Math.floor(sec)
  const d = Math.floor(s / 86400)
  const h = Math.floor((s % 86400) / 3600)
  const m = Math.floor((s % 3600) / 60)
  if (d > 0) return `${d}天${h}小时`
  if (h > 0) return `${h}小时${m}分`
  return `${m}分${s % 60}秒`
}

export function fmtCount(n?: number | null): string {
  if (n === undefined || n === null || !Number.isFinite(n)) return '—'
  return Math.round(n).toLocaleString('en-US')
}
