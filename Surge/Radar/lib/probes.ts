import {fetch as request} from 'scripting'
export const targets=[
  "https://www.netflix.com/title/81215567",
  "https://www.disneyplus.com/",
  "https://open.spotify.com/",
  "https://www.tiktok.com/",
  "https://www.youtube.com/watch?v=aqz-KE-bpKQ",
  "https://www.primevideo.com/",
  "https://chatgpt.com/",
  "https://claude.ai/",
  "https://gemini.google.com/",
  "https://chat.deepseek.com/",
  "https://grok.com/",
  "https://www.perplexity.ai/",
  "https://www.netflix.com/title/80018499",
  "https://open.spotify.com/embed/track/4cOdK2wGLETKBW3PvgPWqT",
  "https://www.youtube.com/"
]
export const indices=(i:number)=>i===0?[0,12]:i===2?[2,13]:i===4?[4,14]:[i]
export const success=(s:string)=>s==='解锁'||s==='可用'
const brand=[/Netflix/i,/Disney\+/i,/Spotify/i,/TikTok/i,/YouTube/i,/Prime Video/i,/ChatGPT/i,/Claude/i,/Gemini/i,/DeepSeek/i,/\bGrok\b/i,/Perplexity/i]
const restricted=[
 /netflix is not available|unblocker or proxy/i,/disney\+ is (currently )?unavailable in your/i,
 /spotify (?:isn't|is not) available in your/i,/tiktok is not available in your/i,
 /uploader has not made this video available in your country/i,/video is currently unavailable to watch in your location/i,
 /unsupported_country_region_territory|openai.s services are not available in your country/i,
 /claude (?:isn't|is not) available in your (country|region)/i,/gemini (?:isn't|is not) (?:yet )?available in your/i,
 /deepseek is unavailable in your/i,/grok is not available in your/i,/perplexity is unavailable in your/i
]
// Limit AI evidence to the visible response or a returned error object.
// Translated strings bundled in JavaScript do not describe the current visitor.
const aiDenied=[
 /(?:openai|chatgpt).{0,50}(?:not supported|unavailable) in your (?:country|region)/i,
 /(?:anthropic|claude).{0,50}(?:does not support|not supported in) your (?:country|region)/i,
 /(?:gemini|bard).{0,50}(?:isn.t|is not) (?:currently )?supported in your/i,
 /(?:deepseek|深度求索).{0,36}(?:暂不支持您所在|不支持当前地区)/i,
 /(?:grok|xai).{0,48}not (?:yet )?available in (?:your location|this region)/i,
 /perplexity.{0,50}(?:not supported|not available) in (?:your location|this region)/i
]
// Extra samples inspired by MaYIHEI / Paperclip. Never requested by the timeline.
export const extended=["https://www.netflix.com/title/81280792","https://www.netflix.com/title/70143836","https://www.youtube.com/premium","https://chatgpt.com/cdn-cgi/trace"]
export const stableURLs=["https://www.gstatic.com/generate_204","https://www.cloudflare.com/cdn-cgi/trace"]
export const extraIndices=(i:number)=>i===0?[15,16]:i===4?[17]:i===6?[18]:[]
const resource=(k:number)=>targets[k]||extended[k-targets.length]
export function redirect(k:number,location:string){
  const u=resource(k)
  if((k===0||k===12||k===15||k===16)&&/^https:\/\/www\.netflix\.com\/[a-z]{2}(?:-[a-z]{2})?\/title\/\d+$/i.test(location)&&location.endsWith(u.slice(-9)))return location
  if((k===4||k===14||k===17)&&location===u.replace('www.','m.'))return location
  if(k===5&&['/offers/nonprimehomepage','https://www.primevideo.com/offers/nonprimehomepage'].includes(location))return 'https://www.primevideo.com/offers/nonprimehomepage'
  return ''
}
export function classify(k:number,status:number,headers:Record<string,string>,body:string,url:string){
  const i=k===18?6:k===17?4:k===15||k===16||k===12?0:k===13?2:k===14?4:k
  const header=(name:string)=>String(headers[Object.keys(headers).find(h=>h.toLowerCase()===name)||'']||'')
  const loc=header('location')
  const b=body.slice(0,3000000)
  const visible=b.replace(/<(script|style|template|noscript)\b[^>]*>[\s\S]*?<\/\1>/gi,' ').replace(/<[^>]{0,1500}>/g,' ').replace(/\s+/g,' ').slice(0,16000)
  const json=/^\s*\{/.test(b)
  let obj:any
  if(json){try{obj=JSON.parse(b)}catch{}}
  const field=(re:RegExp)=>re.exec(b)?.[1]?.toUpperCase()||''
  let cc='',origin=''
  function area(v:string,label:string){
    if(!/^[A-Z]{2}$/.test(v)||['XX','ZZ','EU','UN'].includes(v)||origin==='地区冲突')return
    if(cc&&cc!==v){cc='';origin='地区冲突';return}
    if(!cc){cc=v;origin=label}
  }
  for(const h of ['cf-ipcountry','x-vercel-ip-country','cloudfront-viewer-country','x-country-code'])area(header(h).trim().toUpperCase(),'平台响应头')
  for(const v of [obj?.clientCountryCode,obj?.viewerCountryCode,obj?.geo?.countryCode])
    if(typeof v==='string')area(v.toUpperCase(),'访问地区字段')
  if(i===6||i===4){
    const values=Array.from(b.matchAll(/"(?:clientCountryCode|viewerCountryCode)"\s*:\s*"([A-Z]{2})"/g),m=>m[1])
    for(const v of values)area(v,'客户端地区')
  }
  const retry=header('retry-after').trim()
  const wait=retry?(/^\d+$/.test(retry)?Number(retry)*1000:Date.parse(retry)-Date.now()):0
  const markets=i===4?[...new Set(Array.from(b.matchAll(/"(?:contentRegion|GL)"\s*:\s*"([A-Z]{2})"/g),m=>m[1]))].slice(0,3):[]
  const result=(state:string,reason:string)=>({state,reason:markets.length?reason+' · 内容市场 '+markets.join('/') : reason,cc,origin,status,wait:Number.isFinite(wait)&&wait>0?Math.min(wait,86400000):0})
  if(!status)return result('连接失败','未收到响应')
  if(status===429)return result('限流','请求频率受限')
  if(header('cf-mitigated')==='challenge'||/<title[^>]*>\s*(just a moment|attention required|verify you are human)/i.test(b)||/sign in to confirm you.re not a bot|verify you are human to continue|请完成人机验证|确认您是真人/i.test(visible)||([403,503].includes(status)&&/cf-chl-|challenge-platform|captcha-container/i.test(b)))return result('验证','请求遇到人机验证')
  if(status>=500)return result('异常','服务暂时异常')
  if(status===451||(i>=6&&aiDenied[i-6].test(visible))||obj?.isRegionSupported===false||obj?.isCountrySupported===false||restricted[i].test(visible)||/not available in your (country|region)|您所在的(国家或)?地区暂不支持|当前地区不可用/i.test(visible)||/unsupported_country_region_territory/.test(loc)||(/^\s*\{/.test(b)&&/"code"\s*:\s*"(unsupported_country_region_territory|unsupported_region|region_not_supported)"/i.test(b)))return result('受限','明确的访问或地区限制')
  if(i>=6&&status>=300&&status<400&&/^https:\/\/(?:auth\.openai\.com|accounts\.google\.com|accounts\.x\.ai|auth\.anthropic\.com)\//i.test(loc))return result('待登录','转入身份验证入口，未确认账号能力')
  if(status===403)return result('拒绝','访问被拒，地区原因未确认')
  if(status>=300&&status<400&&i===5&&/^https:\/\/www\.amazon\.(?:com|co\.jp|co\.uk|de|fr|ca|com\.au|in|it|es)\/ax\/sso\/redirect(?:[?#]|$)/i.test(loc))return result('跳转','转入 Amazon 单点登录，未验证播放资格')
  if(status===401||status>=300&&status<400&&/\/(sign[-_]?in|login|auth\/login|sso)([/?#]|$)|accounts\.google\.com/i.test(loc))return result('待登录','需要登录')
  if(status>=300&&status<400&&i===3&&/^(?:https:\/\/www\.tiktok\.com)?\/about(?:[?#]|$)/i.test(loc))return result('跳转','转至介绍页，未确认内容访问')
  if(status>=300&&status<400)return result('跳转','未确认目标页')
  if(status>=400||status===204||!b.trim())return result('未知','无有效平台内容')
  if(k===18){
    const country=/^loc=([A-Z]{2})\s*$/m.exec(b)?.[1]
    if(country&&/^colo=/m.test(b)){area(country,'ChatGPT 边缘地区');return result('可达','边缘地区响应，未测试模型')}
    return result('未知','地区端点未确认')
  }
  if(i===3||i===5){
    const clean=b.replace(/\\"/g,'"')
    const re=i===3?/"storeCountry"\s*:\s*"([a-z]{2})"/gi:/"currentTerritory"\s*:\s*"([a-z]{2})"/gi
    if(brand[i].test(b))for(const m of clean.matchAll(re))area(m[1].toUpperCase(),i===3?'TikTok 页面地区':'Prime 内容市场')
  }
  if(i===0){
    const m=/"metaData"\s*:\s*\{\s*"isIndexable"\s*:\s*(?:true|false),\s*"isAvailable"\s*:\s*(true|false)/.exec(b)
    if(m&&new Set(Array.from(b.matchAll(/"metaData"\s*:\s*\{\s*"isIndexable"\s*:\s*(?:true|false),\s*"isAvailable"\s*:\s*(true|false)/g),x=>x[1])).size===1&&b.includes(url.slice(-8))&&/"@type":\s*"(Movie|TVSeries)"/.test(b)){
      area(url.match(/netflix\.com\/([a-z]{2})(?:-[a-z]{2})?\/title/i)?.[1]?.toUpperCase()||'','片库区域')
      return m[1]==='true'?result('解锁','样本片名可用'):result('不可用','样本片名不可用')
    }
  }
  if(i===1&&typeof obj?.inSupportedLocation==='boolean'){
    return obj.inSupportedLocation?result('可用','明确支持当前地区'):result('受限','明确不支持当前地区')
  }
  if(i===1)area(field(/"akamaiRegion":"([A-Z]{2})"/),'Disney+ 边缘地区')
  if(k===13){
    const data=/<script\b[^>]*\bid=["']__NEXT_DATA__["'][^>]*>([\s\S]*?)<\/script>/i.exec(b)?.[1]
    try{
      const entity=JSON.parse(data||'null')?.props?.pageProps?.state?.data?.entity
      const id='4cOdK2wGLETKBW3PvgPWqT'
      if(entity?.id===id&&(!entity.uri||entity.uri==='spotify:track:'+id)&&typeof entity.isPlayable==='boolean')
        return entity.isPlayable?result('可用','目标曲目标记可播放'):result('不可用','目标曲目标记不可播放')
    }catch{}
  }
  if(i===4){
    if(k===17){
      if(/premium (?:is not|isn't) available in your (?:region|country)/i.test(visible))return result('受限','Premium 地区限制')
      return /YouTube Premium/i.test(visible)?result('可达','Premium 页面，未确认购买资格'):result('未知','未确认 Premium 页面')
    }
    const player=/"playabilityStatus":\s*\{\s*"status":\s*"([A-Z_]+)"([^}]{0,400})/.exec(b)
    if(k===4&&player){
      if(/confirm you.re not a bot|验证您不是/i.test(player[2]))return result('验证','播放器要求验证')
      if(/not available in your country|in your country is blocked/i.test(player[2]))return result('受限','样本视频地区限制')
      if(player[1]==='LOGIN_REQUIRED')return result('待登录','播放器要求登录')
      if(player[1]==='OK'&&/"videoDetails"\s*:\s*\{\s*"videoId"\s*:\s*"aqz-KE-bpKQ"/.test(b))return result('解锁','样本播放器允许播放')
      return result('未知','播放器未确认可用')
    }
  }
  if(/<title[^>]*>\s*(sign in|log in|login|登录)|<input\b[^>]*type=["']password["']/i.test(b.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi,'')))return result('待登录','登录页面，账号功能未验证')
  if(status===200&&brand[i].test(visible)&&/sign in to (?:use|access|continue to)|log in to (?:use|continue to)|登录后才能使用/i.test(visible))return result('待登录','入口要求登录')
  if(brand[i].test(visible)||brand[i].test(b.slice(0,5000))){
    if(obj?.isRegionSupported===true||obj?.isCountrySupported===true)return result('可用','地区支持字段')
    if(i>=6&&/\b(sign in|log in|sign up)\b|登录|注册/i.test(visible))return result('可达','页面提供登录入口，未要求强制登录')
    return result('可达','公开页面正常，功能未确认')
  }
  return result('未知','未识别页面')
}

type Evidence=ReturnType<typeof classify>
export function combine(i:number,parts:Evidence[]){
  const primary=parts[i===2?1:0]||parts[0]
  const titles=i===0?['片名 A','片名 B']:i===2?['网页','曲目']:i===4?['播放器','网页']:['入口']
  const countries=[...new Set(parts.map(p=>p.cc).filter(Boolean))]
  const conflict=countries.length>1||parts.some(p=>p.origin==='地区冲突')
  let state=primary.state
  if(i===0){
    const yes=parts.filter(p=>p.state==='解锁').length
    const no=parts.filter(p=>p.state==='不可用').length
    state=yes===2?'解锁':yes&&no?'部分':no===2?'不可用':
      parts.find(p=>!['解锁','不可用'].includes(p.state))?.state||'未知'
  }
  const limited=parts.find(p=>['限流','验证'].includes(p.state))
  const failure=parts.find(p=>['连接失败','超时','异常'].includes(p.state))
  if(limited)state=limited.state
  else if(failure)state=failure.state
  else if(parts.some(p=>p.state==='受限'))state=success(state)?'部分':'受限'
  else if(success(state)&&parts.some(p=>p.state==='待登录'))state='待登录'
  if(success(state)&&parts.some(p=>p.state==='拒绝'))state='部分'
  const retry=state==='验证'?7200000:state==='限流'?3600000:state==='异常'?1800000:failure?900000:0
  return {state,samples:i===0?parts.filter(p=>p.state==='解锁').length:0,attempted:parts.length,cc:conflict?'':countries[0]||'',origin:conflict?'地区冲突':parts.find(p=>p.cc)?.origin||'',
    reason:parts.map((p,j)=>titles[j]+' '+(p.status||'—')+' '+p.reason).join(' · '),retry,wait:Math.max(...parts.map(p=>p.wait))}
}
export async function probe(i:number,auto:boolean,follow:(k:number,url:string)=>Promise<boolean>,extra=false,deadline=Infinity){
  const parts:Evidence[]=[]
  for(const k of extra?extraIndices(i):indices(i)){
    let url=resource(k)
    for(let hop=0;hop<2;hop++){
      if(Date.now()>=deadline)throw Error('budget')
      const signal=AbortSignal.timeout(auto?Math.max(1,Math.min(3200,deadline-Date.now())):8500)
      try{
        const r=await request(url,{method:'GET',credentials:'omit',handleRedirect:async()=>null,signal,headers:{'Cache-Control':'no-cache'}})
        const headers:Record<string,string>={}
        for(const h of ['location','cf-ipcountry','x-vercel-ip-country','cloudfront-viewer-country','x-country-code','cf-mitigated','retry-after'])headers[h]=r.headers?.get?.(h)||''
        const next=!hop&&r.status>=300&&r.status<400&&redirect(k,headers.location)
        if(next&&await follow(k,next)){url=next;continue}
        const body=r.status>=300&&r.status<400?'':await r.text()
        parts.push(classify(k,r.status,headers,body,url))
      }catch(e){
        const timeout=signal.aborted||/timeout|timed out|abort|超时/i.test(String(e))
        parts.push({state:timeout?'超时':'连接失败',cc:'',origin:'',status:0,reason:timeout?'请求超时':/tls|ssl|certificate|证书/i.test(String(e))?'TLS 连接失败':'未收到响应',wait:0})
      }
      break
    }
    if(['限流','验证','超时','连接失败','异常'].includes(parts[parts.length-1].state))break
  }
  const combined=combine(i,parts)
  if(extra)combined.reason=combined.reason.replace('片名 A','片名 C').replace('片名 B','片名 D').replace('播放器','Premium').replace('入口','地区')
  return combined
}

export async function stability(){
  return Promise.all(stableURLs.map(async (url,i)=>{
    const name=i?'Cloudflare':'Google'
    const samples:string[]=[]
    for(let j=0;j<3;j++){
      const start=Date.now()
      try{
        const r=await request(url,{credentials:'omit',handleRedirect:async()=>null,headers:{'Cache-Control':'no-cache'},signal:AbortSignal.timeout(4200)})
        if(i?r.status===200&&/^colo=/m.test(await r.text()):r.status===204)samples.push((Date.now()-start)+' ms')
        else samples.push('HTTP '+r.status)
        if(r.status===429)break
      }catch(e){samples.push(/tls|ssl/i.test(String(e))?'TLS 失败':'未响应')}
    }
    return name+' · '+samples.filter(x=>x.endsWith(' ms')).length+'/'+samples.length+' 成功 · '+samples.join(' / ')
  }))
}
