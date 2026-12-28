'use strict';
globalThis.Layout=(()=>{
  const themes={original:'原始风格',business:'商务报告',simple:'极简阅读'};
  const fonts={default:'跟随模板',yahei:'微软雅黑',song:'宋体',kai:'楷体',deng:'等线'};
  const sizes={14:'14 px',15:'15 px',16:'16 px',18:'18 px'};
  const defaults={theme:'original',font:'default',size:'15',numbered:true,docMode:true};
  function family(o){return fonts[o.font] && o.font!=='default'?fonts[o.font]:o.theme==='simple'?'宋体':'微软雅黑'}
  function css(o){
    const n=Object.hasOwn(sizes,o.size)?Number(o.size):15;
    return `
      .paper{font-family:"${family(o)}","Microsoft YaHei",Arial,sans-serif}
      .paper.a4{font-size:${n}px;line-height:${n===15?25:Math.round(n*1.7)}px}
      .paper .body{font-size:${n}px}
      .a4 table{font-size:${n-1}px}
      .paper .manual{break-before:page!important;page-break-before:always!important}
      .paper .allowBreak{break-inside:auto!important}
      .math{white-space:normal;font-family:"Cambria Math",math}
      div.math{margin:12px 0;break-inside:avoid;text-align:center}
      .math math{font-size:1.12em;font-family:"Cambria Math",math}
      ${o.theme==='business'?`
      .paper{color:#192d46}.paper .title{color:#12365a;border-bottom:3px solid #186b87;padding-bottom:10px}
      .paper :is(h1,h2){border-left:4px solid #237a98;padding-left:10px;color:#12365a}
      .paper th{background:#193e60;color:white}.paper tbody tr:nth-child(even){background:#f1f6fa}
      .paper a{color:#12658d}.paper th a{color:white}
      `:o.theme==='simple'?`
      .paper{color:#252525}.paper.a4{line-height:1.88}.paper .title{border:none;font-size:27px}
      .paper h2{margin-top:24px;font-size:20px}
      .paper th,.paper td{border-width:0 0 1px;border-color:#ccc}.paper th{background:#f5f5f5}
      .paper .chart{border:none;border-radius:0;padding:0}.paper a{color:#333}
      `:''}`;
  }
  function select(name,choices,current,change){
    const s=document.createElement('select');
    s.setAttribute('aria-label',name);
    for(const [val,label] of Object.entries(choices))s.add(new Option(label,val));
    s.value=current;
    s.onchange=()=>change(s.value);
    return s;
  }
  function controls(node,o,change){
    for(const [k,name,choices] of [['theme','排版模板',themes],['font','字体',fonts],['size','字号',sizes]]){
      node.append(select(name,choices,o[k],v=>{o[k]=v;change()}));
    }
  }
  function save(o){return chrome.storage.local.set({layout:Object.fromEntries(Object.keys(defaults).map(k=>[k,o[k]]))})}
  function pack(node){
    if(node.nodeType===3)return node.data;
    return [node.localName,Array.from(node.attributes,a=>[a.name,a.value]),Array.from(node.childNodes,pack)];
  }
  const mathTags=new Set('math mrow mi mn mo mtext mspace ms mfrac msqrt mroot mstyle merror mpadded mphantom mfenced menclose msub msup msubsup munder mover munderover mmultiscripts mprescripts none mtable mtr mtd mlabeledtr semantics'.split(' '));
  const mathAttrs=new Set('display displaystyle scriptlevel mathvariant stretchy fence separator symmetric largeop movablelimits accent accentunder linethickness columnalign columnspacing rowspacing rowalign width height depth lspace rspace notation'.split(' '));
  function mathNode(tag){return document.createElementNS('http://www.w3.org/1998/Math/MathML',tag)}
  function copyMath(n){
    if(n.nodeType===3)return document.createTextNode(n.data);
    if(!mathTags.has(n.localName))return null;
    const out=mathNode(n.localName);
    for(const a of n.attributes)if(mathAttrs.has(a.name))out.setAttribute(a.name,a.value);
    for(const child of n.childNodes){const x=copyMath(child);if(x)out.append(x)}
    return out;
  }
  return {defaults,css,controls,save,pack,family,copyMath,mathTags,mathAttrs,mathNode};
})();
