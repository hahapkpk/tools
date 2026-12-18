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
  const logs = [], notes = [], calls = [];
  let done = 0;
  const http = (o, cb) => {
    assert.equal(o.insecure, false);
    calls.push(o.url);
    const reply = (data, headers = {}) => cb(null, {status:200,headers}, data);
    if(o.url===url) return reply(overrides.body || "x".repeat(216),overrides.headers);
    if(o.url.includes("/qwhdsso/login")) return reply('var loginPath = "/qwhdsso/appTokenLogin";');
    if(o.url.includes("appTokenLogin")) return reply(JSON.stringify({code:"SUCCESS",data:{url:"https://wx.10086.cn/activity"}}));
    if(o.url.endsWith("/activity")) return reply("ok",{"Set-Cookie":"QWHD_SESSION_TOKEN=test; Path=/, yx=x"});
    assert.match(o.headers.Cookie,/QWHD_SESSION_TOKEN=test/);
    if(o.url.endsWith("/domark")) return reply(JSON.stringify({code:"SUCCESS",status:"PRIZE_NO_CONFIG",data:{},msg:secret}));
    if(o.url.endsWith("/markstatus")) return reply(overrides.pending?'{"code":"FAILED"}':'{"code":"SUCCESS","data":{}}');
    throw Error("Unexpected call");
  };
  const ctx = {Date:Clock,console:{log:m=>logs.push(m)},$notification:{post:(...a)=>notes.push(a)},
    $persistentStore:{read:k=>store[k],write:(v,k)=>{store[k]=v;return true}},
    $argument:"node=DIRECT&scheduled=1",$request:overrides.req,$done:()=>done++,
    $httpClient:{get:http,post:http}};
  vm.runInNewContext(source(name),ctx);
  assert.equal(done,1);
  assert(!JSON.stringify([logs,notes]).includes(secret));
  return {ctx,logs,notes,calls};
}
const auth = {cmcc_session_token:secret,cmcc_yx:"x",cmcc_user_check_id:"id"};
const template = {cmcc_refresh_url:url,cmcc_refresh_body:"template",cmcc_refresh_xs:"xs",cmcc_refresh_cookie:"JSESSIONID=a",...auth};
for(const size of [88,216]) {
  const {logs,notes} = run("keepalive",{...template},365,{body:"x".repeat(size)});
  assert(logs.some(x=>x.includes("unknown")));assert.equal(notes.length,0);
}
const denied = {body:'{"code":"GOTO_LOGIN"}'};
const state = {...template};
assert.equal(run("keepalive",state,365,denied).notes.length,1);
assert.equal(run("keepalive",state,425,denied).notes.length,0);
run("keepalive",state,485,{body:'{"code":"000000"}',headers:{"Set-Cookie":"JSESSIONID=b; Path=/"}});
assert.equal(state.cmcc_session_token,secret);assert.match(state.cmcc_refresh_cookie,/JSESSIONID=b/);
assert.equal(run("keepalive",{...template,cmcc_refresh_url:"https://example.org"},365).calls.length,0);
const cap = {};
const request = {url:url+"?v=1",headers:{xs:"x",cookie:"JSESSIONID=a"},body:"x".repeat(160)};
run("capture",cap,360,{req:{...request,url:url+"Other"}});
assert.deepEqual(cap,{});
run("capture",cap,360,{req:request});assert.equal(cap.cmcc_refresh_xs,"x");
const profile=read("Modules/CMCC.sgmodule");
const pattern=new RegExp(profile.match(/CMCC-4 .*?pattern=([^,]+)/)[1]);
assert(pattern.test(request.url)&&!pattern.test(url+"Other")&&!pattern.test(url.replace("https:","http:")));
assert(read("Modules/CMCC-Wednesday.sgmodule").includes('cronexp="10,40 6-11 * * *"'));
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
const first=run("checkin",saved,360);
assert.equal(first.notes.length,1);assert.equal(saved.cmcc_checkin_date,"20261218");
assert.equal(run("checkin",saved,390).calls.length,0);
const pending={...auth};
assert(run("checkin",pending,360,{pending:true}).notes[0][2].includes("未确认"));
assert(!run("checkin",pending,390).calls.some(x=>x.endsWith("/domark")));
console.log("CMCC checks passed");
