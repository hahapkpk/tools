// Magpie Radar · 设置页（在 Scripting App 内运行）
import {
  Navigation, NavigationStack, ScrollView, VStack, HStack, Text, Button,
  TextField, SecureField, RoundedRectangle, Script, Widget, useState,
} from 'scripting'
import { verifyAndSave, refreshQuotas } from './lib/actions'
import { loadKey, loadSettings, loadSnapshot } from './lib/store'
import { fmtClock } from './lib/format'
import type { QuotaSnapshot } from './lib/quota'

const SURFACE = { light: '#EEF5FF', dark: '#202E42' }
const TINT = { light: '#6854B9', dark: '#B8A5FF' }

function pctColor(p: number | null): string {
  if (p === null) return '#5F7086'
  return p >= 50 ? '#087F5B' : p >= 25 ? '#166CC0' : p >= 10 ? '#96520A' : '#B42A3D'
}

function pctText(p: number | null): string {
  if (p === null) return '—'
  return (p >= 10 ? String(Math.round(p)) : p.toFixed(1).replace(/\.0$/, '')) + '%'
}

function Setup() {
  const dismiss = Navigation.useDismiss()
  const [host, setHost] = useState(loadSettings().host)
  const [port, setPort] = useState(loadSettings().port)
  const [keyInput, setKeyInput] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState(loadKey() ? '已保存 Key。可重新输入以更换。' : '请填写 Magpie 网关 Key。')
  const [snap, setSnap] = useState<QuotaSnapshot | null>(loadSnapshot())

  async function save() {
    if (busy) return
    const k = keyInput.trim() || loadKey()
    if (!k) { setMessage('请先填写 Key。'); return }
    setBusy(true)
    try {
      const s = await verifyAndSave(host, port, k)
      setSnap(s)
      setKeyInput('')
      await Widget.reloadAll()
      setMessage(`已连接 Magpie：${s.providers.length} 个产品，${s.accounts} 个账号。`)
    } catch (e: any) {
      setMessage('连接失败：' + (e?.message || String(e)))
    } finally { setBusy(false) }
  }

  async function doRefresh() {
    if (busy) return
    setBusy(true)
    try {
      const s = await refreshQuotas()
      setSnap(s)
      await Widget.reloadAll()
      setMessage('额度已刷新：' + fmtClock(s.at))
    } catch (e: any) {
      setMessage('刷新失败：' + (e?.message || String(e)))
    } finally { setBusy(false) }
  }

  const totalAccounts = snap ? snap.accounts : 0

  return (
    <NavigationStack>
      <ScrollView>
        <VStack alignment="leading" spacing={12} padding={20}>
          <Text font={14} foregroundStyle="#3688EF">Magpie Radar · 1.0.0</Text>
          <Text font={26} fontWeight="bold">Magpie Radar</Text>
          <Text font={13}>把电脑上 Magpie 网关的剩余额度搬到桌面：按产品汇总 + 每个账号的剩余百分比。</Text>

          <VStack spacing={8} alignment="leading" padding={12} frame={{ maxWidth: 'infinity', alignment: 'leading' }}
            background={<RoundedRectangle cornerRadius={15} fill={SURFACE} />}>
            <Text font={17} fontWeight="bold">连接 Magpie 网关</Text>
            <Text font={13}>{message}</Text>
            <TextField title="主机" value={host} onChanged={setHost} prompt="100.122.222.26" />
            <TextField title="端口" value={port} onChanged={setPort} prompt="3425" />
            <SecureField title="Key" value={keyInput} onChanged={setKeyInput} prompt="Magpie 网关 Key（Bearer）" />
            <Button action={save} buttonStyle="plain">
              <Text font={17} fontWeight="semibold" foregroundStyle="#FFFFFF" padding={12} frame={{ maxWidth: 'infinity' }}
                background={<RoundedRectangle cornerRadius={12} fill="#6C45C9" />}>{busy ? '处理中…' : '验证并保存 Key'}</Text>
            </Button>
            <Text font={11} foregroundStyle="#85858C">电脑上的 Magpie 要开「Share on local network」（命令行：magpie lan on）；手机与电脑在同一个 Tailscale 网络里。Key 存钥匙串。</Text>
          </VStack>

          <Text font={18} fontWeight="semibold">额度</Text>
          <Text font={12}>
            {snap ? `快照 ${fmtClock(snap.at)} · ${snap.providers.length} 个产品 · ${totalAccounts} 个账号` : '还没有快照，点「刷新额度」或先验证 Key。'}
          </Text>
          <HStack spacing={8}>
            <Button title="刷新额度" action={doRefresh} />
          </HStack>

          {snap ? snap.providers.map((p) => (
            <VStack key={p.id} spacing={4} padding={10} frame={{ maxWidth: 'infinity', alignment: 'leading' }}
              background={<RoundedRectangle cornerRadius={12} fill={SURFACE} />}>
              <HStack spacing={6}>
                <Text font={15} fontWeight="bold">{p.name}</Text>
                <Text font={12} foregroundStyle="#85858C">{p.accounts.length + ' 个号' + (p.errorCount ? ' · ' + p.errorCount + ' 异常' : '')}</Text>
                <Text font={12} foregroundStyle="#85858C">{p.remainText}</Text>
                <Text font={16} fontWeight="bold" foregroundStyle={pctColor(p.pct)}>{pctText(p.pct)}</Text>
              </HStack>
              {p.resetText ? <Text font={11} foregroundStyle="#85858C">{p.resetText}</Text> : null}
              {p.accounts.map((a, i) => (
                <HStack key={String(i)} spacing={6}>
                  <Text font={12} fontWeight="semibold" frame={{ width: 110, alignment: 'leading' }} lineLimit={1} minScaleFactor={0.7}>{a.label}</Text>
                  <Text font={12} fontWeight="semibold" foregroundStyle={pctColor(a.pct)} frame={{ width: 50, alignment: 'trailing' }}>{a.err ? '异常' : pctText(a.pct)}</Text>
                  <Text font={11} foregroundStyle="#85858C" lineLimit={1} minScaleFactor={0.7}>{a.text}</Text>
                </HStack>
              ))}
            </VStack>
          )) : null}

          <Text font={11} foregroundStyle="#85858C">
            数据来自 GET http://{host}:{port}/v1/magpie/quotas（Authorization: Bearer Key）。「剩余 %」取每个账号的主额度窗口（跳过 Extra credits 之类辅助窗口）；汇总百分比按 limit 加权。
          </Text>
          <Text font={12} foregroundStyle="#85858C">桌面添加 Scripting 小组件 → 编辑 → 脚本选 Magpie Radar。小号：4 个产品的百分比；中号：4 行产品 + 进度条；大号：每个产品 + 每个账号的百分比。</Text>
          <Button title="关闭" action={() => dismiss()} />
        </VStack>
      </ScrollView>
    </NavigationStack>
  )
}

async function main() {
  try {
    await Navigation.present({ element: <Setup />, modalPresentationStyle: 'fullScreen' })
  } catch {
    try {
      const D: any = (globalThis as any).Dialog
      if (D && typeof D.alert === 'function') await D.alert({ title: 'Magpie Radar', message: '设置页面启动失败，请在 Scripting 内运行此脚本。' })
    } catch { /* ignore */ }
  }
  Script.exit()
}
void main()
