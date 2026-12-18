// Flywind · Surge iOS 6.1+ | Manual panel, no scheduled tasks or remote API key.
(function () {
  "use strict";
  const KEY = "fw_hk_v1_", GROUPS = ["YT-HK-Smart","TG-HK-Smart","X-HK-Smart"];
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
    const m=/HK-(\d+)-入口(\d+)/.exec(n);
    return m?m[1]+"/"+m[2]:n.replace(/^🇭🇰\s*香港[•·]?/,"").slice(0,12);
  }
  function summary(r) {
    return r.ranks.map((names,i)=>LABEL[i]+"  "+names.map(label).join(" › ")).join("\n");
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
    if (list.length<3 || list.length>24) stop("香港组需有 3–24 个可识别节点");
    return {list,all,signature:hash(JSON.stringify(list.map(n=>[n.name,n.hash]).sort()))};
  }
  function fetchOne(url,policy,size) {
    return new Promise(resolve=>{
      const start=Date.now();
      $httpClient.get({url,policy,timeout:3,"binary-mode":true,"auto-cookie":false,
        "auto-redirect":false,insecure:false,headers:{"Cache-Control":"no-cache"}},
        (err,res,data)=>{
          const ms=Math.max(1,Date.now()-start), bytes=data?data.length:0;
          const ok=!err && res && res.status===200 && (size?bytes===size:bytes>500);
          resolve(ok?(size?Math.round(8*size/ms/100)/10:ms):0);
        });
    });
  }
  function rank(rows) {
    return LABEL.map((_,i)=>{
      const cost=n=>n.ms[i]+[16000,2000,8000][i]/Math.min(n.mbps,100);
      return rows.filter(n=>n.ms[i]>0&&n.mbps>0).sort((a,b)=>cost(a)-cost(b)).slice(0,3).map(n=>n.name);
    });
  }
  function check(id) {
    if(net().id!==id) stop("网络已切换，请重新测速");
    if((read("lock")||{}).id!==ticket) stop("任务已结束，请重试");
  }
  async function measure(network,pool) {
    const baseSection=await api(SCOPE);
    const size=network.wifi?500000:300000, rows=[];
    for(let i=0;i<pool.list.length;i+=4) {
      check(network.id);
      const batch=pool.list.slice(i,i+4);
      const samples=await Promise.all(batch.map(node=>Promise.all(urls.map(u=>fetchOne(u,node.policy,0)))));
      batch.forEach((n,j)=>rows.push({name:n.name,ms:samples[j],mbps:0}));
    }
    for(let i=0;i<rows.length;i++) {
      check(network.id);
      if(rows[i].ms.some(Boolean)) rows[i].mbps=await fetchOne("https://speed.cloudflare.com/__down?bytes="+size+"&fw="+Date.now(),pool.list[i].policy,size);
    }
    check(network.id);
    const ranks=rank(rows);
    if(ranks.some(a=>a.length!==3)) stop("部分服务不足 3 个可用节点，本轮不应用");
    const date=new Date(), clock=("0"+date.getHours()).slice(-2)+":"+("0"+date.getMinutes()).slice(-2);
    const result={revision:baseSection.revision,id:network.id,at:Date.now(),clock,ranks,signature:pool.signature};
    save("scores",rows);
    save("pending",result);
    finish("① 测速 · "+clock+" · "+(network.wifi?"Wi-Fi":"蜂窝")+" · "+rows.length+" 节点",summary(result)+"\n下载成功 "+rows.filter(n=>n.mbps).length+"/"+rows.length+" · 编号/入口");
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
         !/policy-regex-filter=[^,]+,/.test(old) || !/policy-priority="[^"]*"/.test(old)) stop("组定义已变动，未应用");
      previous.push(old);
      lines[j]=old.replace(/policy-regex-filter=[^,]+,/,()=>'policy-regex-filter="'+filter+'",')
        .replace(/policy-priority="[^"]*"/,()=>'policy-priority="'+priority+'"');
    });
    return {content:lines.join("\n"),previous};
  }
  async function apply(network,pool) {
    const r=read("pending");
    if(!r||r.id!==network.id||r.signature!==pool.signature||Date.now()<r.at||Date.now()-r.at>1800000)
      stop("请先在当前网络点击①测速，结果有效期 30 分钟");
    if(r.ranks.some(a=>a.some(n=>!pool.list.some(x=>x.name===n)))) stop("节点已变化，请重测");
    const sec=await api(SCOPE);
    if(!sec.editable||!sec.revision||!sec.content||/masked|redacted/i.test(sec.content)) stop("当前配置不可安全编辑");
    if (sec.revision!==r.revision) stop("策略组配置已变更，请重新测速");
    const plan=makePlan(sec.content,r.ranks,pool.all);
    check(network.id);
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
    save("pending",null);
    finish("② 已应用 · "+r.clock+" 的排名",summary(r));
  }
  async function main() {
    if(trigger!=="button" || typeof $input==="undefined" || $input.purpose!=="panel" ||
       !((mode==="test" && $input.panelName==="FW-Speed")||(mode==="apply" && $input.panelName==="FW-Apply")))
      return finish("请从策略面板操作","点击①测速，查看排名后点击②应用");
    const lock=read("lock");
    if(lock&&lock.until>Date.now()&&lock.until-Date.now()<240000) return finish("正在处理","请等待上一项完成",true);
    const network=net();
    ticket=Date.now()+"-"+Math.random();
    save("lock",{id:ticket,until:Date.now()+230000});
    if(mode==="test") save("pending",null);
    const pool=await candidates();
    check(network.id);
    if(mode==="test") await measure(network,pool);
    else await apply(network,pool);
  }
  main().catch(e=>finish(mode==="apply"?"② 应用未确认":"① 测速未完成",
    e&&e.message&&/[\u4e00-\u9fff]/.test(e.message)?e.message.slice(0,80):"请检查网络和 Surge 配置后重试",true));
})();
