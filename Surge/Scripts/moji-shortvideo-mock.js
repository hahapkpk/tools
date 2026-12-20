/*
 * 墨迹天气 · 生活圈去内容（http-request 短路）
 * ------------------------------------------------------------------
 * 在请求阶段直接构造响应，不发往服务器。
 * 为什么不走 Map Local：该接口在 profile 的 [Map Local] 里始终未命中
 * （http_probe 实测仍是 200/191ms/Server: MJWS），改用 http-request
 * 脚本短路，不受 Map Local 的 HTTP 引擎条件限制。
 *
 * 真实结构（2026-12-20 抓包）：
 *   /shortvideo/video/index_flow
 *     {"code":0,"rc":{"c":0},"item_list":[10 条视频],"is_creator":0,"recommend_source":0}
 *   /shortvideo/card/subscribe
 *     {"add_card_list":[生活圈,达人推荐,关注],"rc":{"c":0},"search_flag":"0","video_flag":"0"}
 *   /shortvideo/video_user/hotGuyRcm   达人推荐列表
 *   /shortvideo/zone/follow_src_zone
 *     {"code":0,"msg":"ok","rc":{"c":0,"p":"ok"},"follow_status":1,"item_list":[]}
 *
 * 策略：字段名/顺序/类型全部照抄真实响应，只把列表换成空数组，
 * 保证 App 解析成功（区别于旧方案返回空格导致的解析失败）。
 */

(function () {
  var url = ($request && $request.url) || "";
  var body = null;

  if (url.indexOf("/shortvideo/video/index_flow") >= 0) {
    body = '{"code":0,"rc":{"c":0},"item_list":[],"is_creator":0,"recommend_source":0}';
  } else if (url.indexOf("/shortvideo/card/subscribe") >= 0) {
    body = '{"add_card_list":[],"rc":{"c":0},"search_flag":"0","video_flag":"0"}';
  } else if (url.indexOf("/shortvideo/video_user/hotGuyRcm") >= 0) {
    body = '{"code":0,"msg":"ok","rc":{"c":0,"p":"ok"},"item_list":[]}';
  } else if (url.indexOf("/shortvideo/zone") >= 0) {
    body = '{"code":0,"msg":"ok","rc":{"c":0,"p":"ok"},"follow_status":1,"item_list":[]}';
  }

  if (body === null) {
    // 其它 shortvideo 接口不处理，原样放行
    $done({});
    return;
  }

  $done({
    response: {
      status: 200,
      headers: { "Content-Type": "application/json; charset=utf-8" },
      body: body
    }
  });
})();
