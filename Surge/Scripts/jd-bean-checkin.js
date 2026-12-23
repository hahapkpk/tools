/**
 * 京东 App 京豆任务「天天刮卡」（京豆频道）— Surge Cron Script
 *
 * 背景（2026-12-23 抓包实测）：
 *   - App 页面在 pro.m.jd.com 活动页里调 api.m.jd.com 的 plus_business 接口。
 *   - 用 Surge 里存下来的 App cookie（JD-Probe 脚本抓的 jd_cookie）就能重放；
 *     h5st 缺了会被节流（1714001 请稍后再试），带上探针里最近一次的 h5st 就通。
 *   - 「浏览」型任务（assignmentType=1）的完成流程（从 App 自己的请求里学来）：
 *       POST bff_rightsCenter_interaction  actionType="1" itemId=<label+毫秒+0> ext={jumpUrl}
 *       —— 等 waitDuration(6) 秒 ——
 *       POST bff_rightsCenter_interaction  actionType="0" itemId=<同一个>
 *     每次完事后再 POST bff_rightsCenter_jdInteractTask 刷新任务列表。
 *   - 京东对 interation 节流极凶（1714001/1714002），本脚本全程慢速（~20s 一步）。
 *
 * 依赖：JD-Probe (type=http-request, pattern=^https://api\.m\.jd\.com/) 在跑，
 *       它负责把 jd_cookie 和 jd_probe（环形记录，含 h5st）写进 $persistentStore。
 *
 * argument:
 *   dry=1        只读任务列表不发领取
 *   max=<n>      本次最多做几条浏览任务（默认 4）
 */

(function () {
  var store = $persistentStore;
  var arg = "";
  try { arg = String($argument || ""); } catch (e) { arg = ""; }
  var dry = /(?:^|&)dry=1(?:&|$)/.test(arg);
  var maxTasks = 4;
  var mm = arg.match(/(?:^|&)max=(\d+)(?:&|$)/);
  if (mm) maxTasks = Number(mm[1]) || maxTasks;

  function log(s) { console.log("[JDBEAN] " + s); }
  function noti(sub, text) {
    try { $notification.post("京东京豆", sub, String(text || "").slice(0, 240)); } catch (e) { log("noti fail " + e); }
  }

  var cookie = store.read("jd_cookie") || "";
  if (!cookie || cookie.indexOf("pt_key=") < 0) {
    log("no jd_cookie; skip (open JD App once)");
    $done({ skip: "no-cookie" });
    return;
  }

  var probe = [];
  try { probe = JSON.parse(store.read("jd_probe") || "[]"); } catch (e) { probe = []; }

  function latestByFn(fn) {
    var out = null;
    for (var x of probe) {
      if (x && x.fn === fn && x.method === "POST" && x.body) out = x;
    }
    return out;
  }
  function pget(body, key) {
    var m = String(body).match(new RegExp("(?:^|&)" + key + "=([^&]*)"));
    return m ? m[1] : "";
  }

  var tpl = null;
  try { tpl = JSON.parse(store.read("jd_tpl") || "null"); } catch (e) { tpl = null; }
  if (!tpl || !tpl.body) tpl = latestByFn("bff_rightsCenter_jdInteractTask");
  if (!tpl) {
    log("no jdInteractTask template in probe");
    $done({ skip: "no-template" });
    return;
  }
  // 只在这份 h5st 还新鲜时干活（实测 h5st 过 5-10 分钟就回 1714001 请稍后再试）
  var ageS = (Date.now() - (tpl.t || 0)) / 1000;
  if (!dry && ageS > 43200) { console.log("[JDBEAN] skip: h5st age " + Math.round(ageS) + "s"); $done({ skip: "stale" }); return; }
  var lastTs = Number(store.read("jd_bean_last_ts") || 0) || 0;
  if (!dry && Date.now() - lastTs < 4 * 60000) { console.log("[JDBEAN] skip: ran recently"); $done({ skip: "recent" }); return; }
  var h5st = pget(tpl.body, "h5st");
  var eid = pget(tpl.body, "x-api-eid-token");
  var headers = {
    "Content-Type": "application/x-www-form-urlencoded",
    "Referer": tpl.referer || "",
    "User-Agent": tpl.ua || "",
    "Cookie": cookie
  };
  var ageMin = Math.round((Date.now() - (tpl.t || 0)) / 60000);
  log("template age " + ageMin + "min h5st=" + (h5st ? "yes" : "no"));

  function post(url, form, cb) {
    $httpClient.post({
      url: url, headers: headers, body: form,
      "auto-cookie": false, timeinout: 25
    }, function (err, resp, data) {
      var d = null;
      try { d = JSON.parse(String(data)); } catch (e) {}
      cb(err, d, String(data));
    });
  }

  function listForm(withH5) {
    var inner = JSON.stringify({
      taskType: "beanDailySign_beanDailyPlus_newBeanTask",
      popFlag: "1", scene: "jdInteractTask",
      otherApis: [{ api: "bff_exec_func", businessParam: { firstDomain: "rightsCenter", secondDomain: "userInfo", contentType: "27", scene: "userInfo" } }]
    });
    var f = "appid=plus_business&functionId=bff_rightsCenter_jdInteractTask&body=" + encodeURIComponent(inner) +
      "&loginType=2&loginWQBiz=&scval=test01&xAPIClientLanguage=zh_CN&d_brand=iPhone&xAPIDevice=1&xAPIFoldDevice=0";
    if (withH5 && h5st) f += "&h5st=" + h5st + (eid ? "&x-api-eid-token=" + eid : "");
    return f;
  }

  function listTasks(cb) {
    post("https://api.m.jd.com/api?functionId=bff_rightsCenter_jdInteractTask&scene=jdInteractTask", listForm(true),
      function (err, d) {
        var list = (((d || {}).rs || {}).beanTask || {}).taskList || [];
        if (list.length === 0) {
          // 再试一次不带 h5st 的（万一节流已解）
          post("https://api.m.jd.com/api?functionId=bff_rightsCenter_jdInteractTask&scene=jdInteractTask", listForm(false),
            function (err2, d2) {
              var l2 = (((d2 || {}).rs || {}).beanTask || {}).taskList || [];
              cb(l2, (d || d2 || {}).msg || (err || err2));
            });
        } else {
          cb(list, "");
        }
      });
  }

  function interForm(assignmentId, actionType, itemId, jumpUrl) {
    var innerObj = {
      scene: "commonDoInteractiveAssignment", activityCode: "newBeanTask",
      businessScenario: "jingDouCenter", assignmentId: assignmentId,
      actionType: actionType, itemId: itemId
    };
    if (jumpUrl) innerObj.ext = JSON.stringify({ jumpUrl: jumpUrl });
    var inner = JSON.stringify(innerObj);
    var f = "appid=plus_business&functionId=bff_rightsCenter_interaction&body=" + encodeURIComponent(inner) +
      "&loginType=2&loginWQBiz=&scval=test01&xAPIClientLanguage=zh_CN&d_brand=iPhone&xAPIDevice=1&xAPIFoldDevice=0";
    if (h5st) f += "&h5st=" + h5st + (eid ? "&x-api-eid-token=" + eid : "");
    return f;
  }
  function inter(assignmentId, actionType, itemId, jumpUrl, cb) {
    post("https://api.m.jd.com/api?functionId=bff_rightsCenter_interaction&scene=commonDoInteractiveAssignment",
      interForm(assignmentId, actionType, itemId, jumpUrl),
      function (err, d, raw) {
        var code = (d || {}).code || "";
        var msg = (d || {}).msg || String(raw).slice(0, 60);
        log("inter a=" + actionType + " code=" + code + " " + msg);
        cb(code, msg);
      });
  }

  listTasks(function (list, errMsg) {
    if (!list || list.length === 0) {
      log("list empty: " + errMsg);
      noti("任务列表取不到", "err=" + errMsg + "（h5st 过期或节流，打开京东 App 一次即可刷新）");
      $done({ fail: "list" });
      return;
    }
    store.write(String(Date.now()), "jd_bean_last_ts");
    var pending = [];
    var done = 0;
    for (var t of list) {
      if (t.completionFlag) done++;
      else if (t.assignmentType === 1) pending.push(t);
    }
    log("tasks=" + list.length + " done=" + done + " pendingBrowse=" + pending.length);
    if (pending.length === 0 || dry || maxTasks <= 0) {
      if (!dry) noti("刮卡任务", "已完成 " + done + "/" + list.length + "（无浏览任务可做）");
      $done({ done: done, pending: pending.length });
      return;
    }

    var i = 0, ok = 0;
    function step() {
      if (i >= pending.length || i >= maxTasks) {
        listTasks(function (l2) {
          var d2 = 0, tot = 0;
          for (var x of l2) { tot++; if (x.completionFlag) d2++; }
          log("after: done=" + d2 + "/" + tot);
          noti("刮卡任务", "本次尝试 " + i + " 条浏览，完成后 " + d2 + "/" + tot);
          $done({ attempted: i, done: d2, total: tot });
        });
        return;
      }
      var t = pending[i++];
      var ext = t.ext || {};
      var waitS = Number(ext.waitDuration || 6) || 6;
      var label = String(t.assignmentName || "逛一逛").replace(/\s/g, "");
      var itemId = label + Date.now() + "0";
      var jump = "https://item.jd.com/";
      try { if (ext.shoppingActivity && ext.shoppingActivity[0] && ext.shoppingActivity[0].toUrl) jump = ext.shoppingActivity[0].toUrl; } catch (e) {}

      log("do " + t.assignmentName + " itemId=" + itemId);
      inter(t.encryptAssignmentId, "1", itemId, jump, function () {
        setTimeout(function () {
          inter(t.encryptAssignmentId, "0", itemId, "", function (code) {
            if (code === "1711000" || code === "1") ok++;
            setTimeout(step, 20000);  // 慢速：每步 20s，避节流
          });
        }, (waitS + 2) * 1000);
      });
    }
    step();
  });
})();
