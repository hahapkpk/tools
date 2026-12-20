/*
 * 墨迹天气 · 生活圈去内容（http-request 短路）v2
 * ------------------------------------------------------------------
 * v1 的问题：只保留了会清空的数组，丢掉了真实响应里的
 *   card/subscribe.search_icon、search_native_params（后者是 App 会
 *   二次解析的 JSON 字符串），以及 index_flow 缺失 msg / rc.p，
 *   结果 App 显示「服务器异常，请稍后重试」。
 *
 * v2：结构与真实响应逐字段对齐，只把列表清空，并用 JSON.stringify
 *     构造响应，避免手写转义出错。
 */

(function () {
  var url = ($request && $request.url) || "";
  var payload = null;

  if (url.indexOf("/shortvideo/video/index_flow") >= 0) {
    payload = {
      code: 0,
      msg: "ok",
      rc: { c: 0, p: "ok" },
      item_list: [],
      is_creator: 0,
      recommend_source: 0
    };
  } else if (url.indexOf("/shortvideo/card/subscribe") >= 0) {
    // search_native_params 必须是一个"JSON 字符串"，不能是对象
    payload = {
      add_card_list: [],
      rc: { c: 0 },
      search_flag: "0",
      search_icon: "",
      search_native_params: JSON.stringify({
        animation: "", ids: "f5", return_id: {},
        propertys: { search_type: 1 }, nav_bar: {}
      }),
      video_flag: "0"
    };
  } else if (url.indexOf("/shortvideo/video_user/hotGuyRcm") >= 0) {
    payload = { code: 0, msg: "ok", rc: { c: 0, p: "ok" }, item_list: [] };
  } else if (url.indexOf("/shortvideo/zone") >= 0) {
    payload = {
      code: 0, msg: "ok", rc: { c: 0, p: "ok" },
      follow_status: 1, item_list: []
    };
  }

  if (payload === null) {
    $done({});
    return;
  }

  $done({
    response: {
      status: 200,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    }
  });
})();
