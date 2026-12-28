// 12 个平台（6 流媒体 + 6 AI），顺序与 probes.ts 的 targets 一致
export type PlatformGroup = 'media' | 'ai'

export type Platform = {
  name: string
  icon: string
  group: PlatformGroup
}

export const PLATFORMS: Platform[] = [
  { name: 'Netflix', icon: '363590051.jpg', group: 'media' },
  { name: 'Disney+', icon: '1446075923.jpg', group: 'media' },
  { name: 'Spotify', icon: '324684580.jpg', group: 'media' },
  { name: 'TikTok', icon: '835599320.jpg', group: 'media' },
  { name: 'YouTube', icon: '544007664.jpg', group: 'media' },
  { name: 'Prime', icon: '545519333.jpg', group: 'media' },
  { name: 'ChatGPT', icon: '6448311069.jpg', group: 'ai' },
  { name: 'Claude', icon: '6473753684.jpg', group: 'ai' },
  { name: 'Gemini', icon: '6477489729.jpg', group: 'ai' },
  { name: 'DeepSeek', icon: '6737597349.jpg', group: 'ai' },
  { name: 'Grok', icon: '6670324846.jpg', group: 'ai' },
  { name: 'Perplexity', icon: '1668000334.jpg', group: 'ai' },
]

export const MEDIA_INDICES = [0, 1, 2, 3, 4, 5]
export const AI_INDICES = [6, 7, 8, 9, 10, 11]

/** 可用于标题的成功状态 */
export function isSuccess(state?: string): boolean {
  return state === '解锁' || state === '可用'
}

/** 平台上显示的两行小字：第一行状态，第二行 ≈地区 */
export function shortState(state?: string): string {
  if (!state) return '未测'
  if (state === '解锁') return '解锁'
  if (state === '可用') return '可用'
  return state
}

/** 成功/受限/待验证等色调归类 */
export function stateTone(state?: string): 'ok' | 'good' | 'warn' | 'bad' | 'muted' {
  if (state === '解锁' || state === '可用') return 'ok'
  if (state === '可达') return 'good'
  if (state === '受限' || state === '不可用' || state === '拒绝') return 'bad'
  if (state === '验证' || state === '待登录' || state === '跳转' || state === '部分') return 'warn'
  return 'muted'
}
