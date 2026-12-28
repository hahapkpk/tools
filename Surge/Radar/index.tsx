// Surge Radar · 设置页（在 Scripting App 内运行）
import {
  Navigation, NavigationStack, ScrollView, VStack, HStack, Text, Button,
  TextField, SecureField, RoundedRectangle, Image, Path, Script, Widget, useState,
} from 'scripting'
import {
  verifyAndSave, refreshBase, refreshExit, runSpeedTest, currentConfig,
} from './lib/actions'
import { getPolicyGroups } from './lib/surge'
import {
  loadKey, loadSettings, saveSettings, loadSnapshot, loadExit, loadSpeed, loadChecks,
} from './lib/store'
import { runChecks, checkStats, clearChecks, checkDue } from './lib/checks'
import { PLATFORMS, stateTone } from './lib/platforms'
import { fmtBytes, fmtMs, fmtSpeed, fmtClock, ccLabel, fmtCount } from './lib/format'
import type { CheckMap } from './lib/store'

const MODE_LABEL: Record<string, string> = { rule: '自动分流', proxy: '全局代理', direct: '全局直连' }
const SURFACE = { light: '#EEF5FF', dark: '#202E42' }

function assetPath(file: string): string {
  const dir = (Script as any).directoryPath ?? (Script as any).directory ?? ''
  return Path.join(dir, 'assets', file)
}

function Setup() {
  const dismiss = Navigation.useDismiss()
  const [host, setHost] = useState(loadSettings().host)
  const [port, setPort] = useState(loadSettings().port)
  const [keyInput, setKeyInput] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState(loadKey() ? '已保存 Key。可重新输入以更换。' : '请填写 Surge HTTP API 的 X-Key。')
  const [groups, setGroups] = useState<string[]>([])
  const [chosen, setChosen] = useState(loadSettings().group)
  const [info, setInfo] = useState('')
  const [checks, setChecks] = useState<CheckMap>(loadChecks())

  function refreshInfo() {
    const s = loadSnapshot()
    const ex = loadExit()
    const sp = loadSpeed()
    const parts: string[] = []
    if (s) {
      parts.push(`快照 ${fmtClock(s.at)}`)
      parts.push(MODE_LABEL[s.mode || ''] || (s.mode || '—'))
      if (s.group) parts.push(`${s.group} → ${s.node || '—'}`)
      parts.push('延迟 ' + fmtMs(s.latency))
      parts.push('↓' + fmtBytes(s.ifaceIn) + ' ↑' + fmtBytes(s.ifaceOut))
      parts.push('活跃 ' + fmtCount(s.active))
      parts.push('内存 ' + fmtBytes(s.memBytes))
    } else parts.push('还没有快照，点「刷新基础数据」。')
    if (ex) parts.push(`出口 ${ex.ip || '—'} ${ccLabel(ex.cc)}${ex.risk ? ' · ' + ex.risk : ''}`)
    if (sp) parts.push(`测速 ${fmtSpeed(sp.mbps)}（${fmtClock(sp.at)}）`)
    setInfo(parts.join('\n'))
  }

  async function loadGroups() {
    const cfg = currentConfig()
    if (!cfg) return
    try {
      const gs = await getPolicyGroups(cfg, 8)
      setGroups(Object.keys(gs || {}))
      setMessage(Object.keys(gs || {}).length ? '点选一个作为主策略组（只影响显示，不切换 Surge 策略）。' : '没有读到策略组。')
    } catch (e: any) {
      setMessage('读取策略组失败：' + (e?.message || e))
    }
  }

  async function save() {
    if (busy) return
    const k = keyInput.trim()
    if (!k && !loadKey()) { setMessage('请先填写 Key。'); return }
    setBusy(true)
    try {
      const r = await verifyAndSave(host, port, k || loadKey())
      setMessage(`已连接 Surge（${r.mode}），Key 已保存到钥匙串。`)
      setKeyInput('')
      await loadGroups()
      await doBase()
    } catch (e: any) {
      const kind = e?.kind
      setMessage(kind === 'auth' ? 'Key 无效，请核对 Surge → 设置 → HTTP API。'
        : kind === 'timeout' ? '连接超时，请检查主机和端口。'
        : kind === 'refused' ? '连接被拒绝，Surge 是否已开启 HTTP API？'
        : '连接失败：' + (e?.message || String(e)))
    } finally { setBusy(false) }
  }

  async function doBase() {
    try {
      const s = await refreshBase()
      refreshInfo()
      await Widget.reloadAll()
      setMessage(`基础数据已刷新：${fmtClock(s.at)} · ${s.node || '—'} · ${fmtMs(s.latency)}`)
    } catch (e: any) { setMessage('刷新失败：' + (e?.message || e)) }
  }

  async function doExit() {
    if (busy) return
    setBusy(true)
    try {
      const ex = await refreshExit(true)
      refreshInfo()
      await Widget.reloadAll()
      setMessage(ex ? `出口 IP：${ex.ip || '—'} ${ccLabel(ex.cc)}${ex.score != null ? ' · 纯净度 ' + ex.score : ''}` : '出口 IP 读取失败')
    } catch (e: any) { setMessage('出口 IP 读取失败：' + (e?.message || e)) }
    finally { setBusy(false) }
  }

  async function doChecks(force: boolean) {
    if (busy) return
    setBusy(true)
    setMessage(force ? '正在完整检测 12 个平台（约 1 分钟，请保持页面打开）…' : '正在检测过期平台…')
    try {
      const r = await runChecks({ auto: false, force, deadlineMs: 110000 })
      setChecks(loadChecks())
      refreshInfo()
      await Widget.reloadAll()
      setMessage(`平台检测完成：更新 ${r.updated} 项，已测 ${r.measured}/12`)
    } catch (e: any) { setMessage('检测失败：' + (e?.message || e)) }
    finally { setBusy(false) }
  }

  async function doSpeed() {
    if (busy) return
    setBusy(true)
    setMessage('正在下载测速（4 MiB）…')
    try {
      const rec = await runSpeedTest(4 * 1024 * 1024)
      refreshInfo()
      await Widget.reloadAll()
      setMessage(`下载测速：${fmtSpeed(rec.mbps)}（${fmtBytes(rec.bytes)} / ${rec.ms} ms）`)
    } catch (e: any) { setMessage('测速失败：' + (e?.message || e)) }
    finally { setBusy(false) }
  }

  function pickGroup(name: string) {
    setChosen(name)
    saveSettings({ host: loadSettings().host, port: loadSettings().port, group: name })
    setGroups([])
    setMessage('主策略组已设为「' + name + '」。点「刷新基础数据」生效。')
  }

  const stats = checkStats(checks)
  const due = checkDue(checks).length
  const speedNow = loadSpeed()

  return (
    <NavigationStack>
      <ScrollView>
        <VStack alignment="leading" spacing={12} padding={20}>
          <Text font={14} foregroundStyle="#3688EF">Surge Radar · 1.0.3</Text>
          <Text font={26} fontWeight="bold">Surge Radar</Text>
          <Text font={13}>用 Surge HTTP API 做的桌面雷达：当前策略组/节点、延迟、流量、出口 IP、12 平台检测。</Text>

          <VStack spacing={8} alignment="leading" padding={12} frame={{ maxWidth: 'infinity', alignment: 'leading' }}
            background={<RoundedRectangle cornerRadius={15} fill={SURFACE} />}>
            <Text font={17} fontWeight="bold">连接 Surge</Text>
            <Text font={13}>{message}</Text>
            <TextField title="主机" value={host} onChanged={setHost} prompt="127.0.0.1" />
            <TextField title="端口" value={port} onChanged={setPort} prompt="6171" />
            <SecureField title="X-Key" value={keyInput} onChanged={setKeyInput} prompt="Surge → 设置 → HTTP API 的 Key" />
            <Button action={save} buttonStyle="plain">
              <Text font={17} fontWeight="semibold" foregroundStyle="#FFFFFF" padding={12} frame={{ maxWidth: 'infinity' }}
                background={<RoundedRectangle cornerRadius={12} fill="#0967D2" />}>{busy ? '处理中…' : '验证并保存 Key'}</Text>
            </Button>
            <Text font={11} foregroundStyle="#85858C">在 Surge → 设置 → HTTP API 里设置 key@0.0.0.0:6171（同机 127.0.0.1 即可）。Key 只存钥匙串。</Text>
          </VStack>

          <Text font={18} fontWeight="semibold">主策略组</Text>
          <Text font={13}>{chosen ? '当前：' + chosen : '尚未选择（默认取第一个名字带「节点/选择/Proxy」的组）'}</Text>
          <Button title={groups.length ? '收起列表' : '读取策略组列表'} action={() => groups.length ? setGroups([]) : loadGroups()} />
          {groups.map((name) => (
            <Button key={name} title={(chosen === name ? '✓ ' : '') + name} action={() => pickGroup(name)} />
          ))}

          <Text font={18} fontWeight="semibold">基础数据</Text>
          <Text font={12}>{info || '点「刷新基础数据」读取 Surge；小组件显示的数据来自这里。'}</Text>
          <HStack spacing={8}>
            <Button title="刷新基础数据" action={() => { if (!busy) doBase() }} />
            <Button title="刷新出口 IP" action={doExit} />
          </HStack>
          <Button title={'下载测速 · 4 MiB' + (speedNow ? '（上次 ' + fmtSpeed(speedNow.mbps) + '）' : '')} action={doSpeed} />
          <Text font={11} foregroundStyle="#85858C">测速走 Cloudflare speed.cloudflare.com 的 4 MiB 下载，会消耗流量。</Text>

          <Text font={18} fontWeight="semibold">平台检测</Text>
          <Text font={12}>{'已测 ' + stats.measured + '/12 · 可用 ' + stats.ok + ' · 待测 ' + due + ' 项'}</Text>
          <HStack spacing={8}>
            <Button title="检测过期平台" action={() => doChecks(false)} />
            <Button title="完整检测 12 平台" action={() => doChecks(true)} />
          </HStack>
          <Button title="清空检测缓存" action={() => { clearChecks(); setChecks({}) }} />
          {PLATFORMS.map((p, i) => {
            const rec = checks[String(i)]
            const tone = stateTone(rec?.state)
            const color = tone === 'ok' ? '#0B7A57' : tone === 'bad' ? '#B42A3D' : tone === 'warn' ? '#96520A' : '#5F7086'
            return (
              <HStack key={String(i)} spacing={8} padding={8} frame={{ maxWidth: 'infinity', alignment: 'leading' }}
                background={<RoundedRectangle cornerRadius={10} fill={SURFACE} />}>
                <Image filePath={assetPath(p.icon)} resizable frame={{ width: 18, height: 18 }} clipShape={{ type: 'rect', cornerRadius: 4 }} />
                <VStack alignment="leading" spacing={2} frame={{ maxWidth: 'infinity', alignment: 'leading' }}>
                  <Text font={13} fontWeight="semibold">{p.name + ' · ' + (rec?.state || '未测') + (rec?.cc ? ' · ≈' + rec.cc : '')}</Text>
                  {rec?.reason ? <Text font={11} foregroundStyle="#85858C">{rec.reason}</Text> : null}
                </VStack>
                <Text font={12} foregroundStyle={color}>{rec?.state || '未测'}</Text>
              </HStack>
            )
          })}
          <Text font={11} foregroundStyle="#85858C">检测会加载公开页面（经当前网络出口），建议 Wi-Fi 下做第一次；小组件上的「检测」按钮会用 18 秒预算续测没测完的平台。结果缓存 3–6 小时。</Text>

          <Text font={12} foregroundStyle="#85858C">在桌面添加 Scripting 小组件，长按 → 编辑小组件 → 选「Surge Radar」。小号：策略组+延迟+2 平台；中号加流量；大号加出口 IP、节点流量和 12 平台。</Text>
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
      if (D && typeof D.alert === 'function') await D.alert({ title: 'Surge Radar', message: '设置页面启动失败，请在 Scripting 内运行此脚本。' })
    } catch { /* ignore */ }
  }
  Script.exit()
}
void main()
