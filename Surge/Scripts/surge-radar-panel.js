// Surge Radar Panel · Surge [Panel] 信息面板脚本（generic）
// 数据：Surge HTTP API（127.0.0.1:6171，X-Key 读 $persistentStore 的 surge_radar_key）
//       + api.ipscope.io 查出口 IP
// 可选：$persistentStore 的 surge_radar_group 指定主策略组名（默认 Global / 手动选择…）
// 返回：$done({ title, content, style })

;(function () {
  var API = 'http://127.0.0.1:6171'
  var KEY = ''
  var PREF = ''
  try { KEY = String($persistentStore.read('surge_radar_key') || '').trim() } catch (e) {}
  try { PREF = String($persistentStore.read('surge_radar_group') || '').trim() } catch (e) {}

  var st = { mode: '', groups: null, sel: null, group: '', node: '', bench: null, traffic: null, metrics: null, exit: null }
  var pending = 0
  var finished = false

  if (!KEY) {
    $done({
      title: 'Surge Radar',
      content: '未配置 Surge HTTP API Key。\n请在 Scripting 的 Surge Radar 设置里保存 Key，\n或执行：$persistentStore.write("你的X-Key", "surge_radar_key")',
      style: 'alert'
    })
    return
  }

  function tick() { if (--pending <= 0) finish() }
  function finish() {
    if (finished) return
    finished = true
    try { $done(render()) } catch (e) { $done({ title: 'Surge Radar', content: '渲染失败：' + e, style: 'error' }) }
  }

  function apiGet(path, cb) {
    $httpClient.get({ url: API + path, headers: { 'X-Key': KEY }, timeout: 3 }, function (err, resp, data) {
      if (err || !resp || resp.status !== 200) return cb(null)
      try { cb(JSON.parse(data)) } catch (e) { cb(null) }
    })
  }
  function apiText(path, cb) {
    $httpClient.get({ url: API + path, headers: { 'X-Key': KEY }, timeout: 3 }, function (err, resp, data) {
      if (err || !resp || resp.status !== 200) return cb(null)
      cb(String(data || ''))
    })
  }

  function pickGroup(groups) {
    var names = Object.keys(groups || {})
    if (PREF && names.indexOf(PREF) >= 0) return PREF
    var cands = ['Global', 'Proxy', '节点选择', '手动选择']
    for (var i = 0; i < cands.length; i++) if (names.indexOf(cands[i]) >= 0) return cands[i]
    for (var j = 0; j < names.length; j++) {
      if (/节点|选择|手动|代理|Proxy|proxy|Select|select/.test(names[j])) return names[j]
    }
    return names[0] || ''
  }

  function nodeHash() {
    var opts = (st.groups && st.groups[st.group]) || []
    for (var i = 0; i < opts.length; i++) {
      if (opts[i] && opts[i].name === st.node) return opts[i].lineHash || ''
    }
    return ''
  }

  // 出口 IP 用 $httpClient 的 policy 选项钉在主策略组当前选中的节点上；
  // 外部订阅节点只能用 identifier（lineHash），不能用名字。
  function fetchExit(policyId, done) {
    var opt = { url: 'https://api.ipscope.io/v1/ip/me', timeout: 4 }
    if (policyId) opt.policy = policyId
    $httpClient.get(opt, function (err, resp, data) {
      if (!err && resp && resp.status === 200) { try { st.exit = JSON.parse(data) } catch (e) {} }
      if (err && policyId) {
        $httpClient.get({ url: 'https://api.ipscope.io/v1/ip/me', timeout: 4 }, function (e2, r2, d2) {
          if (!e2 && r2 && r2.status === 200) { try { st.exit = JSON.parse(d2) } catch (e) {} }
          done()
        })
        return
      }
      done()
    })
  }

  // ---- 数据 ----
  pending = 5

  apiGet('/v1/outbound', function (d) { if (d && d.mode) st.mode = d.mode; tick() })

  apiGet('/v1/policy_groups', function (g) {
    st.groups = g
    var name = pickGroup(g)
    if (!name) { fetchExit('', tick); return }
    st.group = name
    apiGet('/v1/policy_groups/select?group_name=' + encodeURIComponent(name), function (s) {
      if (s && s.policy) st.node = s.policy
      fetchExit(nodeHash(), tick)
    })
  })

  apiGet('/v1/policies/benchmark_results', function (b) { st.bench = b; tick() })

  apiGet('/v1/traffic', function (t) { st.traffic = t; tick() })

  apiText('/v1/metrics', function (text) {
    if (text) {
      var m = {}
      var g = function (name) {
        var r = new RegExp('^' + name + '\\s+([0-9.eE+-]+)\\s*$', 'm').exec(text)
        return r ? Number(r[1]) : null
      }
      m.mem = g('surge_memory_bytes')
      m.active = g('surge_active_requests')
      m.uptime = g('surge_uptime_seconds')
      st.metrics = m
    }
    tick()
  })

  // ---- 工具 ----
  function pad(n) { return (n < 10 ? '0' : '') + n }
  function fmtBytes(n) {
    if (n === null || n === undefined || !isFinite(n) || n < 0) return '—'
    if (n === 0) return '0 B'
    var u = ['B', 'KB', 'MB', 'GB', 'TB']
    var i = Math.max(0, Math.min(u.length - 1, Math.floor(Math.log(n) / Math.log(1024))))
    var x = n / Math.pow(1024, i)
    var digits = (i === 0 || x >= 999.95) ? 0 : (i >= 3 && x < 9.995) ? 2 : 1
    return x.toFixed(digits) + ' ' + u[i]
  }
  var CC = { HK: '香港', SG: '新加坡', TW: '台湾', JP: '日本', US: '美国', KR: '韩国', GB: '英国', DE: '德国', CN: '中国', CA: '加拿大', AU: '澳洲', FR: '法国', MO: '澳门', NL: '荷兰', IN: '印度', TR: '土耳其', RU: '俄罗斯', BR: '巴西' }
  function ccFlag(cc) {
    cc = String(cc || '').toUpperCase()
    if (!/^[A-Z]{2}$/.test(cc)) return ''
    return String.fromCodePoint(127397 + cc.charCodeAt(0)) + String.fromCodePoint(127397 + cc.charCodeAt(1))
  }
  function latency() {
    var opts = (st.groups && st.groups[st.group]) || []
    var lh = ''
    for (var i = 0; i < opts.length; i++) {
      if (opts[i] && opts[i].name === st.node) { lh = opts[i].lineHash || ''; break }
    }
    var b = lh && st.bench ? st.bench[lh] : null
    if (b && typeof b.lastTestScoreInMS === 'number' && b.lastTestScoreInMS > 0 && b.lastTestScoreInMS < 60000) {
      return Math.round(b.lastTestScoreInMS)
    }
    return null
  }
  function traffic() {
    var t = st.traffic
    if (!t) return null
    var iface = t.interface || {}, conn = t.connector || {}
    var src = Object.keys(iface).length ? iface : conn
    var inB = 0, outB = 0, k
    for (k in src) { inB += Number(src[k].in) || 0; outB += Number(src[k].out) || 0 }
    var list = []
    for (k in conn) {
      var b = (Number(conn[k].in) || 0) + (Number(conn[k].out) || 0)
      if (b > 0) list.push({ name: k, bytes: b })
    }
    list.sort(function (a, b) { return b.bytes - a.bytes })
    return { inB: inB, outB: outB, top: list }
  }
  function exitRisk(x) {
    var s = x.security || {}, c = x.connection || {}
    if (typeof s.is_proxy !== 'boolean' || typeof s.is_vpn !== 'boolean' || typeof s.is_tor_exit !== 'boolean') return null
    var dc = c.is_hosting === true || s.is_hosting === true
    var mobile = c.is_mobile === true
    var n = (s.is_proxy ? 1 : 0) + (s.is_vpn ? 1 : 0)
    var sc = dc ? 78 : mobile ? 92 : 72
    sc -= (dc ? 8 : 0) + (s.is_tor_exit ? 55 : 0) + (n === 2 ? 30 : n === 1 ? 16 : 0)
    if (mobile && n === 0 && !s.is_tor_exit) sc += 3
    if (sc < 0) sc = 0
    var risk = (s.is_tor_exit || sc < 45 || (n === 2 && sc < 60)) ? '高风险' : (sc < 75 || dc || n) ? '中风险' : '低风险'
    return { score: sc, risk: risk }
  }

  // ---- 文本 ----
  function shortBytes(n) {
    if (n === null || n === undefined || !isFinite(n) || n < 0) return '—'
    if (n >= 1099511627776) return (n / 1099511627776).toFixed(1) + 'T'
    if (n >= 1073741824) { var g = n / 1073741824; return (g >= 100 ? g.toFixed(0) : g.toFixed(1)) + 'G' }
    if (n >= 1048576) return (n / 1048576).toFixed(0) + 'M'
    if (n >= 1024) return (n / 1024).toFixed(0) + 'K'
    return Math.round(n) + 'B'
  }
  function shortNode(name) {
    var s = String(name || '').replace(/\s*ˣ.*$/, '').trim()
    return s || '—'
  }
  function shortName(name) {
    var s = String(name || '')
    if (s === 'DIRECT') return '直连'
    if (s === 'Tailscalenet') return 'Tailscale'
    return s.length > 10 ? s.slice(0, 10) : s
  }

  function render() {
    var now = new Date()
    var MODE = { rule: '自动分流', proxy: '全局代理', direct: '全局直连' }
    var title = 'Surge Radar · ' + pad(now.getHours()) + ':' + pad(now.getMinutes())
    var lines = []

    if (!st.groups && !st.traffic && !st.metrics) {
      return {
        title: title,
        content: '读不到 Surge HTTP API（127.0.0.1:6171）\n检查 http-api 是否开启、X-Key 是否一致',
        style: 'error'
      }
    }

    var head = MODE[st.mode] || st.mode || '—'
    if (st.group) head += ' · ' + st.group + ' → ' + shortNode(st.node)
    lines.push(head)

    var lat = latency()
    var mt = st.metrics || {}
    var bits = []
    if (lat !== null) bits.push('⚡' + lat + 'ms')
    if (mt.active !== null && mt.active !== undefined) bits.push('活跃' + mt.active)
    if (mt.mem !== null && mt.mem !== undefined) bits.push('内存' + shortBytes(mt.mem))
    if (bits.length) lines.push(bits.join(' · '))

    var tr = traffic()
    var bits2 = []
    if (tr) bits2.push('↓' + shortBytes(tr.inB) + ' ↑' + shortBytes(tr.outB))
    if (st.exit && st.exit.ip) {
      var cc = st.exit.geo && (st.exit.geo.country_code || st.exit.geo.declared_country_code)
      var r = exitRisk(st.exit)
      var ex = (cc ? ccFlag(cc) + ' ' : '') + st.exit.ip
      if (r) ex += ' ' + r.risk + r.score
      bits2.push(ex)
    }
    if (bits2.length) lines.push(bits2.join(' · '))

    if (tr && tr.top.length) {
      var parts = tr.top.slice(0, 3).map(function (x) { return shortName(x.name) + ' ' + shortBytes(x.bytes) })
      lines.push('流量 ' + parts.join('｜'))
    }

    return { title: title, content: lines.join('\n'), icon: 'waveform.path.ecg', 'icon-color': '#166CC0' }
  }
})()
