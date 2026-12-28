// 小组件按钮动作（必须定义在 app_intents.tsx）
import { AppIntentManager, AppIntentProtocol, Widget } from 'scripting'
import { refreshQuotas } from './lib/actions'

export const RefreshIntent = AppIntentManager.register({
  name: 'MagpieRadarRefreshIntent',
  protocol: AppIntentProtocol.AppIntent,
  perform: async (_: undefined) => {
    try { await refreshQuotas() } catch { /* ignore */ }
    try { await Widget.reloadAll() } catch { /* ignore */ }
  },
})
