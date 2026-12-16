const fs = require("fs");
const path = require("path");
const vm = require("vm");

const source = fs.readFileSync(
  path.join(__dirname, "cmcc-capture.loon.js"),
  "utf8"
);

function assert(condition, message) {
  if (!condition) throw new Error("ASSERT FAILED: " + message);
}

function dateKey(now) {
  return (
    String(now.getFullYear()) +
    String(now.getMonth() + 1).padStart(2, "0") +
    String(now.getDate()).padStart(2, "0")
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

function runCheckinFlow(options) {
  options = options || {};
  const checkinSource = fs.readFileSync(
    path.join(__dirname, "cmcc-checkin.loon.js"),
    "utf8"
  );
  const today = dateKey(
    options.now ? new Date(options.now) : new Date()
  );
  const store = Object.assign(
    {
      cmcc_jwt_token: "jwt-from-store",
      cmcc_session_token: "token-from-store",
      cmcc_yx: "yx-from-store",
      cmcc_user_check_id: "check-id-from-store",
    },
    options.store || {}
  );
  if (options.signedToday) store.cmcc_checkin_date = today;
  const notifications = [];
  const requests = [];
  const logs = [];
  let doneCount = 0;
  let markstatusCount = 0;

  function sendJson(spec, callback) {
    const hasBody =
      spec &&
      Object.prototype.hasOwnProperty.call(spec, "body");
    const status = spec && spec.status ? spec.status : 200;
    const body = hasBody ? spec.body : spec;
    callback(
      null,
      { status, headers: {} },
      typeof body === "string" ? body : JSON.stringify(body)
    );
  }

  function getReply(url, callback) {
    requests.push(url);
    if (url.indexOf("/qwhdsso/login") >= 0) {
      const status = options.loginStatus || 200;
      callback(
        null,
        { status, headers: {} },
        status === 200
          ? '<script>var loginPath = "/qwhdsso/appTokenLogin?sid=test";</script>'
          : "mock login error"
      );
      return;
    }
    if (url.indexOf("/qwhdmark/") >= 0) {
      callback(
        null,
        {
          status: 200,
          headers: {
            "set-cookie":
              "QWHD_SESSION_TOKEN=session-from-page; Path=/; HttpOnly",
          },
        },
        "<html>check-in page</html>"
      );
      return;
    }
    callback(null, { status: 500, headers: {} }, "unexpected get");
  }

  function postReply(url, callback) {
    requests.push(url);
    if (url.indexOf("appTokenLogin") >= 0) {
      callback(
        null,
        { status: 200, headers: {} },
        JSON.stringify({
          code: "SUCCESS",
          data: {
            url:
              "https://wx.10086.cn/qwhdhub/qwhdmark/1021122301" +
              "?channelId=P00000132551&yx=yx-from-store",
            jwt: "rotated-jwt",
          },
        })
      );
      return;
    }
    if (url.indexOf("/domark") >= 0) {
      sendJson(
        options.domark || {
          code: "SUCCESS",
          success: true,
          msg: "签到成功",
          data: { markPrize: null },
        },
        callback
      );
      return;
    }
    if (url.indexOf("/markstatus") >= 0) {
      let spec = options.markstatus;
      if (typeof spec === "function") spec = spec(markstatusCount);
      if (Array.isArray(spec)) {
        spec = spec[Math.min(markstatusCount, spec.length - 1)];
      }
      markstatusCount += 1;
      sendJson(
        spec || { code: "SUCCESS", data: {} },
        callback
      );
      return;
    }
    if (url.indexOf("/taskAward/") >= 0) {
      sendJson(
        {
          code: "SUCCESS",
          data: {
            prizeName: "500MB日包流量券",
            prizeValue: 500,
            prizeCategory: "FLOW",
          },
        },
        callback
      );
      return;
    }
    callback(null, { status: 500, headers: {} }, "unexpected post");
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
        getReply(request.url, callback);
      },
      post(request, callback) {
        postReply(request.url, callback);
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
    console: {
      log(message) {
        logs.push(String(message));
      },
    },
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
  vm.runInNewContext(checkinSource, sandbox, {
    filename: "cmcc-checkin.loon.js",
  });
  return { store, notifications, requests, logs, doneCount, today };
}

function run(request, initialStore) {
  const store = Object.assign({}, initialStore || {});
  const writes = [];
  const notifications = [];
  let doneResult = null;
  let doneCount = 0;

  const sandbox = {
    $request: request,
    $persistentStore: {
      read(key) {
        return Object.prototype.hasOwnProperty.call(store, key)
          ? store[key]
          : null;
      },
      write(value, key) {
        store[key] = String(value);
        writes.push(key);
        return true;
      },
    },
    $done(result) {
      doneResult = result;
      doneCount += 1;
    },
    $notification: {
      post(title, subtitle, body) {
        notifications.push({ title, subtitle, body });
      },
    },
    console: { log() {} },
    TextDecoder,
    TextEncoder,
    Uint8Array,
    ArrayBuffer,
    JSON,
    String,
    Object,
    RegExp,
    Error,
    decodeURIComponent,
    escape,
  };

  vm.runInNewContext(source, sandbox, {
    filename: "cmcc-capture.loon.js",
  });

  return { store, writes, notifications, doneResult, doneCount };
}

function loginRequest(overrides) {
  const body = Object.assign(
    {
      jwtToken: "jwt-from-app",
      token: "token-from-app",
      userCheckId: "user-check-from-app",
      provinceCode: "270",
      cityCode: "0712",
      carrierOperator: "CMCC",
    },
    overrides || {}
  );
  return {
    url: "https://wx.10086.cn/qwhdsso/appTokenLogin?sid=test-sid",
    method: "POST",
    headers: {
      Referer:
        "https://wx.10086.cn/qwhdhub/qwhdmark/1021122301?channelId=P00000132551&yx=1021122301",
      Cookie: "JSESSIONID=test-cookie",
    },
    body: JSON.stringify(body),
  };
}

function runLoginTest() {
  const result = run(loginRequest());
  assert(result.doneCount === 1, "appTokenLogin should call $done once");
  assert(
    JSON.stringify(result.doneResult) === "{}",
    "appTokenLogin should keep request unchanged"
  );
  assert(
    result.store.cmcc_jwt_token === "jwt-from-app",
    "jwtToken should be stored"
  );
  assert(
    result.store.cmcc_session_token === "token-from-app",
    "body token should override cookie token"
  );
  assert(
    result.store.cmcc_user_check_id === "user-check-from-app",
    "userCheckId should be stored"
  );
  assert(
    result.store.cmcc_yx === "1021122301",
    "yx should come from Referer"
  );
  assert(
    result.store.cmcc_province_code === "270",
    "provinceCode should be stored"
  );
  assert(
    result.store.cmcc_city_code === "0712",
    "cityCode should be stored"
  );
  assert(
    result.store.cmcc_activity_id === "1021122301",
    "activityId should come from Referer"
  );
  assert(
    result.store.cmcc_channel_id === "P00000132551",
    "channelId should come from Referer"
  );
}

function runWedrechargeNoOverwriteTest() {
  const request = loginRequest({
    actUrl:
      "https://wx.10086.cn/hlwyxhdhub/act-wedrecharge/1024101716" +
      "?pageId=1849008675699650560&channelId=P00000144919&yx=1391563122",
  });
  request.headers.Referer =
    "https://wx.10086.cn/hlwyxhdhub/act-wedrecharge/1024101716" +
    "?pageId=1849008675699650560&channelId=P00000144919&yx=1391563122";
  const result = run(request, {
    cmcc_activity_id: "1021122301",
    cmcc_channel_id: "P00000132551",
  });
  assert(
    result.store.cmcc_jwt_token === "jwt-from-app",
    "wedrecharge login should still refresh jwtToken"
  );
  assert(
    result.store.cmcc_activity_id === "1021122301",
    "wedrecharge must not overwrite the daily activityId"
  );
  assert(
    result.store.cmcc_channel_id === "P00000132551",
    "wedrecharge must not overwrite the daily channelId"
  );
}

function runCookieYxTest() {
  const request = loginRequest();
  request.headers.Referer = "https://wx.10086.cn/";
  request.headers.Cookie = "yx=cookie-yx; JSESSIONID=test-cookie";
  const result = run(request);
  assert(
    result.store.cmcc_yx === "cookie-yx",
    "yx should fall back to Cookie"
  );
}

function runUrlYxTest() {
  const request = loginRequest();
  request.url =
    "https://wx.10086.cn/qwhdsso/appTokenLogin?sid=test&yx=url-yx";
  request.headers.Referer = "https://wx.10086.cn/";
  delete request.headers.Cookie;
  const result = run(request);
  assert(
    result.store.cmcc_yx === "url-yx",
    "yx should fall back to request URL"
  );
}

function runBodyYxTest() {
  const request = loginRequest();
  const body = JSON.parse(request.body);
  body.actUrl =
    "https://wx.10086.cn/qwhdhub/qwhdmark/1021122301" +
    "?channelId=P00000132551&yx=body-yx";
  request.body = JSON.stringify(body);
  request.headers.Referer = "https://wx.10086.cn/";
  delete request.headers.Cookie;
  const result = run(request);
  assert(
    result.store.cmcc_yx === "body-yx",
    "yx should fall back to actUrl in the request body"
  );
}

function runActUrlActivityTest() {
  const request = loginRequest();
  const body = JSON.parse(request.body);
  body.actUrl =
    "https://wx.10086.cn/qwhdhub/qwhdmark/55550001" +
    "?channelId=P00000999&yx=other-yx";
  request.body = JSON.stringify(body);
  request.headers.Referer = "https://wx.10086.cn/";
  delete request.headers.Cookie;
  const result = run(request);
  assert(
    result.store.cmcc_activity_id === "55550001" &&
      result.store.cmcc_channel_id === "P00000999",
    "activityId/channelId should fall back to actUrl in the body"
  );
  assert(
    result.store.cmcc_yx === "other-yx",
    "yx should come from the actUrl query"
  );
}

function runNonJsonActivityTest() {
  const request = loginRequest();
  request.body = "not-json";
  request.headers.Referer =
    "https://wx.10086.cn/qwhdhub/qwhdmark/77770001" +
    "?channelId=P00000777";
  const result = run(request);
  assert(
    result.store.cmcc_activity_id === "77770001" &&
      result.store.cmcc_channel_id === "P00000777",
    "activityId/channelId should be captured before the JSON check"
  );
  assert(
    !result.store.cmcc_jwt_token,
    "non-JSON body must not store credentials"
  );
}

function runPathIsNotYxTest() {
  const request = loginRequest();
  const body = JSON.parse(request.body);
  delete body.yx;
  delete body.actUrl;
  request.body = JSON.stringify(body);
  request.headers.Referer =
    "https://wx.10086.cn/qwhdhub/qwhdmark/88880001" +
    "?channelId=P00000888";
  delete request.headers.Cookie;
  const result = run(request);
  assert(
    result.store.cmcc_activity_id === "88880001",
    "activityId should still be captured"
  );
  assert(
    !result.store.cmcc_yx,
    "the qwhdmark path segment is an activityId, not yx"
  );
}

function runDomarkUrlTest() {
  const result = run({
    url: "https://wx.10086.cn/qwhdhub/api/mark/mark31/domark",
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ date: "20261210" }),
  });
  assert(
    result.store.cmcc_domark_url ===
      "https://wx.10086.cn/qwhdhub/api/mark/mark31/domark",
    "domark URL should be captured"
  );
}

function runUint8BodyTest() {
  const request = loginRequest();
  request.body = new TextEncoder().encode(request.body);
  const result = run(request);
  assert(
    result.store.cmcc_jwt_token === "jwt-from-app",
    "Uint8Array body should be decoded"
  );
}

function runEmptyBodyProtectionTest() {
  const initial = {
    cmcc_jwt_token: "existing-jwt",
    cmcc_session_token: "existing-token",
    cmcc_user_check_id: "existing-user",
    cmcc_yx: "existing-yx",
  };
  const request = loginRequest();
  request.body = JSON.stringify({
    jwtToken: "",
    token: "",
    userCheckId: "",
    provinceCode: "",
    cityCode: "",
  });
  request.headers.Referer = "https://wx.10086.cn/";
  delete request.headers.Cookie;
  const result = run(request, initial);
  assert(
    result.store.cmcc_jwt_token === "existing-jwt" &&
      result.store.cmcc_session_token === "existing-token" &&
      result.store.cmcc_user_check_id === "existing-user" &&
      result.store.cmcc_yx === "existing-yx",
    "empty captured values must not overwrite existing values"
  );
}

function runRefreshSessionTest() {
  const body = JSON.stringify({
    payload: "x".repeat(200),
    template: "refresh-template",
  });
  const result = run({
    url:
      "https://client.app.coc.10086.cn/biz-orange/DN/refreshSession",
    method: "POST",
    headers: {
      Cookie: "JSESSIONID=test-cookie; ticketID=test-ticket",
      xs: "test-xs",
      "x-qen": "14",
      "User-Agent": "test-agent",
    },
    body,
  });
  assert(
    result.store.cmcc_refresh_body === body,
    "refreshSession body should be stored"
  );
  assert(
    result.store.cmcc_refresh_url.indexOf("refreshSession") >= 0,
    "refreshSession URL should be stored"
  );
  assert(
    result.store.cmcc_refresh_xs === "test-xs",
    "refreshSession xs should be stored"
  );
  assert(
    result.store.cmcc_refresh_ua === "test-agent",
    "refreshSession User-Agent should be stored"
  );
}

function runUnrelatedTest() {
  const result = run({
    url: "https://example.com/other",
    headers: {},
    body: "",
  });
  assert(
    result.writes.length === 0,
    "unrelated requests must not write persistentStore"
  );
  assert(
    JSON.stringify(result.doneResult) === "{}",
    "unrelated requests should pass through"
  );
}

function runStorageContractTest() {
  const checkinSource = fs.readFileSync(
    path.join(__dirname, "cmcc-checkin.loon.js"),
    "utf8"
  );
  const expected = [
    ["KEY_JWT", "cmcc_jwt_token"],
    ["KEY_TOKEN", "cmcc_session_token"],
    ["KEY_YX", "cmcc_yx"],
    ["KEY_CHECK_ID", "cmcc_user_check_id"],
    ["KEY_PROVINCE", "cmcc_province_code"],
    ["KEY_CITY", "cmcc_city_code"],
    ["KEY_ACTIVITY_ID", "cmcc_activity_id"],
    ["KEY_CHANNEL_ID", "cmcc_channel_id"],
    ["KEY_DOMARK_URL", "cmcc_domark_url"],
  ];
  for (const [name, key] of expected) {
    assert(
      checkinSource.includes(`var ${name} = "${key}";`),
      `check-in script should read ${key}`
    );
  }
}

function runCheckinActivityUrlTest() {
  const checkinSource = fs.readFileSync(
    path.join(__dirname, "cmcc-checkin.loon.js"),
    "utf8"
  );
  const store = {
    cmcc_jwt_token: "jwt-from-store",
    cmcc_session_token: "token-from-store",
    cmcc_yx: "yx-from-store",
    cmcc_user_check_id: "check-id-from-store",
    cmcc_activity_id: "55550001",
    cmcc_channel_id: "P00000999",
  };
  const requests = [];
  const sandbox = {
    $argument: {},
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
      get(options, callback) {
        requests.push(options.url);
        callback(null, { status: 500, headers: {} }, "mock error");
      },
      post(options, callback) {
        requests.push(options.url);
        callback(null, { status: 500, headers: {} }, "mock error");
      },
    },
    $notification: { post() {} },
    $done() {},
    console: { log() {} },
    setTimeout,
    Date,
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
  vm.runInNewContext(checkinSource, sandbox, {
    filename: "cmcc-checkin.loon.js",
  });
  assert(requests.length > 0, "check-in should issue a request");
  const firstUrl = decodeURIComponent(requests[0]);
  assert(
    firstUrl.indexOf(
      "/qwhdmark/55550001?channelId=P00000999&yx=yx-from-store"
    ) >= 0,
    "captured activityId/channelId should be used in the check-in URL"
  );
}

function runCheckinStatusTest() {
  const checkinSource = fs.readFileSync(
    path.join(__dirname, "cmcc-checkin.loon.js"),
    "utf8"
  );
  const notifications = [];
  const store = { cmcc_session_token: "token-only" };
  const sandbox = {
    $argument: {},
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
      get() {
        throw new Error("no request should be sent");
      },
      post() {
        throw new Error("no request should be sent");
      },
    },
    $notification: {
      post(title, subtitle, body) {
        notifications.push({ title, subtitle, body });
      },
    },
    $done() {},
    console: { log() {} },
    setTimeout,
    Date,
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
  vm.runInNewContext(checkinSource, sandbox, {
    filename: "cmcc-checkin.loon.js",
  });
  assert(
    notifications.length === 1,
    "missing credentials should send one failure notification"
  );
  const body = notifications[0].body;
  assert(
    body.indexOf("yx: 缺失") >= 0 &&
      body.indexOf("userCheckId: 缺失") >= 0 &&
      body.indexOf("token: 已获取") >= 0,
    "failure notification should list which credentials are missing"
  );
}

function runKeepaliveCookieTest() {
  const source = fs.readFileSync(
    path.join(__dirname, "cmcc-keepalive.loon.js"),
    "utf8"
  );
  const store = {
    cmcc_refresh_url:
      "https://client.app.coc.10086.cn/biz-orange/DN/refreshSession",
    cmcc_refresh_body: "x".repeat(200),
    cmcc_refresh_xs: "test-xs",
    cmcc_refresh_cookie: "JSESSIONID=old; ticketID=old-ticket",
    cmcc_session_token: "JSESSIONID=old; ticketID=old-ticket",
  };
  let doneCount = 0;
  const logs = [];
  const sandbox = {
    $argument: { node: "DIRECT" },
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
      post(options, callback) {
        callback(
          null,
          {
            status: 200,
            headers: {
              "set-cookie": "JSESSIONID=new; Path=/; HttpOnly",
            },
          },
          '{"code":"000000"}'
        );
      },
    },
    $notification: { post() {} },
    $done() {
      doneCount += 1;
    },
    console: {
      log(message) {
        logs.push(String(message));
      },
    },
    Date,
    Math,
    JSON,
    String,
    Number,
    Object,
    RegExp,
    Error,
    decodeURIComponent,
    encodeURIComponent,
  };
  vm.runInNewContext(source, sandbox, {
    filename: "cmcc-keepalive.loon.js",
  });
  assert(doneCount === 1, "keepalive should call $done once");
  assert(
    store.cmcc_refresh_cookie.indexOf("JSESSIONID=new") >= 0 &&
      store.cmcc_session_token.indexOf("JSESSIONID=new") >= 0,
    "keepalive should persist the rotated session cookie"
  );
  assert(
    store.cmcc_refresh_cookie.indexOf("ticketID=old-ticket") >= 0,
    "keepalive should keep existing cookie fields"
  );
  assert(
    logs.some(
      (line) => line.indexOf("[CMCC] keepalive ok") >= 0
    ),
    "keepalive success should be logged"
  );
}

function runKeepaliveErrorSilentTest() {
  const source = fs.readFileSync(
    path.join(__dirname, "cmcc-keepalive.loon.js"),
    "utf8"
  );
  const store = {
    cmcc_refresh_url:
      "https://client.app.coc.10086.cn/biz-orange/DN/refreshSession",
    cmcc_refresh_body: "x".repeat(200),
    cmcc_refresh_xs: "test-xs",
    cmcc_refresh_cookie: "JSESSIONID=old; ticketID=old-ticket",
    cmcc_session_token: "JSESSIONID=old; ticketID=old-ticket",
  };
  const notifications = [];
  let doneCount = 0;
  const sandbox = {
    $argument: { node: "DIRECT" },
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
      post(options, callback) {
        callback(new Error("network down"), null, null);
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
    Date,
    Math,
    JSON,
    String,
    Number,
    Object,
    RegExp,
    Error,
    decodeURIComponent,
    encodeURIComponent,
  };
  vm.runInNewContext(source, sandbox, {
    filename: "cmcc-keepalive.loon.js",
  });
  assert(
    notifications.length === 0,
    "keepalive network errors should not send an intermediate notification"
  );
  assert(doneCount === 1, "keepalive error should finish once");
}

function runCheckinSkipSignedDateTest() {
  const checkinSource = fs.readFileSync(
    path.join(__dirname, "cmcc-checkin.loon.js"),
    "utf8"
  );
  const now = new Date();
  const today =
    String(now.getFullYear()) +
    String(now.getMonth() + 1).padStart(2, "0") +
    String(now.getDate()).padStart(2, "0");
  const store = {
    cmcc_checkin_date: today,
    cmcc_claim_date: today,
    cmcc_jwt_token: "jwt-from-store",
    cmcc_session_token: "token-from-store",
    cmcc_yx: "yx-from-store",
    cmcc_user_check_id: "check-id-from-store",
  };
  const notifications = [];
  let requests = 0;
  let doneCount = 0;
  const sandbox = {
    $argument: {},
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
      get() {
        requests += 1;
        throw new Error("signed date must skip all requests");
      },
      post() {
        requests += 1;
        throw new Error("signed date must skip all requests");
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
    Date,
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
  vm.runInNewContext(checkinSource, sandbox, {
    filename: "cmcc-checkin.loon.js",
  });
  assert(requests === 0, "signed date should skip every HTTP request");
  assert(notifications.length === 0, "signed date should not notify");
  assert(doneCount === 1, "signed date should finish once");
}

function runCheckinSuccessMarksDateTest() {
  const checkinSource = fs.readFileSync(
    path.join(__dirname, "cmcc-checkin.loon.js"),
    "utf8"
  );
  const now = new Date();
  const today =
    String(now.getFullYear()) +
    String(now.getMonth() + 1).padStart(2, "0") +
    String(now.getDate()).padStart(2, "0");
  const store = {
    cmcc_jwt_token: "jwt-from-store",
    cmcc_session_token: "token-from-store",
    cmcc_yx: "yx-from-store",
    cmcc_user_check_id: "check-id-from-store",
    cmcc_activity_id: "1021122301",
    cmcc_channel_id: "P00000132551",
  };
  const notifications = [];
  const requests = [];
  let doneCount = 0;
  const sandbox = {
    $argument: {},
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
      get(options, callback) {
        requests.push(options.url);
        if (options.url.indexOf("/qwhdsso/login") >= 0) {
          callback(
            null,
            { status: 200, headers: {} },
            '<script>var loginPath = "/qwhdsso/appTokenLogin?sid=test";</script>'
          );
          return;
        }
        if (options.url.indexOf("/qwhdmark/") >= 0) {
          callback(
            null,
            {
              status: 200,
              headers: {
                "set-cookie":
                  "QWHD_SESSION_TOKEN=session-from-page; Path=/; HttpOnly",
              },
            },
            "<html>check-in page</html>"
          );
          return;
        }
        callback(null, { status: 500, headers: {} }, "unexpected get");
      },
      post(options, callback) {
        requests.push(options.url);
        if (options.url.indexOf("appTokenLogin") >= 0) {
          callback(
            null,
            { status: 200, headers: {} },
            JSON.stringify({
              code: "SUCCESS",
              data: {
                url:
                  "https://wx.10086.cn/qwhdhub/qwhdmark/1021122301" +
                  "?channelId=P00000132551&yx=yx-from-store",
                jwt: "rotated-jwt",
              },
            })
          );
          return;
        }
        if (options.url.indexOf("/domark") >= 0) {
          callback(
            null,
            { status: 200, headers: {} },
            JSON.stringify({
              code: "SUCCESS",
              success: true,
              msg: "签到成功",
              data: {
                markPrize: null,
                taskAwardChance: [
                  {
                    id: "312781",
                    taskType: "accumulate",
                    num: "12",
                    prizeType: "1",
                    prize: null,
                    lackDay: null,
                    status: null,
                  },
                ],
              },
            })
          );
          return;
        }
        if (options.url.indexOf("/taskAward/312781") >= 0) {
          callback(
            null,
            { status: 200, headers: {} },
            JSON.stringify({
              code: "SUCCESS",
              data: {
                prizeName: "500MB日包流量券",
                prizeValue: 500,
                prizeCategory: "FLOW",
              },
            })
          );
          return;
        }
        callback(null, { status: 500, headers: {} }, "unexpected post");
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
    Date,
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
  vm.runInNewContext(checkinSource, sandbox, {
    filename: "cmcc-checkin.loon.js",
  });
  assert(
    requests.length === 5,
    "success flow should sign in and claim the task award"
  );
  assert(
    store.cmcc_checkin_date === today,
    "successful domark should persist today's signed date"
  );
  assert(
    store.cmcc_claim_date === today,
    "successful task award should persist today's claim date"
  );
  assert(
    notifications.length === 1 &&
      notifications[0].subtitle === "签到成功",
    "successful domark should send one success notification"
  );
  assert(
    notifications[0].body.indexOf("500MB日包流量券") >= 0,
    "success notification should include the claimed award: " +
      notifications[0].body
  );
  assert(doneCount === 1, "successful flow should finish once");
}

function runCheckinConfigFailureOnceTest() {
  const checkinSource = fs.readFileSync(
    path.join(__dirname, "cmcc-checkin.loon.js"),
    "utf8"
  );
  const store = {
    cmcc_session_token: "token-only",
    cmcc_checkin_fail_notify: dateKey(new Date()),
  };
  const notifications = [];
  let doneCount = 0;
  const sandbox = {
    $argument: {},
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
      get() {
        throw new Error("missing credentials must not send requests");
      },
      post() {
        throw new Error("missing credentials must not send requests");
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
    Date,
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
  vm.runInNewContext(checkinSource, sandbox, {
    filename: "cmcc-checkin.loon.js",
  });
  assert(
    notifications.length === 0,
    "configuration failure should notify at most once per day"
  );
  assert(doneCount === 1, "deduplicated failure should finish once");
}

function runCheckinClaimOnlyTest() {
  const checkinSource = fs.readFileSync(
    path.join(__dirname, "cmcc-checkin.loon.js"),
    "utf8"
  );
  const now = new Date();
  const today =
    String(now.getFullYear()) +
    String(now.getMonth() + 1).padStart(2, "0") +
    String(now.getDate()).padStart(2, "0");
  const store = {
    cmcc_checkin_date: today,
    cmcc_jwt_token: "jwt-from-store",
    cmcc_session_token: "token-from-store",
    cmcc_yx: "yx-from-store",
    cmcc_user_check_id: "check-id-from-store",
  };
  const notifications = [];
  const requests = [];
  let doneCount = 0;
  const sandbox = {
    $argument: {},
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
      get(options, callback) {
        requests.push(options.url);
        if (options.url.indexOf("/qwhdsso/login") >= 0) {
          callback(
            null,
            { status: 200, headers: {} },
            '<script>var loginPath = "/qwhdsso/appTokenLogin?sid=test";</script>'
          );
          return;
        }
        if (options.url.indexOf("/qwhdmark/") >= 0) {
          callback(
            null,
            {
              status: 200,
              headers: {
                "set-cookie":
                  "QWHD_SESSION_TOKEN=session-from-page; Path=/; HttpOnly",
              },
            },
            "<html>check-in page</html>"
          );
          return;
        }
        callback(null, { status: 500, headers: {} }, "unexpected get");
      },
      post(options, callback) {
        requests.push(options.url);
        if (options.url.indexOf("appTokenLogin") >= 0) {
          callback(
            null,
            { status: 200, headers: {} },
            JSON.stringify({
              code: "SUCCESS",
              data: {
                url:
                  "https://wx.10086.cn/qwhdhub/qwhdmark/1021122301" +
                  "?channelId=P00000132551&yx=yx-from-store",
                jwt: "rotated-jwt",
              },
            })
          );
          return;
        }
        if (options.url.indexOf("/markstatus") >= 0) {
          callback(
            null,
            { status: 200, headers: {} },
            JSON.stringify({
              code: "SUCCESS",
              data: {
                taskAwardChance: [
                  {
                    id: "312781",
                    taskType: "accumulate",
                    num: "12",
                    prizeType: "1",
                    prize: null,
                    lackDay: null,
                    status: null,
                  },
                ],
              },
            })
          );
          return;
        }
        if (options.url.indexOf("/taskAward/312781") >= 0) {
          callback(
            null,
            { status: 200, headers: {} },
            JSON.stringify({
              code: "SUCCESS",
              data: {
                prizeName: "500MB日包流量券",
                prizeValue: 500,
                prizeCategory: "FLOW",
              },
            })
          );
          return;
        }
        callback(null, { status: 500, headers: {} }, "unexpected post");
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
    Date,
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
  vm.runInNewContext(checkinSource, sandbox, {
    filename: "cmcc-checkin.loon.js",
  });
  assert(
    requests.length === 5 &&
      requests[0].indexOf("/qwhdsso/login") >= 0 &&
      requests[1].indexOf("appTokenLogin") >= 0 &&
      requests[2].indexOf("/qwhdmark/") >= 0 &&
      requests[3].indexOf("/markstatus") >= 0 &&
      requests[4].indexOf("/taskAward/312781") >= 0,
    "claim-only should log in, query status and claim the pending award"
  );
  assert(
    requests.every((url) => url.indexOf("/domark") < 0),
    "claim-only must not sign in again"
  );
  assert(
    store.cmcc_claim_date === today,
    "claim-only should persist today's claim date"
  );
  assert(
    notifications.length === 1 &&
      notifications[0].subtitle === "今日已签到" &&
      notifications[0].body.indexOf("500MB日包流量券") >= 0,
    "claim-only should send one 今日已签到 notification with the award"
  );
  assert(doneCount === 1, "claim-only should finish once");
}

function runCheckinTransientFailureTest() {
  const result = runCheckinFlow({
    loginStatus: 500,
    now: "2026-12-16T09:00:00+08:00",
  });
  assert(
    result.notifications.length === 0,
    "transient failure before the retry window ends must stay silent"
  );
  assert(
    result.logs.some((line) => line.indexOf("RETRY 登录页") >= 0),
    "transient failure should be logged for diagnosis"
  );
  assert(result.doneCount === 1, "transient failure should finish once");
}

function runCheckinFinalFailureTest() {
  const result = runCheckinFlow({
    loginStatus: 500,
    now: "2026-12-16T11:30:00+08:00",
  });
  assert(
    result.notifications.length === 1 &&
      result.notifications[0].subtitle === "重试已结束",
    "final retry failure should send one summary notification"
  );
  assert(
    result.notifications[0].body.indexOf("登录页") >= 0,
    "final failure notification should include the failing step"
  );
}

function runCheckinPrizeNoConfigTest() {
  const result = runCheckinFlow({
    domark: {
      code: "SUCCESS",
      success: true,
      msg: "未配置对应奖品",
      status: "PRIZE_NO_CONFIG",
      data: { markPrize: null },
    },
  });
  assert(
    result.notifications.length === 1 &&
      result.notifications[0].subtitle === "签到成功",
    "PRIZE_NO_CONFIG should still count as a successful sign-in"
  );
  const body = result.notifications[0].body;
  assert(
    body.indexOf("签到成功但未配置奖品") >= 0,
    "PRIZE_NO_CONFIG should be explained without implying an award"
  );
  assert(
    body.indexOf("PRIZE_NO_CONFIG") < 0 &&
      body.indexOf('"code"') < 0,
    "success notification must not include the raw JSON response"
  );
}

function runCheckinAlreadySignedTest() {
  const result = runCheckinFlow({
    domark: {
      code: "FAILED",
      msg: "今日已签到过，无法再次签到",
      status: "HAVE_MARKED",
      success: false,
      data: {
        taskAwardChance: [
          {
            id: "312781",
            taskType: "accumulate",
            num: "12",
            prizeType: "1",
            prize: null,
            lackDay: null,
            status: null,
          },
        ],
      },
    },
  });
  assert(
    result.notifications.length === 1 &&
      result.notifications[0].subtitle === "今日已签到",
    "HAVE_MARKED should send exactly one 今日已签到 notification"
  );
  const body = result.notifications[0].body;
  assert(
    body.indexOf("500MB日包流量券") >= 0,
    "already-signed notification should include claimed awards"
  );
  assert(
    body.indexOf("HAVE_MARKED") < 0,
    "already-signed notification must not include raw JSON"
  );
}

function runCheckinMarkStatusReloginTest() {
  const result = runCheckinFlow({
    signedToday: true,
    now: "2026-12-16T09:00:00+08:00",
    markstatus: [
      {
        code: "GOTO_LOGIN",
        msg: "需要去登录",
        status: "GOTO_LOGIN",
        success: false,
        data: null,
      },
      {
        code: "SUCCESS",
        data: {
          taskAwardChance: [
            {
              id: "312781",
              taskType: "accumulate",
              num: "12",
              prizeType: "1",
              prize: null,
              lackDay: null,
              status: null,
            },
          ],
        },
      },
    ],
  });
  const loginCount = result.requests.filter(
    (url) => url.indexOf("/qwhdsso/login") >= 0
  ).length;
  const markstatusCount = result.requests.filter(
    (url) => url.indexOf("/markstatus") >= 0
  ).length;
  assert(
    loginCount === 2 && markstatusCount === 2,
    "GOTO_LOGIN should trigger one login refresh and one status retry"
  );
  assert(
    result.requests.some(
      (url) => url.indexOf("/taskAward/312781") >= 0
    ),
    "claim should continue after the refreshed login"
  );
  assert(
    result.notifications.length === 1 &&
      result.notifications[0].subtitle === "今日已签到",
    "relogin claim should still send one 今日已签到 notification"
  );
}

runLoginTest();
runWedrechargeNoOverwriteTest();
runCookieYxTest();
runUrlYxTest();
runBodyYxTest();
runUint8BodyTest();
runEmptyBodyProtectionTest();
runActUrlActivityTest();
runNonJsonActivityTest();
runPathIsNotYxTest();
runDomarkUrlTest();
runRefreshSessionTest();
runUnrelatedTest();
runStorageContractTest();
runCheckinActivityUrlTest();
runCheckinStatusTest();
runKeepaliveCookieTest();
runKeepaliveErrorSilentTest();
runCheckinSkipSignedDateTest();
runCheckinSuccessMarksDateTest();
runCheckinConfigFailureOnceTest();
runCheckinClaimOnlyTest();
runCheckinTransientFailureTest();
runCheckinFinalFailureTest();
runCheckinPrizeNoConfigTest();
runCheckinAlreadySignedTest();
runCheckinMarkStatusReloginTest();

console.log("capture mock tests passed: 20 scenarios + storage contract");
