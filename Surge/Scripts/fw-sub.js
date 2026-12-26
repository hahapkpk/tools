// Flywind 1.3 | Private subscription URLs provisioned on device only.
(function(){
"use strict";
const key="fw_sub13_", pools=["Nvenix-Pool","Fancy-Pool","SByun-Pool","VLESS-Pool"];
const titles=["Nvenix","Fancy","赛博云","吹雪云"];
const cron=typeof $argument==="string"&&$argument==="daily";
const click=typeof $trigger==="string"&&$trigger==="button";
const read=k=>JSON.parse($persistentStore.read(key+k)||"null");
function save(k,val){
  const str=JSON.stringify(val);
  if(!$persistentStore.write(str,key+k)||$persistentStore.read(key+k)!==str)throw Error("storage");
}
function need(ok){if(!ok)throw Error("validation");}
function api(path,body){
  return new Promise((resolve,reject)=>$httpAPI(body?"POST":"GET",path,body||null,
    r=>!r||r.error?reject(Error("profile")):resolve(r)));
}
const section=n=>api("/v1/profiles/section?name="+encodeURIComponent(n));
function request(url,ua){
  need(/^https:\/\/[a-z0-9.-]+\//i.test(url));
  return new Promise((resolve,reject)=>$httpClient.get({
    url,headers:{"User-Agent":ua,"Cache-Control":"no-cache"},timeout:15,
    "auto-cookie":false,"auto-redirect":false,insecure:false
  },(e,r,t)=>e||!r||r.status!==200||!t||t.length>4000000?
    reject(Error("download")):resolve({text:t,headers:r.headers||{}})));
}
const pad=n=>String(n).padStart(2,"0");
function stamp(d){return pad(d.getMonth()+1)+"/"+pad(d.getDate())+" "+pad(d.getHours())+":"+pad(d.getMinutes());}
function quota({text,headers}){
  const raw=headers[Object.keys(headers).find(k=>k.toLowerCase()==="subscription-userinfo")];
  const value=k=>Number((String(raw).match(new RegExp("(?:^|;)\\s*"+k+"\\s*=\\s*(\\d+)","i"))||[])[1]);
  const total=value("total"),used=value("upload")+value("download"),expires=value("expire");
  need(total>0&&Number.isFinite(used));
  const d=new Date(expires*1000), reset=text.match(/(?:距离下次|距离下次流量|下次)?重置(?:剩余)?[：:\s]*(\d{1,3})\s*天/);
  return {left:(Math.max(0,total-used)/1073741824).toFixed(2),pct:(100*used/total).toFixed(1),
    end:expires>0?d.getFullYear()+"-"+pad(d.getMonth()+1)+"-"+pad(d.getDate()):"未提供",
    reset:reset?reset[1]+"天":"未提供",at:stamp(new Date())};
}
function token(s,pattern=/^[A-Za-z0-9_.-]+$/){need(s&&pattern.test(s));return s;}
const legacy=/^(?:🇯🇵日本|🇸🇬新加坡|🇭🇰香港|🇨🇳台湾|🇰🇷韩国|🇺🇸美国|🇬🇧英国|🇩🇪德国)•(?:移联|电信)0[12]$/;
function owned(n,i){return i===2?n.startsWith("SBY "):legacy.test(n)||n.startsWith("CX ");}
function parse(text,i){
  if(!text.includes("://")){
    const data=atob(text.trim().replace(/\s/g,"").replace(/-/g,"+").replace(/_/g,"/"));
    text=new TextDecoder().decode(Uint8Array.from(data,c=>c.charCodeAt(0)));
  }
  const rows=new Map();
  for(const line of text.trim().split(/\r?\n/)){
    if(!line.trim())continue;
    const x=new URL(line.trim()),q=x.searchParams,v=k=>token(q.get(k));
    let name=decodeURIComponent(x.hash.slice(1)).trim();
    if(/剩余流量|距离下次重置|套餐到期|若节点故障|域名|订阅更新|官网|通知|过期/.test(name))continue;
    need(name&&name.length<=100&&!/[\x00-\x1f\x7f]/.test(name));
    name=name.replace(/[,:=;"#\\/\[\]]/g," ").trim().replace(/\s+/g," ");
    need(name);
    name=i===2?"SBY "+name:legacy.test(name)?name:"CX "+name;
    need(!rows.has(name)&&x.port&&Number(x.port)>0&&Number(x.port)<=65535);
    const host=token(x.hostname),endpoint=host+", "+x.port;
    need(!/^(localhost$|127\.|0\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.)/i.test(host));
    const uuid=()=>token(x.username,/^[a-fA-F0-9]{8}(?:-[a-fA-F0-9]{4}){3}-[a-fA-F0-9]{12}$/);
    let spec;
    if(i===2){
      if(x.protocol==="tuic:"){
        need(q.get("alpn")?.split(",")[0]==="h3"&&x.password);
        spec="tuic-v5, "+endpoint+", uuid="+uuid()+", alpn=h3";
      }else{need(x.protocol==="anytls:");spec="anytls, "+endpoint;}
      spec+=", password="+token(decodeURIComponent(x.password||x.username))+", sni="+v("sni")+", block-quic=on";
    }else{
      need(i===3&&x.protocol==="vless:"&&q.get("encryption")==="none");
      spec="vless, "+endpoint+", username="+uuid();
      if(q.get("security")==="reality"){
        need(q.get("type")==="tcp"&&q.get("flow")==="xtls-rprx-vision");
        spec+=", block-quic=on, sni="+v("sni")+", flow=xtls-rprx-vision, reality-public-key="+token(q.get("pbk"),/^[\w-]{43}$/)+", reality-short-id="+token(q.get("sid"),/^[a-f0-9]{2,16}$/i);
      }else{
        need(q.get("type")==="ws"&&q.get("security")==="tls");
        spec+=", ws=true, ws-path="+token(q.get("path"),/^\/[a-zA-Z0-9._/-]*$/)+", ws-headers=Host:\""+v("host")+"\", block-quic=on, sni="+v("sni")+", tls=true";
      }
    }
    rows.set(name,name+" = "+spec);
  }
  need(rows.size>0&&rows.size<=300);
  return rows;
}
function plan(content,groups,rows,i){
  const lines=content.split("\n"), result=[], added=new Set();
  let old=0,removed=0;
  for(const l of lines){
    const n=l.split(" = ")[0];
    if(!owned(n,i)||!l.includes(" = ")){result.push(l);continue;}
    need(i===2?/ = (tuic-v5|anytls),/.test(l):l.includes(" = vless,"));
    old++;
    if(rows.has(n)){result.push(rows.get(n));added.add(n);}
    else{
      need(!groups.includes(n)&&!groups.includes(n.replace(/[.*+?^$(){}|[\]\\]/g,"\\$&")));
      removed++;
    }
  }
  need(old>0&&removed<=old*0.2&&rows.size<=old*2);
  const extra=Array.from(rows).filter(([n])=>!added.has(n)).map(([,v])=>v);
  result.splice(result.length-Number(result[result.length-1]===""),0,...extra);
  return result.join("\n");
}
function locked(){return (read("lock")||{}).until>Date.now();}
let ticket="";
async function refresh(){
  need(!locked());
  ticket=String(Date.now())+Math.random();
  save("lock",{id:ticket,until:Date.now()+95000});
  const urls=read("urls"), data=read("data")||[];
  need(urls&&urls.length===4);
  const status=[], nodes=[];
  await Promise.all(urls.map(async(url,i)=>{
    try{data[i]=quota(await request(url,"Clash.Meta"));}
    catch(_){status.push(titles[i]+"用量");}
  }));
  await Promise.all([2,3].map(async i=>{
    try{nodes[i]=parse((await request(urls[i],"v2rayN/7.12.5")).text,i);}
    catch(_){status.push(titles[i]+"节点");}
  }));
  const st={at:stamp(new Date()),status,changed:false};
  save("data",data);
  try{
    const g=await section("Proxy Group"),s=await section("Proxy");
    need(s.editable&&s.revision&&s.content&&!/masked|redacted|\*\*\*/i.test(s.content));
    need(g.content.includes("SByun-Pool = select,")&&g.content.includes("VLESS-Pool = select,")&&g.content.includes("CX "));
    let content=s.content;
    for(const i of [2,3]){
      if(!nodes[i])continue;
      try{content=plan(content,g.content,nodes[i],i);}
      catch(_){status.push(titles[i]+"保护");}
    }
    if(content!==s.content){
      need((read("lock")||{}).id===ticket&&!$persistentStore.read("fw_hk_v11_lock"));
      need((await section("Proxy Group")).revision===g.revision);
      await api("/v1/profiles/section",{name:"Proxy",revision:s.revision,content});
      need((await section("Proxy")).content.trim()===content.trim());
      st.changed=true;
    }
  }catch(_){status.push("节点写入未确认");}
  save("state",st);
  return st;
}
function meter(left){
  const k=Math.max(0,Math.min(10,Math.round(left/10)));
  return "█".repeat(k)+"░".repeat(10-k);
}
async function display(){
  const data=read("data")||[], st=read("state")||{}, g=await api("/v1/policy_groups");
  const counts=pools.map(n=>(g[n]||[]).filter(x=>x.enabled).length);
  const lines=[1,0,2,3].map(i=>{
    const d=data[i], name=titles[i]+" · "+counts[i]+" 节点";
    if(!d)return name+" · 暂无用量";
    const stale=(st.status||[]).includes(titles[i]+"用量");
    const left=Math.max(0,Math.min(100,100-Number(d.pct)))||0;
    return name+" · 余 "+d.left+" GiB"+
      "\n剩 "+meter(left)+" "+left.toFixed(1)+"% · 已用 "+d.pct+"%"+
      "\n到期 "+d.end+" · 重置 "+d.reset+(stale?" · 旧值 "+d.at:"");
  });
  const warn=(st.status||[]).length>0;
  if(warn)lines.push("待检查 "+st.status.join("、"));
  if(locked()&&!ticket)lines.push("正在同步");
  return {title:"四家订阅 · "+(st.at||"点刷新"),content:lines.join("\n"),
    icon:"chart.pie.fill","icon-color":warn?"DF8C28":"268C78"};
}
async function main(){
  if(cron||click)await refresh();
  if(!cron)return display();
}
function done(result){
  try{if(ticket&&(read("lock")||{}).id===ticket)$persistentStore.write("",key+"lock");}catch(_){}
  if(cron)$done();else $done(result);
}
main().then(done).catch(()=>done({title:"四家订阅",content:"同步未完成，请稍后刷新或检查配置"}));
})();
