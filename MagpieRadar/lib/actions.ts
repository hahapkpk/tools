// 高层动作：验证并保存 / 刷新额度
import { fetchQuotaEntries, buildSnapshot, DEFAULT_HOST, DEFAULT_PORT, type MagpieConfig, type QuotaSnapshot } from './quota'
import { loadSettings, loadKey, saveKey, saveSettings, loadSnapshot, saveSnapshot } from './store'

export function currentConfig(): MagpieConfig | null {
  const s = loadSettings()
  const key = loadKey()
  if (!key) return null
  return { host: s.host, port: s.port, key }
}

/** 用给定地址+Key 试拉一次；成功才保存设置和 Key，并写入快照 */
export async function verifyAndSave(host: string, port: string, key: string): Promise<QuotaSnapshot> {
  const cfg: MagpieConfig = {
    host: String(host || DEFAULT_HOST).trim() || DEFAULT_HOST,
    port: String(port || DEFAULT_PORT).trim() || DEFAULT_PORT,
    key: String(key || '').trim(),
  }
  if (!cfg.key) throw new Error('请先填写 Key')
  const entries = await fetchQuotaEntries(cfg)
  const snap = buildSnapshot(entries)
  saveSettings({ host: cfg.host, port: cfg.port })
  saveKey(cfg.key)
  saveSnapshot(snap)
  return snap
}

/** 用已保存的配置重新拉一次额度 */
export async function refreshQuotas(): Promise<QuotaSnapshot> {
  const cfg = currentConfig()
  if (!cfg) throw new Error('请先设置 Magpie 网关 Key')
  const entries = await fetchQuotaEntries(cfg)
  const snap = buildSnapshot(entries)
  saveSnapshot(snap)
  return snap
}

export function lastSnapshot(): QuotaSnapshot | null {
  return loadSnapshot()
}
