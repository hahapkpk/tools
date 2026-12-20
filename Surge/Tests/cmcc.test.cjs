// Run with node Surge/Tests/cmcc.test.cjs. No network, real tokens or device required.
const {strict: assert} = require("node:assert");
const fs = require("node:fs"), path = require("node:path"), vm = require("node:vm");
const read = name => fs.readFileSync(path.join(__dirname, "..", name), "utf8");
const source = name => read("Scripts/cmcc-" + name + ".js");
const url = "https://client.app.coc.10086.cn/biz-orange/DN/refreshSession";
const secret = "sensitive_test_only";
function run(name, store, minutes, overrides = {}) {
  const at = new Date(2026, 11, 18, 0, minutes).getTime();
  class Clock extends Date {
    constructor(...args) { super(...(args.length ? args : [at])); }
    static now() { return at; }
  }
  const logs = [], notes = [], calls = [], reqs = [];
  let done = 0;
  const http = (o, cb) => {
    assert.equal(o.insecure, false);
    calls.push(o.url);
    reqs.push(o);
    const reply = (data, headers = {}) => cb(null, {status:200,headers}, data);
    if(o.url===url) return reply(overrides.body || "x".repeat(216),overrides.headers);
    if(o.url.includes("/qwhdsso/login")) return reply('var loginPath = "/qwhdsso/appTokenLogin";');
    if(o.url.includes("appTokenLogin")) return overrides.loginFail
      ? reply(JSON.stringify({code:"FAILED",msg:"APP登录状态已过期，请重新登录后访问活动~"}))
      : reply(JSON.stringify({code:"SUCCESS",data:{url:"https://wx.10086.cn/activity"}}));
    if(o.url.endsWith("/activity")) return reply("ok",{"Set-Cookie":"QWHD_SESSION_TOKEN=test; Path=/, yx=x"});
    assert.match(o.headers.Cookie,/QWHD_SESSION_TOKEN=test/);
    if(o.url.endsWith("/domark")) return reply(JSON.stringify({code:"SUCCESS",status:"PRIZE_NO_CONFIG",data:{},msg:secret}));
    if(o.url.endsWith("/markstatus")) return reply(overrides.pending?'{"code":"FAILED"}':'{"code":"SUCCESS","data":{}}');
    throw Error("Unexpected call");
  };
  const ctx = {Date:Clock,console:{log:m=>logs.push(m)},$notification:{post:(...a)=>notes.push(a)},
    $persistentStore:{read:k=>store[k],write:(v,k)=>{store[k]=v;return true}},
    $argument:overrides.argument || "node=DIRECT&scheduled=1",$request:overrides.req,$response:overrides.res,$script:overrides.script,$done:()=>done++,
    $httpClient:{get:http,post:http}};
  vm.runInNewContext(source(name),ctx);
  assert.equal(done,1);
  assert(!JSON.stringify([logs,notes]).includes(secret));
  return {ctx,logs,notes,calls,reqs};
}
const auth = {cmcc_session_token:secret,cmcc_yx:"x",cmcc_user_check_id:"id"};
const crypto = require("node:crypto");
const ENC_KEY = "tVkdaRWRY0ZkV1Vr", IV = "VjFSQ1ZtVkQxRTlP", RESP_KEY = "RYV0hCV1lV25KYVJ";
const seal = (obj, key = ENC_KEY, iv = IV) => {
  const c = crypto.createCipheriv("aes-128-cbc", Buffer.from(key, "utf8"), Buffer.from(iv, "utf8"));
  return c.update(JSON.stringify(obj), "utf8", "base64") + c.final("base64");
};
const open = text => {
  const d = crypto.createDecipheriv("aes-128-cbc", Buffer.from(RESP_KEY, "utf8"), Buffer.from(IV, "utf8"));
  return JSON.parse(d.update(text, "base64", "utf8") + d.final("utf8"));
};
const plainOf = (text, key, iv) => {
  const d = crypto.createDecipheriv("aes-128-cbc", Buffer.from(key, "utf8"), Buffer.from(iv, "utf8"));
  return d.update(text, "base64", "utf8") + d.final("utf8");
};
const xk = "k".repeat(72);
const envelope = {xk: xk, tel: "13800000000", t: "JSESSIONID=a", reqBody: {}};
const template = {cmcc_refresh_url:url,cmcc_refresh_body:seal(envelope),cmcc_refresh_xs:"xs",cmcc_refresh_xqen:"14",cmcc_refresh_cookie:"JSESSIONID=a",...auth};

// 续期成功：签名正确、服务端下发新 JSESSIONID
const renewed = {...template};
const okRun = run("keepalive", renewed, 365, {body: seal({retCode:"000000"}, RESP_KEY), headers:{"x-pen":"14","Set-Cookie":"JSESSIONID=b; Path=/, UID=u1"}});
assert.equal(okRun.notes.length, 0);
assert.match(renewed.cmcc_refresh_cookie, /JSESSIONID=b/);
assert(renewed.cmcc_keepalive_renewed_at);
const signed = okRun.reqs.find(o => o.url === url);
assert.equal(signed.headers["x-qen"], "14");
assert.equal(signed.headers.xs, "xs");
assert.equal(
  signed.headers["x-sign"],
  crypto.createHash("md5").update([signed.headers["x-token"], signed.headers["x-time"], signed.headers["x-nonce"], "a"].join("_")).digest("hex")
);
assert.equal(
  plainOf(signed.headers["x-token"], "bAIgvwAuA4tbDr9d", "9791027341711819"),
  [xk, "/biz-orange/DN/refreshSession", signed.headers["x-time"], signed.headers["x-nonce"]].join("_")
);

// 登录响应换来的新 JSESSIONID 优先于模板里的旧 cookie
const fresh = {...template, cmcc_session_token:"JSESSIONID=fresh; UID=u2", cmcc_refresh_cookie:"JSESSIONID=stale"};
const freshRun = run("keepalive", fresh, 365, {body: seal({retCode:"000000"}, RESP_KEY), headers:{"x-pen":"14"}});
assert.match(freshRun.reqs.find(o => o.url === url).headers.Cookie, /JSESSIONID=fresh/);

// 会话有效：网关回 000100 + retDesc=SUCCESS、不发新 cookie，也算存活
const alive = {...template, cmcc_session_token:"JSESSIONID=fresh; UID=u2", cmcc_refresh_cookie:"JSESSIONID=stale"};
const aliveRun = run("keepalive", alive, 365, {body: seal({retCode:"000100",retDesc:"SUCCESS",rspBody:""}, RESP_KEY), headers:{"x-pen":"14"}});
assert.equal(aliveRun.notes.length, 0);
assert(alive.cmcc_keepalive_last.endsWith("alive"));
assert(alive.cmcc_keepalive_renewed_at);
assert.match(alive.cmcc_keepalive_result, /000100 SUCCESS/);

// 会话过期：报一次，不动 cookie
const expired = {...template};
const first = run("keepalive", expired, 365, {body: seal({retCode:"410000"}, RESP_KEY), headers:{"x-pen":"14"}});
assert.equal(first.notes.length, 1);
assert(first.notes[0][1].includes("会话已过期"));
assert.equal(run("keepalive", expired, 425, {body: seal({retCode:"410000"}, RESP_KEY), headers:{"x-pen":"14"}}).notes.length, 0);
assert.equal(expired.cmcc_refresh_cookie, "JSESSIONID=a");

// 模板无法解密：提示重抓，不重放
const broken = {...template, cmcc_refresh_body:"not-a-cipher"};
const brokeRun = run("keepalive", broken, 365);
assert.equal(brokeRun.notes.length, 1);
assert(brokeRun.logs.some(l => l.includes("decode failed")));

// 模板缺失：跳过并提示一次
assert.equal(run("keepalive", {cmcc_refresh_url:"https://example.org"}, 365).notes.length, 1);
const cap = {};
const request = {url:url+"?v=1",headers:{xs:"x",cookie:"JSESSIONID=a"},body:"x".repeat(160)};
run("capture",cap,360,{req:{...request,url:url+"Other"}});
assert.deepEqual(cap,{});
run("capture",cap,360,{req:request});assert.equal(cap.cmcc_refresh_xs,"x");
const profile=read("Modules/CMCC.sgmodule");
const pattern=new RegExp(profile.match(/CMCC-4 .*?pattern=([^,]+)/)[1]);
assert(pattern.test(request.url)&&!pattern.test(url+"Other")&&!pattern.test(url.replace("https:","http:")));
assert(read("Modules/CMCC-Wednesday.sgmodule").includes('cronexp="10,40 6-11 * * *"'));
assert(profile.includes("移动签到补") && profile.includes("argument=node=DIRECT&kick=1"));

// kick：App 登录成功的瞬间打标记，全天候 cron 用最新鲜的凭据补签，不占 5 次重试预算
const at = m => new Date(2026, 11, 18, 0, m).getTime();
const kicked = {...auth, cmcc_kick: String(at(900))};
const kickRun = run("checkin", kicked, 900, {argument:"node=DIRECT&kick=1", script:{type:"cron"}});
assert.equal(kickRun.notes.length, 1);
assert.equal(kicked.cmcc_checkin_date, "20261218");
assert.equal(kicked.cmcc_kick, "");
assert.equal(kicked.cmcc_attempt_count, "0");   // 成功签到只清零，kick 不递增重试预算
assert(kickRun.logs.some(l => l.includes("[CMCC] kick fired")));
// 超过 30 分钟的 kick 作废，绝不拿着过期凭据硬跑
const stale = {...auth, cmcc_kick: String(at(900))};
assert.equal(run("checkin", stale, 945, {argument:"node=DIRECT&kick=1"}).calls.length, 0);
assert.equal(stale.cmcc_kick, "");
assert.equal(stale.cmcc_attempt_count, undefined);
// 没有 kick 时空跑：一次读库就退出，不发请求
assert.equal(run("checkin", {...auth}, 900, {argument:"node=DIRECT&kick=1"}).calls.length, 0);
// 今天已签完：kick 直接作废
const signedKick = {...auth, cmcc_kick: String(at(900)), cmcc_checkin_date:"20261218", cmcc_claim_date:"20261218"};
assert.equal(run("checkin", signedKick, 900, {argument:"node=DIRECT&kick=1"}).calls.length, 0);
assert.equal(signedKick.cmcc_kick, "");
// kick 失败立刻通知（窗口内也是），文案区分自动补签
const kickFail = {...auth, cmcc_kick: String(at(420))};
const kickFailRun = run("checkin", kickFail, 420, {argument:"node=DIRECT&kick=1", script:{type:"cron"}, loginFail:true});
assert.equal(kickFailRun.notes.length, 1);
assert(kickFailRun.notes[0][1].includes("自动补签失败"));
assert.equal(kickFail.cmcc_attempt_count, undefined);
assert.equal(kickFail.cmcc_login_alert_date, undefined);
// 登录响应同步：SUCCESS 写 kick，FAILED 不写
const loginReq = {url:"https://wx.10086.cn/qwhdsso/appTokenLogin?sid=1"};
const syncOk = {};
run("login-sync", syncOk, 360, {req:loginReq, res:{status:200, headers:{}, body:JSON.stringify({code:"SUCCESS", data:{jwt:"jwt-value", userCheckId:"id", url:"https://wx.10086.cn/activity"}})}});
assert.equal(syncOk.cmcc_jwt_token, "jwt-value");
assert.equal(syncOk.cmcc_kick, String(at(360)));
const syncFail = {};
run("login-sync", syncFail, 360, {req:loginReq, res:{status:200, headers:{}, body:JSON.stringify({code:"FAILED", msg:"APP登录状态已过期，请重新登录后访问活动~"})}});
assert.equal(syncFail.cmcc_jwt_token, undefined);
assert.equal(syncFail.cmcc_kick, undefined);
assert.equal(syncFail.cmcc_wed_kick, undefined);
// 一次登录同时给两个补签 cron 打标记
assert(syncOk.cmcc_wed_kick && syncOk.cmcc_wed_kick === syncOk.cmcc_kick);

// 周三充值日同样走 kick，且标记是两个 key 各一份，互不抢
const wedModule = read("Modules/CMCC-Wednesday.sgmodule");
assert(wedModule.includes("移动周三充值补") && wedModule.includes("cronexp=\"2,12,22,32,42,52 * * * *\""));
const wedArg = {argument:"node=DIRECT&kick=1", script:{type:"cron"}};
assert.equal(run("wedrecharge", {...auth}, 900, wedArg).calls.length, 0);
const wedStale = {...auth, cmcc_wed_kick: String(at(900))};
assert.equal(run("wedrecharge", wedStale, 945, wedArg).calls.length, 0);
assert.equal(wedStale.cmcc_wed_kick, "");
const wedDone = {...auth, cmcc_wed_kick: String(at(900)), cmcc_wed_signed_date:"20261218"};
const wedDoneRun = run("wedrecharge", wedDone, 900, wedArg);
assert.equal(wedDoneRun.calls.length, 0);
assert(wedDoneRun.logs.some(l => l.includes("kick signed")));
assert.equal(wedDone.cmcc_wed_kick, "");
const wedFail = {...auth, cmcc_wed_kick: String(at(420))};
const wedFailRun = run("wedrecharge", wedFail, 420, {argument:"node=DIRECT&kick=1", script:{type:"cron"}, loginFail:true});
assert.equal(wedFailRun.notes.length, 1);
assert(wedFailRun.notes[0][1].includes("自动补打卡失败"));
assert.equal(wedFail.cmcc_wed_attempt_count, undefined);
assert(wedFailRun.logs.some(l => l.includes("kick fired")));
for(const [name,shift] of [["checkin",0],["wedrecharge",10]]) {
  const saved={}, attempts=[];
  for(let m=360;m<=690;m+=30) {
    const {ctx}=run(name,saved,m+shift);
    if(ctx.lease){ctx.beginAttempt(ctx.today());attempts.push(m);}
    assert(!saved.cmcc_activity_lease_v2);
  }
  assert.deepEqual(attempts,[360,390,450,570,690]);
  const busy={...auth,cmcc_activity_lease_v2:(new Date(2026,11,18,6,1).getTime()+":x")};
  assert.equal(run(name,busy,360).calls.length,0);
}
const saved={...auth};
const firstCheck=run("checkin",saved,360);
assert.equal(firstCheck.notes.length,1);assert.equal(saved.cmcc_checkin_date,"20261218");
assert.equal(run("checkin",saved,390).calls.length,0);
const pending={...auth};
assert(run("checkin",pending,360,{pending:true}).notes[0][2].includes("未确认"));
assert(!run("checkin",pending,390).calls.some(x=>x.endsWith("/domark")));
// 登录失效：第一次失败就提醒，同一天只提醒一次，最后仍发最终通知。
const expire={...auth};
const firstFail=run("checkin",expire,360,{loginFail:true});
assert.equal(firstFail.notes.length,1);
assert(firstFail.notes[0][0].includes("登录已过期"));
assert(firstFail.notes[0][2].includes("还剩 4 次"));
assert.equal(expire.cmcc_login_alert_date,"20261218");
assert.equal(run("checkin",expire,390,{loginFail:true}).notes.length,0);
assert.equal(run("checkin",expire,450,{loginFail:true}).notes.length,0);
const lastFail=run("checkin",expire,690,{loginFail:true});
assert.equal(lastFail.notes.length,1);
assert(lastFail.notes[0][0].includes("签到失败"));
// 模板缺失与心跳：只报警一次，unknown 不报警但会记录
const beat={};
const missing=run("keepalive",beat,365);
assert.equal(missing.notes.length,1);assert(missing.notes[0][1].includes("抓包模板"));
assert.equal(run("keepalive",beat,425).notes.length,0);
assert.equal(beat.cmcc_keepalive_streak,"2");assert(beat.cmcc_keepalive_last.endsWith("skip"));
const quiet={...template};
run("keepalive",quiet,365,{body:"x".repeat(216)});
assert.equal(run("keepalive",quiet,425,{body:"x".repeat(216)}).notes.length,0);
assert.equal(quiet.cmcc_keepalive_streak,"2");
assert(quiet.cmcc_keepalive_last.endsWith("unknown"));
console.log("CMCC checks passed");
