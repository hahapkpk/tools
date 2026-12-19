/*
 * 墨迹天气 · 首页 homeV2 去推广  v2
 * ------------------------------------------------------------------
 * 目标：https://weather.api.moji.com/data/homeV2
 * 该接口返回 protobuf，旧 [Body Rewrite] 的 http-response-jq 只能处理 JSON。
 *
 * 按 protobuf wire format 扫描顶层字段，丢弃：
 *   - field 8：推广 URL 列表（a.app.qq.com 下载推广、index.moji.com/show 等）
 *   - field 9：升级/福利弹窗（"墨迹送福利"、"35℃免费领雪碧，马上升级吧！"）
 * 其余字段按原始字节拼接，不重新编码，天气主体不受影响。
 *
 * v2：兼容 Surge 运行时 body 的多种承载类型（Uint8Array / ArrayBuffer /
 *     TypedArray / Latin-1 字符串 / 普通数组），并输出诊断日志到 Script Logs。
 */

(function () {
  var DROP = [8, 9];
  var TAG = '[moji-homev2]';

  function toU8(b) {
    if (b === null || b === undefined) return null;

    if (typeof b === 'string') {
      // 非 binary 模式会给字符串（按 UTF-8/latin1 混合解码，仅作兜底）
      var u = new Uint8Array(b.length), i;
      for (i = 0; i < b.length; i++) u[i] = b.charCodeAt(i) & 0xff;
      return u;
    }
    if (b instanceof Uint8Array) return b;
    if (typeof ArrayBuffer !== 'undefined' && b instanceof ArrayBuffer) return new Uint8Array(b);
    if (typeof ArrayBuffer !== 'undefined' && ArrayBuffer.isView && ArrayBuffer.isView(b)) {
      return new Uint8Array(b.buffer, b.byteOffset || 0, b.byteLength);
    }
    if (Array.isArray(b)) return new Uint8Array(b);
    // 自定义 Data 包装（部分 JS 运行时）
    if (b.byteLength !== undefined) {
      return b.buffer ? new Uint8Array(b.buffer, b.byteOffset || 0, b.byteLength)
                      : new Uint8Array(b.byteLength);
    }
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
    var raw = $response.body;
    var body = toU8(raw);
    console.log(TAG + ' type=' + Object.prototype.toString.call(raw)
      + ' len=' + (raw && raw.length)
      + ' u8=' + (body ? body.length : 'null')
      + (body && body.length >= 2 ? ' head=' + body[0] + ',' + body[1] : ''));

    if (!body || body.length < 4) {
      console.log(TAG + ' skip: empty or too small');
      $done({});
      return;
    }

    var keep = [], i = 0, segStart = 0, dropped = 0, fields = [];
    while (i < body.length) {
      var start = i;
      var kv = readVarint(body, i);
      var key = kv[0];
      i = kv[1];
      var field = Math.floor(key / 8);
      var wt = key % 8;
      fields.push(field + ':' + wt);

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
        throw new Error('bad wiretype ' + wt + ' at ' + start);
      }
      if (i > body.length) throw new Error('overrun at ' + start);

      if (DROP.indexOf(field) !== -1) {
        if (start > segStart) keep.push(body.subarray(segStart, start));
        segStart = i;
        dropped++;
      }
    }
    if (segStart < body.length) keep.push(body.subarray(segStart));

    console.log(TAG + ' fields=[' + fields.join(' ') + '] dropped=' + dropped);

    if (!dropped) {
      console.log(TAG + ' nothing to drop');
      $done({});
      return;
    }

    var total = 0, k;
    for (k = 0; k < keep.length; k++) total += keep[k].length;
    var out = new Uint8Array(total), o = 0;
    for (k = 0; k < keep.length; k++) {
      out.set(keep[k], o);
      o += keep[k].length;
    }
    console.log(TAG + ' in=' + body.length + ' out=' + out.length + ' sent=Uint8Array');
    $done({ body: out });
  } catch (e) {
    console.log(TAG + ' ERROR ' + (e && e.message ? e.message : String(e)));
    $done({});
  }
})();
