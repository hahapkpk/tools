const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const src=fs.readFileSync(require('node:path').join(__dirname,'../Scripts/fw-hk-panel.js'),'utf8');
const names=['HK-01-入口1','HK-02-入口2','香港•移联01','HK-04-入口1'];
const list=names.map(name=>({name,enabled:true,lineHash:name}));
const pools=['YT-HK-Smart','TG-HK-Smart','X-HK-Smart'];
const groups={'All-Pool':list,'Hong Kong':list};
const store={};
let writes=0,calls=0,network='A',rev='1',refuse=false;
let body=['Other = select, DIRECT',...pools.map(n=>n+' = smart, include-other-group=All-Pool, policy-regex-filter=OLD, interval=600, policy-priority="old:0.7"')].join('\n');
function run(mode,trigger='button'){
 return new Promise((resolve,reject)=>vm.runInNewContext(src,{
  $trigger:trigger,$argument:mode,$input:{purpose:'panel',panelName:mode==='test'?'FW-Speed':'FW-Apply'},
  $network:{v4:{primaryInterface:'en0'},wifi:{ssid:network}},
  $persistentStore:{read:k=>store[k],write:(v,k)=>{store[k]=v;return true}},
  $httpClient:{get(o,cb){calls++;assert(names.includes(o.policy));cb(null,{status:200},{length:o.url.includes('cloudflare')?500000:800})}},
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
 console.log("Panel tests passed");
})().catch(e=>{console.error(e);process.exitCode=1});
