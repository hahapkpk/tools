// ==UserScript==
// @name         教父播放页 · 本地播放器
// @namespace    flywind.local
// @version      1.1.0
// @description  识别网页已加载的 MP4/HLS，手动点击交给 PotPlayer 或 SenPlayer。
// @match        https://www.xn--wcv59z.com/py/*
// @match        https://xn--wcv59z.com/py/*
// @run-at       document-idle
// @noframes
// @grant        none
// ==/UserScript==

(() => {
  'use strict';
  const ID = 'flywind-local-player-v1';
  const MEDIA = /\.(?:mp4|m3u8|webm|m4v)$/i;
  const ua = navigator.userAgent;
  const ios = /iPhone|iPad|iPod/i.test(ua) ||
    (/Macintosh/i.test(ua) && navigator.maxTouchPoints > 1);
  const os = ios ? 'ios' : /Windows/i.test(ua) ? 'win' : /Macintosh/i.test(ua) ? 'mac' : '';
  if (!os || window !== window.top || document.getElementById(ID) || !document.body) return;
  // 站内无刷新换集后，不把旧集的网络地址当成当前集。
  const initialPath = location.pathname + location.search;

  function httpUrl(value, base) {
    if (typeof value !== 'string' || !value.trim()) return null;
    if (!base && !/^https?:\/\//i.test(value.trim())) return null;
    try {
      const u = new URL(value, base);
      if (!/^https?:$/.test(u.protocol) || u.username || u.password) return null;
      u.hash = '';
      return u;
    } catch { return null; }
  }

  function findMedia() {
    const found = new Map();
    const canReadTiming = location.pathname + location.search === initialPath;
    function scan(doc, depth) {
      for (const v of doc.querySelectorAll('video')) {
        if (v.mediaKeys) continue;
        const add = value => {
          const u = httpUrl(value, doc.baseURI);
          if (u && MEDIA.test(u.pathname)) found.set(u.href, '视频标签');
        };
        add(v.currentSrc);
        add(v.getAttribute('src'));
        for (const s of v.querySelectorAll('source[src]')) add(s.getAttribute('src'));
      }
      if (canReadTiming) {
        const entries = doc.defaultView?.performance.getEntriesByType('resource') || [];
        for (const entry of [...entries].reverse()) {
          const u = httpUrl(entry.name);
          if (u && MEDIA.test(u.pathname) && !found.has(u.href)) found.set(u.href, '已加载资源');
        }
      }
      if (depth < 2) for (const frame of doc.querySelectorAll('iframe')) {
        try { if (frame.contentDocument) scan(frame.contentDocument, depth + 1); } catch {}
      }
    }
    scan(document, 0);
    return [...found.entries()].slice(0, 20);
  }

  function launch(url) {
    // 直接在用户点击回调中跳转，不等待网络或定时器，保留 Safari 的用户手势。
    // 已由 URL 规范化；不拼接命令、标题、引用头、Cookie 或其它参数。
    const safe = url.href.replace(/"/g, '%22');
    location.href = os === 'win'
      ? 'potplayer://' + safe
      : 'senplayer://x-callback-url/play?url=' + encodeURIComponent(safe);
  }

  const player = os === 'win' ? 'PotPlayer' : 'SenPlayer';
  const host = document.createElement('div');
  host.id = ID;
  host.style.cssText = 'all:initial;position:fixed;right:18px;bottom:76px;z-index:2147483647';
  if (ios) {
    host.style.bottom = 'calc(64px + env(safe-area-inset-bottom, 0px))';
    host.style.right = 'calc(12px + env(safe-area-inset-right, 0px))';
  }
  const ui = host.attachShadow({ mode: 'closed' });
  const style = document.createElement('style');
  style.textContent = 'button,input{font:inherit}button{cursor:pointer;padding:7px 10px;color:#102029;background:#e7f2ff;border:1px solid #bacce0;border-radius:8px}button:focus-visible,input:focus-visible{outline:2px solid #2487ff}section{margin-bottom:8px;padding:12px;max-width:min(330px,85vw);border-radius:10px;background:#fff;color:#182534;box-shadow:0 3px 16px #0004}section[hidden]{display:none}ul{padding-left:0;list-style:none;max-height:35vh;overflow:auto}li button{margin-bottom:4px;text-align:left;overflow-wrap:anywhere}input{width:95%;padding:5px;margin:5px 0}p{margin:0 0 8px}:host{font:14px/1.5 system-ui,sans-serif}';
  if (ios) style.textContent += 'button{min-height:44px}input{font-size:16px}';
  const box = document.createElement('section');
  box.hidden = true;
  box.setAttribute('aria-label', '选择视频地址');
  const note = document.createElement('p');
  note.setAttribute('aria-live', 'polite');
  const list = document.createElement('ul');

  function button(label, handler) {
    const el = document.createElement('button');
    el.type = 'button';
    el.textContent = label;
    el.addEventListener('click', e => { if (e.isTrusted) handler(); });
    return el;
  }

  function refresh(autoOpen) {
    const candidates = findMedia();
    if (autoOpen && candidates.length === 1) return launch(new URL(candidates[0][0]));
    box.hidden = false;
    list.replaceChildren();
    note.textContent = candidates.length
      ? '请选择正片地址，也可以手动粘贴直链。'
      : '没找到直链。先在原网页点播放几秒，再点重新识别；换集后也可刷新页面。';
    for (const [href, source] of candidates) {
      const u = new URL(href);
      const caption = u.hostname + ' · ' + (u.pathname.split('/').pop() || u.pathname).slice(0, 70);
      const li = document.createElement('li');
      li.append(button(source + '：' + caption, () => launch(u)));
      list.append(li);
    }
  }

  const input = document.createElement('input');
  input.type = 'url';
  input.placeholder = '粘贴 HTTP(S) 视频直链';
  input.setAttribute('aria-label', '视频直链');
  box.append(note, button('重新识别', () => refresh(false)), list, input,
    button('播放此直链', () => {
      const url = httpUrl(input.value);
      if (url) launch(url);
      else note.textContent = '请输入完整的 HTTP(S) 视频直链，不是播放页网址。';
    }),
    button('关闭', () => { box.hidden = true; }));
  ui.append(style, box, button('用 ' + player + ' 打开', () => refresh(true)));
  document.body.append(host);
})();
