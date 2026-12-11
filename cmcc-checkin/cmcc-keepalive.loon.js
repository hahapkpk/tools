/**
 * 中国移动 App 会话保活（Loon Cron Script）
 *
 * 每小时重放一次 App 自己抓到的 refreshSession 请求，保持 JSESSIONID
 * 会话不过夜失效。请求模板由 cmcc-capture.loon.js 自动保存，不需要手填。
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
    console.log("[CMCC] store write failed: " + error);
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

function alertOnce(title, body) {
  var today = todayText();
  if (readStore(KEY_ALERT_DATE) === today) return;
  writeStore(KEY_ALERT_DATE, today);
  try {
    $notification.post("中国移动签到", title, body);
  } catch (error) {
    console.log("[CMCC] notification failed: " + error);
  }
}

function main() {
  var argument =
    typeof $argument === "undefined" ? null : $argument;
  var arg = parseArgument(argument);
  var node = arg.node || "DIRECT";
  var url = readStore(KEY_REFRESH_URL);
  var body = readStore(KEY_REFRESH_BODY);
  var xs = readStore(KEY_REFRESH_XS);
  var cookie = readStore(KEY_REFRESH_COOKIE) || readStore(KEY_TOKEN);
  if (!url || !body || !xs || !cookie) {
    console.log("[CMCC] keepalive skipped: template not captured yet");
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
      node: node,
      timeout: 20000,
      "auto-cookie": false,
      "auto-redirect": false,
      insecure: true,
      alpn: "h1",
    },
    function (error, response, data) {
      if (error) {
        console.log("[CMCC] keepalive error: " + error);
        alertOnce("会话保活失败", "网络错误: " + String(error));
        $done();
        return;
      }
      var status = response ? Number(response.status) : 0;
      var size = data
        ? Number(data.length || data.byteLength || String(data).length)
        : 0;
      if (status === 200 && size > 0 && size < 150) {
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
            writeStore(KEY_TOKEN, merged);
            console.log("[CMCC] keepalive cookie updated");
          }
        }
        console.log("[CMCC] keepalive ok");
      } else {
        console.log(
          "[CMCC] keepalive check failed: HTTP " +
            status +
            " size " +
            size
        );
        alertOnce(
          "会话保活失败",
          "HTTP " +
            status +
            "，响应长度 " +
            size +
            "。登录态已失效，打开一次中国移动 App 即可刷新；主签到会在 06:00-11:30 的重试窗口自动补签。"
        );
      }
      $done();
    }
  );
}

main();
