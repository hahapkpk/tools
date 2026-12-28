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
  function render() {
    var now = new Date()
    var lines = []
    var MODE = { rule: '自动分流', proxy: '全局代理', direct: '全局直连' }
    var head = pad(now.getHours()) + ':' + pad(now.getMinutes()) + ' · ' + (MODE[st.mode] || st.mode || '未读到模式')
    if (st.group) head += ' · ' + st.group + ' → ' + (st.node || '—')
    lines.push(head)

    var lat = latency()
    if (lat !== null) lines.push('节点延迟 ' + lat + ' ms')

    var tr = traffic()
    var mt = st.metrics || {}
    var bits = []
    if (tr) bits.push('↓ ' + fmtBytes(tr.inB) + '  ↑ ' + fmtBytes(tr.outB))
    if (mt.active !== null && mt.active !== undefined) bits.push('活跃 ' + mt.active)
    if (mt.mem !== null && mt.mem !== undefined) bits.push('内存 ' + fmtBytes(mt.mem))
    if (bits.length) lines.push(bits.join(' · '))

    if (st.exit && st.exit.ip) {
      var cc = st.exit.geo && (st.exit.geo.country_code || st.exit.geo.declared_country_code)
      var org = (st.exit.network && st.exit.network.organization) || ''
      var r = exitRisk(st.exit)
      var ex = '出口 ' + st.exit.ip
      if (cc) ex += ' · ' + ccFlag(cc) + (CC[cc] || cc)
      if (org) ex += ' · ' + org
      if (r) ex += ' · ' + r.risk + ' ' + r.score
      lines.push(ex)
    }

    if (tr && tr.top.length) {
      var parts = tr.top.slice(0, 3).map(function (x) { return (x.name === 'DIRECT' ? '直连' : x.name) + ' ' + fmtBytes(x.bytes) })
      lines.push('节点流量 ' + parts.join(' · '))
    }

    if (!st.groups && !st.traffic && !st.metrics) {
      lines.push('读不到 Surge HTTP API（127.0.0.1:6171）')
      lines.push('检查 http-api 是否开启、X-Key 是否一致')
      return { title: 'Surge Radar', content: lines.join('\n'), style: 'error' }
    }
    return { title: 'Surge Radar', content: lines.join('\n'), style: 'info' }
  }
})()
