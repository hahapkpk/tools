// ==UserScript==
// @name         京东/淘宝评价图片墙
// @namespace    https://github.com/hahapkpk/tools
// @version      0.5.32
// @description  将京东和淘宝/天猫评价图视频以纵向滚动图片墙展示。支持当前商品筛选、预览幻灯片自动播放。
// @match        https://item.jd.com/*
// @match        https://detail.tmall.com/*
// @match        https://item.taobao.com/*
// @run-at       document-idle
// @grant        none
// @downloadURL  https://raw.githubusercontent.com/hahapkpk/tools/main/jd-taobao-review-media-waterfall.user.js
// @updateURL    https://raw.githubusercontent.com/hahapkpk/tools/main/jd-taobao-review-media-waterfall.user.js
// ==/UserScript==

(function (root, factory) {
  'use strict';

  const api = factory(root);
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
    return;
  }
  api.init();
})(typeof globalThis !== 'undefined' ? globalThis : this, function (root) {
  'use strict';

  function detectSite(href) {
    if (/^https:\/\/item\.jd\.com\//.test(href)) return 'jd';
    if (/^https:\/\/(?:detail\.tmall|item\.taobao)\.com\//.test(href)) return 'taobao';
    return null;
  }

  function normalizeMediaKey(url) {
    if (!url) return '';
    try {
      const parsed = new URL(String(url).startsWith('//') ? `https:${url}` : String(url), root.location?.href || 'https://review-media-wall.local/');
      parsed.hash = '';
      parsed.search = '';
      const host = parsed.hostname.toLowerCase();
      let path = parsed.pathname;
      if (/360buyimg\.com$/.test(host)) {
        path = path.replace(/^\/[^/]+\/(?:s\d+x\d+_)?(jfs\/.*)$/i, '/$1');
      }
      if (/(?:alicdn|taobao|tbcdn|tmall)\.com$/.test(host)) {
        path = path.replace(/^\/bao\/uploaded\/+/, '/');
        path = path.replace(/(\.(?:jpg|jpeg|png|webp|gif))(?:_.+)?$/i, '$1');
        const fileName = path.split('/').filter(Boolean).pop();
        if (fileName) return `taobao:${fileName}`;
      }
      return `${host}${path}`;
    } catch (error) {
      return String(url).split(/[?#]/)[0];
    }
  }

  function mediaQualityScore(url) {
    if (!url) return 0;
    const value = String(url);
    const jdSize = value.match(/\/s(\d+)x(\d+)_jfs\//i);
    if (jdSize) return Number(jdSize[1]) * Number(jdSize[2]);
    const taobaoSize = value.match(/_(\d+)x(\d+)(?:q\d+)?\./i);
    if (taobaoSize) return Number(taobaoSize[1]) * Number(taobaoSize[2]);
    return 1000000000;
  }

  function mergePreferredMedia(existing, incoming) {
    if (mediaQualityScore(incoming.src || incoming.poster || '') <= mediaQualityScore(existing.src || existing.poster || '')) return existing;
    return {
      ...incoming,
      text: existing.text,
      meta: existing.meta,
      spec: incoming.spec || existing.spec,
      poster: incoming.poster || existing.poster
    };
  }

  function createMediaStore() {
    let media = [];
    const keyed = (item) => normalizeMediaKey(item.src || item.poster || '');

    function unique(items) {
      const result = [];
      const seen = new Set();
      const indexByKey = new Map();
      items.forEach((item) => {
        const key = keyed(item);
        if (!key) return;
        if (seen.has(key)) {
          const index = indexByKey.get(key);
          result[index] = mergePreferredMedia(result[index], item);
          return;
        }
        seen.add(key);
        indexByKey.set(key, result.length);
        result.push(item);
      });
      return result;
    }

    return {
      replace(items) {
        media = unique(items);
      },
      append(items) {
        media = unique(media.concat(items));
      },
      items() {
        return media.slice();
      }
    };
  }

  function pickDominantSpec(items) {
    const counts = new Map();
    (items || []).forEach((item) => {
      const spec = String(item?.spec || '').trim();
      if (spec) counts.set(spec, (counts.get(spec) || 0) + 1);
    });
    let best = '';
    let bestCount = 0;
    counts.forEach((count, spec) => {
      if (count > bestCount) {
        best = spec;
        bestCount = count;
      }
    });
    return best;
  }

  function filterMedia(items, filter) {
    return filter === 'all' ? items.slice() : items.filter((item) => item.type === filter);
  }

  function mediaProgressFingerprint(items) {
    const reviewKeys = new Set();
    const mediaKeys = [];
    items.forEach((item) => {
      if (item.reviewKey) reviewKeys.add(String(item.reviewKey));
      const key = normalizeMediaKey(item.src || item.poster || '');
      if (key) mediaKeys.push(key);
    });
    return `${items.length}|${Array.from(reviewKeys).sort().join(',')}|${mediaKeys.slice(-12).join(',')}`;
  }

  function createLoadProgressTracker(repeatLimit = 3) {
    let lastSignature = '';
    let repeated = 0;
    return {
      record(signature, added) {
        if (added) {
          lastSignature = signature;
          repeated = 0;
          return { repeated, exhausted: false };
        }
        repeated = signature && signature === lastSignature ? repeated + 1 : 0;
        lastSignature = signature;
        return { repeated, exhausted: repeated >= repeatLimit };
      },
      reset() {
        lastSignature = '';
        repeated = 0;
      }
    };
  }

  function shouldAutoFillCurrentProduct({ active, added, nearBottom, loadingState }) {
    return Boolean(active && added && nearBottom && loadingState !== 'loading' && loadingState !== 'exhausted');
  }

  const STORAGE_KEYS = {
    cardSize: 'reviewMediaWall.cardSize',
    contextWidth: 'reviewMediaWall.contextWidth'
  };
  const CARD_SIZES = new Set(['small', 'medium', 'large']);
  const DEFAULT_CONTEXT_WIDTH = 420;
  const MIN_CONTEXT_WIDTH = 320;
  const MAX_CONTEXT_WIDTH = 700;
  const SCRIPT_VERSION = '0.5.32';
  const PREVIEW_ZOOM_MIN = 1;
  const PREVIEW_ZOOM_MAX = 5;

  const PREVIEW_CLICK_ZOOM = 2;
  const AUTO_LOAD_DELAY = 650;
  const AUTO_LOAD_SETTLE_DELAY = 950;
  const AUTO_LOAD_SCROLL_PULSES = 4;
  const AUTO_LOAD_NEAR_BOTTOM = 900;
  const AUTO_LOAD_MAX_ROUNDS = 240;
  const AUTO_LOAD_IDLE_LIMIT = 12;
  const VIRTUALIZE_THRESHOLD = 60;
  const VIRTUAL_BUFFER_SCREENS = 2;
  const THUMB_PREFETCH_SCREENS = 2;
  const FAST_SCROLL_THRESHOLD = 1800;
  const THUMB_RETRY_LIMIT = 2;
  const THUMB_RETRY_DELAY = 450;
  const PREVIEW_CACHE_LIMIT = 12;
  function createPreviewZoomState(src = '') {
    return { src, scale: PREVIEW_ZOOM_MIN, originX: 50, originY: 50, offsetX: 0, offsetY: 0 };
  }

  // A single RAF loop owns the painted camera; wheel input only changes its target.
  function createSmoothPreviewZoom(mediaBox, media, { initial = createPreviewZoomState(), onChange = () => {}, host = root } = {}) {
    let current = { ...initial, originX: 50, originY: 50 };
    let target = { ...current };
    let frame = null;
    let lastTime = 0;
    const now = () => host.performance?.now?.() ?? Date.now();
    const requestFrame = typeof host.requestAnimationFrame === 'function'
      ? (fn) => host.requestAnimationFrame(fn)
      : (fn) => host.setTimeout(() => fn(now()), 16);
    const cancelFrame = typeof host.requestAnimationFrame === 'function'
      ? (id) => host.cancelAnimationFrame(id)
      : (id) => host.clearTimeout(id);
    function clamp(camera) {
      const width = mediaBox.clientWidth;
      const height = mediaBox.clientHeight;
      const maxX = Math.max(0, width * (camera.scale - 1) / 2);
      const maxY = Math.max(0, height * (camera.scale - 1) / 2);
      return { ...camera, offsetX: maxX ? Math.max(-maxX, Math.min(maxX, camera.offsetX)) : 0, offsetY: maxY ? Math.max(-maxY, Math.min(maxY, camera.offsetY)) : 0 };
    }
    function paint() {
      media.style.transformOrigin = '50% 50%';
      media.style.transform = `translate3d(${current.offsetX}px, ${current.offsetY}px, 0) scale(${current.scale})`;
      mediaBox.classList.toggle('is-zoomed', current.scale > PREVIEW_ZOOM_MIN + 0.001);
      onChange({ ...current });
    }
    function tick(time) {
      frame = null;
      if (!mediaBox.isConnected) return;
      const elapsed = Math.max(0, time - lastTime);
      lastTime = time;
      const alpha = 1 - Math.exp(-elapsed / 55);
      ['scale', 'offsetX', 'offsetY'].forEach((key) => { current[key] += (target[key] - current[key]) * alpha; });
      const settled = Math.abs(current.scale - target.scale) < 0.0001 && Math.abs(current.offsetX - target.offsetX) < 0.02 && Math.abs(current.offsetY - target.offsetY) < 0.02;
      if (settled) current = { ...target };
      paint();
      if (!settled) frame = requestFrame(tick);
    }
    function animate() {
      if (host.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
        if (frame !== null) cancelFrame(frame);
        frame = null;
        current = { ...target };
        paint();
      } else if (frame === null) {
        lastTime = now();
        frame = requestFrame(tick);
      }
    }
    function zoomAt(scale, clientX, clientY) {
      const bounds = mediaBox.getBoundingClientRect();
      const x = clientX - bounds.left - bounds.width / 2;
      const y = clientY - bounds.top - bounds.height / 2;
      const nextScale = Math.max(PREVIEW_ZOOM_MIN, Math.min(PREVIEW_ZOOM_MAX, scale));
      const ratio = nextScale / target.scale;
      target = clamp({ ...target, scale: nextScale, offsetX: x - (x - target.offsetX) * ratio, offsetY: y - (y - target.offsetY) * ratio });
      animate();
    }
    function wheel(event) {
      if (media.tagName !== 'IMG' || !Number.isFinite(event.deltaY) || event.deltaY === 0 || event.target?.closest?.('.rmw-preview-tools')) return;
      event.preventDefault();
      if (drag) return;
      const multiplier = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? mediaBox.clientHeight : 1;
      const delta = Math.max(-240, Math.min(240, event.deltaY * multiplier));
      zoomAt(target.scale * Math.exp(-delta * 0.0018), event.clientX, event.clientY);
    }
    let drag = null;
    let suppressClick = false;
    function stopAnimation() {
      if (frame !== null) cancelFrame(frame);
      frame = null;
      target = { ...current };
    }
    function down(event) {
      if (media.tagName !== 'IMG' || event.button !== 0 || current.scale <= PREVIEW_ZOOM_MIN) return;
      event.preventDefault();
      stopAnimation();
      suppressClick = false;
      drag = { pointerId: event.pointerId, x: event.clientX, y: event.clientY, camera: { ...current }, pending: null, moved: false };
      mediaBox.classList.add('is-dragging');
      try { media.setPointerCapture(event.pointerId); } catch (_) { /* Capture is optional. */ }
    }
    function flushDrag() {
      frame = null;
      if (!drag?.pending) return;
      current = clamp({ ...drag.camera, offsetX: drag.camera.offsetX + drag.pending.x, offsetY: drag.camera.offsetY + drag.pending.y });
      target = { ...current };
      drag.pending = null;
      paint();
    }
    function move(event) {
      if (!drag || drag.pointerId !== event.pointerId) return;
      const x = event.clientX - drag.x;
      const y = event.clientY - drag.y;
      drag.moved ||= Math.abs(x) > 3 || Math.abs(y) > 3;
      drag.pending = { x, y };
      if (frame === null) frame = requestFrame(flushDrag);
    }
    function up(event) {
      if (!drag || drag.pointerId !== event.pointerId) return;
      if (frame !== null) cancelFrame(frame);
      flushDrag();
      suppressClick = drag.moved;
      drag = null;
      mediaBox.classList.remove('is-dragging');
      try { media.releasePointerCapture(event.pointerId); } catch (_) { /* Already released. */ }
    }
    function click(event) {
      if (media.tagName !== 'IMG') return;
      if (suppressClick) { suppressClick = false; return; }
      if (target.scale > PREVIEW_ZOOM_MIN) {
        target = createPreviewZoomState(current.src);
        animate();
      } else {
        zoomAt(PREVIEW_CLICK_ZOOM, event.clientX, event.clientY);
      }
    }
    mediaBox.addEventListener('wheel', wheel, { passive: false });
    media.addEventListener('pointerdown', down);
    media.addEventListener('pointermove', move);
    media.addEventListener('pointerup', up);
    media.addEventListener('pointercancel', up);
    media.addEventListener('lostpointercapture', up);
    media.addEventListener('click', click);
    function reconcile() {
      stopAnimation();
      current = clamp(current);
      target = { ...current };
      paint();
    }
    const resizeObserver = host.ResizeObserver ? new host.ResizeObserver(reconcile) : null;
    resizeObserver?.observe(mediaBox);
    host.addEventListener?.('resize', reconcile);
    paint();
    return {
      reconcile,
      dispose() {
        stopAnimation();
        resizeObserver?.disconnect();
        host.removeEventListener?.('resize', reconcile);
        mediaBox.removeEventListener('wheel', wheel);
        [['pointerdown', down], ['pointermove', move], ['pointerup', up], ['pointercancel', up], ['lostpointercapture', up], ['click', click]].forEach(([type, handler]) => media.removeEventListener(type, handler));
        if (drag) {
          const pointerId = drag.pointerId;
          drag = null;
          try { media.releasePointerCapture(pointerId); } catch (_) { /* Already released. */ }
        }
        mediaBox.classList.remove('is-dragging');
      }
    };
  }

  let previewZoomState = createPreviewZoomState();
  let slideshowTimer = null;
  let slideshowActive = false;

  function scheduleAnimationFrame(callback) {
    if (typeof root.requestAnimationFrame === 'function' && root.document?.visibilityState !== 'hidden') {
      return root.requestAnimationFrame(callback);
    }
    return root.setTimeout(callback, 0);
  }

  function cancelScheduledAnimationFrame(handle) {
    if (handle == null) return;
    if (typeof root.cancelAnimationFrame === 'function' && root.document?.visibilityState !== 'hidden') {
      root.cancelAnimationFrame(handle);
      return;
    }
    root.clearTimeout(handle);
  }

  function clampContextWidth(value) {
    return Math.max(MIN_CONTEXT_WIDTH, Math.min(MAX_CONTEXT_WIDTH, Math.round(Number(value) || DEFAULT_CONTEXT_WIDTH)));
  }

  function contextWidthKey(site) {
    return `${STORAGE_KEYS.contextWidth}.${site || 'shared'}`;
  }

  function readStoredContextWidth(storage, site) {
    try {
      return clampContextWidth(storage?.getItem(contextWidthKey(site)));
    } catch (error) {
      return DEFAULT_CONTEXT_WIDTH;
    }
  }

  function writeStoredContextWidth(storage, site, value) {
    try {
      storage?.setItem(contextWidthKey(site), String(value));
    } catch (error) {
      return undefined;
    }
    return undefined;
  }

  function readStoredCardSize(storage) {
    try {
      const value = storage?.getItem(STORAGE_KEYS.cardSize);
      return CARD_SIZES.has(value) ? value : '';
    } catch (error) {
      return '';
    }
  }

  function writeStoredCardSize(storage, value) {
    try {
      storage?.setItem(STORAGE_KEYS.cardSize, value);
    } catch (error) {
      return undefined;
    }
    return undefined;
  }

  function createWallSession(storage = root.localStorage, site = 'shared') {
    const saved = {
      mediaFilter: 'all',
      cardSize: readStoredCardSize(storage) || 'medium',
      scrollTop: 0,
      previewKey: '',
      contextCollapsed: false,
      contextWidth: readStoredContextWidth(storage, site),
      loadingState: 'idle',
      stagnantLoads: 0,
      loadingDetail: ''
    };
    return {
      setFilter(value) {
        saved.mediaFilter = value;
      },
      setCardSize(value) {
        if (!CARD_SIZES.has(value)) return;
        saved.cardSize = value;
        writeStoredCardSize(storage, value);
      },
      toggleContext() {
        saved.contextCollapsed = !saved.contextCollapsed;
      },
      setContextWidth(value) {
        saved.contextWidth = clampContextWidth(value);
        writeStoredContextWidth(storage, site, saved.contextWidth);
      },
      resetContextWidth() {
        saved.contextWidth = DEFAULT_CONTEXT_WIDTH;
        writeStoredContextWidth(storage, site, saved.contextWidth);
      },
      rememberView({ scrollTop, previewKey }) {
        if (Number.isFinite(scrollTop)) saved.scrollTop = scrollTop;
        if (typeof previewKey === 'string') saved.previewKey = previewKey;
      },
      beginLoad() {
        if (saved.loadingState === 'loading' || saved.loadingState === 'exhausted') return false;
        saved.loadingState = 'loading';
        return true;
      },
      finishLoad(added) {
        if (added) {
          saved.stagnantLoads = 0;
          saved.loadingState = 'idle';
          saved.loadingDetail = '';
          return;
        }
        saved.stagnantLoads += 1;
        saved.loadingState = saved.stagnantLoads >= AUTO_LOAD_IDLE_LIMIT ? 'exhausted' : 'idle';
      },
      exhaustLoad(detail = '') {
        saved.loadingState = 'exhausted';
        saved.loadingDetail = detail;
      },
      failLoad() {
        saved.loadingState = 'error';
        saved.loadingDetail = '加载失败';
      },
      retryLoad() {
        saved.loadingState = 'idle';
        saved.stagnantLoads = 0;
        saved.loadingDetail = '';
      },
      snapshot() {
        return { ...saved };
      }
    };
  }

  function getMediaSource(element) {
    return element.currentSrc || element.src || element.getAttribute?.('src') || '';
  }

  function createPreviewImageCache(ImageConstructor, limit = PREVIEW_CACHE_LIMIT) {
    const entries = new Map();
    return {
      preload(src) {
        if (!src || !ImageConstructor) return null;
        if (entries.has(src)) {
          const cached = entries.get(src);
          entries.delete(src);
          entries.set(src, cached);
          return cached;
        }
        const image = new ImageConstructor();
        image.decoding = 'async';
        image.src = src;
        entries.set(src, image);
        while (entries.size > limit) entries.delete(entries.keys().next().value);
        return image;
      },
      size() {
        return entries.size;
      },
      keys() {
        return Array.from(entries.keys());
      }
    };
  }

  const previewImageCache = createPreviewImageCache(root.Image);

  function preloadPreviewMedia(item) {
    if (!item?.src || item.type !== 'image') return null;
    return previewImageCache.preload(item.src);
  }

  function preloadPreviewAround(items, index) {
    [index, index + 1, index - 1, index + 2, index - 2].forEach((position) => preloadPreviewMedia(items[position]));
  }

  function getScrollMode(scrollSpeed) {
    return Math.abs(Number(scrollSpeed) || 0) >= FAST_SCROLL_THRESHOLD ? 'fast' : 'normal';
  }

  function getThumbPriorityRange(grid, windowInfo, total, scrollMode) {
    const columns = Math.max(1, windowInfo.columns || 1);
    const rowHeight = Math.max(1, windowInfo.rowHeight || 1);
    const visibleStartRow = Math.max(0, Math.floor(grid.scrollTop / rowHeight));
    const visibleRows = Math.max(1, Math.ceil((grid.clientHeight || rowHeight) / rowHeight));
    const preloadScreens = scrollMode === 'fast' ? 1 : THUMB_PREFETCH_SCREENS;
    return {
      start: Math.max(0, (visibleStartRow - 1) * columns),
      end: Math.min(total, (visibleStartRow + visibleRows * (1 + preloadScreens) + 1) * columns),
      eagerStart: visibleStartRow * columns,
      eagerEnd: Math.min(total, (visibleStartRow + visibleRows + 1) * columns)
    };
  }

  function shouldEagerLoadThumb(index, priorityRange) {
    return index >= priorityRange.eagerStart && index < priorityRange.eagerEnd;
  }

  function shouldPreloadThumb(index, priorityRange) {
    return index >= priorityRange.start && index < priorityRange.end;
  }

  function updateVideoThumbSource(media, preload) {
    if (!media || String(media.tagName || '').toUpperCase() !== 'VIDEO') return;
    const src = media.dataset?.videoSrc || '';
    if (preload && src && !media.getAttribute('src')) {
      media.src = src;
      media.load?.();
    }
  }

  function updateThumbPriorities(grid, priorityRange) {
    grid.querySelectorAll('.rmw-card').forEach((card) => {
      const index = Number(card.dataset.mediaIndex);
      const eager = shouldEagerLoadThumb(index, priorityRange);
      const preload = shouldPreloadThumb(index, priorityRange);
      card.classList.toggle('rmw-priority', eager);
      const media = card.querySelector('img, video');
      if (!media) return;
      if (String(media.tagName || '').toUpperCase() === 'VIDEO') {
        updateVideoThumbSource(media, preload);
      } else {
        media.loading = preload ? 'eager' : 'lazy';
        media.fetchPriority = eager ? 'high' : 'low';
      }
    });
  }

  function buildThumbCandidates(item) {
    return [item?.poster, item?.src].filter(Boolean).filter((src, index, list) => list.indexOf(src) === index);
  }

  function retryUrl(url, retryCount) {
    if (!url) return '';
    const separator = url.includes('?') ? '&' : '?';
    return `${url}${separator}rmw_retry=${retryCount}`;
  }

  function bindMediaLoadState(media, card, item, onThumbFailure) {
    if (!media || !card) return;
    const loadedEvent = String(media.tagName || '').toUpperCase() === 'VIDEO' ? 'loadedmetadata' : 'load';
    let retryCount = 0;
    const candidates = buildThumbCandidates(item);
    if (media.complete || media.readyState >= 1) {
      card.classList.add('is-loaded');
      card.classList.remove('is-failed');
    }
    media.addEventListener(loadedEvent, () => {
      card.classList.add('is-loaded');
      card.classList.remove('is-failed');
    }, { once: true });
    media.addEventListener('error', () => {
      if (retryCount < THUMB_RETRY_LIMIT) {
        retryCount += 1;
        const candidate = candidates[Math.min(retryCount, candidates.length - 1)] || candidates[0];
        root.setTimeout(() => {
          if (candidate) media.src = retryCount >= candidates.length ? retryUrl(candidate, retryCount) : candidate;
        }, THUMB_RETRY_DELAY * retryCount);
        return;
      }
      card.classList.add('is-failed');
      onThumbFailure?.();
    });
  }

  function absoluteMediaUrl(url) {
    if (!url) return '';
    return url.startsWith('//') ? `https:${url}` : url;
  }

  function taobaoOriginalMediaUrl(url) {
    const value = absoluteMediaUrl(url);
    if (!value) return '';
    try {
      const parsed = new URL(value, root.location?.href || 'https://item.taobao.com/');
      if (!/(?:alicdn|taobao|tbcdn|tmall)\.com$/i.test(parsed.hostname)) return value;
      parsed.hash = '';
      parsed.search = '';
      parsed.pathname = parsed.pathname.replace(/(\.(?:jpe?g|png|gif|webp))(?:_.+)$/i, '$1');
      return parsed.toString();
    } catch (error) {
      return value;
    }
  }

  function taobaoThumbnailUrl(url, size = 480) {
    const original = taobaoOriginalMediaUrl(url);
    if (!original) return '';
    try {
      const parsed = new URL(original, root.location?.href || 'https://item.taobao.com/');
      if (!/(?:alicdn|taobao|tbcdn|tmall)\.com$/i.test(parsed.hostname)) return '';
      const edge = Math.max(240, Math.min(960, Math.round(Number(size) || 480)));
      parsed.pathname = `${parsed.pathname}_${edge}x${edge}q90.jpg_.webp`;
      return parsed.toString();
    } catch (error) {
      return '';
    }
  }

  function getTaobaoCommentState(element) {
    const fiberKey = Object.keys(element).find((key) => key.startsWith('__reactFiber'));
    let fiber = fiberKey ? element[fiberKey] : null;
    for (let depth = 0; fiber && depth < 7; depth += 1, fiber = fiber.return) {
      if (fiber.memoizedProps?.comment?.reviewInfo) return fiber.memoizedProps.comment;
    }
    return null;
  }

  function getReactProps(element, predicate) {
    const fiberKey = element && Object.keys(element).find((key) => key.startsWith('__reactFiber'));
    let fiber = fiberKey ? element[fiberKey] : null;
    for (let depth = 0; fiber && depth < 12; depth += 1, fiber = fiber.return) {
      if (predicate(fiber.memoizedProps || {})) return fiber.memoizedProps;
    }
    return null;
  }

  function getTaobaoMeta(review) {
    const sku = review.skuText;
    const skuText = typeof sku === 'object' && sku
      ? Object.values(sku).filter(Boolean).join(' ')
      : (sku || '');
    return [review.reviewInfo?.date, skuText].filter(Boolean).join(' ');
  }

  function appendTaobaoReviewMedia(items, review) {
    const info = review?.reviewInfo;
    if (!info) return;
    const text = (info.content || '').trim().replace(/\s+/g, ' ');
    const meta = getTaobaoMeta(review);
    const reviewKey = String(review.id || review.rateId || info.id || info.reviewId || '');
    (info.picList || []).forEach((src) => {
      const original = taobaoOriginalMediaUrl(src);
      items.push({ type: 'image', src: original, poster: taobaoThumbnailUrl(original), text, meta, ...(reviewKey ? { reviewKey } : {}) });
    });
    appendTaobaoVideos(items, info.videoList || [], text, meta, reviewKey);
  }

  function usableVideoUrl(url) {
    const value = absoluteMediaUrl(url || '');
    if (!value || /(?:^|\/)null(?:$|[?#])/.test(value)) return '';
    return value;
  }

  function extractTaobaoVideo(video) {
    if (typeof video === 'string') return { src: usableVideoUrl(video), poster: '' };
    if (!video || typeof video !== 'object') return { src: '', poster: '' };
    const candidates = [
      video.sourceVideoUrl,
      video.sourceUrl,
      video.cloudVideoUrl,
      video.url,
      video.videoUrl,
      video.playUrl
    ];
    const src = candidates.map(usableVideoUrl).find(Boolean) || '';
    const cover = absoluteMediaUrl(video.cover || video.coverUrl || video.picUrl || video.poster || '');
    const poster = taobaoThumbnailUrl(cover) || cover;
    return { src, poster };
  }

  function appendTaobaoVideos(items, videos, text, meta, reviewKey = '') {
    videos.forEach((video) => {
      const { src, poster } = extractTaobaoVideo(video);
      if (src) items.push({ type: 'video', src, poster, text, meta, ...(reviewKey ? { reviewKey } : {}) });
    });
  }

  function collectFromTaobaoGallery(nativeRoot) {
    if (!nativeRoot) return [];
    const galleryNodes = Array.from(nativeRoot.querySelectorAll('[class*="commentsImgItem--"]'));
    const props = galleryNodes
      .map((node) => getReactProps(node, (value) => Array.isArray(value.reviews)))
      .find(Boolean);
    if (!props) return [];
    const items = [];
    props.reviews.forEach((review) => appendTaobaoReviewMedia(items, review));
    return items;
  }

  function collectFromAlbums(nativeRoot) {
    if (!nativeRoot) return [];
    const galleryItems = collectFromTaobaoGallery(nativeRoot);
    if (galleryItems.length) return galleryItems;
    const items = [];
    const comments = nativeRoot.querySelectorAll('[class*="Comment--"]');
    comments.forEach((comment) => {
      const state = getTaobaoCommentState(comment);
      const text = (state?.reviewInfo?.content || comment.innerText || '').trim().replace(/\s+/g, ' ');
      const meta = state ? getTaobaoMeta(state) : '';
      const pictures = state?.reviewInfo?.picList || [];
      const videos = state?.reviewInfo?.videoList || [];
      if (pictures.length || videos.length) {
        pictures.forEach((src) => {
          const original = taobaoOriginalMediaUrl(src);
          items.push({ type: 'image', src: original, poster: taobaoThumbnailUrl(original), text, meta });
        });
        appendTaobaoVideos(items, videos, text, meta);
        return;
      }
      comment.querySelectorAll('[class*="album--"] img').forEach((img) => {
        const renderedSrc = absoluteMediaUrl(getMediaSource(img));
        if (!renderedSrc || !/rate|uploaded/i.test(renderedSrc)) return;
        const src = taobaoOriginalMediaUrl(renderedSrc);
        items.push({ type: 'image', src, poster: taobaoThumbnailUrl(src) || renderedSrc, text, meta });
      });
    });
    return items;
  }

  function collectJdPayloadMedia(payload) {
    const items = [];
    const visited = new Set();
    const processed = new Set();

    function addComment(info) {
      if (!info || processed.has(info) || !Array.isArray(info.pictureInfoList)) return;
      processed.add(info);
      const text = String(info.commentData || '').trim().replace(/\s+/g, ' ');
      const meta = [info.newCommentDate, info.productSpecifications].filter(Boolean).join(' ');
      const reviewKey = String(info.id || info.commentId || info.commentIdStr || info.orderId || '');
      const spec = String(info.productSpecifications || info.skuName || info.spec || '').trim();
      info.pictureInfoList.forEach((media) => {
        const poster = absoluteMediaUrl(media.picURL || media.coverUrl || '');
        const videoSrc = absoluteMediaUrl(media.videoPlayUrl || media.videoUrl || media.playUrl || '');
        const imageSrc = absoluteMediaUrl(media.largePicURL || media.picURL || '');
        if (String(media.mediaType) === '2' && videoSrc) {
          items.push({ type: 'video', src: videoSrc, poster, text, meta, ...(reviewKey ? { reviewKey } : {}), ...(spec ? { spec } : {}) });
        } else if (imageSrc) {
          items.push({ type: 'image', src: imageSrc, poster, text, meta, ...(reviewKey ? { reviewKey } : {}), ...(spec ? { spec } : {}) });
        }
      });
    }

    function visit(value) {
      if (!value || typeof value !== 'object' || visited.has(value)) return;
      visited.add(value);
      addComment(value.commentInfo || value);
      if (Array.isArray(value)) {
        value.forEach(visit);
      } else {
        Object.values(value).forEach(visit);
      }
    }
    visit(payload);
    return items;
  }

  function extractJdPageInfo(payload) {
    const comments = [];
    const visited = new Set();
    function visit(value) {
      if (!value || typeof value !== 'object' || visited.has(value)) return;
      visited.add(value);
      if (value.commentInfo?.pageIndex || value.pageIndex) comments.push(value.commentInfo || value);
      if (Array.isArray(value)) value.forEach(visit);
      else Object.values(value).forEach(visit);
    }
    visit(payload);
    const pageIndex = comments.reduce((max, item) => Math.max(max, Number(item.pageIndex) || 0), 0);
    const data = payload?.result?.pageInfo?.data || {};
    return {
      pageIndex,
      hasNextPage: data.hasNextPage !== false,
      maxPage: Number(data.maxPage) || 0
    };
  }

  function replacePageFields(value, nextPage) {
    let replaced = false;
    function visit(item) {
      if (!item || typeof item !== 'object') return;
      Object.keys(item).forEach((key) => {
        if (/^(?:page|pageNum|pageNo|pageIndex|currentPage|offset)$/.test(key)) {
          item[key] = String(nextPage);
          replaced = true;
        } else {
          visit(item[key]);
        }
      });
    }
    visit(value);
    if (!replaced && value && typeof value === 'object') value.page = String(nextPage);
    return replaced || Boolean(value);
  }

  function buildNextJdBody(body, nextPage) {
    if (!body || typeof body !== 'string') return '';
    const params = new URLSearchParams(body);
    if (params.has('body')) {
      try {
        const parsed = JSON.parse(params.get('body'));
        replacePageFields(parsed, nextPage);
        params.set('body', JSON.stringify(parsed));
        return params.toString();
      } catch (error) {
        return '';
      }
    }
    if (params.has('page')) {
      params.set('page', String(nextPage));
      return params.toString();
    }
    return '';
  }

  function serializeRequestBody(body) {
    if (typeof body === 'string') return body;
    if (Object.prototype.toString.call(body) === '[object URLSearchParams]') return body.toString();
    return '';
  }

  function isSignedJdRequest(lastRequest) {
    try {
      const bodyParams = new URLSearchParams(lastRequest?.body || '');
      if (bodyParams.has('h5st')) return true;
      const url = new URL(lastRequest?.url || '', root.location?.href || 'https://item.jd.com/');
      return url.searchParams.has('h5st');
    } catch (error) {
      return false;
    }
  }

  function buildNextJdRequest(lastRequest, nextPage) {
    if (!lastRequest?.url) return null;
    const body = buildNextJdBody(lastRequest.body, nextPage);
    if (body) {
      return {
        url: lastRequest.url,
        options: {
          method: 'POST',
          body,
          credentials: 'include',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' }
        }
      };
    }
    try {
      const url = new URL(lastRequest.url, root.location?.href || 'https://item.jd.com/');
      const encodedBody = url.searchParams.get('body');
      if (!encodedBody) return null;
      const parsed = JSON.parse(encodedBody);
      replacePageFields(parsed, nextPage);
      url.searchParams.set('body', JSON.stringify(parsed));
      return {
        url: url.toString(),
        options: { method: lastRequest.method || 'GET', credentials: 'include' }
      };
    } catch (error) {
      return null;
    }
  }

  // JD moved the review list off /client.action onto path-style function endpoints
  // (e.g. https://api.m.jd.com/getCommentListPage). Match both shapes so the
  // response capture keeps seeing the review payloads.
  function isJdCommentApiUrl(url) {
    const value = String(url || '');
    if (!/api\.m\.jd\.com\//i.test(value)) return false;
    return /\/client\.action\b/i.test(value)
      || /\/getCommentListPage\b/i.test(value)
      || /[?&]functionId=[^&]*(?:comment|rate)/i.test(value);
  }

  function installJdResponseCapture(host, onMedia) {
    if (!host || !onMedia) return () => {};
    const captureKey = '__reviewMediaWallJdResponseCapture';
    let capture = host[captureKey];
    if (!capture) {
      capture = {};
      host[captureKey] = capture;
    }
    if (!capture.listeners) capture.listeners = new Set();
    if (!('pageInfo' in capture)) capture.pageInfo = null;
    if (!('lastRequest' in capture)) capture.lastRequest = null;
    if (!capture.pageFingerprints) capture.pageFingerprints = new Set();
    if (!('requestInFlight' in capture)) capture.requestInFlight = false;
    capture.emit = (payload) => {
      const items = collectJdPayloadMedia(payload);
      capture.pageInfo = extractJdPageInfo(payload);
      const fingerprint = mediaProgressFingerprint(items);
      if (fingerprint && items.length) capture.pageFingerprints.add(fingerprint);
      if (items.length) capture.listeners.forEach((listener) => listener(items));
      return { items, fingerprint };
    };
    capture.requestNextPage = () => {
      const pageInfo = capture.pageInfo || {};
      const nextPage = (Number(pageInfo.pageIndex) || 0) + 1;
      if (
        capture.requestInFlight ||
        !capture.lastRequest ||
        isSignedJdRequest(capture.lastRequest) ||
        pageInfo.hasNextPage === false ||
        (pageInfo.maxPage && nextPage > pageInfo.maxPage)
      ) {
        return Promise.resolve(false);
      }
      const request = buildNextJdRequest(capture.lastRequest, nextPage);
      if (!request) return Promise.resolve(false);
      capture.requestInFlight = true;
      const fetchRequest = capture.originalFetch || host.fetch;
      capture.internalRequest = true;
      return fetchRequest.call(host, request.url, request.options).then((response) => {
        if (!response.ok) return false;
        return response.clone().json().then((payload) => {
          const items = collectJdPayloadMedia(payload);
          const fingerprint = mediaProgressFingerprint(items);
          const repeatedPage = Boolean(fingerprint && capture.pageFingerprints.has(fingerprint));
          capture.emit(payload);
          return items.length > 0 && !repeatedPage;
        }).catch(() => false);
      }).catch(() => false).finally(() => {
        capture.internalRequest = false;
        capture.requestInFlight = false;
      });
    };
    capture.progress = () => ({
      pageIndex: Number(capture.pageInfo?.pageIndex) || 0,
      hasNextPage: capture.pageInfo?.hasNextPage !== false,
      exhaustedReason: capture.exhaustedReason || ''
    });

    const XHR = host.XMLHttpRequest;
    if (XHR?.prototype && !capture.xhrWrapped) {
      capture.xhrWrapped = true;
      const originalOpen = XHR.prototype.open;
      const originalSend = XHR.prototype.send;
      XHR.prototype.open = function open(method, url, ...args) {
        this.__rmwJdResponseUrl = String(url || '');
        this.__rmwJdResponseMethod = String(method || 'GET').toUpperCase();
        return originalOpen.call(this, method, url, ...args);
      };
      XHR.prototype.send = function send(...args) {
        if (isJdCommentApiUrl(this.__rmwJdResponseUrl || '')) {
          capture.lastRequest = {
            url: this.__rmwJdResponseUrl,
            method: this.__rmwJdResponseMethod || 'GET',
            body: serializeRequestBody(args[0])
          };
          this.addEventListener('load', () => {
            try {
              capture.emit(JSON.parse(this.responseText));
            } catch (error) {
              return undefined;
            }
            return undefined;
          }, { once: true });
        }
        return originalSend.apply(this, args);
      };
    }

    if (typeof host.fetch === 'function' && !capture.fetchWrapped) {
      capture.fetchWrapped = true;
      const originalFetch = host.fetch;
      capture.originalFetch = originalFetch;
      host.fetch = function fetch(input, ...args) {
        const url = String(typeof input === 'string' ? input : input?.url || '');
        const body = args[0]?.body || input?.body || '';
        const shouldCapture = isJdCommentApiUrl(url) && !capture.internalRequest;
        if (shouldCapture) {
          capture.lastRequest = {
            url,
            method: String(args[0]?.method || input?.method || 'GET').toUpperCase(),
            body: serializeRequestBody(body)
          };
        }
        return originalFetch.call(this, input, ...args).then((response) => {
          if (shouldCapture) {
            response.clone().json().then((payload) => capture.emit(payload)).catch(() => {});
          }
          return response;
        });
      };
    }
    capture.listeners.add(onMedia);
    return () => capture.listeners.delete(onMedia);
  }

  function collectJdMedia(nativeRoot) {
    if (!nativeRoot) return [];
    return Array.from(nativeRoot.querySelectorAll(
      'img[src*="shaidan"], img[src*="s300x300"], img[src*="s1440x1440"], video'
    )).map((media) => {
      const isVideo = String(media.tagName || '').toUpperCase() === 'VIDEO';
      const src = isVideo ? (media.currentSrc || media.src || '') : getMediaSource(media);
      if (!src) return null;
      const review = media.closest?.('[class*="comment"], [class*="rate"]');
      return {
        type: isVideo ? 'video' : 'image',
        src,
        poster: media.poster || '',
        text: (review?.innerText || '').trim().replace(/\s+/g, ' '),
        meta: ''
      };
    }).filter(Boolean);
  }

  function clickText(nativeRoot, text) {
    if (!nativeRoot) return false;
    const matches = Array.from(nativeRoot.querySelectorAll('*')).filter((element) => {
      const value = (element.textContent || element.innerText || '').trim();
      return value === text || value.startsWith(text);
    });
    const target = matches.find((element) => /(?:imprItem|_tag(?:_|-))/i.test(String(element.className || '')))
      || matches.find((element) => element.children.length === 0)
      || matches[0];
    if (!target) return false;
    if (/(?:isSelected|active|selected|tag-active)/i.test(String(target.className || target.parentElement?.className || ''))) {
      return true;
    }
    target.click();
    return true;
  }

  function toggleText(nativeRoot, text) {
    if (!nativeRoot) return false;
    const matches = Array.from(nativeRoot.querySelectorAll('*')).filter((element) => {
      const value = (element.textContent || element.innerText || '').trim();
      return value === text || value.startsWith(text);
    });
    const target = matches.find((element) => /(?:imprItem|_tag(?:_|-))/i.test(String(element.className || '')))
      || matches.find((element) => element.children.length === 0)
      || matches[0];
    if (!target) return false;
    target.click();
    return true;
  }

  const adapters = {
    jd: {
      // The review list is now paged by scrolling JD's own modal (its requests carry h5st).
      // JD risk control challenges (京东验证) when pages are pulled fast, so keep the
      // auto-loader slow (5s/page) and cap it at 4 pages per scroll gesture.
      autoLoadMinInterval: 5000,
      autoLoadBurstLimit: 4,
      findMount(doc) {
        return doc.querySelector('.left-tabs-nav');
      },
      findNativeRoot(doc) {
        return doc.querySelector('#rateList');
      },
      observeResponses(onMedia) {
        return installJdResponseCapture(root, onMedia);
      },
      openNativeReviews(doc) {
        const button = doc.querySelector('.all-btn');
        if (button) button.click();
      },
      closeNativeReviews(nativeRoot) {
        nativeRoot?.querySelector('[class*="_closeIcon_"]')?.click();
      },
      selectMedia(nativeRoot) {
        return clickText(nativeRoot, '图/视频');
      },
      openCurrentProductFilter(nativeRoot) {
        return toggleText(nativeRoot, '当前商品') ? 'immediate' : false;
      },
      openAllReviewsFilter(nativeRoot) {
        const currentProduct = Array.from(nativeRoot?.querySelectorAll('*') || []).find((element) => {
          const value = (element.textContent || element.innerText || '').trim();
          return value === '当前商品';
        });
        if (/(?:active|selected)/i.test(String(currentProduct?.className || currentProduct?.parentElement?.className || ''))) {
          currentProduct.click();
          return true;
        }
        return clickText(nativeRoot, '全部评价') || clickText(nativeRoot, '全部');
      },
      requestNextPage() {
        return root.__reviewMediaWallJdResponseCapture?.requestNextPage?.() || Promise.resolve(false);
      },
      getLoadProgress() {
        return root.__reviewMediaWallJdResponseCapture?.progress?.() || {};
      },
      collectMedia: collectJdMedia
    },
    taobao: {
      allowPageFallback: true,
      deferNativeOpen: true,
      findMount(doc) {
        return doc.querySelector('[class*="tabTitleList--"]') || doc.querySelector('[class*="Comments--"]');
      },
      findNativeRoot(doc) {
        const drawers = doc.querySelectorAll('[class*="Drawer--"]');
        return drawers[drawers.length - 1] || null;
      },
      openNativeReviews(doc) {
        const button = doc.querySelector('[class*="ShowButton--"]');
        if (button) button.click();
      },
      closeNativeReviews(nativeRoot) {
        nativeRoot?.querySelector('[class*="closeWrap--"]')?.click();
      },
      selectMedia(nativeRoot) {
        return clickText(nativeRoot, '图/视频');
      },
      openCurrentProductFilter(nativeRoot) {
        const trigger = nativeRoot?.querySelector('[class*="shapeFliterWrap--"]');
        if (!trigger) return false;
        trigger.click();
        return 'interactive';
      },
      openAllReviewsFilter(_nativeRoot) {
        return true;
      },
      isCurrentProductFilterOpen(doc) {
        return Array.from(doc.querySelectorAll('[class*="dialogWrap--"]'))
          .some((dialog) => (dialog.innerText || '').trim().startsWith('款式筛选'));
      },
      collectMedia: collectFromAlbums
    }
  };

  function collectWithFallback(adapter, nativeRoot, doc) {
    const items = adapter.collectMedia(nativeRoot);
    if (items.length || !adapter.allowPageFallback) return items;
    return adapter.collectMedia(doc);
  }

  const IDS = {
    launcher: 'review-media-wall-launcher',
    backdrop: 'review-media-wall-backdrop',
    modal: 'review-media-wall-modal',
    grid: 'review-media-wall-grid',
    preview: 'review-media-wall-preview'
  };

  function createWallState() {
    let wallOpen = false;
    let preview = null;
    let previewItems = [];
    let previewIndex = -1;
    function clearPreview() {
      preview = null;
      previewItems = [];
      previewIndex = -1;
    }
    return {
      openWall() {
        wallOpen = true;
      },
      closeWall() {
        wallOpen = false;
        clearPreview();
      },
      openPreview(items, index) {
        previewItems = Array.isArray(items) ? items : [items];
        previewIndex = Math.max(0, Math.min(Number(index) || 0, previewItems.length - 1));
        preview = previewItems[previewIndex] || null;
      },
      shiftPreview(delta) {
        if (!preview) return;
        previewIndex = Math.max(0, Math.min(previewIndex + delta, previewItems.length - 1));
        preview = previewItems[previewIndex] || null;
      },
      onBackdrop() {
        if (preview) {
          clearPreview();
        } else {
          wallOpen = false;
        }
      },
      snapshot() {
        return {
          wallOpen,
          preview,
          previewIndex,
          previewPosition: preview ? previewIndex + 1 : 0,
          previewTotal: previewItems.length,
          canPrevious: previewIndex > 0,
          canNext: previewIndex >= 0 && previewIndex < previewItems.length - 1
        };
      }
    };
  }

  function ensureLauncher(mount, onOpen) {
    if (!mount) return null;
    const existing = mount.querySelector(`#${IDS.launcher}`);
    if (existing?.dataset.rmwVersion === SCRIPT_VERSION) return existing;
    const launcher = mount.ownerDocument.createElement('button');
    launcher.id = IDS.launcher;
    launcher.className = 'review-media-wall-launcher';
    launcher.type = 'button';
    launcher.dataset.rmwVersion = SCRIPT_VERSION;
    launcher.textContent = '图片墙';
    launcher.addEventListener('click', onOpen);
    if (existing) existing.replaceWith(launcher);
    else mount.appendChild(launcher);
    return launcher;
  }

  function createWallController(adapter) {
    const store = createMediaStore();
    return {
      replace(items) {
        store.replace(items);
      },
      append(items) {
        store.append(items);
      },
      items() {
        return store.items();
      },
      beginFilterChange() {
        const previous = store.items();
        store.replace([]);
        return previous;
      },
      onFilterChanged(nativeRoot) {
        store.replace(adapter.collectMedia(nativeRoot));
        return store.items();
      },
      appendFrom(nativeRoot) {
        store.append(adapter.collectMedia(nativeRoot));
        return store.items();
      }
    };
  }

  function makeElement(doc, tagName, className, text) {
    const element = doc.createElement(tagName);
    if (className) element.className = className;
    if (text) element.textContent = text;
    return element;
  }

  function addStyles(doc) {
    const style = doc.getElementById('review-media-wall-style') || doc.createElement('style');
    style.id = 'review-media-wall-style';
    style.textContent = `
#${IDS.launcher} { display:inline-flex; align-items:center; height:100%; padding:0 22px; border:0; background:transparent; color:#111; font-size:16px; font-weight:600; cursor:pointer; }
#${IDS.launcher}:hover { color:#e1251b; }
#${IDS.backdrop} { position:fixed; inset:0; z-index:2147483000; display:flex; align-items:center; justify-content:center; background:rgba(32,33,36,.42); }
#${IDS.modal} { position:relative; display:flex; flex-direction:column; width:min(1460px,94vw); height:min(92vh,1020px); border-radius:28px; overflow:hidden; background:#fff; box-shadow:0 1px 3px rgba(60,64,67,.30), 0 8px 24px rgba(60,64,67,.15); }
.rmw-toolbar { display:flex; align-items:center; gap:12px; padding:16px 20px 12px; background:#fff; border-bottom:1px solid #edf0f3; }
.rmw-group { display:flex; gap:8px; }
.rmw-filter, .rmw-size, .rmw-current-product, .rmw-sync, .rmw-close { height:36px; padding:0 14px; border:1px solid #dadce0; border-radius:999px; background:#fff; color:#3c4043; cursor:pointer; font-size:14px; line-height:34px; transition:background .14s ease, border-color .14s ease, box-shadow .14s ease, color .14s ease; }
.rmw-filter:hover, .rmw-size:hover, .rmw-current-product:hover, .rmw-sync:hover, .rmw-close:hover { background:#f8fafd; border-color:#c9d7f1; box-shadow:0 1px 2px rgba(60,64,67,.12); }
.rmw-filter.is-active, .rmw-size.is-active, .rmw-current-product.is-active { border-color:#1a73e8; color:#1a73e8; background:#e8f0fe; }
.rmw-loaded { margin-left:auto; color:#5f6368; font-size:13px; white-space:nowrap; }
.rmw-current-spec { color:#1a73e8; font-size:13px; max-width:320px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.rmw-current-spec:empty { display:none; }
.rmw-sync { color:#1a73e8; }
.rmw-close { width:36px; padding:0; border-color:transparent; color:#5f6368; font-size:24px; line-height:30px; }
#${IDS.grid} { flex:1; display:grid; grid-template-columns:repeat(5,minmax(0,1fr)); align-content:start; gap:14px; overflow-y:auto; overflow-x:hidden; overflow-anchor:none; padding:18px 20px 30px; background:#fff; }
.rmw-size-small { grid-template-columns:repeat(6,minmax(0,1fr)) !important; }
.rmw-size-medium { grid-template-columns:repeat(5,minmax(0,1fr)) !important; }
.rmw-size-large { grid-template-columns:repeat(4,minmax(0,1fr)) !important; }
.rmw-card { position:relative; height:var(--rmw-card-size, 180px); contain:paint; border-radius:18px; overflow:hidden; background:#f1f3f4; cursor:zoom-in; outline:none; transition:box-shadow .16s ease, transform .16s ease; }
.rmw-card::before { content:''; position:absolute; inset:0; z-index:1; background:linear-gradient(100deg,#f1f3f4 0%,#f8fafd 42%,#edf2f7 74%); background-size:220% 100%; opacity:1; transition:opacity .18s ease; pointer-events:none; }
.rmw-card.rmw-priority::before { animation:rmw-skeleton 1.15s ease-in-out infinite; }
.rmw-card::after { content:'加载失败'; position:absolute; inset:auto 12px 12px; z-index:3; display:none; padding:6px 10px; border-radius:999px; background:rgba(32,33,36,.72); color:#fff; font-size:12px; text-align:center; pointer-events:none; }
.rmw-card.is-loaded::before { opacity:0; animation:none; }
.rmw-card.is-failed::after { display:block; }
@keyframes rmw-skeleton { 0% { background-position:120% 0; } 100% { background-position:-120% 0; } }
.rmw-virtual-spacer { grid-column:1 / -1; height:0; min-height:0; pointer-events:none; visibility:hidden; }
.rmw-card:focus-visible { box-shadow:0 0 0 3px #1a73e8; }
.rmw-card.rmw-current { box-shadow:0 0 0 4px #1a73e8; transform:scale(.985); }
.rmw-card img, .rmw-card video { position:absolute; inset:0; display:block; width:100%; height:100%; object-fit:cover; opacity:0; transition:opacity .18s ease; }
.rmw-card.is-loaded img, .rmw-card.is-loaded video { opacity:1; }
.rmw-play { position:absolute; left:50%; top:50%; transform:translate(-50%,-50%); border-radius:50%; width:50px; height:50px; display:grid; place-items:center; background:rgba(0,0,0,.58); color:white; font-size:23px; }
.rmw-status { grid-column:1 / -1; padding:26px 16px; text-align:center; color:#777; font-size:14px; }
.rmw-retry { margin-left:12px; height:32px; padding:0 15px; border:1px solid #e1251b; border-radius:16px; background:#fff; color:#e1251b; cursor:pointer; }
#${IDS.preview} { position:absolute; inset:0; z-index:2; display:flex; align-items:center; justify-content:center; padding:34px; background:rgba(0,0,0,.82); }
.rmw-preview-content { display:flex; max-width:min(1280px,90vw); max-height:86vh; border-radius:12px; overflow:hidden; background:#111; }
.rmw-preview-content.is-collapsed .rmw-context { display:none; }
.rmw-preview-media { position:relative; display:flex; flex:1 1 0; align-items:center; justify-content:center; width:min(900px,68vw); min-width:300px; height:84vh; background:#000; overflow:hidden; cursor:zoom-in; }
.rmw-preview-content.is-collapsed .rmw-preview-media { width:min(1240px,86vw); }
.rmw-preview-media.is-zoomed { cursor:grab; }
.rmw-preview-media.is-dragging { cursor:grabbing; }
.rmw-preview-media img, .rmw-preview-media video { display:block; width:100%; height:100%; object-fit:contain; will-change:transform; }
.rmw-preview-media.is-dragging img { transition:none; }
.rmw-preview-media img { touch-action:none; user-select:none; }
.rmw-counter { position:absolute; top:14px; left:50%; transform:translateX(-50%); padding:6px 14px; border-radius:18px; background:rgba(0,0,0,.58); color:#fff; font-size:14px; }
.rmw-preview-tools { position:absolute; top:12px; right:12px; z-index:2; display:flex; gap:8px; }
.rmw-preview-nav { position:absolute; top:50%; z-index:1; transform:translateY(-50%); width:52px; height:72px; border:0; border-radius:28px; background:rgba(0,0,0,.5); color:#fff; font-size:36px; line-height:1; cursor:pointer; }
.rmw-preview-nav:hover { background:rgba(0,0,0,.72); }
.rmw-preview-prev { left:18px; }
.rmw-preview-next { right:18px; }
.rmw-context-resizer { position:relative; flex:0 0 10px; width:10px; background:#f1f3f4; cursor:col-resize; touch-action:none; }
.rmw-context-resizer::after { content:''; position:absolute; left:3px; top:50%; width:4px; height:48px; border-radius:3px; background:#c4c7c5; transform:translateY(-50%); transition:background .15s ease, height .15s ease; }
.rmw-context-resizer:hover::after, .rmw-context-resizer.is-dragging::after { height:72px; background:#1a73e8; }
.rmw-context { box-sizing:border-box; flex:0 0 auto; width:420px; min-width:320px; max-width:700px; padding:38px 40px; background:#fff; color:#202124; overflow:auto; }
.rmw-context-title { margin:0 0 26px; font-size:30px; line-height:1.22; font-weight:700; letter-spacing:-.025em; color:#202124; }
.rmw-context-label { display:block; margin:0 0 10px; font-size:14px; line-height:1.4; font-weight:700; letter-spacing:.08em; color:#1a73e8; }
.rmw-context-text { margin:0; font-size:20px; line-height:1.9; font-weight:400; color:#202124; white-space:pre-wrap; overflow-wrap:anywhere; }
.rmw-context-meta { margin:22px 0 0; padding-top:18px; border-top:1px solid #edf0f3; font-size:17px; line-height:1.75; color:#5f6368; overflow-wrap:anywhere; }
.rmw-context-toggle, .rmw-media-action { display:inline-flex; align-items:center; height:32px; margin:0 8px 12px 0; padding:0 12px; border:1px solid #ddd; border-radius:17px; background:#fff; color:#333; cursor:pointer; text-decoration:none; font-size:13px; }
.rmw-preview-tools .rmw-context-toggle, .rmw-preview-tools .rmw-media-action { margin:0; }
.rmw-slideshow { display:inline-flex; align-items:center; justify-content:center; height:32px; width:32px; margin:0; padding:0; border:1px solid #ddd; border-radius:17px; background:#fff; color:#333; cursor:pointer; font-size:15px; transition:border-color .15s ease, background .15s ease, color .15s ease; }
.rmw-slideshow:hover { border-color:#1a73e8; color:#1a73e8; background:#e8f0fe; }
.rmw-slideshow.is-active { border-color:#1a73e8; color:#fff; background:#1a73e8; }
@media (max-width:1100px) { #${IDS.grid} { grid-template-columns:repeat(4,minmax(0,1fr)); } }
@media (max-width:900px) { #${IDS.grid} { grid-template-columns:repeat(3,minmax(0,1fr)); } }
@media (max-width:760px) { #${IDS.grid} { grid-template-columns:repeat(2,minmax(0,1fr)); } .rmw-preview-content { flex-direction:column; } .rmw-context-resizer { display:none; } .rmw-context { width:auto !important; min-width:0; max-width:none; } }
`;
    if (!style.parentNode) doc.head.appendChild(style);
  }

  function renderPreview(doc, modal, state, session, onReturn) {
    const previous = doc.getElementById(IDS.preview);
    previous?.rmwDisposePreview?.();
    if (previous) previous.remove();
    const snapshot = state.snapshot();
    const item = snapshot.preview;
    if (!item) return;

    const sessionSnapshot = session.snapshot();
    const overlay = makeElement(doc, 'div', '', '');
    overlay.id = IDS.preview;
    overlay.tabIndex = -1;
    const content = makeElement(doc, 'div', `rmw-preview-content${sessionSnapshot.contextCollapsed ? ' is-collapsed' : ''}`, '');
    const mediaBox = makeElement(doc, 'div', 'rmw-preview-media', '');
    mediaBox.appendChild(makeElement(doc, 'span', 'rmw-counter', `${snapshot.previewPosition} / ${snapshot.previewTotal}`));
    const media = doc.createElement(item.type === 'video' ? 'video' : 'img');
    if (previewZoomState.src !== item.src) previewZoomState = createPreviewZoomState(item.src);
    if (media.tagName === 'IMG') {
      media.draggable = false;
      const previewSrc = item.poster || item.src;
      media.decoding = 'async';
      media.src = previewSrc;
      if (item.src && item.src !== previewSrc) {
        const fullImage = preloadPreviewMedia(item);
        const showOriginal = () => {
          const decoded = typeof fullImage?.decode === 'function'
            ? fullImage.decode().catch(() => undefined)
            : root.Promise.resolve();
          decoded.then(() => { media.src = item.src; });
        };
        if (fullImage?.complete && fullImage.naturalWidth) showOriginal();
        else fullImage?.addEventListener('load', showOriginal, { once: true });
      }
    } else {
      media.src = item.src;
    }
    if (item.type === 'video') {
      media.preload = 'auto';
      media.controls = true;
      media.autoplay = true;
      if (item.poster) media.poster = item.poster;
    }
    mediaBox.appendChild(media);
    const zoom = createSmoothPreviewZoom(mediaBox, media, {
      initial: previewZoomState,
      onChange: (camera) => { previewZoomState = camera; }
    });
    overlay.rmwDisposePreview = () => { zoom.dispose(); finishResize(); };
    const resizer = makeElement(doc, 'div', 'rmw-context-resizer', '');
    resizer.title = '拖动调整评价区域宽度，双击恢复默认宽度';
    const context = makeElement(doc, 'aside', 'rmw-context', '');
    context.style.width = `${sessionSnapshot.contextWidth}px`;
    context.appendChild(makeElement(doc, 'h3', 'rmw-context-title', item.type === 'video' ? '视频评价' : '图片评价'));
    context.appendChild(makeElement(doc, 'span', 'rmw-context-label', '评价内容'));
    const tools = makeElement(doc, 'div', 'rmw-preview-tools', '');
    const toggle = makeElement(doc, 'button', 'rmw-context-toggle', sessionSnapshot.contextCollapsed ? '展开评价' : '收起评价');
    toggle.type = 'button';
    toggle.addEventListener('click', () => {
      session.toggleContext();
      renderPreview(doc, modal, state, session, onReturn);
    });
    const original = makeElement(doc, 'a', 'rmw-media-action', '打开原图');
    original.href = item.src;
    original.target = '_blank';
    original.rel = 'noopener noreferrer';
    const download = makeElement(doc, 'a', 'rmw-media-action', '下载原图');
    download.href = item.src;
    download.download = '';
    const slideshow = makeElement(doc, 'button', 'rmw-slideshow', slideshowActive ? '⏸' : '▶');
    slideshow.type = 'button';
    slideshow.title = slideshowActive ? '暂停自动播放' : '自动播放幻灯片';
    if (slideshowActive) slideshow.classList.add('is-active');
    slideshow.addEventListener('click', () => {
      slideshowActive = !slideshowActive;
      if (slideshowTimer) { clearTimeout(slideshowTimer); slideshowTimer = null; }
      if (slideshowActive && snapshot.canNext) slideshowTimer = root.setTimeout(() => shift(1), 2800);
      renderPreview(doc, modal, state, session, onReturn);
    });
    tools.append(toggle, original, download, slideshow);
    mediaBox.appendChild(tools);
    context.appendChild(makeElement(doc, 'p', 'rmw-context-text', item.text || '该媒体暂无可见评价文字。'));
    if (item.meta) {
      context.appendChild(makeElement(doc, 'span', 'rmw-context-label rmw-context-meta-label', '购买信息'));
      context.appendChild(makeElement(doc, 'p', 'rmw-context-meta', item.meta));
    }
    let pendingWidth = sessionSnapshot.contextWidth;
    let resizing = false;
    function finishResize() {
      if (!resizing) return;
      resizing = false;
      resizer.classList.remove('is-dragging');
      root.removeEventListener('pointermove', moveResize);
      root.removeEventListener('pointerup', finishResize);
      root.removeEventListener('pointercancel', finishResize);
      const width = pendingWidth;
      session.setContextWidth(width);
    }
    function moveResize(event) {
      if (!resizing) return;
      const bounds = content.getBoundingClientRect();
      pendingWidth = clampContextWidth(bounds.right - event.clientX);
      context.style.width = `${pendingWidth}px`;
    }
    resizer.addEventListener('pointerdown', (event) => {
      event.preventDefault();
      resizing = true;
      resizer.classList.add('is-dragging');
      try {
        resizer.setPointerCapture(event.pointerId);
      } catch (error) {
        // Window-level listeners below keep dragging working when pointer capture is unavailable.
      }
      root.addEventListener('pointermove', moveResize);
      root.addEventListener('pointerup', finishResize);
      root.addEventListener('pointercancel', finishResize);
    });
    resizer.addEventListener('dblclick', () => {
      session.resetContextWidth();
      context.style.width = `${session.snapshot().contextWidth}px`;
    });
    content.append(mediaBox, resizer, context);
    overlay.appendChild(content);
    function shift(delta) {
      if (slideshowTimer) { clearTimeout(slideshowTimer); slideshowTimer = null; }
      previewZoomState = createPreviewZoomState();
      state.shiftPreview(delta);
      session.rememberView({ previewKey: state.snapshot().preview?.src || '' });
      const nextSnapshot = state.snapshot();
      if (slideshowActive && nextSnapshot.canNext) {
        slideshowTimer = root.setTimeout(() => shift(1), 2800);
      } else if (slideshowActive && !nextSnapshot.canNext) {
        slideshowActive = false;
      }
      renderPreview(doc, modal, state, session, onReturn);
    }

    if (snapshot.canPrevious) {
      const previousButton = makeElement(doc, 'button', 'rmw-preview-nav rmw-preview-prev', '‹');
      previousButton.type = 'button';
      previousButton.setAttribute('aria-label', '上一张');
      previousButton.addEventListener('click', () => shift(-1));
      overlay.appendChild(previousButton);
    }
    if (snapshot.canNext) {
      const nextButton = makeElement(doc, 'button', 'rmw-preview-nav rmw-preview-next', '›');
      nextButton.type = 'button';
      nextButton.setAttribute('aria-label', '下一张');
      nextButton.addEventListener('click', () => shift(1));
      overlay.appendChild(nextButton);
    }
    overlay.addEventListener('pointerdown', (event) => {
      if (event.target !== overlay) return;
      event.preventDefault();
      if (slideshowTimer) { clearTimeout(slideshowTimer); slideshowTimer = null; }
      slideshowActive = false;
      previewZoomState = createPreviewZoomState();
      state.onBackdrop();
      renderPreview(doc, modal, state, session, onReturn);
      onReturn();
    });
    overlay.addEventListener('keydown', (event) => {
      if (event.key === 'ArrowLeft' && state.snapshot().canPrevious) shift(-1);
      if (event.key === 'ArrowRight' && state.snapshot().canNext) shift(1);
      if (event.key === 'Escape') {
        if (slideshowTimer) { clearTimeout(slideshowTimer); slideshowTimer = null; }
        slideshowActive = false;
        previewZoomState = createPreviewZoomState();
        state.onBackdrop();
        renderPreview(doc, modal, state, session, onReturn);
        onReturn();
      }
    });
    modal.appendChild(overlay);
    overlay.focus();
  }

  function getGridMetrics(grid) {
    const width = grid.clientWidth || grid.getBoundingClientRect?.().width || 0;
    const style = root.getComputedStyle?.(grid);
    const template = style?.gridTemplateColumns || '';
    const columnTracks = template && template !== 'none'
      ? template.split(' ').map((value) => Number.parseFloat(value)).filter((value) => value > 0)
      : [];
    const templateColumns = columnTracks.length;
    const probe = grid.querySelector('.rmw-card');
    const cardWidth = probe?.getBoundingClientRect?.().width || 0;
    const paddingX = (Number.parseFloat(style?.paddingLeft || '0') || 0) + (Number.parseFloat(style?.paddingRight || '0') || 0);
    const columns = Math.max(1, templateColumns || Math.round(width / Math.max(cardWidth, 180)));
    const gap = Number.parseFloat(style?.rowGap || '14') || 14;
    const trackWidth = columnTracks[0] || 0;
    const contentWidth = Math.max(0, width - paddingX);
    const cardHeight = Math.round(trackWidth || cardWidth || Math.max(160, (contentWidth - gap * (columns - 1)) / columns));
    grid.style.setProperty('--rmw-card-size', `${cardHeight}px`);
    return { columns, gap, cardHeight, rowHeight: cardHeight + gap };
  }

  function getVirtualWindow(grid, total) {
    if (total <= VIRTUALIZE_THRESHOLD) {
      return { start: 0, end: total, topRows: 0, bottomRows: 0, virtualized: false };
    }
    const metrics = getGridMetrics(grid);
    const currentRow = Math.floor(grid.scrollTop / Math.max(metrics.rowHeight, 1));
    const visibleRows = Math.ceil((grid.clientHeight || 1) / Math.max(metrics.rowHeight, 1));
    const chunkRows = Math.max(1, Math.floor(visibleRows / 2));
    const bufferRows = visibleRows * VIRTUAL_BUFFER_SCREENS;
    const lastRow = Math.ceil(total / metrics.columns);
    const previousStartRow = Number(grid.dataset.virtualStartRow);
    const previousEndRow = Number(grid.dataset.virtualEndRow);
    const previousColumns = Number(grid.dataset.virtualColumns);
    const guardRows = Math.max(1, visibleRows);
    if (
      Number.isFinite(previousStartRow) &&
      Number.isFinite(previousEndRow) &&
      previousColumns === metrics.columns &&
      currentRow >= previousStartRow + guardRows &&
      currentRow + visibleRows <= previousEndRow - guardRows
    ) {
      return {
        start: Math.min(total, previousStartRow * metrics.columns),
        end: Math.min(total, previousEndRow * metrics.columns),
        topRows: previousStartRow,
        bottomRows: Math.max(0, lastRow - previousEndRow),
        rowHeight: metrics.rowHeight,
        gap: metrics.gap,
        columns: metrics.columns,
        startRow: previousStartRow,
        endRow: previousEndRow,
        virtualized: true
      };
    }
    const anchorRow = Math.floor(currentRow / chunkRows) * chunkRows;
    const firstRow = Math.max(0, anchorRow - bufferRows);
    const endRow = Math.min(lastRow, anchorRow + visibleRows + bufferRows + chunkRows + 1);
    const start = Math.min(total, firstRow * metrics.columns);
    const end = Math.min(total, endRow * metrics.columns);
    return {
      start,
      end,
      topRows: firstRow,
      bottomRows: Math.max(0, lastRow - endRow),
      rowHeight: metrics.rowHeight,
      gap: metrics.gap,
      columns: metrics.columns,
      startRow: firstRow,
      endRow,
      virtualized: true
    };
  }

  function setVirtualWindowState(grid, windowInfo) {
    const rowHeight = Math.max(0, windowInfo.rowHeight || 0);
    const gap = Math.max(0, windowInfo.gap || 0);
    const top = windowInfo.virtualized ? Math.max(0, Math.round((windowInfo.topRows || 0) * rowHeight - gap)) : 0;
    const bottom = windowInfo.virtualized ? Math.max(0, Math.round((windowInfo.bottomRows || 0) * rowHeight - gap)) : 0;
    if (windowInfo.virtualized) {
      grid.dataset.virtualStartRow = String(windowInfo.startRow || 0);
      grid.dataset.virtualEndRow = String(windowInfo.endRow || 0);
      grid.dataset.virtualColumns = String(windowInfo.columns || 0);
      grid.dataset.virtualTop = String(top);
      grid.dataset.virtualBottom = String(bottom);
    } else {
      delete grid.dataset.virtualStartRow;
      delete grid.dataset.virtualEndRow;
      delete grid.dataset.virtualColumns;
      delete grid.dataset.virtualTop;
      delete grid.dataset.virtualBottom;
    }
  }

  function appendVirtualSpacer(doc, grid, height, position) {
    if (!height) return;
    const spacer = makeElement(doc, 'div', 'rmw-virtual-spacer', '');
    spacer.dataset.position = position;
    spacer.style.height = `${height}px`;
    grid.appendChild(spacer);
  }

  function statusMessage(session, total) {
    const status = session.snapshot().loadingState;
    if (status === 'loading') return `已加载 ${total} 项，正在自动加载更多...`;
    if (status === 'exhausted') return `已加载 ${total} 项，没有更多内容`;
    if (status === 'error') return `已加载 ${total} 项，加载失败`;
    return `已加载 ${total} 项，继续向下滚动以加载更多`;
  }

  function virtualRenderSignature(grid, items, windowInfo, loadingState, highlightKey, emptyMessage) {
    const first = items[windowInfo.start]?.src || '';
    const last = items[Math.max(windowInfo.start, windowInfo.end - 1)]?.src || '';
    return [
      grid.className,
      windowInfo.start,
      windowInfo.end,
      items.length,
      windowInfo.topRows || 0,
      windowInfo.bottomRows || 0,
      loadingState,
      highlightKey,
      emptyMessage,
      first,
      last
    ].join('|');
  }

  function renderCards(doc, grid, state, modal, items, emptyMessage, session, onReturn, onRetry, highlightKey, onDeselect, scrollSpeed = 0, onThumbFailure) {
    let windowInfo = items.length ? getVirtualWindow(grid, items.length) : { start: 0, end: items.length, virtualized: false };
    if (items.length && !windowInfo.virtualized) windowInfo = { ...windowInfo, ...getGridMetrics(grid) };
    const loadingState = session.snapshot().loadingState;
    const scrollMode = getScrollMode(scrollSpeed);
    const priorityRange = items.length
      ? getThumbPriorityRange(grid, windowInfo, items.length, scrollMode)
      : { start: 0, end: 0, eagerStart: 0, eagerEnd: 0 };
    setVirtualWindowState(grid, windowInfo);
    updateThumbPriorities(grid, priorityRange);
    const signature = virtualRenderSignature(grid, items, windowInfo, loadingState, highlightKey, emptyMessage);
    if (grid.dataset.renderSignature === signature) return;
    const previousScrollTop = grid.scrollTop;
    grid.dataset.renderSignature = signature;
    const fragment = doc.createDocumentFragment();
    if (!items.length) {
      fragment.appendChild(makeElement(doc, 'div', 'rmw-status', emptyMessage));
    } else {
      appendVirtualSpacer(doc, fragment, Number(grid.dataset.virtualTop) || 0, 'top');
      items.slice(windowInfo.start, windowInfo.end).forEach((item, offset) => {
      const index = windowInfo.start + offset;
      const card = makeElement(doc, 'div', 'rmw-card', '');
      card.tabIndex = 0;
      card.dataset.mediaKey = item.src;
      card.dataset.mediaIndex = String(index);
      if (item.src === highlightKey) card.classList.add('rmw-current');
      const eager = shouldEagerLoadThumb(index, priorityRange);
      const preload = shouldPreloadThumb(index, priorityRange);
      card.classList.toggle('rmw-priority', eager);
      const useVideoThumb = item.type === 'video' && !item.poster;
      const media = doc.createElement(useVideoThumb ? 'video' : 'img');
      if (useVideoThumb) {
        media.dataset.videoSrc = item.src;
        if (preload) media.src = item.src;
        media.muted = true;
        media.preload = 'metadata';
        media.playsInline = true;
      } else {
        media.src = item.poster || item.src;
        media.loading = preload ? 'eager' : 'lazy';
        media.fetchPriority = eager ? 'high' : 'low';
        media.decoding = 'async';
        media.alt = '用户评价图片';
      }
      bindMediaLoadState(media, card, item, onThumbFailure);
      card.appendChild(media);
      if (item.type === 'video') card.appendChild(makeElement(doc, 'span', 'rmw-play', '▶'));
      function openPreview() {
        if (item.src === highlightKey) {
          onDeselect();
          return;
        }
        session.rememberView({ scrollTop: grid.scrollTop, previewKey: item.src });
        state.openPreview(items, index);
        preloadPreviewAround(items, index);
        renderPreview(doc, modal, state, session, onReturn);
      }
      card.addEventListener('click', openPreview);
      card.addEventListener('keydown', (event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          openPreview();
        }
      });
      fragment.appendChild(card);
    });
      appendVirtualSpacer(doc, fragment, Number(grid.dataset.virtualBottom) || 0, 'bottom');
    }
    const shouldShowStatus = !windowInfo.virtualized || windowInfo.end >= items.length || loadingState === 'error';
    if (shouldShowStatus) {
      const status = makeElement(doc, 'div', 'rmw-status', statusMessage(session, items.length));
      if (loadingState === 'error') {
        const retry = makeElement(doc, 'button', 'rmw-retry', '重试');
        retry.type = 'button';
        retry.addEventListener('click', onRetry);
        status.appendChild(retry);
      }
      fragment.appendChild(status);
    }
    grid.replaceChildren(fragment);
    if (windowInfo.virtualized && Math.abs(grid.scrollTop - previousScrollTop) > 1) {
      grid.scrollTop = previousScrollTop;
    }
  }

  function findScrollable(element) {
    const candidates = findScrollableCandidates(element);
    if (candidates.length) return candidates[0];
    return element;
  }

  function findScrollableCandidates(element) {
    const seen = new Set();
    const candidates = [];
    function add(node) {
      if (!node || seen.has(node)) return;
      seen.add(node);
      const style = root.getComputedStyle ? root.getComputedStyle(node) : null;
      const className = String(node.className || '');
      const overflowY = String(style?.overflowY || node.style?.overflowY || '');
      const canScroll = node.scrollHeight > node.clientHeight + 10;
      const isClipped = /hidden|clip/i.test(overflowY);
      const looksScrollable = /auto|scroll/i.test(overflowY) || /(?:list|container|scroll|drawer|rate)/i.test(className);
      if (!isClipped && (canScroll || looksScrollable)) candidates.push(node);
    }
    const nested = element?.querySelectorAll
      ? Array.from(element.querySelectorAll('*'))
      : [];
    nested.forEach(add);
    let current = element;
    while (current && current.parentElement) {
      add(current);
      current = current.parentElement;
    }
    return candidates.sort((a, b) => (b.scrollHeight - b.clientHeight) - (a.scrollHeight - a.clientHeight));
  }

  function scrollNativeContainerToEnd(scroller, emitScrollEvents, pulses = AUTO_LOAD_SCROLL_PULSES) {
    let moved = false;
    for (let i = 0; i < pulses; i += 1) {
      const before = scroller.scrollTop;
      const distance = Math.max(scroller.clientHeight * 1.4, 720);
      const maxTop = Math.max(0, scroller.scrollHeight - scroller.clientHeight);
      scroller.scrollTop = maxTop;
      emitScrollEvents?.(scroller, Math.max(distance, maxTop - before));
      moved ||= scroller.scrollTop > before + 1;
    }
    return moved;
  }

  function openWall(doc, adapter, wallSession = createWallSession(), wallController = createWallController(adapter)) {
    const old = doc.getElementById(IDS.backdrop);
    if (old) old.remove();
    const state = createWallState();
    const controller = wallController;
    state.openWall();
    let stopCapture = null;

    const backdrop = makeElement(doc, 'div', '', '');
    backdrop.id = IDS.backdrop;
    const modal = makeElement(doc, 'section', '', '');
    modal.id = IDS.modal;
    modal.tabIndex = -1;
    const toolbar = makeElement(doc, 'div', 'rmw-toolbar', '');
    const filterGroup = makeElement(doc, 'div', 'rmw-group', '');
    const sizeGroup = makeElement(doc, 'div', 'rmw-group', '');
    const currentProduct = makeElement(doc, 'button', 'rmw-current-product', '当前商品');
    const currentSpec = makeElement(doc, 'span', 'rmw-current-spec', '');
    const loaded = makeElement(doc, 'span', 'rmw-loaded', '');
    const sync = makeElement(doc, 'button', 'rmw-sync', '同步');
    const close = makeElement(doc, 'button', 'rmw-close', '×');
    sync.type = 'button';
    currentProduct.type = 'button';
    close.type = 'button';
    close.setAttribute('aria-label', '关闭图片墙');
    [['all', '全部'], ['image', '图片'], ['video', '视频']].forEach(([value, label]) => {
      const button = makeElement(doc, 'button', 'rmw-filter', label);
      button.type = 'button';
      button.dataset.value = value;
      filterGroup.appendChild(button);
    });
    [['small', '小'], ['medium', '中'], ['large', '大']].forEach(([value, label]) => {
      const button = makeElement(doc, 'button', 'rmw-size', label);
      button.type = 'button';
      button.dataset.value = value;
      sizeGroup.appendChild(button);
    });
    toolbar.append(filterGroup, sizeGroup, currentProduct, currentSpec, loaded, sync, close);
    modal.appendChild(toolbar);
    const grid = makeElement(doc, 'main', '', '');
    grid.id = IDS.grid;
    modal.appendChild(grid);
    backdrop.appendChild(modal);
    doc.body.appendChild(backdrop);
    loaded.textContent = '准备中...';
    grid.appendChild(makeElement(doc, 'div', 'rmw-status', '正在读取评价图片...'));
    modal.focus();

    let nativeRoot = null;
    let nativeOpenRequested = false;
    let nativeOpenTimer = null;
    let bootstrapFrame = null;
    let bootstrapTimer = null;
    let mediaSyncTimer = null;
    let disconnect = null;
    let attempts = 0;
    let restoredScroll = false;
    let highlightKey = '';
    let currentProductActive = false;
    let allProductItems = [];
    let autoLoadTimer = null;
    let autoLoadRounds = 0;
    let autoLoadIdleRounds = 0;
    let lastAutoPageIndex = 0;
    let userRequestedMore = false;
    let virtualRenderFrame = null;
    let layoutRenderFrame = null;
    let layoutResizeObserver = null;
    let layoutAnchor = null;
    let lastGridWidth = 0;
    let lastGridHeight = 0;
    let scrollSpeed = 0;
    let lastScrollTop = 0;
    let lastScrollTime = Date.now();
    let lastAutoLoadAt = 0;
    let autoLoadBurstUsed = 0;
    let taskGeneration = 0;
    let dismissed = false;
    const loadProgressTracker = createLoadProgressTracker();
    const mediaStats = { lastAdded: 0, thumbFailures: 0 };
    function nextTaskGeneration() {
      taskGeneration += 1;
      stopAutoLoad();
      loadProgressTracker.reset();
      return taskGeneration;
    }
    function isCurrentTask(generation) {
      return !dismissed && generation === taskGeneration;
    }
    function captureGridAnchor() {
      const gridBounds = grid.getBoundingClientRect?.();
      if (!gridBounds) return null;
      const card = Array.from(grid.querySelectorAll('.rmw-card')).find((node) => {
        const bounds = node.getBoundingClientRect?.();
        return bounds && bounds.bottom > gridBounds.top + 1;
      });
      if (!card) return null;
      const bounds = card.getBoundingClientRect();
      return {
        key: card.dataset.mediaKey || '',
        index: Number(card.dataset.mediaIndex) || 0,
        offset: bounds.top - gridBounds.top
      };
    }
    function restoreGridAnchor(anchor) {
      if (!anchor) return;
      const card = Array.from(grid.querySelectorAll('.rmw-card')).find((node) => node.dataset.mediaKey === anchor.key)
        || grid.querySelector(`.rmw-card[data-media-index="${anchor.index}"]`);
      if (!card) return;
      const gridBounds = grid.getBoundingClientRect();
      const offset = card.getBoundingClientRect().top - gridBounds.top;
      grid.scrollTop += offset - anchor.offset;
    }
    function rememberGridMetrics() {
      lastGridWidth = grid.clientWidth;
      lastGridHeight = grid.clientHeight;
      layoutAnchor = captureGridAnchor();
    }
    function revealCurrentCard() {
      modal.focus();
      const key = wallSession.snapshot().previewKey;
      highlightKey = key;
      const card = Array.from(grid.querySelectorAll('.rmw-card')).find((node) => node.dataset.mediaKey === key);
      if (!card) return;
      card.scrollIntoView({ block: 'center', behavior: 'auto' });
      card.classList.add('rmw-current');
      root.setTimeout(() => {
        if (highlightKey !== key) return;
        highlightKey = '';
        grid.querySelectorAll('.rmw-current').forEach((node) => node.classList.remove('rmw-current'));
      }, 1000);
    }
    function deselectCurrentCard() {
      highlightKey = '';
      wallSession.rememberView({ previewKey: '' });
      grid.querySelectorAll('.rmw-current').forEach((node) => node.classList.remove('rmw-current'));
    }
    function updateCurrentSpecLabel() {
      const label = currentProductActive ? pickDominantSpec(controller.items()) : '';
      if (currentSpec.textContent !== label) currentSpec.textContent = label;
      currentSpec.title = label;
    }
    function renderWall(emptyMessage) {
      const sessionSnapshot = wallSession.snapshot();
      grid.className = `rmw-size-${sessionSnapshot.cardSize}`;
      const visible = filterMedia(controller.items(), sessionSnapshot.mediaFilter);
      updateLoadedText(sessionSnapshot, visible.length);
      updateCurrentSpecLabel();
      filterGroup.querySelectorAll('.rmw-filter').forEach((button) => {
        button.classList.toggle('is-active', button.dataset.value === sessionSnapshot.mediaFilter);
      });
      sizeGroup.querySelectorAll('.rmw-size').forEach((button) => {
        button.classList.toggle('is-active', button.dataset.value === sessionSnapshot.cardSize);
      });
      renderCards(doc, grid, state, modal, visible, emptyMessage, wallSession, revealCurrentCard, requestMore, highlightKey, deselectCurrentCard, scrollSpeed, onThumbFailure);
      if (!restoredScroll) {
        grid.scrollTop = sessionSnapshot.scrollTop;
        restoredScroll = true;
      }
      rememberGridMetrics();
    }
    function updateLoadedText(sessionSnapshot, visibleCount) {
      const statusText = {
        idle: '已就绪',
        loading: '加载中',
        exhausted: '已到底',
        error: '加载失败'
      }[sessionSnapshot.loadingState] || '已就绪';
      const failureText = mediaStats.thumbFailures ? ` · ${mediaStats.thumbFailures} 项失败` : '';
      loaded.textContent = `${visibleCount} 项 · ${statusText}${failureText}`;
      loaded.title = [
        `已收集 ${controller.items().length} 项`,
        `当前显示 ${visibleCount} 项`,
        `最近新增 ${mediaStats.lastAdded} 项`,
        sessionSnapshot.loadingDetail || ''
      ].filter(Boolean).join(' / ');
    }
    function onThumbFailure() {
      mediaStats.thumbFailures += 1;
      const visible = filterMedia(controller.items(), wallSession.snapshot().mediaFilter);
      updateLoadedText(wallSession.snapshot(), visible.length);
    }
    function scheduleVirtualRender() {
      if (controller.items().length <= VIRTUALIZE_THRESHOLD || virtualRenderFrame) return;
      virtualRenderFrame = scheduleAnimationFrame(() => {
        virtualRenderFrame = null;
        renderWall('当前筛选尚未加载出图片/视频，请在原评价窗口切换筛选或滚动后重试。');
      });
    }
    function scheduleLayoutCalibration(anchor = layoutAnchor) {
      if (layoutRenderFrame) return;
      layoutRenderFrame = scheduleAnimationFrame(() => {
        layoutRenderFrame = null;
        if (dismissed) return;
        const width = grid.clientWidth;
        const height = grid.clientHeight;
        if (Math.abs(width - lastGridWidth) < 2 && Math.abs(height - lastGridHeight) < 2) return;
        delete grid.dataset.renderSignature;
        renderWall('当前筛选尚未加载出图片/视频，请在原评价窗口切换筛选或滚动后重试。');
        restoreGridAnchor(anchor);
        rememberGridMetrics();
      });
    }
    if (adapter.observeResponses) {
      stopCapture = adapter.observeResponses((items) => {
        if (dismissed) return;
        const before = controller.items().length;
        controller.append(items);
        const added = controller.items().length > before;
        mediaStats.lastAdded = Math.max(0, controller.items().length - before);
        if (added) wallSession.finishLoad(true);
        renderWall('当前筛选尚未加载出图片/视频，请在原评价窗口切换筛选或滚动后重试。');
        const nearBottom = isGridNearBottom();
        if (shouldAutoFillCurrentProduct({
          active: currentProductActive,
          added,
          nearBottom,
          loadingState: wallSession.snapshot().loadingState
        })) {
          requestMore(false);
        } else if (added && userRequestedMore && nearBottom) {
          scheduleAutoLoad(false);
        }
      });
    }
    let initialPageItems = [];
    function syncMedia(reset, generation = taskGeneration) {
      if (!isCurrentTask(generation)) return false;
      nativeRoot = adapter.findNativeRoot(doc);
      if (!nativeRoot) {
        renderWall('正在等待原生评价窗口加载...');
        return false;
      }
      adapter.selectMedia(nativeRoot);
      const observed = collectWithFallback(adapter, nativeRoot, doc);
      const before = controller.items().length;
      if (reset) controller.replace(observed);
      else controller.append(observed);
      mediaStats.lastAdded = Math.max(0, controller.items().length - before);
      if (wallSession.snapshot().loadingState === 'loading') {
        wallSession.finishLoad(controller.items().length > before);
      }
      renderWall('当前筛选尚未加载出图片/视频，请在原评价窗口切换筛选或滚动后重试。');
      if (!disconnect && root.MutationObserver) {
        const observer = new root.MutationObserver(() => {
          scheduleObservedSync(taskGeneration);
        });
        observer.observe(nativeRoot, { childList: true, subtree: true });
        disconnect = () => observer.disconnect();
      }
      return true;
    }
    function scheduleObservedSync(generation) {
      if (dismissed || mediaSyncTimer) return;
      mediaSyncTimer = root.setTimeout(() => {
        mediaSyncTimer = null;
        if (isCurrentTask(generation)) syncMedia(false, generation);
      }, 120);
    }
    function requestNativeReviews(delay = 0) {
      if (dismissed || nativeOpenRequested) return false;
      nativeOpenRequested = true;
      attempts = 0;
      nativeOpenTimer = root.setTimeout(() => {
        nativeOpenTimer = null;
        if (dismissed) return;
        adapter.openNativeReviews(doc);
        waitForNative(taskGeneration);
      }, delay);
      return true;
    }
    function emitScrollEvents(scroller, distance) {
      try {
        scroller.dispatchEvent(new root.WheelEvent('wheel', { deltaY: distance, bubbles: true, cancelable: true }));
      } catch (error) {
        scroller.dispatchEvent(new root.Event('wheel', { bubbles: true }));
      }
      scroller.dispatchEvent(new root.Event('scroll', { bubbles: true }));
    }
    function scrollOneNativeContainer(scroller) {
      return scrollNativeContainerToEnd(scroller, emitScrollEvents);
    }
    function scrollNativeReviews() {
      const candidates = findScrollableCandidates(nativeRoot);
      if (!candidates.length) return false;
      return candidates.reduce((moved, scroller) => scrollOneNativeContainer(scroller) || moved, false);
    }
    function loadProgressSignature() {
      const nativeProgress = findScrollableCandidates(nativeRoot)
        .map((scroller) => `${Math.round(scroller.scrollTop)}/${Math.round(scroller.scrollHeight)}`)
        .join(',');
      const pageProgress = adapter.getLoadProgress?.() || {};
      return [
        mediaProgressFingerprint(controller.items()),
        nativeProgress,
        pageProgress.pageIndex || 0,
        pageProgress.hasNextPage === false ? 'end' : 'next'
      ].join('|');
    }
    function stopAutoLoad() {
      if (!autoLoadTimer) return;
      root.clearTimeout(autoLoadTimer);
      autoLoadTimer = null;
    }
    function isGridNearBottom() {
      return grid.scrollTop + grid.clientHeight >= grid.scrollHeight - AUTO_LOAD_NEAR_BOTTOM;
    }
    function scheduleAutoLoad(reset = false) {
      if (reset) {
        autoLoadRounds = 0;
        autoLoadIdleRounds = 0;
        lastAutoPageIndex = Number(adapter.getLoadProgress?.().pageIndex) || 0;
        wallSession.retryLoad();
        loadProgressTracker.reset();
      }
      stopAutoLoad();
      const generation = taskGeneration;
      autoLoadTimer = root.setTimeout(() => runAutoLoad(generation), AUTO_LOAD_DELAY);
    }
    function runAutoLoad(generation) {
      autoLoadTimer = null;
      if (!isCurrentTask(generation)) return;
      if (!nativeRoot || autoLoadRounds >= AUTO_LOAD_MAX_ROUNDS || autoLoadIdleRounds >= AUTO_LOAD_IDLE_LIMIT) return;
      const burstLimit = Number(adapter.autoLoadBurstLimit) || 0;
      if (burstLimit && autoLoadBurstUsed >= burstLimit) return;
      const minInterval = Number(adapter.autoLoadMinInterval) || 0;
      if (minInterval && lastAutoLoadAt) {
        const wait = minInterval - (Date.now() - lastAutoLoadAt);
        if (wait > 40) {
          autoLoadTimer = root.setTimeout(() => runAutoLoad(generation), wait);
          return;
        }
      }
      if (!wallSession.beginLoad()) return;
      lastAutoLoadAt = Date.now();
      autoLoadBurstUsed += 1;
      autoLoadRounds += 1;
      renderWall('当前筛选尚未加载出图片/视频，请在原评价窗口切换筛选或滚动后重试。');
      let moved = false;
      try {
        moved = scrollNativeReviews();
      } catch (error) {
        wallSession.failLoad();
        renderWall('评价加载失败，请重试。');
        return;
      }
      const pageRequest = moved
        ? Promise.resolve(false)
        : (adapter.requestNextPage?.() || Promise.resolve(false));
      root.Promise.resolve(pageRequest).then((requested) => {
        if (!isCurrentTask(generation)) return;
        if (requested) moved = true;
      }).finally(() => root.setTimeout(() => {
        if (!isCurrentTask(generation)) return;
        const before = controller.items().length;
        syncMedia(false, generation);
        const added = controller.items().length > before;
        const pageIndex = Number(adapter.getLoadProgress?.().pageIndex) || 0;
        const pageAdvanced = pageIndex > lastAutoPageIndex;
        lastAutoPageIndex = Math.max(lastAutoPageIndex, pageIndex);
        autoLoadIdleRounds = (added || pageAdvanced) ? 0 : autoLoadIdleRounds + 1;
        const pageProgress = adapter.getLoadProgress?.() || {};
        const progress = loadProgressTracker.record(loadProgressSignature(), added);
        if (pageProgress.hasNextPage === false || pageProgress.exhaustedReason || (progress.exhausted && pageProgress.hasNextPage !== true)) {
          autoLoadIdleRounds = AUTO_LOAD_IDLE_LIMIT;
          wallSession.exhaustLoad(pageProgress.exhaustedReason || (pageProgress.hasNextPage === false ? '接口已到最后一页' : '连续多轮未发现新评价'));
          renderWall('当前筛选尚未加载出图片/视频，请在原评价窗口切换筛选或滚动后重试。');
          return;
        }
        if (pageProgress.hasNextPage === true) wallSession.retryLoad();
        if ((moved || added || pageProgress.hasNextPage === true) && userRequestedMore && isGridNearBottom() && autoLoadRounds < AUTO_LOAD_MAX_ROUNDS && autoLoadIdleRounds < AUTO_LOAD_IDLE_LIMIT) {
          scheduleAutoLoad(false);
        }
      }, AUTO_LOAD_SETTLE_DELAY));
    }
    function waitForNative(generation) {
      if (!isCurrentTask(generation)) {
        nativeOpenRequested = false;
        return;
      }
      attempts += 1;
      if (!syncMedia(attempts === 1 && !controller.items().length, generation)) {
        if (attempts < 12) {
          root.setTimeout(() => waitForNative(generation), 250);
          return;
        }
        nativeOpenRequested = false;
      }
    }
    function bootstrapMedia() {
      bootstrapTimer = null;
      if (dismissed) return;
      if (adapter.allowPageFallback) {
        initialPageItems = adapter.collectMedia(doc);
        if (initialPageItems.length) {
          controller.append(initialPageItems);
          mediaStats.lastAdded = initialPageItems.length;
          renderWall('正在准备更多评价图片...');
        }
      }
      if (!initialPageItems.length) renderWall('正在等待原生评价窗口加载...');
      lastGridWidth = grid.clientWidth;
      lastGridHeight = grid.clientHeight;
      if (root.ResizeObserver) {
        layoutResizeObserver = new root.ResizeObserver(() => scheduleLayoutCalibration(layoutAnchor));
        layoutResizeObserver.observe(grid);
      }
      if (!adapter.deferNativeOpen || !initialPageItems.length) {
        requestNativeReviews(80);
      } else {
        root.setTimeout(() => {
          if (!dismissed && grid.scrollHeight <= grid.clientHeight + AUTO_LOAD_NEAR_BOTTOM) requestNativeReviews(0);
        }, 300);
      }
    }

    function scheduleBootstrap() {
      bootstrapFrame = scheduleAnimationFrame(() => {
        bootstrapFrame = null;
        if (dismissed) return;
        bootstrapTimer = root.setTimeout(bootstrapMedia, 0);
      });
    }

    function waitForCurrentProductFilter(generation) {
      let sawFilter = false;
      let checks = 0;
      function checkFilter() {
        if (!isCurrentTask(generation)) return;
        checks += 1;
        const filterOpen = adapter.isCurrentProductFilterOpen?.(doc);
        sawFilter ||= Boolean(filterOpen);
        if (filterOpen || (!sawFilter && checks < 8)) {
          root.setTimeout(checkFilter, 200);
          return;
        }
        backdrop.style.display = 'flex';
        syncMedia(true, generation);
        modal.focus();
      }
      checkFilter();
    }

    function requestMore(resetBurst = true) {
      userRequestedMore = true;
      if (resetBurst !== false) autoLoadBurstUsed = 0;
      if (!nativeRoot) {
        requestNativeReviews(0);
        return;
      }
      if (wallSession.snapshot().loadingState === 'exhausted') {
        wallSession.retryLoad();
        autoLoadIdleRounds = 0;
      }
      scheduleAutoLoad(false);
    }
    grid.addEventListener('scroll', () => {
      const now = Date.now();
      const elapsed = Math.max(1, now - lastScrollTime);
      scrollSpeed = Math.abs(grid.scrollTop - lastScrollTop) / elapsed * 1000;
      lastScrollTop = grid.scrollTop;
      lastScrollTime = now;
      wallSession.rememberView({ scrollTop: grid.scrollTop, previewKey: wallSession.snapshot().previewKey });
      layoutAnchor = captureGridAnchor();
      scheduleVirtualRender();
      if (isGridNearBottom()) requestMore();
    });
    filterGroup.addEventListener('click', (event) => {
      const button = event.target.closest?.('.rmw-filter');
      if (!button) return;
      wallSession.setFilter(button.dataset.value);
      renderWall('当前类型暂无已加载媒体。');
    });
    sizeGroup.addEventListener('click', (event) => {
      const button = event.target.closest?.('.rmw-size');
      if (!button) return;
      const anchor = captureGridAnchor();
      wallSession.setCardSize(button.dataset.value);
      delete grid.dataset.renderSignature;
      renderWall('当前类型暂无已加载媒体。');
      restoreGridAnchor(anchor);
      rememberGridMetrics();
    });
    currentProduct.addEventListener('click', () => {
      const generation = nextTaskGeneration();
      nativeRoot = adapter.findNativeRoot(doc);
      currentProductActive = !currentProductActive;
      currentProduct.classList.toggle('is-active', currentProductActive);
      updateCurrentSpecLabel();
      if (currentProductActive) {
        const behavior = adapter.openCurrentProductFilter(nativeRoot);
        if (behavior === 'interactive') {
          allProductItems = controller.items();
          backdrop.style.display = 'none';
          waitForCurrentProductFilter(generation);
          return;
        }
        if (behavior === 'immediate') {
          allProductItems = controller.beginFilterChange();
          mediaStats.lastAdded = 0;
          userRequestedMore = false;
          autoLoadRounds = 0;
          autoLoadIdleRounds = 0;
          wallSession.retryLoad();
          renderWall('正在加载当前商品评价...');
          root.setTimeout(() => syncMedia(false, generation), 180);
        }
      } else {
        adapter.openAllReviewsFilter?.(nativeRoot);
        if (allProductItems.length) {
          controller.replace(allProductItems);
          renderWall('当前筛选尚未加载出图片/视频，请在原评价窗口切换筛选或滚动后重试。');
        }
        root.setTimeout(() => syncMedia(false, generation), 450);
      }
    });
    sync.addEventListener('click', () => {
      const generation = nextTaskGeneration();
      wallSession.retryLoad();
      if (!syncMedia(true, generation)) requestNativeReviews(0);
    });
    function dismissWall() {
      if (dismissed) return;
      dismissed = true;
      wallSession.rememberView({ scrollTop: grid.scrollTop, previewKey: wallSession.snapshot().previewKey });
      previewZoomState = createPreviewZoomState();
      state.closeWall();
      doc.getElementById(IDS.preview)?.rmwDisposePreview?.();
      backdrop.remove();
      taskGeneration += 1;
      root.setTimeout(() => {
        stopAutoLoad();
        if (bootstrapFrame) (root.cancelAnimationFrame?.(bootstrapFrame) || root.clearTimeout(bootstrapFrame));
        if (bootstrapTimer) root.clearTimeout(bootstrapTimer);
        if (nativeOpenTimer) root.clearTimeout(nativeOpenTimer);
        if (mediaSyncTimer) root.clearTimeout(mediaSyncTimer);
        if (virtualRenderFrame) (root.cancelAnimationFrame?.(virtualRenderFrame) || root.clearTimeout(virtualRenderFrame));
        if (layoutRenderFrame) (root.cancelAnimationFrame?.(layoutRenderFrame) || root.clearTimeout(layoutRenderFrame));
        if (slideshowTimer) { clearTimeout(slideshowTimer); slideshowTimer = null; }
        slideshowActive = false;
        disconnect?.();
        layoutResizeObserver?.disconnect();
        stopCapture?.();
        adapter.closeNativeReviews?.(nativeRoot || adapter.findNativeRoot(doc));
      }, 0);
    }
    close.addEventListener('pointerdown', (event) => {
      if (event.button !== 0) return;
      event.preventDefault();
      dismissWall();
    });
    close.addEventListener('click', dismissWall);
    backdrop.addEventListener('click', (event) => {
      if (event.target !== backdrop) return;
      const hadPreview = Boolean(state.snapshot().preview);
      state.onBackdrop();
      if (hadPreview) {
        renderPreview(doc, modal, state, wallSession, revealCurrentCard);
        revealCurrentCard();
        return;
      }
      dismissWall();
    });
    backdrop.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape' || state.snapshot().preview) return;
      dismissWall();
    });
    scheduleBootstrap();
  }

  function init() {
    const doc = root.document;
    if (!doc) return;
    const site = detectSite(root.location.href);
    if (!site) return;
    const adapter = adapters[site];
    const wallSession = createWallSession(root.localStorage, site);
    const wallController = createWallController(adapter);
    addStyles(doc);

    let mountFrame = null;
    function mountLauncher() {
      const existing = doc.getElementById(IDS.launcher);
      if (existing?.isConnected && existing.dataset.rmwVersion === SCRIPT_VERSION) return existing;
      const mount = adapter.findMount(doc);
      return mount ? ensureLauncher(mount, () => openWall(doc, adapter, wallSession, wallController)) : null;
    }
    function scheduleMountLauncher() {
      if (mountFrame) return;
      mountFrame = scheduleAnimationFrame(() => {
        mountFrame = null;
        mountLauncher();
      });
    }
    mountLauncher();
    if (root.MutationObserver) {
      const observer = new root.MutationObserver(scheduleMountLauncher);
      observer.observe(doc.documentElement, { childList: true, subtree: true });
    }
  }

  return {
    createSmoothPreviewZoom,
    detectSite,
    createMediaStore,
    filterMedia,
    mediaProgressFingerprint,
    createLoadProgressTracker,
    shouldAutoFillCurrentProduct,
    createWallSession,
    adapters,
    IDS,
    createWallState,
    createWallController,
    collectJdPayloadMedia,
    installJdResponseCapture,
    collectWithFallback,
    findScrollable,
    scrollNativeContainerToEnd,
    getThumbPriorityRange,
    shouldEagerLoadThumb,
    shouldPreloadThumb,
    updateVideoThumbSource,
    createPreviewImageCache,
    taobaoOriginalMediaUrl,
    taobaoThumbnailUrl,
    isSignedJdRequest,
    ensureLauncher,
    init
  };
});
