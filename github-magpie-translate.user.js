// ==UserScript==
// @name         GitHub MAGPIE 翻译
// @namespace    https://github.com/hahapkpk
// @version      1.0.0
// @description  在 GitHub 调用本机 MAGPIE 网关模型翻译 README、Issue/PR/评论与可选界面文本；批量并发、视口优先、本地缓存、双语对照、代码/链接占位符保护。
// @author       Flywind
// @license      MIT
// @match        https://github.com/*
// @run-at       document-idle
// @grant        GM_xmlhttpRequest
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_registerMenuCommand
// @grant        GM_addStyle
// @connect      127.0.0.1
// @connect      localhost
// @updateURL    https://cdn.jsdelivr.net/gh/hahapkpk/tools@main/github-magpie-translate.user.js
// @downloadURL  https://cdn.jsdelivr.net/gh/hahapkpk/tools@main/github-magpie-translate.user.js
// @homepageURL  https://github.com/hahapkpk/tools
// @supportURL   https://github.com/hahapkpk/tools/issues
// ==/UserScript==

/*
 * 页面结构与关键约定（2026-12 实测）：
 * - 正文块：README、Issue/PR 描述、评论、Wiki、Release notes 均位于 `.markdown-body`。
 *   抽取 `p, li, h1-h6, td, th, blockquote, figcaption` 的“直接行内片段”（遇块级子元素 flush 不递归），避免 `<li>` 与嵌套 `<p>/<ul>` 重复抽取。
 * - 标题：`.js-issue-title`, `bdi.js-issue-title`, `.gh-header-title .markdown-title`, `[data-testid="issue-title"]`, `.search-title`。
 * - 行内保护：`code, kbd, samp, a, img, svg, .octicon, br` 映射为 `⟦0⟧` 占位符发给模型；译文按 `⟦n⟧` 切分并 `cloneNode(true)` 回填，
 *   双语模式插入兄弟/后置 `<span class="magpie-zh" data-magpie-zh="1">`，原文 DOM 完全不动；纯译文模式用 Comment 锚点 + DocumentFragment 保存原节点，切回时可无损恢复。
 * - MAGPIE 网关：http://127.0.0.1:3425/v1/chat/completions，Bearer `magpie`。
 *   实测带 `Origin: https://github.com` 会被 403 拒绝；`GM_xmlhttpRequest` 走扩展后台（无 Origin 或 chrome-extension:// Origin）返回 200。
 *   默认模型 `doubao/deepseek-v4.1-flash`（实测 reasoning:none 生效，rt=0，JSON 稳定），遇到额度/权限类错误自动切备用 `doubao/minimax-m4-highspeed`。
 * - GitHub 是 Turbo SPA：监听 `turbo:load` / `turbo:render` + 防抖 MutationObserver（忽略自身注入节点）。
 */

(function () {
  'use strict';

  if (window.__ghMagpieLoaded) return;
  window.__ghMagpieLoaded = true;

  const DEFAULTS = {
    mode: 'bilingual', // bilingual | replace | off
    model: 'doubao/deepseek-v4.1-flash',
    fallbackModel: 'doubao/minimax-m4-highspeed',
    apiUrl: 'http://127.0.0.1:3425/v1/chat/completions',
    apiKey: 'magpie',
    translateUI: false,
    concurrency: 3,
    batchMaxItems: 16,
    batchMaxChars: 2200,
  };
  const GM_NS = 'ghMagpie.';
  function loadSetting(k) {
    try { return GM_getValue(GM_NS + k, DEFAULTS[k]); } catch (e) { return DEFAULTS[k]; }
  }
  function saveSetting(k, v) {
    try { GM_setValue(GM_NS + k, v); } catch (e) {}
    settings[k] = v;
  }
  const settings = {};
  Object.keys(DEFAULTS).forEach((k) => { settings[k] = loadSetting(k); });
  let activeModel = settings.model;
  let sessionFallbackUsed = false;

  const SYSTEM_PROMPT = [
    'You are a GitHub localization expert translating content into natural Simplified Chinese for software developers.',
    'Rules:',
    '1. Keep GitHub terminology idiomatic: Fork, Star, PR, Pull Request, Merge, Commit, Branch, Repo, Issue, Actions, Workflow, CI/CD, Release, Token may stay in English when natural. NEVER translate Fork as 复刻 and NEVER translate Issue as 议题. Prefer: Issue(s)=问题, Fork=派生, Star=星标, Pull request=Pull Request/拉取请求.',
    '2. Keep placeholder tokens like ⟦0⟧, ⟦1⟧ EXACTLY unchanged (same brackets and number); place them where they fit grammatically. Preserve Markdown syntax, URLs, @handles, #issue numbers, file paths, and {var} or %s placeholders.',
    '3. Translate the sentence fluently around inline code or link placeholders.',
    '4. Output ONLY compact valid JSON: {"t":["..."]} with exactly the same number of strings as the input JSON array and in the exact same order. No markdown fences, no commentary.',
  ].join('\n');

  const STATIC_DICT = {
    'Code': '代码', 'Issues': '问题 (Issues)', 'Issue': '问题', 'Pull requests': '拉取请求 (PR)',
    'Pull request': '拉取请求 (PR)', 'Actions': 'Actions', 'Projects': '项目', 'Wiki': 'Wiki',
    'Security': '安全', 'Insights': '统计洞察', 'Settings': '设置', 'Star': '星标 (Star)',
    'Starred': '已星标', 'Unstar': '取消星标', 'Fork': '派生 (Fork)', 'Forks': '派生 (Forks)',
    'Watch': '关注', 'Watching': '已关注', 'Unwatch': '取消关注', 'Merge pull request': '合并 Pull Request',
    'New issue': '新建问题', 'Open': '开放中', 'Closed': '已关闭', 'Merged': '已合并',
    'Releases': '发行版', 'Packages': '软件包', 'About': '关于', 'Contributing': '参与贡献',
    'License': '许可证', 'Activity': '动态', 'Stars': '星标数', 'Overview': '概览', 'Repositories': '仓库',
  };

  GM_addStyle([
    '.magpie-zh { display: block; margin-top: 4px; color: #0969da; opacity: 0.92; font-weight: 400; line-height: 1.55; }',
    '@media (prefers-color-scheme: dark) { .magpie-zh { color: #79c0ff; } }',
    '.markdown-body > .magpie-zh, .markdown-body .magpie-zh { font-size: 0.93em; }',
    'h1 .magpie-zh, h2 .magpie-zh, h3 .magpie-zh, .magpie-zh-title { font-weight: 600; font-size: 0.88em; margin-top: 2px; }',
    '.magpie-zh-loading { display: block; margin-top: 2px; color: #8c959f; font-size: 0.82em; font-style: italic; }',
    '.magpie-zh-error { color: #cf222e !important; font-style: normal !important; }',
    '#magpie-tr-panel { position: fixed; right: 16px; bottom: 16px; z-index: 99990; background: rgba(31,35,40,0.93); color: #f0f6fc;',
    '  border-radius: 10px; box-shadow: 0 4px 16px rgba(0,0,0,0.24); font: 12px/1.4 -apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif; user-select: none; }',
    '#magpie-tr-panel .mgp-bar { display: flex; align-items: center; gap: 6px; padding: 6px 9px; }',
    '#magpie-tr-panel button { background: rgba(255,255,255,0.12); color: #fff; border: 0; border-radius: 6px; padding: 3px 7px; cursor: pointer; font-size: 12px; }',
    '#magpie-tr-panel button:hover { background: rgba(255,255,255,0.24); }',
    '#magpie-tr-panel .mgp-dot { width: 8px; height: 8px; border-radius: 50%; background: #3fb950; display: inline-block; }',
    '#magpie-tr-panel.mgp-busy .mgp-dot { background: #d29922; animation: mgp-pulse 1s infinite alternate; }',
    '#magpie-tr-panel.mgp-err .mgp-dot { background: #f85149; }',
    '@keyframes mgp-pulse { from { opacity: 1; } to { opacity: 0.3; } }',
    '#magpie-tr-panel .mgp-info { max-width: 340px; padding: 0 9px 7px; color: #d1d9e0; word-break: break-word; display: none; }',
    '#magpie-tr-panel.mgp-expanded .mgp-info { display: block; }',
    '#magpie-tr-panel .mgp-tag { font-size: 11px; color: #9198a1; cursor: pointer; }',
  ].join('\n'));

  // ---------------- 基础工具 ----------------
  const CJK_RE = /[\u4e00-\u9fff]/g;
  const LATIN_RE = /[a-zA-Z]{2,}/;
  const NON_PROSE_RE = /^\s*(https?:\/\/\S+|www\.\S+|[0-9a-f]{7,40}|[\w.+-]+@[\w.-]+\.[a-z]{2,}|v?\d+(\.\d+)+)\s*$/i;
  const PH_RE = /⟦\s*(\d+)\s*⟧/g;
  const OPAQUE_SEL = 'code,kbd,samp,a,img,svg,.octicon,br,.mention';
  const BLOCK_BOUNDARY_SEL = 'p,div,ul,ol,pre,blockquote,table,thead,tbody,tfoot,tr,h1,h2,h3,h4,h5,h6,hr,section,article,figure,details';

  function fnv1a(str) {
    let h = 0x811c9dc5;
    for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 0x01000193); }
    return (h >>> 0).toString(36) + '_' + str.length.toString(36);
  }

  function isTranslatable(text) {
    if (!text) return false;
    const t = text.trim();
    if (t.length < 2 || t.length > 8000) return false;
    if (STATIC_DICT[t]) return true;
    if (!LATIN_RE.test(t) || NON_PROSE_RE.test(t)) return false;
    const cjk = (t.match(CJK_RE) || []).length;
    if (cjk > 0 && cjk / t.length > 0.3) return false;
    return true;
  }

  function buildSegmentText(nodes) {
    let src = '';
    const refs = new Map();
    const textNodes = [];
    let idx = 0;
    function walk(list) {
      for (const node of list) {
        if (node.nodeType === Node.TEXT_NODE) {
          src += node.nodeValue;
          if (node.nodeValue.trim()) textNodes.push(node);
        } else if (node.nodeType === Node.ELEMENT_NODE) {
          if (node.classList && (node.classList.contains('magpie-zh') || node.classList.contains('magpie-zh-loading'))) continue;
          if (node.matches(OPAQUE_SEL)) {
            refs.set(idx, node);
            idx++;
            src += '⟦' + (idx - 1) + '⟧';
          } else {
            walk(Array.from(node.childNodes));
          }
        }
      }
    }
    walk(nodes);
    return { src: src.replace(/\s+/g, ' ').trim(), refs, textNodes, allNodes: nodes };
  }

  function buildTranslatedFragment(zhText, seg) {
    const frag = document.createDocumentFragment();
    const used = new Set();
    let last = 0;
    const re = new RegExp(PH_RE.source, 'g');
    let m;
    while ((m = re.exec(zhText)) !== null) {
      if (m.index > last) frag.appendChild(document.createTextNode(zhText.slice(last, m.index)));
      const idx = Number(m[1]);
      if (seg.refs.has(idx)) {
        frag.appendChild(seg.refs.get(idx).cloneNode(true));
        used.add(idx);
      }
      last = m.index + m[0].length;
    }
    if (last < zhText.length) frag.appendChild(document.createTextNode(zhText.slice(last)));
    for (const idx of seg.refs.keys()) {
      if (!used.has(idx)) {
        frag.appendChild(document.createTextNode(' '));
        frag.appendChild(seg.refs.get(idx).cloneNode(true));
      }
    }
    return frag;
  }

  function extractSegments(blockEl) {
    if (blockEl.closest('pre, code, .highlight, .notranslate, [translate="no"], .magpie-zh, #magpie-tr-panel')) return [];
    const out = [];
    let cur = [];
    const flush = () => {
      if (!cur.length) return;
      const seg = buildSegmentText(cur);
      cur = [];
      if (seg.src && isTranslatable(seg.src) && !seg.textNodes.some((n) => processedTextNodes.has(n))) {
        out.push(seg);
      }
    };
    for (const node of Array.from(blockEl.childNodes)) {
      if (node.nodeType === Node.ELEMENT_NODE && (node.matches(BLOCK_BOUNDARY_SEL) || node.classList.contains('magpie-zh') || node.classList.contains('magpie-zh-loading'))) {
        flush();
      } else {
        cur.push(node);
      }
    }
    flush();
    return out;
  }

  // ---------------- 缓存 ----------------
  const LS_KEY = 'gh-magpie-translate-cache-v1';
  const cache = new Map();
  try {
    const raw = JSON.parse(localStorage.getItem(LS_KEY) || '{}');
    Object.keys(raw).forEach((k) => cache.set(k, raw[k]));
  } catch (e) {}
  let saveTimer = null;
  function persistCacheSoon() {
    if (saveTimer) return;
    saveTimer = setTimeout(() => {
      saveTimer = null;
      try {
        let keys = Array.from(cache.keys());
        if (keys.length > 4000) {
          keys.slice(0, keys.length - 4000).forEach((k) => cache.delete(k));
          keys = keys.slice(-4000);
        }
        const obj = {};
        for (const k of keys) obj[k] = cache.get(k);
        localStorage.setItem(LS_KEY, JSON.stringify(obj));
      } catch (e) {}
    }, 1200);
  }
  function cacheKey(text) { return fnv1a(activeModel + '\n' + text); }

  // ---------------- 单元渲染与无损恢复 ----------------
  let generation = 1;
  let activeUnits = new Set();
  let processedBlocks = new WeakSet();
  let processedTitles = new WeakSet();
  let processedTextNodes = new WeakSet();
  let uiProcessed = new WeakMap(); // textNode -> origText
  const stats = { done: 0, err: 0, cacheHit: 0, inFlight: 0 };

  function insertAfterNode(parent, node, ref) {
    if (ref && ref.parentNode === parent) parent.insertBefore(node, ref.nextSibling);
    else parent.appendChild(node);
  }

  function makeLoadingEl(parent, anchorNode) {
    const span = document.createElement('span');
    span.className = 'magpie-zh-loading';
    span.setAttribute('data-magpie-loading', '1');
    span.textContent = '⟳ 翻译中…';
    insertAfterNode(parent, span, anchorNode);
    return span;
  }

  function removeEl(el) {
    if (el && el.parentNode) el.parentNode.removeChild(el);
  }

  function renderUnit(unit, zh) {
    const { kind, blockEl, seg } = unit;
    if (!document.contains(blockEl)) return;
    removeEl(unit.loadingEl);
    unit.loadingEl = null;

    if (kind === 'ui') {
      const tn = unit.uiTextNode;
      if (tn && document.contains(tn)) {
        if (!uiProcessed.has(tn)) uiProcessed.set(tn, tn.nodeValue);
        tn.nodeValue = zh;
      }
    } else if (kind === 'title') {
      if (settings.mode === 'bilingual') {
        if (!unit.zhEl || !document.contains(unit.zhEl)) {
          unit.zhEl = document.createElement('span');
          unit.zhEl.className = 'magpie-zh magpie-zh-title';
          unit.zhEl.setAttribute('data-magpie-zh', '1');
          unit.zhEl.setAttribute('data-magpie-title-zh', '1');
          blockEl.insertAdjacentElement('afterend', unit.zhEl);
        }
        unit.zhEl.textContent = zh;
      } else {
        if (!unit.origFrag) {
          unit.origFrag = document.createDocumentFragment();
          while (blockEl.firstChild) unit.origFrag.appendChild(blockEl.firstChild);
        }
        blockEl.textContent = zh;
        blockEl.setAttribute('data-magpie-replaced', '1');
      }
    } else {
      // kind === 'block'
      if (settings.mode === 'bilingual') {
        if (!unit.zhEl || !document.contains(unit.zhEl)) {
          unit.zhEl = document.createElement('span');
          unit.zhEl.className = 'magpie-zh';
          unit.zhEl.setAttribute('data-magpie-zh', '1');
          let anchor = null;
          for (let i = seg.allNodes.length - 1; i >= 0; i--) {
            if (seg.allNodes[i].parentNode === blockEl) { anchor = seg.allNodes[i]; break; }
          }
          blockEl.insertBefore(unit.zhEl, anchor ? anchor.nextSibling : null);
        }
        unit.zhEl.textContent = '';
        unit.zhEl.appendChild(buildTranslatedFragment(zh, seg));
      } else {
        if (!unit.origFrag) {
          unit.anchor = document.createComment('mgp-anchor');
          if (seg.allNodes[0] && seg.allNodes[0].parentNode === blockEl) {
            blockEl.insertBefore(unit.anchor, seg.allNodes[0]);
          } else {
            blockEl.appendChild(unit.anchor);
          }
          unit.origFrag = document.createDocumentFragment();
          for (const n of seg.allNodes) if (n.parentNode === blockEl) unit.origFrag.appendChild(n);
        }
        if (unit.renderedNodes) unit.renderedNodes.forEach(removeEl);
        const frag = buildTranslatedFragment(zh, seg);
        unit.renderedNodes = Array.from(frag.childNodes);
        blockEl.insertBefore(frag, unit.anchor.nextSibling);
      }
    }
    unit.appliedMode = settings.mode;
    stats.done++;
  }

  function restoreUnit(unit) {
    removeEl(unit.loadingEl);
    removeEl(unit.zhEl);
    unit.loadingEl = null;
    unit.zhEl = null;
    if (unit.kind === 'ui') {
      const tn = unit.uiTextNode;
      if (tn && document.contains(tn) && uiProcessed.has(tn)) tn.nodeValue = uiProcessed.get(tn);
    } else if (unit.origFrag) {
      if (unit.renderedNodes) {
        unit.renderedNodes.forEach(removeEl);
        unit.renderedNodes = null;
      }
      if (unit.kind === 'block' && unit.anchor) {
        if (unit.anchor.parentNode) unit.anchor.parentNode.insertBefore(unit.origFrag, unit.anchor);
        removeEl(unit.anchor);
        unit.anchor = null;
      } else if (unit.kind === 'title') {
        unit.blockEl.textContent = '';
        unit.blockEl.appendChild(unit.origFrag);
        unit.blockEl.removeAttribute('data-magpie-replaced');
      }
      unit.origFrag = null;
    }
  }

  // ---------------- 面板 ----------------
  let panelEl = null;
  let modeBtn = null;
  let uiBtn = null;
  let infoEl = null;
  let lastErrorMsg = '';

  function ensurePanel() {
    if (panelEl && document.contains(panelEl)) return;
    panelEl = document.createElement('div');
    panelEl.id = 'magpie-tr-panel';
    const ml = settings.mode === 'bilingual' ? '双语' : settings.mode === 'replace' ? '纯译文' : '关闭';
    panelEl.innerHTML = [
      '<div class="mgp-bar">',
      '<span class="mgp-dot"></span>',
      '<span class="mgp-tag" title="展开/收起详情">MAGPIE</span>',
      '<button data-act="mode" title="切换：双语 / 纯译文 / 关闭">' + ml + '</button>',
      '<button data-act="ui" title="开关界面按钮/导航翻译">UI:' + (settings.translateUI ? '开' : '关') + '</button>',
      '<button data-act="retry" title="重新翻译本页">重翻</button>',
      '</div><div class="mgp-info"></div>',
    ].join('');
    modeBtn = panelEl.querySelector('[data-act="mode"]');
    uiBtn = panelEl.querySelector('[data-act="ui"]');
    infoEl = panelEl.querySelector('.mgp-info');
    panelEl.querySelector('.mgp-tag').addEventListener('click', () => panelEl.classList.toggle('mgp-expanded'));
    modeBtn.addEventListener('click', () => {
      const next = settings.mode === 'bilingual' ? 'replace' : settings.mode === 'replace' ? 'off' : 'bilingual';
      saveSetting('mode', next);
      modeBtn.textContent = next === 'bilingual' ? '双语' : next === 'replace' ? '纯译文' : '关闭';
      applyModeChange();
    });
    uiBtn.addEventListener('click', () => {
      saveSetting('translateUI', !settings.translateUI);
      uiBtn.textContent = 'UI:' + (settings.translateUI ? '开' : '关');
      applyModeChange();
    });
    panelEl.querySelector('[data-act="retry"]').addEventListener('click', applyModeChange);
    (document.body || document.documentElement).appendChild(panelEl);
    renderStats();
  }

  function renderStats() {
    if (!panelEl || !infoEl) return;
    const queued = pendingTextMap.size + workQueue.length;
    panelEl.classList.toggle('mgp-busy', stats.inFlight > 0 || queued > 0);
    panelEl.classList.toggle('mgp-err', stats.err > 0 && stats.inFlight === 0 && queued === 0);
    infoEl.textContent = '模型: ' + activeModel + ' · 完成 ' + stats.done + ' · 缓存 ' + stats.cacheHit +
      (stats.inFlight + queued > 0 ? ' · 队列 ' + (stats.inFlight + queued) : '') +
      (lastErrorMsg ? ' · ' + lastErrorMsg : '');
  }

  // ---------------- 队列与并发 ----------------
  const pendingTextMap = new Map();
  let pendingEntries = [];
  let enqueueSeq = 0;
  const workQueue = [];
  let activeWorkers = 0;
  let flushTimer = null;

  function enqueueText(text, unit, prio) {
    if (settings.mode === 'off') return;
    if (STATIC_DICT[text]) { renderUnit(unit, STATIC_DICT[text]); return; }
    const ck = cacheKey(text);
    if (cache.has(ck)) { stats.cacheHit++; renderUnit(unit, cache.get(ck)); return; }

    unit.generation = generation;
    activeUnits.add(unit);
    let entry = pendingTextMap.get(text);
    if (!entry) {
      entry = { text, units: [unit], order: ++enqueueSeq, prio };
      pendingTextMap.set(text, entry);
      pendingEntries.push(entry);
    } else if (!entry.units.includes(unit)) {
      entry.units.push(unit);
    }
    if (!unit.loadingEl && unit.kind !== 'ui' && settings.mode === 'bilingual') {
      const anchor = unit.seg && unit.seg.allNodes.length ? unit.seg.allNodes[unit.seg.allNodes.length - 1] : null;
      unit.loadingEl = makeLoadingEl(unit.blockEl, anchor || null);
    }
    renderStats();
    if (!flushTimer) {
      flushTimer = setTimeout(() => { flushTimer = null; drainPending(); kickWorkers(); }, 120);
    }
  }

  function drainPending() {
    pendingEntries.sort((a, b) => a.prio - b.prio || a.order - b.order);
    let batch = [];
    let chars = 0;
    for (const entry of pendingEntries) {
      if (!pendingTextMap.has(entry.text) || !entry.units.length) continue;
      pendingTextMap.delete(entry.text);
      const len = entry.text.length;
      if (batch.length && (batch.length >= settings.batchMaxItems || chars + len > settings.batchMaxChars)) {
        workQueue.push(batch); batch = []; chars = 0;
      }
      batch.push(entry);
      chars += len;
    }
    pendingEntries = [];
    if (batch.length) workQueue.push(batch);
  }

  function kickWorkers() {
    while (activeWorkers < settings.concurrency && workQueue.length) {
      activeWorkers++;
      const batch = workQueue.shift();
      runBatch(batch).finally(() => {
        activeWorkers--;
        renderStats();
        kickWorkers();
      });
    }
  }

  function gmRequest(payload) {
    return new Promise((resolve, reject) => {
      GM_xmlhttpRequest({
        method: 'POST',
        url: settings.apiUrl,
        timeout: 65000,
        headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + settings.apiKey },
        data: JSON.stringify(payload),
        onload: (res) => {
          let body = null;
          try { body = JSON.parse(res.responseText); } catch (e) {}
          if (res.status >= 200 && res.status < 300 && body) { resolve(body); return; }
          const msg = (body && body.error && body.error.message) || (res.responseText || '').slice(0, 240) || ('HTTP ' + res.status);
          const err = new Error('HTTP ' + res.status + ': ' + msg);
          err.status = res.status;
          err.raw = msg;
          reject(err);
        },
        onerror: () => reject(new Error('网络请求失败：请确认 MAGPIE 已开启共享（127.0.0.1:3425）')),
        ontimeout: () => reject(new Error('MAGPIE 请求超时（65s）')),
      });
    });
  }

  function parseTranslations(content) {
    if (!content) throw new Error('模型返回空内容');
    const s = String(content).trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();
    const tryParse = (str) => {
      const j = JSON.parse(str);
      const arr = Array.isArray(j) ? j : j.t;
      return Array.isArray(arr) ? arr.map((x) => String(x)) : null;
    };
    try { const r = tryParse(s); if (r) return r; } catch (e) {}
    const a = s.indexOf('{'); const b = s.lastIndexOf('}');
    if (a !== -1 && b > a) { try { const r = tryParse(s.slice(a, b + 1)); if (r) return r; } catch (e) {} }
    const a2 = s.indexOf('['); const b2 = s.lastIndexOf(']');
    if (a2 !== -1 && b2 > a2) { try { const r = tryParse(s.slice(a2, b2 + 1)); if (r) return r; } catch (e) {} }
    throw new Error('译文 JSON 解析失败');
  }

  async function callModel(texts) {
    const res = await gmRequest({
      model: activeModel,
      temperature: 0.1,
      stream: false,
      max_tokens: 4096,
      reasoning: { effort: 'none' },
      messages: [{ role: 'system', content: SYSTEM_PROMPT }, { role: 'user', content: JSON.stringify(texts) }],
    });
    const content = res.choices && res.choices[0] && res.choices[0].message && res.choices[0].message.content;
    return parseTranslations(content);
  }

  function isQuotaOrAuthError(err) {
    const s = (err.raw || err.message || '').toLowerCase();
    return [401, 402, 403].includes(err.status) || s.includes('insufficient_quota') ||
      s.includes('额度') || s.includes('无权访问') || s.includes('登录态') || s.includes('cookie');
  }

  async function translateTexts(texts, depth) {
    try {
      const arr = await callModel(texts);
      if (arr.length === texts.length) return arr;
    } catch (err) {
      if (isQuotaOrAuthError(err) && !sessionFallbackUsed && activeModel !== settings.fallbackModel) {
        sessionFallbackUsed = true;
        lastErrorMsg = '主模型受限，已自动切备用模型 ' + settings.fallbackModel;
        activeModel = settings.fallbackModel;
        console.warn('[MAGPIE] fallback model ->', activeModel, err.message);
        renderStats();
        return translateTexts(texts, depth);
      }
      if (depth >= 2 || (texts.length === 1 && depth >= 1)) {
        lastErrorMsg = err.message.slice(0, 140);
        throw err;
      }
      await new Promise((r) => setTimeout(r, 800 * (depth + 1)));
      if (texts.length === 1) return translateTexts(texts, depth + 1);
    }
    // 数量不齐或首次失败：二分拆分（单条重试）
    if (texts.length > 1) {
      const mid = Math.ceil(texts.length / 2);
      const left = await translateTexts(texts.slice(0, mid), depth + 1);
      const right = await translateTexts(texts.slice(mid), depth + 1);
      return left.concat(right);
    }
    return texts;
  }

  async function runBatch(batch) {
    const unitCount = batch.reduce((s, b) => s + b.units.length, 0);
    stats.inFlight += unitCount;
    renderStats();
    try {
      const texts = batch.map((b) => b.text);
      const out = await translateTexts(texts, 0);
      for (let i = 0; i < batch.length; i++) {
        const entry = batch[i];
        const zh = (out[i] || '').trim() || entry.text;
        cache.set(cacheKey(entry.text), zh);
        for (const unit of entry.units) {
          if (unit.generation === generation && document.contains(unit.blockEl)) renderUnit(unit, zh);
        }
      }
      lastErrorMsg = '';
      persistCacheSoon();
    } catch (err) {
      lastErrorMsg = (lastErrorMsg || err.message || '请求失败').slice(0, 140);
      for (const entry of batch) {
        for (const unit of entry.units) {
          if (unit.generation !== generation) continue;
          stats.err++;
          if (unit.loadingEl && document.contains(unit.loadingEl)) {
            unit.loadingEl.textContent = '翻译失败：' + lastErrorMsg.slice(0, 60);
            unit.loadingEl.classList.add('magpie-zh-error');
          }
        }
      }
      console.error('[MAGPIE] batch failed:', err);
    } finally {
      stats.inFlight = Math.max(0, stats.inFlight - unitCount);
      renderStats();
    }
  }

  // ---------------- 扫描 ----------------
  const TITLE_SEL = '.js-issue-title, bdi.js-issue-title, h1.gh-header-title .markdown-title, .gh-header-title .markdown-title, [data-testid="issue-title"], .search-title';
  const BLOCK_SEL = '.markdown-body p, .markdown-body li, .markdown-body h1, .markdown-body h2, .markdown-body h3, .markdown-body h4, .markdown-body h5, .markdown-body h6, .markdown-body td, .markdown-body th, .markdown-body blockquote, .markdown-body figcaption';
  const UI_SEL = 'nav a, .UnderlineNav-item, .Header-item, main button.btn';

  function processTitle(el) {
    if (settings.mode === 'off' || processedTitles.has(el) || el.closest('.magpie-zh')) return;
    const text = (el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim();
    if (!isTranslatable(text)) return;
    processedTitles.add(el);
    const fakeSeg = { src: text, refs: new Map(), textNodes: [], allNodes: Array.from(el.childNodes) };
    enqueueText(text, { kind: 'title', blockEl: el, seg: fakeSeg, text }, 0);
  }

  function processBlock(el, prio) {
    if (settings.mode === 'off') return;
    const segs = extractSegments(el);
    for (const seg of segs) {
      seg.textNodes.forEach((n) => processedTextNodes.add(n));
      enqueueText(seg.src, { kind: 'block', blockEl: el, seg, text: seg.src }, prio);
    }
  }

  const io = new IntersectionObserver((entries) => {
    for (const e of entries) {
      if (e.isIntersecting) { io.unobserve(e.target); processBlock(e.target, 1); }
    }
  }, { rootMargin: '700px 0px 700px 0px' });

  function processUI() {
    if (!settings.translateUI || settings.mode === 'off') return;
    for (const el of document.querySelectorAll(UI_SEL)) {
      if (el.querySelector('svg, img, span, code')) continue;
      if (el.closest('.markdown-body, #magpie-tr-panel')) continue;
      const tn = Array.from(el.childNodes).find((n) => n.nodeType === Node.TEXT_NODE && n.nodeValue.trim().length >= 2);
      if (!tn || uiProcessed.has(tn) || processedTextNodes.has(tn)) continue;
      const t = tn.nodeValue.replace(/\s+/g, ' ').trim();
      if (t.length > 45 || !isTranslatable(t)) continue;
      processedTextNodes.add(tn);
      const seg = { src: t, refs: new Map(), textNodes: [tn], allNodes: [tn], uiTextNode: tn };
      enqueueText(t, { kind: 'ui', blockEl: el, seg, uiTextNode: tn, text: t }, 1);
    }
  }

  function scanAll() {
    if (settings.mode === 'off') { ensurePanel(); return; }
    ensurePanel();
    for (const t of document.querySelectorAll(TITLE_SEL)) processTitle(t);
    for (const el of document.querySelectorAll(BLOCK_SEL)) {
      if (processedBlocks.has(el) || el.closest('.markdown-body .markdown-body')) continue;
      processedBlocks.add(el);
      // 立即翻译当前视口附近的块，远端交给 IntersectionObserver
      const r = el.getBoundingClientRect();
      if (r.top < window.innerHeight + 700 && r.bottom > -700) processBlock(el, 1);
      else io.observe(el);
    }
    processUI();
  }

  function applyModeChange() {
    generation++;
    if (flushTimer) { clearTimeout(flushTimer); flushTimer = null; }
    pendingTextMap.clear();
    pendingEntries = [];
    workQueue.length = 0;
    activeUnits.forEach(restoreUnit);
    activeUnits = new Set();
    processedBlocks = new WeakSet();
    processedTitles = new WeakSet();
    processedTextNodes = new WeakSet();
    uiProcessed = new WeakMap();
    lastErrorMsg = '';
    scanAll();
  }

  // ---------------- 启动 ----------------
  const mo = new MutationObserver((muts) => {
    let relevant = false;
    for (const m of muts) {
      for (const n of m.addedNodes) {
        if (n.nodeType !== Node.ELEMENT_NODE) continue;
        if (n.id === 'magpie-tr-panel' || n.classList.contains('magpie-zh') || n.classList.contains('magpie-zh-loading')) continue;
        if (n.closest && n.closest('.magpie-zh, #magpie-tr-panel')) continue;
        relevant = true; break;
      }
      if (relevant) break;
    }
    if (relevant) {
      clearTimeout(mo._t);
      mo._t = setTimeout(scanAll, 350);
    }
  });

  if (document.body) {
    ensurePanel();
    mo.observe(document.body, { childList: true, subtree: true });
  }
  scanAll();
  window.addEventListener('turbo:load', () => setTimeout(scanAll, 200));
  window.addEventListener('turbo:render', () => setTimeout(scanAll, 200));
  window.addEventListener('pjax:end', () => setTimeout(scanAll, 200));

  try {
    GM_registerMenuCommand('切换显示模式（双语 / 纯译文 / 关闭）', () => {
      const next = settings.mode === 'bilingual' ? 'replace' : settings.mode === 'replace' ? 'off' : 'bilingual';
      saveSetting('mode', next);
      applyModeChange();
      if (modeBtn) modeBtn.textContent = next === 'bilingual' ? '双语' : next === 'replace' ? '纯译文' : '关闭';
    });
    GM_registerMenuCommand('开关界面按钮/导航翻译', () => { saveSetting('translateUI', !settings.translateUI); applyModeChange(); });
    GM_registerMenuCommand('切换模型（当前: ' + settings.model + '）', () => {
      const m = prompt('输入 MAGPIE 模型 ID：', settings.model);
      if (m && m.trim()) { saveSetting('model', m.trim()); activeModel = m.trim(); sessionFallbackUsed = false; applyModeChange(); }
    });
    GM_registerMenuCommand('设置 MAGPIE 网关地址 / API Key', () => {
      const u = prompt('OpenAI 兼容 chat/completions 完整地址：', settings.apiUrl);
      if (u && u.trim()) saveSetting('apiUrl', u.trim());
      const k = prompt('API Key：', settings.apiKey);
      if (k && k.trim()) saveSetting('apiKey', k.trim());
    });
    GM_registerMenuCommand('清空本地翻译缓存', () => {
      cache.clear();
      try { localStorage.removeItem(LS_KEY); } catch (e) {}
      alert('MAGPIE 翻译缓存已清空');
    });
  } catch (e) {}
})();
