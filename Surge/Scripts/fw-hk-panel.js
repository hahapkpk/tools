// Flywind 1.2.2 · Surge iOS 6.1+ | Manual panel, no scheduled tasks or remote API key.
(function () {
  "use strict";
  const KEY = "fw_hk_v11_", GROUPS = ["YT-HK-Smart","TG-HK-Smart","X-HK-Smart"];
  const LABEL = ["YouTube","TG","X"], SCOPE = "/v1/profiles/section?name=Proxy%20Group";
  const urls = ["https://i.ytimg.com/vi/M7lc1UVf-VE/hqdefault.jpg",
    "https://t.me/telegram", "https://pbs.twimg.com/profile_images/1683325380441128960/yRsRRjGO_400x400.jpg"];
  const mode = typeof $argument === "string" ? $argument : "";
  const trigger = typeof $trigger === "string" ? $trigger : "";
  let ticket = "", finished = false;
  function read(k) { try { return JSON.parse($persistentStore.read(KEY+k)||"null"); } catch (_) { return null; } }
  function save(k,v) {
    const raw = JSON.stringify(v);
    if (!$persistentStore.write(raw, KEY+k) || $persistentStore.read(KEY+k)!==raw) throw Error("本地保存失败");
  }
  function finish(title,content,bad) {
    if (finished) return;
    finished = true;
    if (ticket && (read("lock")||{}).id===ticket) $persistentStore.write("",KEY+"lock");
    $done({title,content,icon:bad?"exclamationmark.triangle.fill":mode==="apply"?"checkmark.circle.fill":"speedometer",
      "icon-color":bad?"E08B31":mode==="apply"?"199974":"377DF5"});
  }
  function stop(msg) { throw Error(msg); }
  function hash(str) {
    let v=2166136261;
    for (let i=0;i<str.length;i++) v=Math.imul(v^str.charCodeAt(i),16777619);
    return (v>>>0).toString(36);
  }
  function net() {
    const a=$network.v4||{}, b=$network.v6||{}, w=$network.wifi||{};
    const iface=a.primaryInterface||b.primaryInterface||"";
    const wifi=/^en/.test(iface);
    if (!wifi && !/^pdp_ip/.test(iface)) stop("当前网络未识别，请联网后重试");
    return {wifi,id:hash(JSON.stringify([iface,w.ssid,w.bssid,a.primaryRouter,a.primaryAddress,b.primaryRouter]))};
  }
  function api(path,body) {
    return new Promise((resolve,reject)=>{
      $httpAPI(body?"POST":"GET",path,body||null,r=>{
        if (!r||r.error) reject(Error("Surge 接口未完成，请核对配置后重试"));
        else resolve(r);
      });
    });
  }
  function label(n) {
    if(n.startsWith("SBY "))return "赛"+n.slice(4).replace("香港","").replace(/豪华|\s/g,"");
    if(n.startsWith("NV-"))return "NV"+n.slice(3).replace(/^🇭🇰香港/,"").split("｜")[0];
    const m=/HK-(\d+)-入口(\d+)/.exec(n);
    return m?m[1]+"/"+m[2]:n.replace(/^🇭🇰\s*香港[•·]?/,"").slice(0,12);
  }
  function summary(r) {
    return r.ranks.map((names,i)=>LABEL[i]+"  "+names.map(label).join(" › ")).join("\n");
  }
  const SOURCES=["Fancy-Pool","Nvenix-Pool","SByun-Pool","VLESS-Pool"];
  function rotate(list,g,previous) {
    if(list.length<=18)return list.slice();
    const keep=new Set(GROUPS.flatMap(n=>(g[n]||[]).filter(x=>x.enabled).map(x=>x.name)));
    const ages=new Map(previous.map((name,i)=>[name,i+1]));
    const pools=SOURCES.map(n=>new Set((g[n]||[]).map(x=>x.name)));
    const buckets=SOURCES.concat(["other"]).map(()=>({count:0,rest:[]}));
    const selected=[];
    for(const node of list){
      const i=pools.findIndex(set=>set.has(node.name)), b=buckets[i<0?SOURCES.length:i];
      if(keep.has(node.name)&&selected.length<9){selected.push(node);}
      else b.rest.push(node);
    }
    for(const b of buckets)b.rest.sort((a,b)=>(ages.get(a.name)||0)-(ages.get(b.name)||0));
    while(selected.length<18){
      const b=buckets.filter(b=>b.rest.length).sort((a,b)=>
        Number(a.count>0)-Number(b.count>0)||
        Number(ages.has(a.rest[0].name))-Number(ages.has(b.rest[0].name))||
        a.count-b.count||(ages.get(a.rest[0].name)||0)-(ages.get(b.rest[0].name)||0))[0];
      if(!b)break;
      selected.push(b.rest.shift());b.count++;
    }
    return selected;
  }
  async function candidates() {
    const p=await api("/v1/policies?include_external=true"), g=await api("/v1/policy_groups");
    const all=g["All-Pool"]||[], ext=p["external-policies"]||[];
    const list=(g["Hong Kong"]||[]).filter(x=>x.enabled&&!x.isGroup).map(x=>{
      const a=ext.filter(e=>e.name===x.name), local=(p.proxies||[]).includes(x.name);
      if (a.length+Number(local)!==1 || all.filter(y=>y.name===x.name).length!==1) return null;
      const policy=local?x.name:a[0].identifier;
      return policy ? {name:x.name,policy,hash:x.lineHash} : null;
    }).filter(Boolean);
    if (list.length<3) stop("香港组至少需要 3 个可识别节点");
    const previous=read("rotation")||[], sample=rotate(list,g,previous);
    return {list,all,sample,previous,signature:hash(JSON.stringify(list.map(n=>[n.name,n.hash]).sort()))};
  }
  function fetchOne(url,policy,size) {
    return new Promise(resolve=>{
      const start=Date.now();
      $httpClient.get({url,policy,timeout:size===3000000?6:3,"binary-mode":true,"auto-cookie":false,
        "auto-redirect":false,insecure:false,headers:{"Cache-Control":"no-cache"}},
        (err,res,data)=>{
          const ms=Math.max(1,Date.now()-start), bytes=data?data.length:0;
          const ok=!err && res && res.status===200 && (size?bytes===size:bytes>500);
          resolve(ok?(size?Math.round(8*size/ms/100)/10:ms):0);
        });
    });
  }
  // Lower cost is better. Use the slower sample to avoid rewarding bursts.
  const TG_MIN=8;
  function needsThird(row) {
    const [a,b]=row.dl;
    return row.dl.length===2 && Math.min(a,b)<0.4*Math.max(a,b);
  }
  function slowdown(rows) {
    const pairs=rows.filter(r=>r.dl[0]>0&&r.dl[1]>0);
    const drops=pairs.filter(r=>r.dl[1]<=0.7*r.dl[0]).length;
    return pairs.length>=4 && drops>=0.75*pairs.length ?
      drops+"/"+pairs.length+" 个节点同步降速 ≥30%，疑似共享链路或测速端拥塞" : "";
  }
  function stats(row,i) {
    const rates=row.dl.filter(v=>v>0), times=row.times.map(s=>s[i]).filter(v=>v>0);
    if(!rates.length||!times.length) return null;
    const misses=row.dl.length-rates.length+row.times.length-times.length;
    const low=Math.min(...rates), high=Math.max(...rates);
    const typical=row.dl.length===3?row.dl.slice().sort((a,b)=>a-b)[1]:low;
    const speed=row.dl.length===3?Math.max(0.1,typical):0.75*low+0.25*high;
    const ms=Math.round(times.reduce((s,n)=>s+n,0)/times.length);
    const cost=(ms*[0.45,1,0.8][i]+[32000,2000,9000][i]/Math.min(150,speed))*
      (1+0.6*(1-low/high))+misses*6000;
    return {cost,ms,low,typical,misses};
  }
  function rank(rows,deep=false) {
    return LABEL.map((_,i)=>rows.map(row=>({name:row.name,s:stats(row,i)}))
      .filter(v=>v.s&&(!deep||i!==1||(v.s.typical>=TG_MIN&&v.s.misses===0))).sort((a,b)=>a.s.misses-b.s.misses||a.s.cost-b.s.cost).slice(0,3));
  }
  function check(id) {
    if(net().id!==id) stop("网络已切换，请重新测速");
    if((read("lock")||{}).id!==ticket) stop("任务已结束，请重试");
  }
  function title(r) { return (r.deep?"深测":"快测")+" · "+r.clock; }
  function details() {
    const r=read("last");
    if(!r||r.id!==net().id) stop("当前网络还没有结果");
    const lines=LABEL.map((app,i)=>app+"  "+r.ranks[i].map((name,j)=>{
      const v=r.values[i][j];
      return label(name)+" "+(v.typical===undefined?v.low:v.typical).toFixed(1)+" / "+v.ms+(v.misses?"*":"");
    }).join("  ·  "));
    finish("详情 · "+title(r),lines.join("\n")+"\n下载 Mbps（三测取中位，否则取最低） / 请求 ms · * 有失败\n"+r.note);
  }
  function history(r) {
    const list=read("history")||[];
    const same=list.filter(v=>v.id===r.id&&v.deep===r.deep);
    const previous=same.find(v=>v.applied)||same[0];
    const score=r.values.map(a=>a.reduce((s,v)=>s+v.cost,0)/a.length);
    const changes=previous?score.map((v,i)=>Math.round((v/previous.score[i]-1)*100)):[];
    r.warn=changes.some(x=>x>=25)||r.values.some(a=>a.some(v=>v.misses));
    r.note=previous?"耗时评分较"+(previous.applied?"上次应用":"上次测速")+"（低为好）\n"+
      changes.map((v,i)=>LABEL[i]+" "+(v>0?"+":"")+v+"%").join(" · "):"当前网络首次"+(r.deep?"深测":"快测");
    if(r.slow){r.warn=true;r.note=r.slow+"\n"+r.note;}
    save("history",[{id:r.id,deep:r.deep,score,at:r.at,applied:false}].concat(list).slice(0,20));
  }
  async function measure(network,pool) {
    const baseSection=await api(SCOPE), deep=mode==="deep";
    const size=deep?3000000:network.wifi?500000:300000;
    const rows=pool.sample.map(n=>({name:n.name,dl:[],times:[]}));
    const deadline=Date.now()+(deep?280000:165000);
    function guard(){
      check(network.id);
      if(Date.now()>deadline)stop("测速超时，已保留原组，请稍后重试");
    }
    async function round(ids) {
      for(let i=0;i<ids.length;i+=4) {
        guard();
        await Promise.all(ids.slice(i,i+4).map(async j=>{
          rows[j].times.push(await Promise.all(urls.map(u=>fetchOne(u,pool.sample[j].policy,0))));
        }));
      }
      for(const j of ids) {
        guard();
        const rate=rows[j].times.slice(-1)[0].some(Boolean)?
          await fetchOne("https://speed.cloudflare.com/__down?bytes="+size+"&fw="+Date.now(),pool.sample[j].policy,size):0;
        rows[j].dl.push(rate);
      }
    }
    await round(rows.map((_,i)=>i));
    let eligible=rows,third=[],slow="";
    if(deep) {
      const short=new Set();
      rank(rows).forEach(a=>a.forEach(v=>short.add(v.name)));
      for(const row of rows.slice().sort((a,b)=>b.dl[0]-a.dl[0])) {
        if(short.size>=6) break;
        if(row.dl[0]) short.add(row.name);
      }
      eligible=rows.filter(row=>short.has(row.name));
      await round(eligible.map(row=>rows.indexOf(row)).reverse());
      slow=slowdown(eligible);
      third=eligible.filter(needsThird);
      if(third.length)await round(third.map(row=>rows.indexOf(row)));
    }
    check(network.id);
    const best=rank(eligible,deep);
    if(deep&&best[1].length<3)stop((slow?slow+"\n":"")+"TG 满足 "+TG_MIN+" Mbps 且无失败的候选不足 3 个，保留原组");
    if(best.some(a=>a.length!==3)) stop("部分服务不足 3 个可用节点，请重测");
    const date=new Date(), clock=("0"+date.getHours()).slice(-2)+":"+("0"+date.getMinutes()).slice(-2);
    const result={version:121,slow,third:third.length,revision:baseSection.revision,id:network.id,at:Date.now(),clock,deep,
      ranks:best.map(a=>a.map(v=>v.name)),values:best.map(a=>a.map(v=>v.s)),signature:pool.signature};
    const names=rows.map(x=>x.name), active=new Set(pool.list.map(x=>x.name));
    save("rotation",pool.previous.filter(n=>active.has(n)&&!names.includes(n)).concat(names));
    history(result);
    save("scores",rows);
    save("last",result);
    save("pending",result);
    const ok=rows.filter(n=>n.dl[0]).length;
    finish((deep?"② ":"① ")+title(result)+" · "+ok+"/"+rows.length+" · 共"+pool.list.length,summary(result)+
      "\n"+(deep?"复测 "+eligible.length+"，三测 "+third.length+" · ":"")+(slow?"同步降速，建议稍后重测":result.warn?"表现下降或有失败，建议保留原组":"点③查看详情，④应用本次排名"));
  }

  function makePlan(text,ranks,all) {
    const lines=text.split("\n"), previous=[];
    GROUPS.forEach((group,i)=>{
      const a=ranks[i];
      if (a.length!==3 || new Set(a).size!==3) stop("排名无效，请重测");
      const patterns=a.map(n=>{
        if(!n || /[",;:=\\\r\n]/.test(n)) stop("节点名含不支持的字符，未应用");
        return "^"+n.replace(/[.*+?^$(){}|[\]]/g,"\\$&")+"$";
      });
      const filter="("+patterns.join("|")+")";
      const hits=all.filter(x=>new RegExp(filter).test(x.name));
      if(hits.length!==3 || hits.some(x=>x.isGroup||!x.enabled||!a.includes(x.name))) stop("候选节点已变化，请重测");
      const priority=patterns.map((p,k)=>p+":"+["0.70","0.80","0.90"][k]).join(";");
      const idx=lines.map((l,j)=>l.startsWith(group+" = smart,")?j:-1).filter(j=>j>=0);
      if(idx.length!==1) stop("找不到专属组 "+group);
      const j=idx[0], old=lines[j];
      if(!old.includes("include-other-group=All-Pool,") ||
         !/policy-regex-filter=[^,]+,/.test(old) || !/policy-priority=(?:"[^"]*"|[^",\n]+)(?=,|$)/.test(old)) stop("组定义已变动，未应用");
      previous.push(old);
      lines[j]=old.replace(/policy-regex-filter=[^,]+,/,()=>'policy-regex-filter="'+filter+'",')
        .replace(/policy-priority=(?:"[^"]*"|[^",\n]+)(?=,|$)/,()=>'policy-priority="'+priority+'"');
    });
    return {content:lines.join("\n"),previous};
  }
  async function apply(network,pool) {
    const r=read("pending");
    if(!r||r.version!==121||r.id!==network.id||r.signature!==pool.signature||Date.now()<r.at||Date.now()-r.at>1800000)
      stop("请先在当前网络点①快测或②深测，结果有效期 30 分钟");
    if(r.ranks.some(a=>a.some(n=>!pool.list.some(x=>x.name===n)))) stop("节点已变化，请重测");
    const sec=await api(SCOPE);
    if(!sec.editable||!sec.revision||!sec.content||/masked|redacted/i.test(sec.content)) stop("当前配置不可安全编辑");
    if (sec.revision!==r.revision) stop("策略组配置已变更，请重新测速");
    const plan=makePlan(sec.content,r.ranks,pool.all);
    check(network.id);
    const confirm=read("confirm");
    if(r.warn&&(!confirm||confirm.at!==r.at||Date.now()>confirm.until)){
      save("confirm",{at:r.at,until:Date.now()+60000});
      return finish("④ 建议保留原组",title(r)+" 有失败或评分下降，60 秒内再点④确认应用\n"+summary(r),true);
    }
    save("confirm",null);
    if(plan.content!==sec.content) {
      save("previous",{lines:plan.previous,at:Date.now()});
      await api("/v1/profiles/section",{name:"Proxy Group",revision:sec.revision,content:plan.content});
      const verify=await api(SCOPE);
      if(verify.content!==plan.content) stop("写入后内容不一致，请检查策略组");
    }
    const current=await api("/v1/policy_groups");
    for(let i=0;i<3;i++){
      const members=(current[GROUPS[i]]||[]).filter(x=>x.enabled).map(x=>x.name);
      if(members.length!==3||r.ranks[i].some(n=>!members.includes(n))) stop("配置已保存，请核对 "+GROUPS[i]+" 成员");
    }
    save("history",(read("history")||[]).map(v=>v.at===r.at?Object.assign({},v,{applied:true}):v));
    save("pending",null);
    finish("④ 已应用 · "+title(r)+" 的排名",summary(r));
  }
  async function main() {
    const panels={test:"FW-Speed",deep:"FW-Deep",details:"FW-Details",apply:"FW-Apply"};
    if(trigger!=="button" || typeof $input==="undefined" || $input.purpose!=="panel" ||
       !Object.prototype.hasOwnProperty.call(panels,mode)||$input.panelName!==panels[mode])
      return finish("请从策略面板操作","①快测或②深测，③查看详情，④应用");
    if(mode==="details")return details();
    const lock=read("lock");
    if(lock&&lock.until>Date.now()&&lock.until-Date.now()<330000) return finish("正在处理","请等待上一项完成",true);
    const network=net();
    ticket=Date.now()+"-"+Math.random();
    save("lock",{id:ticket,until:Date.now()+320000});
    if(mode!=="apply"){
      save("pending",null);
      save("confirm",null);
      if(mode==="deep"&&!network.wifi)stop("深测仅限 Wi-Fi，请改用快测");
    }
    const pool=await candidates();
    check(network.id);
    if(mode!=="apply") await measure(network,pool);
    else await apply(network,pool);
  }
  main().catch(e=>finish(mode==="apply"?"④ 应用未确认":mode==="deep"?"② 深测未完成":mode==="details"?"③ 详情":"① 快测未完成",
    e&&e.message&&/[\u4e00-\u9fff]/.test(e.message)?e.message.slice(0,80):"请检查网络和 Surge 配置后重试",true));
})();
