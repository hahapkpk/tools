// Read only the citation component's own rendered children. No network or extension APIs.
(()=>{
'use strict';
function sources(b) {
  const expected=1+Number(b.textContent.match(/\+\s*(\d+)\s*$/)?.[1]||0);
  const key=Object.keys(b).find(k=>k.startsWith('__reactFiber$'));
  let best=[];
  for(let f=b[key],i=0;f&&i<36;f=f.return,i++){
    const props=f.memoizedProps?.__dilHostElement?.props;
    if(!props) continue;
    if(!props.ariaLabel && !Array.isArray(props.children))continue;
    const seen=new Set(), urls=new Set();
    function visit(x) {
      if(!x || typeof x!=='object' || seen.has(x)||seen.size>1600)return;
      seen.add(x);
      if(Array.isArray(x)){x.forEach(visit);return;}
      if(typeof x.onVisibleKey==='string' && /^cite:https?:\/\//i.test(x.onVisibleKey))urls.add(x.onVisibleKey.slice(5));
      for(const k of ['props','children','__dilHostElement'])visit(x[k]);
    }
    visit(props);
    if(urls.size===expected)return [...urls];
    if(urls.size>best.length && urls.size<expected)best=[...urls];
  }
  return best;
}
document.addEventListener('gpt-export-read-citations',e=>{
  const b=e.target;
  if (!b.matches?.('[data-d-component="popover-trigger"][role="button"]') ||
      !b.querySelector('[data-d-component="badge"]')) return;
  try {
    const urls=sources(b);
    b.dispatchEvent(new CustomEvent('gpt-export-citations',{detail:JSON.stringify(urls)}));
  } catch {} // Unknown ChatGPT layout: preserve the existing label.
},true);
})();
