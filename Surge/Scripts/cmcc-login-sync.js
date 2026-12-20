/**
 * 中国移动 APP 登录响应同步（Surge http-response Script）
 *
 * 为什么需要它：
 * cmcc-capture.js 抓的是 appTokenLogin 请求里的 jwtToken，那份令牌已被 App 在同一次
 * 请求中用掉，脚本再拿去重放只会得到“APP登录状态已过期，请重新登录后访问活动~”。
 * 服务端在响应里会下发轮换后的新 jwt（data.jwt），App 之后一直用它，所以这里把响应
 * 里的凭据写回 $persistentStore，让签到脚本拿到的就是 App 正在用的那一份。
 *
 * 只读取响应，不改写响应，不上传任何数据。
 */

var KEY_JWT = "cmcc_jwt_token";
var KEY_TOKEN = "cmcc_session_token";
var KEY_CHECK_ID = "cmcc_user_check_id";
var KEY_LOGIN_PAGE = "cmcc_login_page_url";
var KEY_SYNC_AT = "cmcc_login_sync_at";
var KEY_REFRESH_COOKIE = "cmcc_refresh_cookie";
// 由「移动签到补」和「移动周三充值补」各自消费：登录成功即补签、补打卡。
var KEY_KICK = "cmcc_kick";
var KEY_WED_KICK = "cmcc_wed_kick";
var LOGIN_RE = /^https:\/\/wx\.10086\.cn\/qwhdsso\/appTokenLogin(?:\?|$)/;

function readValue(key) {
  var value = $persistentStore.read(key);
  return value === null || value === undefined ? "" : String(value);
}

function writeValue(key, value) {
  var text = value === null || value === undefined ? "" : String(value);
  text = text.replace(/^\s+|\s+$/g, "");
  if (!text) return false;
  try {
    $persistentStore.write(text, key);
    return true;
  } catch (error) {
    return false;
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

function bodyText(body) {
  if (body === null || body === undefined) return "";
  if (typeof body === "string") return body;
  if (typeof ArrayBuffer !== "undefined" && body instanceof ArrayBuffer) {
    body = new Uint8Array(body);
  }
  if (typeof TextDecoder !== "undefined") {
    try {
      return new TextDecoder("utf-8").decode(body);
    } catch (error) {
      // fall through
    }
  }
  var binary = "";
  for (var i = 0; i < body.length; i++) {
    binary += String.fromCharCode(body[i]);
  }
  try {
    return decodeURIComponent(escape(binary));
  } catch (error) {
    return binary;
  }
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
    if (/^(path|domain|expires|max-age|secure|httponly|samesite)$/i.test(key)) {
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
  for (var j = 0; j < newParts.length; j++) add(newParts[j].split(";")[0]);
  var pairs = [];
  for (var k = 0; k < order.length; k++) {
    pairs.push(order[k] + "=" + map[order[k]]);
  }
  return pairs.join("; ");
}

function main() {
  if (typeof $response === "undefined") {
    $done({});
    return;
  }
  var url = String(
    (typeof $request !== "undefined" && $request && $request.url) || ""
  );
  if (!LOGIN_RE.test(url)) {
    $done({});
    return;
  }
  var status = $response.status ? Number($response.status) : 0;
  var text = bodyText($response.body);
  var json = null;
  try {
    json = JSON.parse(text);
  } catch (error) {
    json = null;
  }
  var code = json && json.code !== undefined && json.code !== null
    ? String(json.code)
    : "";
  var data =
    json && json.data && typeof json.data === "object" ? json.data : {};
  var stored = [];
  var kicked = false;

  if (code === "SUCCESS") {
    if (writeValue(KEY_JWT, data.jwt || (json && json.jwt))) {
      stored.push("jwt");
      // 凭据刚刷新，立刻让两个全天候 cron 各跑一次。
      var now = String(Date.now());
      kicked = writeValue(KEY_KICK, now);
      writeValue(KEY_WED_KICK, now);
    }
    var token = String(data.token || "");
    if (token && /JSESSIONID=|ticketID=/.test(token) &&
        writeValue(KEY_TOKEN, token)) {
      stored.push("token");
    }
    if (writeValue(KEY_CHECK_ID, data.userCheckId)) stored.push("userCheckId");
    if (writeValue(KEY_LOGIN_PAGE, data.url)) stored.push("pageUrl");
  }

  var setCookie = headerValue($response.headers, "set-cookie");
  if (setCookie && /JSESSIONID=/.test(setCookie)) {
    var merged = mergeCookie(
      readValue(KEY_REFRESH_COOKIE) || readValue(KEY_TOKEN),
      setCookie
    );
    if (merged && merged !== readValue(KEY_REFRESH_COOKIE)) {
      writeValue(KEY_REFRESH_COOKIE, merged);
      if (/JSESSIONID=/.test(readValue(KEY_TOKEN))) {
        writeValue(KEY_TOKEN, merged);
      }
      stored.push("cookie");
    }
  }

  if (stored.length) writeValue(KEY_SYNC_AT, String(Date.now()));
  console.log(
    "[CMCC] login response sync: " +
      (stored.join(",") || "no-credential") +
      " code=" + (code || "-") +
      " HTTP " + status +
      (kicked ? " kick" : "")
  );
  $done({});
}

main();
