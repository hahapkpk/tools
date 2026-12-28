'use strict';
const nativeHost='com.hahapkpk.chatgpt_export';
const updatePage=chrome.runtime.getURL('updates.html');
async function updater(action,version){
  try {
    return await chrome.runtime.sendNativeMessage(nativeHost,{action,version});
  }catch(e){
    return {ok:false,error:'未能连接本机更新程序，请检查安装。'+e.message};
  }
}
let checking;
async function detect(force){
  if(checking)return checking;
  checking=(async()=>{
    const {releaseCheck:cache}=await chrome.storage.local.get('releaseCheck');
    if(!force&&cache?.result?.current===chrome.runtime.getManifest().version&&Date.now()-cache.time<86400000)return cache.result;
    const result=await updater('check');
    if(result.ok)await chrome.storage.local.set({releaseCheck:{time:Date.now(),result}});
    return result;
  })();
  try{return await checking}finally{checking=null}
}
chrome.runtime.onMessage.addListener((msg,sender,reply)=>{
  if(sender.id!==chrome.runtime.id||sender.frameId!==0)return;
  if(sender.url===updatePage){
    if(msg.type==='switch' && ['rollback','update'].includes(msg.action)){
      (async()=>{
        if(jobs.size||drafts.size||(await chrome.runtime.getContexts({contextTypes:['TAB']})).some(c=>c.documentUrl?.startsWith(editorURL+'#'))){
          return {ok:false,error:'请先保存并关闭所有预览页，等待导出结束再试。'};
        }
        const result=await updater(msg.action,msg.version);
        if(result.ok){
          await chrome.storage.local.remove(['releaseCheck','skipRelease']);
          setTimeout(()=>chrome.runtime.reload(),1400);
        }
        return result;
      })().then(reply,e=>reply({ok:false,error:e.message}));
      return true;
    }
    if(msg.type==='local'||msg.type==='refresh'){
      (msg.type==='local'?updater('status'):detect(true)).then(reply,e=>reply({ok:false,error:e.message}));
      return true;
    }
    return;
  }
  if(!['https://chatgpt.com','https://chat.openai.com'].includes(sender.origin))return;
  if(msg.type==='releasePanel'){
    chrome.tabs.create({url:updatePage}).then(()=>reply(true));return true;
  }
  if(msg.type==='releaseHint'){
    detect(false).then(async result=>{
      const {skipRelease}=await chrome.storage.local.get('skipRelease');
      reply({ok:result.ok,version:result.available&&result.latest!==skipRelease?result.latest:''});
    }).catch(()=>reply({ok:false}));
    return true;
  }
});
