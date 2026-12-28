// Surge Radar · 小组件（小 / 中 / 大 / 超大）
// 数据：Surge HTTP API（127.0.0.1:6171，X-Key）→ 策略组、延迟、流量、内存
// 检测：12 个平台的解锁/可达状态从本地缓存读取，点「检测」才会联网刷新
import {
  VStack, HStack, ZStack, Text, Image, Spacer, Capsule, RoundedRectangle,
  Button, Link, Path, Script, Widget,
} from 'scripting'
import { LatencyIntent, SpeedIntent, CheckIntent, BaseIntent } from './app_intents'
import { PLATFORMS, stateTone, type Platform } from './lib/platforms'
import {
  loadKey, loadSettings, loadSnapshot, saveSnapshot, loadExit, loadSpeed, loadChecks,
  type Snapshot, type ExitInfo, type SpeedRecord, type CheckMap, type CheckRecord, type ConnectorRow,
} from './lib/store'
import { fmtBytes, fmtSpeed, fmtMs, fmtClock, ccFlag, ccName, fmtCount, fmtUptime } from './lib/format'
import { collectBase } from './lib/collect'
import { refreshExit } from './lib/actions'
import { checkStats } from './lib/checks'

const T = {
  blue: { light: '#166CC0', dark: '#78B8FF' },
  purple: { light: '#6854B9', dark: '#B8A5FF' },
  green: { light: '#087F5B', dark: '#60DFAB' },
  amber: { light: '#96520A', dark: '#FFC579' },
  ink: { light: '#19283C', dark: '#F2F5FA' },
  muted: { light: '#5F7086', dark: '#B0BFD4' },
  card: { light: '#EFF4FB', dark: '#292F3B' },
  tile: { light: '#FFFFFF', dark: '#353C49' },
  line: { light: '#D5DFED', dark: '#485261' },
  track: { light: '#DCE6F3', dark: '#414D60' },
}
const BLUE = T.blue, PURPLE = T.purple, GREEN = T.green, AMBER = T.amber, INK = T.ink, MUTED = T.muted, CARD = T.card, TILE = T.tile
const RED = { light: '#B42A3D', dark: '#FF898E' }

const MODE_LABEL: Record<string, string> = { rule: '自动分流', proxy: '全局代理', direct: '全局直连' }
const REFRESH_MS = 15 * 60_000

function assetPath(file: string): string {
  const dir = (Script as any).directoryPath ?? (Script as any).directory ?? ''
  return Path.join(dir, 'assets', file)
}

function delayTint(ms?: number | null) {
  if (ms === undefined || ms === null || !Number.isFinite(ms) || ms <= 0) return MUTED
  return ms <= 100 ? GREEN : ms <= 200 ? BLUE : ms <= 400 ? AMBER : RED
}

function stampTint(at?: number): any {
  if (!at) return MUTED
  const age = Date.now() - at
  if (age < 15 * 60_000) return GREEN
  if (age < 30 * 60_000) return AMBER
  return RED
}

function panel() {
  return <RoundedRectangle cornerRadius={13} style="continuous" fill={CARD} />
}

// ---------------------------------- 小组件通用 ----------------------------------

function Header(p: { mode?: string; stamp?: number; setupURL: string; small?: boolean }) {
  const mode = MODE_LABEL[p.mode || ''] || (p.mode ? '已连接' : '未连接')
  if (p.small) {
    return (
      <HStack spacing={3}>
        <Image systemName="waveform.path.ecg" font={11} foregroundStyle={BLUE} />
        <Text font={10} fontWeight="bold" foregroundStyle={INK} lineLimit={1} minScaleFactor={0.7}>Surge Radar</Text>
        <Spacer minLength={0} />
        <Text font={9} monospacedDigit foregroundStyle={stampTint(p.stamp)}>{fmtClock(p.stamp)}</Text>
      </HStack>
    )
  }
  return (
    <HStack spacing={4}>
      <Image systemName="waveform.path.ecg" font={13} foregroundStyle={BLUE} />
      <Text font={13} fontWeight="bold" foregroundStyle={INK} lineLimit={1} minScaleFactor={0.7}>Surge Radar</Text>
      <Spacer minLength={0} />
      <Text font={9} monospacedDigit foregroundStyle={stampTint(p.stamp)}>{fmtClock(p.stamp)}</Text>
      <Button intent={BaseIntent(undefined)} buttonStyle="plain">
        <Image systemName="arrow.clockwise" font={12} foregroundStyle={BLUE} frame={{ width: 18, height: 18 }} />
      </Button>
      <Link url={p.setupURL}>
        <Image systemName="gearshape" font={13} foregroundStyle={BLUE} frame={{ width: 18, height: 18 }} />
      </Link>
      <Text font={10} fontWeight="semibold" foregroundStyle="#FFFFFF" padding={{ horizontal: 6, vertical: 2 }}
        background={<Capsule fill="#1869C9" />} lineLimit={1} minScaleFactor={0.7}>{mode}</Text>
    </HStack>
  )
}

function Cell(p: { icon: string; label: string; value: string; color?: any; fontSize?: number; tint?: boolean }) {
  return (
    <VStack alignment="leading" spacing={3} padding={{ horizontal: 6, vertical: 5 }}
      frame={{ maxWidth: 'infinity', alignment: 'leading' }}
      background={<RoundedRectangle cornerRadius={12} style="continuous" fill={CARD} />}>
      <HStack spacing={3} frame={{ height: 15 }}>
        <Image systemName={p.icon} font={11} foregroundStyle={p.color ?? BLUE} frame={{ width: 14, alignment: 'center' }} />
        <Text font={10} foregroundStyle={MUTED} lineLimit={1} minScaleFactor={0.65}>{p.label}</Text>
      </HStack>
      <Text font={p.fontSize ?? 13} fontWeight="semibold" monospacedDigit
        foregroundStyle={p.tint ? p.color : INK} lineLimit={1} minScaleFactor={0.55}>{p.value}</Text>
    </VStack>
  )
}

function ServiceTile(p: { i: number; rec?: CheckRecord }) {
  const meta: Platform = PLATFORMS[p.i]
  const state = p.rec?.state || '未测'
  const tone = stateTone(p.rec?.state)
  const color = tone === 'ok' ? GREEN : tone === 'good' ? BLUE : tone === 'bad' ? RED : tone === 'warn' ? AMBER : MUTED
  const detail = p.rec?.cc ? '≈' + p.rec.cc + ' · ' : ''
  return (
    <VStack alignment="leading" spacing={3} padding={{ horizontal: 6, vertical: 5 }}
      frame={{ maxWidth: 'infinity', alignment: 'leading' }}
      background={<RoundedRectangle cornerRadius={13} style="continuous" fill={CARD} />}>
      <HStack spacing={3}>
        <Image filePath={assetPath(meta.icon)} resizable frame={{ width: 15, height: 15 }} clipShape={{ type: 'rect', cornerRadius: 3 }} />
        <Text font={9} foregroundStyle={MUTED} lineLimit={1} minScaleFactor={0.65}>{meta.name}</Text>
      </HStack>
      <Text font={11} fontWeight="semibold" foregroundStyle={color} lineLimit={1} minScaleFactor={0.7}>{detail + state}</Text>
    </VStack>
  )
}

function StripTile(p: { i: number; rec?: CheckRecord }) {
  const meta = PLATFORMS[p.i]
  const tone = stateTone(p.rec?.state)
  const color = tone === 'ok' ? GREEN : tone === 'good' ? BLUE : tone === 'bad' ? RED : tone === 'warn' ? AMBER : MUTED
  return (
    <HStack spacing={3} padding={{ horizontal: 4, vertical: 3 }} frame={{ maxWidth: 'infinity' }}
      background={<RoundedRectangle cornerRadius={8} fill={TILE} />}>
      <Image filePath={assetPath(meta.icon)} resizable frame={{ width: 14, height: 14 }} clipShape={{ type: 'rect', cornerRadius: 3 }} />
      <VStack alignment="leading" spacing={1} frame={{ maxWidth: 'infinity', alignment: 'leading' }}>
        <Text font={8.5} fontWeight="semibold" foregroundStyle={INK} lineLimit={1} minScaleFactor={0.7}>{meta.name}</Text>
        <Text font={8} foregroundStyle={color} lineLimit={1} minScaleFactor={0.7}>{p.rec?.state || '未测'}</Text>
      </VStack>
    </HStack>
  )
}

function Traffic(p: { icon: string; label: string; value: string; color: any }) {
  return (
    <VStack alignment="leading" spacing={1} frame={{ maxWidth: 'infinity', alignment: 'leading' }}>
      <HStack spacing={5} frame={{ height: 13 }}>
        <Image systemName={p.icon} font={12} foregroundStyle={p.color} />
        <Text font={10} foregroundStyle={MUTED} lineLimit={1}>{p.label}</Text>
      </HStack>
      <Text frame={{ height: 17 }} font={14} fontWeight="bold" monospacedDigit foregroundStyle={INK} lineLimit={1} minScaleFactor={0.6}>{p.value}</Text>
    </VStack>
  )
}

/** 大号里用的紧凑统计块 */
function Stat(p: { icon: string; label: string; value: string; color: any }) {
  return (
    <VStack alignment="leading" spacing={1} frame={{ maxWidth: 'infinity', alignment: 'leading' }}>
      <HStack spacing={4} frame={{ height: 12 }}>
        <Image systemName={p.icon} font={11} foregroundStyle={p.color} />
        <Text font={9.5} foregroundStyle={MUTED} lineLimit={1}>{p.label}</Text>
      </HStack>
      <Text font={12} fontWeight="bold" monospacedDigit foregroundStyle={INK} lineLimit={1} minScaleFactor={0.6}>{p.value}</Text>
    </VStack>
  )
}

function NodePanel(p: { connectors?: ConnectorRow[]; maxRows: number }) {
  const all = p.connectors || []
  const rows = all.slice(0, p.maxRows)
  const total = all.reduce((n, r) => n + r.down + r.up, 0) || 1
  const w = Number(Widget.displaySize?.width) || 329
  const inner = w - 24 - 16
  const nameW = 92
  const numW = 46
  const bw = Math.max(30, inner - nameW - 5 - numW - 5 - numW - 5)
  return (
    <VStack spacing={4} padding={6} frame={{ maxWidth: 'infinity' }} background={panel()}>
      <HStack spacing={4} frame={{ height: 14 }}>
        <Image systemName="chart.bar.fill" foregroundStyle={BLUE} font={10} />
        <Text font={11} fontWeight="bold" foregroundStyle={INK}>节点流量</Text>
        <Spacer minLength={0} />
        <Text font={8.5} foregroundStyle={MUTED} lineLimit={1}>{'合计 ' + fmtBytes(total)}</Text>
      </HStack>
      {rows.length === 0 ? (
        <Text font={10} foregroundStyle={MUTED} padding={6}>暂无节点流量</Text>
      ) : rows.map((r, i) => (
        <HStack key={String(i)} spacing={5} frame={{ height: 14 }}>
          <Text font={9.5} fontWeight="semibold" foregroundStyle={INK} lineLimit={1} minScaleFactor={0.7}
            frame={{ width: nameW, alignment: 'leading' }}>{r.name === 'DIRECT' ? '直连' : r.name}</Text>
          <ZStack alignment="leading" frame={{ width: bw, height: 6 }}>
            <Capsule fill={T.track} frame={{ width: bw, height: 6 }} />
            <RoundedRectangle cornerRadius={2} fill={BLUE}
              frame={{ width: Math.max(2, Math.round(bw * (r.down + r.up) / total)), height: 6 }} />
          </ZStack>
          <Text font={9} monospacedDigit foregroundStyle={BLUE} lineLimit={1} minScaleFactor={0.6}
            frame={{ width: numW, alignment: 'trailing' }}>{fmtBytes(r.down)}</Text>
          <Text font={9} monospacedDigit foregroundStyle={PURPLE} lineLimit={1} minScaleFactor={0.6}
            frame={{ width: numW, alignment: 'trailing' }}>{fmtBytes(r.up)}</Text>
        </HStack>
      ))}
    </VStack>
  )
}

function ExitCard(p: { exit: ExitInfo | null; latency?: number | null; speed: SpeedRecord | null }) {
  const ex = p.exit
  const score = ex?.score
  const risk = ex?.risk
  const scoreColor = score == null ? MUTED : score < 40 ? RED : score < 60 ? AMBER : score < 80 ? BLUE : GREEN
  const riskColor = risk === '高风险' ? RED : risk === '中风险' ? AMBER : risk === '低风险' ? GREEN : MUTED
  const region = ccName(ex?.cc) || ex?.city || '未知地区'
  return (
    <HStack spacing={6} padding={6} background={panel()}>
      <VStack alignment="leading" spacing={2} frame={{ maxWidth: 'infinity', alignment: 'leading' }}>
        <HStack spacing={5}>
          <Text font={16}>{ccFlag(ex?.cc) || '🌐'}</Text>
          <Text font={15} fontWeight="bold" foregroundStyle={INK} lineLimit={1} minScaleFactor={0.7}>{region}</Text>
          {risk ? (
            <Text font={8} fontWeight="semibold" foregroundStyle={riskColor}
              padding={{ horizontal: 4, vertical: 1 }}
              background={<Capsule fill={T.tile} />} lineLimit={1}>{risk}</Text>
          ) : null}
        </HStack>
        <Text font={10} monospacedDigit foregroundStyle={MUTED} lineLimit={1} minScaleFactor={0.7}>
          {ex?.ip || '出口 IP 未获取'}
        </Text>
        <Text font={9} foregroundStyle={MUTED} lineLimit={1} minScaleFactor={0.7}>
          {ex?.isp || ex?.asn || ' '}
        </Text>
      </VStack>
      <VStack alignment="trailing" spacing={1}>
        <Text font={20} fontWeight="bold" monospacedDigit foregroundStyle={scoreColor} lineLimit={1}>{score == null ? '—' : String(score)}</Text>
        <Text font={8} foregroundStyle={MUTED}>纯净度</Text>
      </VStack>
      <VStack alignment="trailing" spacing={3}>
        <Button intent={LatencyIntent(undefined)} buttonStyle="plain">
          <HStack spacing={2}>
            <Image systemName="bolt.fill" font={11} foregroundStyle={delayTint(p.latency)} />
            <Text font={14} fontWeight="bold" monospacedDigit foregroundStyle={delayTint(p.latency)} lineLimit={1}>{fmtMs(p.latency)}</Text>
          </HStack>
        </Button>
        <Button intent={SpeedIntent(undefined)} buttonStyle="plain">
          <HStack spacing={2}>
            <Image systemName="arrow.down.circle.fill" font={11} foregroundStyle={BLUE} />
            <Text font={12} fontWeight="bold" monospacedDigit foregroundStyle={BLUE} lineLimit={1}>{p.speed ? fmtSpeed(p.speed.mbps) : '测速'}</Text>
          </HStack>
        </Button>
      </VStack>
    </HStack>
  )
}

// ---------------------------------- 各尺寸 ----------------------------------

function SmallView(p: { snap: Snapshot | null; checks: CheckMap; setupURL: string; err?: string }) {
  const snap = p.snap
  const tight = Number(Widget.displaySize?.width || 155) < 155
  const node = snap?.node || '—'
  return (
    <VStack spacing={tight ? 3 : 5} padding={{ horizontal: tight ? 6 : 9, vertical: tight ? 5 : 8 }}
      widgetURL={p.setupURL} frame={{ maxWidth: 'infinity', maxHeight: 'infinity' }}>
      <Header mode={snap?.mode} stamp={snap?.at} setupURL={p.setupURL} small />
      <HStack spacing={3}>
        <Text font={9} foregroundStyle={MUTED} lineLimit={1}>{MODE_LABEL[snap?.mode || ''] || (snap ? '已连接' : (p.err || '未连接'))}</Text>
        <Spacer minLength={0} />
        <Text font={9} foregroundStyle={MUTED} lineLimit={1}>{snap?.group || ''}</Text>
      </HStack>
      <HStack spacing={5}>
        <Cell icon="globe" label="策略组" value={node} fontSize={11} color={GREEN} />
        <Button intent={LatencyIntent(undefined)} buttonStyle="plain" frame={{ maxWidth: 'infinity' }}>
          <Cell icon="bolt.fill" label="节点延迟" value={fmtMs(snap?.latency)} fontSize={11} color={delayTint(snap?.latency)} tint />
        </Button>
      </HStack>
      <HStack spacing={5}>
        <ServiceTile i={6} rec={p.checks['6']} />
        <ServiceTile i={4} rec={p.checks['4']} />
      </HStack>
    </VStack>
  )
}

function MediumView(p: { snap: Snapshot | null; checks: CheckMap; setupURL: string }) {
  const snap = p.snap
  return (
    <VStack spacing={4} padding={{ vertical: 5, horizontal: 12 }}
      widgetURL={p.setupURL} frame={{ maxWidth: 'infinity', maxHeight: 'infinity' }}>
      <Header mode={snap?.mode} stamp={snap?.at} setupURL={p.setupURL} />
      <HStack spacing={8} padding={{ horizontal: 4 }}>
        <Traffic icon="arrow.down.circle.fill" label="累计下载" value={fmtBytes(snap?.ifaceIn)} color={GREEN} />
        <Traffic icon="arrow.up.circle.fill" label="累计上传" value={fmtBytes(snap?.ifaceOut)} color={AMBER} />
        <Traffic icon="memorychip" label="内存" value={fmtBytes(snap?.memBytes)} color={BLUE} />
      </HStack>
      <HStack spacing={6}>
        <Cell icon="globe" label="策略组" value={snap?.node || '—'} fontSize={11} color={GREEN} />
        <Cell icon="link" label="活跃请求" value={snap?.active == null ? '—' : fmtCount(snap.active)} fontSize={11} />
        <Button intent={LatencyIntent(undefined)} buttonStyle="plain" frame={{ maxWidth: 'infinity' }}>
          <Cell icon="bolt.fill" label="节点延迟" value={fmtMs(snap?.latency)} fontSize={11} color={delayTint(snap?.latency)} tint />
        </Button>
      </HStack>
      <HStack spacing={6}>
        <ServiceTile i={6} rec={p.checks['6']} />
        <ServiceTile i={4} rec={p.checks['4']} />
        <ServiceTile i={1} rec={p.checks['1']} />
        <ServiceTile i={9} rec={p.checks['9']} />
      </HStack>
    </VStack>
  )
}

function LargeView(p: { snap: Snapshot | null; checks: CheckMap; exit: ExitInfo | null; speed: SpeedRecord | null; setupURL: string }) {
  const snap = p.snap
  const stats = checkStats(p.checks)
  const h = Number(Widget.displaySize?.height) || 345
  const rows = h >= 360 ? 4 : 3
  return (
    <VStack spacing={5} padding={{ horizontal: 12, vertical: 8 }}
      widgetURL={p.setupURL} frame={{ maxWidth: 'infinity', maxHeight: 'infinity' }}>
      <Header mode={snap?.mode} stamp={snap?.at} setupURL={p.setupURL} />
      <ExitCard exit={p.exit} latency={snap?.latency} speed={p.speed} />
      <HStack spacing={6} padding={{ horizontal: 4 }}>
        <Stat icon="arrow.down.circle.fill" label="累计下载" value={fmtBytes(snap?.ifaceIn)} color={GREEN} />
        <Stat icon="arrow.up.circle.fill" label="累计上传" value={fmtBytes(snap?.ifaceOut)} color={AMBER} />
        <Stat icon="link" label="活跃请求" value={snap?.active == null ? '—' : fmtCount(snap.active)} color={PURPLE} />
        <Stat icon="memorychip" label="内存" value={fmtBytes(snap?.memBytes)} color={BLUE} />
      </HStack>
      <NodePanel connectors={snap?.connectors} maxRows={rows} />
      <VStack spacing={3} padding={6} frame={{ maxWidth: 'infinity' }} background={panel()}>
        <HStack spacing={4}>
          <Image systemName="sparkles" font={10} foregroundStyle={PURPLE} />
          <Text font={11} fontWeight="bold" foregroundStyle={INK}>服务检测</Text>
          <Spacer minLength={0} />
          <Text font={8.5} foregroundStyle={MUTED} lineLimit={1}>{'已测 ' + stats.measured + '/12 · 可用 ' + stats.ok}</Text>
          <Button intent={CheckIntent(undefined)} buttonStyle="plain">
            <Text font={9} fontWeight="semibold" foregroundStyle={BLUE} padding={{ horizontal: 5, vertical: 2 }}
              background={<Capsule fill={T.tile} />}>检测</Text>
          </Button>
        </HStack>
        {[0, 4, 8].map((row) => (
          <HStack key={String(row)} spacing={4}>
            {[0, 1, 2, 3].map((c) => <StripTile key={String(row + c)} i={row + c} rec={p.checks[String(row + c)]} />)}
          </HStack>
        ))}
      </VStack>
    </VStack>
  )
}

function SetupView(p: { setupURL: string }) {
  return (
    <VStack spacing={9} padding={12} widgetURL={p.setupURL} frame={{ maxWidth: 'infinity', maxHeight: 'infinity' }}>
      <Image systemName="waveform.path.ecg" font={20} foregroundStyle={BLUE} />
      <Text font={15} fontWeight="semibold" foregroundStyle={INK}>Surge Radar 未配置</Text>
      <Text font={11} foregroundStyle={MUTED} lineLimit={2}>点此打开脚本，填写 Surge HTTP API 的 Key</Text>
      <Text font={12} fontWeight="semibold" foregroundStyle="#FFFFFF" padding={{ horizontal: 12, vertical: 8 }}
        background={<Capsule fill={BLUE} />}>打开设置</Text>
    </VStack>
  )
}

function ErrorView(p: { message: string; setupURL: string }) {
  return (
    <VStack spacing={8} padding={12} widgetURL={p.setupURL} frame={{ maxWidth: 'infinity', maxHeight: 'infinity' }}>
      <Image systemName="exclamationmark.triangle.fill" font={20} foregroundStyle={AMBER} />
      <Text font={14} fontWeight="semibold" foregroundStyle={INK}>Surge 连接失败</Text>
      <Text font={11} foregroundStyle={MUTED} lineLimit={2}>{p.message}</Text>
      <Text font={11} foregroundStyle={BLUE}>点此打开设置</Text>
    </VStack>
  )
}

// ---------------------------------- 入口 ----------------------------------

async function main() {
  const family = String(Widget.family)
  const small = family === 'systemSmall'
  const medium = family === 'systemMedium'
  const setupURL = Script.createRunURLScheme((Script as any).name || 'Surge Radar')
  const key = loadKey()

  if (!key) {
    await Widget.present(<SetupView setupURL={setupURL} />, { policy: 'after', date: new Date(Date.now() + REFRESH_MS) })
    return
  }

  const settings = loadSettings()
  const cfg = { host: settings.host, port: settings.port, key }
  let snap = loadSnapshot()
  let err = ''

  try {
    const res = await collectBase(cfg, settings.group, snap)
    snap = res.snapshot
    saveSnapshot(snap)
  } catch (e) {
    err = (e as any)?.message || '连接失败'
    if (!snap) {
      await Widget.present(<ErrorView message={err} setupURL={setupURL} />, { policy: 'after', date: new Date(Date.now() + REFRESH_MS) })
      return
    }
  }

  let exit = loadExit()
  const exitStale = !exit || !exit.at || Date.now() - exit.at > 30 * 60_000
  if (!small && !medium && exitStale) {
    try { exit = await refreshExit() } catch { /* 用缓存 */ }
  }

  const checks = loadChecks()
  const speed = loadSpeed()

  const view = small
    ? <SmallView snap={snap} checks={checks} setupURL={setupURL} err={err} />
    : medium
      ? <MediumView snap={snap} checks={checks} setupURL={setupURL} />
      : <LargeView snap={snap} checks={checks} exit={exit} speed={speed} setupURL={setupURL} />

  await Widget.present(view, { policy: 'after', date: new Date(Date.now() + REFRESH_MS) })
}

void main().catch(async () => {
  try {
    const setupURL = Script.createRunURLScheme((Script as any).name || 'Surge Radar')
    await Widget.present(
      <VStack padding={12} spacing={6}>
        <Text font={13} fontWeight="bold">Surge Radar</Text>
        <Text font={12} foregroundStyle={RED}>渲染异常 · 请打开脚本查看</Text>
      </VStack>,
      { policy: 'after', date: new Date(Date.now() + 5 * 60_000) }
    )
  } catch {
    // 忽略
  }
}).finally(() => {
  try { Script.exit() } catch { /* ignore */ }
})
