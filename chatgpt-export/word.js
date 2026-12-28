'use strict';
// Native WordprocessingML. Embedded bitmaps are restricted to figures and charts' source images.
async function makeWord(root,title,opts){
  const D=docx, blocks=[], family=Layout.family(opts), size=Math.round(+opts.size*1.5);
  const business=opts.theme==='business', simple=opts.theme==='simple';
  const ink=business?'193E60':simple?'242424':'202E37',accent=business?'186B87':simple?'383838':'087566';
  const attrs={font:family,color:ink,size};
  const run=(text,style={})=>new D.TextRun({...attrs,...style,text});
  const spacing={before:50,after:90,line:simple?370:305};
  const para=(children,o={})=>new D.Paragraph({spacing,widowControl:true,children,...o});
  const mini={before:0,after:0,line:260};
  const fixed={type:D.WidthType.DXA,size:10206};
  const edge={style:D.BorderStyle.SINGLE,size:4,color:simple?'DADADA':'C8D9DD'};
  const hide={style:D.BorderStyle.NONE,size:0,color:'FFFFFF'};
  const borders=(e)=>({top:e,left:e,right:e,bottom:e,insideHorizontal:e,insideVertical:e});
  let pending=false;
  function math(node){
    if(!node)return [];
    const tag=node.localName, c=[...node.children], child=i=>math(c[i]);
    if(tag==='mfrac')return [new D.MathFraction({numerator:child(0),denominator:child(1)})];
    if(tag==='msqrt'||tag==='mroot')return [new D.MathRadical({children:tag==='msqrt'?c.flatMap(math):child(0),degree:tag==='mroot'?child(1):undefined})];
    if(['msup','msub','msubsup'].includes(tag)){
      const Class=tag==='msup'?D.MathSuperScript:tag==='msub'?D.MathSubScript:D.MathSubSuperScript;
      return [new Class({children:child(0),subScript:child(1),superScript:child(tag==='msubsup'?2:1)})];
    }
    if(tag==='mspace')return [new D.MathRun(' ')];
    if(tag==='mtable'||tag==='mtr')return c.flatMap((x,i)=>[...(i?[new D.MathRun(tag==='mtable'?' ; ':'  ')]:[]),...math(x)]);
    if(['mover','munder','munderover'].includes(tag)){
      const Class=tag==='mover'?D.MathSuperScript:tag==='munder'?D.MathSubScript:D.MathSubSuperScript;
      return [new Class({children:child(0),subScript:child(1),superScript:child(tag==='munderover'?2:1)})];
    }
    return c.length?c.flatMap(math):[new D.MathRun(node.textContent)];
  }
  const pictures=new Map();
  for(const img of root.querySelectorAll('img')){
    await img.decode();
    const w=img.naturalWidth,h=img.naturalHeight;
    const maxW=img.closest('.products')?187:img.closest('.photoRow')?145:img.closest('td,th')?100:658;
    const maxH=img.closest('.products')?130:img.closest('.photoRow')?112:790;
    const k=Math.min(maxW/w,maxH/h,img.matches('.diagram')?Infinity:1);
    const width=Math.max(1,Math.round(w*k)),height=Math.max(1,Math.round(h*k));
    const canvas=document.createElement('canvas');
    canvas.width=width*2;canvas.height=height*2;
    canvas.getContext('2d').drawImage(img,0,0,canvas.width,canvas.height);
    const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/png'));
    pictures.set(img,new D.ImageRun({type:'png',data:new Uint8Array(await blob.arrayBuffer()),
      transformation:{width,height},altText:{title:'图片',name:'图片',description:img.alt||''}}));
    canvas.width=1;
  }
  function inline(n,style={}){
    if(n.nodeType===3){
      const s=n.data.replace(/\r/g,'');
      if(!s)return [];
      return s.split('\n').flatMap((line,i)=>[...(i?[new D.TextRun({break:1})]:[]),...(line?[run(line,style)]:[])]);
    }
    const tag=n.localName;
    if(tag==='br')return [new D.TextRun({break:1})];
    if(tag==='img')return [pictures.get(n)];
    if(tag==='math')return [new D.Math({children:math(n)})];
    if(tag==='b'||tag==='strong')style={...style,bold:true};
    if(tag==='em'||tag==='i')style={...style,italics:true};
    if(tag==='del'||tag==='s')style={...style,strike:true};
    if(tag==='sup'||tag==='sub')style={...style,superScript:tag==='sup',subScript:tag==='sub'};
    if(tag==='code')style={...style,font:'Consolas',size:size-2};
    if(n.matches('.citation'))style={...style,size:17};
    if(tag==='a'&&n.href){
      const children=Array.from(n.childNodes,c=>inline(c,{...style,color:'076685',underline:{type:D.UnderlineType.SINGLE}})).flat();
      return children.length?[new D.ExternalHyperlink({link:n.href,children})]:[];
    }
    const children=[];
    if(n.matches('.citation,.num'))children.push(run(' ',style));
    for(const ch of n.childNodes){
      if(children.length&&ch.nodeType===1&&ch.matches('p,li,div:not(.track)'))children.push(new D.TextRun({break:1}));
      children.push(...inline(ch,style));
    }
    return children;
  }
  function table(rows,widths,visible=true,dense=false){
    return new D.Table({rows,width:fixed,columnWidths:widths,layout:D.TableLayoutType.FIXED,borders:borders(visible?edge:hide),
      margins:{top:dense?20:visible?42:35,bottom:dense?20:visible?42:35,left:85,right:85}});
  }
  function tabular(n){
    const rows=[...n.rows],cols=Math.max(1,...rows.map(r=>[...r.cells].reduce((s,c)=>s+c.colSpan,0)));
    const col=Math.floor(fixed.size/cols);
    return table(rows.map((r,i)=>{
      const head=r.parentElement.localName==='thead'||(!i&&r.querySelector('th')!==null);
      const cells=[...r.cells].map(c=>{
        const bold=head||c.localName==='th',bg=bold?(business?'193E60':simple?'EFEFEF':'E6F3F0'):(business&&i%2===0?'F1F6FA':'FFFFFF');
        return new D.TableCell({columnSpan:c.colSpan,rowSpan:c.rowSpan||1,width:{size:col*c.colSpan,type:D.WidthType.DXA},
          shading:{fill:bg},children:[para(inline(c,{size:Math.max(15,size-(cols>=6?5:3)),bold,color:bold&&business?'FFFFFF':ink}),
          {keepNext:head||i===1,spacing:rows.length>=14?{...mini,line:242}:mini})]});
      });
      return new D.TableRow({children:cells,tableHeader:head,cantSplit:true});
    }),Array(cols).fill(col),true,rows.length>=14);
  }
  function group(n){
    const nodes=[...n.children],widths=n.matches('.photoRow')?[2510,7696]:nodes.map(()=>Math.floor(10206/nodes.length));
    const cells=nodes.map((card,i)=>{
      const lines=[];
      const img=card.querySelector('img');
      if(img)lines.push(para([pictures.get(img)],{alignment:D.AlignmentType.CENTER,spacing:{before:0,after:45},keepNext:true}));
      for(const x of card.querySelectorAll('p,span')){
        if(x.closest('p')!==null&&x.localName!=='p'||x.parentElement.closest('span')||!x.textContent.trim())continue;
        lines.push(para(inline(x,{size:size-2}),{spacing:mini}));
      }
      return new D.TableCell({width:{size:widths[i],type:D.WidthType.DXA},children:lines.length?lines:[para([])]});
    });
    return table([new D.TableRow({children:cells,cantSplit:true})],widths,false);
  }
  function add(children,o={}){
    if(!children.length)return;
    blocks.push(para(children,{...o,pageBreakBefore:pending}));pending=false;
  }
  function block(n){
    if(n.nodeType===3){if(n.data.trim())add(inline(n));return}
    const tag=n.localName;
    if(n.classList.contains('manual'))pending=true;
    if(n.matches('.title'))return add(inline(n,{size:40,bold:true,color:'111111'}),{heading:D.HeadingLevel.TITLE,keepNext:true,spacing:{after:230}});
    if(/^h[1-6]$/.test(tag)){
      const level=Math.max(1,+tag[1]-1);
      return add(inline(n,{size:level===1?31:26,bold:true,color:level===1?ink:accent}),
        {heading:D.HeadingLevel['HEADING_'+level],keepNext:true,spacing:{before:185,after:100}});
    }
    if(n.matches('table,.products,.photoRow')){
      if(pending)add([run(' ',{size:2})],{spacing:{before:0,after:0,line:20},keepNext:true});
      if(n.children.length)blocks.push(tag==='table'?tabular(n):group(n));
      blocks.push(para([],{spacing:{before:0,after:0,line:65}}));
      return;
    }
    if(n.matches('.speaker,.kicker'))return add(inline(n,{size:21,bold:true,color:accent}),{keepNext:true});
    if(n.matches('.pair') && n.children.length===2)return add([...inline(n.firstElementChild),run('    '),...inline(n.lastElementChild)],{keepNext:!!n.nextElementSibling?.matches('.track'),spacing:mini});
    if(n.matches('.track')){
      const bar=n.firstElementChild;if(!bar)return;
      const width=Math.round(10206*parseFloat(bar.style.width)/100);
      const color=bar.style.backgroundColor.match(/\d+/g)?.slice(0,3).map(x=>(+x).toString(16).padStart(2,'0')).join('')||accent;
      const widths=[width,10206-width].filter(x=>x>0);
      const children=widths.map((num,i)=>new D.TableCell({width:{size:num,type:D.WidthType.DXA},shading:{fill:i||!width?'ECEFF1':color},
        children:[para([run(' ',{size:3})],{spacing:{before:0,after:0,line:40}})]}));
      blocks.push(table([new D.TableRow({children})],widths,false));return;
    }
    if(n.matches('img,div.math'))return add(inline(n),{alignment:D.AlignmentType.CENTER});
    if(tag==='li'){
      const ol=n.parentElement;
      const lead=ol.localName==='ol'?(ol.start+[...ol.children].indexOf(n))+'. ':'•  ';
      return add([run(lead),...inline(n)],{indent:{left:350,hanging:280}});
    }
    if(n.matches('p,pre,span,a,strong,em,code,blockquote,dt,dd,.literal')&&!n.querySelector('table,pre pre,h1,h2,h3'))
      return add(inline(n),{keepNext:n.matches('.lead'),...(tag==='pre'?{shading:{fill:'F2F5F7'}}:{})});
    for(const child of n.childNodes)block(child);
  }
  block(root);
  const footer=new D.Footer({children:[para([new D.TextRun({children:[D.PageNumber.CURRENT,' / ',D.PageNumber.TOTAL_PAGES],size:18,color:'637684'})],{alignment:D.AlignmentType.RIGHT})]});
  const file=new D.Document({title,creator:'ChatGPT 对话导出',styles:{default:{document:{run:attrs,paragraph:{spacing}}}},
    sections:[{properties:{page:{size:{width:11906,height:16838},margin:{left:850,right:850,top:850,bottom:850,footer:380,header:380}}},
      footers:opts.numbered?{default:footer}:{},children:blocks}]});
  return D.Packer.toBlob(file);
}
