'use strict';
chrome.runtime.onMessage.addListener((message,sender,reply)=>{
  if (sender.id===chrome.runtime.id && message.type==='finish' && message.url===location.href) {
    reply(true);
    window.close();
  }
});
(async()=>{
  try {
    const {title,css,tree}=await chrome.runtime.sendMessage({type:'layout'});
    document.title=title;
    const style=document.createElement('style');
    style.textContent=css;
    document.head.append(style);
    document.body.append(build(tree));
    await Promise.all([...document.images].map(img=>img.decode()));
    document.body.getBoundingClientRect();
    await document.fonts.ready;
    await chrome.runtime.sendMessage({type:'ready'});
  } catch(e) {
    await chrome.runtime.sendMessage({type:'ready',error:e.message}).catch(()=>{});
  }
})();
