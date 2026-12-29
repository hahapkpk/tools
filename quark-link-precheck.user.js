// ==UserScript==
// @name         夸克网盘链接预检
// @namespace    local.codex
// @version      0.7.1
// @description  扫描当前页面的夸克网盘分享链接，手动批量预检是否有效、是否需要提取码或是否疑似失效。支持从 GitHub 公共白名单文件自动读取启动地址，并在非白名单页面快速退出。
// @author       hahapkpk
// @license      MIT
// @match        https://www.xn--wcv59z.com/*
// @match        https://www.qmp4.com/*
// @downloadURL  https://raw.githubusercontent.com/hahapkpk/tools/main/quark-link-precheck.user.js
// @updateURL    https://raw.githubusercontent.com/hahapkpk/tools/main/quark-link-precheck.user.js
// @connect      drive-h.quark.cn
// @connect      raw.githubusercontent.com
// @run-at       document-idle
// @grant        GM_xmlhttpRequest
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_deleteValue
// @grant        GM_registerMenuCommand
// ==/UserScript==

(function () {
  'use strict';

  // 本地兜底白名单。GitHub 白名单文件不可用时，脚本会回退到这里。
  const LOCAL_FALLBACK_WHITELIST = [
    'https://www.xn--wcv59z.com/',
    'https://www.qmp4.com/'
  ];
  const REMOTE_WHITELIST_URL = 'https://raw.githubusercontent.com/hahapkpk/tools/main/quark-link-precheck.whitelist.json';

  const SCRIPT_ID = 'codex-quark-link-precheck';
  const CACHE_PREFIX = `${SCRIPT_ID}:cache:`;
  const CACHE_TTL = 6 * 60 * 60 * 1000;
  const WHITELIST_CACHE_KEY = `${SCRIPT_ID}:remote-whitelist-cache`;
  const WHITELIST_CACHE_TTL = 30 * 60 * 1000;
  let CONCURRENCY = Number(GM_getValue('concurrency', 6));
  if (!Number.isFinite(CONCURRENCY) || CONCURRENCY < 1) CONCURRENCY = 6;
  let CHECK_INTERVAL = Number(GM_getValue('interval', 200));
  if (!Number.isFinite(CHECK_INTERVAL) || CHECK_INTERVAL < 0) CHECK_INTERVAL = 200;
  let AUTO_START_WHITELIST = LOCAL_FALLBACK_WHITELIST.slice();
  let whitelistSource = 'local';
  const DEBUG = false;

  const QUARK_LINK_RE = /https?:\/\/pan\.quark\.cn\/s\/([A-Za-z0-9_-]{6,})(?:[/?#][^\s"'<>]*)?/gi;
  const NETDISK_TAB_RE = /(百度网盘|夸克网盘|迅雷网盘|UC网盘|123网盘|阿里网盘|天翼网盘|移动云盘|115网盘)/;

  if (window.top !== window.self) return;

  const STATE = {
    idle: { text: '未检测', color: '#64748b', bg: '#f1f5f9' },
    checking: { text: '检测中', color: '#1d4ed8', bg: '#dbeafe' },
    ok: { text: '可用', color: '#047857', bg: '#d1fae5' },
    partial: { text: '部分违规', color: '#b45309', bg: '#fef3c7' },
    passcode: { text: '需提取码', color: '#7c3aed', bg: '#ede9fe' },
    invalid: { text: '失效', color: '#b91c1c', bg: '#fee2e2' },
    unknown: { text: '未知', color: '#475569', bg: '#e2e8f0' },
    error: { text: '检测失败', color: '#be123c', bg: '#ffe4e6' }
  };

  const log = (...args) => DEBUG && console.log(`[${SCRIPT_ID}]`, ...args);

  let links = [];
  let panelVisible = false;
  let settingsVisible = false;
  let checking = false;
  let activationObserver = null;
  let hasRunChecks = false;

  // --- Whitelist helpers ---

  function normalizeWhitelist(list) {
    if (!Array.isArray(list)) return [];
    return list
      .filter(function (pattern) { return typeof pattern === 'string'; })
      .map(function (pattern) { return pattern.trim(); })
      .filter(Boolean);
  }

  function saveWhitelistCache(list) {
    try {
      GM_setValue(WHITELIST_CACHE_KEY, {
        time: Date.now(),
        list: normalizeWhitelist(list)
      });
    } catch (_) {
      // Ignore storage errors.
    }
  }

  function readWhitelistCache() {
    try {
      const cached = GM_getValue(WHITELIST_CACHE_KEY, null);
      if (!cached || typeof cached !== 'object') return null;
      const list = normalizeWhitelist(cached.list);
      const time = Number(cached.time || 0);
      if (!time) return null;
      return { time, list };
    } catch (_) {
      return null;
    }
  }

  function applyWhitelist(list, source) {
    AUTO_START_WHITELIST = normalizeWhitelist(list);
    whitelistSource = source;
  }

  function restoreWhitelistFromCache() {
    const cached = readWhitelistCache();
    if (!cached) {
      applyWhitelist(LOCAL_FALLBACK_WHITELIST, 'local');
      return false;
    }
    applyWhitelist(cached.list, 'remote-cache');
    return Date.now() - cached.time <= WHITELIST_CACHE_TTL;
  }

  async function loadRemoteWhitelist(force) {
    const cached = readWhitelistCache();
    if (!force && cached && Date.now() - cached.time <= WHITELIST_CACHE_TTL) {
      applyWhitelist(cached.list, 'remote-cache');
      return true;
    }

    try {
      const response = await gmRequest({
        url: REMOTE_WHITELIST_URL,
        responseType: 'text',
        headers: { 'Accept': 'application/json, text/plain, */*' }
      });
      if (response.status < 200 || response.status >= 300) {
        throw new Error('HTTP ' + response.status);
      }
      const parsed = safeJson(response.text);
      if (!Array.isArray(parsed)) {
        throw new Error('白名单 JSON 不是数组');
      }
      const nextList = normalizeWhitelist(parsed);
      applyWhitelist(nextList, 'remote-live');
      saveWhitelistCache(nextList);
      return true;
    } catch (err) {
      if (cached) {
        applyWhitelist(cached.list, 'remote-cache');
      } else {
        applyWhitelist(LOCAL_FALLBACK_WHITELIST, 'local');
      }
      log('load remote whitelist failed', err);
      return false;
    }
  }

  /**
   * 按 origin + pathname 前缀匹配。旧实现用 href.indexOf()，
   * 像 https://evil.cn/?next=https://www.qmp4.com/ 这种会被误判为白名单。
   */
  function isInWhitelist() {
    if (!AUTO_START_WHITELIST.length) return false;
    let here;
    try { here = new URL(location.href); } catch (_) { return false; }
    return AUTO_START_WHITELIST.some(function (pattern) {
      if (typeof pattern !== 'string' || !pattern.trim()) return false;
      try {
        const target = new URL(pattern.trim(), location.href);
        return target.origin === here.origin && here.pathname.startsWith(target.pathname);
      } catch (_) {
        return location.href.indexOf(pattern.trim()) !== -1;
      }
    });
  }

  // --- Activation logic ---

  function shouldActivate() {
    // 白名单非空时：仅白名单内的 URL 激活
    if (AUTO_START_WHITELIST.length > 0) {
      return isInWhitelist();
    }

    // 白名单为空时：沿用原有自动检测逻辑
    const host = location.hostname;
    return /xn--wcv59z\.com$/i.test(host) ||
      /教父\.com$/i.test(host) ||
      Boolean(document.querySelector('a[href*="pan.quark.cn/s/"]')) ||
      /夸克网盘|网盘下载/.test((document.body?.innerText || '').slice(0, 5000));
  }

  function normalizeUrl(raw) {
    try {
      const url = new URL(raw, location.href);
      const match = url.href.match(/https?:\/\/pan\.quark\.cn\/s\/([A-Za-z0-9_-]{6,})/i);
      return match ? `https://pan.quark.cn/s/${match[1]}` : '';
    } catch (_) {
      const match = String(raw).match(/https?:\/\/pan\.quark\.cn\/s\/([A-Za-z0-9_-]{6,})/i);
      return match ? `https://pan.quark.cn/s/${match[1]}` : '';
    }
  }

  function extractId(url) {
    return (url.match(/pan\.quark\.cn\/s\/([A-Za-z0-9_-]{6,})/i) || [])[1] || '';
  }

  function nearbyText(anchor) {
    const host = anchor.closest('li, .item, .card, .download, .down, .resource, p, div, tr, article, main') || anchor.parentElement || anchor;
    return [anchor.href, anchor.textContent, host.textContent].filter(Boolean).join(' ');
  }

  /**
   * 只认「提取码 / 访问码 / 分享码」和 URL 里的 pwd=。
   * 旧实现会把「解压密码：1234」「验证码 8888」也当成提取码，导致误报「需提取码」。
   */
  function findPasscode(text) {
    const s = String(text || '');
    const urlPwd = s.match(/[?&](?:pwd|password|passcode)=([A-Za-z0-9]{4,8})/i);
    if (urlPwd) return urlPwd[1];

    const cnPwd = s.match(/(?:提取码|访问码|分享码|提取碼|訪問碼)\s*[：:]?\s*([A-Za-z0-9]{4,8})/);
    return cnPwd ? cnPwd[1] : '';
  }

  function addDirectLink(byId, url, options = {}) {
    const normalized = normalizeUrl(url);
    const id = extractId(normalized);
    if (!id) return null;

    const existing = byId.get(id);
    if (existing) {
      if (options.anchor && !existing.anchors.includes(options.anchor)) {
        existing.anchors.push(options.anchor);
      }
      if (!existing.passcode && options.passcode) {
        existing.passcode = options.passcode;
      }
      return existing;
    }

    const item = {
      id,
      url: normalized,
      passcode: options.passcode || '',
      anchors: options.anchor ? [options.anchor] : [],
      status: 'idle',
      message: options.message || ''
    };
    byId.set(id, item);
    return item;
  }

  function collectLinks() {
    const byId = new Map(links.map((item) => [item.id, item]));

    for (const anchor of document.querySelectorAll('a[href], area[href]')) {
      const raw = `${anchor.href || ''} ${anchor.getAttribute('href') || ''} ${anchor.textContent || ''}`;
      for (const match of raw.matchAll(QUARK_LINK_RE)) {
        addDirectLink(byId, match[0], {
          anchor,
          passcode: findPasscode(nearbyText(anchor))
        });
      }
    }

    const pageText = document.body?.innerText || '';
    for (const match of pageText.matchAll(QUARK_LINK_RE)) {
      const start = Math.max(0, match.index - 80);
      const end = Math.min(pageText.length, match.index + match[0].length + 80);
      addDirectLink(byId, match[0], {
        passcode: findPasscode(pageText.slice(start, end)),
        message: '文本链接'
      });
    }

    for (const el of document.querySelectorAll('[href], [data-url], [data-href], [data-link], [data-clipboard-text], [onclick], script')) {
      const attrText = el.tagName === 'SCRIPT'
        ? el.textContent || ''
        : Array.from(el.attributes || []).map((attr) => attr.value).join(' ');
      for (const match of attrText.matchAll(QUARK_LINK_RE)) {
        addDirectLink(byId, match[0], {
          anchor: el.matches?.('a[href]') ? el : null,
          passcode: findPasscode(`${attrText} ${el.textContent || ''}`),
          message: '隐藏链接'
        });
      }
    }

    links = Array.from(byId.values());
    links.forEach(addBadge);
    return links;
  }

  function addBadge(item) {
    for (const anchor of item.anchors) {
      if (anchor.getAttribute('data-' + SCRIPT_ID)) continue;
      anchor.setAttribute('data-' + SCRIPT_ID, item.id);
      const badge = document.createElement('span');
      badge.className = `${SCRIPT_ID}-badge`;
      badge.dataset.quarkId = item.id;
      badge.textContent = STATE.idle.text;
      anchor.insertAdjacentElement('afterend', badge);
      paintBadge(badge, 'idle');
    }
  }

  function paintBadge(badge, status) {
    const state = STATE[status] || STATE.unknown;
    badge.textContent = state.text;
    badge.style.cssText = [
      'display:inline-flex',
      'align-items:center',
      'margin-left:6px',
      'padding:2px 6px',
      'border-radius:999px',
      'font:12px/1.4 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif',
      `color:${state.color}`,
      `background:${state.bg}`,
      'vertical-align:middle',
      'white-space:nowrap'
    ].join(';');
  }

  let renderTimer = null;
  function scheduleRender() {
    if (renderTimer) return;
    renderTimer = setTimeout(() => {
      renderTimer = null;
      // 设置面板展开时跳过重建，避免正在输入的配置值被整块重渲染冲掉。
      if (!settingsVisible) renderPanel();
    }, 150);
  }

  function updateItem(item, status, message, extra = {}) {
    Object.assign(item, extra, { status, message: message || '' });
    for (const badge of document.querySelectorAll(`.${SCRIPT_ID}-badge[data-quark-id="${cssEscape(item.id)}"]`)) {
      paintBadge(badge, status);
      badge.title = message || '';
    }
    scheduleRender();
  }

  function cacheKey(id, passcode) {
    return `${CACHE_PREFIX}${id}:${passcode || '-'}`;
  }

  async function readCache(item) {
    try {
      const cached = await GM_getValue(cacheKey(item.id, item.passcode), null);
      if (!cached || Date.now() - cached.time > CACHE_TTL) return null;
      return cached.result;
    } catch (_) {
      return null;
    }
  }

  const CACHEABLE_STATUS = new Set(['ok', 'partial', 'invalid', 'passcode']);

  async function writeCache(item, result) {
    // 只缓存终态结果；unknown/error 多为限流等瞬时异常，缓存会把它们钉死到 TTL 过期。
    if (!result || !CACHEABLE_STATUS.has(result.status)) return;
    try {
      await GM_setValue(cacheKey(item.id, item.passcode), { time: Date.now(), result });
    } catch (_) {
      // Ignore storage errors.
    }
  }

  function gmRequest(options) {
    return new Promise((resolve, reject) => {
      GM_xmlhttpRequest({
        method: options.method || 'GET',
        url: options.url,
        data: options.data,
        timeout: options.timeout || 20000,
        responseType: options.responseType || 'json',
        headers: Object.assign({
          'Accept': 'application/json, text/plain, */*'
        }, options.headers || {}),
        onload: (response) => {
          const body = response.response || safeJson(response.responseText) || response.responseText;
          resolve({
            status: response.status,
            body,
            text: response.responseText || '',
            finalUrl: response.finalUrl || options.url
          });
        },
        ontimeout: () => reject(new Error('请求超时')),
        onerror: () => reject(new Error('网络请求失败'))
      });
    });
  }

  function safeJson(text) {
    if (!text || typeof text !== 'string') return null;
    try {
      return JSON.parse(text);
    } catch (_) {
      return null;
    }
  }

  /**
   * 成功与否以业务码为准。旧实现用 message.includes('ok') 判断，
   * 而夸克 token 接口成功时 message 常常是空串，会把「可用」全部判成「未知」。
   */
  function classifyTokenResponse(body) {
    if (!body || typeof body !== 'object') return { status: 'unknown', message: '空响应' };

    const message = String(body.message || '');
    const code = body.code;
    const okCode = code === 0 || code === '0' || (code === undefined && Number(body.status) === 200);

    if (body.data && body.data.stoken && okCode) {
      return { status: 'token', stoken: body.data.stoken, title: body.data.title || '' };
    }

    if (/需要提取码|提取码错误|PASS_CODE/i.test(message)) {
      return {
        status: 'passcode',
        message: /提取码错误|PASS_CODE/i.test(message)
          ? '分享存在，但页面识别到的提取码不正确'
          : '分享存在，但需要提取码'
      };
    }

    if (/不存在|失效|取消|删除|EXPIRED|NOT_FOUND|SENSITIVE/i.test(JSON.stringify(body))) {
      return { status: 'invalid', message: message || '分享失效或不可访问' };
    }

    return { status: 'unknown', message: message || '无法判断 token 响应' };
  }

  function classifyDetailResponse(body) {
    const share = body?.data?.share;
    if (!body || !share) {
      if (/不存在|失效|取消|删除|EXPIRED|NOT_FOUND|SENSITIVE/i.test(JSON.stringify(body || {}))) {
        return { status: 'invalid', message: '分享失效或不可访问' };
      }
      return { status: 'unknown', message: body?.message || '无法读取分享详情' };
    }

    const title = share.title || share.first_file?.file_name || '';
    const fileNum = Number(share.file_num || 0);
    const status = Number(share.status || 0);
    const partial = Boolean(share.partial_violation);

    if (partial && status === 1) {
      return {
        status: 'partial',
        message: title ? `部分文件可能违规：${title}` : '分享可访问，但部分文件可能违规',
        title,
        fileNum
      };
    }

    if (status === 1 || status === 3) {
      return {
        status: partial ? 'partial' : 'ok',
        message: title ? `${title}${fileNum ? `，${fileNum} 个文件` : ''}` : '分享可访问',
        title,
        fileNum
      };
    }

    if (status > 1) {
      return { status: 'invalid', message: title ? `分享状态异常：${title}` : '分享失效或不可访问', title, fileNum };
    }

    return { status: 'unknown', message: title ? `未知分享状态：${title}` : '未知分享状态', title, fileNum };
  }

  function isHttpOk(resp) {
    return resp.status >= 200 && resp.status < 300;
  }

  async function checkOne(item, force = false) {
    if (!force) {
      const cached = await readCache(item);
      if (cached) {
        updateItem(item, cached.status, `${cached.message}（缓存）`, cached);
        return cached;
      }
    }

    updateItem(item, 'checking', '正在请求夸克分享 token');

    const tokenResp = await gmRequest({
      method: 'POST',
      url: 'https://drive-h.quark.cn/1/clouddrive/share/sharepage/token?pr=ucpro&fr=pc',
      headers: { 'Content-Type': 'application/json' },
      data: JSON.stringify({ pwd_id: item.id, passcode: item.passcode || '' })
    });

    // 夸克接口对「分享不存在/已失效/提取码错误」返回 HTTP 404，
    // 业务结果在响应体里，必须先分类响应体，无法识别时才按服务错误抛出。
    const tokenResult = classifyTokenResponse(tokenResp.body);
    if (!isHttpOk(tokenResp) && tokenResult.status !== 'invalid' && tokenResult.status !== 'passcode') {
      throw new Error(`HTTP ${tokenResp.status}`);
    }
    if (tokenResult.status !== 'token') {
      await writeCache(item, tokenResult);
      updateItem(item, tokenResult.status, tokenResult.message, tokenResult);
      return tokenResult;
    }

    updateItem(item, 'checking', '已拿到 token，正在读取分享详情');
    const stoken = encodeURIComponent(tokenResult.stoken);
    const detailResp = await gmRequest({
      url: `https://drive-h.quark.cn/1/clouddrive/share/sharepage/detail?pwd_id=${encodeURIComponent(item.id)}&stoken=${stoken}&_fetch_share=1`
    });

    const detailResult = classifyDetailResponse(detailResp.body);
    if (!isHttpOk(detailResp) && detailResult.status !== 'invalid') {
      throw new Error(`HTTP ${detailResp.status}`);
    }
    await writeCache(item, detailResult);
    updateItem(item, detailResult.status, detailResult.message, detailResult);
    return detailResult;
  }

  async function runChecks(force = false) {
    if (checking) return;
    checking = true;
    try {
      hasRunChecks = true;
      collectLinks();
      panelVisible = true;
      renderPanel();

      const queue = links.filter((item) => force || item.status === 'idle' || item.status === 'unknown' || item.status === 'error');
      let index = 0;

      async function worker() {
        while (index < queue.length) {
          const item = queue[index++];
          try {
            await checkOne(item, force);
          } catch (err) {
            updateItem(item, 'error', err.message || '检测失败');
          }
          await sleep(CHECK_INTERVAL);
        }
      }

      await Promise.all(Array.from({ length: Math.min(CONCURRENCY, queue.length) }, worker));
    } finally {
      checking = false;
      // 扫描结束保持面板展开，否则用户点完「检测」看不到结果列表
      panelVisible = true;
      renderPanel();
    }
  }

  function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  function cssEscape(value) {
    if (window.CSS?.escape) return CSS.escape(value);
    return String(value).replace(/["\\]/g, '\\$&');
  }

  function ensureRoot() {
    let root = document.getElementById(SCRIPT_ID);
    if (root) return root;

    root = document.createElement('div');
    root.id = SCRIPT_ID;
    document.documentElement.appendChild(root);

    const style = document.createElement('style');
    style.textContent = `
      #${SCRIPT_ID} {
        position: fixed;
        right: 14px;
        bottom: 14px;
        z-index: 2147483647;
        font: 13px/1.45 -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
        color: #0f172a;
      }
      #${SCRIPT_ID} button {
        appearance: none;
        border: 1px solid rgba(15, 23, 42, .12);
        background: #2563eb;
        color: #fff;
        border-radius: 7px;
        padding: 7px 10px;
        cursor: pointer;
        font: inherit;
      }
      #${SCRIPT_ID} button.secondary {
        background: #fff;
        color: #0f172a;
      }
      #${SCRIPT_ID} button.danger {
        background: #fff;
        color: #b91c1c;
        border-color: #fecaca;
      }
      #${SCRIPT_ID} .box {
        width: min(440px, calc(100vw - 28px));
        max-height: min(520px, calc(100vh - 96px));
        overflow: auto;
        margin-bottom: 8px;
        padding: 12px;
        border: 1px solid rgba(15, 23, 42, .14);
        border-radius: 8px;
        background: rgba(255,255,255,.96);
        box-shadow: 0 18px 48px rgba(15, 23, 42, .22);
      }
      #${SCRIPT_ID} .row {
        display: grid;
        grid-template-columns: 66px minmax(0, 1fr);
        gap: 8px;
        padding: 8px 0;
        border-top: 1px solid #e2e8f0;
      }
      #${SCRIPT_ID} .row:first-child { border-top: 0; }
      #${SCRIPT_ID} .url {
        color: #334155;
        word-break: break-all;
        font-size: 12px;
      }
      #${SCRIPT_ID} .msg {
        color: #64748b;
        font-size: 12px;
        margin-top: 2px;
      }
      #${SCRIPT_ID} .status {
        justify-self: start;
        align-self: start;
        border-radius: 999px;
        padding: 2px 7px;
        font-size: 12px;
        white-space: nowrap;
      }
      #${SCRIPT_ID} .bar {
        display: flex;
        gap: 8px;
        justify-content: flex-end;
      }
      #${SCRIPT_ID} .wl-item {
        display: flex;
        align-items: center;
        gap: 6px;
        padding: 3px 0;
        font-size: 12px;
        word-break: break-all;
      }
      #${SCRIPT_ID} .wl-item code {
        flex: 1;
        min-width: 0;
        background: #f1f5f9;
        padding: 2px 6px;
        border-radius: 4px;
        color: #334155;
      }
      #${SCRIPT_ID} input[type="text"] {
        padding: 4px 8px;
        border: 1px solid #cbd5e1;
        border-radius: 5px;
        font: inherit;
        font-size: 12px;
      }
      #${SCRIPT_ID} input[type="number"] {
        padding: 2px 6px;
        border: 1px solid #cbd5e1;
        border-radius: 4px;
        font: inherit;
        font-size: 12px;
      }
    `;
    document.documentElement.appendChild(style);
    return root;
  }

  function statusHtml(status) {
    const state = STATE[status] || STATE.unknown;
    return `<span class="status" style="color:${state.color};background:${state.bg}">${state.text}</span>`;
  }

  function renderPanel(notice = '') {
    const root = ensureRoot();
    const total = links.length;
    const counts = links.reduce((acc, item) => {
      acc[item.status] = (acc[item.status] || 0) + 1;
      return acc;
    }, {});

    const done = total - (counts.idle || 0) - (counts.checking || 0);
    const summary = checking
      ? `检测中 ${done}/${total || 0}`
      : hasRunChecks
        ? `夸克预检 ${counts.ok || 0}/${total || 0}`
        : `检测夸克链接${total ? ` ${total}` : ''}`;
    const rows = links.map((item) => `
      <div class="row">
        ${statusHtml(item.status)}
        <div>
          <a class="url" href="${escapeAttr(item.url)}" target="_blank" rel="noreferrer noopener">${escapeHtml(item.url)}</a>
          ${item.passcode ? `<div class="msg">提取码：${escapeHtml(item.passcode)}</div>` : ''}
          ${item.message ? `<div class="msg">${escapeHtml(item.message)}</div>` : ''}
        </div>
      </div>
    `).join('');

    root.innerHTML = `
      ${panelVisible ? `
        <div class="box">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:8px">
            <strong>夸克链接预检${AUTO_START_WHITELIST.length ? ' 🔒' : ''}</strong>
            <div style="display:flex;align-items:center;gap:8px">
              <span style="color:#64748b;font-size:12px">${checking ? '检测中...' : '空闲'}</span>
              <button class="secondary" data-action="settings" style="padding:2px 7px;font-size:12px">⚙</button>
            </div>
          </div>
          ${settingsVisible ? `
            <div style="margin-bottom:10px;padding:10px;background:#f8fafc;border-radius:6px;border:1px solid #e2e8f0;color:#475569;font-size:12px">
              ${AUTO_START_WHITELIST.length
                ? `自动启动白名单已启用，共 ${AUTO_START_WHITELIST.length} 条。当前来源：${whitelistSource === 'remote-live' ? 'GitHub 实时白名单' : whitelistSource === 'remote-cache' ? 'GitHub 缓存白名单' : '脚本内本地兜底白名单'}。`
                : '自动启动白名单为空，当前使用页面内容自动识别模式。'}
              <div style="margin-top:6px;word-break:break-all;color:#64748b">${escapeHtml(REMOTE_WHITELIST_URL)}</div>
            </div>
            <div style="margin-bottom:10px;padding:10px;background:#f8fafc;border-radius:6px;border:1px solid #e2e8f0">
              <div style="display:grid;grid-template-columns:auto 1fr;gap:6px 10px;align-items:center;font-size:12px">
                <label>并发线程数</label>
                <input data-setting="concurrency" type="number" min="1" max="20" value="${CONCURRENCY}" style="width:60px">
                <label>检测间隔(ms)</label>
                <input data-setting="interval" type="number" min="0" max="2000" value="${CHECK_INTERVAL}" style="width:60px">
              </div>
              <button data-action="save-settings" style="margin-top:8px;padding:3px 10px;font-size:12px;background:#2563eb;color:#fff;border:0;border-radius:5px;cursor:pointer">保存</button>
            </div>
          ` : ''}
          ${notice ? `<div style="margin-bottom:8px;color:#b45309;background:#fef3c7;border-radius:6px;padding:7px">${escapeHtml(notice)}</div>` : ''}
          ${total ? rows : '<div style="color:#64748b">当前页面没有识别到夸克网盘链接。</div>'}
        </div>
      ` : ''}
      <div class="bar">
        ${panelVisible ? '<button class="secondary" data-action="toggle">收起</button>' : '<button class="secondary" data-action="toggle">展开</button>'}
        <button data-action="scan">${escapeHtml(summary)}</button>
      </div>
    `;

    root.querySelector('[data-action="toggle"]')?.addEventListener('click', () => {
      panelVisible = !panelVisible;
      renderPanel();
    });

    root.querySelector('[data-action="scan"]')?.addEventListener('click', () => {
      runChecks(false);
    });

    root.querySelector('[data-action="settings"]')?.addEventListener('click', () => {
      settingsVisible = !settingsVisible;
      renderPanel();
    });

    root.querySelector('[data-action="save-settings"]')?.addEventListener('click', () => {
      const c = Number(root.querySelector('[data-setting="concurrency"]')?.value);
      const i = Number(root.querySelector('[data-setting="interval"]')?.value);
      if (c >= 1 && c <= 20) { CONCURRENCY = c; GM_setValue('concurrency', c); }
      if (i >= 0 && i <= 2000) { CHECK_INTERVAL = i; GM_setValue('interval', i); }
      settingsVisible = false;
      renderPanel();
    });
  }

  function isVisible(el) {
    if (!el || !el.isConnected) return false;
    const style = window.getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) {
      return false;
    }
    return Boolean(el.offsetWidth || el.offsetHeight || el.getClientRects().length);
  }

  function insertInlineButton() {
    if (document.getElementById(`${SCRIPT_ID}-inline`)) return;
    if (!document.body) return;

    const textNodes = [];
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_ELEMENT);
    while (walker.nextNode()) {
      const el = walker.currentNode;
      const text = el.textContent?.trim();
      if ((text === '网盘下载' || text === '夸克网盘') && isVisible(el)) {
        textNodes.push(el);
      }
    }

    const target = textNodes[0] || document.querySelector('main, body');
    if (!target) return;

    const btn = document.createElement('button');
    btn.id = `${SCRIPT_ID}-inline`;
    btn.type = 'button';
    btn.textContent = '检测夸克链接';
    btn.style.cssText = [
      'appearance:none',
      'border:0',
      'background:#2563eb',
      'color:#fff',
      'border-radius:7px',
      'padding:8px 12px',
      'margin:8px 0 8px 10px',
      'cursor:pointer',
      'font:14px/1.2 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif',
      'vertical-align:middle',
      'box-shadow:0 2px 8px rgba(37,99,235,.22)'
    ].join(';');
    btn.addEventListener('click', () => runChecks(false));

    // “网盘下载”常是 button/span，appendChild 会把按钮嵌进去（非法嵌套，
    // 且点击会冒泡触发站点自己的按钮），改为插在目标元素之后。
    if (target === document.body || !target.parentElement) {
      target.appendChild(btn);
    } else {
      target.insertAdjacentElement('afterend', btn);
    }
  }

  function escapeHtml(value) {
    return String(value).replace(/[&<>"']/g, (ch) => ({
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;'
    }[ch]));
  }

  function escapeAttr(value) {
    return escapeHtml(value).replace(/`/g, '&#96;');
  }

  async function clearCache() {
    const items = collectLinks();
    await Promise.all(items.map((item) => GM_deleteValue(cacheKey(item.id, item.passcode))));
    items.forEach((item) => updateItem(item, 'idle', ''));
    renderPanel();
  }

  function waitForActivation() {
    if (activationObserver) return;
    if (!document.body && !document.documentElement) return;

    activationObserver = new MutationObserver(() => {
      if (!shouldActivate()) return;
      activationObserver.disconnect();
      activationObserver = null;
      activate();
    });
    activationObserver.observe(document.body || document.documentElement, { childList: true, subtree: true });
    setTimeout(() => {
      if (!activationObserver) return;
      activationObserver.disconnect();
      activationObserver = null;
    }, 10000);
  }

  function isActiveTab(el) {
    return /\b(active|on|current|selected)\b/i.test(String(el.className || '')) ||
      el.getAttribute('aria-selected') === 'true';
  }

  function findQuarkTab() {
    const candidates = Array.from(document.querySelectorAll('li, button, a, [role="tab"], [data-tab], [data-target]'));
    return candidates.find((el) => {
      const text = el.textContent?.trim().replace(/\s+/g, '') || '';
      if (!/^夸克网盘/.test(text) || text.length > 12) return false;
      const groupText = el.parentElement?.textContent || '';
      return NETDISK_TAB_RE.test(groupText);
    }) || null;
  }

  function hasMultipleNetdiskTabs(tab) {
    const groupText = tab?.parentElement?.textContent || '';
    const matched = groupText.match(new RegExp(NETDISK_TAB_RE.source, 'g')) || [];
    return new Set(matched).size > 1;
  }

  // 站点改版后，网盘筛选项（含「夸克网盘」）默认折叠在顶部「网盘 / 网盘资源」大标签下，
  // 未点开时 DOM 里根本没有这些筛选项。这里先定位顶部的网盘大标签。
  function findNetdiskMainTab() {
    const norm = (el) => el.textContent?.trim().replace(/\s+/g, '') || '';
    const isNetdiskTab = (text) => /^网盘/.test(text) && !/^网盘(下载|分享)/.test(text) && text.length <= 10;
    const allTabs = Array.from(document.querySelectorAll('ul.all-tabs > li, [role="tablist"] > [role="tab"]'));
    const fromAllTabs = allTabs.find((el) => isNetdiskTab(norm(el)) && isVisible(el));
    if (fromAllTabs) return fromAllTabs;
    const candidates = Array.from(document.querySelectorAll('li, button, a, [role="tab"], [data-tab], [data-target]'));
    return candidates.find((el) => isNetdiskTab(norm(el)) && isVisible(el)) || null;
  }

  function autoSelectQuarkTab() {
    const tab = findQuarkTab();
    if (tab && isVisible(tab) && hasMultipleNetdiskTabs(tab)) {
      if (isActiveTab(tab)) return true;
      tab.click();
      log('selected quark tab', tab.textContent?.trim());
      return true;
    }
    // 找不到可见的「夸克网盘」筛选项：先点开顶部的「网盘」大标签，
    // 待筛选项渲染出来后再选中「夸克网盘」。
    const mainTab = findNetdiskMainTab();
    if (mainTab && !isActiveTab(mainTab)) {
      mainTab.click();
      log('opened netdisk main tab', mainTab.textContent?.trim());
    }
    return false;
  }

  function normalizeRenameTitle(title) {
    return String(title || '')
      .replace(/[\u0000-\u001f\u007f]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  /**
   * 影片名取详情页的 H1，而不是资源行的链接文字。
   * 资源行文字是上传者自己起的分享名，经常被改成「人姓本授」这类规避关键词的写法；
   * 这里与移动版 0.7.1 的实现保持一致。
   */
  function getMovieTitleFromPage() {
    // 限定一级标题，避免抓到下方网盘资源的发布标题或下载文件夹名
    const heading = document.querySelector('h1, [role="heading"][aria-level="1"]');
    const title = normalizeRenameTitle(heading?.textContent || '');
    if (title) return title;

    // 详情页异常时才使用 Open Graph 标题；去掉常见站点后缀，避免写入「 - 教父」等站名
    const ogTitle = document.querySelector('meta[property="og:title"], meta[name="og:title"]')?.getAttribute('content') || '';
    return normalizeRenameTitle(ogTitle).replace(/\s*[-_|｜]\s*[^-_|｜]+$/, '').trim();
  }

  function activate() {
    document.documentElement.setAttribute('data-' + SCRIPT_ID, '1');

    // 新版站点把网盘筛选项折叠在顶部「网盘」大标签下，需要先点开再选「夸克网盘」；
    // 观察 + 轮询双保险，直到筛选项出现并选中为止。
    if (!autoSelectQuarkTab()) {
      let quarkTimer = null;
      const tabOb = new MutationObserver(() => {
        if (autoSelectQuarkTab() && quarkTimer) { clearInterval(quarkTimer); quarkTimer = null; tabOb.disconnect(); }
      });
      tabOb.observe(document.body || document.documentElement, { childList: true, subtree: true });
      quarkTimer = setInterval(() => {
        if (autoSelectQuarkTab()) { clearInterval(quarkTimer); quarkTimer = null; tabOb.disconnect(); }
      }, 250);
      setTimeout(() => { if (quarkTimer) { clearInterval(quarkTimer); quarkTimer = null; } tabOb.disconnect(); }, 10000);
    }

    collectLinks();
    insertInlineButton();
    renderPanel();
    log('links', links);

    // 站点 DOM 变动很频繁，这里必须 debounce，否则每次 mutation 都会做一次
    // 全量 querySelectorAll + innerText（强制 layout）
    let refreshTimer = null;
    const observer = new MutationObserver(() => {
      if (checking || refreshTimer) return;
      refreshTimer = setTimeout(() => {
        refreshTimer = null;
        if (checking) return;
        const before = links.length;
        autoSelectQuarkTab();
        collectLinks();
        insertInlineButton();
        if (links.length !== before) renderPanel();
      }, 400);
    });
    observer.observe(document.body || document.documentElement, { childList: true, subtree: true });

    document.addEventListener('click', (e) => {
      const a = e.target?.closest?.('a[href*="pan.quark.cn/s/"]');
      if (!a) return;
      try {
        const linkText = (a.textContent || '').trim().replace(/\s+/g, ' ');
        const title = getMovieTitleFromPage() || linkText;
        const url = new URL(a.href);
        url.hash = '/list/share?_title=' + encodeURIComponent(title);
        a.href = url.toString();
        // 方便排查：取到的标题和链接文字不一致时打一行日志
        if (title !== linkText) {
          console.info('[quark-precheck] 标题：', title, '｜链接文字：', linkText);
        }
      } catch (_) {}
    }, true);
  }

  async function init() {
    if (document.documentElement.getAttribute('data-' + SCRIPT_ID)) return;

    GM_registerMenuCommand('夸克链接预检：重新检测', () => runChecks(true));
    GM_registerMenuCommand('夸克链接预检：清除本页缓存', clearCache);

    const cacheFresh = restoreWhitelistFromCache();

    if (shouldActivate()) {
      activate();
    } else {
      // 页面内容（或 SPA 路由）稍后才出现夸克链接时，观察 10 秒内是否转为可激活。
      waitForActivation();
    }

    // 白名单刷新放后台，不要阻塞页面激活（旧实现会 await，GitHub 慢时页面要等 20 秒）
    if (!cacheFresh) {
      loadRemoteWhitelist(false).then(() => {
        if (document.documentElement.getAttribute('data-' + SCRIPT_ID)) return;
        if (shouldActivate()) activate();
      });
    }
  }

  init();
})();
