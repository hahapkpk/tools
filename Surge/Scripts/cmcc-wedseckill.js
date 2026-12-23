/**
 * 中国移动「周三充值日」秒杀抽券（Surge Cron Script）
 *
 * 仓库：https://github.com/hahapkpk/tools
 *
 * 接口（hlwyxhdhub / wedrecharge）：
 *   POST queryDrawPrizeNewInfo {}  -> rdStatus / prizeList / currentTime
 *   POST drawPrizeNew         {}  -> 立即开抢（抽奖）
 *   POST receivePrizeNew {groupId} -> 福利二选一，确认领取
 *
 * rdStatus（抽奖模块状态机）：
 *   1 = 立即开抢（可抽）      3 = 已抢到，福利二选一待领取
 *   0/4/5 = 已领取 / 去使用   2 = 未中奖        10 = 已锁定（等同已领取）
 *   6/7 = 未到点（倒计时，周三 9 点整开抢）
 *
 * 运行方式：
 *   - 周三 8:59:50 由 cron 触发：先完成 SSO 登录 → 打开活动页拿会话 cookie →
 *     轮询 queryDrawPrizeNewInfo，服务器时间一到 9:00:00 且 rdStatus=1 立即 drawPrizeNew，
 *     中奖后自动选一组（默认 groupId 最小，可用 argument group=N 指定）receivePrizeNew；
 *   - 9:03-11:53 每 10 分钟由兜底 cron 再试（当日已完成会直接跳过）；
 *   - 开抢时间默认 9:00（province 891/991 为 10:00），可用 argument hour=N 覆盖。
 */

var DEFAULT_ACTIVITY_ID = "1024101716";
var DEFAULT_PAGE_ID = "1849008675699650560";
var DEFAULT_CHANNEL_ID = "P00000144919";
var SSO_BASE = "https://wx.10086.cn/qwhdsso";
var ACT_BASE = "https://wx.10086.cn/hlwyxhdhub/act-wedrecharge/";
var API_BASE = "https://wx.10086.cn/hlwyxhdhub/api/wedrecharge/";
var USER_AGENT =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) " +
  "AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148/wkwebview " +
  "leadeon/12.5.9/CMCCIT";
var REQUEST_TIMEOUT = 20;

var KEY_JWT = "cmcc_jwt_token";
var KEY_TOKEN = "cmcc_session_token";
var KEY_YX = "cmcc_yx";
var KEY_CHECK_ID = "cmcc_user_check_id";
var KEY_PROVINCE = "cmcc_province_code";
var KEY_CITY = "cmcc_city_code";
var KEY_NODE = "cmcc_node";
// 本脚本自己的状态键（不动打卡脚本的键）。
var KEY_DONE = "cmcc_wed_sk_done";
var KEY_REASON = "cmcc_wed_sk_reason";
var KEY_NOTIFY = "cmcc_wed_sk_notify";
var KEY_LAST = "cmcc_wed_sk_last";
var KEY_LEASE = "cmcc_wed_sk_lease";
var KEY_ATTEMPT_DATE = "cmcc_wed_sk_attempt_date";
var KEY_ATTEMPT_COUNT = "cmcc_wed_sk_attempt_count";

var TOTAL_BUDGET_MS = 140000;
var POLL_MS = 350;
var FAIL_WAIT_MS = 700;
var LEASE_MS = 150000;

var finished = false;
var lease = "";
var args = {};
var settings = {};
var activityJar = {};
var activityCookies = ["HLWHD_SESSION_TOKEN", "yx", "hlwhd_center_router"];

function log(message) {
  // 只打固定标签，绝不输出凭据/响应原文。
  console.log("[CMCC-SK] " + String(message).slice(0, 160));
}

function finish() {
  if (finished) return;
  finished = true;
  if (lease && readStore(KEY_LEASE) === lease) writeStore(KEY_LEASE, "");
  $done();
}

function notify(title, subtitle, body) {
  try {
    $notification.post(String(title), String(subtitle), String(body).slice(0, 200));
  } catch (error) {
    log("notification failed: " + error);
  }
}

function notifyOnce(reason, title, subtitle, body) {
  var stamp = today() + ":" + reason;
  if (readStore(KEY_NOTIFY) === stamp) return;
  writeStore(KEY_NOTIFY, stamp);
  notify(title, subtitle, body);
}

function toText(value) {
  if (value === null || value === undefined) return "";
  return String(value).replace(/^\s+|\s+$/g, "");
}

function toBool(value) {
  if (value === true) return true;
  if (value === false || value === null || value === undefined) return false;
  var text = String(value).toLowerCase();
  return text === "true" || text === "1";
}

function pad2(value) {
  return value < 10 ? "0" + value : String(value);
}

function today() {
  var now = new Date();
  return String(now.getFullYear()) + pad2(now.getMonth() + 1) + pad2(now.getDate());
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

function bodyText(data) {
  if (data === null || data === undefined) return "";
  if (typeof data === "string") return data;
  if (typeof ArrayBuffer !== "undefined" && data instanceof ArrayBuffer) {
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
  for (var i = 0; i < data.length; i++) binary += String.fromCharCode(data[i]);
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
    if (Array.isArray(value)) return value.join("\n");
    return String(value || "");
  }
  return "";
}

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

function cookieHeader() {
  return activityCookies
    .filter(function (name) {
      return !!activityJar[name];
    })
    .map(function (name) {
      return name + "=" + activityJar[name];
    })
    .join("; ");
}

function attachActivityCookies(options) {
  if (!activityJar.HLWHD_SESSION_TOKEN) return false;
  if (!/^https:\/\/wx\.10086\.cn\/hlwyxhdhub\/api\//.test(options.url)) return false;
  options["auto-cookie"] = false;
  options["auto-redirect"] = false;
  options.headers.Cookie = cookieHeader();
  return true;
}

function request(method, options, callback) {
  options.timeout = options.timeout || REQUEST_TIMEOUT;
  if (options["auto-cookie"] === undefined) options["auto-cookie"] = true;
  options["auto-redirect"] = true;
  if (!/^https:\/\/wx\.10086\.cn\//.test(options.url)) {
    return callback("unexpected destination");
  }
  options.insecure = false;
  options.alpn = "h1";
  if (!options.policy) options.policy = settings.node || "DIRECT";
  var explicitCookies = attachActivityCookies(options);
  $httpClient[method](options, function (error, response, data) {
    if (explicitCookies && response) updateActivityCookies(response.headers);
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
  var path = loginPath.charAt(0) === "/" ? loginPath : "/" + loginPath;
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

function loadSettings(argument) {
  var arg = parseArgument(argument);
  var out = {
    jwtToken: readStore(KEY_JWT),
    token: readStore(KEY_TOKEN),
    yx: readStore(KEY_YX),
    userCheckId: readStore(KEY_CHECK_ID),
    provinceCode: readStore(KEY_PROVINCE) || "270",
    cityCode: readStore(KEY_CITY) || "0712",
    activityId: toText(arg.activityId) || DEFAULT_ACTIVITY_ID,
    pageId: toText(arg.pageId) || DEFAULT_PAGE_ID,
    channelId: toText(arg.channelId) || DEFAULT_CHANNEL_ID,
    node: toText(arg.node) || readStore(KEY_NODE) || "DIRECT",
  };
  if (toText(arg.jwtToken)) out.jwtToken = toText(arg.jwtToken);
  if (toText(arg.token)) out.token = toText(arg.token);
  if (toText(arg.yx)) out.yx = toText(arg.yx);
  if (toText(arg.userCheckId)) out.userCheckId = toText(arg.userCheckId);
  if (toText(arg.provinceCode)) out.provinceCode = toText(arg.provinceCode);
  if (toText(arg.cityCode)) out.cityCode = toText(arg.cityCode);
  return out;
}

function actUrl(s) {
  return (
    ACT_BASE +
    encodeURIComponent(s.activityId) +
    "?pageId=" +
    encodeURIComponent(s.pageId) +
    "&channelId=" +
    encodeURIComponent(s.channelId) +
    "&yx=" +
    encodeURIComponent(toText(s.yx))
  );
}

function ssoLoginUrl(s) {
  return (
    SSO_BASE +
    "/login?dlwmh=true&actUrl=" +
    encodeURIComponent(actUrl(s)) +
    "&preloginUrl=" +
    encodeURIComponent("https://wx.10086.cn/hlwyxhdhub/act-wedrecharge/index.html#/signup")
  );
}

function beginAttempt() {
  var date = today();
  var count = readStore(KEY_ATTEMPT_DATE) === date ? Number(readStore(KEY_ATTEMPT_COUNT) || 0) : 0;
  count += 1;
  writeStore(KEY_ATTEMPT_DATE, date);
  writeStore(KEY_ATTEMPT_COUNT, String(count));
  log("attempt " + count);
}

function isLastSlot() {
  var now = new Date();
  return now.getHours() * 60 + now.getMinutes() >= 10 * 60 + 40;
}

function failNow(reason) {
  log("FINAL FAIL " + reason);
  notifyOnce("fail", "周三充值日秒杀", "自动抢券失败", today() + " · " + reason);
  finish();
}

// ---------- 登录 / 会话 ----------

function step1(callback) {
  request(
    "get",
    {
      url: ssoLoginUrl(settings),
      headers: {
        Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        "User-Agent": USER_AGENT,
        "Accept-Language": "zh-CN,zh-Hans;q=0.9",
      },
    },
    function (error, response, data) {
      if (error) return callback("登录页 " + String(error));
      var status = response ? Number(response.status) : 0;
      if (status !== 200) return callback("登录页 HTTP " + status);
      var html = bodyText(data);
      var match = /var\s+loginPath\s*=\s*['"]([^'"]+)['"]/.exec(html);
      if (!match) return callback("登录页未找到 loginPath");
      callback(null, resolveLoginUrl(ssoLoginUrl(settings), match[1].replace(/&amp;/g, "&")));
    }
  );
}

function loginOnce(loginUrl, jwtToken, token, callback) {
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
    },
    function (error, response, data) {
      if (error) return callback({ ok: false, reason: String(error) });
      var text = bodyText(data);
      var result;
      try {
        result = JSON.parse(text);
      } catch (parseError) {
        return callback({ ok: false, reason: "返回非 JSON" });
      }
      if (!result || result.code !== "SUCCESS") {
        return callback({ ok: false, reason: (result && (result.code || result.msg)) || "未知错误" });
      }
      callback({ ok: true, info: result.data || {} });
    }
  );
}

function step2(loginUrl, callback) {
  var attempts = [];
  if (settings.jwtToken) attempts.push({ label: "jwt", jwtToken: settings.jwtToken, token: "" });
  if (settings.token) attempts.push({ label: "token", jwtToken: null, token: settings.token });
  var index = 0;
  var lastReason = "";

  function next(currentLoginUrl) {
    if (index >= attempts.length) return callback(lastReason || "jwt/token 均登录失败");
    var attempt = attempts[index++];
    loginOnce(currentLoginUrl, attempt.jwtToken, attempt.token, function (result) {
      if (!result.ok) {
        lastReason = (attempt.label ? attempt.label + " " : "") + result.reason;
        log("login " + attempt.label + " failed");
        if (index >= attempts.length) return callback(lastReason);
        // sid 可能已被上一次尝试消费，换一份新的 SSO 登录页再试下一种凭据。
        return step1(function (freshError, freshUrl) {
          if (freshError) return callback(lastReason + " / " + freshError);
          next(freshUrl);
        });
      }
      var info = result.info || {};
      if (!info.url) return callback("登录接口缺少活动页 URL");
      if (info.jwt && String(info.jwt) !== settings.jwtToken) {
        settings.jwtToken = String(info.jwt);
        writeStore(KEY_JWT, settings.jwtToken);
      }
      log("login " + attempt.label + " success");
      callback(null, absoluteUrl(String(info.url)));
    });
  }

  next(loginUrl);
}

function step3(pageUrl, callback) {
  request(
    "get",
    {
      url: pageUrl,
      headers: {
        Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        "User-Agent": USER_AGENT,
        Referer: ssoLoginUrl(settings),
        "Accept-Language": "zh-CN,zh-Hans;q=0.9",
      },
    },
    function (error, response, data) {
      if (error) return callback("活动页 " + String(error));
      var status = response ? Number(response.status) : 0;
      if (status !== 200) return callback("活动页 HTTP " + status);
      activityJar = {};
      updateActivityCookies(response.headers);
      if (!activityJar.HLWHD_SESSION_TOKEN) return callback("活动页未拿到 HLWHD_SESSION_TOKEN");
      log("activity page opened");
      callback(null, pageUrl);
    }
  );
}

function recLogin(pageUrl) {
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
    },
    function () {}
  );
}

// ---------- 业务接口 ----------

function apiPost(path, body, callback) {
  request(
    "post",
    {
      url: API_BASE + path,
      headers: {
        Accept: "application/json, text/plain, */*",
        "Content-Type": "application/json;charset=UTF-8",
        Origin: "https://wx.10086.cn",
        Referer: state.pageUrl || "https://wx.10086.cn/hlwyxhdhub/act-wedrecharge/index.html",
        "User-Agent": USER_AGENT,
        "login-check": "1",
        "x-requested-with": "XMLHttpRequest",
      },
      body: body,
    },
    function (error, response, data) {
      if (error) return callback(String(error), null);
      var text = bodyText(data);
      var status = response ? Number(response.status) : 0;
      var parsed;
      try {
        parsed = JSON.parse(text);
      } catch (parseError) {
        return callback("HTTP " + status + " 非 JSON", null);
      }
      callback(null, parsed);
    }
  );
}

function normalizeCoupon(c) {
  c = c || {};
  var amount = c.amount !== null && c.amount !== undefined ? c.amount : null;
  if (amount === null && c.shortName) {
    var m = String(c.shortName).match(/[\d.]+/);
    if (m) amount = Number(m[0]);
  }
  return {
    name: c.name || c.prizeName || "",
    shortName: c.shortName || "",
    subTitle: c.subTitle || "",
    amount: amount,
    prizeId: c.prizeId || "",
    prizeType: c.prizeType || "",
    sendStatus: c.sendStatus || "",
  };
}

function toGroups(map) {
  var out = [];
  if (!map || typeof map !== "object" || Array.isArray(map)) return out;
  Object.keys(map).forEach(function (key) {
    var arr = map[key];
    if (!Array.isArray(arr)) return;
    var coupons = arr
      .map(normalizeCoupon)
      .filter(function (c) {
        return !!(c.name || c.shortName || c.prizeId);
      });
    if (coupons.length) out.push({ groupId: Number(key), coupons: coupons });
  });
  out.sort(function (a, b) {
    return a.groupId - b.groupId;
  });
  return out;
}

function groupsOf(data) {
  if (!data) return [];
  var map = data.actPrizeMap || data.prizeList;
  var groups = toGroups(map);
  if (groups.length) return groups;
  if (Array.isArray(data.actPrizes) && data.actPrizes.length) {
    return [{ groupId: 1, coupons: data.actPrizes.map(normalizeCoupon) }];
  }
  if (Array.isArray(data.coupons) && data.coupons.length) {
    return [{ groupId: 1, coupons: data.coupons.map(normalizeCoupon) }];
  }
  if (data.getPrize && (data.getPrize.prizeId || data.getPrize.name)) {
    return [{ groupId: 1, coupons: [normalizeCoupon(data.getPrize)] }];
  }
  return [];
}

function pickGroup(groups) {
  var want = toText(args.group);
  if (want) {
    for (var i = 0; i < groups.length; i++) {
      if (String(groups[i].groupId) === want) return groups[i];
    }
  }
  return groups[0];
}

function summarize(coupons) {
  if (!coupons || !coupons.length) return "";
  return coupons
    .map(function (c) {
      return [c.shortName, c.name, c.subTitle]
        .filter(function (x) {
          return !!x;
        })
        .join(" · ");
    })
    .filter(function (x) {
      return !!x;
    })
    .join("；");
}

function startHour() {
  var raw = toText(args.hour);
  if (raw) {
    var h = Number(raw);
    if (isFinite(h) && h >= 0 && h < 24) return Math.floor(h);
  }
  return settings.provinceCode === "891" || settings.provinceCode === "991" ? 10 : 9;
}

function startTime(curMs) {
  var d = new Date(curMs);
  d.setHours(startHour(), 0, 0, 0);
  return d.getTime();
}

// ---------- 状态机 ----------

var state = { pageUrl: "", deadline: 0 };

function waitAgain(ms) {
  if (finished) return;
  if (Date.now() + ms > state.deadline) return giveUp();
  setTimeout(function () {
    if (finished) return;
    pollOnce();
  }, Math.max(0, ms));
}

function waitUntil(target, cur) {
  var wait = target - cur;
  if (Date.now() + wait > state.deadline - 300) return finish();
  if (wait <= POLL_MS) return waitAgain(POLL_MS);
  return waitAgain(Math.max(50, wait - 200));
}

function giveUp() {
  if (isLastSlot()) {
    notifyOnce("giveup", "周三充值日秒杀", "今天没抢到", today() + " 秒杀未成功");
  }
  log("give up");
  finish();
}

function markDone(reason, coupons) {
  writeStore(KEY_DONE, today());
  writeStore(KEY_REASON, reason);
  log("result " + reason);
  if (reason === "success") {
    notifyOnce("success", "周三充值日秒杀", "已领取 " + summarize(coupons), today());
  } else if (reason === "noStock") {
    notifyOnce("noStock", "周三充值日秒杀", "券已抢完", today());
  } else if (reason === "noPrize") {
    notifyOnce("noPrize", "周三充值日秒杀", "未中奖", today());
  }
  finish();
}

function attemptDraw() {
  log("drawPrizeNew");
  apiPost("drawPrizeNew", "{}", function (error, obj) {
    if (error) {
      log("draw error " + error);
      return waitAgain(FAIL_WAIT_MS);
    }
    var code = obj && obj.code !== null && obj.code !== undefined ? String(obj.code) : "";
    if (code === "0") {
      var data = obj.data || {};
      var groups = groupsOf(data);
      if (groups.length) return receive(groups);
      return waitAgain(300);
    }
    if (code === "160002") return markDone("noStock");
    if (code === "160003") return markDone("already"); // 已参与过秒杀活动
    log("draw code " + code);
    return waitAgain(FAIL_WAIT_MS);
  });
}

function receive(groups) {
  var group = pickGroup(groups);
  log("receivePrizeNew group " + group.groupId);
  apiPost("receivePrizeNew", JSON.stringify({ groupId: group.groupId }), function (error, obj) {
    if (error) {
      log("receive error " + error);
      return waitAgain(FAIL_WAIT_MS);
    }
    var code = obj && obj.code !== null && obj.code !== undefined ? String(obj.code) : "";
    if (code === "0") {
      var data = obj.data || {};
      var groups2 = groupsOf(data);
      var coupons = [];
      if (groups2.length) {
        groups2.forEach(function (g) {
          coupons = coupons.concat(g.coupons);
        });
      } else {
        coupons = group.coupons;
      }
      return markDone("success", coupons);
    }
    if (code === "160002") return markDone("noStock");
    log("receive code " + code);
    return waitAgain(FAIL_WAIT_MS);
  });
}

function handleState(data) {
  var rd = Number(data.rdStatus);
  var cur = Number(data.currentTime) || Date.now();
  writeStore(KEY_LAST, today() + " " + rd + " " + cur);

  if (rd === 1) {
    if (cur < startTime(cur)) return waitUntil(startTime(cur), cur);
    return attemptDraw();
  }
  if (rd === 3) {
    var groups = groupsOf(data);
    if (groups.length) return receive(groups);
    return waitAgain(POLL_MS);
  }
  if (rd === 0 || rd === 4 || rd === 5 || rd === 10) return markDone("already");
  if (rd === 2) return markDone("noPrize");
  if (rd === 6 || rd === 7) {
    var target = startTime(cur);
    if (cur < target) return waitUntil(target, cur);
    return waitAgain(POLL_MS);
  }
  return waitAgain(POLL_MS);
}

function pollOnce() {
  apiPost("queryDrawPrizeNewInfo", "{}", function (error, obj) {
    if (error) {
      log("query error " + error);
      return waitAgain(POLL_MS);
    }
    if (!obj || String(obj.code) !== "0") {
      log("query code " + (obj && obj.code));
      return waitAgain(POLL_MS);
    }
    handleState(obj.data || {});
  });
}

function startRun() {
  args = parseArgument(typeof $argument === "undefined" ? "" : $argument);
  if (new Date().getDay() !== 3) return finish();
  if (readStore(KEY_DONE) === today()) return finish();
  settings = loadSettings(typeof $argument === "undefined" ? "" : $argument);
  if (!settings.jwtToken && !settings.token) return failNow("凭据缺失");
  if (!settings.yx || !settings.userCheckId) return failNow("凭据不全");

  var now = Date.now();
  var prev = readStore(KEY_LEASE);
  var prevExpire = Number(String(prev).split(":")[0] || 0);
  if (prevExpire > now && prevExpire <= now + LEASE_MS + 60000) return finish();
  lease = now + LEASE_MS + ":" + Math.random();
  writeStore(KEY_LEASE, lease);
  if (readStore(KEY_LEASE) !== lease) return finish();

  state.deadline = now + TOTAL_BUDGET_MS;
  beginAttempt();
  step1(function (error, loginUrl) {
    if (error) return failNow(error);
    step2(loginUrl, function (error2, pageUrl) {
      if (error2) return failNow(error2);
      step3(pageUrl, function (error3, pageUrl2) {
        if (error3) return failNow(error3);
        state.pageUrl = pageUrl2;
        recLogin(pageUrl2);
        if (toBool(args.dry)) {
          apiPost("queryDrawPrizeNewInfo", "{}", function (error4, obj) {
            log("dry " + (obj && obj.code) + " rd=" + (obj && obj.data && obj.data.rdStatus));
            finish();
          });
          return;
        }
        pollOnce();
      });
    });
  });
}

startRun();
