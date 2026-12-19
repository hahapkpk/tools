/**
 * 中国移动 App 会话保活（Surge Cron Script）
 *
 * 重放 App 自己抓到的 refreshSession 请求来续期会话。关键在于签名：
 * 网关校验 x-token / x-sign（绑时间戳），原样重放会被拒，必须重新签名。
 * 签名与信封加解密实现于本文件底部，算法已与 Node 的 AES-128-CBC / MD5 逐字节对齐。
 *
 * 请求模板由 cmcc-capture.js 自动保存，不需要手填。
 */

var KEEPALIVE_VERSION = "v3";
var KEY_REFRESH_URL = "cmcc_refresh_url";
var KEY_REFRESH_BODY = "cmcc_refresh_body";
var KEY_REFRESH_XS = "cmcc_refresh_xs";
var KEY_REFRESH_XQEN = "cmcc_refresh_xqen";
var KEY_REFRESH_UA = "cmcc_refresh_ua";
var KEY_REFRESH_COOKIE = "cmcc_refresh_cookie";
var KEY_TOKEN = "cmcc_session_token";
var KEY_ALERT_DATE = "cmcc_keepalive_alert_date";

// 按 x-qen 选择的信封密钥
var REQ_KEY = {
  "2": "bAIgvwAuA4tbDr9d",
  "12": "V0dSUFZtS1NWRnJa",
  "14": "tVkdaRWRY0ZkV1Vr"
};
var REQ_IV = {
  "2": "9791027341711819",
  "12": "UkdWMVpWTVVWaGVq",
  "14": "VjFSQ1ZtVkQxRTlP"
};
var TOK_KEY = "bAIgvwAuA4tbDr9d";
var DEFAULT_IV = "9791027341711819";
// 响应按响应头 x-pen 选择解密密钥
var RESP_KEY = {
  "1": "UVic06tpXgMNiApm",
  "2": "GS7VelkJl5IT1uwQ",
  "14": "RYV0hCV1lV25KYVJ"
};
var RESP_IV = {
  "1": DEFAULT_IV,
  "2": DEFAULT_IV,
  "14": REQ_IV["14"]
};
// 41xxxx 都是网关的鉴权类返回（410000 长时间未操作、410100 会话失效等）
var AUTH_EXPIRED = /^(?:41\d{4}|401|403|NOT_LOGIN|LOGIN_EXPIRED|GOTO_LOGIN)$/;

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
      /^(path|domain|expires|max-age|secure|httponly|samesite)$/i.test(key)
    ) {
      return;
    }
    if (!Object.prototype.hasOwnProperty.call(map, key)) order.push(key);
    map[key] = value;
  }
  String(existing || "")
    .split(";")
    .forEach(add);
  String(setCookie)
    .split(/,(?=\s*[^=;,\s]+=)/)
    .forEach(function (line) {
      line.split(";").forEach(add);
    });
  return order
    .map(function (name) {
      return name + "=" + map[name];
    })
    .join("; ");
}

function parseArgument(argument) {
  var out = {};
  String(argument || "")
    .split("&")
    .forEach(function (pair) {
      if (!pair) return;
      var index = pair.indexOf("=");
      var key = index < 0 ? pair : pair.slice(0, index);
      var value = index < 0 ? "" : pair.slice(index + 1);
      out[key.replace(/^\s+|\s+$/g, "")] = decodeURIComponent(value);
    });
  return out;
}

function todayText() {
  var now = new Date();
  function pad(value) {
    return (value < 10 ? "0" : "") + value;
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
var KEY_RESULT = "cmcc_keepalive_result";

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
  return /^https:\/\/client\.app\.coc\.10086\.cn\/biz-orange\/[A-Z]{2}\/[A-Za-z0-9]*(?:refreshSession|autoLogin)(?:\?|$)/.test(
    url
  );
}

function successCode(code) {
  return /^(?:000000|0|200|SUCCESS)$/.test(String(code));
}

// 网关可能回明文 JSON、也可能回 {"body":"<密文>"} 或裸密文，按 x-pen 选密钥。
function decodeResponse(text, xpen) {
  var raw = String(text || "").replace(/^\s+|\s+$/g, "");
  if (!raw) return null;
  var key = RESP_KEY[xpen] || RESP_KEY["14"];
  var iv = RESP_IV[xpen] || RESP_IV["14"];
  try {
    var obj = JSON.parse(raw);
    if (obj && typeof obj.body === "string" && obj.code === undefined && obj.retCode === undefined) {
      try {
        return JSON.parse(CRYPTO.decrypt(obj.body, key, iv));
      } catch (inner) {
        return obj;
      }
    }
    return obj;
  } catch (outer) {
    try {
      return JSON.parse(CRYPTO.decrypt(raw, key, iv));
    } catch (cipher) {
      return null;
    }
  }
}

function describePayload(payload) {
  if (!payload || typeof payload !== "object") return typeof payload + ":" + String(payload).slice(0, 80);
  var parts = [];
  for (var key in payload) {
    if (!Object.prototype.hasOwnProperty.call(payload, key)) continue;
    var value = payload[key];
    if (value && typeof value === "object") {
      parts.push(key + "={" + describePayload(value) + "}");
    } else {
      var text = String(value);
      parts.push(key + "=" + (text.length > 60 ? "<" + text.length + " chars>" : text));
    }
  }
  return parts.join(", ");
}

function main() {
  if (Number(readStore("cmcc_activity_lease_v2").split(":")[0]) > Date.now()) return $done();
  var argument =
    typeof $argument === "undefined" ? null : $argument;
  var arg = parseArgument(argument);
  var node = arg.node || "DIRECT";
  var url = readStore(KEY_REFRESH_URL);
  var body = readStore(KEY_REFRESH_BODY);
  // App 登录响应（CMCC-7）只会更新 cmcc_session_token，不会更新 refreshSession 模板里那份旧 cookie。
  // 只要 session token 本身就是 JSESSIONID cookie，就以它为准，避免拿已作废的旧会话去续期。
  var cookie = readStore(KEY_TOKEN);
  if (!/JSESSIONID=/.test(cookie)) cookie = readStore(KEY_REFRESH_COOKIE) || cookie;
  if (!validRefreshURL(url) || !body || !cookie) {
    console.log("[CMCC] keepalive skipped: template not captured yet");
    heartbeat("skip", false);
    alertOnce("保活缺少抓包模板", "打开中国移动 App 一次即可自动恢复。");
    $done();
    return;
  }

  var xqen = readStore(KEY_REFRESH_XQEN) || "14";
  var encKey = REQ_KEY[xqen] || REQ_KEY["14"];
  var encIv = REQ_IV[xqen] || REQ_IV["14"];
  var plain;
  try {
    plain = JSON.parse(CRYPTO.decrypt(body, encKey, encIv));
  } catch (error) {
    console.log("[CMCC] keepalive body decode failed");
    heartbeat("decode-fail", false);
    alertOnce("保活模板无法解密", "请在 Surge 里重新抓一次模板：打开中国移动 App 并进入签到页。");
    $done();
    return;
  }
  var xk = plain && plain.xk ? String(plain.xk) : "";
  if (!xk) {
    console.log("[CMCC] keepalive skipped: no xk in template");
    heartbeat("no-xk", false);
    $done();
    return;
  }

  var path = url.replace(/^https?:\/\/[^/]+/, "").replace(/\?.*$/, "");
  var ts = String(Date.now());
  var nonce = String(10000000 + Math.floor(Math.random() * 89999999));
  var jsid = (cookie.match(/JSESSIONID=([^;]+)/) || [])[1] || "null";
  var xToken = CRYPTO.encrypt(
    xk + "_" + path + "_" + ts + "_" + nonce,
    TOK_KEY,
    DEFAULT_IV
  );
  var xs =
    readStore(KEY_REFRESH_XS) ||
    CRYPTO.md5(url + "_" + body + "_Leadeon/SecurityOrganization");
  var headers = {
    Accept: "*/*",
    "Accept-Encoding": "deflate",
    "Accept-Language": "zh-Hans-CN;q=1, en-CN;q=0.9",
    "Content-Type": "application/Json",
    Cookie: cookie,
    "User-Agent":
      readStore(KEY_REFRESH_UA) ||
      "ChinaMobile/12.5.9 (iPhone; iOS 27.3; Scale/3.00)",
    "x-qen": xqen,
    "x-time": ts,
    "x-nonce": nonce,
    "x-token": xToken,
    "x-sign": CRYPTO.md5(xToken + "_" + ts + "_" + nonce + "_" + jsid),
    xs: xs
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
      alpn: "h1"
    },
    function (error, response, data) {
      if (error) {
        console.log("[CMCC] keepalive error: ");
        heartbeat("error", false);
        $done();
        return;
      }
      var status = response ? Number(response.status) : 0;
      var xpen = headerValue(response && response.headers, "x-pen");
      var payload = decodeResponse(data, xpen);
      var code = payload
        ? String(
            payload.retCode !== undefined
              ? payload.retCode
              : payload.code !== undefined
              ? payload.code
              : ""
          )
        : "";
      var msg = payload
        ? String(
            payload.retDesc || payload.retMsg || payload.retInfo || payload.msg || payload.message || payload.desc || ""
          )
        : "";
      writeStore(
        KEY_RESULT,
        Math.floor(Date.now() / 1000) + " http" + status + " " + (code || "unreadable") + (msg ? " " + msg : "")
      );
      console.log("[CMCC] keepalive " + KEEPALIVE_VERSION + " http " + status + " code " + (code || "none") + " msg " + (msg || "-"));
      console.log("[CMCC] keepalive payload: " + describePayload(payload));

      var setCookie = headerValue(response && response.headers, "set-cookie");
      var rotated = /JSESSIONID=/i.test(setCookie);
      // 会话有效时网关回 000100 + retDesc=SUCCESS + 空 rspBody，不下发新 cookie；
      // 失效时回 41xxxx（如 410100）。两种都要看 retDesc，不能只认 000000。
      var descOk = payload && /^SUCCESS$/i.test(String(payload.retDesc || ""));
      var ok = successCode(code) || descOk || (status === 200 && rotated);
      if (ok && rotated) {
        var merged = mergeCookie(cookie, setCookie);
        if (merged && merged !== cookie) {
          writeStore(KEY_REFRESH_COOKIE, merged);
          if (/^(?:^|;\s*)JSESSIONID=/.test(readStore(KEY_TOKEN))) {
            writeStore(KEY_TOKEN, merged);
          }
          console.log("[CMCC] keepalive cookie rotated");
          heartbeat("renewed", true);
          $done();
          return;
        }
      }
      if (AUTH_EXPIRED.test(code)) {
        heartbeat("expired", false);
        alertOnce(
          "App 会话已过期",
          "请在手机上打开一次中国移动 App（进入签到页即可），保活会立刻恢复。"
        );
        $done();
        return;
      }
      if (ok) {
        heartbeat("alive", true);
        $done();
        return;
      }
      heartbeat(code ? "code-" + code : "unknown", false);
      $done();
    }
  );
}

/* ---- 以下是签名与信封加解密实现（纯 JS，无依赖） ---- */
var CRYPTO = (function () {
  function gmul(a, b) {
    var p = 0;
    for (var i = 0; i < 8; i++) {
      if (b & 1) p ^= a;
      var hi = a & 0x80;
      a = (a << 1) & 0xff;
      if (hi) a ^= 0x1b;
      b >>= 1;
    }
    return p & 0xff;
  }
  function ginv(a) {
    if (!a) return 0;
    var r = 1;
    for (var i = 0; i < 254; i++) r = gmul(r, a);
    return r;
  }
  function rotl8(x, n) {
    return ((x << n) | (x >>> (8 - n))) & 0xff;
  }
  var SBOX = [],
    INVBOX = [];
  (function () {
    for (var x = 0; x < 256; x++) {
      var s = ginv(x);
      var v = s ^ rotl8(s, 1) ^ rotl8(s, 2) ^ rotl8(s, 3) ^ rotl8(s, 4) ^ 0x63;
      SBOX[x] = v & 0xff;
      INVBOX[v & 0xff] = x;
    }
  })();
  function expandKey(key) {
    var k = [];
    for (var i = 0; i < 16; i++) k.push(key.charCodeAt(i) & 0xff);
    var w = [];
    for (var j = 0; j < 4; j++) w.push(k.slice(j * 4, j * 4 + 4));
    var rcon = 1;
    for (var n = 4; n < 44; n++) {
      var t = w[n - 1].slice();
      if (n % 4 === 0) {
        t = [t[1], t[2], t[3], t[0]].map(function (b) {
          return SBOX[b];
        });
        t[0] ^= rcon;
        rcon = gmul(rcon, 2);
      }
      w.push(
        w[n - 4].map(function (b, i2) {
          return b ^ t[i2];
        })
      );
    }
    var rounds = [];
    for (var r = 0; r < 11; r++) {
      var flat = [];
      for (var c = 0; c < 4; c++) flat = flat.concat(w[r * 4 + c]);
      rounds.push(flat);
    }
    return rounds;
  }
  function addRound(s, rk) {
    for (var i = 0; i < 16; i++) s[i] ^= rk[i];
  }
  function shiftRows(s, inv) {
    var out = s.slice();
    for (var r = 0; r < 4; r++) {
      for (var c = 0; c < 4; c++) {
        out[r + 4 * c] = s[r + 4 * ((c + (inv ? 4 - r : r)) % 4)];
      }
    }
    return out;
  }
  function mixColumns(s, inv) {
    var m = inv ? [14, 11, 13, 9] : [2, 3, 1, 1];
    var out = s.slice();
    for (var c = 0; c < 4; c++) {
      var a = [s[4 * c], s[4 * c + 1], s[4 * c + 2], s[4 * c + 3]];
      for (var r = 0; r < 4; r++) {
        var v = 0;
        for (var k = 0; k < 4; k++) v ^= gmul(a[k], m[(k - r + 4) % 4]);
        out[4 * c + r] = v;
      }
    }
    return out;
  }
  function encryptBlock(block, rounds) {
    var s = block.slice();
    addRound(s, rounds[0]);
    for (var i = 1; i <= 10; i++) {
      s = s.map(function (b) {
        return SBOX[b];
      });
      s = shiftRows(s, false);
      if (i < 10) s = mixColumns(s, false);
      addRound(s, rounds[i]);
    }
    return s;
  }
  function decryptBlock(block, rounds) {
    var s = block.slice();
    addRound(s, rounds[10]);
    for (var i = 9; i >= 0; i--) {
      s = shiftRows(s, true);
      s = s.map(function (b) {
        return INVBOX[b];
      });
      addRound(s, rounds[i]);
      if (i > 0) s = mixColumns(s, true);
    }
    return s;
  }
  var B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  function base64Encode(bytes) {
    var out = "";
    for (var i = 0; i < bytes.length; i += 3) {
      var b0 = bytes[i],
        b1 = bytes[i + 1],
        b2 = bytes[i + 2];
      out += B64.charAt(b0 >> 2);
      out += B64.charAt(((b0 & 3) << 4) | ((b1 || 0) >> 4));
      out += b1 === undefined ? "=" : B64.charAt(((b1 & 15) << 2) | ((b2 || 0) >> 6));
      out += b2 === undefined ? "=" : B64.charAt(b2 & 63);
    }
    return out;
  }
  function base64Decode(text) {
    var clean = String(text).replace(/[^A-Za-z0-9+/=]/g, "");
    var bytes = [];
    for (var i = 0; i < clean.length; i += 4) {
      var c0 = B64.indexOf(clean.charAt(i));
      var c1 = B64.indexOf(clean.charAt(i + 1));
      var c2 = clean.charAt(i + 2) === "=" ? -1 : B64.indexOf(clean.charAt(i + 2));
      var c3 = clean.charAt(i + 3) === "=" ? -1 : B64.indexOf(clean.charAt(i + 3));
      if (c0 < 0 || c1 < 0) break;
      bytes.push(((c0 << 2) | (c1 >> 4)) & 0xff);
      if (c2 >= 0) bytes.push(((c1 & 15) << 4) | (c2 >> 2));
      if (c3 >= 0 && c2 >= 0) bytes.push(((c2 & 3) << 6) | c3);
    }
    return bytes;
  }
  function utf8Bytes(text) {
    var bytes = [];
    for (var i = 0; i < text.length; i++) {
      var code = text.charCodeAt(i);
      if (code < 0x80) bytes.push(code);
      else if (code < 0x800) bytes.push(0xc0 | (code >> 6), 0x80 | (code & 63));
      else if (code >= 0xd800 && code <= 0xdbff && i + 1 < text.length) {
        var next = text.charCodeAt(++i);
        var cp = 0x10000 + ((code - 0xd800) << 10) + (next - 0xdc00);
        bytes.push(
          0xf0 | (cp >> 18),
          0x80 | ((cp >> 12) & 63),
          0x80 | ((cp >> 6) & 63),
          0x80 | (cp & 63)
        );
      } else {
        bytes.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 63), 0x80 | (code & 63));
      }
    }
    return bytes;
  }
  function utf8String(bytes) {
    var out = "";
    for (var i = 0; i < bytes.length; ) {
      var b = bytes[i++];
      if (b < 0x80) out += String.fromCharCode(b);
      else if (b < 0xe0) out += String.fromCharCode(((b & 31) << 6) | (bytes[i++] & 63));
      else if (b < 0xf0) {
        out += String.fromCharCode(
          ((b & 15) << 12) | ((bytes[i++] & 63) << 6) | (bytes[i++] & 63)
        );
      } else {
        var cp =
          ((b & 7) << 18) |
          ((bytes[i++] & 63) << 12) |
          ((bytes[i++] & 63) << 6) |
          (bytes[i++] & 63);
        cp -= 0x10000;
        out += String.fromCharCode(0xd800 + (cp >> 10), 0xdc00 + (cp & 1023));
      }
    }
    return out;
  }
  function encrypt(plain, key, iv) {
    var rounds = expandKey(key);
    var bytes = utf8Bytes(plain);
    var pad = 16 - (bytes.length % 16);
    for (var i = 0; i < pad; i++) bytes.push(pad);
    var prev = utf8Bytes(iv);
    var out = [];
    for (var off = 0; off < bytes.length; off += 16) {
      var block = [];
      for (var j = 0; j < 16; j++) block.push(bytes[off + j] ^ prev[j]);
      prev = encryptBlock(block, rounds);
      out = out.concat(prev);
    }
    return base64Encode(out);
  }
  function decrypt(text, key, iv) {
    var rounds = expandKey(key);
    var bytes = base64Decode(text);
    if (!bytes.length || bytes.length % 16) throw new Error("bad-cipher");
    var prev = utf8Bytes(iv);
    var out = [];
    for (var off = 0; off < bytes.length; off += 16) {
      var block = bytes.slice(off, off + 16);
      var plain = decryptBlock(block, rounds);
      for (var j = 0; j < 16; j++) out.push(plain[j] ^ prev[j]);
      prev = block;
    }
    var pad = out[out.length - 1];
    if (pad < 1 || pad > 16) throw new Error("bad-padding");
    for (var k = out.length - pad; k < out.length; k++) {
      if (out[k] !== pad) throw new Error("bad-padding");
    }
    return utf8String(out.slice(0, out.length - pad));
  }
  function md5(text) {
    var bytes = utf8Bytes(text);
    var bits = bytes.length * 8;
    bytes.push(0x80);
    while (bytes.length % 64 !== 56) bytes.push(0);
    for (var i = 0; i < 8; i++) {
      bytes.push(Math.floor(bits / Math.pow(256, i)) & 0xff);
    }
    var S = [
      [7, 12, 17, 22],
      [5, 9, 14, 20],
      [4, 11, 16, 23],
      [6, 10, 15, 21]
    ];
    var acc = [0x67452301, 0xefcdab89, 0x98badcfe, 0x10325476];
    for (var off = 0; off < bytes.length; off += 64) {
      var w = [];
      for (var j = 0; j < 16; j++) {
        w.push(
          bytes[off + j * 4] |
            (bytes[off + j * 4 + 1] << 8) |
            (bytes[off + j * 4 + 2] << 16) |
            (bytes[off + j * 4 + 3] << 24)
        );
      }
      var a = acc[0],
        b = acc[1],
        c = acc[2],
        d = acc[3];
      for (var r = 0; r < 64; r++) {
        var f, g;
        if (r < 16) {
          f = (b & c) | (~b & d);
          g = r;
        } else if (r < 32) {
          f = (d & b) | (~d & c);
          g = (5 * r + 1) % 16;
        } else if (r < 48) {
          f = b ^ c ^ d;
          g = (3 * r + 5) % 16;
        } else {
          f = c ^ (b | ~d);
          g = (7 * r) % 16;
        }
        var sum =
          (a + f + w[g] + Math.floor(Math.abs(Math.sin(r + 1)) * 4294967296)) | 0;
        var shift = S[Math.floor(r / 16)][r % 4];
        var tmp = d;
        d = c;
        c = b;
        b = (b + ((sum << shift) | (sum >>> (32 - shift)))) | 0;
        a = tmp;
      }
      acc[0] = (acc[0] + a) | 0;
      acc[1] = (acc[1] + b) | 0;
      acc[2] = (acc[2] + c) | 0;
      acc[3] = (acc[3] + d) | 0;
    }
    return acc
      .map(function (word) {
        var out = "";
        for (var i = 0; i < 4; i++) {
          out += ("0" + ((word >>> (8 * i)) & 255).toString(16)).slice(-2);
        }
        return out;
      })
      .join("");
  }
  return { encrypt: encrypt, decrypt: decrypt, md5: md5 };
})();

main();
