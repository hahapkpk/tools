/**
 * 中国移动 APP 每日签到（Surge Cron Script）
 *
 * 仓库：https://github.com/hahapkpk/tools
 *
 * 说明：
 * - 在 Surge 内首次打开中国移动并进入签到页面；
 * - 凭据保存在 Surge 的 $persistentStore，之后自动复用；
 * - 省份、城市、活动 ID、渠道 ID、签到接口均可自动抓取，留空时使用默认值；
 * - 登录顺序：jwt-only → token-only；失败前会先尝试 refreshSession 续期；
 * - jwtToken 每次登录会轮换，脚本会自动写回；
 * - 活动 Cookie 仅在本次执行内显式传给同源活动接口。
 */

var DEFAULT_ACTIVITY_ID = "1021122301";
var DEFAULT_CHANNEL_ID = "P00000132551";
var SSO_BASE = "https://wx.10086.cn/qwhdsso";
var DEFAULT_DOMARK_URL =
  "https://wx.10086.cn/qwhdhub/api/mark/mark31/domark";
var API_MARK = "https://wx.10086.cn/qwhdhub/api/mark/mark31";
var MAX_AWARDS = 10;
var USER_AGENT =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) " +
  "AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148/wkwebview " +
  "leadeon/12.5.9/CMCCIT";
var REQUEST_TIMEOUT = 20; // Surge uses seconds.

var KEY_JWT = "cmcc_jwt_token";
var KEY_TOKEN = "cmcc_session_token";
var KEY_YX = "cmcc_yx";
var KEY_CHECK_ID = "cmcc_user_check_id";
var KEY_PROVINCE = "cmcc_province_code";
var KEY_CITY = "cmcc_city_code";
var KEY_ACTIVITY_ID = "cmcc_activity_id";
var KEY_CHANNEL_ID = "cmcc_channel_id";
var KEY_DOMARK_URL = "cmcc_domark_url";
var KEY_NODE = "cmcc_node";
var KEY_ARG_JWT = "cmcc_arg_jwt";
var KEY_ARG_TOKEN = "cmcc_arg_token";
var KEY_REFRESH_URL = "cmcc_refresh_url";
var KEY_REFRESH_BODY = "cmcc_refresh_body";
var KEY_REFRESH_XS = "cmcc_refresh_xs";
var KEY_REFRESH_XQEN = "cmcc_refresh_xqen";
var KEY_REFRESH_UA = "cmcc_refresh_ua";
var KEY_REFRESH_COOKIE = "cmcc_refresh_cookie";
var KEY_SIGNED_DATE = "cmcc_checkin_date";
var KEY_CLAIM_DATE = "cmcc_claim_date";
var KEY_FAIL_NOTIFY = "cmcc_checkin_fail_notify";
var KEY_ATTEMPT_DATE = "cmcc_attempt_date";
var KEY_ATTEMPT_COUNT = "cmcc_attempt_count";
var KEY_SIGNED_NOTIFY_DATE = "cmcc_signed_notify_date";
var KEY_LOGIN_ALERT = "cmcc_login_alert_date";
// 只有这几种结果需要人动手：打开 App 让脚本重新抓一次凭据。
var LOGIN_EXPIRED = /GOTO_LOGIN|登录状态已过期|登录已过期|需要去登录/;
// One short-lived lease shared by both activity scripts. Crash recovery after timeout.
var lease = "";
var leaseKey = "cmcc_activity_lease_v2";
var scheduled = false;
var lastSlot = 11 * 60 + 30;
var nextKey = KEY_ATTEMPT_COUNT + "_next_v2";
// CMCC-7 在 App 登录成功的瞬间写入 kick，全天的 cron 立刻用最新鲜的凭据补签。
var kickKey = "cmcc_kick";
var kickTtl = 30 * 60 * 1000;
var kickRun = false;

// 只处理 30 分钟内产生的 kick，其余一律清掉，避免半夜补签拿着过期凭据硬跑。
function armKick() {
  var at = Number(readStore(kickKey) || 0);
  writeStore(kickKey, "");
  if (!at) return false;
  if (Date.now() - at > kickTtl) {
    log("kick stale");
    return false;
  }
  if (readStore(KEY_SIGNED_DATE) === today() && readStore(KEY_CLAIM_DATE) === today()) {
    log("kick signed");
    return false;
  }
  // kick 不占用定时重试的 5 次预算。
  scheduled = false;
  log("kick fired");
  return true;
}

function startRun() {
  var args = parseArgument(typeof $argument === "undefined" ? "" : $argument);
  scheduled = args.scheduled === "1" ||
    (!args.scheduled && typeof $script !== "undefined" && $script.type === "cron");
  kickRun = args.kick === "1";
  if (kickRun && !armKick()) return finish();
  var now = Date.now();
  var date = new Date(now);
  var minute = date.getHours() * 60 + date.getMinutes();
  if (scheduled && readStore(KEY_ATTEMPT_DATE) === today() && Number(readStore(KEY_ATTEMPT_COUNT)) >= MAX_RETRIES && readStore(nextKey)) return finish();
  if (scheduled && readStore(KEY_ATTEMPT_DATE) === today() &&
      minute < lastSlot && Number(readStore(nextKey)) > now) {
    console.log("[CMCC] retry deferred");
    return finish();
  }
  var expires = Number(readStore(leaseKey).split(":")[0]);
  if (expires > now && expires <= now + 310000) {
    console.log("[CMCC] activity busy");
    return finish();
  }
  lease = (now + 310000) + ":" + Math.random();
  writeStore(leaseKey, lease);
  if (readStore(leaseKey) !== lease) return finish();
  main();
}

var MAX_RETRIES = 5;

var finished = false;

function log(message) {
  // Only fixed event labels may leave the script.
  var match = /^(login (?:jwt|token) (?:success|failed)|retry attempt \d+\/\d+|result (?:success|failure|already)|FINAL FAIL|RETRY|kick (?:fired|stale|signed)|markstatus GOTO_LOGIN|QWHD_SESSION_TOKEN captured|activity page opened|今日已签到|今日已打卡|refreshSession (?:confirmed|unknown|denied|failed|transport)|[0-5]\/[45] [a-zA-Z]+)/.exec(message);
  if (match) console.log("[CMCC] " + match[0]);
}

function finish() {
  if (finished) return;
  finished = true;
  if (lease && readStore(leaseKey) === lease) writeStore(leaseKey, "");
  $done();
}

function notify(title, subtitle, body) {
  if (finished) return;
  try {
    var safe = String(body).replace(/https?:\/\/\S+|[A-Za-z0-9_+/=-]{20,}|\d{11,}/g, "[隐藏]");
    $notification.post(title, subtitle, safe.slice(0, 240));
  } catch (error) {
    log("notification failed: " + error);
  }
}

function failureMessage(step, reason, detail) {
  var info = String(reason || "") + " " + String(detail || "");
  var hint = LOGIN_EXPIRED.test(info) || /缺少|凭据/.test(info) ?
    "请在中国移动 App 重新登录并打开活动页" :
    /限流|GWT_LIMITED/.test(info) ? "活动繁忙，稍后再试" :
    "请检查网络、证书及活动状态";
  return step + " · " + hint;
}

function isFinalRetry() {
  var now = new Date();
  var minutes = now.getHours() * 60 + now.getMinutes();
  return !scheduled || minutes >= lastSlot || minutes < 360 ||
    Number(readStore(KEY_ATTEMPT_COUNT)) >= MAX_RETRIES;
}

function beginAttempt(date) {
  if (!scheduled) return;
  var count =
    readStore(nextKey) && readStore(KEY_ATTEMPT_DATE) === date
      ? Number(readStore(KEY_ATTEMPT_COUNT) || 0)
      : 0;
  count += 1;
  // 06:00, 06:30, 07:30, 09:30 and the final slot (+10 min for Wednesday).
  var wait = [30, 60, 120, 120][Math.min(count - 1, 3)];
  writeStore(nextKey, String(Math.floor(Date.now() / 60000) * 60000 + wait * 60000));
  writeStore(KEY_ATTEMPT_DATE, date);
  writeStore(KEY_ATTEMPT_COUNT, String(count));
  log("retry attempt " + count + "/" + MAX_RETRIES);
}

function failNow(step, reason, detail, subtitle) {
  var message = failureMessage(step, reason, detail);
  log("FINAL FAIL " + message);
  if (readStore(KEY_FAIL_NOTIFY) === today()) {
    log("failure notification already sent today");
    return finish();
  }
  writeStore(KEY_FAIL_NOTIFY, today());
  notify(
    "中国移动签到失败",
    subtitle || (scheduled ? "重试已结束" : "手动执行失败"),
    message
  );
  finish();
}

function fail(step, reason, detail) {
  var message = failureMessage(step, reason, detail);
  if (LOGIN_EXPIRED.test(String(reason) + " " + String(detail))) {
    loginExpiredNotice();
  }
  if (!kickRun && !isFinalRetry()) {
    log(
      "RETRY " +
        message +
        "（本次不通知，等待下一次定时重试）"
    );
    finish();
    return;
  }
  failNow(step, reason, detail, kickRun ? "自动补签失败" : "");
}

function notifySigned(date, subtitle, lines) {
  if (readStore(KEY_SIGNED_NOTIFY_DATE) === date) {
    log("signed notification already sent today");
    return;
  }
  writeStore(KEY_SIGNED_NOTIFY_DATE, date);
  writeStore(KEY_FAIL_NOTIFY, "");
  notify("中国移动签到", subtitle, lines.join("\n"));
}

// 登录失效是唯一需要人动手的情况，别等到第 5 次才说：第一次失败就通知。
function loginExpiredNotice() {
  if (!scheduled) return;
  if (readStore(KEY_LOGIN_ALERT) === today()) {
    log("login expired notice already sent today");
    return;
  }
  writeStore(KEY_LOGIN_ALERT, today());
  var used = Number(readStore(KEY_ATTEMPT_COUNT) || 1);
  var left = Math.max(0, MAX_RETRIES - used);
  log("login expired, notify (" + left + " retries left)");
  notify(
    "中国移动签到 · 登录已过期",
    left > 0 ? "打开 App 一次即可恢复" : "今天的自动重试已用完",
    left > 0
      ? "打开中国移动 App，进签到活动页停 2 秒，脚本会抓到新凭据。今天还剩 " +
          left +
          " 次自动重试。"
      : "打开中国移动 App，进签到活动页停 2 秒，明天 6:00 的第一次自动签到会直接用新凭据。"
  );
}

function markSigned(date) {
  writeStore(KEY_SIGNED_DATE, date);
  writeStore(KEY_FAIL_NOTIFY, "");
  writeStore(KEY_ATTEMPT_COUNT, "0");
  writeStore(nextKey, "");
}

function markClaimed(date) {
  writeStore(KEY_CLAIM_DATE, date);
}

function claimFail(step, reason, detail) {
  var message = failureMessage(step, reason, detail);
  log("CLAIM SKIP " + message);
  finish();
}

function toText(value) {
  if (value === null || value === undefined) return "";
  return String(value).replace(/^\s+|\s+$/g, "");
}

function toBool(value) {
  if (value === true) return true;
  if (value === false || value === null || value === undefined) {
    return false;
  }
  var text = String(value).toLowerCase();
  return text === "true" || text === "1";
}

function bodyText(data) {
  if (data === null || data === undefined) return "";
  if (typeof data === "string") return data;
  if (
    typeof ArrayBuffer !== "undefined" &&
    data instanceof ArrayBuffer
  ) {
    data = new Uint8Array(data);
  }
  if (typeof TextDecoder !== "undefined") {
    try {
      return new TextDecoder("utf-8").decode(data);
    } catch (error) {
      // fall through
    }
  }
  var binary = "";
  for (var i = 0; i < data.length; i++) {
    binary += String.fromCharCode(data[i]);
  }
  try {
    return decodeURIComponent(escape(binary));
  } catch (error) {
    return binary;
  }
}

function headerValue(headers, name) {
  if (!headers) return "";
  var target = String(name).toLowerCase();
  for (var key in headers) {
    if (!Object.prototype.hasOwnProperty.call(headers, key)) continue;
    if (String(key).toLowerCase() !== target) continue;
    var value = headers[key];
    if (Object.prototype.toString.call(value) === "[object Array]") {
      return value.join("\n");
    }
    return String(value);
  }
  return "";
}

function cookieValue(setCookie, name) {
  if (!setCookie) return "";
  var escaped = String(name).replace(
    /[.*+?^${}()|[\]\\]/g,
    "\\$&"
  );
  var pattern = new RegExp(
    "(?:^|[;,\\s])" + escaped + "=([^;,\\s]+)"
  );
  var match = pattern.exec(setCookie);
  return match ? match[1] : "";
}

function mergeCookie(existing, setCookie) {
  if (!setCookie) return "";
  var map = {};
  var order = [];
  function add(part) {
    var index = part.indexOf("=");
    if (index <= 0) return;
    var key = part.slice(0, index).replace(/^\s+|\s+$/g, "");
    var value = part.slice(index + 1).replace(/^\s+|\s+$/g, "");
    if (!key) return;
    if (
      /^(path|domain|expires|max-age|secure|httponly|samesite)$/i.test(
        key
      )
    ) {
      return;
    }
    if (!Object.prototype.hasOwnProperty.call(map, key)) {
      order.push(key);
    }
    map[key] = value;
  }
  var oldParts = String(existing || "").split(";");
  for (var i = 0; i < oldParts.length; i++) add(oldParts[i]);
  var newParts = String(setCookie).split(",");
  for (var j = 0; j < newParts.length; j++) {
    add(newParts[j].split(";")[0]);
  }
  var pairs = [];
  for (var k = 0; k < order.length; k++) {
    pairs.push(order[k] + "=" + map[order[k]]);
  }
  return pairs.join("; ");
}

function pad2(value) {
  return value < 10 ? "0" + value : String(value);
}

function today() {
  var now = new Date();
  return (
    String(now.getFullYear()) +
    pad2(now.getMonth() + 1) +
    pad2(now.getDate())
  );
}

function parseArgument(argument) {
  if (argument === null || argument === undefined) return {};
  if (typeof argument === "object") return argument;
  var text = toText(argument);
  if (!text) return {};
  if (text.charAt(0) === "{") {
    try {
      return JSON.parse(text);
    } catch (error) {
      log("argument JSON parse failed: " + error);
      return {};
    }
  }
  var result = {};
  var pairs = text.split("&");
  for (var i = 0; i < pairs.length; i++) {
    var index = pairs[i].indexOf("=");
    if (index <= 0) continue;
    var key = decodeURIComponent(pairs[i].slice(0, index));
    var value = decodeURIComponent(pairs[i].slice(index + 1));
    result[key] = value;
  }
  return result;
}

function readStore(key) {
  var value = $persistentStore.read(key);
  return value === null || value === undefined ? "" : String(value);
}

function writeStore(key, value) {
  try {
    $persistentStore.write(String(value), key);
  } catch (error) {
    log("persistentStore write failed: " + error);
  }
}

// Keep activity cookies in memory for this run only, isolated from App/SSO.
var activityJar = {};
var activityCookies = ["QWHD_SESSION_TOKEN", "yx", "qwhd_center_router"];
function updateActivityCookies(headers) {
  var raw = headerValue(headers, "set-cookie");
  activityCookies.forEach(function (name) {
    var pattern = new RegExp("(?:^|[,\\n])\\s*" + name + "=([^;,\\s]*)", "g");
    var match;
    while ((match = pattern.exec(raw))) {
      if (match[1]) activityJar[name] = match[1];
      else delete activityJar[name];
    }
  });
}

function attachActivityCookies(options) {
  if (!activityJar.QWHD_SESSION_TOKEN ||
      !/^https:\/\/wx\.10086\.cn\/qwhdhub\/api\//.test(options.url)) return false;
  options["auto-cookie"] = false;
  options["auto-redirect"] = false;
  options.headers.Cookie = activityCookies.filter(function (name) {
    return !!activityJar[name];
  }).map(function (name) {
    return name + "=" + activityJar[name];
  }).join("; ");
  return true;
}

function request(method, options, callback, retried) {
  options.timeout = options.timeout || REQUEST_TIMEOUT;
  if (options["auto-cookie"] === undefined) {
    options["auto-cookie"] = true;
  }
  options["auto-redirect"] = true;
  if (!/^https:\/\/wx\.10086\.cn\//.test(options.url) && !validRefreshURL(options.url)) {
    return callback("unexpected destination");
  }
  options.insecure = false;
  if (validRefreshURL(options.url)) options["auto-redirect"] = false;
  options.alpn = "h1";
  if (!options.policy) options.policy = "DIRECT";
  var explicitCookies = attachActivityCookies(options);
  $httpClient[method](options, function (error, response, data) {
    if (explicitCookies && response) updateActivityCookies(response.headers);
    if (error && !retried && (method === "get" || /\/(markstatus|querySignActInfo)$/.test(options.url))) {
      log("request error, retry once: " + error);
      setTimeout(function () {
        request(method, options, callback, true);
      }, 2000);
      return;
    }
    callback(error, response, data);
  });
}

function actUrl(settings) {
  var activityId =
    toText(settings.activityId) || DEFAULT_ACTIVITY_ID;
  var channelId =
    toText(settings.channelId) || DEFAULT_CHANNEL_ID;
  return (
    "https://wx.10086.cn/qwhdhub/qwhdmark/" +
    activityId +
    "?channelId=" +
    channelId +
    "&yx=" +
    encodeURIComponent(toText(settings.yx))
  );
}

function ssoLoginUrl(settings) {
  return (
    SSO_BASE +
    "/login?dlwmh=true&actUrl=" +
    encodeURIComponent(actUrl(settings))
  );
}

function resolveLoginUrl(ssoUrl, loginPath) {
  if (/^https?:\/\//i.test(loginPath)) return loginPath;
  var match = /^(https?):\/\/([^/]+)(\/[^?#]*)?/.exec(ssoUrl);
  if (!match) return loginPath;
  var scheme = match[1];
  var host = match[2];
  var basePath = match[3] || "/";
  var segments = basePath.split("/");
  var contextPath = "";
  for (var i = 0; i < segments.length; i++) {
    if (segments[i]) {
      contextPath = "/" + segments[i];
      break;
    }
  }
  var path =
    loginPath.charAt(0) === "/" ? loginPath : "/" + loginPath;
  if (contextPath && path.indexOf(contextPath + "/") === 0) {
    return scheme + "://" + host + path;
  }
  return scheme + "://" + host + contextPath + path;
}

function absoluteUrl(url) {
  if (!url) return "";
  if (/^https?:\/\//i.test(url)) return url;
  if (url.charAt(0) === "/") return "https://wx.10086.cn" + url;
  return "https://wx.10086.cn/" + url;
}

function applySecret(field, storeKey, argKey, arg, settings, force) {
  var incoming = toText(arg[field]);
  if (!incoming) return;
  var lastArgument = readStore(argKey);
  if (
    force ||
    !settings[field] ||
    (lastArgument && incoming !== lastArgument)
  ) {
    settings[field] = incoming;
    writeStore(storeKey, incoming);
    writeStore(argKey, incoming);
    log(field + " updated from argument");
  }
}

function fieldState(value) {
  var text = toText(value);
  if (!text) return "缺失";
  return "已获取(" + text.length + "位)";
}

function settingsStatus(settings) {
  return [
    "jwtToken: " + fieldState(settings.jwtToken),
    "token: " + fieldState(settings.token),
    "yx: " + fieldState(settings.yx),
    "userCheckId: " + fieldState(settings.userCheckId),
    "省份: " + (toText(settings.provinceCode) || "缺失"),
    "城市: " + (toText(settings.cityCode) || "缺失"),
    "活动ID: " + (toText(settings.activityId) || "缺失"),
    "渠道ID: " + (toText(settings.channelId) || "缺失"),
    "签到接口: " + (toText(settings.domarkUrl) || "缺失"),
  ].join("\n");
}

function loadSettings(argument) {
  var arg = parseArgument(argument);
  var directFields = [
    "jwtToken",
    "token",
    "yx",
    "userCheckId",
    "provinceCode",
    "cityCode",
    "activityId",
    "channelId",
    "node",
  ];
  for (var fieldIndex = 0; fieldIndex < directFields.length; fieldIndex++) {
    var fieldName = directFields[fieldIndex];
    var directValue = toText($persistentStore.read(fieldName));
    if (!toText(arg[fieldName]) && directValue) {
      arg[fieldName] = directValue;
    }
  }
  var settings = {
    jwtToken: readStore(KEY_JWT),
    token: readStore(KEY_TOKEN),
    yx: readStore(KEY_YX),
    userCheckId: readStore(KEY_CHECK_ID),
    provinceCode: readStore(KEY_PROVINCE) || "270",
    cityCode: readStore(KEY_CITY) || "0712",
    activityId:
      readStore(KEY_ACTIVITY_ID) || DEFAULT_ACTIVITY_ID,
    channelId:
      readStore(KEY_CHANNEL_ID) || DEFAULT_CHANNEL_ID,
    domarkUrl:
      readStore(KEY_DOMARK_URL) || DEFAULT_DOMARK_URL,
    node: readStore(KEY_NODE) || "DIRECT",
  };
  var force = toBool(
    arg.force || $persistentStore.read("force")
  );

  if (toText(arg.yx)) {
    settings.yx = toText(arg.yx);
    writeStore(KEY_YX, settings.yx);
  }
  if (toText(arg.userCheckId)) {
    settings.userCheckId = toText(arg.userCheckId);
    writeStore(KEY_CHECK_ID, settings.userCheckId);
  }
  if (toText(arg.provinceCode)) {
    settings.provinceCode = toText(arg.provinceCode);
    writeStore(KEY_PROVINCE, settings.provinceCode);
  }
  if (toText(arg.cityCode)) {
    settings.cityCode = toText(arg.cityCode);
    writeStore(KEY_CITY, settings.cityCode);
  }
  if (toText(arg.activityId)) {
    settings.activityId = toText(arg.activityId);
    writeStore(KEY_ACTIVITY_ID, settings.activityId);
  }
  if (toText(arg.channelId)) {
    settings.channelId = toText(arg.channelId);
    writeStore(KEY_CHANNEL_ID, settings.channelId);
  }
  if (toText(arg.node)) {
    settings.node = toText(arg.node);
    writeStore(KEY_NODE, settings.node);
  }

  applySecret("jwtToken", KEY_JWT, KEY_ARG_JWT, arg, settings, force);
  applySecret("token", KEY_TOKEN, KEY_ARG_TOKEN, arg, settings, force);


  return settings;
}

function currentCookie() {
  return readStore(KEY_REFRESH_COOKIE) || readStore(KEY_TOKEN);
}

function validRefreshURL(url) {
  return /^https:\/\/client\.app\.coc\.10086\.cn\/biz-orange\/DN\/refreshSession(?:\?|$)/.test(url);
}

// Opaque replies (including the observed 88 and 216 byte bodies) prove nothing.
function refreshState(status, body) {
  if (status === 401 || status === 403) return "denied";
  if (status !== 200) return "transport";
  var obj;
  try { obj = JSON.parse(String(body)); } catch (_) { return "unknown"; }
  if (!obj || typeof obj !== "object") return "unknown";
  var code = String(obj.code == null ? obj.retCode : obj.code);
  if (/^(GOTO_LOGIN|NOT_LOGIN|LOGIN_EXPIRED|401)$/.test(code)) return "denied";
  if (obj.success === false || code === "FAILED") return "failed";
  if (/^(000000|SUCCESS)$/.test(code) ||
      (obj.success === true && /^(undefined|0|200)$/.test(code))) return "confirmed";
  return "unknown";
}

function refreshSession(settings, callback) {
  var url = readStore(KEY_REFRESH_URL);
  var body = readStore(KEY_REFRESH_BODY);
  var xs = readStore(KEY_REFRESH_XS);
  var cookie = currentCookie();
  if (!validRefreshURL(url) || !body || !xs || !cookie) {
    log("refreshSession skipped: no captured template");
    if (callback) callback(false, "no-capture");
    return;
  }
  var headers = {
    Accept: "*/*",
    "Accept-Encoding": "deflate",
    "Accept-Language": "zh-Hans-CN;q=1, en-CN;q=0.9",
    "Content-Type": "application/Json",
    Cookie: cookie,
    "User-Agent":
      readStore(KEY_REFRESH_UA) ||
      "ChinaMobile/12.5.9 (iPhone; iOS 27.2.1; Scale/3.00)",
    "x-qen": readStore(KEY_REFRESH_XQEN) || "14",
    xs: xs,
    "x-sign": "00000000000000000000000000000000",
    "x-nonce": String(
      Math.floor(10000000 + Math.random() * 90000000)
    ),
    "x-token": "AAAA",
    "x-time": String(Date.now()),
  };
  request(
    "post",
    {
      url: url,
      headers: headers,
      body: body,
      policy: settings.node,
      "auto-cookie": false,
    },
    function (error, response, data) {
      if (error) {
        log("refreshSession error: " + error);
        if (callback) callback(false, String(error));
        return;
      }
      var status = response ? Number(response.status) : 0;
      var state = refreshState(status, bodyText(data));
      log("refreshSession " + state);
      if (state === "confirmed" || (state === "unknown" && status === 200 &&
          /(?:^|[,\n]\s*)JSESSIONID=[^;,\s]+/i.test(headerValue(response.headers, "set-cookie")))) {
        var setCookie = headerValue(
          response && response.headers,
          "set-cookie"
        );
        if (setCookie) {
          var merged = mergeCookie(
            readStore(KEY_REFRESH_COOKIE) || readStore(KEY_TOKEN),
            setCookie
          );
          if (merged && merged !== readStore(KEY_REFRESH_COOKIE)) {
            writeStore(KEY_REFRESH_COOKIE, merged);
            if (/(?:^|;\s*)JSESSIONID=/.test(readStore(KEY_TOKEN))) {
              writeStore(KEY_TOKEN, merged);
              settings.token = merged;
            }
            log("refreshSession cookie updated");
          }
        }
      }
      if (callback) callback(state === "confirmed", state);
    }
  );
}

function step0(settings, callback) {
  log("0/4 refreshSession");
  refreshSession(settings, function (ok, detail) {
    if (!ok) {
      log("refreshSession not confirmed: " + detail);
    }
    callback();
  });
}

function step1(settings, date, onSuccess, onFailure) {
  var failFn = onFailure || fail;
  log("1/4 open sso login page");
  request(
    "get",
    {
      url: ssoLoginUrl(settings),
      headers: {
        Accept:
          "text/html,application/xhtml+xml,application/xml;" +
          "q=0.9,*/*;q=0.8",
        "User-Agent": USER_AGENT,
        "Accept-Language": "zh-CN,zh-Hans;q=0.9",
      },
      policy: settings.node,
    },
    function (error, response, data) {
      if (error) return failFn("登录页", String(error));
      var status = response ? Number(response.status) : 0;
      if (status !== 200) {
        return failFn(
          "登录页",
          "HTTP " + status,
          bodyText(data)
        );
      }
      var html = bodyText(data);
      var match = /var\s+loginPath\s*=\s*['"]([^'"]+)['"]/.exec(
        html
      );
      if (!match) {
        return failFn("登录页", "未找到 loginPath", html);
      }
      var loginPath = match[1].replace(/&amp;/g, "&");
      step2(
        settings,
        date,
        resolveLoginUrl(ssoLoginUrl(settings), loginPath),
        onSuccess,
        onFailure
      );
    }
  );
}

function loginOnce(settings, loginUrl, jwtToken, token, callback) {
  var payload = {
    jwtToken: jwtToken,
    token: token,
    provinceCode: settings.provinceCode,
    cityCode: settings.cityCode,
    userCheckId: settings.userCheckId,
    carrierOperator: "002",
    appVersionCode: "12.5.9",
    took: 31,
  };
  request(
    "post",
    {
      url: loginUrl,
      headers: {
        Accept: "*/*",
        "Content-Type": "application/json;charset=UTF-8",
        Origin: "https://wx.10086.cn",
        "User-Agent": USER_AGENT,
        Referer: ssoLoginUrl(settings),
        "Accept-Language": "zh-CN,zh-Hans;q=0.9",
      },
      body: JSON.stringify(payload),
      policy: settings.node,
    },
    function (error, response, data) {
      if (error) {
        return callback({
          ok: false,
          reason: String(error),
          detail: "",
        });
      }
      var status = response ? Number(response.status) : 0;
      var text = bodyText(data);
      var result;
      try {
        result = JSON.parse(text);
      } catch (parseError) {
        return callback({
          ok: false,
          reason: "返回非 JSON（HTTP " + status + "）",
          detail: text,
        });
      }
      if (!result || result.code !== "SUCCESS") {
        return callback({
          ok: false,
          reason:
            (result && (result.msg || result.code)) || "未知错误",
          detail: text,
        });
      }
      callback({
        ok: true,
        info: result.data || {},
        detail: text,
      });
    }
  );
}

function step2(settings, date, loginUrl, onSuccess, onFailure) {
  var failFn = onFailure || fail;
  var nextStep =
    onSuccess ||
    function (nextSettings, nextDate, pageUrl) {
      step3(nextSettings, nextDate, pageUrl);
    };
  var attempts = [];
  if (settings.jwtToken) {
    attempts.push({
      label: "jwt",
      jwtToken: settings.jwtToken,
      token: "",
    });
  }
  if (settings.token) {
    attempts.push({
      label: "token",
      jwtToken: null,
      token: settings.token,
    });
  }
  var index = 0;
  var lastDetail = "";
  var lastReason = "";

  function next() {
    if (index >= attempts.length) {
      return failFn(
        "登录接口",
        lastReason || "jwt/token 均登录失败",
        lastDetail
      );
    }
    var attempt = attempts[index++];
    log("2/4 appTokenLogin (" + attempt.label + ")");
    loginOnce(
      settings,
      loginUrl,
      attempt.jwtToken,
      attempt.token,
      function (result) {
        if (!result.ok) {
          lastReason = result.reason;
          lastDetail = result.detail;
          log("login " + attempt.label + " failed: " + result.reason);
          return next();
        }
        var info = result.info || {};
        if (!info.url) {
          return failFn("登录接口", "缺少签到页 URL", result.detail);
        }
        if (info.jwt && String(info.jwt) !== settings.jwtToken) {
          settings.jwtToken = String(info.jwt);
          writeStore(KEY_JWT, settings.jwtToken);
          log("jwtToken rotated and saved");
        }
        log("login " + attempt.label + " success");
        nextStep(settings, date, absoluteUrl(String(info.url)));
      }
    );
  }

  next();
}

function captureDomarkUrl(settings, html) {
  if (!html) return;
  var match = /["']([^"']*\/api\/mark\/mark\d+\/domark[^"']*)["']/.exec(
    html
  );
  if (!match) return;
  var url = match[1].replace(/\\\//g, "/");
  if (!/^https?:\/\//i.test(url)) {
    url =
      "https://wx.10086.cn" +
      (url.charAt(0) === "/" ? url : "/" + url);
  }
  if (url === settings.domarkUrl) return;
  settings.domarkUrl = url;
  writeStore(KEY_DOMARK_URL, url);
  log("domark url captured: " + url);
}

function step3(settings, date, pageUrl, onSuccess, onFailure) {
  var failFn = onFailure || fail;
  var nextStep =
    onSuccess ||
    function () {
      step4(settings, date);
    };
  log("3/4 open check-in page");
  request(
    "get",
    {
      url: pageUrl,
      headers: {
        Accept:
          "text/html,application/xhtml+xml,application/xml;" +
          "q=0.9,*/*;q=0.8",
        "User-Agent": USER_AGENT,
        Referer: ssoLoginUrl(settings),
        "Accept-Language": "zh-CN,zh-Hans;q=0.9",
      },
      policy: settings.node,
    },
    function (error, response, data) {
      if (error) return failFn("签到页", String(error));
      var status = response ? Number(response.status) : 0;
      var html = bodyText(data);
      if (status !== 200) {
        return failFn("签到页", "HTTP " + status, html);
      }
      activityJar = {};
      if (/^https:\/\/wx\.10086\.cn\//.test(pageUrl)) {
        updateActivityCookies(response.headers);
      }
      captureDomarkUrl(settings, html);
      var setCookie = headerValue(response.headers, "set-cookie");
      var sessionToken = cookieValue(
        setCookie,
        "QWHD_SESSION_TOKEN"
      );
      if (setCookie && !sessionToken) {
        return failFn(
          "签到页",
          "Set-Cookie 中没有 QWHD_SESSION_TOKEN",
          html
        );
      }
      if (sessionToken) {
        log("QWHD_SESSION_TOKEN captured");
      } else {
        log("Set-Cookie not exposed; rely on Surge auto-cookie");
      }
      nextStep();
    }
  );
}

function classify(text, httpStatus) {
  if (httpStatus < 200 || httpStatus >= 300) return "failure";
  if (/HAVE_MARKED|今日已签到|无法再次签到/.test(text)) {
    return "already";
  }
  if (
    /"code"\s*:\s*"SUCCESS"|"success"\s*:\s*true|"status"\s*:\s*"SUCCESS"|签到成功/.test(
      text
    )
  ) {
    return "success";
  }
  if (
    /GOTO_LOGIN|DATE_ERROR|"code"\s*:\s*"FAILED"|签到失败/.test(
      text
    )
  ) {
    return "failure";
  }
  if (httpStatus >= 200 && httpStatus < 300) return "unknown";
  return "failure";
}

function signSummary(text) {
  var json = parseJsonObject(text);
  if (!json) return "";
  var status = toText(json.status);
  var msg = toText(json.msg);
  if (
    status === "PRIZE_NO_CONFIG" ||
    /未配置对应奖品/.test(msg)
  ) {
    return "签到成功但未配置奖品";
  }
  if (/HAVE_MARKED|今日已签到|无法再次签到/.test(text)) {
    return "今日已签到";
  }
  if (
    status === "SUCCESS" ||
    json.success === true ||
    /签到成功/.test(msg)
  ) {
    return "签到成功";
  }
  return "";
}

function markHeaders(settings) {
  return {
    "Content-Type": "application/json;charset=UTF-8",
    Origin: "https://wx.10086.cn",
    Referer: actUrl(settings),
    "User-Agent": USER_AGENT,
    "login-check": "1",
    "x-requested-with": "XMLHttpRequest",
  };
}

function parseJsonObject(text) {
  try {
    var value = JSON.parse(text);
    return value && typeof value === "object" ? value : null;
  } catch (error) {
    return null;
  }
}

function collectAwardIds(data) {
  var awards = [];
  var seen = {};
  var pools = [
    "taskAwardChance",
    "accumulateTaskInfo",
    "fullmarkTask",
  ];
  for (var i = 0; i < pools.length; i++) {
    var pool = data[pools[i]];
    if (!pool) continue;
    if (Object.prototype.toString.call(pool) !== "[object Array]") {
      pool = [pool];
    }
    for (var j = 0; j < pool.length; j++) {
      var task = pool[j];
      if (!task || typeof task !== "object") continue;
      var id = toText(task.id);
      if (!id || seen[id]) continue;
      var lack = task.lackDay;
      if (
        !(
          lack === null ||
          lack === undefined ||
          lack === "" ||
          lack === 0 ||
          lack === "0"
        )
      ) {
        continue;
      }
      if (toText(task.status) === "1") continue;
      seen[id] = true;
      awards.push({ id: id, task: task });
      if (awards.length >= MAX_AWARDS) return awards;
    }
  }
  return awards;
}

function awardName(task) {
  if (task && task.prize && typeof task.prize === "object") {
    var prizeName = toText(task.prize.name);
    if (prizeName) return prizeName;
  }
  if (!task) return "";
  return toText(task.lotteryText || task.prizeAlertText);
}

function claimAwards(settings, data, callback) {
  if (!data) {
    callback([]);
    return;
  }
  var awards = collectAwardIds(data);
  if (!awards.length) {
    callback([]);
    return;
  }
  var results = [];
  var index = 0;
  function next() {
    if (index >= awards.length) {
      callback(results);
      return;
    }
    var award = awards[index++];
    var fallback = awardName(award.task);
    request(
      "post",
      {
        url: API_MARK + "/taskAward/" + encodeURIComponent(award.id),
        headers: markHeaders(settings),
        body: "{}",
        policy: settings.node,
      },
      function (error, response, data) {
        if (error) {
          log("claim " + award.id + " error: " + error);
          results.push({
            id: award.id,
            ok: false,
            name: fallback,
            msg: String(error),
          });
          return next();
        }
        var status = response ? Number(response.status) : 0;
        var body = bodyText(data);
        var json = parseJsonObject(body);
        var code = json ? toText(json.code) : "";
        var msg = json ? toText(json.msg) : "";
        var info =
          json && json.data && typeof json.data === "object"
            ? json.data
            : {};
        var name = toText(info.prizeName) || fallback;
        var value = toText(info.prizeValue);
        var category = toText(info.prizeCategory);
        var unit =
          category === "FLOW" ? "MB" : category === "FEE" ? "元" : "";
        var amount = value ? value + unit : "";
        var already =
          /已领|状态异常|重复领取/.test(msg) ||
          /已领|状态异常|重复领取/.test(body);
        var ok =
          code === "SUCCESS" ||
          (json && json.success === true) ||
          /领取成功|兑换成功/.test(body) ||
          already;
        log(
          "claim " +
            award.id +
            " HTTP " +
            status +
            " " +
            (ok ? "ok" : "failed") +
            " " +
            (name || msg || body).slice(0, 120)
        );
        results.push({
          id: award.id,
          ok: ok,
          name: name,
          amount: amount,
          msg: msg,
          already: already,
        });
        next();
      }
    );
  }
  next();
}

function claimSummary(results) {
  var lines = [];
  for (var i = 0; i < results.length; i++) {
    var item = results[i];
    if (item.already) {
      lines.push(
        "已领取过：" +
          (item.name || "任务" + item.id) +
          (item.amount ? "（" + item.amount + "）" : "")
      );
    } else if (item.ok) {
      lines.push(
        "领取成功：" +
          (item.name || "任务" + item.id) +
          (item.amount ? "（" + item.amount + "）" : "")
      );
    } else {
      lines.push(
        "领取失败：任务" +
          item.id + "（稍后检查奖励页）"
      );
    }
  }
  return lines.join("\n");
}

function queryMarkStatus(settings, callback) {
  request(
    "post",
    {
      url: API_MARK + "/markstatus",
      headers: markHeaders(settings),
      body: "{}",
      policy: settings.node,
    },
    function (error, response, data) {
      if (error) {
        log("markstatus error: " + error);
        callback(null, String(error), "");
        return;
      }
      var status = response ? Number(response.status) : 0;
      var body = bodyText(data);
      var json = parseJsonObject(body);
      if (
        status !== 200 ||
        !json ||
        toText(json.code) !== "SUCCESS" ||
        !json.data
      ) {
        log(
          "markstatus failed HTTP " +
            status +
            " " +
            body.slice(0, 120)
        );
        var reason = json
          ? toText(json.msg || json.code || "HTTP " + status)
          : "HTTP " + status;
        callback(null, reason, json ? toText(json.code) : "");
        return;
      }
      callback(json.data, "", "SUCCESS");
    }
  );
}

function refreshClaimLogin(settings, date, callback) {
  step0(settings, function () {
    step1(
      settings,
      date,
      function (nextSettings, nextDate, pageUrl) {
        step3(
          nextSettings,
          nextDate,
          pageUrl,
          function () {
            callback(true);
          },
          function (step, reason) {
            log(
              "claim relogin failed at " +
                step +
                "：" +
                reason
            );
            callback(false);
          }
        );
      },
      function (step, reason) {
        log(
          "claim relogin failed at " + step + "：" + reason
        );
        callback(false);
      }
    );
  });
}

function queryMarkStatusWithLogin(
  settings,
  date,
  callback,
  refreshed
) {
  queryMarkStatus(settings, function (data, reason, code) {
    if (data) {
      callback(data, "", code);
      return;
    }
    if (!refreshed && code === "GOTO_LOGIN") {
      log("markstatus GOTO_LOGIN，刷新登录后重试");
      refreshClaimLogin(settings, date, function (ok) {
        if (!ok) {
          log("markstatus 登录刷新失败，跳过本次领奖");
          callback(null, "login-refresh-failed", code);
          return;
        }
        queryMarkStatusWithLogin(
          settings,
          date,
          callback,
          true
        );
      });
      return;
    }
    callback(null, reason, code);
  });
}

function finishAwards(settings, date, data, signText, subtitle) {
  var payload =
    data && data.data && typeof data.data === "object"
      ? data.data
      : data;
  function done(results, pending) {
    markSigned(date);
    var allOk = true;
    for (var i = 0; i < results.length; i++) {
      if (!results[i].ok) allOk = false;
    }
    if (allOk && !pending) markClaimed(date);
    var lines = [date];
    if (pending) {
      lines.push("奖励状态未确认，稍后自动复查");
    } else if (results.length) {
      lines.push(claimSummary(results));
    } else {
      lines.push("今日无额外可领奖励");
    }
    var summary = signSummary(signText);
    if (summary && summary !== subtitle && !results.length && !pending) {
      lines.push(summary.slice(0, 200));
    }
    notifySigned(date, subtitle, lines);
    finish();
  }

  if (payload) {
    claimAwards(settings, payload, function (results) {
      if (results.length) {
        done(results);
        return;
      }
      queryMarkStatusWithLogin(settings, date, function (statusData) {
        if (!statusData) {
          done([], true);
          return;
        }
        claimAwards(settings, statusData, done);
      });
    });
    return;
  }
  queryMarkStatusWithLogin(settings, date, function (statusData) {
    if (!statusData) {
      done([], true);
      return;
    }
    claimAwards(settings, statusData, done);
  });
}

function claimStatus(settings, date) {
  queryMarkStatusWithLogin(settings, date, function (data, reason) {
    if (!data) {
      log(
        "claim skipped: " +
          (reason || "markstatus 未返回有效数据")
      );
      finish();
      return;
    }
    claimAwards(settings, data, function (results) {
      var allOk = true;
      for (var i = 0; i < results.length; i++) {
        if (!results[i].ok) allOk = false;
      }
      if (allOk) markClaimed(date);
      var lines = [date];
      if (results.length) {
        lines.push(claimSummary(results));
      } else {
        lines.push("今日无额外可领奖励");
      }
      if (results.some(function (r) { return r.ok && !r.already; }) &&
          readStore(KEY_SIGNED_NOTIFY_DATE) === date && readStore("cmcc_reward_notice") !== date) {
        writeStore("cmcc_reward_notice", date);
        notify("中国移动签到", "补领奖励", lines.join("\n"));
      } else {
        notifySigned(date, "今日已签到", lines);
      }
      finish();
    });
  });
}

function claimOnly(settings, date) {
  beginAttempt(date);
  log("今日已签到，登录后检查可领奖励");
  step0(settings, function () {
    step1(
      settings,
      date,
      function (nextSettings, nextDate, pageUrl) {
        step3(
          nextSettings,
          nextDate,
          pageUrl,
          function () {
            claimStatus(nextSettings, nextDate);
          },
          claimFail
        );
      },
      claimFail
    );
  });
}

function step4(settings, date) {
  log("4/4 domark " + date);
  request(
    "post",
    {
      url: settings.domarkUrl || DEFAULT_DOMARK_URL,
      headers: markHeaders(settings),
      body: JSON.stringify({ date: date }),
      policy: settings.node,
    },
    function (error, response, data) {
      if (error) return fail("签到", String(error));
      var status = response ? Number(response.status) : 0;
      var text = bodyText(data);
      var result = classify(text, status);
      log("result " + result);
      if (
        result === "already" ||
        (result === "success" &&
          readStore(KEY_SIGNED_DATE) === date)
      ) {
        finishAwards(
          settings,
          date,
          parseJsonObject(text),
          text,
          "今日已签到"
        );
      } else if (result === "success") {
        finishAwards(
          settings,
          date,
          parseJsonObject(text),
          text,
          "签到成功"
        );
      } else if (result === "failure") {
        fail("签到", "接口返回失败", text);
      } else {
        fail("签到", "结果未知", text);
      }
    }
  );
}

function main() {
  var date = today();
  if (
    readStore(KEY_SIGNED_DATE) === date &&
    readStore(KEY_CLAIM_DATE) === date
  ) {
    log("今日已签到且奖励已处理，跳过本次重试");
    return finish();
  }
  var argument =
    typeof $argument === "undefined" ? null : $argument;
  var settings = loadSettings(argument);
  if (readStore(KEY_SIGNED_DATE) === date) {
    if (!settings.jwtToken && !settings.token) {
      log("今日已签到，但缺少登录态，无法补领奖励");
      return finish();
    }
    if (!settings.yx || !settings.userCheckId) {
      log("今日已签到，但缺少 yx/userCheckId，无法补领奖励");
      return finish();
    }
    return claimOnly(settings, date);
  }
  if (!settings.jwtToken && !settings.token) {
    return failNow(
      "配置",
      "缺少 jwtToken/token，请填写参数或先打开中国移动 App 抓取会话",
      settingsStatus(settings),
      "配置缺失"
    );
  }
  if (!settings.yx || !settings.userCheckId) {
    return failNow(
      "配置",
      "缺少 yx/userCheckId，请退出中国移动 App 重新登录抓取，或在插件参数中填写",
      settingsStatus(settings),
      "配置缺失"
    );
  }
  beginAttempt(date);
  log(
    "date " +
      date +
      " activity " +
      settings.activityId +
      " channel " +
      settings.channelId
  );
  step0(settings, function () {
    step1(settings, date);
  });
}

startRun();
