// ==UserScript==
// @name         教父播放页 - 本地播放器
// @namespace    flywind.local
// @version      1.1.1
// @description  将教父播放页的当前视频地址交给 PotPlayer 或 SenPlayer，支持 iPhone。
// @match        https://www.xn--wcv59z.com/py/*
// @downloadURL  https://raw.githubusercontent.com/hahapkpk/tools/main/jiaofu-external-player.user.js
// @updateURL    https://raw.githubusercontent.com/hahapkpk/tools/main/jiaofu-external-player.user.js
// @run-at       document-idle
// @grant        none
// ==/UserScript==

(function () {
  'use strict';
  if (window.top !== window.self) return;

  function videoUrl() {
    const candidates = [...document.querySelectorAll('video source[src], video[src]')]
      .map(el => el.currentSrc || el.src || el.getAttribute('src'));
    for (const value of candidates) {
      try {
        const url = new URL(value, location.href);
        if (url.protocol === 'http:' || url.protocol === 'https:') return url.href;
      } catch (_) {}
    }
    return '';
  }

  function launch(player) {
    const url = videoUrl();
    if (!url) {
      status.textContent = '未找到视频地址，请等待页面加载或切换线路';
      return;
    }
    status.textContent = '正在请求打开播放器，请在浏览器提示中允许';
    // Browsers require the operating system to have a handler registered for the scheme.
    location.href = player === 'potplayer'
      ? 'potplayer://' + encodeURI(url)
      : 'SenPlayer://x-callback-url/play?url=' + encodeURIComponent(url);
  }

  const box = document.createElement('div');
  box.style.cssText = 'position:fixed;right:12px;bottom:calc(12px + env(safe-area-inset-bottom));z-index:2147483647;padding:10px;background:#20242bee;color:#fff;border-radius:9px;box-shadow:0 3px 16px #0006;font:13px/1.4 sans-serif;max-width:min(320px,85vw)';
  const label = document.createElement('div');
  label.textContent = '本地播放器';
  label.style.cssText = 'font-weight:bold;margin-bottom:6px';
  box.append(label);
  const status = document.createElement('div');
  status.style.cssText = 'font-size:12px;margin-top:6px;color:#ddd';
  const isIOS = /iPhone|iPad|iPod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const players = isIOS ? [['SenPlayer', 'senplayer']] : [['PotPlayer', 'potplayer'], ['SenPlayer', 'senplayer']];
  for (const [text, player] of players) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = text;
    button.style.cssText = 'border:0;border-radius:5px;background:#2563eb;color:white;padding:10px 12px;min-height:44px;margin-right:6px;cursor:pointer;touch-action:manipulation';
    button.addEventListener('click', () => launch(player));
    box.append(button);
  }
  const copy = document.createElement('button');
  copy.type = 'button';
  copy.textContent = '复制地址';
  copy.style.cssText = 'border:0;border-radius:5px;background:#475569;color:white;padding:10px 12px;min-height:44px;cursor:pointer;touch-action:manipulation';
  copy.addEventListener('click', async () => {
    const url = videoUrl();
    if (!url) { status.textContent = '未找到视频地址，请等待页面加载或切换线路'; return; }
    try { await navigator.clipboard.writeText(url); status.textContent = '已复制视频地址'; }
    catch (_) { status.textContent = '复制失败，请检查浏览器剪贴板权限'; }
  });
  box.append(copy, status);
  (document.body || document.documentElement).append(box);
})();
