/**
 * 中国移动 App 会话与登录凭据抓取（Surge http-request Script）
 *
 * 作用：
 * - App 调用 refreshSession 时，保存请求体、Cookie 和签名头，供每日签到/保活；
 * - App 调用 appTokenLogin 时，保存 jwtToken、token、userCheckId、yx，
 *   以及活动 ID、渠道 ID、省份、城市，免去在插件参数中手工填写；
 * - App 调用签到接口时，保存实际的 domark 地址，适配不同活动；
 * 不修改请求，也不上传任何数据。
 */

function headerValue(headers, name) {
  if (!headers) return "";
  var target = String(name).toLowerCase();
  for (var key in headers) {
    if (!Object.prototype.hasOwnProperty.call(headers, key)) continue;
    if (String(key).toLowerCase() === target) {
      return String(headers[key] || "");
    }
  }
  return "";
}

function bodyText(body) {
  if (body === null || body === undefined) return "";
  if (typeof body === "string") return body;
  if (
    typeof ArrayBuffer !== "undefined" &&
    body instanceof ArrayBuffer
  ) {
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

function queryValue(url, name) {
  if (!url) return "";
  var text = String(url);
  var hashIndex = text.indexOf("#");
  if (hashIndex >= 0) text = text.substring(0, hashIndex);
  var queryIndex = text.indexOf("?");
  if (queryIndex < 0) return "";
  var parts = text.substring(queryIndex + 1).split("&");
  for (var i = 0; i < parts.length; i++) {
    var pair = parts[i];
    var equalsIndex = pair.indexOf("=");
    var key = equalsIndex < 0 ? pair : pair.substring(0, equalsIndex);
    var value =
      equalsIndex < 0 ? "" : pair.substring(equalsIndex + 1);
    try {
      key = decodeURIComponent(key.replace(/\+/g, " "));
    } catch (error) {
      // keep raw key
    }
    if (key !== name) continue;
    try {
      return decodeURIComponent(value.replace(/\+/g, " "));
    } catch (error) {
      return value;
    }
  }
  return "";
}

function cookieValue(cookie, name) {
  if (!cookie) return "";
  var parts = String(cookie).split(";");
  for (var i = 0; i < parts.length; i++) {
    var part = parts[i];
    var equalsIndex = part.indexOf("=");
    if (equalsIndex < 0) continue;
    var key = part
      .substring(0, equalsIndex)
      .replace(/^\s+|\s+$/g, "");
    if (key !== name) continue;
    return part
      .substring(equalsIndex + 1)
      .replace(/^\s+|\s+$/g, "");
  }
  return "";
}

function activityInfo(url) {
  var result = {};
  var text = String(url || "");
  if (!text) return result;
  var match = /\/qwhdmark\/([^\/?#&]+)/.exec(text);
  if (match) result.activityId = match[1];
  var channelId = queryValue(text, "channelId");
  if (channelId) result.channelId = channelId;
  return result;
}

function mergeActivity(target, url) {
  var info = activityInfo(url);
  if (!target.activityId && info.activityId) {
    target.activityId = info.activityId;
  }
  if (!target.channelId && info.channelId) {
    target.channelId = info.channelId;
  }
}

function jsonBody(body) {
  var text = bodyText(body);
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch (error) {
    return null;
  }
}

function writeValue(key, value) {
  var text =
    value === null || value === undefined ? "" : String(value);
  text = text.replace(/^\s+|\s+$/g, "");
  if (!text) return false;
  $persistentStore.write(text, key);
  return true;
}

function captureCookie(cookie) {
  if (!cookie || cookie.indexOf("JSESSIONID=") < 0) return;
  var existing =
    $persistentStore.read("cmcc_session_token") || "";
  var complete = cookie.indexOf("ticketID=") >= 0;
  if (!existing || complete) {
    $persistentStore.write(cookie, "cmcc_refresh_cookie");
    if (!existing || /(?:^|;\s*)JSESSIONID=/.test(existing)) $persistentStore.write(cookie, "cmcc_session_token");
  }
}

function captureLogin(url, headers, cookie) {
  var referer = headerValue(headers, "referer");
  var data = jsonBody($request.body);
  var stored = [];
  var info = {};
  var isWedrecharge =
    /act-wedrecharge/i.test(referer) ||
    /act-wedrecharge/i.test(url) ||
    (data &&
      data.actUrl &&
      /act-wedrecharge/i.test(String(data.actUrl)));

  mergeActivity(info, referer);
  mergeActivity(info, url);
  if (data && data.actUrl) {
    mergeActivity(info, String(data.actUrl));
  }
  if (data) {
    if (!info.activityId && data.activityId) {
      info.activityId = String(data.activityId);
    }
    if (!info.channelId && data.channelId) {
      info.channelId = String(data.channelId);
    }
  }
  if (!isWedrecharge) {
    if (writeValue("cmcc_activity_id", info.activityId)) {
      stored.push("activityId");
    }
    if (writeValue("cmcc_channel_id", info.channelId)) {
      stored.push("channelId");
    }
  }

  if (!data) {
    console.log(
      "[CMCC] appTokenLogin body is not JSON; captured: " +
        (stored.join(",") || "none")
    );
    return;
  }

  var fields = [
    ["jwtToken", "cmcc_jwt_token"],
    ["token", "cmcc_session_token"],
    ["userCheckId", "cmcc_user_check_id"],
    ["provinceCode", "cmcc_province_code"],
    ["cityCode", "cmcc_city_code"]
  ];
  for (var i = 0; i < fields.length; i++) {
    if (writeValue(fields[i][1], data[fields[i][0]])) {
      stored.push(fields[i][0]);
    }
  }

  var yx = queryValue(referer, "yx");
  if (!yx) yx = queryValue(url, "yx");
  if (!yx) yx = cookieValue(cookie, "yx");
  if (!yx && data.yx) yx = String(data.yx);
  if (!yx && data.actUrl) {
    yx = queryValue(String(data.actUrl), "yx");
  }
  if (writeValue("cmcc_yx", yx)) stored.push("yx");

  console.log(
    "[CMCC] appTokenLogin captured: " +
      (stored.join(",") || "none")
  );
}

function captureMark(url) {
  if (!/\/api\/mark\/mark\d+\/domark/.test(url)) return;
  if (writeValue("cmcc_domark_url", url)) {
    console.log("[CMCC] domark url captured");
  }
}

function captureRefresh(url, headers) {
  var body = bodyText($request.body);
  if (!body || body.length <= 100) return;
  $persistentStore.write(url, "cmcc_refresh_url");
  $persistentStore.write(body, "cmcc_refresh_body");
  $persistentStore.write(
    headerValue(headers, "xs"),
    "cmcc_refresh_xs"
  );
  $persistentStore.write(
    headerValue(headers, "x-qen") || "14",
    "cmcc_refresh_xqen"
  );
  $persistentStore.write(
    headerValue(headers, "user-agent"),
    "cmcc_refresh_ua"
  );
  console.log("[CMCC] refreshSession template captured");
}

function main() {
  try {
    var url = String($request.url || "");
    var headers = $request.headers || {};
    var cookie = headerValue(headers, "cookie");

    var refresh = /^https:\/\/client\.app\.coc\.10086\.cn\/biz-orange\/DN\/refreshSession(?:\?|$)/.test(url);
    if (!refresh && !/^https:\/\/wx\.10086\.cn\/(?:qwhdsso\/appTokenLogin|qwhdhub\/api\/mark\/mark\d+\/domark)(?:\?|$)/.test(url)) return $done({});
    if (refresh) captureCookie(cookie);

    if (!refresh && /\/qwhdsso\/appTokenLogin$/.test(url.split("?")[0])) {
      captureLogin(url, headers, cookie);
    } else if (refresh) {
      captureRefresh(url, headers);
    } else {
      captureMark(url);
    }
  } catch (error) {
    console.log("[CMCC] capture error");
  }
  $done({});
}

main();
