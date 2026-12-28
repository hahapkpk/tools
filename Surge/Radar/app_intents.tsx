// 小组件按钮动作（必须定义在 app_intents.tsx）
import { AppIntentManager, AppIntentProtocol, Widget } from 'scripting'
import { refreshLatency, refreshBase, runSpeedTest } from './lib/actions'
import { runChecks } from './lib/checks'

async function reload() {
  try { await Widget.reloadAll() } catch { /* ignore */ }
}

export const LatencyIntent = AppIntentManager.register({
  name: 'SurgeRadarLatencyIntent',
  protocol: AppIntentProtocol.AppIntent,
  perform: async (_: undefined) => {
    try { await refreshLatency() } catch { /* ignore */ }
    await reload()
  },
})

export const SpeedIntent = AppIntentManager.register({
  name: 'SurgeRadarSpeedIntent',
  protocol: AppIntentProtocol.AppIntent,
  perform: async (_: undefined) => {
    try { await runSpeedTest(4 * 1024 * 1024) } catch { /* ignore */ }
    await reload()
  },
})

export const CheckIntent = AppIntentManager.register({
  name: 'SurgeRadarCheckIntent',
  protocol: AppIntentProtocol.AppIntent,
  perform: async (_: undefined) => {
    try { await runChecks({ auto: true, deadlineMs: 18000 }) } catch { /* ignore */ }
    await reload()
  },
})

export const BaseIntent = AppIntentManager.register({
  name: 'SurgeRadarBaseIntent',
  protocol: AppIntentProtocol.AppIntent,
  perform: async (_: undefined) => {
    try { await refreshBase() } catch { /* ignore */ }
    await reload()
  },
})
