const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const src=fs.readFileSync(require('node:path').join(__dirname,'../Scripts/fw-hk-panel.js'),'utf8');
const names=['HK-01-入口1','HK-02-入口2','香港•移联01','HK-04-入口1'];
const list=names.map(name=>({name,enabled:true,lineHash:name}));
const pools=['YT-HK-Smart','TG-HK-Smart','X-HK-Smart'];
const groups={'All-Pool':list,'Hong Kong':list};
const store={};
let mobile=false,fail=false,downloads=0;
let writes=0,calls=0,network='A',rev='1',refuse=false;
let body=['Other = select, DIRECT',...pools.map(n=>n+' = smart, include-other-group=All-Pool, policy-regex-filter=OLD, interval=600, policy-priority="old:0.7"')].join('\n');
function run(mode,trigger='button'){
 return new Promise((resolve,reject)=>vm.runInNewContext(src,{
  URL,$trigger:trigger,$argument:mode,$input:{purpose:'panel',panelName:({test:'FW-Speed',deep:'FW-Deep',details:'FW-Details',apply:'FW-Apply'})[mode]},
  $network:{v4:{primaryInterface:mobile?'pdp_ip0':'en0'},wifi:{ssid:network}},
  $persistentStore:{read:k=>store[k],write:(v,k)=>{store[k]=v;return true}},
  $httpClient:{get(o,cb){calls++;assert(names.includes(o.policy));const size=Number(new URL(o.url).searchParams.get('bytes'));
   if(size===3000000)downloads++;
   if(fail&&size&&o.policy!==names[3])return cb("reset");
   cb(null,{status:200},{length:size||800})}},
  $done:resolve,
  $httpAPI(m,p,v,cb){
   if(m==='POST'){
    assert.equal(v.revision,rev);if(refuse)return cb({error:'conflict'});
    writes++;body=v.content;
    for(const n of pools){
     const l=body.split('\n').find(l=>l.startsWith(n+' ='));
     groups[n]=list.filter(i=>new RegExp(l.match(/filter="([^"]+)"/)[1]).test(i.name));
    }
    return cb({changed:true});
   }
   if(p.includes('/section'))return cb({content:body,editable:true,revision:rev});
   if(p.includes('policy_groups'))return cb(groups);
   cb({proxies:names});
  }
 }));
}
(async()=>{
 await run('test','auto-interval');await run('apply');assert.equal(calls+writes,0);
 await run('test');assert.equal(calls,16);assert.equal(writes,0);
 network='B';await run('apply');assert.equal(writes,0);network='A';
 rev='2';await run('apply');assert.equal(writes,0);rev='1';
 refuse=true;await run('apply');assert.equal(writes,0);refuse=false;
 const r=await run('apply');assert.match(r.title,/已应用/);assert.equal(writes,1);
 assert(body.startsWith("Other = select, DIRECT\n"));assert.equal(groups[pools[0]].length,3);
 await run('apply');assert.equal(writes,1);
 await run('test');await run('apply');assert.equal(writes,1);
 const sim={};
 vm.runInNewContext(src.replace('main().catch','globalThis.helpers={rank,stats};return;main().catch'),sim);
 const row=(name,dl)=>({name,dl,times:[[200,200,200],[200,200,200]]});
 const ranked=sim.helpers.rank([row('reset',[100,0]),row('steady',[20,20]),row('burst',[50,5]),row('failed',[0,0])]);
 assert.equal(ranked[0].map(v=>v.name).join(','),'steady,burst,reset');
 assert.equal(ranked[0][2].s.misses,1);
 mobile=true;await run('deep');assert.equal(downloads,0);mobile=false;
 const deep=await run('deep');assert.match(deep.title,/深测 ·/);assert.equal(downloads,8);
 assert.match((await run('details')).content,/首次深测/);
 assert.equal(writes,1);
 const history=JSON.parse(store.fw_hk_v11_history);
 history[0].score=[0.01,0.01,0.01];store.fw_hk_v11_history=JSON.stringify(history);
 await run('deep');assert.match((await run('details')).content,/上次测速/);
 assert.match((await run('apply')).title,/建议保留/);assert.equal(writes,1);
 assert.match((await run('apply')).title,/已应用/);
 await run('test');fail=true;assert.match((await run('deep')).title,/未完成/);
 assert.match((await run('apply')).title,/未确认/);assert.equal(writes,1);
 console.log("Panel tests passed");
})().catch(e=>{console.error(e);process.exitCode=1});
