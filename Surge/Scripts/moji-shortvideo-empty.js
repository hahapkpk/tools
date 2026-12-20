/*
 * 墨迹天气 · 生活圈去内容
 * ------------------------------------------------------------------
 * 目标：https://vdo.api.moji.com/shortvideo/*
 *
 * 各接口的真实结构（2026-12-20 抓包确认）：
 *   /shortvideo/video/index_flow
 *     {"code":0,"rc":{"c":0},"item_list":[ 10 条视频 ],"is_creator":0,"recommend_source":0}
 *   /shortvideo/card/subscribe
 *     {"add_card_list":[{生活圈},{达人推荐},{关注}],"rc":{"c":0},"search_flag":"0",...}
 *   /shortvideo/video_user/hotGuyRcm
 *     达人推荐列表
 *   /shortvideo/zone/follow_src_zone
 *     {"code":0,"msg":"ok","rc":{"c":0,"p":"ok"},"follow_status":1,"item_list":[]}
 *
 * 策略：递归把所有数组清空，对象与标量原样保留。
 * 这样 code/msg/rc 等校验字段都在，App 解析出"空列表"而不是解析失败——
 * 区别于旧方案返回空格 " "（会触发解析错误，也是启动变慢的嫌疑源）。
 */

(function () {
  try {
    var body = $response.body;
    if (typeof body !== "string") {
      $done({});
      return;
    }
    var obj = JSON.parse(body);
    function wipe(v) {
      if (Array.isArray(v)) return [];
      if (v && typeof v === "object") {
        for (var k in v) {
          if (Object.prototype.hasOwnProperty.call(v, k)) v[k] = wipe(v[k]);
        }
      }
      return v;
    }
    $done({ body: JSON.stringify(wipe(obj)) });
  } catch (e) {
    // 非 JSON（不该发生）就原样放行，绝不破坏响应
    $done({});
  }
})();
