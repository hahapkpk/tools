// ==UserScript==
// @name         教父播放页 · 本地播放器
// @namespace    flywind.local
// @version      1.3.0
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
    function add(value, base, entry) {
      const u = httpUrl(value, base);
      if (!u || !MEDIA.test(u.pathname)) return;
      const previous = found.get(u.href);
      if (!previous || entry.rank > previous.rank ||
          (entry.rank === previous.rank && entry.time > previous.time)) {
        found.set(u.href, { href: u.href, ...entry });
      }
    }
    function scan(doc, depth) {
      const clock = doc.defaultView?.performance;
      for (const v of doc.querySelectorAll('video')) {
        if (v.mediaKeys) continue;
        const active = !v.paused && !v.ended && v.readyState >= 2;
        add(v.currentSrc, doc.baseURI, { label: '当前视频', rank: active ? 4 : 3, time: 0 });
        for (const value of [v.getAttribute('src'), ...Array.from(v.querySelectorAll('source[src]'), s => s.getAttribute('src'))]) {
          add(value, doc.baseURI, { label: '视频标签', rank: 1, time: 0 });
        }
      }
      if (canReadTiming && clock) {
        for (const entry of clock.getEntriesByType('resource')) {
          add(entry.name, undefined, { label: '已加载资源', rank: 2, time: (clock.timeOrigin || 0) + entry.startTime });
        }
      }
      if (depth < 2) for (const frame of doc.querySelectorAll('iframe')) {
        try { if (frame.contentDocument) scan(frame.contentDocument, depth + 1); } catch {}
      }
    }
    scan(document, 0);
    return [...found.values()].sort((a, b) => b.rank - a.rank || b.time - a.time).slice(0, 20);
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
  style.textContent += '.launch{display:grid;place-items:center;margin-left:auto;width:36px;height:36px;padding:0;border:0;border-radius:50%;background:transparent}.launch:hover .glyph,.launch:focus-visible .glyph{background:#173d5e}.glyph{display:grid;place-items:center;width:28px;height:28px;border-radius:50%;background:#253543ed;color:#fff;box-shadow:0 1px 5px #0004;font:12px/1 system-ui,sans-serif}.touch{width:44px;height:44px}';
  style.textContent += '.launch{cursor:grab;touch-action:none;user-select:none;-webkit-user-select:none;-webkit-touch-callout:none}.launch.dragging{cursor:grabbing}.glyph{pointer-events:none}section{box-sizing:border-box;position:absolute;right:0;bottom:100%;width:min(320px,calc(100vw - 20px));max-height:65vh;overflow:auto}section.open-right{left:0;right:auto}section.open-down{bottom:auto;top:100%;margin:8px 0 0}';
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
    el.addEventListener('click', e => { if (e.isTrusted) handler(e); });
    return el;
  }

  function refresh(autoOpen) {
    const candidates = findMedia();
    if (autoOpen && candidates.length) {
      box.hidden = true;
      return launch(new URL(candidates[0].href));
    }
    alignPanel();
    box.hidden = false;
    list.replaceChildren();
    note.textContent = candidates.length
      ? '请选择正片地址，也可以手动粘贴直链。'
      : '没找到直链。先在原网页点播放几秒，再点重新识别；换集后也可刷新页面。';
    for (const { href, label } of candidates) {
      const u = new URL(href);
      const caption = u.hostname + ' · ' + (u.pathname.split('/').pop() || u.pathname).slice(0, 70);
      const li = document.createElement('li');
      li.append(button(label + '：' + caption, () => launch(u)));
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
  const POSITION_KEY = 'flywind-player-position-v1';
  let gesture = null;
  let blockClick = false;
  let position = null;
  try {
    const saved = JSON.parse(window.localStorage.getItem(POSITION_KEY));
    if (saved && Number.isFinite(saved.x) && Number.isFinite(saved.y)) position = saved;
  } catch {}

  const trigger = button('', () => {
    if (!blockClick && !gesture?.moved) refresh(true);
  });
  trigger.className = ios ? 'launch touch' : 'launch';
  trigger.title = '用 ' + player + ' 播放（可拖动）';
  trigger.setAttribute('aria-label', trigger.title);
  const glyph = document.createElement('span');
  glyph.className = 'glyph';
  glyph.textContent = '▶';
  glyph.setAttribute('aria-hidden', 'true');
  trigger.append(glyph);
  function viewport() {
    const { clientWidth, clientHeight } = document.documentElement;
    return { width: clientWidth, height: clientHeight };
  }

  function bounds() {
    const view = viewport();
    const rect = trigger.getBoundingClientRect();
    return { x: Math.max(0, view.width - rect.width - 16), y: Math.max(0, view.height - rect.height - 16) };
  }

  function place() {
    if (!position) return;
    const limit = bounds();
    host.style.left = (8 + position.x * limit.x) + 'px';
    host.style.top = (8 + position.y * limit.y) + 'px';
    host.style.right = host.style.bottom = 'auto';
    if (!box.hidden) alignPanel();
  }

  function alignPanel() {
    const rect = trigger.getBoundingClientRect();
    const view = viewport();
    box.classList.toggle('open-right', rect.left + rect.width / 2 < view.width / 2);
    box.classList.toggle('open-down', rect.top + rect.height / 2 < view.height / 2);
  }

  trigger.addEventListener('pointerdown', e => {
    if (!e.isTrusted || !e.isPrimary || e.button !== 0 || gesture) return;
    const rect = trigger.getBoundingClientRect();
    blockClick = false;
    gesture = { id: e.pointerId, x: e.clientX, y: e.clientY, left: rect.left, top: rect.top, moved: false };
    try { trigger.setPointerCapture(e.pointerId); } catch {}
  });
  trigger.addEventListener('pointermove', e => {
    if (!e.isTrusted || !gesture || e.pointerId !== gesture.id) return;
    const dx = e.clientX - gesture.x;
    const dy = e.clientY - gesture.y;
    if (!gesture.moved && Math.hypot(dx, dy) < 7) return;
    gesture.moved = true;
    blockClick = true;
    trigger.classList.add('dragging');
    box.hidden = true;
    const limit = bounds();
    const fraction = (pixel, max) => max ? Math.min(1, Math.max(0, (pixel - 8) / max)) : 0;
    position = { x: fraction(gesture.left + dx, limit.x), y: fraction(gesture.top + dy, limit.y) };
    place();
  });
  function endDrag(e) {
    if (!e.isTrusted || !gesture || e.pointerId !== gesture.id) return;
    if (gesture.moved) {
      try { window.localStorage.setItem(POSITION_KEY, JSON.stringify(position)); } catch {}
    }
    gesture = null;
    trigger.classList.remove('dragging');
  }
  for (const event of ['pointerup', 'pointercancel', 'lostpointercapture']) {
    trigger.addEventListener(event, endDrag);
  }
  trigger.addEventListener('keydown', e => {
    if (e.isTrusted && !gesture && (e.key === 'Enter' || e.key === ' ')) blockClick = false;
  });
  if (!ios) trigger.addEventListener('contextmenu', e => {
    if (!e.isTrusted) return;
    e.preventDefault();
    if (!gesture?.moved) refresh(false);
  });
  ui.append(style, box, trigger);
  document.body.append(host);
  if (position) {
    const clamp = v => Math.min(1, Math.max(0, v));
    position = { x: clamp(position.x), y: clamp(position.y) };
    place();
  }
  window.addEventListener('resize', () => {
    place();
    if (!box.hidden) alignPanel();
  });
})();
