/**
 * JD 签到探针 (Surge http-request script)
 *
 * 作用：把 京东 App 打到 api.m.jd.com/client.action 的真实请求
 *      （functionId / 完整 URL / 请求体 / 关键请求头 / Cookie 是否存在）
 *      收进 $persistentStore 的环形缓冲，供之后用 evaluate_script 读出，
 *      再用 $httpClient 现场重放验证，最后固化成 cron 脚本。
 *
 * 同时把 pt_key / pt_pin 单独存一份 —— 这是京东最核心的登录凭据，
 * 也是所有签到脚本能跑的前提。
 *
 * 安全：只写不读、不改请求、不打印任何凭据到日志。$done({}) 原样放行。
 */

(function () {
  var REQ = $request || {};
  var url = REQ.url || "";
  var hdr = REQ.headers || {};
  var store = $persistentStore;

  function pick(name) {
    var lower = name.toLowerCase();
    for (var k in hdr) {
      if (k.toLowerCase() === lower) return hdr[k];
    }
    return "";
  }

  var cookie = pick("Cookie");
  var ptKey = (cookie.match(/(?:^|;\s*)pt_key=([^;]+)/) || [])[1] || "";
  var ptPin = (cookie.match(/(?:^|;\s*)pt_pin=([^;]+)/) || [])[1] || "";

  // ---- 1. 凭据快照：只要拿到 pt_key 就刷新一份 ----
  if (ptKey) {
    store.write(ptKey, "jd_pt_key");
    store.write(ptPin || "", "jd_pt_pin");
    store.write(String(Date.now()), "jd_cookie_ts");
  }

  // ---- 2. 请求记录：环形缓冲，按 functionId+body 去重，最多 40 条 ----
  var fn = "unknown";
  var m = url.match(/[?&]functionId=([^&]*)/);
  if (m) {
    try { fn = decodeURIComponent(m[1]); } catch (e) { fn = m[1]; }
  }

  var entry = {
    t: Date.now(),
    fn: fn,
    method: REQ.method || "",
    url: String(url).slice(0, 1200),
    body: String(REQ.body || "").slice(0, 1600),
    ua: pick("User-Agent").slice(0, 220),
    referer: pick("Referer").slice(0, 220),
    ctype: pick("Content-Type").slice(0, 120),
    cookieLen: cookie.length,
    hasKey: !!ptKey
  };

  var arr = [];
  try { arr = JSON.parse(store.read("jd_probe") || "[]"); } catch (e) { arr = []; }
  if (!Array.isArray(arr)) arr = [];

  arr = arr.filter(function (x) {
    return !(x && x.fn === entry.fn && x.body === entry.body);
  });
  arr.push(entry);
  if (arr.length > 40) arr = arr.slice(arr.length - 40);

  store.write(JSON.stringify(arr), "jd_probe");
  store.write(String(Date.now()), "jd_probe_ts");

  $done({});
})();
