'use strict';
const $=id=>document.getElementById(id);
const statusText=(text,error=false)=>{$('state').textContent=text;$('state').classList.toggle('error',error)};
function download(url,ext){
  const a=document.createElement('a');
  a.href=url;a.download=($('title').value.trim()||'对话记录').replace(/[<>:"/\\|?*\x00-\x1f]/g,'_')+'.'+ext;
  document.body.append(a);a.click();a.remove();
}
async function start(){
  const job=await chrome.runtime.sendMessage({type:'draft'});
  if(!job)throw Error('本次预览已失效，请从对话页重新打开。');
  const {prefs}=job, root=build(job.tree);
  const list=[], history=[];
  $('title').value=job.title;
  $('mode').textContent=prefs.docMode?'文档模式':'对话模式';
  $('numbered').checked=prefs.numbered;
  let latest=0,timer,running=false,url='',busyWord=false;
  const types={'img':'图片','table':'表格','pre':'代码','li':'列表项','hr':'分隔线'};
  const candidates=root.querySelectorAll('.body :is(h1,h2,h3,h4,h5,h6,p,pre,li,table,img,hr,div.math,.chart,.products,.photoRow,.literal,.pair),.body.literal');
  for(const n of candidates){
    if(n.parentElement.closest('table,pre,div.math') && !n.matches('img'))continue;
    if(n.matches('li')&&n.querySelector('p'))continue;
    const kind=types[n.localName]||(/^h\d$/.test(n.localName)?'标题':n.matches('.chart,.products,.photoRow')?'图组':n.matches('.math')?'公式':'段落');
    const text=(n.alt||n.textContent||kind).replace(/\s+/g,' ').trim();
    list.push({node:n,kind,text,removed:false,cut:false});
  }
  // Include plain text containers used in user messages and custom cards.
  const indexed=new Set(list.map(v=>v.node));
  for(const n of root.querySelectorAll('.body,.body div,.body span')){
    if(n.closest('p,li,table,pre,h1,h2,h3,h4,h5,h6,.literal,.math,.citation,.pair')||indexed.has(n))continue;
    if(!n.children.length && n.textContent.trim())list.push({node:n,kind:'文字',text:n.textContent,cut:false,removed:false});
  }
  list.sort((a,b)=>a.node.compareDocumentPosition(b.node)&4?-1:1);
  const index=new Map(list.map((v,i)=>[v.node,i]));
  function snapshot(){
    const copy=root.cloneNode(true);
    const orig=root.querySelectorAll('*'), nodes=copy.querySelectorAll('*');
    nodes.forEach((n,i)=>{
      const item=list[index.get(orig[i])]; if(!item)return;
      if(item.removed){n.remove();return}
      if(item.cut){
        const target=n.closest('.products,.photoRow,.pair,table')||n;
        target.classList.add('manual');
        for(let p=target.parentElement;p&&p!==copy;p=p.parentElement)p.classList.add('allowBreak');
      }
    });
    for(const el of [...copy.querySelectorAll('.msg,.products>div,.photoRow,.pair,.body p,.chart')].reverse()){
      const body=el.matches('.msg')?el.querySelector('.body'):el;
      if(!body||(!body.textContent.trim()&&!body.querySelector('img,math,table')))el.remove();
    }
    for(const row of copy.querySelectorAll('.photoRow')){
      if(!row.querySelector('img'))row.classList.remove('photoRow');
    }
    const title=$('title').value.trim()||'对话记录';
    copy.querySelector('.title').textContent=title;
    document.title=title+' · 预览与编辑';
    return {root:copy,title,css:job.css+Layout.css(prefs)+(prefs.numbered?job.footer:'')};
  }
  function schedule(){
    latest++;clearTimeout(timer);$('pdf').disabled=$('open').disabled=true;
    statusText('正在更新预览…');timer=setTimeout(render,320);
  }
  async function render(){
    if(running)return;
    running=true;
    const version=latest;
    try{
      const {root,title,css}=snapshot();
      const result=await chrome.runtime.sendMessage({type:'pdf',payload:{tree:Layout.pack(root),title,css}});
      if(version!==latest)return;
      if(!result?.data)throw Error(result?.error||'预览失败');
      const binary=atob(result.data), bytes=new Uint8Array(binary.length);
      for(let i=0;i<bytes.length;i++)bytes[i]=binary.charCodeAt(i);
      const previous=url;
      url=URL.createObjectURL(new Blob([bytes],{type:'application/pdf'}));
      $('view').src=url+'#view=FitH&navpanes=0';
      if(previous)setTimeout(()=>URL.revokeObjectURL(previous),2500);
      $('pdf').disabled=$('open').disabled=false;
      statusText('预览已同步'+(job.warn||''));
    }catch(e){statusText(e.message,true)}
    finally{running=false;if(version!==latest){clearTimeout(timer);timer=setTimeout(render,100)}}
  }
  function change(item,key){
    history.push([[item,key,item[key]]]);item[key]=!item[key];refresh();schedule();
  }
  function refresh(){
    const q=$('search').value.trim().toLowerCase();
    for(const item of list){
      const {row,cut,removed}=item;
      row.style.display=(item.kind+item.text).toLowerCase().includes(q)?'':'none';
      row.className='row'+(removed?' deleted':cut?' split':'');
      item.split.textContent=cut?'取消分页':'在此前分页';
      item.split.title='在此项前另起一页';
      item.split.hidden=!!item.node.parentElement.closest('.products,.photoRow,.pair,table')||item.node.matches('span');
      item.split.disabled=removed;
      item.del.textContent=removed?'恢复':'移除';
    }
    $('undo').disabled=!history.length;
    $('reset').disabled=!list.some(i=>i.removed||i.cut);
    $('summary').textContent='已移除 '+list.filter(i=>i.removed).length+' 项　·　手动分页 '+list.filter(i=>i.cut&&!i.removed).length+' 处';
  }
  list.forEach((item,i)=>{
    const row=item.row=document.createElement('div'),desc=document.createElement('div'),tag=document.createElement('small');
    tag.textContent=(i+1)+' · '+item.kind;desc.className='desc';desc.title=item.text.slice(0,450);
    desc.append(tag,item.text.slice(0,120));
    if(item.node.matches('img'))row.append(item.node.cloneNode());
    item.split=document.createElement('button');item.split.className='cut';
    item.split.onclick=()=>change(item,'cut');
    item.del=document.createElement('button');item.del.onclick=()=>change(item,'removed');
    row.append(desc,item.split,item.del);$('items').append(row);
  });
  $('search').oninput=refresh;
  $('undo').onclick=()=>{for(const [v,k,b] of history.pop())v[k]=b;refresh();schedule()};
  $('reset').onclick=()=>{
    const changes=[];
    for(const item of list)for(const key of ['cut','removed'])if(item[key]){changes.push([item,key,true]);item[key]=false}
    history.push(changes);refresh();schedule();
  };
  $('pdf').onclick=()=>download(url,'pdf');
  $('open').onclick=()=>window.open(url,'_blank','noopener');
  $('word').disabled=false;
  $('word').onclick=async()=>{
    if(busyWord)return;
    busyWord=$('word').disabled=true;
    statusText('正在生成可编辑文档…');
    try{
      const {root,title}=snapshot();
      const blob=await makeWord(root,title,{...prefs});
      const src=URL.createObjectURL(blob);download(src,'docx');setTimeout(()=>URL.revokeObjectURL(src),60000);
      statusText('已生成 Word 文档');
    } catch(e){statusText('Word 导出失败 · '+e.message,true);console.error(e)}
    finally{busyWord=$('word').disabled=false}
  };
  $('title').oninput=schedule;
  const update=()=>{prefs.numbered=$('numbered').checked;Layout.save(prefs);schedule()};
  $('numbered').onchange=update;
  Layout.controls($('prefs'),prefs,update);
  refresh();
  if(job.word)await $('word').onclick();
  render();
}
start().catch(e=>statusText(e.message,true));
