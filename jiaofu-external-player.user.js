// ==UserScript==
// @name         教父播放页 - 本地播放器
// @namespace    flywind.local
// @version      1.1.2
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
    status.textContent = '';
    // Browsers require the operating system to have a handler registered for the scheme.
    location.href = player === 'potplayer'
      ? 'potplayer://' + encodeURI(url)
      : 'SenPlayer://x-callback-url/play?url=' + encodeURIComponent(url);
  }

  const box = document.createElement('div');
  box.style.cssText = 'position:fixed;right:8px;bottom:calc(8px + env(safe-area-inset-bottom));z-index:2147483647;padding:4px;background:#20242bee;color:#fff;border-radius:7px;box-shadow:0 3px 12px #0005;font:12px/1.4 sans-serif;max-width:min(280px,85vw)';
  const status = document.createElement('div');
  status.style.cssText = 'font-size:12px;color:#ddd';
  const isIOS = /iPhone|iPad|iPod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const players = isIOS ? [['SenPlayer', 'senplayer']] : [['PotPlayer', 'potplayer'], ['SenPlayer', 'senplayer']];
  for (const [text, player] of players) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = text;
    button.style.cssText = 'border:0;border-radius:4px;background:#2563eb;color:white;padding:6px 8px;margin-right:4px;font:inherit;cursor:pointer;touch-action:manipulation';
    button.addEventListener('click', () => launch(player));
    box.append(button);
  }
  const copy = document.createElement('button');
  copy.type = 'button';
  copy.textContent = '复制地址';
  copy.style.cssText = 'border:0;border-radius:4px;background:#475569;color:white;padding:6px 8px;font:inherit;cursor:pointer;touch-action:manipulation';
  copy.addEventListener('click', async () => {
    const url = videoUrl();
    if (!url) { status.textContent = '未找到视频地址，请等待页面加载或切换线路'; return; }
    try { await navigator.clipboard.writeText(url); status.textContent = '已复制视频地址'; }
    catch (_) { status.textContent = '复制失败，请检查浏览器剪贴板权限'; }
  });
  box.append(copy, status);
  (document.body || document.documentElement).append(box);
})();
