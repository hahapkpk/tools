/**
 * 中国移动 App 会话保活（Surge Cron Script）
 *
 * 每小时重放一次 App 自己抓到的 refreshSession 请求，尝试延长 JSESSIONID
 * 会话，无法解析的响应保留为未确认。请求模板由 cmcc-capture.js 自动保存，不需要手填。
 */

var KEY_REFRESH_URL = "cmcc_refresh_url";
var KEY_REFRESH_BODY = "cmcc_refresh_body";
var KEY_REFRESH_XS = "cmcc_refresh_xs";
var KEY_REFRESH_XQEN = "cmcc_refresh_xqen";
var KEY_REFRESH_UA = "cmcc_refresh_ua";
var KEY_REFRESH_COOKIE = "cmcc_refresh_cookie";
var KEY_TOKEN = "cmcc_session_token";
var KEY_ALERT_DATE = "cmcc_keepalive_alert_date";

function readStore(key) {
  var value = $persistentStore.read(key);
  return value === null || value === undefined ? "" : String(value);
}

function writeStore(key, value) {
  try {
    $persistentStore.write(String(value), key);
  } catch (error) {
    console.log("[CMCC] store write failed: ");
  }
}

function headerValue(headers, name) {
  if (!headers) return "";
  var target = String(name).toLowerCase();
  for (var key in headers) {
    if (!Object.prototype.hasOwnProperty.call(headers, key)) continue;
    if (String(key).toLowerCase() !== target) continue;
    return String(headers[key] || "");
  }
  return "";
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

function parseArgument(argument) {
  if (argument === null || argument === undefined) return {};
  if (typeof argument === "object") return argument;
  var text = String(argument);
  if (!text) return {};
  if (text.charAt(0) === "{") {
    try {
      return JSON.parse(text);
    } catch (error) {
      return {};
    }
  }
  var result = {};
  var pairs = text.split("&");
  for (var i = 0; i < pairs.length; i++) {
    var index = pairs[i].indexOf("=");
    if (index <= 0) continue;
    result[decodeURIComponent(pairs[i].slice(0, index))] =
      decodeURIComponent(pairs[i].slice(index + 1));
  }
  return result;
}

function todayText() {
  var now = new Date();
  function pad(value) {
    return value < 10 ? "0" + value : String(value);
  }
  return (
    now.getFullYear() +
    "-" +
    pad(now.getMonth() + 1) +
    "-" +
    pad(now.getDate())
  );
}

var KEY_LAST = "cmcc_keepalive_last";
var KEY_STREAK = "cmcc_keepalive_streak";
var KEY_RENEWED_AT = "cmcc_keepalive_renewed_at";

// 只记录，不报警：手机端把 refreshSession 的响应加密（实测 216 字节），200 也可能是
// "没通过"，所以 unknown 是常态。按次数报警会变成每天一次的假警报。
function heartbeat(state, renewed) {
  var now = Math.floor(Date.now() / 1000);
  writeStore(KEY_LAST, now + " " + state);
  if (renewed) {
    writeStore(KEY_STREAK, "0");
    writeStore(KEY_RENEWED_AT, String(now));
    return;
  }
  writeStore(KEY_STREAK, String(Number(readStore(KEY_STREAK) || 0) + 1));
}

function alertOnce(title, body) {
  var today = todayText();
  if (readStore(KEY_ALERT_DATE) === today) return;
  writeStore(KEY_ALERT_DATE, today);
  try {
    $notification.post("中国移动签到", title, body);
  } catch (error) {
    console.log("[CMCC] notification failed: ");
  }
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

function main() {
  if (Number(readStore("cmcc_activity_lease_v2").split(":")[0]) > Date.now()) return $done();
  var argument =
    typeof $argument === "undefined" ? null : $argument;
  var arg = parseArgument(argument);
  var node = arg.node || "DIRECT";
  var url = readStore(KEY_REFRESH_URL);
  var body = readStore(KEY_REFRESH_BODY);
  var xs = readStore(KEY_REFRESH_XS);
  var cookie = readStore(KEY_REFRESH_COOKIE) || readStore(KEY_TOKEN);
  if (!validRefreshURL(url) || !body || !xs || !cookie) {
    console.log("[CMCC] keepalive skipped: template not captured yet");
    heartbeat("skip", false);
    alertOnce("保活缺少抓包模板", "打开中国移动 App 一次即可自动恢复。");
    $done();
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
  $httpClient.post(
    {
      url: url,
      headers: headers,
      body: body,
      policy: node,
      timeout: 20,
      "auto-cookie": false,
      "auto-redirect": false,
      insecure: false,
      alpn: "h1",
    },
    function (error, response, data) {
      if (error) {
        console.log("[CMCC] keepalive error: ");
        heartbeat("error", false);
        $done();
        return;
      }
      var status = response ? Number(response.status) : 0;
      var state = refreshState(status, data);
      var renewed = false;
      console.log("[CMCC] keepalive " + state + " HTTP " + status);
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
            }
            renewed = true;
            console.log("[CMCC] keepalive cookie updated");
          }
        }
      } else if (state === "denied") {
        alertOnce("保活请求被拒绝", "请检查中国移动 App 登录状态，签到结果以活动页为准。");
      }
      heartbeat(state, renewed || state === "confirmed");
      $done();
    }
  );
}

main();
