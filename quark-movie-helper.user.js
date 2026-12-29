// ==UserScript==
// @name         夸克链接预检与保存重命名（手机适配）
// @namespace    local.codex
// @version      1.0.9
// @description  电影页预检夸克链接，传递片名，在夸克分享页保存后重命名；含回收站面板。
// @author       hahapkpk
// @license      MIT
// @match        *://xn--wcv59z.com/*
// @match        *://*.xn--wcv59z.com/*
// @match        *://qmp4.com/*
// @match        *://*.qmp4.com/*
// @match        *://wdku.net/*
// @match        *://*.wdku.net/*
// @match        https://pan.quark.cn/s/*
// @match        https://pan.quark.cn/list*
// @run-at       document-start
// @grant        GM_xmlhttpRequest
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_deleteValue
// @grant        GM_registerMenuCommand
// @grant        GM.xmlHttpRequest
// @grant        unsafeWindow
// @connect      drive-h.quark.cn
// @connect      raw.githubusercontent.com
// @downloadURL  https://raw.githubusercontent.com/hahapkpk/tools/main/quark-movie-helper.user.js
// @updateURL    https://raw.githubusercontent.com/hahapkpk/tools/main/quark-movie-helper.user.js
// ==/UserScript==

(function () {
'use strict';
// 部分手机管理器只提供异步 API。同步配置不可用时保留本页状态，跨页片名仍通过 URL 传递。
const sessionValues = new Map();
function readValue(key, fallback) {
  if (sessionValues.has(key)) return sessionValues.get(key);
  try {
    if (typeof GM_getValue === 'function') {
      const value = GM_getValue(key, fallback);
      if (!value?.then) return value ?? fallback;
      value.catch(() => {});
    }
  } catch (_) {}
  return fallback;
}
function writeValue(key, value) {
  sessionValues.set(key, value);
  try {
    if (typeof GM_setValue === 'function') GM_setValue(key, value)?.catch?.(() => {});
  } catch (_) {}
}
function removeValue(key) {
  sessionValues.delete(key);
  if (typeof GM_deleteValue === 'function') return GM_deleteValue(key);
  writeValue(key, null);
}

(function () {
  'use strict';
  if (window.top !== window.self || location.hostname === 'pan.quark.cn') return;
  function title() {
    const h = document.querySelector('h1, [role="heading"][aria-level="1"]');
    const og = document.querySelector('meta[property="og:title"], meta[name="og:title"]');
    return String(h?.textContent || og?.content || '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
  }
  function prepare(anchor) {
    try {
      const url = new URL(anchor.href, location.href);
      const match = url.hostname === 'pan.quark.cn' && url.pathname.match(/^\/s\/([A-Za-z0-9_-]+)/);
      const name = title();
      if (!match || !name) return;
      writeValue('movie-title:' + match[1], {title: name, time: Date.now()});
      const hash = url.hash || '#/list/share';
      url.hash = /[?&]_title=/.test(hash) ? hash.replace(/([?&])_title=[^&]*/, '$1_title=' + encodeURIComponent(name)) : hash + (hash.includes('?') ? '&' : '?') + '_title=' + encodeURIComponent(name);
      anchor.href = url.href;
    } catch (e) { console.warn('[quark-movie-helper]', e); }
  }
  function scan() { document.querySelectorAll('a[href*="pan.quark.cn/s/"]').forEach(prepare); }
  function start() {
    scan();
    let timer;
    new MutationObserver(() => { clearTimeout(timer); timer = setTimeout(scan, 300); }).observe(document.body || document.documentElement, {childList:true, subtree:true});
    for (const event of ['pointerdown', 'touchstart', 'click', 'contextmenu']) document.addEventListener(event, e => {
      const a = e.target?.closest?.('a[href*="pan.quark.cn/s/"]');
      if (a) prepare(a);
    }, true);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, {once:true}); else start();
})();

if (location.hostname === 'pan.quark.cn') {
(function () {
  'use strict';
  if (window.top !== window.self) return;

  const SCRIPT_ID = 'quark-save-rename';
  const CHANNEL = typeof BroadcastChannel === 'function' ? new BroadcastChannel('quark-save-rename') : { postMessage() {} };
  const pageWindow = typeof unsafeWindow !== 'undefined' ? unsafeWindow : window;
  const PARAMS = 'pr=ucpro&fr=pc&uc_param_str=';
  const API = 'https://drive-pc.quark.cn/1/clouddrive';

  // 只在两个已打开的标签间交接，关闭分享页或超过 15 分钟即失效。
  const waiting = new Map();
  const uniqueId = () => Array.from(crypto.getRandomValues(new Uint32Array(4))).join('-');
  const offer = job => CHANNEL.postMessage({type:'rename-offer', ...job});
  function queueRename(fids, name) {
    if (typeof BroadcastChannel !== 'function') {
      setStatus('已转存，浏览器不支持跨标签通信，请在网盘手动改名', '#b45309');
      return;
    }
    const id = uniqueId();
    const job = {id, fids, name, expires: Date.now() + 900000};
    waiting.set(id, job);
    setTimeout(() => {
      if (waiting.delete(id)) setStatus('转存成功，改名等待已过期，请在网盘手动改名', '#b45309');
    }, 900000);
    offer(job);
    setStatus('已转存，手机页不允许改名。保留此页，15 分钟内另开电脑模式网盘列表确认改名', '#b45309');
  }

  if (location.pathname.startsWith('/list')) {
    const cards = new Map();
    function receive(job) {
      if (!job || job.type !== 'rename-offer' || typeof job.id !== 'string' ||
          !Array.isArray(job.fids) || !job.fids.length || !job.name || !(job.expires > Date.now()) ||
          cards.has(job.id)) return;
      const card = document.createElement('div');
      cards.set(job.id, {card,job});
      const text = document.createElement('div');
      const apply = document.createElement('button');
      const cancel = document.createElement('button');
      card.style.cssText = 'background:white;color:#172554;padding:14px;border:1px solid #cbd5e1;border-radius:10px;box-shadow:0 4px 18px #0002;font:14px/1.6 sans-serif;overflow-wrap:anywhere';
      text.textContent = '刚转存的 ' + job.fids.length + ' 项将改名为「' + job.name + '」。请确认这是转存时的账号。';
      apply.textContent = '确认改名';
      cancel.textContent = '取消';
      for (const btn of [apply,cancel]) {
        btn.type = 'button';
        btn.style.cssText = 'padding:8px 14px;margin:8px 6px 0 0;background:#1d4ed8;color:white;border:none;border-radius:6px;cursor:pointer';
      }
      cancel.style.background = '#64748b';
      card.append(text,apply,cancel);
      let box = document.getElementById('quark-rename-offers');
      if (!box) {
        box = document.createElement('div');
        box.id = 'quark-rename-offers';
        box.style.cssText = 'position:fixed;top:12px;right:12px;width:min(370px,90vw);max-height:80vh;overflow:auto;z-index:2147483647';
        document.body.appendChild(box);
      }
      box.appendChild(card);
      apply.onclick = () => {
        apply.disabled = cancel.disabled = true;
        text.textContent = '正在等待分享页确认…';
        CHANNEL.postMessage({type:'claim',id:job.id,tab});
        setTimeout(() => {
          if (card.dataset.started) return;
          text.textContent = '未收到分享页回复，请检查原标签页是否仍打开。';
          apply.disabled = cancel.disabled = false;
        }, 5000);
      };
      cancel.onclick = () => { card.remove(); CHANNEL.postMessage({type:'cancel',id:job.id}); };
      setTimeout(() => { card.remove(); cards.delete(job.id); }, Math.min(900000,job.expires-Date.now()));
    }
    const tab = uniqueId();
    CHANNEL.onmessage = async ({data}) => {
      if (data?.type === 'rename-offer') { if (document.body) receive(data); return; }
      const {card,job} = cards.get(data?.id) || {};
      if (!card) return;
      if (data.type === 'dismiss' || (data.type === 'grant' && data.tab !== tab)) { card.remove(); return; }
      if (data.type !== 'grant' || card.dataset.started || !card.isConnected || !card.querySelector('button').disabled) return;
      card.dataset.started = '1';
      card.textContent = '正在改名…';
      let ok = 0, error = '';
      for (const fid of job.fids) {
        try {
          const res = await pageWindow.fetch(`${API}/file/rename?${PARAMS}`, {
            method:'POST', credentials:'include', redirect:'error', headers:{'Content-Type':'application/json'},
            body:JSON.stringify({fid,file_name:job.name})
          });
          const d = await res.json();
          if (res.ok && (d.code === 0 || d.code === '0')) ok++;
          else error = d.message || 'HTTP ' + res.status;
        } catch (_) { error = '请求未完成，请在网盘核对文件名'; }
      }
      const message = ok === job.fids.length ? '✓ 已重命名「' + job.name + '」' : '电脑页改名成功 ' + ok + '/' + job.fids.length + '，' + error;
      card.textContent = message;
      CHANNEL.postMessage({type:'result',id:data.id,message,ok:ok===job.fids.length});
      setTimeout(() => card.remove(), 12000);
    };
    function ready() { CHANNEL.postMessage({type:'list-ready'}); }
    if (document.body) ready(); else document.addEventListener('DOMContentLoaded',ready,{once:true});
    window.addEventListener('pageshow',ready);
    window.addEventListener('focus',ready);

    // Inject recycle bin button into sidebar
    function injectRecycleBtn() {
      if (document.getElementById('quark-recycle-btn')) return;
      const menu = document.querySelector('.ant-menu');
      if (!menu) return;

      const btn = document.createElement('li');
      btn.id = 'quark-recycle-btn';
      btn.style.cssText = 'padding:0 16px;height:40px;line-height:40px;cursor:pointer;color:#595959;font-size:14px;display:flex;align-items:center;gap:8px;';
      btn.innerHTML = `<span>🗑️</span><span>回收站</span>`;
      btn.onclick = () => showRecyclePanel();
      menu.appendChild(btn);
    }

    async function showRecyclePanel() {
      let panel = document.getElementById('quark-recycle-panel');
      if (panel) { panel.remove(); return; }

      panel = document.createElement('div');
      panel.id = 'quark-recycle-panel';
      panel.style.cssText = 'position:fixed;top:60px;left:clamp(8px,10vw,200px);width:min(500px,calc(100vw - 16px));max-height:70vh;overflow:auto;background:#fff;border:1px solid #e2e8f0;border-radius:8px;box-shadow:0 8px 24px rgba(0,0,0,.15);z-index:9999;font:13px/1.5 -apple-system,sans-serif;';
      panel.innerHTML = `
        <div style="padding:12px 16px;border-bottom:1px solid #f0f0f0;display:flex;justify-content:space-between;align-items:center">
          <strong>回收站</strong>
          <div style="display:flex;gap:8px">
            <button id="qr-del-sel" style="padding:4px 12px;background:#ef4444;color:#fff;border:0;border-radius:5px;cursor:pointer;display:none">彻底删除</button>
            <button id="qr-restore-sel" style="padding:4px 12px;background:#2563eb;color:#fff;border:0;border-radius:5px;cursor:pointer;display:none">还原选中</button>
            <button id="qr-refresh" style="padding:4px 10px;background:#f1f5f9;border:0;border-radius:5px;cursor:pointer">↻</button>
            <button id="qr-close" style="padding:4px 10px;background:#f1f5f9;border:0;border-radius:5px;cursor:pointer">✕</button>
          </div>
        </div>
        <div id="qr-list" style="padding:8px 16px;color:#64748b">加载中…</div>`;
      document.body.appendChild(panel);

      panel.querySelector('#qr-close').onclick = () => panel.remove();
      panel.querySelector('#qr-refresh').onclick = () => loadRecycleList(panel);
      panel.querySelector('#qr-restore-sel').onclick = () => {
        const checked = [...panel.querySelectorAll('.qr-cb:checked')].map(cb => cb.dataset.fid);
        if (checked.length) restoreRecycleFiles(panel, checked);
      };
      panel.querySelector('#qr-del-sel').onclick = () => {
        const checked = [...panel.querySelectorAll('.qr-cb:checked')].map(cb => cb.dataset.recordId);
        if (checked.length) deleteRecycleFiles(panel, checked);
      };

      await loadRecycleList(panel);
    }

    async function loadRecycleList(panel) {
      const listEl = panel.querySelector('#qr-list');
      listEl.textContent = '加载中…';
      // Reset buttons
      panel.querySelector('#qr-del-sel').style.display = 'none';
      panel.querySelector('#qr-restore-sel').style.display = 'none';
      try {
        const res = await fetch(`${API}/file/deep_recycle/list?${PARAMS}&_page=1&_size=100&fetch_pdir_file_name=1&sort=move_recycle_at:desc&_t=${Date.now()}`, { credentials: 'include' });
        const d = await res.json();
        const files = d.data?.list || [];
        if (!files.length) { listEl.textContent = '回收站为空'; return; }

        // 接口没返回 deep_recycle_stat，这里以实际取到的条数为准
        const label = files.length >= 100 ? '全选（本页 100 条）' : `全选（共 ${files.length} 个）`;
        listEl.innerHTML = `
          <div style="margin-bottom:8px;color:#94a3b8;display:flex;align-items:center;gap:8px">
            <input type="checkbox" id="qr-all"> <label for="qr-all">${escapeHtml(label)}</label>
          </div>` +
          files.map(f => `
            <div style="padding:6px 0;border-bottom:1px solid #f8fafc;display:flex;align-items:center;gap:8px">
              <input type="checkbox" class="qr-cb" data-fid="${escapeHtml(f.fid)}" data-record-id="${escapeHtml(f.record_id)}">
              <span style="flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${escapeHtml(f.file_name)}</span>
              <span style="color:#94a3b8;white-space:nowrap;font-size:12px">${new Date(f.updated_at || Date.now()).toLocaleDateString()}</span>
            </div>`).join('');

        const allCb = panel.querySelector('#qr-all');
        if (allCb) allCb.onchange = (e) => {
          panel.querySelectorAll('.qr-cb').forEach(cb => cb.checked = e.target.checked);
          updateRestoreBtn(panel);
        };
        panel.querySelectorAll('.qr-cb').forEach(cb => cb.onchange = () => updateRestoreBtn(panel));
      } catch (e) { listEl.textContent = '加载失败: ' + e.message; }
    }

    function updateRestoreBtn(panel) {
      const count = panel.querySelectorAll('.qr-cb:checked').length;
      const btn = panel.querySelector('#qr-restore-sel');
      const delBtn = panel.querySelector('#qr-del-sel');
      btn.style.display = count ? 'block' : 'none';
      btn.textContent = `还原选中 (${count})`;
      delBtn.style.display = count ? 'block' : 'none';
      delBtn.textContent = `彻底删除 (${count})`;
    }

    function removeRows(panel, recordIds) {
      recordIds.forEach(rid => {
        const cb = panel.querySelector(`.qr-cb[data-record-id="${cssEscape(rid)}"]`);
        if (cb) cb.closest('div').remove();
      });
      const left = panel.querySelectorAll('.qr-cb').length;
      const totalEl = panel.querySelector('#qr-all')?.parentElement;
      if (totalEl) {
        const label = totalEl.querySelector('label');
        if (label) label.textContent = `全选（共 ${left} 个）`;
      }
      if (!left) {
        const listEl = panel.querySelector('#qr-list');
        if (listEl) listEl.textContent = '回收站为空';
      }
      updateRestoreBtn(panel);
    }

    async function deleteRecycleFiles(panel, recordIds) {
      if (!confirm(`确定要彻底删除选中的 ${recordIds.length} 个文件吗？此操作不可恢复！`)) return;
      const btn = panel.querySelector('#qr-del-sel');
      const oldText = btn.textContent;
      btn.disabled = true;
      btn.textContent = '删除中…';
      try {
        const r = await fetch(`${API}/file/recycle/remove?${PARAMS}`, {
          method: 'POST', credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ select_mode: 2, record_list: recordIds })
        }).then(r => r.json());
        if (r.code === 0) {
          // API 有缓存延迟，直接从 DOM 摘掉已删除的行
          removeRows(panel, recordIds);
        } else {
          alert(`删除失败: ${r.message}`);
        }
      } catch (e) { alert('操作失败: ' + e.message); }
      finally { btn.disabled = false; btn.textContent = oldText; }
    }

    async function restoreRecycleFiles(panel, fids) {
      if (!confirm(`确定要还原选中的 ${fids.length} 个文件吗？`)) return;
      const btn = panel.querySelector('#qr-restore-sel');
      const oldText = btn.textContent;
      btn.disabled = true;
      btn.textContent = '还原中…';
      try {
        const r = await fetch(`${API}/file/recycle/recover?${PARAMS}`, {
          method: 'POST', credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ fids, select_mode: 1 })
        }).then(r => r.json());
        if (r.code === 0) {
          const recordIds = fids.map(fid => {
            const cb = panel.querySelector(`.qr-cb[data-fid="${cssEscape(fid)}"]`);
            return cb ? cb.dataset.recordId : null;
          }).filter(Boolean);
          removeRows(panel, recordIds);
          setTimeout(() => loadRecycleList(panel), 1200);
        } else {
          alert(`还原失败: ${r.message}`);
        }
      } catch (e) { alert('操作失败: ' + e.message); }
      finally { btn.disabled = false; btn.textContent = oldText; }
    }

    function cssEscape(value) {
      if (window.CSS && window.CSS.escape) return window.CSS.escape(String(value));
      return String(value).replace(/["\\]/g, '\\$&');
    }

    function escapeHtml(value) {
      return String(value == null ? '' : value).replace(/[&<>"']/g, (ch) => ({
        '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
      }[ch]));
    }

    // Wait for sidebar to render
    const ob = new MutationObserver(() => { if (document.querySelector('.ant-menu')) injectRecycleBtn(); });
    ob.observe(document.body || document.documentElement || document, { childList: true, subtree: true });
    setTimeout(injectRecycleBtn, 2000);

    return;
  }

  // ── 分享页：Hook 保存接口（document-start，必须在站点代码之前） ───────────────

  CHANNEL.onmessage = ({data}) => {
    if (data?.type === 'list-ready') {
      for (const job of waiting.values()) if (!job.claimed && job.expires > Date.now()) offer(job);
      return;
    }
    const job = waiting.get(data?.id);
    if (!job || job.expires <= Date.now()) return;
    if (data.type === 'claim' && !job.claimed) {
      job.claimed = true;
      CHANNEL.postMessage({id:job.id,type:'grant',tab:data.tab});
      setStatus('已交给电脑模式网盘列表改名…');
    } else if (data.type === 'cancel' && !job.claimed) {
      waiting.delete(job.id);
      CHANNEL.postMessage({type:'dismiss',id:job.id});
      setStatus('已转存，已取消改名');
    } else if (data.type === 'result' && job.claimed) {
      waiting.delete(job.id);
      setStatus(data.message,data.ok?'#047857':'#b91c1c');
    }
  };
  const pending = new Map();
  const seen = new Set();
  const initialTitle = getSourceTitle();
  let lastName = cleanMovieName(initialTitle);
  let routeLabel = '';
  let lastStatus = 'v1.0.8 · 等待网页转存';
  let lastColor = '#64748b';
  try { hookSaveAPI(); } catch (err) {
    setStatus('无法监听网页保存，请检查脚本权限', '#b91c1c');
    console.warn('[quark-save-rename]', err);
  }



  // ── UI ──────────────────────────────────────────────────────────────────────

  function getSourceTitle() {
    // Read title from URL hash: #/list/share?_title=xxx
    const m = location.hash.match(/[?&]_title=([^&]+)/);
    if (m) { try { return decodeURIComponent(m[1]); } catch (_) {} }
    const id = location.pathname.match(/\/s\/([A-Za-z0-9_-]+)/)?.[1];
    const saved = id && readValue('movie-title:' + id, null);
    return saved && Date.now() - saved.time < 86400000 ? saved.title : ''; 
  }

  // 只改桌面分享页的显示。保留站点的原生选择、登录、目录和保存流程。
  function mobilePage() {
    return routeLabel.includes('/H5') || !!document.querySelector('script[src*="cloud-drive-share-h5/"]');
  }
  function desktopPage() {
    return !mobilePage() && !!document.querySelector('.share-detail-content, [class*="DetailLayout--share-detail-container--"],script[src*="cloud-drive-web/"][src*="share.js"]');
  }
  let autoRename = true;
  let loginState = 'unknown';
  let loginCheck = null;
  let verifiedAt = 0;
  let loginAttempt = false;
  function showLoginState(state) {
    loginState = state;
    const bar = document.getElementById(SCRIPT_ID);
    if (!bar?.querySelector('.qsr-account')) return;
    bar.dataset.auth = state;
    const account = bar.querySelector('.qsr-account');
    const note = bar.querySelector('.qsr-login');
    account.textContent = {in:'✓ 电脑版已登录',out:'请登录',unknown:'检查登录',checking:'正在检查…'}[state];
    if (state === 'out') note.hidden = false;
    if (state === 'in') {
      note.hidden = true;
      if (loginAttempt) {
        loginAttempt = false;
        setStatus('已登录，请核对文件和保存位置后继续','#047857');
      }
    }
  }
  async function checkAccount(force = false) {
    if (loginCheck) return loginCheck;
    if (!force && Date.now()-verifiedAt < 30000) return loginState;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 5500);
    loginCheck = (async () => {
      try {
        const response = await pageWindow.fetch('/account/info?pr=ucpro&fr=pc', {
          credentials:'same-origin', cache:'no-store', redirect:'error', signal:ctrl.signal
        });
        const body = await response.json();
        const user = body?.data;
        if (response.status === 401 || ['NO_AUTH','AUTH_ERROR','AUTH_ERROR:50051','AUTH_ERROR:50052'].includes(body.code)
            || (body.success === true && (!user || !Object.keys(user).length))) {
          showLoginState('out');
        } else if (response.ok && body.success === true && (user.uid || user.nickname || user.userId || user.avatarUri)) {
          showLoginState('in');
        } else if (loginState !== 'out') showLoginState('unknown');
        verifiedAt = Date.now();
      } catch (_) {
        if (loginState !== 'out') showLoginState('unknown');
      } finally { clearTimeout(timer); }
      return loginState;
    })();
    try { return await loginCheck; } finally { loginCheck = null; }
  }
  function attachBlueCard(bar, toggle) {
    const input = bar.querySelector('input');
    const status = bar.querySelector('[role=status]');
    const header = document.createElement('div');
    header.className = 'qsr-head';
    header.innerHTML = `<strong><svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M6 18a5 5 0 1 1 0-10 6 6 0 0 1 12 1 4.5 4.5 0 1 1 0 9M12 21V11m-4 4 4-4 4 4"/></svg>夸克网盘</strong><button type="button" class="qsr-account">检查登录</button>`;
    header.append(toggle);
    const editor = document.createElement('div');
    editor.className = 'qsr-editor';
    const title = document.createElement('button');
    title.type = 'button';
    title.className = 'qsr-title';
    title.setAttribute('aria-label','编辑转存后的名称');
    const titleText = document.createElement('strong');
    const subtitle = document.createElement('small');
    title.append(titleText,subtitle);
    function paintTitle() {
      const name = input.value.trim();
      const parts = name.match(/^(.+?)(?:\s+([A-Za-z가-힣].*?))?\s*\(((?:19|20)\d{2})\)$/u);
      titleText.textContent = parts?.[1] || name || '填写转存后的名称';
      subtitle.textContent = parts ? [parts[2],parts[3]].filter(Boolean).join(' · ') : '点此编辑片名';
    }
    paintTitle();
    title.onclick = () => {
      editor.classList.add('editing');
      input.focus(); input.select();
    };
    input.addEventListener('input',paintTitle);
    input.addEventListener('blur',()=>{ paintTitle(); editor.classList.remove('editing'); });
    input.addEventListener('keydown',e=>{ if (e.key==='Enter' && !e.isComposing) {e.preventDefault();input.blur();} });
    editor.append(title,input);
    const login = document.createElement('div');
    login.className = 'qsr-login';
    login.hidden = true;
    login.innerHTML = `<strong>请重新登录夸克网盘</strong><p>保留此页，登录后回来核对文件和保存位置。</p><div><button type="button">稍后再说</button><a href="https://pan.quark.cn/" target="_blank" rel="noopener noreferrer">去夸克登录 ↗</a></div>`;
    login.querySelector('button').onclick = () => {login.hidden = true;};
    login.querySelector('a').onclick = () => {loginAttempt = true;};
    header.querySelector('.qsr-account').onclick = () => {
      if (loginState === 'out') login.hidden = false;
      checkAccount(true);
    };
    const controls = document.createElement('div');
    controls.className = 'qsr-controls';
    controls.innerHTML = `<button type="button" class="qsr-more" aria-expanded="false">分享详情 ⌄</button><button type="button" role="switch">自动改名<i></i></button>`;
    const sw = controls.querySelector('[role=switch]');
    sw.setAttribute('aria-checked',String(autoRename));
    sw.onclick = () => {autoRename = !autoRename;sw.setAttribute('aria-checked',String(autoRename));};
    const more = controls.querySelector('.qsr-more');
    more.onclick = () => {
      const open = document.documentElement.classList.toggle('qsr-details');
      more.setAttribute('aria-expanded',String(open));
      more.textContent = open ? '收起详情 ⌃' : '分享详情 ⌄';
    };
    bar.append(header,editor,status,login,controls);
    bar.addEventListener('click',e=>e.stopPropagation());
    const refresh = () => {
      if (!bar.isConnected) {
        window.removeEventListener('focus',refresh);
        document.removeEventListener('visibilitychange',refresh);
        return;
      }
      if (!document.hidden && document.documentElement.classList.contains('qsr-phone')) checkAccount(true);
    };
    bar.addEventListener('pointerdown',()=>{
      if (Date.now()-verifiedAt > 60000 && document.documentElement.classList.contains('qsr-phone')) checkAccount();
    });
    window.addEventListener('focus',refresh);
    document.addEventListener('visibilitychange',refresh);
    setTimeout(()=>{ if (bar.isConnected) {showLoginState(loginState); refresh();} },0);
  }
  document.addEventListener('click',e=>{
    if (!document.documentElement.classList.contains('qsr-phone') || !e.target.closest?.('.share-operate .share-save')) return;
    if (loginState === 'out' && document.querySelector('#quark-save-rename .qsr-login')) {
      e.preventDefault(); e.stopImmediatePropagation();
      const note = document.querySelector('#quark-save-rename .qsr-login');
      if (note) { note.hidden = false; note.scrollIntoView({block:'center'}); }
      checkAccount(true);
    }
  },true);
  function setupPhoneView(bar) {
    if (!desktopPage() || !document.querySelector('.share-info-wrap, [class*="share-info-wrap"]')) return;
    const label = document.createElement('label');
    label.htmlFor = SCRIPT_ID + '-input';
    label.textContent = '转存后的名称';
    label.style.display = 'none';
    bar.prepend(label);
    const root = document.documentElement;
    const key = 'qsr-display-v1';
    const touch = navigator.maxTouchPoints > 0 || matchMedia('(pointer: coarse)').matches;
    let mode = touch || window.innerWidth < 760 ? 'phone' : 'original';
    try { mode = localStorage.getItem(key) || mode; } catch (_) {}
    if (!['original','phone','large'].includes(mode)) mode = 'phone';
    const toggle = document.createElement('button');
    toggle.type = 'button';
    toggle.style.cssText = 'border:1px solid #b6cef9;border-radius:9px;background:#eff6ff;padding:6px 10px;color:#17469a;min-height:36px;font:600 15px/1.25 system-ui;white-space:nowrap;cursor:pointer';
    toggle.className = 'qsr-size';
    attachBlueCard(bar,toggle);
    if (!document.getElementById('qsr-phone-css')) {
      const style = document.createElement('style');
      style.id = 'qsr-phone-css';
      style.textContent = `
html.qsr-phone {zoom:var(--qsr-scale)!important; -webkit-text-size-adjust:100%;overflow:auto!important}
html.qsr-phone body {min-width:0!important;width:100%!important;height:auto!important;overflow:auto!important;margin:0!important}
.qsr-phone :is(#root,#app,[class*="DetailLayout--"],[class*="ShareDetail--"],[class*="CommonHeader--wrap"],[class*="CommonFooter--"],.share-detail-content,.share-content) {min-width:0!important;max-width:100%!important;box-sizing:border-box!important}
html.qsr-phone body [class*="DetailLayout--share-detail-container--"] [class*="DetailLayout--header-wrap--"],
.qsr-phone [class*="DetailLayout--header-wrap--"],.qsr-phone [class*="CommonHeader--wrap"] {position:relative!important;min-width:0!important;width:100%!important;overflow-x:auto!important;overflow-y:hidden!important}
.qsr-phone :is([class*="DetailLayout--content--"],[class*="ShareDetail--content--"],[class*="ShareDetail--container--"],.share-detail-content,.share-detail-content .share-content) {width:100%!important;height:auto!important;margin:0!important;padding:0!important}
.qsr-phone :is(.share-content-right,.share-right-side-content,.share-info-right-content .open-share) {display:none!important}
.qsr-phone .share-detail-content .share-info-wrap {flex-wrap:wrap!important;gap:8px!important;padding:10px!important;min-width:0!important}
.qsr-phone .share-info-wrap :is(.share-info,.info-detail,.info-title,.info-stat) {min-width:0!important;max-width:100%!important;flex-wrap:wrap!important}
.qsr-phone .share-info-wrap .author-name {font-size:var(--qsr-font)!important;line-height:1.4!important;max-width:70vw!important}
.qsr-phone #quark-save-rename {display:flex!important;flex:1 0 100%!important;min-width:0!important;max-width:100%!important;box-sizing:border-box;margin:0!important;padding:9px!important;gap:7px!important;background:#f3f7ff;border-radius:12px}
.qsr-phone #quark-save-rename-input {flex:1 1 150px!important;width:0!important;min-width:120px!important;font-size:var(--qsr-font)!important;height:44px!important;border-radius:8px!important;color:#152b49;background:white}
.qsr-phone #quark-save-rename-status {order:3;flex:1 0 100%;overflow-wrap:anywhere;font:500 14px/1.5 system-ui!important}
.qsr-phone .share-detail-content :is(.file-list,.ant-table-wrapper,.ant-table-scroll,.list-file-share-height) {min-width:0!important;max-width:100%!important}
.qsr-phone .share-detail-content .list-file-share-height {height:var(--qsr-list-height)!important}
.qsr-phone .share-detail-content :is(.ant-table-body,.ant-table-header,.file-list-breadcrumb) {overflow-x:auto!important}
.qsr-phone .share-detail-content :is(.filename,.filename-real,.filename-text,.item-tit,.bcrumb-filename,.td-file,.file-click-wrap,.share-path-wrap,.path-name,.ant-table-row td) {font-size:var(--qsr-font)!important;line-height:1.4!important}
.qsr-phone .share-detail-content .ant-checkbox-inner {width:21px!important;height:21px!important}
.qsr-phone .share-detail-content .ant-table-row td {height:50px!important}
.qsr-phone .share-detail-content .share-operate {height:auto!important;padding:10px 12px calc(10px + env(safe-area-inset-bottom))!important}
.qsr-phone .share-operate .operate-wrap {flex-flow:column wrap!important;align-items:stretch!important;gap:10px}
.qsr-phone .share-operate :is(.share-path,.share-btns) {width:100%!important;max-width:100%!important;min-width:0!important;margin:0!important;box-sizing:border-box;gap:8px}
.qsr-phone .share-operate .share-path {height:44px!important}
.qsr-phone .share-operate :is(.share-save,.share-download) {height:48px!important;font-size:var(--qsr-font)!important;margin:0!important;border-radius:12px!important;justify-content:center}
.qsr-phone .share-operate .share-save {flex:1!important;width:auto!important;min-width:0!important}
.qsr-phone .share-operate :is(.share-save,.share-download) span {font-size:inherit!important}
.qsr-phone .ant-modal {max-width:calc(100% - 16px)!important;top:12px!important;margin:0 auto!important}
.qsr-phone .ant-modal-body {overflow:auto!important;max-height:var(--qsr-dialog-height)!important}
.qsr-phone .ant-modal :is(.ant-btn,.ant-input,.ant-modal-title,.ant-tree-title) {font-size:17px!important;min-height:40px}
.qsr-phone [class*="CommonFooter--footer--"],.qsr-phone [class*="DetailLayout--client-download--"] {display:none!important}
.qsr-phone [class*="CommonHeader--wrap--"] {height:auto!important;padding:6px 12px!important}
.qsr-phone [class*="CommonHeader--container--"] {min-height:40px;flex-wrap:wrap;gap:6px}
.qsr-phone [class*="CommonHeader--logo--"] {max-width:32%;display:flex;align-items:center}
.qsr-phone [class*="CommonHeader--logo--"] :is(img,svg) {max-width:100%;height:auto}
.qsr-phone [class*="CommonHeader--right-wrap--"] {flex-wrap:wrap!important;min-width:0;max-width:100%;gap:6px}
.qsr-phone .share-detail-content .share-content {border:0!important;border-radius:0!important;min-height:0!important}
.qsr-phone .share-detail-content .share-info-wrap {padding:12px!important;gap:10px!important}
.qsr-phone .share-info-wrap .share-info-right-content {min-width:0!important;flex:1 1 100%!important;margin:0!important}
.qsr-phone .share-info-right-content :is(.ant-input-affix-wrapper,.ant-input-search,input) {width:100%!important;min-width:0!important;max-width:100%!important;margin:0!important;font-size:16px!important}
.qsr-phone #quark-save-rename {display:grid!important;grid-template-columns:minmax(0,1fr) auto;align-items:center;background:#f2f6ff;border:1px solid #dce6fa;padding:9px 11px 11px!important;gap:8px!important}
.qsr-phone #quark-save-rename label {display:block!important;font:600 15px/1.4 system-ui;color:#203755}
.qsr-phone #quark-save-rename button {background:white!important;min-height:34px!important;font-size:14px!important;padding:5px 10px!important}
.qsr-phone #quark-save-rename-input {grid-column:1/-1;grid-row:2;width:100%!important;min-width:0!important;padding:0 10px!important;border-color:#c9d8f2!important}
.qsr-phone #quark-save-rename-input:focus {border-color:#235bdd!important;box-shadow:0 0 0 3px #235bdd1a}
.qsr-phone #quark-save-rename-status {grid-column:1/-1;grid-row:3;line-height:1.35!important}
.qsr-phone #quark-save-rename-status[data-ok] {color:#047856!important;font-weight:650!important}
.qsr-phone .share-detail-content .share-content .file-list {flex:0 1 auto!important;height:auto!important;min-height:0!important}
.qsr-phone .share-detail-content .list-file-share-height:not(:has(.share-grid,.view-thumbnail-content)),
.qsr-phone .share-detail-content .list-file-share-height .ant-table-wrapper {height:auto!important;min-height:0!important;flex:0 1 auto!important}
.qsr-phone .share-detail-content .file-list .ant-table-body {min-height:0!important;height:auto!important;max-height:var(--qsr-list-height)!important;overflow-y:auto!important}
.qsr-phone .share-detail-content .file-list .ant-table-row td {height:54px!important;vertical-align:middle}
.qsr-phone .share-detail-content .share-operate {border-top:1px solid #e8edf5!important;background:white;gap:6px}
.qsr-phone .share-operate .share-path {background:#f7f9fc!important;border:1px solid #e1e7f0!important;border-radius:10px!important}
.qsr-phone .share-operate .share-download {width:auto!important;min-width:78px!important;padding:0 12px!important;background:#eef3fc!important;border:0!important;color:#25447b!important}
.qsr-phone .share-operate .share-save {font-weight:600!important;min-height:50px!important}
#quark-save-rename :is(.qsr-head,.qsr-controls,.qsr-title,.qsr-login) {display:none}
#quark-save-rename :is(.qsr-editor,.qsr-head) {display:contents}
#quark-save-rename .qsr-head>:not(.qsr-size) {display:none}
html.qsr-phone body,html.qsr-phone [class*="DetailLayout--share-detail-container--"] {background:#edf2fa!important}
html.qsr-phone:not(.qsr-details) :is([class*="DetailLayout--header-wrap--"],[class*="CommonHeader--wrap--"],[class*="ShareDetail--header-wrap--"]) {display:none!important}
html.qsr-phone:not(.qsr-details) .share-detail-content .share-info-wrap:has(#quark-save-rename)>:not(#quark-save-rename) {display:none!important}
html.qsr-phone .share-detail-content {padding:14px 10px 24px!important;align-items:flex-start!important;justify-content:center!important}
html.qsr-phone .share-detail-content .share-content {max-width:560px!important;margin:0 auto!important;border-radius:23px!important;box-shadow:0 8px 28px #24365612;background:white!important}
html.qsr-phone .share-detail-content .share-info-wrap {padding:0!important;gap:0!important;border:none!important}
html.qsr-phone .share-detail-content .share-info-wrap>:not(#quark-save-rename) {padding:10px!important}
html.qsr-phone #quark-save-rename {order:-1;display:flex!important;flex-direction:column;flex-wrap:nowrap!important;align-items:stretch!important;width:100%!important;gap:0!important;padding:0!important;border:none;border-radius:23px 23px 0 0;overflow:hidden;background:radial-gradient(circle at 105% 38%,transparent 0 85px,#ffffff0d 86px 103px,#ffffff08 104px 123px,transparent 124px),linear-gradient(115deg,#205ff1,#284dd1);color:white;box-sizing:border-box}
html.qsr-phone #quark-save-rename label {display:none!important}
html.qsr-phone #quark-save-rename button {cursor:pointer;background:transparent!important;border:0!important;box-shadow:none;color:inherit;padding:0!important;font:500 14px/1.35 system-ui!important}
html.qsr-phone #quark-save-rename .qsr-head,html.qsr-phone #quark-save-rename .qsr-head>*,html.qsr-phone #quark-save-rename .qsr-controls {display:flex;align-items:center;gap:8px}
html.qsr-phone #quark-save-rename .qsr-head {padding:15px 17px 0;font-size:16px}
html.qsr-phone #quark-save-rename .qsr-head strong {font-weight:600;white-space:nowrap}
html.qsr-phone #quark-save-rename .qsr-head .qsr-account {margin-left:auto;font-size:13px!important}
html.qsr-phone #quark-save-rename button.qsr-size {background:#ffffff26!important;min-width:40px;justify-content:center;font:600 16px system-ui!important}
html.qsr-phone #quark-save-rename .qsr-editor {display:block;padding:16px 19px 19px}
html.qsr-phone #quark-save-rename .qsr-title {display:block;position:relative;text-align:left;width:100%;padding-right:28px!important;overflow-wrap:anywhere}
html.qsr-phone #quark-save-rename .qsr-title:after {content:'✎';position:absolute;right:0;top:2px;font-size:23px}
html.qsr-phone #quark-save-rename .qsr-title strong {display:block;font:650 calc(var(--qsr-font) + 8px)/1.3 system-ui}
html.qsr-phone #quark-save-rename .qsr-title small {display:block;color:#e6eeff;font:400 calc(var(--qsr-font) - 2px)/1.45 system-ui;margin-top:5px}
html.qsr-phone #quark-save-rename .editing .qsr-title,html.qsr-phone #quark-save-rename .qsr-editor:not(.editing) input {display:none}
html.qsr-phone #quark-save-rename-status {order:0;flex:none!important;padding:10px 17px;background:#f3f7ff;overflow-wrap:anywhere}
html.qsr-phone #quark-save-rename-status[data-idle] {display:none}
html.qsr-phone #quark-save-rename-status[data-ok] {background:#eaf9f3}
html.qsr-phone #quark-save-rename .qsr-controls {justify-content:space-between;padding:7px 17px;background:#fff;color:#536580;border-bottom:1px solid #edf1f7}
html.qsr-phone #quark-save-rename [role=switch] {display:flex;align-items:center;gap:8px}
.qsr-controls i {border-radius:20px;width:38px;height:23px;padding:3px;display:flex;background:#a8b3c6}
.qsr-controls i:after {content:'';border-radius:50%;width:17px;height:17px;background:#fff}
.qsr-controls [aria-checked=true] i {background:#235cec;justify-content:flex-end}
html.qsr-phone #quark-save-rename .qsr-login:not([hidden]) {display:block;background:white;color:#162945;padding:17px}
.qsr-login strong {font-size:18px}.qsr-login p {font-size:15px;line-height:1.55;margin:6px 0 12px;color:#536580}
.qsr-login div {display:flex;align-items:center;gap:18px}
.qsr-login a {padding:12px 10px;border-radius:12px;text-decoration:none;background:#235cec;color:white!important;flex:1;text-align:center;font:600 16px system-ui}
.qsr-phone .share-detail-content .share-operate {border-radius:0 0 23px 23px!important;padding:14px 16px 18px!important}
.qsr-phone .share-detail-content .share-operate .share-save {background:#235cec!important;border-radius:15px!important}
.qsr-phone .share-detail-content .share-operate .share-path {background:white!important;border:0!important;padding:0!important}
.qsr-phone .share-detail-content .share-operate .share-download {border-radius:15px!important}
.qsr-phone .share-detail-content .share-breadcrumb {padding:0 14px!important}
html.qsr-phone body .share-detail-content {padding:14px 10px 24px!important}
html.qsr-phone body .share-detail-content .share-content {margin:0 auto!important;max-width:560px!important}
html.qsr-phone #quark-save-rename .qsr-head button.qsr-size {color:#fff!important}
html.qsr-phone .share-detail-content .share-info-wrap:has(#quark-save-rename) {border-radius:23px 23px 0 0}
html.qsr-phone body .share-detail-content:has(#quark-save-rename) {padding:14px 10px 24px!important;box-sizing:border-box!important}
html.qsr-phone body .share-detail-content .share-content:has(#quark-save-rename) {margin:0 auto!important;max-width:560px!important}
`;
      document.head.append(style);
    }
    function apply() {
      const width = window.innerWidth;
      const physical = screen.width || width;
      const fit = touch && width > 720 ? Math.min(physical, 460) : width;
      const scale = Math.max(1,Math.min(4,width / fit));
      const height = window.innerHeight / scale;
      root.style.setProperty('--qsr-scale',String(scale));
      root.style.setProperty('--qsr-list-height',Math.max(220,Math.min(540,height - 410)) + 'px');
      root.style.setProperty('--qsr-dialog-height',Math.max(180,height - 170) + 'px');
      root.style.setProperty('--qsr-font',mode === 'large' ? '21px' : '18px');
      root.classList.toggle('qsr-phone',mode !== 'original');
      toggle.textContent = {original:'手机排版',phone:'Aa',large:'原版'}[mode];
      toggle.title = {original:'手机排版',phone:'加大字号',large:'原版排版'}[mode];
      toggle.setAttribute('aria-label',toggle.title);
      if (mode !== 'original' && bar.isConnected) checkAccount(true);
    }
    toggle.onclick = e => {
      e.stopPropagation();
      mode = {original:'phone',phone:'large',large:'original'}[mode];
      try { localStorage.setItem(key,mode); } catch (_) {}
      apply();
    };
    window.addEventListener('resize',function resize() {
      if (!bar.isConnected) window.removeEventListener('resize',resize);
      else apply();
    });
    apply();
  }

  function buildBar(value) {
    const bar = document.createElement('div');
    bar.id = SCRIPT_ID;
    bar.style.cssText = [
      'display:inline-flex', 'gap:6px', 'align-items:center',
      'font:13px/1.4 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif',
      'margin-left:12px', 'vertical-align:middle', 'flex-wrap:wrap', 'max-width:calc(100vw - 24px)'
    ].join(';');

    const input = document.createElement('input');
    input.id = `${SCRIPT_ID}-input`;
    input.type = 'text';
    input.placeholder = '保存后重命名（可选）';
    input.value = lastName;
    input.addEventListener('input', () => { lastName = input.value; });
    input.style.cssText = 'width:min(280px,70vw);padding:4px 8px;border:1px solid #cbd5e1;border-radius:5px;font:inherit;outline:none;height:32px;box-sizing:border-box';

    const status = document.createElement('span');
    status.setAttribute("role","status");
    status.id = `${SCRIPT_ID}-status`;
    status.style.cssText = 'color:#64748b;font-size:12px;white-space:nowrap';

    status.textContent = lastStatus;
    if (desktopPage() && lastStatus.includes('等待网页转存')) status.textContent = '电脑版 · 保存后自动改名';
    if (lastStatus.includes('✓ 已重命名')) status.textContent = lastStatus.slice(lastStatus.indexOf('✓'));
    status.style.color = lastColor;
    status.style.whiteSpace = 'normal';
    bar.appendChild(input);
    bar.appendChild(status);
    if (lastStatus.includes('等待网页转存')) status.dataset.idle = '1';
    setupPhoneView(bar);
    return bar;
  }

  /**
   * 只往真正的分享信息区里插；插不进去就返回 false 交给重试。
   * 旧实现只要页面上出现任意 <button> 就注入，header 还没渲染时会掉进浮动兜底并永久停在那里。
   */
  function mountMobile() {
    if (!document.body) return false;
    const old = document.getElementById(SCRIPT_ID);
    if (old?.dataset.mobile) return true;
    old?.remove();
    document.documentElement.classList.remove('qsr-phone');
    const bar = buildBar(lastName);
    bar.dataset.mobile = '1';
    bar.style.cssText = 'position:fixed;left:10px;right:10px;bottom:calc(12px + env(safe-area-inset-bottom,0px));margin:auto;max-width:480px;max-height:40vh;overflow:auto;box-sizing:border-box;z-index:2147483646;display:flex;align-items:center;flex-wrap:wrap;gap:8px;padding:12px;border:1px solid #ccd9ed;border-radius:15px;box-shadow:0 3px 22px #17255422;background:white;color:#152b49';
    const input = bar.querySelector('input'), status = bar.querySelector('span');
    input.style.cssText = 'flex:1;min-width:0;height:44px;font:17px system-ui;color:#172554;background:white;padding:6px;border-radius:8px;border:1px solid #b9cbe5;box-sizing:border-box';
    status.style.cssText = 'order:3;width:100%;white-space:normal;overflow-wrap:anywhere;font:15px/1.45 system-ui;color:#954800';
    if (lastStatus.includes('等待网页转存')) status.textContent = 'v1.0.8 · 移动版只能转存。要自动改名，请先在浏览器切换电脑版。';
    const fold = document.createElement('button');
    fold.type = 'button';
    fold.style.cssText = 'font:600 15px system-ui;background:#edf4ff;color:#154599;border:0;border-radius:9px;padding:9px';
    fold.textContent = '收起';
    fold.onclick = () => {
      input.hidden = status.hidden = !input.hidden;
      fold.textContent = input.hidden ? '改名设置' : '收起';
      bar.style.left = input.hidden ? 'auto' : '10px';
    };
    bar.append(fold);
    document.body.append(bar);
    return true;
  }
  function injectUI() {
    if (mobilePage()) return mountMobile();
    const target = document.querySelector('.share-info-wrap, [class*="share-info-wrap"]');
    const existing = document.getElementById(SCRIPT_ID);
    if (existing) {
      if (target && existing.style.position === 'fixed' && !target.contains(existing)) existing.remove();
      else return true;
    }
    if (!target) return false;

    const rawTitle = getSourceTitle();
    if (rawTitle) console.debug('[quark-save-rename] _title =', rawTitle);

    const cleaned = rawTitle ? cleanMovieName(rawTitle) : '';
    if (rawTitle && !cleaned) {
      console.warn('[quark-save-rename] 标题清洗后为空，请手动填写：', JSON.stringify(rawTitle));
    }

    const bar = buildBar(cleaned);
    target.style.display = 'flex';
    target.style.alignItems = 'center';
    target.appendChild(bar);
    return true;
  }

  function injectFloatingBar() {
    if (document.getElementById(SCRIPT_ID)) return;
    if (desktopPage() && !document.querySelector('.share-detail-content')) return;
    const bar = buildBar(cleanMovieName(getSourceTitle()));
    bar.style.cssText += ';position:fixed;top:14px;left:50%;transform:translateX(-50%);z-index:2147483647;background:rgba(255,255,255,.96);border:1px solid #e2e8f0;border-radius:8px;padding:6px 10px;box-shadow:0 4px 16px rgba(15,23,42,.15)';
    (document.body || document.documentElement).appendChild(bar);
  }

  function setStatus(text, color = '#64748b') {
    text = 'v1.0.8 · ' + routeLabel + text;
    lastStatus = text;
    lastColor = color;
    const el = document.getElementById(`${SCRIPT_ID}-status`);
    if (el) {
      delete el.dataset.idle;
      const success = text.includes('✓ 已重命名');
      el.toggleAttribute('data-ok',success);
      el.title = text;
      el.textContent = success ? text.slice(text.indexOf('✓')) : text;
      el.style.color = color;
      if (el.hidden && el.parentElement.dataset.mobile) el.parentElement.querySelector('button')?.click();
    }
  }

  // ── API hook ─────────────────────────────────────────────────────────────────

  function endpoint(raw) {
    try {
      const url = new URL(raw, location.href);
      if (!/^https:\/\/(drive-(m|h|pc)|pan)\.quark\.cn$/.test(url.origin)) return;
      if (url.pathname === '/1/clouddrive/share/sharepage/save' ||
          url.pathname === '/1/clouddrive/task') return url;
    } catch (_) {}
  }

  // 仅在本次转存所属的手机接口使用网页会话，禁止重定向和跨域转交。
  function isShareSave(url) {
    return !!url && ['drive-m.quark.cn', 'drive-h.quark.cn', 'pan.quark.cn'].includes(url.hostname)
      && url.pathname.endsWith('/sharepage/save');
  }
  function observeResult(url, body, mobileSession) {
    const data = body?.data;
    if (url.pathname.endsWith('/task')) {
      const id = url.searchParams.get('task_id');
      pending.get(id)?.(body);
      return;
    }
    if (!data?.task_id) {
      if (Number(body?.code) === 31001 || Number(body?.status) === 401 || /require login/i.test(body?.message)) showLoginState('out');
      setStatus(body?.message || '未取得转存任务编号', '#b91c1c');
      return;
    }
    const id = String(data.task_id);
    if (seen.has(id)) return;
    seen.add(id);
    const sameSite = url.origin === location.origin;
    const api = url.origin + '/1/clouddrive';
    const mobile = isShareSave(url) && (url.hostname === 'drive-m.quark.cn' ||
      url.searchParams.get('fr') === 'h5' || !!mobileSession);
    routeLabel = url.hostname.split('.')[0] + (mobile ? '/H5' : '/PC') + ' · ';
    if (mobile && document.body) mountMobile();
    const context = {
      api, mobile, sameSite,
      params: mobile ? 'pr=ucpro&fr=h5' : PARAMS,
      headers: mobile && mobileSession ? { 'x-clouddrive-st': mobileSession } : {}
    };
    onSaveTaskCreated(id, context).catch(err => setStatus('改名失败：' + err.message, '#b91c1c'));
  }

  function hookSaveAPI() {
    const origOpen = pageWindow.XMLHttpRequest.prototype.open;
    const origSend = pageWindow.XMLHttpRequest.prototype.send;

    const xhr = pageWindow.XMLHttpRequest.prototype;
    const setHeader = xhr.setRequestHeader;
    const saves = new WeakMap();
    xhr.setRequestHeader = function (name, value) {
      const result = setHeader.call(this, name, value);
      if (saves.has(this) && String(name).toLowerCase() === 'x-clouddrive-st') saves.set(this, value);
      return result;
    };
    xhr.open = function (method, url, ...rest) {
      saves.delete(this);
      if (isShareSave(endpoint(url))) saves.set(this, '');
      this._qsrUrl = url;
      return origOpen.call(this, method, url, ...rest);
    };
    pageWindow.XMLHttpRequest.prototype.send = function (body) {
      const url = endpoint(this._qsrUrl);
      if (url) {
        const session = saves.get(this);
        saves.delete(this);
        this.addEventListener('loadend', function () {
          try {
            const d = this.responseType === 'json' ? this.response : JSON.parse(this.responseText);
            observeResult(url, d, session);
          } catch (_) {
            if (url.pathname.endsWith('/save')) setStatus('无法读取保存响应', '#b91c1c');
          }
        }, { once: true });
      }
      return origSend.call(this, body);
    };

    // 初始的 fetch 也要包一层：旧实现只包装「页面重新赋值」后的 fetch，
    // 站点一直用原生 fetch 时钩子根本不会生效。
    const origFetch = pageWindow.fetch;
    const wrap = (fn) => {
      if (typeof fn !== 'function' || fn.__qsrWrapped) return fn;
      const wrapped = function (input, init) {
        const url = typeof input === 'string' ? input : input?.url || String(input || '');
        const p = fn.call(this, input, init);
        const target = endpoint(url);
        if (target) {
          let session;
          if (isShareSave(target)) {
            try { session = new Headers(init?.headers ?? input?.headers).get('x-clouddrive-st'); } catch (_) {}
          }
          p.then(r => r.clone().json()).then(d => observeResult(target, d, session)).catch(() => {
            if (target.pathname.endsWith('/save')) setStatus('未取得保存结果', '#b91c1c');
          });
        }
        return p;
      };
      wrapped.__qsrWrapped = true;
      return wrapped;
    };

    let _fetch = wrap(origFetch);
    try {
      Object.defineProperty(pageWindow, 'fetch', {
        get() { return _fetch; },
        set(fn) { _fetch = wrap(fn); },
        configurable: true
      });
    } catch (_) {
      pageWindow.fetch = _fetch;
    }
  }

  // ── After save: poll task → get fid → rename ─────────────────────────────────

  async function onSaveTaskCreated(taskId, context) {
    const input = document.getElementById(`${SCRIPT_ID}-input`);
    if (!autoRename && document.documentElement.classList.contains('qsr-phone')) {
      setStatus('已提交转存，自动改名已关闭');
      return;
    }
    const rawName = (input?.value ?? lastName).trim();
    if (!rawName) { setStatus('未填写新名称，跳过重命名', '#64748b'); return; }

    const newName = cleanMovieName(rawName);
    if (!newName) {
      setStatus('名称清洗后为空，已跳过（请手动填写）', '#b91c1c');
      return;
    }
    if (input && newName !== rawName) { input.value = newName; input.dispatchEvent(new Event('input')); }

    setStatus('保存中…', '#0f766e');
    const fids = await pollTask(taskId, context);


    setStatus(`重命名中… (${fids.length})`, '#7c3aed');

    let ok = 0;
    let lastError = '';
    const deferred = [];

    for (const fid of fids) {
      const r = await renameOne(fid, newName, context);
      if (r.ok) ok++;
      else if (r.forbidden) { deferred.push(...fids.slice(fids.indexOf(fid))); break; }
      else { lastError = r.message || lastError; }
    }

    if (deferred.length) { queueRename(deferred, newName); return; }
    if (ok === fids.length) {
      setStatus(fids.length > 1 ? `✓ 已重命名 ${ok} 项` : '✓ 已重命名', '#047857');
    } else if (ok > 0) {
      setStatus(`部分成功 ${ok}/${fids.length}`, '#b45309');
    } else {
      setStatus(`失败：${lastError || '未知错误'}`, '#b91c1c');
    }
  }

  async function pollTask(id, {api, mobile, sameSite, params, headers}) {
    // 优先复用网页自己的任务响应，只处理本页捕获的转存编号。
    let ids, failure, wake, missing = false, reason = '';
    const completed = new Promise(resolve => { wake = resolve; });
    function accept(body) {
      if (ids || failure) return;
      const data = body?.data;
      if (data?.task_id != null && String(data.task_id) !== id) return;
      if (Number(body?.code) === 31001 || Number(body?.status) === 401) {
        if (!mobile) showLoginState('out');
        reason = '查询任务时未登录，请在当前浏览器登录夸克网盘';
        return;
      }
      if (Number(body?.code)) { reason = body.message || '任务查询错误 ' + body.code; return; }
      if (Number(data?.status) === 3) {
        failure = data.message || '夸克返回转存任务失败';
        wake();
      } else if (Number(data?.status) === 2) {
        const list = data.save_as?.save_as_top_fids;
        if (Array.isArray(list) && list.length && list.every(fid => typeof fid === 'string' && fid.trim() && fid !== '0')) {
          ids = [...new Set(list)];
          wake();
        } else if (!missing) {
          missing = true;
          setStatus('转存完成，等待文件 ID…', '#b45309');
        }
      }
    }
    pending.set(id, accept);
    const deadline = Date.now() + 30000;
    try {
      await Promise.race([completed, sleep(1600)]);
      for (let i = 0; !ids && !failure && Date.now() < deadline; i++) {
        const base = (sameSite || mobile) ? api : (i % 2 ? API : api);
        const ctrl = typeof AbortController === 'function' ? new AbortController() : null;
        let timer;
        try {
          const query = pageWindow.fetch(base + '/task?' + params + '&task_id=' + encodeURIComponent(id) + '&retry_index=' + i,
            { credentials: 'include', headers, redirect: 'error', signal: ctrl?.signal, cache: 'no-store' }).then(async r => {
              if (r.status === 401) return {status:401};
              if (!r.ok) throw new Error('HTTP ' + r.status);
              return r.json();
            });
          const timeout = new Promise((_, reject) => {
            timer = setTimeout(() => reject(new Error('请求超时')), Math.min(4500, deadline - Date.now()));
          });
          const body = await Promise.race([completed, query, timeout]);
          if (body) accept(body);
        } catch (err) { if (!reason) reason = '查询转存任务失败：' + err.message; }
        finally { clearTimeout(timer); ctrl?.abort(); }
        await Promise.race([completed, sleep(900)]);
      }
      if (ids) return ids;
      throw new Error(failure || (missing ? '转存完成，但夸克未返回新文件 ID' : reason || '等待转存完成超时'));
    } finally { pending.delete(id); }
  }

  async function renameOne(fid, name, {api, mobile, sameSite, params, headers}, attempts = 3) {
    let lastError = '';
    for (let i = 0; i < attempts; i++) {
      // 任务刚完成时文件可能还没落盘，第一次多等一会儿
      await sleep(i === 0 ? 1500 : 1200);
      try {
        const base = !mobile && api === 'https://drive-h.quark.cn/1/clouddrive' ? API : api;
        const res = await pageWindow.fetch(`${base}/file/rename?${params}`, {
          method: 'POST',
          credentials: 'include',
          redirect: 'error',
          headers: { 'Content-Type': 'application/json', ...headers },
          body: JSON.stringify({ fid, file_name: name })
        });
        const d = await res.json();
        if (mobile && /h5\s+forbidden/i.test(d.message || '')) return {ok:false,forbidden:true};
        if (res.status === 401 || Number(d.code) === 31001 || /require login/i.test(d.message)) {
          if (!mobile) showLoginState('out');
          if (sameSite) return {ok:false, message:'pan 同域改名被拒绝（HTTP ' + res.status + '，代码 ' + (d.code ?? '未知') + '）', network:false};
          if (!mobile) return {ok:false, message:'电脑端未登录，请在同一浏览器打开 pan.quark.cn/list 登录', network:false};
          return { ok: false, message: headers['x-clouddrive-st']
            ? '夸克未认可手机登录状态，请切换电脑模式登录后再试'
            : '未取得手机网页登录状态，请重新打开分享页登录后再试', network: false };
        }

        if (Number(d.code) === 0 && d.code != null) return { ok: true };
        // 业务错误（重名、非法字符等）重试没有意义
        return { ok: false, message: d.message || `code ${d.code}`, network: false };
      } catch (err) {
        lastError = err?.message || String(err);
      }
    }
    return { ok: false, message: lastError, network: true };
  }

  function cleanMovieName(raw) {
    const src = String(raw || '').trim();
    if (!src) return '';

    // 年份：优先括号内的 19xx/20xx，其次空格/点分隔的独立年份
    const ym = src.match(/[（(]\s*((?:19|20)\d{2})\s*[)）]/) ||
               src.match(/(?:^|[\s._-])((?:19|20)\d{2})(?=[\s._-]|$)/);
    const year = ym ? ym[1] : '';

    // 只剥离标签，绝不把【】里的内容当片名（旧实现会因此把真名整段丢掉）
    const name = src
      .replace(/[\u{1F000}-\u{1FFFF}\u{2600}-\u{27FF}\u{FE0F}\u{200D}]/gu, ' ')
      .replace(/【[^】]*】/g, ' ')
      .replace(/\[[^\]]*\]/g, ' ')
      .replace(/（[^）]*）/g, ' ')
      .replace(/\([^)]*\)/g, ' ')
      .replace(/[\/\\:*?"<>|]/g, ' ')
      .replace(/[ˍ˜~·•]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();

    // 剥完连一个字都没有：宁可留空让用户手填，也不要只留一个 (年份)
    if (!name || !/[\p{L}\p{N}]/u.test(name)) return '';

    const out = year && !name.includes(year) ? `${name} (${year})` : name;
    return out.replace(/\s+/g, ' ').trim().slice(0, 100);
  }

  function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

  // ── Init ─────────────────────────────────────────────────────────────────────

  function init() {
    let tries = 0;
    const tick = () => {
      if (injectUI()) return;
      // 等分享信息区渲染，最多 10 秒；仍然没有才退回浮动条
      if (++tries > 6) { injectFloatingBar(); return; }
      setTimeout(tick, 500);
    };
    tick();
    let timer;
    new MutationObserver(() => {
      const bar = document.getElementById(SCRIPT_ID);
      if (timer || bar?.dataset.mobile || (bar?.style.position === '' && !mobilePage())) return;
      timer = setTimeout(() => {
        timer = null;
        if (!injectUI()) injectFloatingBar();
      }, 500);
    }).observe(document, { childList: true, subtree: true });
  }

  init();
})();

} else {
  const startPrecheck = () => {
(function () {
  'use strict';

  // 本地兜底白名单。GitHub 白名单文件不可用时，脚本会回退到这里。
  const LOCAL_FALLBACK_WHITELIST = [
    'https://www.xn--wcv59z.com/',
    'https://www.qmp4.com/',
    'https://www.wdku.net/'
  ];
  const REMOTE_WHITELIST_URL = 'https://raw.githubusercontent.com/hahapkpk/tools/main/quark-link-precheck.whitelist.json';

  const SCRIPT_ID = 'codex-quark-link-precheck';
  const CACHE_PREFIX = `${SCRIPT_ID}:cache:`;
  const CACHE_TTL = 6 * 60 * 60 * 1000;
  const WHITELIST_CACHE_KEY = `${SCRIPT_ID}:remote-whitelist-cache`;
  const WHITELIST_CACHE_TTL = 30 * 60 * 1000;
  let CONCURRENCY = Number(readValue('concurrency', 6));
  if (!Number.isFinite(CONCURRENCY) || CONCURRENCY < 1) CONCURRENCY = 6;
  let CHECK_INTERVAL = Number(readValue('interval', 200));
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
      writeValue(WHITELIST_CACHE_KEY, {
        time: Date.now(),
        list: normalizeWhitelist(list)
      });
    } catch (_) {
      // Ignore storage errors.
    }
  }

  function readWhitelistCache() {
    try {
      const cached = readValue(WHITELIST_CACHE_KEY, null);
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
    AUTO_START_WHITELIST = [...new Set([...LOCAL_FALLBACK_WHITELIST, ...normalizeWhitelist(list)])];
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
        const normalizeHost = host => host.replace(/^(www|m|mobile)\./i, '');
        return normalizeHost(target.hostname) === normalizeHost(here.hostname) && here.pathname.startsWith(target.pathname);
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
      const cached = await readValue(cacheKey(item.id, item.passcode), null);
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
      await writeValue(cacheKey(item.id, item.passcode), { time: Date.now(), result });
    } catch (_) {
      // Ignore storage errors.
    }
  }

  function gmRequest(options) {
    return new Promise((resolve, reject) => {
      const request = typeof GM_xmlhttpRequest === 'function' ? GM_xmlhttpRequest :
        typeof GM !== 'undefined' && typeof GM.xmlHttpRequest === 'function' ? GM.xmlHttpRequest.bind(GM) : null;
      if (!request) return reject(new Error('脚本管理器未提供跨域请求接口，请检查脚本权限'));
      const config = {
        method: options.method || 'GET',
        url: options.url,
        data: options.data,
        timeout: options.timeout || 20000,
        responseType: options.responseType || 'json',
        headers: Object.assign({
          'Accept': 'application/json, text/plain, */*'
        }, options.headers || {}),
        onload: (response) => {
          const raw = response.response ?? response.responseText;
          const body = typeof raw === 'string' ? safeJson(raw) || raw : raw;
          resolve({
            status: response.status,
            body,
            text: typeof raw === 'string' ? raw : response.responseText || '',
            finalUrl: response.finalUrl || options.url
          });
        },
        ontimeout: () => reject(new Error('请求超时')),
        onerror: () => reject(new Error('网络请求失败'))
      };
      const result = request(config);
      if (typeof result?.then === 'function') result.then(config.onload, reject);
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
      if (c >= 1 && c <= 20) { CONCURRENCY = c; writeValue('concurrency', c); }
      if (i >= 0 && i <= 2000) { CHECK_INTERVAL = i; writeValue('interval', i); }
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
    await Promise.all(items.map((item) => removeValue(cacheKey(item.id, item.passcode))));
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


  }

  async function init() {
    if (document.documentElement.getAttribute('data-' + SCRIPT_ID)) return;

    try {
      if (typeof GM_registerMenuCommand === 'function') {
        GM_registerMenuCommand('夸克链接预检：重新检测', () => runChecks(true));
        GM_registerMenuCommand('夸克链接预检：清除本页缓存', clearCache);
      }
    } catch (_) {}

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

  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', startPrecheck, {once:true}); else startPrecheck();
}

})();
