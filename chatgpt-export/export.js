// ChatGPT 对话导出 · Chrome MV3 · MIT
(() => {
  'use strict';
  if (window.top !== window || document.getElementById('gpt-export-local')) return;
  const all = (root, selector) => Array.from(root.querySelectorAll(selector));
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
  function el(tag, text, cls) {
    const e = document.createElement(tag);
    if (text != null) e.textContent = text;
    if (cls) e.className = cls;
    return e;
  }
  const roleName = r => r === 'user' ? '我' : 'ChatGPT';
  function defaultTitle(docMode) {
    const title=document.title.replace(/^ChatGPT\s*[-–—|:：]\s*|\s*[-–—|]\s*ChatGPT$/gi, '').trim().slice(0,150);
    if (!docMode) return title || '对话记录';
    return title.replace(/ChatGPT/ig,'').replace(/^[\s|—–:：-]+|[\s|—–:：-]+$/g,'') || '未命名文档';
  }
  const pad = n => String(n).padStart(2, '0');
  const safeFile = s => s.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').slice(0, 90).trim().replace(/[. ]+$/, '') || '对话记录';
  const clean = s => s.replace(/\u200b/g, '').replace(/\u00a0/g, ' ');
  const tick = String.fromCharCode(96);
  function link(raw) {
    if (!raw) return '';
    try {
      const u = new URL(raw, location.href);
      return /^(https?:|mailto:)$/.test(u.protocol) ? u.href : '';
    } catch { return ''; }
  }

  // The detached tree carries only text, safe formatting, and references to
  // images already present in the page. Never copy the site's HTML or handlers.
  const media = new WeakMap();
  function picture(source, alt) {
    const out = el('img');
    out.alt = alt || '图片';
    media.set(out, source);
    return out;
  }
  const ignore = 'script,style,noscript,template,iframe,form,textarea,select,nav,footer,[hidden],[aria-hidden="true"],.sr-only,.turn-action-controls,[data-code-block-controls],[data-history-section],[data-turn-recap],[data-testid="copy-turn-action-button"],[data-testid="good-response-turn-action-button"]';
  function citation(n) {
    let urls=[];
    const read=e=>{
      try {
        const items=JSON.parse(e.detail);
        if(Array.isArray(items)) urls=items.slice(0,50);
      } catch {}
    };
    n.addEventListener('gpt-export-citations',read);
    try { n.dispatchEvent(new Event('gpt-export-read-citations')); }
    finally { n.removeEventListener('gpt-export-citations',read); }
    if (!urls.length) urls=all(n,'a[href]').map(a=>a.href);
    const links=new Set();
    for(const raw of urls){
      if(typeof raw!=='string'||!/^https?:\/\//i.test(raw))continue;
      try{
        const u=new URL(raw);
        if(!u.username&&!u.password)links.add(u.href);
      }catch{}
    }
    const label=n.textContent.trim();
    const count=1+Number(label.match(/\+\s*(\d+)\s*$/)?.[1]||0);
    if (!links.size || links.size>count) return el('span',label,'citation');
    const group=el('span',null,'citation');
    const hosts=[...links].map(url=>new URL(url).hostname.replace(/^www\./,''));
    if (links.size>2) group.classList.add('multi');
    let i=0;
    for (const url of links){
      if (i++) group.append(' ');
      const host=new URL(url).hostname.replace(/^www\./,'');
      const same=hosts.filter(h=>h===host).length;
      const number=hosts.slice(0,i).filter(h=>h===host).length;
      const a=el('a',same>1 ? host+' '+number : host);
      a.href=url;
      group.append(a);
    }
    if (links.size<count) group.append(' +'+(count-links.size));
    return group;
  }
  function mathBox(tex,display,source){
    const box=el(display?'div':'span',null,'math');
    if(!source && tex && tex.length<16000){
      try{
        const holder=el('span');
        katex.render(tex,holder,{displayMode:display,output:'mathml',strict:'ignore',
          trust:false,throwOnError:true,maxExpand:500,maxSize:30});
        source=holder.querySelector('math');
      }catch{}
    }
    if(!source)return null;
    const formula=Layout.copyMath(source);
    const delim=display?'$$':'$';
    if(tex)box.dataset.tex=delim+tex+delim;
    formula.setAttribute('display',display?'block':'inline');
    box.append(formula);
    return box;
  }
  function convertText(n){
    const s=clean(n.data);
    if(!n.parentElement?.closest('[data-user-message-bubble],[data-message-author-role="user"],[data-turn="user"],pre,code,kbd,textarea,a,math') &&
        /\\\(|\\\[|\$\$/.test(s)){
      const result=document.createDocumentFragment();
      let pos=0;
      for(const m of s.matchAll(/\\\(([\s\S]+?)\\\)|\\\[([\s\S]+?)\\\]|\$\$([\s\S]+?)\$\$/g)){
        const box=mathBox(m[1]||m[2]||m[3],!m[1]);
        if(!box)continue;
        result.append(s.slice(pos,m.index),box);
        pos=m.index+m[0].length;
      }
      if(pos){result.append(s.slice(pos));return result}
    }
    return document.createTextNode(s);
  }
  function convert(n) {
    if (n.nodeType === 3) return convertText(n);
    if (n.nodeType !== 1 || n.matches(ignore)) return null;
    const tag = n.localName;
    if (n.matches('.katex,.katex-display,math,[data-tex],[data-latex]')) {
      const tex=n.querySelector('annotation[encoding="application/x-tex"]')?.textContent ||
        n.getAttribute('data-tex') || n.getAttribute('data-latex');
      const display=n.matches('.katex-display,[display="block"],[data-display="block"]');
      const box=mathBox(tex,display,n.matches('math')?n:n.querySelector('math'));
      if(box)return box;
      return el(display?'div':'span',n.querySelector('.katex-html')?.textContent||tex||n.textContent,'math');
    }
    // Some charts use empty CSS boxes, without SVG or a canvas.
    if (n.matches('[data-d-component="box"][data-d-has-height]') && n.childElementCount===1) {
      const fill=n.firstElementChild;
      const width=fill.style.width;
      if (fill.matches('[data-d-has-width]:empty') && width.endsWith('%') &&
          parseFloat(width)>=0 && parseFloat(width)<=100 && !n.textContent.trim()) {
        const track=el('div',null,'track'), bar=el('div');
        const color=getComputedStyle(fill).backgroundColor;
        if (color && color!=='rgba(0, 0, 0, 0)') {
          bar.style.backgroundColor=color;
          bar.style.width=width;
          track.append(bar);
          return track;
        }
      }
    }
    if (tag === 'svg') {
      if ((n.viewBox?.baseVal.width || n.clientWidth) < 80 && n.clientWidth < 80) return null;
      return picture(n, n.querySelector('title')?.textContent || '图表');
    }
    if (tag === 'img') {
      if (n.closest('[data-d-component="favicon"]') || n.matches('[role="presentation"],[data-testid*="avatar"]') || (n.width && n.width <= 24 && n.height <= 24)) return null;
      return picture(n, n.alt);
    }
    if (tag === 'canvas') return picture(n, '画布');
    if (n.matches('[data-d-component="popover-trigger"][role="button"]') &&
        n.querySelector('[data-d-component="badge"]')) return citation(n);
    if (tag === 'button' || n.matches('[role="button"]')) {
      const img = n.querySelector('img:not([role="presentation"])');
      if (img && (img.naturalWidth > 60 || img.alt)) return convert(img);
      if (n.matches('[role="checkbox"],[data-d-component="checkbox"]')) return el('span', n.getAttribute('aria-checked') === 'true' ? '☑ ' : '☐ ');
      if (n.matches('[data-d-component="pressable"],[data-testid*="citation"]')) return el('span', n.textContent);
      if (!n.querySelector('p,pre,table')) return null;
    }
    if (tag === 'input') return n.type === 'checkbox' ? el('span', n.checked ? '☑ ' : '☐ ') : null;
    if (tag === 'pre' || n.hasAttribute('data-code-block')) {
      const src = n.querySelector('[data-code-block-source]') || n;
      const code = src.querySelector('code') || src;
      const lang = n.dataset.language || code.className?.toString().match(/(?:lang(?:uage)?-)([\w.+#-]+)/)?.[1] || '';
      const pre = el('pre');
      pre.dataset.lang = lang.replace(/[^\w.+#-]/g,'').slice(0,32);
      const lines = all(code, '.cm-line,.view-line');
      const copy = code.cloneNode(true);
      all(copy,'button,[role="button"],[data-code-block-controls],.sr-only').forEach(e => e.remove());
      all(copy,'br').forEach(e => e.replaceWith('\n'));
      pre.append(el('code', lines.length ? lines.map(l => l.textContent).join('\n') : copy.textContent));
      return pre;
    }
    if (n.matches('[data-d-component="divider"]')) return el('hr');
    const allowed = /^(div|section|p|h[1-6]|ul|ol|li|strong|em|b|i|u|del|s|mark|small|blockquote|code|br|hr|table|thead|tbody|tfoot|tr|th|td|caption|a|sup|sub|figure|figcaption|dl|dt|dd)$/;
    const out = el(allowed.test(tag) ? tag : 'span');
    if (tag === 'a' && link(n.getAttribute('href'))) out.href = link(n.getAttribute('href'));
    if (tag === 'ol') out.start = n.start;
    if (/^(td|th)$/.test(tag)) {
      out.colSpan = n.colSpan;
      out.rowSpan = n.rowSpan;
    }
    if (n.classList.contains('whitespace-pre-wrap')) out.className = 'literal';
    for (const child of n.childNodes) {
      const part = convert(child);
      if (part) out.append(part);
    }
    if (n.matches('[data-d-component="card"]') && out.querySelector('.track'))
      out.classList.add('chart');
    if (!out.hasChildNodes() && !/^(hr|br|td|th)$/.test(tag)) return null;
    return out;
  }

  const modern = '[data-user-message-bubble],[data-response-body]';
  const legacy = '[data-message-author-role="user"],[data-message-author-role="assistant"]';
  function collect(cache) {
    const result = [];
    const roots = all(document,'main').filter(m => !m.parentElement.closest('main') && m.getClientRects().length && m.offsetWidth);
    const scope = roots.find(m => m.querySelector(modern + ',' + legacy + ',[data-final-response]')) || roots[0] || document.body;
    const selector = modern + ',[data-final-response],' + legacy + ',[data-turn="user"],[data-turn="assistant"]';
    const counts = new Map();
    for (const n of all(scope,selector)) {
      if (n.closest('[hidden],[inert],nav,aside,[data-history-section],[data-turn-recap],[aria-hidden="true"]') || !n.getClientRects().length) continue;
      if (n.matches('[data-turn],[data-final-response]') && !n.matches(modern) && n.querySelector(modern + ',' + legacy + ',[data-final-response]')) continue;
      if (n.matches(legacy) && n.querySelector(modern + ',[data-final-response]')) continue;
      if (n.parentElement.closest(modern)) continue;
      const role = n.matches('[data-user-message-bubble]') ? 'user' : n.dataset.messageAuthorRole || n.dataset.turn || 'assistant';
      // Skip rebuilding unchanged messages as the viewport moves.
      const turn = n.closest('[data-turn-key],[data-message-id],[data-testid^="conversation-turn-"],[data-turn-id]');
      const id = turn?.dataset.turnKey || turn?.dataset.messageId || turn?.dataset.turnId || turn?.dataset.testid || n.closest('[data-virtualized-turn]')?.querySelector('[data-turn-key]')?.dataset.turnKey;
      const key = role + ':' + (id || n.textContent);
      const index = counts.get(key) || 0;
      counts.set(key,index+1);
      const unique = key + ':' + index;
      const old = cache?.get(n);
      const signature = cache && [n.textContent.length,n.childElementCount,n.offsetHeight,all(n,'img,svg,canvas').length].join('/');
      if (old && old.item.key === unique && old.signature === signature) {
        result.push(old.item);
        continue;
      }
      const body = el('div',null,'body');
      const rich = all(n,'.markdown,.prose').filter(m => !m.parentElement.closest('.markdown,.prose') && !m.closest('[data-history-section]'));
      const parts = role === 'assistant' && rich.length && !all(n,'img,pre,table').some(e=>!e.closest('.markdown,.prose')) ? rich : [n];
      for (const p of parts) {
        const piece = convert(p);
        if (piece) body.append(piece);
      }
      if (role === 'user' && !body.querySelector('p,pre')) body.classList.add('literal');
      const text = body.textContent.trim();
      if (!text && !body.querySelector('img')) continue;
      const item = {key:unique,role,body,preview:text.replace(/\s+/g,' ').slice(0,100) || '[图片]',node:n};
      cache?.set(n,{item,signature});
      result.push(item);
    }
    return result;
  }

  // Read mounted turns in overlapping viewports. No private conversation API.
  async function scan() {
    const first = collect()[0]?.node;
    if (!first) throw Error('没有找到消息，请先打开一段对话。');
    let sc = first.parentElement;
    while (sc && sc !== document.body && !(sc.scrollHeight > sc.clientHeight + 4 && /auto|scroll|overlay/.test(getComputedStyle(sc).overflowY))) sc = sc.parentElement;
    if (!sc || sc === document.body) sc = document.scrollingElement;
    const start = sc.scrollTop, path = location.pathname;
    const found = new Map(), cache = new WeakMap();
    const jump = y => sc.scrollTo({top:y,behavior:'instant'});
    const check = () => {
      if (cancel || location.pathname !== path || !sc.isConnected) throw Error('收集已停止，请重新打开面板。');
    };
    try {
      for (let i=0;i<12;i++) {
        check(); jump(0); await wait(280); check();
        if (sc.scrollTop < 3) break;
      }
      let end = 0;
      for (let i=0;i<1500;i++) {
        check();
        const batch = collect(cache);
        for (const m of batch) found.set(m.key,m);
        status.textContent = '正在滚动收集 · ' + found.size + ' 条';
        if (sc.scrollTop + sc.clientHeight >= sc.scrollHeight - 4) {
          if (++end >= 3) return [...found.values()];
          await wait(320);
        } else {
          end = 0;
          jump(sc.scrollTop + Math.max(120,sc.clientHeight * .85));
          await wait(115);
        }
      }
      throw Error('对话太长，未能收集到末尾。请分段导出。');
    } finally { if (location.pathname === path && sc.isConnected) jump(start); }
  }

  function markdown(messages, name, docMode) {
    const headingOffset=docMode ? Number(messages.some(m=>m.body.querySelector('h1'))) : 2;
    const refs = [];
    const escape = s => s.replace(/([\\`*_[\]<>~])/g,'\\$1').replace(/^(\s*)([#>+-]|\d+\.)(?=\s)/gm,'$1\\$2');
    const fence = (s,min) => tick.repeat(Math.max(min,...Array.from(s.matchAll(/`+/g),m=>m[0].length+1)));
    const block = s => '\n\n' + s + '\n\n';
    function md(n, depth=0) {
      if (n.nodeType === 3) return escape(n.data).replace(/\n/g,'  \n');
      const tag = n.localName;
      const children = () => Array.from(n.childNodes,c=>md(c,depth)).join('');
      if (tag === 'pre') {
        const code = n.textContent, marker = fence(code,3);
        return block(marker + n.dataset.lang + '\n' + code + (code.endsWith('\n') ? '' : '\n') + marker);
      }
      if (tag === 'code') {
        const s = n.textContent, mark = fence(s,1), sp = /^`|`$/.test(s) ? ' ' : '';
        return mark+sp+s+sp+mark;
      }
      if (n.className === 'math') return tag === 'div' ? block(n.dataset.tex||n.textContent) : n.dataset.tex||n.textContent;
      if (tag === 'img') {
        if (!n.src) return escape('['+n.alt+']');
        const id = 'figure-'+(refs.length+1);
        refs.push('['+id+']: '+n.src);
        return block('!['+escape(n.alt)+']['+id+']');
      }
      if (tag === 'table') {
        const rows = Array.from(n.rows,r=>Array.from(r.cells,c=>md(c).trim().replace(/\n+/g,'<br>').replace(/\|/g,'\\|')));
        if (!rows.length) return '';
        const cols = Math.max(...rows.map(r=>r.length));
        if (!n.rows[0].querySelector('th')) rows.unshift(Array(cols).fill(''));
        rows.splice(1,0,Array(cols).fill('---'));
        return block(rows.map(r=>'| '+Array.from({length:cols},(_,i)=>r[i]||'').join(' | ')+' |').join('\n'));
      }
      if (tag === 'ul' || tag === 'ol') {
        const list = Array.from(n.children,(li,i)=>{
          const mark = tag === 'ol' ? (n.start+i)+'. ' : '- ';
          return mark + md(li,depth+1).trim().replace(/\n{2,}/g,'\n').replace(/\n/g,'\n'+' '.repeat(mark.length));
        }).join('\n');
        return depth ? '\n'+list+'\n' : block(list);
      }
      const s = children();
      if (/^h[1-6]$/.test(tag)) return block('#'.repeat(Math.max(2,Math.min(6,headingOffset+Number(tag[1]))))+' '+s.trim());
      switch(tag) {
        case 'a': return n.href ? '['+(s||escape(n.href))+'](<'+n.href+'>)' : s;
        case 'strong': case 'b': return '**'+s+'**';
        case 'em': case 'i': return '*'+s+'*';
        case 'del': case 's': return '~~'+s+'~~';
        case 'hr': return block('---');
        case 'br': return '  \n';
        case 'blockquote': return block(s.trim().replace(/^/gm,'> '));
        case 'p': case 'div': case 'section': case 'figure': case 'figcaption': case 'dt': case 'dd': return s.trim() ? block(s.trim()) : '';
        default: return s;
      }
    }
    // Collapse structural whitespace only outside fenced blocks.
    function compact(s) {
      let mark = '';
      return s.split('\n').filter((line,i,arr)=>{
        if (mark) { if (line.trim() === mark) mark=''; return true; }
        mark = line.trim().match(/^`{3,}/)?.[0] || '';
        return line.trim() || !i || arr[i-1].trim();
      }).join('\n').trim();
    }
    const parts = messages.map(m=>(docMode ? '' : '## '+roleName(m.role)+'\n\n')+compact(md(m.body)));
    return '# '+escape(name)+'\n\n'+parts.concat(refs).join('\n\n')+'\n';
  }

  function decode(url) {
    return new Promise((resolve,reject)=>{
      const img = new Image();
      const timer = setTimeout(()=>reject(Error('图片加载超时')),15000);
      img.onload = () => { clearTimeout(timer); resolve(img); };
      img.onerror = () => { clearTimeout(timer); reject(Error('浏览器无法渲染图片')); };
      img.src = url;
    });
  }
  const svgUrl = xml => 'data:image/svg+xml;charset=utf-8,'+encodeURIComponent(xml);
  const serialize = e => new XMLSerializer().serializeToString(e);
  // SVG images with percentage dimensions often report a tiny 300x150
  // fallback viewport. Keep their vectors in an image context until painting.
  async function snapshot(src, target, markdownOnly) {
    let vector = src.localName === 'svg' || /^data:image\/svg\+xml[;,]/i.test(src.currentSrc || src.src || '');
    let w = src.naturalWidth || src.width, h = src.naturalHeight || src.height;
    if (src.localName === 'svg') {
      const svg = src.cloneNode(true);
      all(svg,'script,style,iframe,object,embed,link,animate,set,animateTransform,image,use').forEach(e=>e.remove());
      for (const e of [svg,...all(svg,'*')]) {
        for (const a of Array.from(e.attributes)) {
          if (/^on|href|src/i.test(a.name) || /url\(\s*['"]?(?!#)/i.test(a.value)) e.removeAttribute(a.name);
        }
      }
      const box = src.viewBox?.baseVal;
      const sw = box?.width || src.clientWidth || 600, sh = box?.height || src.clientHeight || 360;
      if (!box?.width) svg.setAttribute('viewBox','0 0 '+sw+' '+sh);
      const ratio = Math.min(2400/sw,3000/sh);
      w = Math.max(1,Math.round(sw*ratio));
      h = Math.max(1,Math.round(sh*ratio));
      svg.setAttribute('width',w); svg.setAttribute('height',h);
      src = await decode(svgUrl(serialize(svg)));
    } else if (src.localName === 'img' && !src.naturalWidth) {
      if (!src.complete) await Promise.race([src.decode(),wait(1800)]);
      w = src.naturalWidth; h = src.naturalHeight;
    }
    if (!w || !h) throw Error('无图像');
    if (vector) {
      target.className = 'diagram';
      if (!markdownOnly) return src.currentSrc || src.src;
    }
    const scale = Math.min(vector ? Infinity : 1,2400/w,3000/h);
    const c = el('canvas');
    c.width = Math.max(1,Math.round(w*scale)); c.height = Math.max(1,Math.round(h*scale));
    const ctx = c.getContext('2d');
    ctx.fillStyle = 'white'; ctx.fillRect(0,0,c.width,c.height);
    ctx.drawImage(src,0,0,c.width,c.height);
    const data=c.toDataURL('image/png');
    c.width=1;
    return data;
  }
  // Retry only the original OpenAI image host. Never forward cookies or page headers.
  function remotePhoto(src) {
    if (src?.localName!=='img') return null;
    try {
      const url=new URL(src.currentSrc || src.src);
      if (url.origin==='https://images.openai.com' && !url.username && !url.password)
        return url.href;
    } catch {}
    return null;
  }
  async function photoData(url) {
    const {data,error}=await chrome.runtime.sendMessage({type:'photo',url});
    if (error) throw Error(error);
    await decode(data);
    return data;
  }
  async function prepare(items,markdownOnly=false,printing=false) {
    const photos=new Map();
    let missing = 0;
    const out = [];
    for (const m of items) {
      const body = m.body.cloneNode(true);
      if (!markdownOnly) {
        for (const group of all(body,'div')) {
          const cards = [...group.children];
          if (cards.length >= 2 && cards.length <= 4 &&
              cards.every(card => card.matches('div') && card.querySelectorAll('img').length === 1 &&
                card.querySelector('p') && !card.querySelector('table,pre') && card.textContent.length < 180))
            group.classList.add('products');
        }
      }
      const originals = all(m.body,'img');
      const images=all(body,'img');
      for (let offset=0;offset<images.length;offset+=4) {
        await Promise.all(images.slice(offset,offset+4).map(async (img,i)=>{
          const source = media.get(originals[offset+i]);
          try { img.src = await snapshot(source,img,markdownOnly); }
          catch {
            const url=remotePhoto(source);
            if (url) {
              try {
                if (!photos.has(url)) photos.set(url,photoData(url));
                img.src=await photos.get(url);
                return;
              } catch {
                if (printing && source.naturalWidth) {
                  try { img.src=url; await img.decode(); return; } catch {}
                }
              }
            }
            missing++;
            const card=img.parentElement?.parentElement?.parentElement;
            if (!markdownOnly && (img.closest('.products') ||
                (card?.matches('div') && card.children.length===2 && card.lastElementChild.matches('div') &&
                !card.lastElementChild.contains(img) && card.lastElementChild.querySelector('p strong') &&
                card.textContent.length<200))) img.remove();
            else img.replaceWith(el('span',markdownOnly ? '〔'+img.alt+' · 图片未能嵌入〕' : '〔图片未嵌入〕','fallback'));
          }
        }));
      }
      out.push({role:m.role,body});
    }
    return {out,missing};
  }

  const W = 808, pageLimit = 1006;
  const sheetCSS = `
    *{box-sizing:border-box}
    html,body{padding:0;margin:0;background:white;color-scheme:light}
    .paper{width:808px;padding:42px 46px;color:#202e37;background:white;font:17px/1.72 "Segoe UI","Microsoft YaHei",Arial,sans-serif;overflow-wrap:anywhere}
    .kicker{font-size:13px;font-weight:700;letter-spacing:2px;color:#087869}
    .title{font-size:30px;line-height:1.4;font-weight:700;margin:8px 0 26px;letter-spacing:-.4px}
    .document .title{margin:0 0 20px;padding-bottom:15px;border-bottom:1px solid #d8e3e3;break-after:avoid}
    .document>.body+.body{margin-top:16px}
    .msg{border-top:1px solid #d8e3e3;padding:21px 0 18px}
    .speaker{color:#087869;font-size:15px;font-weight:bold;line-height:24px;margin-bottom:10px;break-after:avoid}
    .num{display:inline-block;background:#e0f5ef;border-radius:6px;padding:0 8px;margin-right:10px;font-size:13px;vertical-align:1px}
    .user .num{background:#e6edfc}
    .user .speaker{color:#345290}
    .user .body{background:#f3f6fc;border-radius:12px;padding:14px 18px}
    h1,h2,h3,h4,h5,h6{margin:18px 0 10px;line-height:1.45;break-after:avoid}
    h1{font-size:24px}h2{font-size:22px}h3{font-size:20px}h4,h5,h6{font-size:18px}
    p,ul,ol,blockquote,figure,dl{margin:10px 0}li>p{margin:4px 0}ul,ol{padding-left:1.65em}
    a{color:#036c88;text-decoration:underline}
    blockquote{border-left:4px solid #80beb4;padding:3px 14px;color:#445861}
    pre,code{font:15px/1.6 Consolas,"Microsoft YaHei",monospace}
    code{background:#edf2f4;border-radius:4px;padding:2px 4px;white-space:pre-wrap}
    pre{background:#f1f5f8;border:1px solid #dde6eb;border-radius:10px;margin:14px 0;padding:16px;white-space:pre-wrap;tab-size:4;overflow-wrap:anywhere}
    pre code{padding:0;background:none}
    pre[data-lang]:not([data-lang=""])::before{content:attr(data-lang);display:block;font:600 12px/22px "Segoe UI",sans-serif;color:#546b78;margin-bottom:6px}
    .literal,.math{white-space:pre-wrap}
    .math{font-family:"Cambria Math",serif}
    table{border-collapse:collapse;width:100%;table-layout:fixed;font-size:15px;line-height:1.55;margin:15px 0}
    th,td{border:1px solid #cad9de;padding:8px 10px;text-align:left;vertical-align:top;overflow-wrap:anywhere}
    th{background:#e9f4f1}td>p,th>p{margin:0}tr,img{break-inside:avoid}
    img{display:block;max-width:100%;max-height:820px;object-fit:contain;margin:12px auto}
    img.diagram{width:100%;height:auto}
    .fallback{color:#865811;font-size:14px}hr{border:0;border-top:1px solid #d8e3e3}
    .paper{font-family:"Microsoft YaHei","PingFang SC","Noto Sans CJK SC",Arial,"Segoe UI Emoji",sans-serif;font-kerning:none}
    .a4{width:680px;padding:0;font-size:15px;line-height:25px;display:flow-root}
    .title{letter-spacing:normal}
    .a4 h1,.a4 h2{line-height:33px}
    .a4 h3,.a4 h4,.a4 h5,.a4 h6{line-height:29px}
    .pair{display:flex;justify-content:space-between;gap:12px;align-items:center;border-bottom:1px solid #e3eded;break-inside:avoid}
    .pair>p{margin:5px 0}
    .products{display:flex;gap:8px;break-inside:avoid;margin:10px 0}
    .products>div{flex:1 1 0;min-width:0;color:#555;font-size:14px;line-height:1.45}
    .products a{color:#151515;text-decoration:underline dotted #999;text-underline-offset:3px}
    .citation{font-size:11px;color:#666;background:#f2f2f2;border-radius:9px;padding:1px 5px;margin-left:4px}
    .citation.multi{display:block;width:fit-content;max-width:100%;margin:3px 0;line-height:19px;break-inside:avoid}
    .citation a{display:inline-block;white-space:nowrap;padding:0 3px;text-underline-offset:2px}
    .chart{border:1px solid #ddd;border-radius:14px;padding:14px;margin:12px 0}
    .chart>h3{font-size:17px;margin:0 0 6px}
    .chart>span{display:block;font-size:14px;color:#595959}
    .chart .pair{border:0}
    .chart>div{margin:8px 0;break-inside:avoid}
    .chart>div>p{margin:3px 0}
    .chart img.diagram{margin:4px auto}
    .track{height:23px;background:#f2f2f2;border-radius:5px;overflow:hidden;break-inside:avoid}
    .track>div{height:100%;border-radius:inherit}
    .photoRow{display:flex;gap:14px;align-items:center;break-inside:avoid}
    .photoRow>div:first-child{flex:0 0 116px}
    .photoRow>div:last-child{flex:1;min-width:0}
    .photoRow img{width:116px;height:87px;border-radius:10px}
    .products p{margin:2px 0}
    .products img{width:100%;height:auto;aspect-ratio:4/3;object-fit:contain;margin:0 auto 8px;border:1px solid #eee;border-radius:13px}
    .a4 p{margin-block:8px}
    .a4 .products p{margin:2px 0}
    .a4 .pair p{margin:5px 0}
    .a4 :is(td,th)>p{margin:0}
    .a4 table{font-size:14px;line-height:1.5;margin:10px 0}
    .a4 th,.a4 td{padding:5px 8px}
    .a4 table.dense :is(th,td){padding-block:3px}
    .a4 table.wide{font-size:13px}
    .a4 .wide :is(th,td){padding:5px}
    thead{display:table-header-group;break-inside:avoid;break-after:avoid}
    .keep{break-inside:avoid}
    .lead,caption,.kicker{break-after:avoid}
    p,li{orphans:2;widows:2}
    @page{size:A4 portrait;margin:15mm}
    @media print{.paper{width:680px;padding:0;font-size:15px}*{print-color-adjust:exact;-webkit-print-color-adjust:exact}img{max-height:230mm}}
  `;
  const pageNumbersCSS='@page{@bottom-right{content:counter(page) " / " counter(pages);font:9pt Arial;color:#5c6e75}}';
  async function sheet(items,name,docMode,a4=true,numbered=true) {
    const frame = el('iframe');
    frame.setAttribute('aria-hidden','true');
    frame.style.cssText='position:fixed;top:0;left:-12000px;width:808px;height:900px;border:0;pointer-events:none';
    document.body.append(frame);
    try {
      const doc = frame.contentDocument;
      doc.documentElement.lang='zh-CN';
      doc.head.append(el('meta'));
      doc.head.lastChild.setAttribute('charset','utf-8');
      doc.title = name;
      doc.head.append(el('style',sheetCSS+Layout.css(prefs)));
      if (numbered && a4) doc.head.append(el('style',pageNumbersCSS));
      const paper = el('div',null,docMode ? 'paper document' : 'paper');
      if (!docMode) paper.append(el('div','CHATGPT   /   '+items.length+' 条消息','kicker'));
      paper.append(el('div',name,'title'));
      items.forEach((m,i)=>{
        if (docMode) {
          paper.append(m.body);
          return;
        }
        const section = el('div',null,'msg '+m.role);
        const label = el('div',roleName(m.role),'speaker');
        label.prepend(el('span',pad(i+1),'num'));
        section.append(label,m.body);
        paper.append(section);
      });
      if (a4) paper.classList.add('a4');
      for (const table of all(paper,'table')) {
        if (!table.tHead && table.rows[0]?.matches(':has(th):not(:has(td))'))
          table.createTHead().append(table.rows[0]);
        if (a4 && table.rows.length>=14) table.classList.add('dense');
        if (table.rows[0]?.cells.length >= 6) table.classList.add('wide');
        let node=table;
        while (!node.previousElementSibling && node.parentElement && node.parentElement!==paper)
          node=node.parentElement;
        const lead=node.previousElementSibling;
        if (lead?.matches('p') && lead.textContent.length<=65) lead.classList.add('lead');
      }
      for (const img of all(paper,'img:not(.diagram)')) {
        const row=img.parentElement?.parentElement?.parentElement;
        if (row?.matches('div') && row.children.length===2 && !row.closest('.products') &&
            row.firstElementChild.contains(img) && row.lastElementChild.matches('div') &&
            row.lastElementChild.querySelector('p strong') && row.textContent.length<200)
          row.classList.add('photoRow');
      }
      for (const box of all(paper,'div')) {
        if (box.children.length<=4 && box.textContent.length<240 && !box.querySelector('table,pre') &&
            (box.matches(':has(>p:first-child strong):has(>p+p)') ||
             box.matches(':has(>p:first-child):has(>div img):has(>p:last-child)')))
          box.classList.add('keep');
        if (box.children.length!==2 || !box.matches(':has(>p:first-child):has(>p:last-child strong)') ||
            box.textContent.length>46 || box.querySelector('img,br') ||
            [...box.childNodes].some(n=>n.nodeType===3 && n.textContent.trim())) continue;
        if (/\d/.test(box.lastElementChild.textContent) && box.firstElementChild.textContent.length<22)
          box.classList.add('pair');
      }
      doc.body.append(paper);
      await Promise.all(all(paper,'img').map(img=>img.decode()));
      await doc.fonts.ready;
      if (a4) for (const table of all(paper,'table,.chart')) {
        if (table.offsetHeight < pageLimit*.62) table.classList.add('keep');
      }
      if (paper.offsetWidth!==(a4?680:W) || !paper.offsetHeight) throw Error('排版失败，请刷新页面后重试。');
      return {frame,paper};
    } catch(e) { frame.remove(); throw e; }
  }

  // Choose page boundaries between actual line boxes, including wrapped code.
  function pages(paper, limit) {
    const total = paper.offsetHeight;
    if (total <= limit) return [[0,total]];
    const doc = paper.ownerDocument, range = doc.createRange();
    const boxes = [];
    const add = r => { if(r.height) boxes.push([Math.floor(r.top)-1,Math.ceil(r.bottom)+1]); };
    const walk = doc.createTreeWalker(paper,NodeFilter.SHOW_TEXT);
    while (walk.nextNode()) {
      range.selectNodeContents(walk.currentNode);
      for (const r of range.getClientRects()) add(r);
    }
    const groups=[], headers=[];
    for (const e of all(paper,'img,tr,.speaker,.title,h1,h2,h3,h4,h5,h6,pre,blockquote,.user .body,.products,.lead,.kicker,.pair,div.keep,.photoRow,.track,.chart>div')) {
      const r=e.getBoundingClientRect();
      if (e.matches('tr,img') && r.height < limit*.95) {
        boxes.push([Math.floor(r.top),Math.floor(r.bottom)]);
      } else if (r.height < limit*.65) {
        const extra=e.matches('.speaker,.title,h1,h2,h3,h4,h5,h6,.lead,.kicker') ? 48 : 0;
        groups.push([Math.floor(r.top),Math.ceil(r.bottom)+extra]);
      }
    }
    for (const table of all(paper,'table')) {
      const r=table.getBoundingClientRect(), head=table.tHead;
      const rows=[...table.rows].filter(row=>row.parentElement!==head);
      const first=rows[Math.min(1,rows.length-1)]?.getBoundingClientRect();
      const top=Math.floor(r.top);
      if (r.height < limit*.62) groups.push([top,Math.ceil(r.bottom)]);
      else if (first && first.bottom-r.top < limit*.85) groups.push([top,Math.ceil(first.bottom)]);
      if (head && rows.length && head.offsetHeight<limit*.25 && !table.closest('td,th')) {
        const start=Math.floor(head.getBoundingClientRect().top);
        headers.push({start,height:Math.floor(head.getBoundingClientRect().bottom)-start,
          end:Math.floor(r.bottom),rows:new Set(rows.map(row=>Math.floor(row.getBoundingClientRect().top)))});
      }
    }
    // Prefer semantic groups, but never let an oversized group force a cut through a line.
    // Avoid a nearly empty final page by moving the closing paragraph or section with it.
    const cuts=[];
    let y=0;
    while (y<total) {
      const header=limit===pageLimit && headers.find(h=>h.rows.has(y) && y<h.end);
      let max=Math.min(total,y+limit-(header?.height||0));
      if (limit===pageLimit && total>max && total-max<125 && !header &&
          !all(paper,'table').some(t=>t.getBoundingClientRect().bottom>max-150))
        max=total-160;
      let end=max;
      if (end<total) {
        for (const bands of [[...groups,...boxes],boxes]) {
          end=max;
          let prev;
          do {
            prev=end;
            for (const [a,b] of bands) if (a<end && b>end) end=a;
          } while (prev!==end && end>y);
          if (end>y) break;
        }
        if (end<=y) end=max;
        if (total-end<40 && !boxes.some(([,b])=>b>end)) {
          cuts.push([y,end-y,header]); break;
        }
      }
      cuts.push([y,end-y,header]); y=end;
    }
    return cuts;
  }
  function painter(paper, factor=2) {
    // Lay out images once. Draw them at the output scale, outside foreignObject,
    // so large diagrams stay sharp and are not re-encoded on every page.
    const width=paper.offsetWidth, copy=paper.cloneNode(true), originals=all(paper,'img');
    const figures=all(copy,'img').map((node,i)=>{
      const src=originals[i], rect=src.getBoundingClientRect();
      const placeholder=el('div');
      placeholder.style.cssText='visibility:hidden;width:'+rect.width+'px;height:'+rect.height+'px';
      const style=paper.ownerDocument.defaultView.getComputedStyle(src);
      placeholder.style.margin=style.marginTop+' auto '+style.marginBottom;
      node.replaceWith(placeholder);
      return {src,rect};
    });
    // The SVG image and the measuring iframe have separate font/layout contexts.
    // Prevent cumulative vertical drift across block boundaries at high raster scales.
    const selector='p,h1,h2,h3,h4,h5,h6,tr,pre,li,.title,.speaker,.pair';
    const measured=all(paper,selector);
    all(copy,selector).forEach((node,i)=>{
      const src=measured[i], rect=src.getBoundingClientRect();
      if (rect.height && src.getClientRects().length===1 && !src.closest('td,th'))
        node.style.height=rect.height+'px';
    });
    const xml=serialize(copy);
    return async (y,h) => {
      const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="'+width*factor+'" height="'+h*factor+'" viewBox="0 0 '+width+' '+h+'"><foreignObject width="100%" height="100%"><div xmlns="http://www.w3.org/1999/xhtml" lang="zh-CN" style="transform:translateY(-'+y+'px)"><style>'+sheetCSS+Layout.css(prefs)+'</style>'+xml+'</div></foreignObject></svg>';
      const img = await decode(svgUrl(svg));
      const c = el('canvas');
      c.width=width*factor; c.height=h*factor;
      const ctx=c.getContext('2d');
      ctx.fillStyle='white'; ctx.fillRect(0,0,c.width,c.height);
      ctx.drawImage(img,0,0);
      ctx.imageSmoothingQuality='high';
      for (const {src,rect:r} of figures) {
        if (r.bottom<=y || r.top>=y+h || !r.width || !r.height) continue;
        const scale=Math.min(r.width/src.naturalWidth,r.height/src.naturalHeight);
        const w=src.naturalWidth*scale,hImage=src.naturalHeight*scale;
        ctx.drawImage(src,Math.round((r.left+(r.width-w)/2)*factor),
          Math.round((r.top-y+(r.height-hImage)/2)*factor),Math.round(w*factor),Math.round(hImage*factor));
      }
      return c;
    };
  }

  const bytes = s=>new TextEncoder().encode(s);
  const encode = (canvas,type) => new Promise((resolve,reject)=>{
    canvas.toBlob(b=>b ? resolve(b) : reject(Error('图像过大，请减少勾选的消息。')),type,.95);
  });

  async function pdf(paper,progress,numbered) {
    const doc=paper.ownerDocument;
    status.textContent='正在使用 Chrome 生成矢量 PDF…';
    const payload={title:doc.title,css:sheetCSS+Layout.css(prefs)+(numbered?pageNumbersCSS:''),tree:Layout.pack(paper)};
    try {
      const result=await chrome.runtime.sendMessage({type:'pdf',payload});
      if (!result?.data) throw Error(result?.error || '排版服务未就绪');
      const binary=atob(result.data);
      const data=new Uint8Array(binary.length);
      for (let i=0;i<data.length;i++) data[i]=binary.charCodeAt(i);
      return new Blob([data],{type:'application/pdf'});
    } catch(e) {
      throw Error(e.message+'。可改用下方打印另存。');
    }
  }

  // ZIP store mode is enough for PNGs, which are already compressed.
  async function zip(images) {
    const table = Uint32Array.from({length:256},(_,x)=>{
      for(let i=0;i<8;i++) x=(x>>>1)^((x&1)?0xedb88320:0);
      return x;
    });
    const local=[],directory=[];
    let offset=0,size=0;
    const le=(...numbers)=>new Uint8Array(numbers.flatMap(([n,len])=>Array.from({length:len},(_,i)=>(n>>>(8*i))&255)));
    const now=new Date(),time=(now.getHours()<<11)|(now.getMinutes()<<5)|(now.getSeconds()>>1);
    const date=((now.getFullYear()-1980)<<9)|((now.getMonth()+1)<<5)|now.getDate();
    for(const [i,img] of images.entries()) {
      const name=bytes('Page-'+String(i+1).padStart(3,'0')+'.png');
      let crc=-1;
      for(const b of new Uint8Array(await img.arrayBuffer())) crc=(crc>>>8)^table[(crc^b)&255];
      const common=le([20,2],[0,2],[0,2],[time,2],[date,2],[~crc,4],[img.size,4],[img.size,4],[name.length,2],[0,2]);
      local.push(le([0x04034b50,4]),common,name,img);
      directory.push(le([0x02014b50,4],[20,2]),common,le([0,2],[0,2],[0,2],[0,4],[offset,4]),name);
      size+=46+name.length; offset+=30+name.length+img.size;
      if (offset+size>=0xffffffff) throw Error('文件过大，请分批导出。');
    }
    return new Blob([...local,...directory,le([0x06054b50,4],[0,4],[images.length,2],[images.length,2],[size,4],[offset,4],[0,2])],{type:'application/zip'});
  }
  async function png(paper,progress) {
    const cuts=pages(paper,6800),draw=painter(paper),images=[];
    for(const [i,cut] of cuts.entries()) {
      progress(i,cuts.length);
      const c=await draw(...cut);
      images.push(await encode(c,'image/png')); c.width=1;
    }
    return images.length===1 ? images[0] : zip(images);
  }
  function download(blob,file) {
    const a=el('a');
    a.href=URL.createObjectURL(blob); a.download=file;
    document.body.append(a);
    a.click(); a.remove();
    setTimeout(()=>URL.revokeObjectURL(a.href),60000);
  }

  const host=el('div');
  host.id='gpt-export-local';
  host.dataset.exportVersion=chrome.runtime.getManifest().version;
  const hostCSS='all:initial!important;display:block!important;position:fixed!important;right:16px!important;bottom:clamp(88px,16vh,188px)!important;z-index:2147483600!important;color-scheme:light!important';
  // Some page initializers hide extra body children. Restore only our own host.
  function ensureMounted() {
    const mount=document.getElementById('root') || document.body;
    if (!mount) return;
    if (!host.isConnected || host.hidden || host.style.display==='none' ||
        host.style.height==='0px' || host.style.visibility==='hidden') {
      host.removeAttribute('hidden');
      host.style.cssText=hostCSS;
      if (host.parentElement!==mount) mount.append(host);
    }
  }
  const root=host.attachShadow({mode:'closed'});
  root.append(el('style',`
    *{box-sizing:border-box;font:14px/1.5 "Segoe UI","Microsoft YaHei",sans-serif;color:inherit}
    [hidden]{display:none!important}
    button{background:white;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;gap:6px;border:1px solid #d6dfdf;padding:7px 11px;border-radius:9px;white-space:nowrap;font-weight:600;color:#213438}
    button:hover{background:#eff7f5;border-color:#91c6bb}
    button:disabled{cursor:default;opacity:.48}
    button:focus-visible,input:focus-visible{outline:2px solid #0a8878;outline-offset:2px}
    .launch{border-radius:30px;background:#087766;color:white;border:1px solid #ffffffa6;box-shadow:0 3px 14px #0b242535;padding:9px 14px}
    .launch:hover{background:#055d50}
    .launch:before{content:"↓";font:bold 19px/18px sans-serif}
    .panel{color:#1b3033;background:white;box-shadow:0 12px 54px #061e2530;border:1px solid #dce4e4;border-radius:18px;padding:18px;display:flex;flex-direction:column;gap:12px;width:min(390px,calc(100vw - 24px));max-height:calc(100dvh - 125px);position:fixed;right:14px;bottom:92px;overflow:auto;text-align:left}
    header,.actions,.formats{display:flex;align-items:center;gap:7px}
    header{justify-content:space-between}
    strong{font-weight:700;font-size:18px}
    .close,.actions button,.print{border:0;background:transparent;padding:4px;color:#087463;font-size:13px}
    .close{font-size:22px;line-height:1;padding:4px 8px;color:#647a7d}
    .actions button:last-child{margin-left:auto}
    .actions button:hover,.print:hover{background:#e9f5f2}
    .name{display:block;width:100%;min-height:38px;padding:7px 11px;border:1px solid #d6dfdf;border-radius:8px;background:white}
    .list{overflow:auto;overscroll-behavior:contain;border:1px solid #e0e8e8;border-radius:10px;min-height:58px;max-height:32vh}
    label{display:flex;align-items:center;gap:8px;padding:10px;cursor:pointer}
    label+label{border-top:1px solid #edf1f1}
    label:hover{background:#f6f9f9}
    input[type=checkbox]{accent-color:#087766;width:16px;height:16px;flex:none;margin:0}
    .role{font-size:12px;font-weight:600;color:#087463;min-width:52px}
    .role.user{color:#3a5b9b}
    .excerpt{overflow:hidden;white-space:nowrap;text-overflow:ellipsis;font-size:13px}
    .formats button{flex:1;padding:9px 3px;font-size:13px}
    .prefs{display:grid;grid-template-columns:1.2fr 1fr .82fr;gap:6px}
    select{min-width:0;padding:7px 4px;border:1px solid #d6dfdf;border-radius:7px;background:#fff;font-size:13px}
    .preview{background:#e9f7f4;color:#066957;border-color:#c0e7df;padding:8px}
    .panel{gap:9px;max-height:calc(100dvh - 105px)}
    .formats button:nth-child(2){color:#2054a3}
    .formats button:first-child{background:#087766;border-color:#087766;color:white}
    .formats button:first-child:hover{background:#065c50}
    .identity{padding:0 2px;font-size:13px;line-height:22px}
    .note,.status{color:#627577;font-size:12px;line-height:1.6}
    .status{font-size:13px;color:#36595a}
    .print{align-self:center}
    @media(max-width:600px){.launch{padding:8px 11px;font-size:12px}.panel{right:12px;bottom:16px;max-height:calc(100dvh - 32px)}}
    @media print{:host{display:none!important}}
  `));
  function button(text,fn,cls) {
    const b=el('button',text,cls); b.type='button'; b.addEventListener('click',fn); return b;
  }
  let list=[],cancel=false,busy=false,path='';
  const launch=button('导出',openPanel,'launch');
  launch.title='导出 ChatGPT 对话 (Alt + Shift + E)';
  launch.setAttribute('aria-label','导出');
  const panel=el('section',null,'panel'), head=el('header'),nameInput=el('input',null,'name');
  panel.hidden=true; panel.setAttribute('aria-label','导出对话');
  nameInput.setAttribute('aria-label','导出标题及文件名'); nameInput.maxLength=150;
  const close=button('×',closePanel,'close'); close.title='关闭或停止';
  head.append(el('strong','导出对话'),close);
  const actions=el('div',null,'actions'),choices=el('div',null,'list'),status=el('div','','status'),formats=el('div',null,'formats');
  status.setAttribute('role','status');
  const pageOption=el('label',null,'identity'),pageNumbers=el('input');
  pageNumbers.type='checkbox'; pageNumbers.checked=true;
  pageOption.append(pageNumbers,el('span','导出页码（PDF、Word 和打印）'));
  const identity=el('label',null,'identity'),documentMode=el('input');
  documentMode.type='checkbox'; documentMode.checked=true;
  identity.append(documentMode,el('span','文档模式（隐藏消息数、编号和署名）'));
  documentMode.onchange=()=>{
    if (nameInput.value===defaultTitle(!documentMode.checked)) nameInput.value=defaultTitle(documentMode.checked);
  };
  const prefs={...Layout.defaults},prefRow=el('div',null,'prefs');
  function remember(){
    prefs.docMode=documentMode.checked;prefs.numbered=pageNumbers.checked;
    Layout.save(prefs);
  }
  function setPrefs(data){
    Object.assign(prefs,data);
    documentMode.checked=prefs.docMode;pageNumbers.checked=prefs.numbered;
    prefRow.replaceChildren();Layout.controls(prefRow,prefs,remember);
  }
  setPrefs(prefs);
  chrome.storage.local.get('layout').then(r=>setPrefs(r.layout));
  chrome.storage.onChanged.addListener((c,area)=>{
    if(area==='local'&&c.layout&&!busy && Object.keys(Layout.defaults).some(k=>prefs[k]!==c.layout.newValue?.[k]))setPrefs(c.layout.newValue);
  });
  documentMode.addEventListener('change',remember);pageNumbers.onchange=remember;
  const selected=()=>list.filter(m=>m.check.checked);
  function update() {
    const count=selected().length;
    status.textContent=list.length ? '已选 '+count+' / '+list.length+' 条消息' : '暂未找到消息，请打开对话并等待回答加载。';
    all(panel,'.formats button,.print,.preview').forEach(b=>b.disabled=busy || (b!==manager && !count));
  }
  function setList(data) {
    list=data; choices.replaceChildren();
    for(const m of data) {
      const label=el('label'),check=el('input'); m.check=check;
      check.type='checkbox'; check.checked=true; check.onchange=update;
      label.append(check,el('span',roleName(m.role),'role '+m.role),el('span',m.preview,'excerpt'));
      choices.append(label);
    }
    choices.hidden=!list.length; update();
  }
  function choose(fn) { list.forEach((m,i)=>m.check.checked=fn(m,i)); update(); }
  const manager=button('版本管理',()=>chrome.runtime.sendMessage({type:'releasePanel'}),'print');
  const labelVersion='v'+host.dataset.exportVersion+' · ';
  manager.textContent=labelVersion+'版本管理';
  function openPanel() {
    chrome.runtime.sendMessage({type:'releaseHint'}).then(info=>{
      manager.textContent=labelVersion+(info?.version?'发现新版 v'+info.version:info?.ok?'版本管理':'配置更新服务');
    }).catch(()=>{});
    ensureMounted();
    if(busy) return;
    path=location.pathname; nameInput.value=defaultTitle(documentMode.checked);
    setList(collect()); panel.hidden=false; launch.hidden=true;
  }
  function closePanel() {
    cancel=true; panel.hidden=true; launch.hidden=false;
    setList([]); nameInput.value='';
  }
  function guard() {
    if(cancel || path!==location.pathname) throw Error('对话已切换，请关闭面板后重新打开。');
  }
  async function run(fn) {
    if(busy) return;
    busy=true; cancel=false;
    const controls=all(panel,'input,select,button:not(.close)');
    controls.forEach(b=>b.disabled=true);
    try { guard(); await fn(); }
    catch(e) { status.textContent='未完成 · '+e.message.slice(0,120); }
    finally {
      busy=false;
      controls.forEach(b=>b.disabled=false);
      const msg=status.textContent; update(); status.textContent=msg;
    }
  }
  async function save(type) {
    const chosen=selected(),numbered=pageNumbers.checked,docMode=documentMode.checked,name=nameInput.value.trim()||defaultTitle(docMode);
    if(!chosen.length) return;
    status.textContent='正在整理 '+chosen.length+' 条消息…';
    const {out,missing}=await prepare(chosen,type==='md',type==='print');
    const warn=missing ? ' · '+missing+' 张图片无法嵌入' : '';
    guard();
    let blob,ext=type;
    if(type==='md') blob=new Blob([markdown(out,name,docMode)],{type:'text/markdown;charset=utf-8'});
    else {
      const {frame,paper}=await sheet(out,name,docMode,type!=='png',numbered);
      let printing=false;
      try {
        guard();
        if(type==='edit'||type==='word'){
          const response=await chrome.runtime.sendMessage({type:'edit',payload:{
            title:name,tree:Layout.pack(paper),css:sheetCSS,footer:pageNumbersCSS,
            prefs:{...prefs,numbered,docMode},word:type==='word',warn
          }});
          if(!response?.data)throw Error(response?.error||'无法打开排版页');
          status.textContent='已在新标签页打开'+warn;
          return;
        }
        if (type==='print') {
          const win=frame.contentWindow;
          win.addEventListener('afterprint',()=>setTimeout(()=>frame.remove(),500),{once:true});
          status.textContent='请选择“另存为 PDF”，并关闭浏览器的“页眉和页脚”'+warn;
          win.print(); printing=true;
          setTimeout(()=>frame.remove(),180000);
          return;
        }
        const progress=(i,count)=>{
          guard();
          status.textContent='正在生成 '+type.toUpperCase()+' · '+(i+1)+' / '+count;
        };
        blob=await (type==='pdf' ? pdf : png)(paper,progress,numbered);
        if(blob.type==='application/zip') ext='zip';
      } finally { if(!printing) frame.remove(); }
    }
    guard();
    download(blob,safeFile(name)+'.'+ext);
    status.textContent=(ext==='zip'?'已生成分段 PNG，打包下载 ZIP':'已生成 '+ext.toUpperCase()+'，请查看浏览器下载')+warn;
  }
  actions.append(button('全选',()=>choose(()=>true)),button('清空',()=>choose(()=>false)),button('仅回答',()=>choose(m=>m.role==='assistant')),button('滚动收集',()=>run(async()=>{const data=await scan();guard();setList(data);})));
  for (const [label,type] of [['矢量 PDF','pdf'],['Word','word'],['Markdown','md'],['PNG 长图','png']]) formats.append(button(label,()=>run(()=>save(type))));
  panel.append(head,nameInput,actions,choices,prefRow,identity,pageOption,status,button('预览与编辑',()=>run(()=>save('edit')),'preview'),formats,button('打印 / 另存为 PDF',()=>run(()=>save('print')),'print'),el('div','在预览中可移除内容和调整分页。排版偏好自动保存在本机。','note'));
  panel.append(manager);
  root.append(launch,panel); ensureMounted();
  document.addEventListener('keydown',e=>{
    if(e.altKey && e.shiftKey && !e.ctrlKey && !e.metaKey && e.code==='KeyE' && !e.repeat) {
      e.preventDefault();
      openPanel();
    }
  },true);
  root.addEventListener('keydown',e=>{ if(e.key==='Escape') closePanel(); e.stopPropagation(); });
  setInterval(()=>{
    ensureMounted();
    if(!panel.hidden && path!==location.pathname) closePanel();
  },800);
})();
