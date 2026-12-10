/**
 * 中国移动 App 会话抓取（Loon http-request Script）
 *
 * 作用：当中国移动 App 自己调用 refreshSession 时，把最新的请求体、
 * Cookie 和签名头写入 Loon 的 persistentStore，供每日签到与保活脚本使用。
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
  try {
    return String(body);
  } catch (error) {
    return "";
  }
}

function main() {
  try {
    var url = String($request.url || "");
    var headers = $request.headers || {};
    var cookie = headerValue(headers, "cookie");
    if (cookie && cookie.indexOf("JSESSIONID=") >= 0) {
      var existing =
        $persistentStore.read("cmcc_session_token") || "";
      var complete = cookie.indexOf("ticketID=") >= 0;
      if (!existing || complete) {
        $persistentStore.write(cookie, "cmcc_refresh_cookie");
        $persistentStore.write(cookie, "cmcc_session_token");
      }
    }
    if (
      url.indexOf("/biz-orange/DN/refreshSession") >= 0
    ) {
      var body = bodyText($request.body);
      if (body && body.length > 100) {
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
    }
  } catch (error) {
    console.log("[CMCC] capture error: " + error);
  }
  $done({});
}

main();
