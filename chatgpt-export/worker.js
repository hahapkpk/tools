'use strict';
const pageURL=chrome.runtime.getURL('print.html');
const jobs=new Map();
const drafts=new Map(),editorURL=chrome.runtime.getURL('editor.html');
async function edit(payload){
  const url=editorURL+'#'+crypto.randomUUID();
  drafts.set(url,payload);
  try { await chrome.tabs.create({url}); }
  catch(e){drafts.delete(url);throw e}
  setTimeout(()=>drafts.delete(url),60000);
  return true;
}

async function photo(url) {
  const u=new URL(url);
  if (u.origin!=='https://images.openai.com' || u.username || u.password) throw Error('图片地址不支持');
  const response=await fetch(u,{credentials:'omit',redirect:'error',referrerPolicy:'no-referrer',signal:AbortSignal.timeout(12000)});
  if (!response.ok) throw Error('无法读取图片');
  const blob=await response.blob();
  if (!/^image\/(jpeg|png|webp|avif|gif)$/i.test(blob.type) || !blob.size || blob.size>20*1024*1024)
    throw Error('图片格式或大小不支持');
  const data=new Uint8Array(await blob.arrayBuffer());
  let binary='';
  for (let i=0;i<data.length;i+=32768) binary+=String.fromCharCode(...data.subarray(i,i+32768));
  return 'data:'+blob.type+';base64,'+btoa(binary);
}

// No caller can supply a debugger target or a DevTools command.
async function printPDF(payload) {
  const url=pageURL+'#'+crypto.randomUUID();
  let resolve;
  const ready=new Promise(done=>{resolve=done;});
  const job={payload,resolve};
  jobs.set(url,job);
  let tab,attached=false,timer;
  try {
    tab=await chrome.tabs.create({url,active:false});
    const target={tabId:tab.id};
    const result=await Promise.race([ready,new Promise(done=>{
      timer=setTimeout(()=>done({error:'排版超时，请减少勾选的消息。'}),45000);
    })]);
    if (result.error) throw Error(result.error);
    if (result.tabId!==tab.id) throw Error('排版页已变化');
    await chrome.debugger.attach(target,'1.3');
    attached=true;
    const {frameTree}=await chrome.debugger.sendCommand(target,'Page.getFrameTree');
    if (frameTree.frame.url.split('#')[0]!==pageURL) throw Error('排版页已关闭');
    const {data}=await chrome.debugger.sendCommand(target,'Page.printToPDF',{
      printBackground:true,preferCSSPageSize:true,displayHeaderFooter:false,generateTaggedPDF:true,generateDocumentOutline:true
    });
    if (!data?.startsWith('JVBERi0')) throw Error('未生成有效 PDF');
    return data;
  } finally {
    clearTimeout(timer);
    jobs.delete(url);
    if (attached) await chrome.debugger.detach({tabId:tab.id}).catch(()=>{});
    // Let only the matching extension document close itself. If the user
    // navigated this tab elsewhere, that page will never receive the message.
    if (tab) await chrome.runtime.sendMessage({type:'finish',url}).catch(()=>{});
  }
}
chrome.runtime.onMessage.addListener((msg,sender,reply)=>{
  if (sender.id!==chrome.runtime.id || sender.frameId!==0 || !sender.tab) return;
  if(sender.url?.startsWith(editorURL+'#')){
    if(msg.type==='draft'){
      reply(drafts.get(sender.url));drafts.delete(sender.url);
    } else if(msg.type==='pdf'){
      printPDF(msg.payload).then(data=>reply({data}),e=>reply({error:e.message}));
      return true;
    }
    return;
  }
  const job=jobs.get(sender.url);
  if (job) {
    if (msg.type==='layout') reply(job.payload);
    if (msg.type==='ready') {
      job.resolve({tabId:sender.tab.id,error:msg.error});
      reply(true);
    }
    return;
  }
  if (!['https://chatgpt.com','https://chat.openai.com'].includes(sender.origin)) return;
  if (!['photo','pdf','edit'].includes(msg.type)) return;
  const task=msg.type==='photo'?photo(msg.url):msg.type==='edit'?edit(msg.payload):printPDF(msg.payload);
  task.then(data=>reply({data}),err=>reply({error:String(err.message||err)}));
  return true;
});


importScripts('update-worker.js');
