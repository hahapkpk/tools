/**
 * 中国移动「周三充值日」连续打卡（Surge Cron Script）
 *
 * 仓库：https://github.com/hahapkpk/tools
 *
 * 流程：
 * 1. 用已保存的 jwt/token 登录 qwhdsso，拿到活动页 URL；
 * 2. 打开活动页，取得 HLWHD_SESSION_TOKEN；
 * 3. 调用 signFinishTask 完成「浏览签到活动页面」打卡；
 * 4. 调用 querySignActInfo 确认 isTodaySign=1。
 */

var DEFAULT_ACTIVITY_ID = "1024101716";
var DEFAULT_PAGE_ID = "1849008675699650560";
var DEFAULT_CHANNEL_ID = "P00000144919";
var DEFAULT_TASK_ID = "llym";
var SSO_BASE = "https://wx.10086.cn/qwhdsso";
var ACT_BASE =
  "https://wx.10086.cn/hlwyxhdhub/act-wedrecharge/";
var API_BASE =
  "https://wx.10086.cn/hlwyxhdhub/api/wedrecharge/";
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
var KEY_NODE = "cmcc_node";
var KEY_ARG_JWT = "cmcc_arg_jwt";
var KEY_ARG_TOKEN = "cmcc_arg_token";
var KEY_REFRESH_COOKIE = "cmcc_refresh_cookie";
var KEY_REFRESH_URL = "cmcc_refresh_url";
var KEY_REFRESH_BODY = "cmcc_refresh_body";
var KEY_REFRESH_XS = "cmcc_refresh_xs";
var KEY_REFRESH_XQEN = "cmcc_refresh_xqen";
var KEY_REFRESH_UA = "cmcc_refresh_ua";
var KEY_SIGNED_DATE = "cmcc_wed_signed_date";
var KEY_FAIL_NOTIFY = "cmcc_wed_fail_notify";
var KEY_ATTEMPT_DATE = "cmcc_wed_attempt_date";
var KEY_ATTEMPT_COUNT = "cmcc_wed_attempt_count";
var KEY_SIGNED_NOTIFY_DATE = "cmcc_wed_signed_notify_date";
// One short-lived lease shared by both activity scripts. Crash recovery after timeout.
var lease = "";
var leaseKey = "cmcc_activity_lease_v2";
var scheduled = false;
var lastSlot = 11 * 60 + 40;
var nextKey = KEY_ATTEMPT_COUNT + "_next_v2";
// CMCC-7 在 App 登录成功的瞬间写入 kick，全天的 cron 立刻用最新鲜的凭据补打卡。
var kickKey = "cmcc_wed_kick";
var kickTtl = 30 * 60 * 1000;
var kickRun = false;

// 只处理 30 分钟内产生的 kick，其余一律清掉，避免半夜补打卡拿着过期凭据硬跑。
function armKick() {
  var at = Number(readStore(kickKey) || 0);
  writeStore(kickKey, "");
  if (!at) return false;
  if (Date.now() - at > kickTtl) {
    log("kick stale");
    return false;
  }
  if (readStore(KEY_SIGNED_DATE) === today()) {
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
  if (match) console.log("[CMCC-WED] " + match[0]);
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
  var hint = /GOTO_LOGIN|登录状态已过期|需要去登录|缺少|凭据/.test(info) ?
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
    "周三充值日打卡失败",
    subtitle || (scheduled ? "重试已结束" : "手动执行失败"),
    message
  );
  finish();
}

function fail(step, reason, detail) {
  var message = failureMessage(step, reason, detail);
  if (!kickRun && !isFinalRetry()) {
    log(
      "RETRY " +
        message +
        "（本次不通知，等待下一次定时重试）"
    );
    finish();
    return;
  }
  failNow(step, reason, detail, kickRun ? "自动补打卡失败" : "");
}

function notifySigned(date, subtitle, lines) {
  if (readStore(KEY_SIGNED_NOTIFY_DATE) === date) {
    log("signed notification already sent today");
    return;
  }
  writeStore(KEY_SIGNED_NOTIFY_DATE, date);
  writeStore(KEY_FAIL_NOTIFY, "");
  notify("周三充值日打卡", subtitle, lines.join("\n"));
}

function markSigned(date) {
  writeStore(KEY_SIGNED_DATE, date);
  writeStore(KEY_FAIL_NOTIFY, "");
  writeStore(KEY_ATTEMPT_COUNT, "0");
  writeStore(nextKey, "");
}

function isLimited(text) {
  return /GWT_LIMITED|\[FL\]|活动太火爆|请稍后重试/.test(
    String(text || "")
  );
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
    return String(headers[key] || "");
  }
  return "";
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
    result[decodeURIComponent(pairs[i].slice(0, index))] =
      decodeURIComponent(pairs[i].slice(index + 1));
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
var activityCookies = ["HLWHD_SESSION_TOKEN", "yx", "hlwhd_center_router"];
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
  if (!activityJar.HLWHD_SESSION_TOKEN ||
      !/^https:\/\/wx\.10086\.cn\/hlwyxhdhub\/api\//.test(options.url)) return false;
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
    "活动ID: " + settings.activityId,
    "pageId: " + settings.pageId,
    "channelId: " + settings.channelId,
    "taskId: " + settings.taskId,
  ].join("\n");
}

function loadSettings(argument) {
  var arg = parseArgument(argument);
  var settings = {
    jwtToken: readStore(KEY_JWT),
    token: readStore(KEY_TOKEN),
    yx: readStore(KEY_YX),
    userCheckId: readStore(KEY_CHECK_ID),
    provinceCode: readStore(KEY_PROVINCE) || "270",
    cityCode: readStore(KEY_CITY) || "0712",
    activityId: toText(arg.activityId) || DEFAULT_ACTIVITY_ID,
    pageId: toText(arg.pageId) || DEFAULT_PAGE_ID,
    channelId: toText(arg.channelId) || DEFAULT_CHANNEL_ID,
    taskId: toText(arg.taskId) || DEFAULT_TASK_ID,
    node: readStore(KEY_NODE) || "DIRECT",
  };
  var force = toBool(arg.force || $persistentStore.read("force"));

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
  if (toText(arg.node)) {
    settings.node = toText(arg.node);
    writeStore(KEY_NODE, settings.node);
  }

  applySecret("jwtToken", KEY_JWT, KEY_ARG_JWT, arg, settings, force);
  applySecret("token", KEY_TOKEN, KEY_ARG_TOKEN, arg, settings, force);


  return settings;
}

function actUrl(settings) {
  var url =
    ACT_BASE +
    encodeURIComponent(settings.activityId) +
    "?pageId=" +
    encodeURIComponent(settings.pageId) +
    "&channelId=" +
    encodeURIComponent(settings.channelId) +
    "&yx=" +
    encodeURIComponent(toText(settings.yx));
  return url;
}

function ssoLoginUrl(settings) {
  return (
    SSO_BASE +
    "/login?dlwmh=true&actUrl=" +
    encodeURIComponent(actUrl(settings)) +
    "&preloginUrl=" +
    encodeURIComponent(
      "https://wx.10086.cn/hlwyxhdhub/act-wedrecharge/index.html#/signup"
    )
  );
}

function mergeCookie(existing, setCookie) {
  if (!setCookie) return "";
  var map = {};
  var order = [];
  function add(part) {
    var index = part.indexOf("=");
    if (index <= 0) return;
    var key = part.slice(0, index).replace(/^\s+|\s+$/g, "");
    var value = part
      .slice(index + 1)
      .replace(/^\s+|\s+$/g, "");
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
      if (state === "confirmed") {
        var parsed = JSON.parse(bodyText(data));
        var payload = parsed.data || parsed;
        if (typeof payload.token === "string" && payload.token) {
          writeStore(KEY_TOKEN, payload.token);
          settings.token = payload.token;
        }
        if (typeof payload.jwt === "string" && payload.jwt) {
          writeStore(KEY_JWT, payload.jwt);
          settings.jwtToken = payload.jwt;
        }
      }
      if (state === "confirmed" || (state === "unknown" && status === 200 &&
          /(?:^|[,\n]\s*)JSESSIONID=[^;,\s]+/i.test(headerValue(response.headers, "set-cookie")))) {
        var setCookie = headerValue(
          response && response.headers,
          "set-cookie"
        );
        log(
          "refreshSession set-cookie: " +
            (setCookie ? "yes" : "no")
        );
        if (setCookie) {
          var merged = mergeCookie(
            readStore(KEY_REFRESH_COOKIE) || readStore(KEY_TOKEN),
            setCookie
          );
          if (
            merged &&
            merged !== readStore(KEY_REFRESH_COOKIE)
          ) {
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
  log("0/5 refreshSession");
  refreshSession(settings, function (ok, detail) {
    if (!ok) {
      log("refreshSession not confirmed: " + detail);
    }
    callback();
  });
}

function step1(settings, callback) {
  log("1/5 open sso login page");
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
      if (error) return fail("登录页", String(error));
      var status = response ? Number(response.status) : 0;
      if (status !== 200) {
        return fail("登录页", "HTTP " + status, bodyText(data));
      }
      var html = bodyText(data);
      var match = /var\s+loginPath\s*=\s*['"]([^'"]+)['"]/.exec(
        html
      );
      if (!match) {
        return fail("登录页", "未找到 loginPath", html);
      }
      callback(
        resolveLoginUrl(
          ssoLoginUrl(settings),
          match[1].replace(/&amp;/g, "&")
        )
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
    took: 5,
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
      callback({ ok: true, info: result.data || {}, detail: text });
    }
  );
}

function step2(settings, loginUrl) {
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
      return fail(
        "登录接口",
        lastReason || "jwt/token 均登录失败",
        lastDetail
      );
    }
    var attempt = attempts[index++];
    log("2/5 appTokenLogin (" + attempt.label + ")");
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
          return fail("登录接口", "缺少活动页 URL", result.detail);
        }
        if (info.jwt && String(info.jwt) !== settings.jwtToken) {
          settings.jwtToken = String(info.jwt);
          writeStore(KEY_JWT, settings.jwtToken);
          log("jwtToken rotated and saved");
        }
        log("login " + attempt.label + " success");
        step3(settings, absoluteUrl(String(info.url)));
      }
    );
  }

  next();
}

function step3(settings, pageUrl) {
  log("3/5 open activity page");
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
      if (error) return fail("活动页", String(error));
      var status = response ? Number(response.status) : 0;
      if (status !== 200) {
        return fail("活动页", "HTTP " + status, bodyText(data));
      }
      activityJar = {};
      if (/^https:\/\/wx\.10086\.cn\//.test(pageUrl)) {
        updateActivityCookies(response.headers);
      }
      log("activity page opened");
      recLogin(settings, pageUrl, function () {
        step4(settings, pageUrl);
      });
    }
  );
}

function recLogin(settings, pageUrl, callback) {
  log("3.5/5 rec_login");
  request(
    "get",
    {
      url: API_BASE + "_pub/rec_login",
      headers: {
        Accept: "application/json, text/plain, */*",
        Referer: pageUrl,
        "User-Agent": USER_AGENT,
        "x-requested-with": "XMLHttpRequest",
      },
      policy: settings.node,
    },
    function (error, response, data) {
      if (error) {
        log("rec_login error: " + error);
      } else {
        log(
          "rec_login HTTP " +
            (response ? response.status : 0) +
            " " +
            bodyText(data).slice(0, 120)
        );
      }
      callback();
    }
  );
}

function step4(settings, pageUrl) {
  log("4/5 signFinishTask " + settings.taskId);
  signTask(settings, pageUrl, settings.taskId, function () {
    verify(settings, pageUrl, true);
  });
}

function signTask(settings, pageUrl, taskId, callback) {
  request(
    "post",
    {
      url: API_BASE + "signFinishTask",
      headers: {
        Accept: "application/json, text/plain, */*",
        "Content-Type": "application/json;charset=UTF-8",
        Origin: "https://wx.10086.cn",
        Referer: pageUrl,
        "User-Agent": USER_AGENT,
        "login-check": "1",
        "x-requested-with": "XMLHttpRequest",
      },
      body: JSON.stringify({ taskId: taskId }),
      policy: settings.node,
    },
    function (error, response, data) {
      if (error) return fail("打卡", String(error));
      var status = response ? Number(response.status) : 0;
      var text = bodyText(data);
      log("sign HTTP " + status);
      callback();
    }
  );
}

function pickClockTask(info) {
  var tasks = info && info.taskList;
  if (tasks && !Array.isArray(tasks)) {
    tasks = tasks.taskList || tasks.tasks || [];
  }
  if (!Array.isArray(tasks)) return "";
  var skip = { yqyh: 1, czhf: 1, dlhd: 1 };
  var candidates = [];
  for (var i = 0; i < tasks.length; i++) {
    var task = tasks[i];
    if (!task || !task.taskId) continue;
    if (String(task.taskType) !== "5") continue;
    if (String(task.status) === "2") continue;
    if (skip[String(task.taskId)]) continue;
    candidates.push(task);
  }
  candidates.sort(function (a, b) {
    return Number(a.order || 99) - Number(b.order || 99);
  });
  return candidates.length
    ? String(candidates[0].taskId)
    : "";
}

function verify(settings, pageUrl, allowRetry) {
  log("5/5 querySignActInfo");
  request(
    "post",
    {
      url: API_BASE + "querySignActInfo",
      headers: {
        Accept: "application/json, text/plain, */*",
        "Content-Type": "application/json;charset=UTF-8",
        Origin: "https://wx.10086.cn",
        Referer: pageUrl,
        "User-Agent": USER_AGENT,
        "login-check": "1",
        "x-requested-with": "XMLHttpRequest",
      },
      body: "{}",
      policy: settings.node,
    },
    function (error, response, data) {
      if (error) return fail("查询打卡状态", String(error));
      var status = response ? Number(response.status) : 0;
      var text = bodyText(data);
      var result;
      try {
        result = JSON.parse(text);
      } catch (parseError) {
        return fail(
          "查询打卡状态",
          "返回非 JSON（HTTP " + status + "）",
          text
        );
      }
      var info = (result && result.data) || {};
      var signed =
        String(info.isTodaySign) === "1" ||
        String(info.isTodaySign) === "true";
      var already =
        String(info.isTodaySign) === "0" &&
        String(info.rdStatus) === "4";
      if (signed || already) {
        markSigned(today());
        var lines = [today()];
        if (signed) {
          lines.unshift(
            "已连续打卡 " + (Number(info.signTimes) || "?") + " 天"
          );
        } else {
          lines.push("今日已打卡（服务端状态 rdStatus=4）");
        }
        notifySigned(
          today(),
          signed ? "打卡成功" : "今日已签到",
          lines
        );
        finish();
        return;
      }
      if (isLimited(text)) {
        return fail("查询打卡状态", "活动限流", text);
      }
      if (allowRetry) {
        var nextTask = pickClockTask(info);
        if (nextTask) {
          log(
            "llym 未生效，补打卡任务 " +
              nextTask +
              "（taskType=5）"
          );
          return signTask(
            settings,
            pageUrl,
            nextTask,
            function () {
              verify(settings, pageUrl, false);
            }
          );
        }
      }
      fail(
        "查询打卡状态",
        (result && (result.msg || result.code)) || "未确认打卡成功",
        text
      );
    }
  );
}

function main() {
  if (readStore(KEY_SIGNED_DATE) === today()) {
    log("今日已打卡，跳过本次重试");
    return finish();
  }
  var argument =
    typeof $argument === "undefined" ? null : $argument;
  var settings = loadSettings(argument);
  if (!settings.jwtToken && !settings.token) {
    return failNow(
      "配置",
      "缺少 jwtToken/token，请先打开中国移动 App 抓取登录凭据",
      settingsStatus(settings),
      "配置缺失"
    );
  }
  if (!settings.yx || !settings.userCheckId) {
    return failNow(
      "配置",
      "缺少 yx/userCheckId，请退出中国移动 App 重新登录抓取",
      settingsStatus(settings),
      "配置缺失"
    );
  }
  beginAttempt(today());
  step0(settings, function () {
    step1(settings, function (loginUrl) {
      step2(settings, loginUrl);
    });
  });
}

startRun();
