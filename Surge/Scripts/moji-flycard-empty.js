/*
 * 墨迹天气 · flyCard 去广告卡片
 * ------------------------------------------------------------------
 * 目标：https://fcard.api.moji.com/flycard/flyCard
 * 响应是 protobuf（Surge 解压后为原始二进制）：
 *   field 1 = 0
 *   field 3 = 卡片集 ID（32 字节）
 *   field 4 = 卡片列表（重复，每条含图片 URL / video_ids / ids）
 *
 * 策略：返回最小合法响应 `08 00`（field 1 = 0，不含 field 4 列表）。
 * protobuf 缺字段即默认值，App 应得到 0 张卡而不是解析失败——
 * 这与"删掉已有字段"不同，不会破坏结构完整性。
 *
 * 模块参数：type=http-response, requires-body=false, binary-body-mode=true
 */

(function () {
  try {
    $done({ body: new Uint8Array([0x08, 0x00]) });
  } catch (e) {
    $done({});
  }
})();
