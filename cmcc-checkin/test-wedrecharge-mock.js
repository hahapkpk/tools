const fs = require("fs");
const path = require("path");
const vm = require("vm");

const source = fs.readFileSync(
  path.join(__dirname, "cmcc-wedrecharge.loon.js"),
  "utf8"
);

function assert(condition, message) {
  if (!condition) throw new Error("ASSERT FAILED: " + message);
}

function todayKey(now) {
  now = now || new Date();
  const pad = (value) => String(value).padStart(2, "0");
  return (
    String(now.getFullYear()) +
    pad(now.getMonth() + 1) +
    pad(now.getDate())
  );
}

function fixedDate(iso) {
  const RealDate = Date;
  return class extends RealDate {
    constructor(...args) {
      if (args.length) {
        super(...args);
      } else {
        super(iso);
      }
    }

    static now() {
      return new RealDate(iso).getTime();
    }
  };
}

function run(options) {
  options = options || {};
  const store = Object.assign(
    {
      cmcc_jwt_token: "jwt-old",
      cmcc_session_token: "token-old",
      cmcc_yx: "1391563122",
      cmcc_user_check_id: "check-id",
      cmcc_province_code: "270",
      cmcc_city_code: "0712",
      cmcc_refresh_url:
        "https://client.app.coc.10086.cn/biz-orange/DN/refreshSession",
      cmcc_refresh_body: '{"refresh":"template"}',
      cmcc_refresh_xs: "xs-value",
      cmcc_refresh_cookie: "JSESSIONID=old; ticketID=old-ticket",
    },
    options.store || {}
  );
  const requests = [];
  const notifications = [];
  let doneCount = 0;
  let queryCount = 0;

  function reply(url, method, body) {
    requests.push({ url, method, body });
    if (url.indexOf("/_pub/rec_login") >= 0) {
      return [
        null,
        { status: 200, headers: {} },
        JSON.stringify({ code: "0", msg: "success", data: {} }),
      ];
    }
    if (url.indexOf("/refreshSession") >= 0) {
      return [
        null,
        {
          status: 200,
          headers: {
            "set-cookie": "JSESSIONID=new; Path=/; HttpOnly",
          },
        },
        "ok",
      ];
    }
    if (url.indexOf("/qwhdsso/login") >= 0) {
      return [
        null,
        { status: 200, headers: {} },
        '<script>var loginPath = "/qwhdsso/appTokenLogin";</script>',
      ];
    }
    if (url.indexOf("/qwhdsso/appTokenLogin") >= 0) {
      let payload = {};
      try {
        payload = JSON.parse(body || "{}");
      } catch (error) {
        payload = {};
      }
      if (!payload.token) {
        return [
          null,
          { status: 200, headers: {} },
          JSON.stringify({
            code: "FAILED",
            msg: "APP登录状态已过期",
          }),
        ];
      }
      return [
        null,
        { status: 200, headers: {} },
        JSON.stringify({
          code: "SUCCESS",
          msg: "success",
          data: {
            url:
              "https://wx.10086.cn/hlwyxhdhub/act-wedrecharge/1024101716" +
              "?pageId=1849008675699650560&channelId=P00000144919" +
              "&yx=1391563122&token=test-token",
            jwt: "jwt-new",
          },
        }),
      ];
    }
    if (url.indexOf("/act-wedrecharge/") >= 0) {
      return [null, { status: 200, headers: {} }, "<html>activity</html>"];
    }
    if (url.indexOf("/signFinishTask") >= 0) {
      return [
        null,
        { status: 200, headers: {} },
        JSON.stringify(
          options.signResult || {
            code: "0",
            msg: "success",
            data: null,
          }
        ),
      ];
    }
    if (url.indexOf("/querySignActInfo") >= 0) {
      queryCount += 1;
      if (options.limited) {
        return [
          null,
          { status: 200, headers: {} },
          JSON.stringify({
            code: "GWT_LIMITED",
            msg: "[FL]当前活动太火爆了，请稍后重试吧~",
            status: "GWT_LIMITED",
            success: false,
            data: null,
          }),
        ];
      }
      const signed = options.signedFirst
        ? queryCount > 1
        : options.signed !== false;
      const data = {
        isTodaySign: signed ? "1" : "0",
        signTimes: signed ? "2" : "1",
      };
      if (!signed && options.rdStatus !== undefined) {
        data.rdStatus = options.rdStatus;
      }
      if (!signed && options.clockTask) {
        data.taskList = [
          {
            taskId: "llym",
            taskType: "1",
            status: "2",
            order: 1,
          },
          {
            taskId: "ljdk2",
            taskType: "5",
            status: "0",
            order: 2,
          },
          {
            taskId: "czhf",
            taskType: "5",
            status: "0",
            order: 3,
          },
        ];
      }
      return [
        null,
        { status: 200, headers: {} },
        JSON.stringify({
          code: "0",
          msg: "success",
          data,
        }),
      ];
    }
    return [null, { status: 404, headers: {} }, "not found"];
  }

  const sandbox = {
    $argument: options.argument || {},
    $persistentStore: {
      read(key) {
        return Object.prototype.hasOwnProperty.call(store, key)
          ? store[key]
          : null;
      },
      write(value, key) {
        store[key] = String(value);
        return true;
      },
    },
    $httpClient: {
      get(request, callback) {
        const result = reply(request.url, "GET");
        callback(result[0], result[1], result[2]);
      },
      post(request, callback) {
        const result = reply(request.url, "POST", request.body);
        callback(result[0], result[1], result[2]);
      },
    },
    $notification: {
      post(title, subtitle, body) {
        notifications.push({ title, subtitle, body });
      },
    },
    $done() {
      doneCount += 1;
    },
    console: { log() {} },
    setTimeout,
    Date: options.now ? fixedDate(options.now) : Date,
    Math,
    JSON,
    String,
    Number,
    Object,
    RegExp,
    Error,
    encodeURIComponent,
    decodeURIComponent,
    escape,
    TextDecoder,
    TextEncoder,
    Uint8Array,
    ArrayBuffer,
  };

  vm.runInNewContext(source, sandbox, {
    filename: "cmcc-wedrecharge.loon.js",
  });
  return { store, requests, notifications, doneCount };
}

function runSuccessTest() {
  const result = run();
  assert(result.doneCount === 1, "script should finish once");
  assert(
    result.requests[0].url.indexOf("/refreshSession") >= 0,
    "first request should refresh the App session"
  );
  assert(
    result.requests[1].url.indexOf("/qwhdsso/login") >= 0,
    "second request should be the SSO login page"
  );
  assert(
    result.requests.some(
      (item) => item.url.indexOf("/appTokenLogin") >= 0
    ),
    "should call appTokenLogin"
  );
  const recIndex = result.requests.findIndex(
    (item) => item.url.indexOf("/_pub/rec_login") >= 0
  );
  const signIndex = result.requests.findIndex(
    (item) => item.url.indexOf("/signFinishTask") >= 0
  );
  assert(
    recIndex >= 0 && recIndex < signIndex,
    "rec_login should run before signFinishTask"
  );
  const sign = result.requests.find(
    (item) => item.url.indexOf("/signFinishTask") >= 0
  );
  assert(sign, "should call signFinishTask");
  assert(
    sign.body === JSON.stringify({ taskId: "llym" }),
    "signFinishTask body should contain taskId llym"
  );
  assert(
    result.store.cmcc_jwt_token === "jwt-new",
    "rotated jwt should be saved"
  );
  assert(
    result.store.cmcc_session_token.indexOf("JSESSIONID=new") >= 0,
    "refreshSession cookie should be persisted"
  );
  const tokenLogin = result.requests
    .filter((item) => item.url.indexOf("/appTokenLogin") >= 0)
    .map((item) => JSON.parse(item.body))
    .find((payload) => payload.token);
  assert(
    tokenLogin && tokenLogin.token.indexOf("JSESSIONID=new") >= 0,
    "appTokenLogin should use the refreshed cookie token"
  );
  assert(
    result.notifications.length === 1 &&
      result.notifications[0].subtitle === "打卡成功",
    "success notification should be sent"
  );
  assert(
    result.store.cmcc_wed_signed_date === todayKey(),
    "successful run should record today's signed date"
  );
}

function runNotSignedTest() {
  const result = run({
    signed: false,
    now: "2026-12-16T09:00:00+08:00",
  });
  assert(
    result.notifications.length === 0,
    "not-signed before the retry window ends must stay silent"
  );
  assert(result.doneCount === 1, "deferred retry should finish once");
}

function runFinalFailureTest() {
  const result = run({
    signed: false,
    now: "2026-12-16T11:30:00+08:00",
  });
  assert(
    result.notifications.length === 1 &&
      result.notifications[0].subtitle === "重试已结束",
    "final retry failure should send one summary notification"
  );
}

function runRdStatus4Test() {
  const now = "2026-12-16T09:00:00+08:00";
  const result = run({
    signed: false,
    rdStatus: "4",
    now,
  });
  const signTasks = result.requests.filter(
    (item) => item.url.indexOf("/signFinishTask") >= 0
  );
  assert(
    result.notifications.length === 1 &&
      result.notifications[0].subtitle === "今日已签到",
    "rdStatus=4 should be treated as already signed today"
  );
  assert(
    signTasks.length === 1,
    "rdStatus=4 must not trigger an extra fallback sign task"
  );
  assert(
    result.store.cmcc_wed_signed_date ===
      todayKey(new Date(now)),
    "rdStatus=4 should persist today's signed date"
  );
}

function runLimitedRetryTest() {
  const result = run({
    limited: true,
    now: "2026-12-16T09:00:00+08:00",
  });
  assert(
    result.notifications.length === 0,
    "GWT_LIMITED should be retried without an intermediate notification"
  );
  assert(result.doneCount === 1, "limited retry should finish once");
}

function runArgumentTest() {
  const result = run({
    argument: {
      activityId: "99990001",
      pageId: "123",
      channelId: "P00000999",
      taskId: "test-task",
    },
  });
  const login = result.requests.find(
    (item) => item.url.indexOf("/qwhdsso/login") >= 0
  ).url;
  assert(
    login.indexOf("99990001") >= 0 &&
      login.indexOf("P00000999") >= 0,
    "custom activity/page/channel should be used"
  );
  const sign = result.requests.find(
    (item) => item.url.indexOf("/signFinishTask") >= 0
  );
  assert(
    sign.body === JSON.stringify({ taskId: "test-task" }),
    "custom taskId should be used"
  );
}

function runClockFallbackTest() {
  const result = run({ signedFirst: true, clockTask: true });
  const signTasks = result.requests
    .filter((item) => item.url.indexOf("/signFinishTask") >= 0)
    .map((item) => JSON.parse(item.body).taskId);
  assert(
    signTasks[0] === "llym",
    "first sign attempt should be llym"
  );
  assert(
    signTasks[1] === "ljdk2",
    "fallback should pick the first pending taskType=5 task"
  );
  assert(
    signTasks.indexOf("czhf") < 0,
    "recharge task must be skipped"
  );
  assert(
    result.notifications.length === 1 &&
      result.notifications[0].subtitle === "打卡成功",
    "fallback should confirm success after re-query"
  );
}

function runSkipSignedTest() {
  const result = run({
    store: { cmcc_wed_signed_date: todayKey() },
  });
  assert(
    result.requests.length === 0,
    "already signed today should skip all requests"
  );
  assert(result.doneCount === 1, "skip should finish once");
  assert(
    result.notifications.length === 0,
    "skip should not notify"
  );
}

runSuccessTest();
runNotSignedTest();
runFinalFailureTest();
runRdStatus4Test();
runLimitedRetryTest();
runArgumentTest();
runClockFallbackTest();
runSkipSignedTest();

console.log("wedrecharge mock tests passed: 8 scenarios");
