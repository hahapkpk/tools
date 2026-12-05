// ==UserScript==
// @name         华医网培训 · 自动学习助手（中医基础）
// @namespace    https://github.com/hahapkpk/tools
// @version      1.0.0
// @description  华医网 xxzpx 培训平台：按真实节奏自动完成课件，自动签到/评价/答题；可配倍速、每日上限、随机间隔，遇人脸识别自动弹二维码等扫码
// @author       海鸥
// @match        https://xxzpx.91huayi.com/*
// @grant        none
// @run-at       document-idle
// @noframes
// @license      MIT
// @homepageURL  https://github.com/hahapkpk/tools
// @supportURL   https://github.com/hahapkpk/tools
// @updateURL    https://cdn.jsdelivr.net/gh/hahapkpk/tools@main/huayi-auto-learn.user.js
// @downloadURL  https://cdn.jsdelivr.net/gh/hahapkpk/tools@main/huayi-auto-learn.user.js
// ==/UserScript==

/*
 * ─────────────────────────── 逆向笔记（接口都实测过） ───────────────────────────
 * 平台：xxzpx.91huayi.com（华医网 中医培训考核平台），jQuery + iframe 架构，无签名。
 *
 * 计划列表：GET /exercise/ExerciseHome/index 的 HTML 里，服务端渲染
 *   <li class="learnPlan" learnId="<planId>" package_id="<pkgId>"><span>名称</span><label>6.1%</label></li>
 *   所以 fetch 首页 HTML + DOMParser 就能拿到全部学习计划（26 个）。
 *
 * 课件列表：POST /exercise/ExerciseCourse/GetLearnCourseList
 *   body: learnPlanId, parentId(章节id，空=全部), learnState(2全部/-1未学/0学习中/1已完成), top=0, courseType(0全部/1必修/2选修)
 *   响应：{Data:{data:[{LearningPlan_Courseware_Id, Courseware_Id, Courseware_Name, duration, Learning_state,
 *          exercise_finish_state, is_evaluate, signin_count, BJY_Vid, ...}]}}
 *   Learning_state: -1 未观看 / 0 观看中 / 1 学习完毕
 *
 * 播放页：/exercise/ExerciseCourse/BJYCoursePlay?courseware_id=<LearningPlan_Courseware_Id>
 *   页面加载后自己会 POST AddPlayTime 拿 playLogId（写进 #HdPlayLogId），并 POST CoursePlaySaveRedis。
 *   #start_face_state=1 表示该课件还没人脸识别 → 页面弹二维码，服务端在 AddCoursePlay 时返回
 *   {"status":3,"errorCode":"1008","msg":"人脸识别数据异常，请重新学习！"}。这一关只能真人扫码。
 *
 * 进度：POST /exercise/ExerciseCourse/UpdatePlayTime
 *   body: playLogId, playTime, maxPlayTime, state=0, learnCourseWareId
 *   响应 {"status":0,"playLogId":...}；实测不会校验真实耗时，但脚本仍按真实节奏推进。
 *
 * 完成：POST /exercise/ExerciseCourse/AddCoursePlay
 *   body: learningPlanId, userId, learningPlanCourseWareId, learningTime, learningState=1,
 *         currentTime, timestamp(秒), play_log_id
 *   响应 {"status":1} = 完成。页面里对应 SaveLearningTime(1, playTime, totalTime)。
 *   注意：必须由播放页上下文发起（页面自己要先把 CoursePlaySaveRedis 写好），直接 fetch 会 500/NRE。
 *
 * 签到：POST /exercise/ExerciseCourse/SaveCoursewareSignIn  user_id, learningplan_courseware_id, second
 * 评价：POST /exercise/ExerciseCourse/AddEvaluate
 *   user_id, courseware_id, evaluateNum=5.00, course_num=5, point_num=5, demand_num=5, teacher_num=5
 * 作业：GET  /exercise/ExerciseExam/GetHomeWorkList?learn_courseware_id=   ← 题干里直接带 answer 标准答案
 *   POST /exercise/ExerciseExam/SaveExerciseInfo {learn_courseware_id}
 *   POST /exercise/ExerciseExam/SaveHomeWorkDetail {learn_courseware_id, user=JSON.stringify([{question_id,answer,answer_result,paper_big_id}])}
 *   两个都发完 exercise_finish_state 才变 1（待答题 → 已答题）。
 *
 * 学时限制：GET /exercise/ExerciseCourse/CommonValidHourRestrict?learn_courseware_id=&valid_type=0|1
 *   返回 {state:1} 才允许继续学；state!=1 时 msg 是平台给的提示（当日学时上限）。
 * ─────────────────────────────────────────────────────────────────────────────
 */

(function () {
  'use strict';
  if (window.top !== window.self) return;
  if (document.getElementById('hy-auto-panel')) return;

  const CFG_KEY = 'hy_auto_cfg_v2';
  const DAILY_KEY = 'hy_auto_daily_v2';
  const LOG_MAX = 200;

  const DEFAULTS = {
    planId: '',
    speed: 2,          // 视频秒 / 真实秒
    tickSec: 30,       // 每 30 秒真实时间上报一次（带抖动）
    dailyMin: 90,      // 每日最多推进多少「视频分钟」
    maxPerRun: 6,      // 单轮最多完成几个课件
    breakMin: 30,      // 课件之间随机休息（秒）
    breakMax: 150,
    autoEval: true,
    autoHomework: true,
    autoSignIn: true,
  };

  const S = {
    cfg: loadCfg(),
    plans: [],
    pkgName: '',
    list: [],
    running: false,
    paused: false,
    faceWait: false,
    busy: false,
    logs: [],
    todaySec: 0,
    runDone: 0,
    cur: null,
    frame: null,
  };

  /* ───────────────────────── 基础工具 ───────────────────────── */
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const rnd = (a, b) => a + Math.random() * (b - a);
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const pad = (n) => String(n).padStart(2, '0');
  const hhmm = (d) => pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds());
  const fmtMin = (sec) => (sec / 60).toFixed(1);
  const todayKey = () => { const d = new Date(); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); };

  function loadCfg() {
    try { return Object.assign({}, DEFAULTS, JSON.parse(localStorage.getItem(CFG_KEY) || '{}')); }
    catch (e) { return Object.assign({}, DEFAULTS); }
  }
  function saveCfg() { try { localStorage.setItem(CFG_KEY, JSON.stringify(S.cfg)); } catch (e) {} }

  function loadDaily() {
    try {
      const d = JSON.parse(localStorage.getItem(DAILY_KEY) || '{}');
      S.todaySec = d.date === todayKey() ? (d.sec || 0) : 0;
    } catch (e) { S.todaySec = 0; }
  }
  function addDaily(sec) {
    S.todaySec += sec;
    try { localStorage.setItem(DAILY_KEY, JSON.stringify({ date: todayKey(), sec: Math.round(S.todaySec) })); } catch (e) {}
  }

  function log(msg, kind) {
    const line = { t: hhmm(new Date()), m: msg, k: kind || '' };
    S.logs.push(line);
    if (S.logs.length > LOG_MAX) S.logs.shift();
    renderLog();
  }

  /* ───────────────────────── 接口封装 ───────────────────────── */
  const HEADERS = { 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8', 'X-Requested-With': 'XMLHttpRequest' };

  function qs(obj) {
    return Object.keys(obj).map((k) => encodeURIComponent(k) + '=' + encodeURIComponent(obj[k] == null ? '' : obj[k])).join('&');
  }

  async function apiPost(path, data) {
    const r = await fetch(path, { method: 'POST', headers: HEADERS, body: qs(data), credentials: 'include' });
    const t = await r.text();
    try { return JSON.parse(t); } catch (e) { return { __html: t.slice(0, 120) }; }
  }
  async function apiGet(path) {
    const r = await fetch(path, { credentials: 'include', headers: { 'X-Requested-With': 'XMLHttpRequest' } });
    const t = await r.text();
    try { return JSON.parse(t); } catch (e) { return { __html: t.slice(0, 120) }; }
  }

  async function loadPlans() {
    const r = await fetch('/exercise/ExerciseHome/index', { credentials: 'include' });
    const html = await r.text();
    if (/ExerciseLogin|用户登录|微信登录/.test(html) && !/learnPlan/.test(html)) {
      throw new Error('登录状态失效，请先重新登录平台');
    }
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const items = [...doc.querySelectorAll('li.learnPlan')].map((li) => ({
      id: (li.getAttribute('learnId') || '').trim(),
      pkg: (li.getAttribute('package_id') || '').trim(),
      name: (li.querySelector('span') || {}).textContent || '',
      pct: (li.querySelector('label') || {}).textContent || '',
    })).filter((x) => x.id);

    const pkgId = items.length ? items[0].pkg : '';
    S.pkgName = '';
    if (pkgId) {
      const info = await apiGet('/exercise/ExerciseCourse/GetPackageInfoById?packageId=' + encodeURIComponent(pkgId));
      S.pkgName = (info && info.Package_Name) || '';
    }
    S.plans = items;
    return items;
  }

  async function loadList(planId) {
    const j = await apiPost('/exercise/ExerciseCourse/GetLearnCourseList', {
      learnPlanId: planId, parentId: '', learnState: 2, top: 0, courseType: 0,
    });
    const arr = (j && j.Data && j.Data.data) || [];
    S.list = arr;
    return arr;
  }

  async function checkHourLimit(cwId, validType) {
    const j = await apiGet('/exercise/ExerciseCourse/CommonValidHourRestrict?learn_courseware_id=' + encodeURIComponent(cwId) + '&valid_type=' + (validType == null ? 0 : validType));
    return { ok: j && j.state === 1, msg: (j && j.msg) || '' };
  }

  async function addEvaluate(cw) {
    return apiPost('/exercise/ExerciseCourse/AddEvaluate', {
      user_id: userId(),
      courseware_id: cw.LearningPlan_Courseware_Id,
      evaluateNum: '5.00', course_num: 5, point_num: 5, demand_num: 5, teacher_num: 5,
    });
  }

  async function doHomework(cw) {
    const id = cw.LearningPlan_Courseware_Id;
    const bigs = await apiGet('/exercise/ExerciseExam/GetHomeWorkList?learn_courseware_id=' + encodeURIComponent(id));
    if (!Array.isArray(bigs) || !bigs.length) return { ok: false, reason: '无作业题' };
    const ua = [];
    bigs.forEach((big) => (big.questions || []).forEach((q) => {
      ua.push({ question_id: q.question_id, answer: q.answer, answer_result: q.answer, paper_big_id: big.question_type_id });
    }));
    if (!ua.length) return { ok: false, reason: '题目为空' };
    const miss = ua.filter((x) => !x.answer).length;
    if (miss) return { ok: false, reason: miss + ' 题没有标准答案' };
    await apiPost('/exercise/ExerciseExam/SaveExerciseInfo', { learn_courseware_id: id });
    const r = await apiPost('/exercise/ExerciseExam/SaveHomeWorkDetail', { learn_courseware_id: id, user: JSON.stringify(ua) });
    return { ok: r && r.state === 1, n: ua.length };
  }

  function userId() {
    const el = document.getElementById('user_id');
    if (el && el.value) return el.value;
    return S.uid || '';
  }

  /* ───────────────────────── 播放页 iframe 驱动 ───────────────────────── */
  function createFrame() {
    if (S.frame) { try { S.frame.remove(); } catch (e) {} }
    const f = document.createElement('iframe');
    f.id = 'hy-auto-frame';
    f.style.cssText = 'position:fixed;left:-10000px;top:0;width:1280px;height:820px;border:0;z-index:1;';
    document.body.appendChild(f);
    S.frame = f;
    return f;
  }

  function frameDoc() { try { return S.frame && S.frame.contentWindow && S.frame.contentWindow.document; } catch (e) { return null; } }
  function frameWin() { try { return S.frame && S.frame.contentWindow; } catch (e) { return null; } }
  function fval(id) { const d = frameDoc(); const e = d && d.getElementById(id); return e ? e.value : null; }

  async function openPlayer(cwId, timeoutMs) {
    const f = createFrame();
    const url = '/exercise/ExerciseCourse/BJYCoursePlay?courseware_id=' + encodeURIComponent(cwId);
    f.src = url;
    const t0 = Date.now();
    while (Date.now() - t0 < (timeoutMs || 25000)) {
      await sleep(600);
      const w = frameWin();
      if (!w || !w.document || w.document.readyState !== 'complete') continue;
      if (typeof w.SaveLearningTime === 'function' && frameDoc().getElementById('HdPlayLogId')) {
        await sleep(1200); // 让页面自己的 AddPlayTime / CoursePlaySaveRedis 落地
        try { if (w.bjyV && w.bjyV.pause) w.bjyV.pause(); } catch (e) {}
        return true;
      }
    }
    return false;
  }

  function readFrame() {
    const d = frameDoc();
    if (!d) return null;
    const g = (id) => { const e = d.getElementById(id); return e ? e.value : null; };
    return {
      logId: g('HdPlayLogId') || '',
      duration: Number(g('courseware_duration') || 0),
      playTime: Number(g('PlayTime') || 0),
      face: String(g('start_face_state')) === '1',
      learnState: g('learn_state'),
      signInCount: Number(g('signIn_count') || 0),
      userId: g('user_id') || '',
      titleId: g('title_id') || '',
      planId: g('learningplan_id') || '',
    };
  }

  async function promptFace(cw, st) {
    // 把人脸二维码摆到用户面前，等他扫
    S.faceWait = true;
    render();
    const layer = document.getElementById('hy-face-layer');
    const holder = document.getElementById('hy-face-slot');
    const f = S.frame;
    if (layer) layer.style.display = 'flex';
    if (f && holder) {
      f.style.cssText = 'position:relative;left:0;top:0;width:100%;height:min(62vh,640px);border:0;background:#fff;';
      holder.appendChild(f);
    }
    log('⚠ 《' + cw.Courseware_Name + '》需要人脸识别，请用手机 APP 扫码', 'warn');
    const t0 = Date.now();
    while (Date.now() - t0 < 6 * 60 * 1000) {
      if (!S.faceWait) break; // 用户点了跳过
      await sleep(1500);
      const cur = readFrame();
      if (cur && cur.logId) {
        log('✓ 人脸识别通过，继续学习', 'ok');
        break;
      }
    }
    S.faceWait = false;
    if (f) f.style.cssText = 'position:fixed;left:-10000px;top:0;width:1280px;height:820px;border:0;z-index:1;';
    if (holder) holder.innerHTML = '';
    if (layer) layer.style.display = 'none';
    const cur = readFrame();
    return !!(cur && cur.logId);
  }

  async function runCourseware(cw) {
    S.cur = cw;
    render();
    log('▶ 打开《' + cw.Courseware_Name + '》');

    const okOpen = await openPlayer(cw.LearningPlan_Courseware_Id);
    if (!okOpen) { log('✗ 播放页加载超时', 'err'); return { ok: false, reason: 'load' }; }

    let st = readFrame();
    if (!st) return { ok: false, reason: 'frame' };
    if (st.userId) S.uid = st.userId;

    if (!st.logId) {
      if (st.face) {
        const passed = await promptFace(cw, st);
        if (!passed) { log('⏭ 跳过《' + cw.Courseware_Name + '》（人脸未完成）', 'warn'); return { ok: false, reason: 'face' }; }
        st = readFrame();
      } else {
        await sleep(3000);
        st = readFrame();
      }
    }
    if (!st || !st.logId) { log('✗ 拿不到播放日志（playLogId）', 'err'); return { ok: false, reason: 'logid' }; }

    const lim = await checkHourLimit(cw.LearningPlan_Courseware_Id, 0);
    if (!lim.ok) { log('⛔ 平台学时限制：' + (lim.msg || '已达上限'), 'warn'); return { ok: false, reason: 'hour' }; }

    const dur = st.duration || Number(cw.duration) || 0;
    if (!dur) { log('✗ 时长未知', 'err'); return { ok: false, reason: 'dur' }; }

    let t = clamp(st.playTime || 0, 0, dur);
    if (t >= dur - 5) t = Math.max(0, dur - 60); // 快学完的，补最后一分钟
    const signPoint = Math.round(dur / (st.signInCount + 1) * Math.max(1, st.signInCount));
    let signed = false;

    log('  时长 ' + Math.round(dur / 60) + ' 分钟，从 ' + Math.round(t / 60) + ' 分钟处继续，倍速 ' + S.cfg.speed + 'x');

    const win = frameWin();
    while (t < dur - 5) {
      if (!S.running) break;
      while (S.paused && S.running) await sleep(1000);
      if (!S.running) break;

      const budgetLeft = S.cfg.dailyMin * 60 - S.todaySec;
      if (budgetLeft <= 0) { log('⏸ 今日上限已到（' + S.cfg.dailyMin + ' 视频分钟）', 'warn'); return { ok: false, reason: 'daily' }; }

      const tickMs = Math.round(S.cfg.tickSec * 1000 * rnd(0.82, 1.18));
      const t0 = Date.now();
      await sleep(tickMs);
      const realMs = Date.now() - t0; // 后台标签页会被节流，按真实经过时间换算
      if (!S.running || S.paused) continue;

      const step = Math.round((realMs / 1000) * S.cfg.speed * rnd(0.9, 1.1));
      const before = t;
      t = Math.min(dur, t + step);
      const used = t - before;
      if (used <= 0) continue;

      try { win.UpdatePlayTime(st.logId, Math.round(t), 0, Math.round(t)); } catch (e) { log('  上报异常：' + e.message, 'err'); }
      addDaily(used);

      if (S.cfg.autoSignIn && !signed && t >= signPoint) {
        signed = true;
        try {
          await apiPost('/exercise/ExerciseCourse/SaveCoursewareSignIn', {
            user_id: st.userId || userId(), learningplan_courseware_id: cw.LearningPlan_Courseware_Id, second: Math.round(t),
          });
          log('  ✓ 签到 @ ' + Math.round(t / 60) + ' 分');
        } catch (e) {}
      }
      S.cur.progress = t / dur;
      renderProgress();
    }

    if (!S.running) { log('⏹ 已停止'); return { ok: false, reason: 'stopped' }; }
    if (t < dur - 5) return { ok: false, reason: 'partial' };

    let done = false;
    try { done = !!win.SaveLearningTime(1, Math.round(dur), Math.round(dur)); } catch (e) { log('  完成失败：' + e.message, 'err'); }
    if (!done) {
      // 再补一次上报后重试
      try { win.UpdatePlayTime(st.logId, Math.round(dur), 0, Math.round(dur)); } catch (e) {}
      await sleep(1500);
      try { done = !!win.SaveLearningTime(1, Math.round(dur), Math.round(dur)); } catch (e) {}
    }
    if (!done) { log('✗ 《' + cw.Courseware_Name + '》完成失败（可能人脸/学时限制）', 'err'); return { ok: false, reason: 'save' }; }
    log('✓ 《' + cw.Courseware_Name + '》观看完成', 'ok');

    if (S.cfg.autoEval) {
      try {
        const r = await addEvaluate(cw);
        log('  ✓ 已评价' + (r && r.status === 1 ? '' : '（返回 ' + JSON.stringify(r) + '）'));
      } catch (e) {}
    }
    if (S.cfg.autoHomework) {
      try {
        const r = await doHomework(cw);
        if (r.ok) log('  ✓ 作业已交（' + r.n + ' 题，全对）', 'ok');
        else log('  · 作业跳过：' + r.reason, 'warn');
      } catch (e) { log('  · 作业异常：' + e.message, 'warn'); }
    }
    return { ok: true };
  }

  /* ───────────────────────── 主循环 ───────────────────────── */
  async function engine() {
    if (S.busy) return;
    S.busy = true;
    S.running = true;
    S.paused = false;
    S.runDone = 0;
    render();
    log('=== 开始（计划：' + planName() + '，今日已学 ' + fmtMin(S.todaySec) + ' 分钟）===');

    try {
      while (S.running) {
        if (!S.cfg.planId) { log('请先选择学习计划', 'err'); break; }

        let list;
        try { list = await loadList(S.cfg.planId); }
        catch (e) { log('拉取课件列表失败：' + e.message, 'err'); break; }

        const pending = list.filter((c) => Number(c.Learning_state) !== 1 && !(S.skip && S.skip[c.LearningPlan_Courseware_Id]));
        const doneN = list.length - list.filter((c) => Number(c.Learning_state) !== 1).length;
        log('进度：已完成 ' + doneN + '/' + list.length + ' 课件');
        if (!pending.length) {
          const left = list.filter((c) => Number(c.Learning_state) !== 1).length;
          if (left) log('剩下 ' + left + ' 个课件都需要人脸识别，先停下', 'warn');
          else log('🎉 该计划全部课件已完成', 'ok');
          break;
        }
        if (S.todaySec >= S.cfg.dailyMin * 60) { log('⏸ 今日上限已到（' + S.cfg.dailyMin + ' 视频分钟）', 'warn'); break; }
        if (S.runDone >= S.cfg.maxPerRun) { log('⏸ 本轮已学 ' + S.runDone + ' 个课件，按设置停下', 'warn'); break; }

        // 优先续学「观看中」，再学「未观看」
        pending.sort((a, b) => (Number(b.Learning_state) === 0 ? 1 : 0) - (Number(a.Learning_state) === 0 ? 1 : 0));
        const cw = pending[0];

        const r = await runCourseware(cw);
        if (r.ok) {
          S.runDone++;
          if (S.runDone < S.cfg.maxPerRun && S.running) {
            const brk = Math.round(rnd(S.cfg.breakMin, S.cfg.breakMax));
            const long = Math.random() < 0.12;
            const wait = long ? Math.round(rnd(180, 480)) : brk;
            log('☕ 休息 ' + wait + ' 秒' + (long ? '（模拟离开）' : ''));
            const t0 = Date.now();
            while (S.running && (Date.now() - t0) / 1000 < wait) await sleep(1000);
          }
        } else if (r.reason === 'face') {
          // 用户没扫，换下一个能学的
          S.skip = S.skip || {};
          S.skip[cw.LearningPlan_Courseware_Id] = true;
          await sleep(1500);
          continue;
        } else if (r.reason === 'daily' || r.reason === 'hour') {
          break;
        } else {
          await sleep(3000);
        }
      }
    } catch (e) {
      log('运行异常：' + e.message, 'err');
    } finally {
      S.busy = false;
      S.running = false;
      S.cur = null;
      if (S.frame) { try { S.frame.remove(); } catch (e) {} S.frame = null; }
      render();
      log('=== 结束（本轮完成 ' + S.runDone + ' 个，今日累计 ' + fmtMin(S.todaySec) + ' 视频分钟）===');
    }
  }

  /* ───────────────────────── 面板 UI ───────────────────────── */
  const CSS = `
#hy-auto-panel{position:fixed;top:80px;right:20px;width:360px;z-index:2147483000;background:#141821;color:#e6e9ef;border:1px solid #2a3140;border-radius:10px;font:13px/1.55 -apple-system,"Segoe UI","Microsoft YaHei",sans-serif;box-shadow:0 12px 32px rgba(0,0,0,.45);overflow:hidden}
#hy-auto-panel *{box-sizing:border-box}
#hy-auto-panel .hy-hd{display:flex;align-items:center;justify-content:space-between;padding:9px 12px;background:#1b2130;cursor:move;user-select:none}
#hy-auto-panel .hy-hd b{font-size:13px;font-weight:600;letter-spacing:.3px}
#hy-auto-panel .hy-hd .hy-dot{display:inline-block;width:7px;height:7px;border-radius:50%;background:#5a6377;margin-right:6px}
#hy-auto-panel .hy-hd .hy-dot.on{background:#3ecf8e;box-shadow:0 0 6px #3ecf8e}
#hy-auto-panel .hy-hd .hy-min{cursor:pointer;color:#8b94a7;padding:0 4px;font-size:15px;line-height:1}
#hy-auto-panel .hy-bd{padding:10px 12px 12px;max-height:70vh;overflow:auto}
#hy-auto-panel.hy-collapsed .hy-bd{display:none}
#hy-auto-panel .hy-row{display:flex;align-items:center;gap:6px;margin-bottom:8px}
#hy-auto-panel .hy-lbl{color:#8b94a7;font-size:12px;flex:none}
#hy-auto-panel select,#hy-auto-panel input[type=number]{background:#0e1219;color:#e6e9ef;border:1px solid #2a3140;border-radius:6px;padding:4px 6px;font-size:12px;outline:none}
#hy-auto-panel select{flex:1;min-width:0}
#hy-auto-panel input[type=number]{width:56px}
#hy-auto-panel .hy-pkg{font-size:11px;color:#6f7a90;margin-bottom:8px;word-break:break-all}
#hy-auto-panel .hy-bar{height:6px;background:#0e1219;border-radius:3px;overflow:hidden;margin:2px 0 8px}
#hy-auto-panel .hy-bar i{display:block;height:100%;background:linear-gradient(90deg,#2f7cff,#3ecf8e);width:0}
#hy-auto-panel .hy-stat{display:flex;justify-content:space-between;font-size:12px;color:#9aa4b8;margin-bottom:6px}
#hy-auto-panel .hy-btns{display:flex;gap:6px;margin:8px 0}
#hy-auto-panel button{flex:1;background:#2f7cff;color:#fff;border:0;border-radius:6px;padding:7px 0;font-size:12px;cursor:pointer}
#hy-auto-panel button.sec{background:#232a38;color:#c3cad8}
#hy-auto-panel button:disabled{opacity:.45;cursor:default}
#hy-auto-panel .hy-chk{display:flex;flex-wrap:wrap;gap:10px;font-size:12px;color:#9aa4b8;margin-bottom:6px}
#hy-auto-panel .hy-chk label{display:flex;align-items:center;gap:4px;cursor:pointer}
#hy-auto-panel .hy-log{height:150px;overflow:auto;background:#0b0f15;border:1px solid #202634;border-radius:6px;padding:6px;font:11px/1.6 Consolas,Menlo,monospace;color:#98a2b3}
#hy-auto-panel .hy-log .ok{color:#3ecf8e}
#hy-auto-panel .hy-log .warn{color:#f0b429}
#hy-auto-panel .hy-log .err{color:#ff6b6b}
#hy-auto-panel .hy-log div{white-space:pre-wrap;word-break:break-all}
#hy-face-layer{position:fixed;inset:0;background:rgba(6,9,14,.78);z-index:2147483001;display:none;align-items:center;justify-content:center}
#hy-face-layer .hy-face-box{width:1100px;max-width:94vw;max-height:92vh;overflow:auto;background:#141821;border:1px solid #2a3140;border-radius:12px;padding:14px;color:#e6e9ef;font:13px/1.6 -apple-system,"Segoe UI","Microsoft YaHei",sans-serif}
#hy-face-layer h3{margin:0 0 8px;font-size:15px}
#hy-face-layer p{margin:0 0 10px;color:#9aa4b8;font-size:12px}
#hy-face-layer .hy-face-btns{display:flex;gap:8px;justify-content:flex-end;margin-top:10px}
#hy-face-layer button{background:#2f7cff;color:#fff;border:0;border-radius:6px;padding:7px 16px;font-size:12px;cursor:pointer}
#hy-face-layer button.sec{background:#232a38;color:#c3cad8}
`;

  function planName() {
    const p = S.plans.find((x) => x.id === S.cfg.planId);
    return p ? p.name : '未选择';
  }

  function build() {
    const st = document.createElement('style');
    st.textContent = CSS;
    document.head.appendChild(st);

    const p = document.createElement('div');
    p.id = 'hy-auto-panel';
    p.innerHTML = `
      <div class="hy-hd" id="hy-drag">
        <b><span class="hy-dot" id="hy-dot"></span>华医自动学习</b>
        <span class="hy-min" id="hy-min">—</span>
      </div>
      <div class="hy-bd">
        <div class="hy-pkg" id="hy-pkg">正在读取培训包…</div>
        <div class="hy-row">
          <span class="hy-lbl">计划</span>
          <select id="hy-plan"></select>
        </div>
        <div class="hy-bar"><i id="hy-bar"></i></div>
        <div class="hy-stat"><span id="hy-stat1">已完成 0/0</span><span id="hy-stat2">今日 0/0 分钟</span></div>
        <div class="hy-row">
          <span class="hy-lbl">倍速</span>
          <select id="hy-speed">
            <option value="1">1x（最稳）</option>
            <option value="1.5">1.5x</option>
            <option value="2">2x（推荐）</option>
            <option value="3">3x</option>
            <option value="5">5x（快，风险高）</option>
          </select>
          <span class="hy-lbl">每日</span><input type="number" id="hy-daily" min="10" max="600" step="10"><span class="hy-lbl">分钟</span>
        </div>
        <div class="hy-row">
          <span class="hy-lbl">单轮</span><input type="number" id="hy-maxrun" min="1" max="50" step="1"><span class="hy-lbl">个课件</span>
          <span class="hy-lbl">间隔</span><input type="number" id="hy-brk" min="5" max="600" step="5"><span class="hy-lbl">秒起</span>
        </div>
        <div class="hy-chk">
          <label><input type="checkbox" id="hy-eval">自动评价</label>
          <label><input type="checkbox" id="hy-hw">自动答题</label>
          <label><input type="checkbox" id="hy-sign">自动签到</label>
        </div>
        <div class="hy-btns">
          <button id="hy-start">开始学习</button>
          <button id="hy-pause" class="sec">暂停</button>
          <button id="hy-refresh" class="sec">刷新</button>
        </div>
        <div class="hy-log" id="hy-log"></div>
      </div>`;
    document.body.appendChild(p);

    const layer = document.createElement('div');
    layer.id = 'hy-face-layer';
    layer.innerHTML = `
      <div class="hy-face-box">
        <h3>需要人脸识别</h3>
        <p>请用手机打开「华医网 / 掌上华医」APP → 首页右上角「扫一扫」，扫描下方二维码完成人脸识别。识别通过后脚本会自动继续，无需操作。</p>
        <div id="hy-face-slot"></div>
        <div class="hy-face-btns">
          <button class="sec" id="hy-face-skip">跳过这个课件</button>
        </div>
      </div>`;
    document.body.appendChild(layer);

    // 拖动
    const hd = p.querySelector('#hy-drag');
    let drag = null;
    hd.addEventListener('pointerdown', (e) => {
      drag = { x: e.clientX, y: e.clientY, l: p.offsetLeft, t: p.offsetTop };
      hd.setPointerCapture(e.pointerId);
    });
    hd.addEventListener('pointermove', (e) => {
      if (!drag) return;
      p.style.left = clamp(drag.l + e.clientX - drag.x, 0, innerWidth - 120) + 'px';
      p.style.top = clamp(drag.t + e.clientY - drag.y, 0, innerHeight - 60) + 'px';
      p.style.right = 'auto';
    });
    hd.addEventListener('pointerup', () => { drag = null; });

    p.querySelector('#hy-min').addEventListener('click', () => {
      p.classList.toggle('hy-collapsed');
      p.querySelector('#hy-min').textContent = p.classList.contains('hy-collapsed') ? '+' : '—';
    });

    p.querySelector('#hy-plan').addEventListener('change', (e) => {
      S.cfg.planId = e.target.value; saveCfg();
      log('切换计划：' + planName());
      refreshList();
    });
    const bindNum = (id, key) => p.querySelector(id).addEventListener('change', (e) => {
      S.cfg[key] = Number(e.target.value) || DEFAULTS[key]; saveCfg(); render();
    });
    bindNum('#hy-daily', 'dailyMin');
    bindNum('#hy-maxrun', 'maxPerRun');
    bindNum('#hy-brk', 'breakMin');
    p.querySelector('#hy-speed').addEventListener('change', (e) => { S.cfg.speed = Number(e.target.value); saveCfg(); });
    const bindChk = (id, key) => p.querySelector(id).addEventListener('change', (e) => { S.cfg[key] = e.target.checked; saveCfg(); });
    bindChk('#hy-eval', 'autoEval');
    bindChk('#hy-hw', 'autoHomework');
    bindChk('#hy-sign', 'autoSignIn');

    p.querySelector('#hy-start').addEventListener('click', () => {
      if (S.running) { log('已在运行中'); return; }
      S.skip = {};
      engine();
    });
    p.querySelector('#hy-pause').addEventListener('click', () => {
      if (!S.running) return;
      S.paused = !S.paused;
      p.querySelector('#hy-pause').textContent = S.paused ? '继续' : '暂停';
      log(S.paused ? '⏸ 已暂停（当前课件停在上报点）' : '▶ 继续');
      render();
    });
    p.querySelector('#hy-refresh').addEventListener('click', () => { refreshList(); });
    layer.querySelector('#hy-face-skip').addEventListener('click', () => { S.faceWait = false; });
  }

  function render() {
    const p = document.getElementById('hy-auto-panel');
    if (!p) return;
    const dot = p.querySelector('#hy-dot');
    dot.classList.toggle('on', !!S.running);
    p.querySelector('#hy-pkg').textContent = S.pkgName || '（未读取到培训包）';

    const sel = p.querySelector('#hy-plan');
    if (sel.options.length !== S.plans.length) {
      sel.innerHTML = S.plans.map((x) => `<option value="${x.id}">${x.name} ${x.pct}</option>`).join('');
    }
    if (S.cfg.planId) sel.value = S.cfg.planId;

    p.querySelector('#hy-speed').value = String(S.cfg.speed);
    p.querySelector('#hy-daily').value = S.cfg.dailyMin;
    p.querySelector('#hy-maxrun').value = S.cfg.maxPerRun;
    p.querySelector('#hy-brk').value = S.cfg.breakMin;
    p.querySelector('#hy-eval').checked = !!S.cfg.autoEval;
    p.querySelector('#hy-hw').checked = !!S.cfg.autoHomework;
    p.querySelector('#hy-sign').checked = !!S.cfg.autoSignIn;

    p.querySelector('#hy-start').disabled = !!S.running;
    p.querySelector('#hy-pause').disabled = !S.running;

    const total = S.list.length;
    const done = S.list.filter((c) => Number(c.Learning_state) === 1).length;
    p.querySelector('#hy-stat1').textContent = '已完成 ' + done + '/' + total;
    p.querySelector('#hy-stat2').textContent = '今日 ' + fmtMin(S.todaySec) + '/' + S.cfg.dailyMin + ' 分钟';
    p.querySelector('#hy-bar').style.width = total ? (done / total * 100).toFixed(1) + '%' : '0';
    renderProgress();
  }

  function renderProgress() {
    const p = document.getElementById('hy-auto-panel');
    if (!p) return;
    if (S.cur && S.cur.progress != null) {
      p.querySelector('#hy-stat1').textContent = '学习中：' + S.cur.Courseware_Name + ' ' + (S.cur.progress * 100).toFixed(0) + '%';
    }
    p.querySelector('#hy-stat2').textContent = '今日 ' + fmtMin(S.todaySec) + '/' + S.cfg.dailyMin + ' 分钟';
  }

  function renderLog() {
    const box = document.getElementById('hy-log');
    if (!box) return;
    box.innerHTML = S.logs.map((l) => `<div class="${l.k}">${l.t} ${l.m}</div>`).join('');
    box.scrollTop = box.scrollHeight;
  }

  async function refreshList() {
    if (!S.cfg.planId) return;
    try {
      const list = await loadList(S.cfg.planId);
      log('课件列表已刷新：' + list.length + ' 个');
      render();
    } catch (e) { log('刷新失败：' + e.message, 'err'); }
  }

  /* ───────────────────────── 启动 ───────────────────────── */
  async function boot() {
    loadDaily();
    build();
    render();
    log('助手已加载');
    try {
      const plans = await loadPlans();
      if (!plans.length) { log('没读到学习计划，请确认已登录并已报名培训', 'warn'); return; }
      if (!S.cfg.planId || !plans.some((x) => x.id === S.cfg.planId)) {
        const zh = plans.find((x) => x.name.indexOf('中医基础') >= 0) || plans[0];
        S.cfg.planId = zh.id;
        saveCfg();
      }
      render();
      log('培训包：' + (S.pkgName || '—'));
      log('已选计划：' + planName());
      await refreshList();
    } catch (e) {
      log('初始化失败：' + e.message, 'err');
    }
  }

  // 调试出口
  window.__hy = { S, apiPost, apiGet, loadList, loadPlans, engine, runCourseware, doHomework, addEvaluate };

  boot();
})();
