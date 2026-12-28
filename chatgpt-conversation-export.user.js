// ==UserScript==
// @name         ChatGPT 对话导出 · PDF / Markdown / PNG
// @namespace    https://github.com/hahapkpk/tools
// @version      1.4.0
// @updateURL    https://raw.githubusercontent.com/hahapkpk/tools/main/chatgpt-conversation-export.user.js
// @downloadURL  https://raw.githubusercontent.com/hahapkpk/tools/main/chatgpt-conversation-export.user.js
// @description  在本机整理已加载的对话，支持逐条选择、滚动收集、长图和分页 PDF。
// @match        https://chatgpt.com/*
// @match        https://chat.openai.com/*
// @run-at       document-idle
// @noframes
// @grant        GM_registerMenuCommand
// @grant        GM_xmlhttpRequest
// @connect      images.openai.com
// @license      MIT
// ==/UserScript==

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
  function convert(n) {
    if (n.nodeType === 3) return document.createTextNode(clean(n.data));
    if (n.nodeType !== 1 || n.matches(ignore)) return null;
    const tag = n.localName;
    if (n.matches('.katex,.katex-display,math')) {
      const tex = n.querySelector('annotation[encoding="application/x-tex"]')?.textContent;
      const delim = n.matches('.katex-display,[display="block"]') ? '$$' : '$';
      return el(delim.length === 2 ? 'div' : 'span', tex ? delim + tex + delim : n.querySelector('.katex-html')?.textContent || n.textContent, 'math');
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
        n.querySelector('[data-d-component="badge"]')) return el('span',n.textContent,'citation');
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
      if (n.className === 'math') return tag === 'div' ? block(n.textContent) : n.textContent;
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
    if (typeof GM_xmlhttpRequest!=='function') throw Error('图片权限不可用');
    const blob=await new Promise((resolve,reject)=>{
      const fail=()=>reject(Error('图片读取失败'));
      GM_xmlhttpRequest({
        method:'GET',url,anonymous:true,redirect:'error',responseType:'blob',timeout:12000,
        onerror:fail,ontimeout:fail,onabort:fail,
        onload:r=>{
          const b=r.response;
          if (r.status!==200 || !b?.size || b.size>20*1024*1024 ||
              !/^image\/(jpeg|png|webp|avif|gif)$/i.test(b.type)) return fail();
          resolve(b);
        }
      });
    });
    const data=await new Promise((resolve,reject)=>{
      const reader=new FileReader();
      reader.onload=()=>resolve(reader.result);
      reader.onerror=()=>reject(Error('图片解码失败'));
      reader.readAsDataURL(blob);
    });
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
      doc.head.append(el('style',sheetCSS));
      if (numbered && a4) doc.head.append(el('style',
        '@page{@bottom-right{content:counter(page) " / " counter(pages);font:9pt Arial;color:#5c6e75}}'));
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
      const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="'+width*factor+'" height="'+h*factor+'" viewBox="0 0 '+width+' '+h+'"><foreignObject width="100%" height="100%"><div xmlns="http://www.w3.org/1999/xhtml" lang="zh-CN" style="transform:translateY(-'+y+'px)"><style>'+sheetCSS+'</style>'+xml+'</div></foreignObject></svg>';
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

  // PDF FlateDecode expects RGB scanlines. Strip alpha in small strips
  // to keep memory bounded even for a full A4 page at 3x.
  async function encodePage(canvas) {
    if (typeof CompressionStream !== 'function') {
      return {data:await encode(canvas,'image/jpeg'),filter:'DCTDecode'};
    }
    const stream=new CompressionStream('deflate'), writer=stream.writable.getWriter();
    const result=new Response(stream.readable).blob();
    const ctx=canvas.getContext('2d'), w=canvas.width;
    for(let y=0;y<canvas.height;y+=128) {
      const rows=Math.min(128,canvas.height-y);
      const rgba=ctx.getImageData(0,y,w,rows).data, rgb=new Uint8Array(w*rows*3);
      for(let i=0,j=0;i<rgba.length;i+=4) {
        rgb[j++]=rgba[i]; rgb[j++]=rgba[i+1]; rgb[j++]=rgba[i+2];
      }
      await writer.write(rgb);
    }
    await writer.close();
    return {data:await result,filter:'FlateDecode'};
  }

  // Measure the same DOM used by the raster painter. A CID records a Unicode
  // scalar and its advance, so selection follows proportional and CJK text.
  function pdfLayer(paper) {
    const doc=paper.ownerDocument, range=doc.createRange();
    const walk=doc.createTreeWalker(paper,NodeFilter.SHOW_TEXT);
    const runs=[], links=[], glyphs=new Map(), widths=[], mappings=[];
    const hex=n=>n.toString(16).padStart(4,'0');
    const unicode=s=>s.split('').map(c=>hex(c.charCodeAt(0))).join('');
    while (walk.nextNode()) {
      const node=walk.currentNode, text=node.data;
      if (!text.length) continue;
      const pre=doc.defaultView.getComputedStyle(node.parentElement).whiteSpace.startsWith('pre');
      let run=null;
      for (let j=0;j<text.length;) {
        const start=j;
        let ch=String.fromCodePoint(text.codePointAt(j));
        j+=ch.length;
        if (!pre && /[ \t\r\n]/.test(ch)) {
          while (j<text.length && /[ \t\r\n]/.test(text[j])) j++;
          ch=' ';
        }
        if (ch==='\r' || ch==='\n') { run=null; continue; }
        range.setStart(node,start); range.setEnd(node,j);
        const r=range.getBoundingClientRect();
        if (!r.height || !r.width) continue;
        if (ch==='\t') ch=' ';
        const w=Math.max(1,Math.round(1000*r.width/r.height));
        const key=ch+':'+w;
        if (!glyphs.has(key)) {
          const id=glyphs.size+1;
          if (id>65535) throw Error('字符种类过多，请分段导出。');
          glyphs.set(key,hex(id));
          widths.push(w);
          mappings.push('<'+hex(id)+'> <'+unicode(ch)+'>');
        }
        if (!run || run.top!==r.top || run.height!==r.height || Math.abs(run.right-r.left)>.25) {
          run={top:r.top,height:r.height,x:r.left,code:''};
          runs.push(run);
        }
        run.code+=glyphs.get(key);
        run.right=r.right;
      }
    }
    for (const a of all(paper,'a[href]')) {
      const url=link(a.getAttribute('href'));
      if (!url) continue;
      const uri=Array.from(bytes(url),b=>b.toString(16).padStart(2,'0')).join('');
      const range=doc.createRange();
      range.selectNodeContents(a);
      const rects=Array.from(range.getClientRects());
      for (const r of rects.length ? rects : a.getClientRects()) {
        if (!r.width || !r.height) continue;
        const last=links.at(-1);
        if (last?.uri===uri && Math.abs(last.top-r.top)<2 && r.left<=last.right+1 && r.right>=last.left-1) {
          last.left=Math.min(last.left,r.left); last.right=Math.max(last.right,r.right);
          last.bottom=Math.max(last.bottom,r.bottom);
        } else links.push({uri,left:r.left,right:r.right,top:r.top,bottom:r.bottom});
      }
    }
    function writeFont(obj,id) {
      const map=['/CIDInit /ProcSet findresource begin 12 dict begin begincmap',
        '/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def',
        '/CMapName /ExportUnicode def /CMapType 2 def',
        '1 begincodespacerange <0000> <FFFF> endcodespacerange'];
      for (let i=0;i<mappings.length;i+=100) {
        const block=mappings.slice(i,i+100);
        map.push(block.length+' beginbfchar',...block,'endbfchar');
      }
      map.push('endcmap CMapName currentdict /CMap defineresource pop end end');
      const data=bytes(map.join('\n'));
      obj(id,'<< /Type /Font /Subtype /Type0 /BaseFont /ExportText /Encoding /Identity-H /DescendantFonts ['+(id+1)+' 0 R] /ToUnicode '+(id+3)+' 0 R >>');
      obj(id+1,'<< /Type /Font /Subtype /CIDFontType2 /BaseFont /ExportText /CIDSystemInfo << /Registry (Adobe) /Ordering (Identity) /Supplement 0 >> /FontDescriptor '+(id+2)+' 0 R /CIDToGIDMap /Identity /DW 1000 '+(widths.length?'/W [1 ['+widths.join(' ')+']]':'')+' >>');
      obj(id+2,'<< /Type /FontDescriptor /FontName /ExportText /Flags 4 /FontBBox [0 -200 2000 800] /ItalicAngle 0 /Ascent 800 /Descent -200 /CapHeight 700 /StemV 80 >>');
      obj(id+3,'<< /Length '+data.length+' >>',data);
    }
    function page(y,h,header,left,top,scale,annotate) {
      const commands=['q BT 3 Tr'];
      const x=v=>(left+v*scale).toFixed(3);
      function band(start,height,offset) {
        const inside=v=>v>=start && v<start+height;
        const py=v=>(top-(offset+v-start)*scale).toFixed(3);
        for (const r of runs) {
          if (!inside(r.top+r.height/2)) continue;
          commands.push('/FT '+(r.height*scale).toFixed(3)+' Tf 1 0 0 1 '+x(r.x)+' '+py(r.top+r.height*.8)+' Tm <'+r.code+'> Tj');
        }
        for (const r of links) {
          if (!inside((r.top+r.bottom)/2)) continue;
          const rect=[x(r.left),py(r.bottom),x(r.right),py(r.top)].join(' ');
          annotate('<< /Type /Annot /Subtype /Link /Rect ['+rect+'] /Border [0 0 0] /A << /S /URI /URI <'+r.uri+'> >> >>');
        }
      }
      if (header?.height) band(header.start,header.height,0);
      band(y,h,header?.height||0);
      commands.push('ET Q');
      return commands.join('\n');
    }
    return {writeFont,page};
  }

  async function pdf(paper,progress,numbered=true) {
    const pageWidth=595.28,pageHeight=841.89,scale=72/96, left=(pageWidth-paper.offsetWidth*scale)/2;
    const cuts=pages(paper,pageLimit);
    const draw=painter(paper,3);
    const layer=pdfLayer(paper), fontId=4+cuts.length*3;
    let nextId=fontId+4;
    const parts=[], offsets=[0];
    let pos=0;
    const push=b=>{ if(typeof b==='string') b=bytes(b); parts.push(b); pos+=b.size??b.length; };
    function obj(id,value,stream) {
      offsets[id]=pos;
      push(id+' 0 obj\n'+value);
      if(stream) { push('\nstream\n'); push(stream); push('\nendstream'); }
      push('\nendobj\n');
    }
    push('%PDF-1.4\n%âãÏÓ\n');
    obj(1,'<< /Type /Catalog /Pages 2 0 R >>');
    obj(2,'<< /Type /Pages /Count '+cuts.length+' /Kids ['+cuts.map((_,i)=>(i*3+4)+' 0 R').join(' ')+'] >>');
    obj(3,'<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
    layer.writeFont(obj,fontId);
    for (const [i,[y,h,header]] of cuts.entries()) {
      progress(i,cuts.length);
      let c=await draw(y,h);
      if (header?.height) {
        const top=await draw(header.start,header.height);
        const joined=el('canvas');
        joined.width=c.width; joined.height=c.height+top.height;
        const ctx=joined.getContext('2d');
        ctx.drawImage(top,0,0); ctx.drawImage(c,0,top.height);
        c.width=top.width=1; c=joined;
      }
      const {data,filter}=await encodePage(c);
      const id=i*3+4, ht=(c.height/3*scale).toFixed(3);
      const annotations=[];
      const textLayer=layer.page(y,h,header,left,pageHeight-42.5,scale,value=>{
        annotations.push(nextId+' 0 R');
        obj(nextId++,value);
      });
      obj(id,'<< /Type /Page /Annots ['+annotations.join(' ')+'] /Parent 2 0 R /MediaBox [0 0 '+pageWidth+' '+pageHeight+'] /Resources << /XObject << /Im '+(id+1)+' 0 R >> /Font << /F1 3 0 R /FT '+fontId+' 0 R >> >> /Contents '+(id+2)+' 0 R >>');
      obj(id+1,'<< /Type /XObject /Subtype /Image /Width '+c.width+' /Height '+c.height+' /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /'+filter+' /Length '+data.size+' >>',data);
      c.width=1;
      const stream=bytes('q '+(paper.offsetWidth*scale)+' 0 0 '+ht+' '+left+' '+(pageHeight-42.5-Number(ht)).toFixed(3)+' cm /Im Do Q\n'+textLayer+(numbered ? '\nBT /F1 9 Tf 0.36 0.43 0.46 rg 495 18 Td ('+(i+1)+' / '+cuts.length+') Tj ET' : ''));
      obj(id+2,'<< /Length '+stream.length+' >>',stream);
    }
    const start=pos;
    push('xref\n0 '+offsets.length+'\n0000000000 65535 f \n');
    for (const off of offsets.slice(1)) push(String(off).padStart(10,'0')+' 00000 n \n');
    push('trailer\n<< /Size '+offsets.length+' /Root 1 0 R >>\nstartxref\n'+start+'\n%%EOF\n');
    return new Blob(parts,{type:'application/pdf'});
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
  host.dataset.exportVersion='1.4.0';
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
    .formats button{flex:1;padding:10px 5px}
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
  pageOption.append(pageNumbers,el('span','导出页码（PDF 和打印）'));
  const identity=el('label',null,'identity'),documentMode=el('input');
  documentMode.type='checkbox'; documentMode.checked=true;
  identity.append(documentMode,el('span','文档模式（隐藏消息数、编号和署名）'));
  documentMode.onchange=()=>{
    if (nameInput.value===defaultTitle(!documentMode.checked)) nameInput.value=defaultTitle(documentMode.checked);
  };
  const selected=()=>list.filter(m=>m.check.checked);
  function update() {
    const count=selected().length;
    status.textContent=list.length ? '已选 '+count+' / '+list.length+' 条消息' : '暂未找到消息，请打开对话并等待回答加载。';
    all(panel,'.formats button,.print').forEach(b=>b.disabled=busy || !count);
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
  function openPanel() {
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
    const controls=all(panel,'input,button:not(.close)');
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
  for (const [label,type] of [['PDF','pdf'],['Markdown','md'],['PNG 长图','png']]) formats.append(button(label,()=>run(()=>save(type))));
  panel.append(head,nameInput,actions,choices,identity,pageOption,status,formats,button('打印 / 另存为 PDF',()=>run(()=>save('print')),'print'),el('div','长对话可先滚动收集，再核对首尾。文档模式会按顺序合并所选正文，取消勾选可保留对话样式。PDF 支持复制正文和点击链接，超长 PNG 会分段打包。','note'));
  root.append(launch,panel); ensureMounted();
  document.addEventListener('keydown',e=>{
    if(e.altKey && e.shiftKey && !e.ctrlKey && !e.metaKey && e.code==='KeyE' && !e.repeat) {
      e.preventDefault();
      openPanel();
    }
  },true);
  root.addEventListener('keydown',e=>{ if(e.key==='Escape') closePanel(); e.stopPropagation(); });
  if(typeof GM_registerMenuCommand==='function') GM_registerMenuCommand('导出当前对话',openPanel);
  setInterval(()=>{
    ensureMounted();
    if(!panel.hidden && path!==location.pathname) closePanel();
  },800);
})();
