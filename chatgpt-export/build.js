'use strict';
// Build only inert document elements, without parsing HTML supplied by a site.
const allowed=new Set('div section p h1 h2 h3 h4 h5 h6 ul ol li strong em b i u del s mark small blockquote code pre br hr table thead tbody tfoot tr th td caption a sup sub figure figcaption dl dt dd span img'.split(' '));
function build(node) {
  if (typeof node==='string') return document.createTextNode(node);
  const [tag,attrs,children]=node;
  if (Layout.mathTags.has(tag)) {
    const math=Layout.mathNode(tag);
    for (const [key,val] of attrs) if(Layout.mathAttrs.has(key))math.setAttribute(key,val);
    for(const child of children)math.append(build(child));
    return math;
  }
  if (!allowed.has(tag)) throw Error('不支持的排版元素');
  const el=document.createElement(tag);
  for (const [key,value] of attrs) {
    if (['class','start','colspan','rowspan','data-lang','alt'].includes(key)) el.setAttribute(key,value);
    if (key==='href' && tag==='a' && /^(https?:\/\/|mailto:)/i.test(value)) el.href=value;
    if (key==='src' && tag==='img' && /^data:image\/(?:png|jpeg|webp|avif|gif|svg\+xml)[;,]/i.test(value)) el.src=value;
    if (key==='style' && tag==='div') {
      const temp=document.createElement('div');
      temp.style.cssText=value;
      el.style.width=temp.style.width;
      el.style.backgroundColor=temp.style.backgroundColor;
    }
  }
  for (const child of children) el.append(build(child));
  return el;
}
