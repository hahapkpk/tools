'use strict';
const $=id=>document.getElementById(id);
const version=chrome.runtime.getManifest().version;
$('version').textContent='当前版本 v'+version;
let backup='',latest='',pending;
function status(text,bad=false){$('state').textContent=text;$('state').className=bad?'bad':''}
function lock(b){for(const el of document.querySelectorAll('main button'))el.disabled=b;$('rollback').disabled=b||!backup}
async function send(msg){
  const result=await chrome.runtime.sendMessage(msg);
  if(!result?.ok)throw Error(result?.error||'未收到更新程序响应');
  return result;
}
async function check(){
  lock(true);
  $('skip').hidden=$('update').hidden=true;
  try{
    const s=await send({type:'local'});
    if(s.current!==version)throw Error('磁盘版本已变化，请在扩展管理页重新加载。');
    backup=s.backup;
    $('backup').textContent=backup?'可恢复已验签的本地备份 v'+backup:'没有可用的早期版本。';
    $('rollback').textContent=backup?'回滚到 v'+backup:'回滚到上一版';
    status('本机文件校验通过，正在检查 GitHub…');
    const r=await send({type:'refresh'});
    latest=r.latest;
    $('latest').textContent='发布版本 v'+latest;
    $('notes').textContent=r.notes;
    $('skip').hidden=$('update').hidden=!r.available;
    status(r.available?'发现新版本，签名验证通过。':'已是最新版本，签名验证通过。');
  }catch(e){status(e.message,true)}finally{lock(false)}
}
$('check').onclick=check;
$('skip').onclick=async()=>{await chrome.storage.local.set({skipRelease:latest});status('已忽略自动提醒，仍可手动更新。')};
for(const action of ['update','rollback'])$(action).onclick=()=>{
  pending={type:'switch',action,version:action==='update'?latest:backup};
  $('question').textContent='确认'+(action==='update'?'更新':'回滚')+'到 v'+pending.version+'？';
  $('confirm').showModal();
};
$('cancel').onclick=()=>$('confirm').close();
$('yes').onclick=async()=>{
  $('confirm').close();lock(true);status('正在校验和切换文件，请勿关闭此页…');
  try{
    const r=await send(pending);
    status('已切换至 v'+r.current+'，正在重新加载扩展。请刷新对话页。');
  }catch(e){status(e.message,true);lock(false)}
};
check();
