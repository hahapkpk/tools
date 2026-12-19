/*
 * 墨迹天气 · 首页 homeV2 去推广
 * ------------------------------------------------------------------
 * 目标：https://weather.api.moji.com/data/homeV2
 * 该接口返回 protobuf（Surge 解压后交给脚本的是原始二进制），
 * 旧版模块的 [Body Rewrite] 用 http-response-jq，只能处理 JSON，对它无效。
 *
 * 处理方式：按 protobuf wire format 扫描顶层字段，丢弃
 *   - field 8：推广 URL 列表（a.app.qq.com 下载推广、index.moji.com/show 等）
 *   - field 9：升级/福利弹窗（"墨迹送福利"、"35℃免费领雪碧，马上升级吧！"）
 * 其余字段原样按字节拷贝，不重新编码，天气主体不受影响。
 *
 * 模块参数：type=http-response, requires-body=true, binary-body-mode=true
 */

(function () {
  var DROP = [8, 9];

  function toU8(b) {
    if (!b) return null;
    if (b instanceof Uint8Array) return b;
    if (typeof ArrayBuffer !== 'undefined' && b instanceof ArrayBuffer) return new Uint8Array(b);
    if (Object.prototype.toString.call(b) === '[object ArrayBuffer]') return new Uint8Array(b);
    if (Array.isArray(b)) return new Uint8Array(b);
    return null;
  }

  function readVarint(buf, i) {
    var result = 0, shift = 0, b;
    while (true) {
      if (i >= buf.length) throw new Error('truncated varint');
      b = buf[i++];
      result += (b & 0x7f) * Math.pow(2, shift);
      if ((b & 0x80) === 0) return [result, i];
      shift += 7;
      if (shift > 63) throw new Error('varint too long');
    }
  }

  try {
    var body = toU8($response.body);
    if (!body || body.length < 4) { $done({}); return; }

    var keep = [], i = 0, segStart = 0, dropped = 0;
    while (i < body.length) {
      var start = i;
      var kv = readVarint(body, i);
      var key = kv[0];
      i = kv[1];
      var field = Math.floor(key / 8);
      var wt = key % 8;

      if (wt === 0) {
        i = readVarint(body, i)[1];
      } else if (wt === 1) {
        i += 8;
      } else if (wt === 5) {
        i += 4;
      } else if (wt === 2) {
        var lv = readVarint(body, i);
        i = lv[1] + lv[0];
      } else {
        throw new Error('bad wiretype ' + wt);
      }
      if (i > body.length) throw new Error('overrun');

      if (DROP.indexOf(field) !== -1) {
        if (start > segStart) keep.push(body.subarray(segStart, start));
        segStart = i;
        dropped++;
      }
    }
    if (segStart < body.length) keep.push(body.subarray(segStart));

    if (!dropped) { $done({}); return; }

    var total = 0, k;
    for (k = 0; k < keep.length; k++) total += keep[k].length;
    var out = new Uint8Array(total), o = 0;
    for (k = 0; k < keep.length; k++) {
      out.set(keep[k], o);
      o += keep[k].length;
    }
    $done({ body: out });
  } catch (e) {
    // 解析失败就原样放行，绝不破坏首页
    $done({});
  }
})();
