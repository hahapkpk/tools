// Magpie Radar · 小组件（小 / 中 / 大 / 超大）
// 数据：电脑上的 Magpie 网关 GET /v1/magpie/quotas（Authorization: Bearer <key>）
import {
  VStack, HStack, ZStack, Text, Image, Spacer, Capsule, RoundedRectangle,
  Button, Link, Script, Widget,
} from 'scripting'
import { RefreshIntent } from './app_intents'
import { loadKey, loadSettings, loadSnapshot, saveSnapshot } from './lib/store'
import {
  fetchQuotaEntries, buildSnapshot,
  type QuotaSnapshot, type ProviderView, type AccountView,
} from './lib/quota'
import { fmtClock } from './lib/format'

const T = {
  blue: { light: '#166CC0', dark: '#78B8FF' },
  purple: { light: '#6854B9', dark: '#B8A5FF' },
  green: { light: '#087F5B', dark: '#60DFAB' },
  amber: { light: '#96520A', dark: '#FFC579' },
  ink: { light: '#19283C', dark: '#F2F5FA' },
  muted: { light: '#5F7086', dark: '#B0BFD4' },
  card: { light: '#EFF4FB', dark: '#292F3B' },
  tile: { light: '#FFFFFF', dark: '#353C49' },
  track: { light: '#DCE6F3', dark: '#414D60' },
}
const BLUE = T.blue, PURPLE = T.purple, GREEN = T.green, AMBER = T.amber, INK = T.ink, MUTED = T.muted, CARD = T.card, TILE = T.tile
const RED = { light: '#B42A3D', dark: '#FF898E' }
const REFRESH_MS = 15 * 60_000

function presentPanel(fill: any) {
  return <RoundedRectangle cornerRadius={13} style="continuous" fill={fill} />
}

function pctColor(p: number | null) {
  if (p === null) return MUTED
  return p >= 50 ? GREEN : p >= 25 ? BLUE : p >= 10 ? AMBER : RED
}

function pctText(p: number | null): string {
  if (p === null) return '—'
  return (p >= 10 ? String(Math.round(p)) : p.toFixed(1).replace(/\.0$/, '')) + '%'
}

function shortProvider(p: ProviderView): string {
  if (p.id === 'workbuddy-ai') return 'WorkBuddy'
  if (p.id === 'codearts') return 'CodeArts'
  if (p.id === 'raccoon') return '小浣熊'
  if (p.id === 'wps-lingxi') return 'WPS 灵犀'
  const n = String(p.name || p.id || '')
  return n.length > 8 ? n.slice(0, 8) : n
}

function stampTint(at?: number): any {
  if (!at) return MUTED
  const age = Date.now() - at
  if (age < 15 * 60_000) return GREEN
  if (age < 60 * 60_000) return AMBER
  return RED
}

// ---------------------------------- 小组件通用 ----------------------------------

function Header(p: { stamp?: number; setupURL: string; small?: boolean; extra?: string }) {
  if (p.small) {
    return (
      <HStack spacing={3}>
        <Image systemName="chart.pie.fill" font={11} foregroundStyle={PURPLE} />
        <Text font={10} fontWeight="bold" foregroundStyle={INK} lineLimit={1} minScaleFactor={0.7}>Magpie Radar</Text>
        <Spacer minLength={0} />
        <Text font={9} monospacedDigit foregroundStyle={stampTint(p.stamp)}>{fmtClock(p.stamp)}</Text>
      </HStack>
    )
  }
  return (
    <HStack spacing={4}>
      <Image systemName="chart.pie.fill" font={13} foregroundStyle={PURPLE} />
      <Text font={13} fontWeight="bold" foregroundStyle={INK} lineLimit={1} minScaleFactor={0.7}>Magpie Radar</Text>
      <Spacer minLength={0} />
      {p.extra ? <Text font={9} foregroundStyle={MUTED} lineLimit={1}>{p.extra}</Text> : null}
      <Text font={9} monospacedDigit foregroundStyle={stampTint(p.stamp)}>{fmtClock(p.stamp)}</Text>
      <Button intent={RefreshIntent(undefined)} buttonStyle="plain">
        <Image systemName="arrow.clockwise" font={12} foregroundStyle={PURPLE} frame={{ width: 18, height: 18 }} />
      </Button>
      <Link url={p.setupURL}>
        <Image systemName="gearshape" font={13} foregroundStyle={PURPLE} frame={{ width: 18, height: 18 }} />
      </Link>
    </HStack>
  )
}

function Bar(p: { pct: number | null; width: number; height?: number }) {
  const pct = p.pct === null ? 0 : Math.max(0, Math.min(100, p.pct))
  const h = p.height ?? 6
  const fill = pctColor(p.pct)
  return (
    <ZStack alignment="leading" frame={{ width: p.width, height: h }}>
      <Capsule fill={T.track} frame={{ width: p.width, height: h }} />
      <RoundedRectangle cornerRadius={Math.min(2, h / 2)} fill={fill}
        frame={{ width: Math.max(pct > 0 ? 2 : 0, Math.round(p.width * pct / 100)), height: h }} />
    </ZStack>
  )
}

// ---------------------------------- 小号 ----------------------------------

function ProviderTile(p: { p: ProviderView }) {
  return (
    <VStack alignment="leading" spacing={2} padding={{ horizontal: 6, vertical: 5 }}
      frame={{ maxWidth: 'infinity', alignment: 'leading' }}
      background={<RoundedRectangle cornerRadius={11} style="continuous" fill={CARD} />}>
      <Text font={8.5} foregroundStyle={MUTED} lineLimit={1} minScaleFactor={0.65}>{shortProvider(p.p)}</Text>
      <Text font={15} fontWeight="bold" monospacedDigit foregroundStyle={pctColor(p.p.pct)} lineLimit={1} minScaleFactor={0.7}>
        {pctText(p.p.pct)}
      </Text>
    </VStack>
  )
}

function SmallView(p: { snap: QuotaSnapshot; setupURL: string }) {
  const list = p.snap.providers.slice(0, 4)
  const tight = Number(Widget.displaySize?.width || 155) < 155
  return (
    <VStack spacing={tight ? 3 : 5} padding={{ horizontal: tight ? 6 : 9, vertical: tight ? 5 : 8 }}
      widgetURL={p.setupURL} frame={{ maxWidth: 'infinity', maxHeight: 'infinity' }}>
      <Header stamp={p.snap.at} setupURL={p.setupURL} small />
      {list.length >= 1 ? (
        <HStack spacing={5}>
          <ProviderTile p={list[0]} />
          {list[1] ? <ProviderTile p={list[1]} /> : null}
        </HStack>
      ) : null}
      {list.length >= 3 ? (
        <HStack spacing={5}>
          <ProviderTile p={list[2]} />
          {list[3] ? <ProviderTile p={list[3]} /> : null}
        </HStack>
      ) : null}
    </VStack>
  )
}

// ---------------------------------- 中号 ----------------------------------

function MediumRow(p: { p: ProviderView; barW: number }) {
  return (
    <HStack spacing={5} frame={{ height: 19 }}>
      <Text font={10} fontWeight="semibold" foregroundStyle={INK} lineLimit={1} minScaleFactor={0.7}
        frame={{ width: 62, alignment: 'leading' }}>{shortProvider(p.p)}</Text>
      <Bar pct={p.p.pct} width={p.barW} height={6} />
      <Text font={11} fontWeight="bold" monospacedDigit foregroundStyle={pctColor(p.p.pct)} lineLimit={1}
        frame={{ width: 32, alignment: 'trailing' }}>{pctText(p.p.pct)}</Text>
      <Text font={9} monospacedDigit foregroundStyle={MUTED} lineLimit={1} minScaleFactor={0.7}
        frame={{ width: 70, alignment: 'trailing' }}>{p.p.remainText || ''}</Text>
    </HStack>
  )
}

function MediumView(p: { snap: QuotaSnapshot; setupURL: string }) {
  const w = Number(Widget.displaySize?.width) || 329
  const barW = Math.max(50, w - 24 - 62 - 5 - 5 - 32 - 5 - 70)
  const list = p.snap.providers.slice(0, 4)
  return (
    <VStack spacing={4} padding={{ vertical: 5, horizontal: 12 }}
      widgetURL={p.setupURL} frame={{ maxWidth: 'infinity', maxHeight: 'infinity' }}>
      <Header stamp={p.snap.at} setupURL={p.setupURL} extra={p.snap.accounts + ' 个号'} />
      {list.map((pv) => <MediumRow key={pv.id} p={pv} barW={barW} />)}
    </VStack>
  )
}

// ---------------------------------- 大号 ----------------------------------

function AccountChip(p: { a: AccountView }) {
  const color = p.a.err ? RED : pctColor(p.a.pct)
  return (
    <HStack spacing={3} padding={{ horizontal: 4, vertical: 3 }} frame={{ maxWidth: 'infinity' }}
      background={<RoundedRectangle cornerRadius={6} fill={TILE} />}>
      <Text font={7.5} foregroundStyle={MUTED} lineLimit={1} minScaleFactor={0.6} frame={{ maxWidth: 'infinity', alignment: 'leading' }}>
        {p.a.label}
      </Text>
      <Text font={8.5} fontWeight="bold" monospacedDigit foregroundStyle={color} lineLimit={1}>
        {p.a.err ? '异常' : pctText(p.a.pct)}
      </Text>
    </HStack>
  )
}

function ProviderCard(p: { p: ProviderView; barW: number }) {
  return (
    <VStack spacing={4} padding={6} frame={{ maxWidth: 'infinity' }} background={presentPanel(CARD)}>
      <HStack spacing={4}>
        <Text font={12} fontWeight="bold" foregroundStyle={INK} lineLimit={1} minScaleFactor={0.75}>{p.p.name}</Text>
        <Text font={8.5} foregroundStyle={MUTED} lineLimit={1}>
          {p.p.accounts.length + ' 个号' + (p.p.errorCount ? ' · ' + p.p.errorCount + ' 异常' : '')}
        </Text>
        <Spacer minLength={0} />
        <Text font={9} monospacedDigit foregroundStyle={MUTED} lineLimit={1} minScaleFactor={0.7}>{p.p.remainText}</Text>
        <Text font={15} fontWeight="bold" monospacedDigit foregroundStyle={pctColor(p.p.pct)} lineLimit={1}>
          {pctText(p.p.pct)}
        </Text>
      </HStack>
      <Bar pct={p.p.pct} width={p.barW} height={6} />
      <HStack spacing={4}>
        {p.p.accounts.map((a, i) => <AccountChip key={String(i)} a={a} />)}
      </HStack>
    </VStack>
  )
}

function LargeView(p: { snap: QuotaSnapshot; setupURL: string }) {
  const w = Number(Widget.displaySize?.width) || 329
  const barW = w - 24 - 12
  const list = p.snap.providers
  return (
    <VStack spacing={6} padding={{ horizontal: 12, vertical: 8 }}
      widgetURL={p.setupURL} frame={{ maxWidth: 'infinity', maxHeight: 'infinity' }}>
      <Header stamp={p.snap.at} setupURL={p.setupURL} extra={p.snap.accounts + ' 个号'} />
      {list.map((pv) => <ProviderCard key={pv.id} p={pv} barW={barW} />)}
    </VStack>
  )
}

// ---------------------------------- 占位 ----------------------------------

function SetupView(p: { setupURL: string }) {
  return (
    <VStack spacing={9} padding={12} widgetURL={p.setupURL} frame={{ maxWidth: 'infinity', maxHeight: 'infinity' }}>
      <Image systemName="chart.pie.fill" font={20} foregroundStyle={PURPLE} />
      <Text font={15} fontWeight="semibold" foregroundStyle={INK}>Magpie Radar 未配置</Text>
      <Text font={11} foregroundStyle={MUTED} lineLimit={2}>点此打开脚本，填写 Magpie 网关地址和 Key</Text>
      <Text font={12} fontWeight="semibold" foregroundStyle="#FFFFFF" padding={{ horizontal: 12, vertical: 8 }}
        background={<Capsule fill={PURPLE} />}>打开设置</Text>
    </VStack>
  )
}

function ErrorView(p: { message: string; setupURL: string }) {
  return (
    <VStack spacing={8} padding={12} widgetURL={p.setupURL} frame={{ maxWidth: 'infinity', maxHeight: 'infinity' }}>
      <Image systemName="exclamationmark.triangle.fill" font={20} foregroundStyle={AMBER} />
      <Text font={14} fontWeight="semibold" foregroundStyle={INK}>Magpie 连接失败</Text>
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
  const setupURL = Script.createRunURLScheme((Script as any).name || 'Magpie Radar')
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
    const entries = await fetchQuotaEntries(cfg)
    snap = buildSnapshot(entries)
    saveSnapshot(snap)
  } catch (e) {
    err = (e as any)?.message || '连接失败'
    if (!snap) {
      await Widget.present(<ErrorView message={err} setupURL={setupURL} />, { policy: 'after', date: new Date(Date.now() + REFRESH_MS) })
      return
    }
  }

  const view = small
    ? <SmallView snap={snap} setupURL={setupURL} />
    : medium
      ? <MediumView snap={snap} setupURL={setupURL} />
      : <LargeView snap={snap} setupURL={setupURL} />

  await Widget.present(view, { policy: 'after', date: new Date(Date.now() + REFRESH_MS) })
}

void main().catch(async () => {
  try {
    await Widget.present(
      <VStack padding={12} spacing={6}>
        <Text font={13} fontWeight="bold">Magpie Radar</Text>
        <Text font={12} foregroundStyle={RED}>渲染异常 · 请打开脚本查看</Text>
      </VStack>,
      { policy: 'after', date: new Date(Date.now() + 5 * 60_000) }
    )
  } catch { /* ignore */ }
}).finally(() => {
  try { Script.exit() } catch { /* ignore */ }
})
