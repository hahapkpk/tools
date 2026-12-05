#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
华医网培训 · 自动学习（桌面版）

技术要点（全部实测）：
  · 平台 xxzpx.91huayi.com，jQuery + iframe，无签名，纯 cookie 会话
  · 学习计划列表在 /exercise/ExerciseHome/index 的服务端 HTML 里（li.learnPlan）
  · 课件列表 POST /exercise/ExerciseCourse/GetLearnCourseList
  · 播放页 /exercise/ExerciseCourse/BJYCoursePlay?courseware_id=<id>
      页面加载自己 POST AddPlayTime（写进 #HdPlayLogId）+ CoursePlaySaveRedis
      页面里的 SaveLearningTime(1, 时长, 时长) = 完成（内部打 AddCoursePlay）
      #start_face_state=1 表示这轮还没过人脸 → 必须先扫码，否则 AddCoursePlay 返回
      {"status":3,"errorCode":"1008"} 或 NRE
  · 进度 UpdatePlayTime(playLogId, playTime, 0, playTime)
  · 签到 SaveCoursewareSignIn / 评价 AddEvaluate
  · 作业 GetHomeWorkList 的每题 answer 字段就是标准答案 → 直接交满分
"""

import os
import sys
import json
import time
import random
import queue
import threading
import traceback
import datetime
import webbrowser

import tkinter as tk
from tkinter import ttk, messagebox

APP_NAME = '华医自动学习'
BASE = 'https://xxzpx.91huayi.com'
HOME = BASE + '/exercise/ExerciseHome/index'
PLAY = BASE + '/exercise/ExerciseCourse/BJYCoursePlay?courseware_id='

# 同一个 chrome profile 只能被一个实例占用：登录 / 刷新 / 刷课 必须排队
BROWSER_LOCK = threading.Lock()

DATA_DIR = os.path.join(os.environ.get('APPDATA') or os.path.expanduser('~'), 'HuayiAuto')
PROFILE_DIR = os.path.join(DATA_DIR, 'chrome-profile')
CFG_PATH = os.path.join(DATA_DIR, 'config.json')
DAILY_PATH = os.path.join(DATA_DIR, 'daily.json')
COOKIE_PATH = os.path.join(DATA_DIR, 'cookies.json')
LOG_PATH = os.path.join(DATA_DIR, 'run.log')

DEFAULTS = {
    'plan_id': '',
    'speed': 2,
    'tick_sec': 30,
    'daily_min': 90,
    'max_per_run': 6,
    'break_min': 30,
    'break_max': 150,
    'auto_eval': True,
    'auto_homework': True,
    'auto_signin': True,
    'skip_face': True,
    'headless': True,
}


# ────────────────────────────── 工具 ──────────────────────────────
def ensure_dir():
    os.makedirs(DATA_DIR, exist_ok=True)
    os.makedirs(PROFILE_DIR, exist_ok=True)


def load_json(path, default):
    try:
        with open(path, 'r', encoding='utf-8') as f:
            return json.load(f)
    except Exception:
        return dict(default) if isinstance(default, dict) else default


def save_json(path, data):
    try:
        with open(path, 'w', encoding='utf-8') as f:
            json.dump(data, f, ensure_ascii=False, indent=1)
    except Exception:
        pass


def today_key():
    return datetime.date.today().isoformat()


def load_daily():
    d = load_json(DAILY_PATH, {})
    return d.get('sec', 0) if d.get('date') == today_key() else 0


def save_daily(sec):
    save_json(DAILY_PATH, {'date': today_key(), 'sec': int(sec)})


# ────────────────────────────── 浏览器驱动 ──────────────────────────────
def make_driver(headless=True):
    from selenium import webdriver
    from selenium.webdriver.chrome.options import Options
    from selenium.webdriver.chrome.service import Service

    opts = Options()
    if headless:
        opts.add_argument('--headless=new')
        opts.add_argument('--disable-gpu')
        opts.add_argument('--mute-audio')
    opts.add_argument('--user-data-dir=' + PROFILE_DIR)
    opts.add_argument('--no-first-run')
    opts.add_argument('--no-default-browser-check')
    opts.add_argument('--disable-blink-features=AutomationControlled')
    opts.add_argument('--disable-popup-blocking')
    opts.add_argument('--window-size=1366,900')
    opts.add_argument('--lang=zh-CN')
    opts.add_experimental_option('excludeSwitches', ['enable-automation'])
    opts.add_experimental_option('useAutomationExtension', False)

    d = None
    last = None
    for attempt in range(2):
        try:
            d = webdriver.Chrome(options=opts)
            break
        except Exception as e:
            last = e
            time.sleep(2.5)
    if d is None:
        raise last
    d.set_page_load_timeout(45)
    try:
        d.execute_cdp_cmd('Page.addScriptToEvaluateOnNewDocument', {
            'source': "Object.defineProperty(navigator,'webdriver',{get:()=>undefined})"
        })
    except Exception:
        pass
    return d


JS_FETCH = """
const url = arguments[0], method = arguments[1] || 'GET', body = arguments[2] || null;
const cb = arguments[arguments.length - 1];
fetch(url, {
  method: method,
  credentials: 'include',
  headers: { 'X-Requested-With': 'XMLHttpRequest',
             'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
             'Accept': 'application/json, text/javascript, */*; q=0.01' },
  body: body
}).then(r => r.text()).then(t => cb(t)).catch(e => cb('__ERR__' + e.message));
"""


def js_fetch_raw(driver, url, method='GET', data=None):
    body = None
    if data:
        body = '&'.join('%s=%s' % (k, v) for k, v in data.items())
    return driver.execute_async_script(JS_FETCH, url, method, body) or ''


def js_fetch(driver, url, method='GET', data=None):
    raw = js_fetch_raw(driver, url, method, data)
    try:
        return json.loads(raw)
    except Exception:
        return {'__raw': raw[:200]}


def js_get(driver, expr):
    return driver.execute_script('return ' + expr)


def is_login_page(driver):
    u = (driver.current_url or '')
    return 'ExerciseLogin' in u or 'VerifySSOCode' in u


def dump_cookies(driver):
    """按 cookie 名去重，丢掉空值（同名不同域会互相覆盖，只留一条）"""
    try:
        ck = driver.get_cookies() or []
        best = {}
        for c in ck:
            dom = c.get('domain') or ''
            if '91huayi.com' not in dom:
                continue
            name = c.get('name')
            val = c.get('value') or ''
            if not name:
                continue
            if not val and name in best:
                continue
            best[name] = c
        out = [c for c in best.values() if (c.get('value') or '')]
        if out:
            save_json(COOKIE_PATH, out)
        return len(out)
    except Exception:
        return 0


def restore_cookies(driver):
    """把上次登录的 cookie 灌进新实例（会话 cookie 重启会丢，值本身还能用）"""
    ck = load_json(COOKIE_PATH, [])
    if not isinstance(ck, list) or not ck:
        return 0
    n = 0
    seen = set()
    for c in ck:
        name = c.get('name')
        val = c.get('value') or ''
        if not name or not val or name in seen:
            continue
        seen.add(name)
        item = {'name': name, 'value': val,
                'domain': c.get('domain') or 'xxzpx.91huayi.com', 'path': c.get('path') or '/'}
        if c.get('expiry'):
            item['expiry'] = int(c['expiry'])
        if c.get('httpOnly'):
            item['httpOnly'] = True
        if c.get('secure'):
            item['secure'] = True
        try:
            driver.add_cookie(item)
            n += 1
        except Exception:
            pass
    return n


# ────────────────────────────── 引擎 ──────────────────────────────
class Engine:
    def __init__(self, cfg, emit, on_state):
        self.cfg = dict(cfg)
        self.emit = emit          # emit(text, kind)
        self.on_state = on_state  # on_state(dict)
        self.driver = None
        self.stop_flag = False
        self.pause_flag = False
        self.daily_sec = load_daily()
        self.run_done = 0
        self.skipped_face = 0
        self.plans = []
        self.list = []
        self.skip_ids = set()
        self.pkg = ''

    # ---- 生命周期 ----
    def stop(self):
        self.stop_flag = True
        self.pause_flag = False

    def toggle_pause(self):
        self.pause_flag = not self.pause_flag
        return self.pause_flag

    def _sleep(self, sec):
        end = time.time() + sec
        while time.time() < end:
            if self.stop_flag:
                return False
            time.sleep(0.3)
        return True

    def _wait_unpause(self):
        while self.pause_flag and not self.stop_flag:
            time.sleep(0.4)

    def _state(self, **kw):
        try:
            self.on_state(kw)
        except Exception:
            pass

    # ---- 启动 ----
    def run(self):
        if not BROWSER_LOCK.acquire(timeout=90):
            self.emit('浏览器被占用（登录/刷新还没结束），请稍后再试', 'err')
            self._state(running=False, phase='idle', cur='')
            return
        try:
            self._run()
        except Exception as e:
            msg = str(e).split('\n')[0]
            self.emit('运行异常：%s' % msg[:160], 'err')
        finally:
            self._close()
            BROWSER_LOCK.release()
            self._state(running=False, phase='idle', cur='')
            self.emit('=== 结束（本轮完成 %d 个，跳过需人脸 %d 个，今日累计 %.1f 分钟）==='
                      % (self.run_done, self.skipped_face, self.daily_sec / 60), 'ok')

    def _close(self):
        if self.driver:
            try:
                self.driver.quit()
            except Exception:
                pass
            self.driver = None

    def _ensure_login(self):
        """登录状态检查；失败就用保存的 cookie 恢复；再失败就打开窗口让用户登录"""
        self.driver.get(HOME)
        time.sleep(1.5)
        if not is_login_page(self.driver):
            dump_cookies(self.driver)
            return True

        # 先停在一个同域静态文件上再加 cookie：登录页的 SSO 脚本会覆盖会话 cookie
        try:
            self.driver.get(BASE + '/areas/exercise/images/bx.png')
            time.sleep(0.4)
        except Exception:
            pass
        n = restore_cookies(self.driver)
        if n:
            self.driver.get(HOME)
            time.sleep(2.5)
            if not is_login_page(self.driver):
                dump_cookies(self.driver)
                self.emit('已用上次保存的登录状态恢复会话（%d 条 cookie）' % n, 'ok')
                return True
        # 需要人工登录：无头就换成可见窗口
        if self.headless:
            self._close()
            self.headless = False
            self.emit('登录已失效，打开浏览器窗口…')
            self.driver = make_driver(headless=False)
            self.driver.get(HOME)
            time.sleep(1.5)
            if not is_login_page(self.driver):
                dump_cookies(self.driver)
                return True

        self.emit('请在弹出的浏览器窗口里完成登录（微信/短信/密码都行），登录后会自动继续…', 'warn')
        self._state(phase='need_login')
        t0 = time.time()
        while time.time() - t0 < 600:
            if self.stop_flag:
                return False
            time.sleep(1.5)
            try:
                url = self.driver.current_url or ''
                if (not is_login_page(self.driver)) and ('ExerciseHome' in url or 'ExerciseCourse' in url):
                    dump_cookies(self.driver)
                    self.emit('✓ 登录成功，继续', 'ok')
                    return True
            except Exception:
                pass
        self.emit('登录超时，请重试', 'err')
        return False

    def _run(self):
        # 不跳过人脸 → 必须看得见浏览器，用户才能扫码
        self.headless = bool(self.cfg.get('headless')) and bool(self.cfg.get('skip_face'))

        self._state(phase='boot')
        self.emit('启动浏览器（%s）…' % ('无头后台' if self.headless else '可见窗口'))
        self.driver = make_driver(headless=self.headless)

        if not self._ensure_login():
            if self.headless:
                self._close()
            return

        self.emit('登录状态正常', 'ok')
        self._load_plans()
        if not self.plans:
            self.emit('没读到学习计划（可能未报名）', 'err')
            return

        plan_id = self.cfg.get('plan_id') or self.plans[0]['id']
        self.cfg['plan_id'] = plan_id
        name = next((p['name'] for p in self.plans if p['id'] == plan_id), plan_id)
        self.emit('培训包：%s' % (self.pkg or '—'))
        self.emit('学习计划：%s' % name)

        while not self.stop_flag:
            self._wait_unpause()
            if self.stop_flag:
                break

            self._load_list(plan_id)
            if not self.list:
                self.emit('课件列表为空', 'err')
                break

            done = [c for c in self.list if int(c.get('Learning_state', -1)) == 1]
            pending = [c for c in self.list
                       if int(c.get('Learning_state', -1)) != 1
                       and c['LearningPlan_Courseware_Id'] not in self.skip_ids]
            self._state(done=len(done), total=len(self.list))

            if not pending:
                left = len([c for c in self.list if int(c.get('Learning_state', -1)) != 1])
                if left and self.skipped_face:
                    self.emit('剩下 %d 个课件都需要人脸识别：取消勾选「不扫码」，扫一次码即可解锁后续'
                              % left, 'warn')
                else:
                    self.emit('🎉 该计划全部课件已完成', 'ok')
                break
            if self.daily_sec >= self.cfg['daily_min'] * 60:
                self.emit('⏸ 今日上限已到（%d 视频分钟）' % self.cfg['daily_min'], 'warn')
                break
            if self.run_done >= self.cfg['max_per_run']:
                self.emit('⏸ 本轮已学 %d 个课件，按设置停下' % self.run_done, 'warn')
                break

            # 先续学「观看中」，再学「未观看」
            pending.sort(key=lambda c: 0 if int(c.get('Learning_state', -1)) == 0 else 1)
            cw = pending[0]

            ok, reason = self._do_courseware(cw)

            if ok:
                self.run_done += 1
                self._state(run_done=self.run_done)
                if self.run_done < self.cfg['max_per_run'] and not self.stop_flag:
                    wait = random.randint(int(self.cfg['break_min']), int(self.cfg['break_max']))
                    if random.random() < 0.12:
                        wait = random.randint(180, 480)
                        self.emit('☕ 长休息 %d 秒（模拟离开）' % wait)
                    else:
                        self.emit('☕ 休息 %d 秒' % wait)
                    self._sleep(wait)
            elif reason == 'face':
                self.skipped_face += 1
                self.skip_ids.add(cw['LearningPlan_Courseware_Id'])
                if not self._sleep(1):
                    break
            elif reason in ('daily', 'hour'):
                break
            elif reason == 'stopped':
                break
            else:
                if not self._sleep(3):
                    break

    # ---- 数据 ----
    def _load_plans(self):
        import re
        text = js_fetch_raw(self.driver, '/exercise/ExerciseHome/index')
        items = re.findall(
            r'<li class="learnPlan"[^>]*learnId="([^"]+)"[^>]*package_id="([^"]+)"[^>]*><span>([^<]*)</span><label>([^<]*)</label>',
            text)
        self.plans = [{'id': a, 'pkg': b, 'name': c, 'pct': d} for a, b, c, d in items]
        if self.plans:
            pkg = self.plans[0]['pkg']
            info = js_fetch(self.driver, '/exercise/ExerciseCourse/GetPackageInfoById?packageId=' + pkg)
            self.pkg = (info or {}).get('Package_Name', '') if isinstance(info, dict) else ''

    def _load_list(self, plan_id):
        j = js_fetch(self.driver, '/exercise/ExerciseCourse/GetLearnCourseList', 'POST', {
            'learnPlanId': plan_id, 'parentId': '', 'learnState': 2, 'top': 0, 'courseType': 0})
        self.list = ((j or {}).get('Data') or {}).get('data') or []

    # ---- 单个课件 ----
    def _do_courseware(self, cw):
        cid = cw['LearningPlan_Courseware_Id']
        name = cw.get('Courseware_Name', '')
        self._state(phase='open', cur=name)
        self.emit('▶ 打开《%s》' % name)

        try:
            self.driver.get(PLAY + cid)
        except Exception as e:
            self.emit('  页面加载异常：%s' % e, 'err')
            return False, 'load'
        time.sleep(2.2)

        info = self._page_info()
        if info is None:
            self.emit('  播放页没读到状态', 'err')
            return False, 'load'

        dur = int(info.get('dur') or 0) or int(cw.get('duration') or 0)
        face = info.get('face') == '1'
        logid = info.get('logid') or ''

        if face and not logid:
            if self.cfg.get('skip_face'):
                self.emit('  ⏭ 需要人脸识别，按设置跳过', 'warn')
                return False, 'face'
            if not self._wait_face_scan(name):
                self.emit('  ⏭ 人脸未完成，跳过', 'warn')
                return False, 'face'
            info = self._page_info()
            dur = int(info.get('dur') or dur)
            logid = info.get('logid') or ''

        if not logid:
            time.sleep(2.5)
            info = self._page_info()
            logid = (info or {}).get('logid') or ''
        if not logid:
            self.emit('  拿不到播放日志 playLogId', 'err')
            return False, 'logid'
        if not dur:
            self.emit('  时长未知', 'err')
            return False, 'dur'

        # 学时限制
        lim = js_fetch(self.driver, '/exercise/ExerciseCourse/CommonValidHourRestrict'
                       '?learn_courseware_id=%s&valid_type=0' % cid)
        if isinstance(lim, dict) and lim.get('state') != 1:
            self.emit('  ⛔ 平台学时限制：%s' % (lim.get('msg') or '已达上限'), 'warn')
            return False, 'hour'

        play = int(info.get('playTime') or 0)
        if play >= dur - 5:
            play = max(0, dur - 60)
        sign_cnt = int(info.get('signin') or 0) or 1
        sign_point = int(dur / (sign_cnt + 1) * sign_cnt) if sign_cnt else dur
        signed = False

        self.emit('  时长 %.0f 分钟，从 %.0f 分钟继续，倍速 %sx'
                  % (dur / 60, play / 60, self.cfg['speed']))

        t = play
        while t < dur - 5:
            if self.stop_flag:
                return False, 'stopped'
            self._wait_unpause()
            if self.stop_flag:
                return False, 'stopped'
            if self.daily_sec >= self.cfg['daily_min'] * 60:
                self.emit('⏸ 今日上限已到', 'warn')
                return False, 'daily'

            tick = self.cfg['tick_sec'] * random.uniform(0.82, 1.18)
            t0 = time.time()
            if not self._sleep(tick):
                return False, 'stopped'
            real = time.time() - t0

            step = max(1, int(real * self.cfg['speed'] * random.uniform(0.9, 1.1)))
            before = t
            t = min(dur, t + step)
            used = t - before
            if used <= 0:
                continue

            try:
                self.driver.execute_script(
                    'UpdatePlayTime(arguments[0], arguments[1], 0, arguments[1]);',
                    logid, int(t))
            except Exception as e:
                self.emit('  上报异常：%s' % e, 'err')

            self.daily_sec += used
            save_daily(self.daily_sec)

            if self.cfg.get('auto_signin') and not signed and t >= sign_point:
                signed = True
                try:
                    r = js_fetch(self.driver, '/exercise/ExerciseCourse/SaveCoursewareSignIn', 'POST', {
                        'user_id': info.get('uid') or '', 'learningplan_courseware_id': cid,
                        'second': int(t)})
                    self.emit('  ✓ 签到 @ %.0f 分' % (t / 60))
                except Exception:
                    pass

            self._state(progress=t / dur, cur=name,
                        daily=self.daily_sec / 60)

        if self.stop_flag:
            return False, 'stopped'

        done = False
        try:
            done = bool(self.driver.execute_script(
                'return SaveLearningTime(1, arguments[0], arguments[0]);', int(dur)))
        except Exception as e:
            self.emit('  完成调用异常：%s' % e, 'err')
        if not done:
            try:
                self.driver.execute_script('UpdatePlayTime(arguments[0], arguments[1], 0, arguments[1]);',
                                           logid, int(dur))
                time.sleep(1.2)
                done = bool(self.driver.execute_script(
                    'return SaveLearningTime(1, arguments[0], arguments[0]);', int(dur)))
            except Exception:
                pass
        if not done:
            self.emit('  ✗ 完成失败（可能人脸已过期/学时限制）', 'err')
            return False, 'save'

        self.emit('  ✓ 观看完成', 'ok')

        if self.cfg.get('auto_eval'):
            try:
                r = js_fetch(self.driver, '/exercise/ExerciseCourse/AddEvaluate', 'POST', {
                    'user_id': info.get('uid') or '', 'courseware_id': cid,
                    'evaluateNum': '5.00', 'course_num': 5, 'point_num': 5,
                    'demand_num': 5, 'teacher_num': 5})
                self.emit('  ✓ 已评价')
            except Exception:
                pass

        if self.cfg.get('auto_homework'):
            ok, msg = self._do_homework(cid)
            self.emit(('  ✓ ' if ok else '  · ') + msg, 'ok' if ok else 'warn')

        return True, ''

    def _page_info(self):
        try:
            raw = self.driver.execute_script("""
              const g = id => { const e = document.getElementById(id); return e ? e.value : null; };
              return JSON.stringify({
                face: g('start_face_state'), dur: g('courseware_duration'), pt: g('PlayTime'),
                logid: g('HdPlayLogId'), signin: g('signIn_count'), uid: g('user_id'),
                plan: g('learningplan_id'), state: g('learn_state'),
                canSave: typeof SaveLearningTime
              });
            """)
            return json.loads(raw) if raw else None
        except Exception:
            return None

    def _wait_face_scan(self, name):
        self.emit('  ⚠ 需要人脸识别：请在弹出的浏览器里用手机 APP 扫码（最多等 6 分钟）', 'warn')
        self._state(phase='face', cur=name)
        try:
            self.driver.maximize_window()
            self.driver.switch_to.window(self.driver.current_window_handle)
            self.driver.execute_script('window.focus();')
        except Exception:
            pass
        t0 = time.time()
        while time.time() - t0 < 360:
            if self.stop_flag:
                return False
            time.sleep(2)
            info = self._page_info()
            if info and info.get('logid'):
                self.emit('  ✓ 人脸识别通过', 'ok')
                return True
        return False

    def _do_homework(self, cid):
        bigs = js_fetch(self.driver, '/exercise/ExerciseExam/GetHomeWorkList?learn_courseware_id=' + cid)
        if not isinstance(bigs, list) or not bigs:
            return False, '作业：无题目'
        ua = []
        for big in bigs:
            for q in (big.get('questions') or []):
                ans = q.get('answer')
                ua.append({'question_id': q.get('question_id'), 'answer': ans,
                           'answer_result': ans, 'paper_big_id': big.get('question_type_id')})
        if not ua:
            return False, '作业：题目为空'
        miss = len([x for x in ua if not x.get('answer')])
        if miss:
            return False, '作业：%d 题无标准答案' % miss
        js_fetch(self.driver, '/exercise/ExerciseExam/SaveExerciseInfo', 'POST',
                 {'learn_courseware_id': cid})
        r = js_fetch(self.driver, '/exercise/ExerciseExam/SaveHomeWorkDetail', 'POST',
                     {'learn_courseware_id': cid,
                      'user': json.dumps(ua, ensure_ascii=False)})
        ok = isinstance(r, dict) and r.get('state') == 1
        return ok, ('作业已交（%d 题，全对）' % len(ua)) if ok else ('作业提交返回 %s' % r)


# ────────────────────────────── 登录助手 ──────────────────────────────
def do_login(emit, done_cb):
    def worker():
        d = None
        if not BROWSER_LOCK.acquire(timeout=60):
            emit('浏览器正忙，请稍后再登录', 'warn')
            done_cb()
            return
        try:
            emit('打开浏览器，请在窗口里完成登录（微信/短信/密码都行）…')
            d = make_driver(headless=False)
            d.get(HOME)
            t0 = time.time()
            good = 0
            while time.time() - t0 < 420:
                time.sleep(1.5)
                try:
                    url = d.current_url or ''
                    if (not is_login_page(d)) and ('ExerciseHome' in url or 'ExerciseCourse' in url):
                        good += 1
                        if good >= 2:
                            n = dump_cookies(d)
                            emit('✓ 登录成功，已保存 %d 条 cookie（下次可免登录）' % n, 'ok')
                            break
                    else:
                        good = 0
                except Exception:
                    pass
                el = int(time.time() - t0)
                if el and el % 20 < 2:
                    emit('等待登录…（%d 秒）' % el)
            else:
                emit('登录超时，请重试', 'err')
        except Exception as e:
            emit('登录失败：%s' % str(e).split('\n')[0][:120], 'err')
        finally:
            if d:
                try:
                    d.quit()
                except Exception:
                    pass
            BROWSER_LOCK.release()
            done_cb()

    threading.Thread(target=worker, daemon=True).start()


# ────────────────────────────── GUI ──────────────────────────────
class App:
    def __init__(self, root):
        self.root = root
        self.q = queue.Queue()
        self.engine = None
        self.worker = None
        self.cfg = load_json(CFG_PATH, DEFAULTS)
        for k, v in DEFAULTS.items():
            self.cfg.setdefault(k, v)
        self.daily_sec = load_daily()
        self.plans = []
        self.done = 0
        self.total = 0

        root.title('%s v1.0' % APP_NAME)
        root.geometry('760x640')
        root.minsize(700, 560)
        self._style()
        self._build()
        self._tick()

    def _style(self):
        s = ttk.Style()
        for theme in ('vista', 'winnative', 'clam'):
            try:
                s.theme_use(theme)
                break
            except Exception:
                continue
        s.configure('.', font=('Microsoft YaHei UI', 9))
        s.configure('TFrame', background='#f4f5f7')
        s.configure('Card.TFrame', background='#ffffff')
        s.configure('TLabel', background='#f4f5f7', foreground='#20242c')
        s.configure('Card.TLabel', background='#ffffff', foreground='#20242c')
        s.configure('Muted.TLabel', background='#ffffff', foreground='#6b7484', font=('Microsoft YaHei UI', 9))
        s.configure('Title.TLabel', background='#ffffff', foreground='#111318',
                    font=('Microsoft YaHei UI', 12, 'bold'))
        s.configure('TButton', padding=(10, 5))
        s.configure('TLabelframe', background='#ffffff')
        s.configure('TLabelframe.Label', background='#ffffff', foreground='#6b7484')
        s.configure('TCheckbutton', background='#ffffff', foreground='#20242c')
        s.configure('Card.TCheckbutton', background='#ffffff', foreground='#20242c')

    def _build(self):
        root = self.root
        root.configure(bg='#f4f5f7')

        # 顶部
        top = ttk.Frame(root, style='Card.TFrame', padding=(16, 12))
        top.pack(fill='x', padx=12, pady=(12, 6))
        ttk.Label(top, text='华医网培训 · 自动学习', style='Title.TLabel').pack(anchor='w')
        self.lbl_pkg = ttk.Label(top, text='培训包：未读取（点「刷新」）', style='Muted.TLabel')
        self.lbl_pkg.pack(anchor='w', pady=(4, 0))

        row = ttk.Frame(top, style='Card.TFrame')
        row.pack(fill='x', pady=(10, 0))
        ttk.Label(row, text='学习计划', style='Card.TLabel').pack(side='left')
        self.var_plan = tk.StringVar()
        self.cb_plan = ttk.Combobox(row, textvariable=self.var_plan, state='readonly', width=30)
        self.cb_plan.pack(side='left', padx=(8, 12))
        self.cb_plan.bind('<<ComboboxSelected>>', self._on_plan)
        self.lbl_prog = ttk.Label(row, text='已完成 0/0', style='Muted.TLabel')
        self.lbl_prog.pack(side='left')

        self.pb = ttk.Progressbar(top, mode='determinate', maximum=100)
        self.pb.pack(fill='x', pady=(8, 2))
        self.lbl_cur = ttk.Label(top, text='就绪', style='Muted.TLabel')
        self.lbl_cur.pack(anchor='w')

        # 参数
        box = ttk.LabelFrame(root, text=' 参数 ', padding=(14, 10))
        box.pack(fill='x', padx=12, pady=6)

        def num(parent, label, var, width=6, r=0, c=0):
            ttk.Label(parent, text=label).grid(row=r, column=c, sticky='e', padx=(0, 4), pady=4)
            e = ttk.Spinbox(parent, from_=0, to=9999, textvariable=var, width=width)
            e.grid(row=r, column=c + 1, sticky='w', padx=(0, 14), pady=4)
            return e

        self.var_speed = tk.StringVar(value=str(self.cfg['speed']))
        self.var_daily = tk.IntVar(value=int(self.cfg['daily_min']))
        self.var_maxrun = tk.IntVar(value=int(self.cfg['max_per_run']))
        self.var_tick = tk.IntVar(value=int(self.cfg['tick_sec']))
        self.var_bmin = tk.IntVar(value=int(self.cfg['break_min']))
        self.var_bmax = tk.IntVar(value=int(self.cfg['break_max']))

        ttk.Label(box, text='倍速').grid(row=0, column=0, sticky='e', padx=(0, 4))
        cb = ttk.Combobox(box, textvariable=self.var_speed, state='readonly', width=5,
                          values=['1', '1.5', '2', '3', '5'])
        cb.grid(row=0, column=1, sticky='w', padx=(0, 14))
        num(box, '每日上限(视频分钟)', self.var_daily, 6, 0, 2)
        num(box, '单轮课件数', self.var_maxrun, 5, 0, 4)

        num(box, '上报间隔(秒)', self.var_tick, 5, 1, 0)
        ttk.Label(box, text='课件间隔(秒)').grid(row=1, column=2, sticky='e', padx=(0, 4))
        fr = ttk.Frame(box)
        fr.grid(row=1, column=3, sticky='w')
        ttk.Spinbox(fr, from_=5, to=600, textvariable=self.var_bmin, width=5).pack(side='left')
        ttk.Label(fr, text=' ~ ').pack(side='left')
        ttk.Spinbox(fr, from_=5, to=900, textvariable=self.var_bmax, width=5).pack(side='left')

        chk = ttk.Frame(box)
        chk.grid(row=2, column=0, columnspan=6, sticky='w', pady=(8, 0))
        self.var_eval = tk.BooleanVar(value=bool(self.cfg['auto_eval']))
        self.var_hw = tk.BooleanVar(value=bool(self.cfg['auto_homework']))
        self.var_sign = tk.BooleanVar(value=bool(self.cfg['auto_signin']))
        ttk.Checkbutton(chk, text='自动评价', variable=self.var_eval).pack(side='left', padx=(0, 14))
        ttk.Checkbutton(chk, text='自动答题', variable=self.var_hw).pack(side='left', padx=(0, 14))
        ttk.Checkbutton(chk, text='自动签到', variable=self.var_sign).pack(side='left')

        chk2 = ttk.Frame(box)
        chk2.grid(row=3, column=0, columnspan=6, sticky='w', pady=(6, 0))
        self.var_skip = tk.BooleanVar(value=bool(self.cfg['skip_face']))
        ttk.Checkbutton(chk2, text='不扫码：遇到人脸识别直接跳过，换下一个能学的',
                        variable=self.var_skip, command=self._on_skip).pack(side='left')
        self.var_headless = tk.BooleanVar(value=bool(self.cfg['headless']))
        ttk.Checkbutton(chk2, text='无头模式（后台运行，不弹浏览器）',
                        variable=self.var_headless).pack(side='left', padx=(16, 0))

        # 按钮
        bar = ttk.Frame(root, style='Card.TFrame', padding=(14, 10))
        bar.pack(fill='x', padx=12, pady=6)
        self.btn_login = ttk.Button(bar, text='登录 / 切换账号', command=self._login)
        self.btn_login.pack(side='left')
        self.btn_refresh = ttk.Button(bar, text='刷新列表', command=self._refresh)
        self.btn_refresh.pack(side='left', padx=8)
        self.btn_start = tk.Button(bar, text='开始学习', command=self._start,
                                   bg='#2f7cff', fg='#ffffff', activebackground='#1f6bee',
                                   activeforeground='#ffffff', relief='flat', bd=0,
                                   font=('Microsoft YaHei UI', 9, 'bold'),
                                   padx=16, pady=5, cursor='hand2')
        self.btn_start.pack(side='left', padx=(8, 0))
        self.btn_pause = ttk.Button(bar, text='暂停', command=self._pause, state='disabled')
        self.btn_pause.pack(side='left', padx=8)
        self.btn_stop = ttk.Button(bar, text='停止', command=self._stop, state='disabled')
        self.btn_stop.pack(side='left')

        # 日志
        logbox = ttk.LabelFrame(root, text=' 日志 ', padding=(10, 8))
        logbox.pack(fill='both', expand=True, padx=12, pady=(6, 12))
        self.txt = tk.Text(logbox, height=14, bg='#0f1218', fg='#c8d0dc', insertbackground='#c8d0dc',
                           font=('Consolas', 9), relief='flat', wrap='word', state='disabled')
        sb = ttk.Scrollbar(logbox, command=self.txt.yview)
        self.txt.configure(yscrollcommand=sb.set)
        sb.pack(side='right', fill='y')
        self.txt.pack(fill='both', expand=True)
        self.txt.tag_configure('ok', foreground='#4ade80')
        self.txt.tag_configure('warn', foreground='#fbbf24')
        self.txt.tag_configure('err', foreground='#f87171')
        self.txt.tag_configure('dim', foreground='#7c8798')

        self.status = ttk.Label(root, text='就绪', style='Muted.TLabel', anchor='w')
        self.status.pack(fill='x', padx=14, pady=(0, 8))

        self._log('助手已启动。先点「登录」，再点「刷新列表」，然后「开始学习」。', 'dim')
        self._log('数据目录：%s' % DATA_DIR, 'dim')
        self.status.configure(text='今日已学 %.1f 分钟' % (self.daily_sec / 60))
        if os.path.exists(COOKIE_PATH):
            self.root.after(600, self._refresh)

    # ---- 交互 ----
    def _on_skip(self):
        # 不跳过人脸 → 必须看得见浏览器才能扫码
        if not self.var_skip.get():
            self.var_headless.set(False)

    def _on_plan(self, _=None):
        idx = self.cb_plan.current()
        if 0 <= idx < len(self.plans):
            self.cfg['plan_id'] = self.plans[idx]['id']
            self._save_cfg()

    def _save_cfg(self):
        self.cfg.update({
            'speed': float(self.var_speed.get() or 2),
            'daily_min': int(self.var_daily.get() or 90),
            'max_per_run': int(self.var_maxrun.get() or 6),
            'tick_sec': int(self.var_tick.get() or 30),
            'break_min': int(self.var_bmin.get() or 30),
            'break_max': int(self.var_bmax.get() or 150),
            'auto_eval': bool(self.var_eval.get()),
            'auto_homework': bool(self.var_hw.get()),
            'auto_signin': bool(self.var_sign.get()),
            'skip_face': bool(self.var_skip.get()),
            'headless': bool(self.var_headless.get()),
        })
        save_json(CFG_PATH, self.cfg)

    def _login(self):
        self.btn_login.configure(state='disabled')
        do_login(self._log, lambda: self.root.after(0, lambda: self.btn_login.configure(state='normal')))

    def _refresh(self):
        self._save_cfg()
        self._log('读取培训包与课件列表…')
        threading.Thread(target=self._refresh_worker, daemon=True).start()

    def _refresh_worker(self):
        d = None
        if not BROWSER_LOCK.acquire(timeout=60):
            self._log('浏览器正忙，请稍后刷新', 'warn')
            return
        try:
            d = make_driver(headless=True)
            d.get(HOME)
            time.sleep(1.5)
            if is_login_page(d):
                try:
                    d.get(BASE + '/areas/exercise/images/bx.png')
                    time.sleep(0.4)
                except Exception:
                    pass
                restore_cookies(d)
                d.get(HOME)
                time.sleep(1.5)
            if is_login_page(d):
                self._log('未登录，请先点「登录」', 'err')
                return
            dump_cookies(d)
            import re
            raw = d.execute_async_script(JS_FETCH, '/exercise/ExerciseHome/index', 'GET', None)
            items = re.findall(
                r'<li class="learnPlan"[^>]*learnId="([^"]+)"[^>]*package_id="([^"]+)"[^>]*><span>([^<]*)</span><label>([^<]*)</label>',
                raw or '')
            plans = [{'id': a, 'pkg': b, 'name': c, 'pct': e} for a, b, c, e in items]
            pkg = ''
            if plans:
                info = js_fetch(d, '/exercise/ExerciseCourse/GetPackageInfoById?packageId=' + plans[0]['pkg'])
                pkg = (info or {}).get('Package_Name', '') if isinstance(info, dict) else ''
            self.plans = plans
            self.root.after(0, lambda: self._apply_plans(plans, pkg))
            if plans:
                self._refresh_list(d, self.cfg.get('plan_id') or plans[0]['id'])
        except Exception as e:
            self._log('刷新失败：%s' % str(e).split('\n')[0][:120], 'err')
        finally:
            if d:
                try:
                    d.quit()
                except Exception:
                    pass
            BROWSER_LOCK.release()

    def _refresh_list(self, d, plan_id):
        j = js_fetch(d, '/exercise/ExerciseCourse/GetLearnCourseList', 'POST', {
            'learnPlanId': plan_id, 'parentId': '', 'learnState': 2, 'top': 0, 'courseType': 0})
        arr = ((j or {}).get('Data') or {}).get('data') or []
        done = len([c for c in arr if int(c.get('Learning_state', -1)) == 1])
        self.root.after(0, lambda: self._apply_list(arr, done))

    def _apply_plans(self, plans, pkg):
        self.plans = plans
        self.lbl_pkg.configure(text='培训包：%s' % (pkg or '未读取'))
        self.cb_plan['values'] = ['%s  %s' % (p['name'], p['pct']) for p in plans]
        idx = 0
        for i, p in enumerate(plans):
            if p['id'] == self.cfg.get('plan_id'):
                idx = i
                break
        if plans:
            self.cb_plan.current(idx)
            self.cfg['plan_id'] = plans[idx]['id']
            self._save_cfg()
        self._log('已读取 %d 个学习计划' % len(plans), 'ok')

    def _apply_list(self, arr, done):
        self.total = len(arr)
        self.done = done
        self.lbl_prog.configure(text='已完成 %d/%d' % (done, self.total))
        self.pb['value'] = (done / self.total * 100) if self.total else 0
        self._log('课件列表：%d 个，已完成 %d 个' % (self.total, done), 'ok')

    def _start(self):
        if self.worker and self.worker.is_alive():
            return
        self._save_cfg()
        if not self.cfg.get('plan_id'):
            messagebox.showwarning(APP_NAME, '请先「刷新列表」并选择学习计划')
            return
        self.engine = Engine(self.cfg, self._log, self._on_state)
        self.btn_start.configure(state='disabled')
        self.btn_stop.configure(state='normal')
        self.btn_pause.configure(state='normal', text='暂停')
        self.btn_login.configure(state='disabled')
        self.btn_refresh.configure(state='disabled')
        self.worker = threading.Thread(target=self._engine_thread, daemon=True)
        self.worker.start()

    def _engine_thread(self):
        try:
            self.engine.run()
        finally:
            self.root.after(0, self._on_finish)

    def _on_finish(self):
        self.btn_start.configure(state='normal')
        self.btn_stop.configure(state='disabled')
        self.btn_pause.configure(state='disabled', text='暂停')
        self.btn_login.configure(state='normal')
        self.btn_refresh.configure(state='normal')
        self.status.configure(text='已结束')
        if self.engine:
            self._log('本轮完成 %d 个，跳过需人脸 %d 个' % (self.engine.run_done, self.engine.skipped_face), 'ok')
            if self.engine.skipped_face and self.engine.run_done == 0:
                self._log('提示：取消勾选「不扫码」再点开始，扫一次码就能连续学下去', 'warn')

    def _pause(self):
        if not self.engine:
            return
        p = self.engine.toggle_pause()
        self.btn_pause.configure(text='继续' if p else '暂停')
        self._log('已暂停' if p else '继续', 'dim')

    def _stop(self):
        if self.engine:
            self.engine.stop()
            self._log('正在停止…', 'warn')

    def _on_state(self, kw):
        self.root.after(0, lambda: self._apply_state(kw))

    def _apply_state(self, kw):
        if 'phase' in kw:
            self.phase = kw['phase']
        if 'cur' in kw:
            self.lbl_cur.configure(text=('当前：%s' % kw['cur']) if kw['cur'] else '就绪')
        if 'progress' in kw:
            self.pb['value'] = kw['progress'] * 100
        if 'done' in kw:
            self.done = kw['done']
        if 'total' in kw:
            self.total = kw['total']
            self.lbl_prog.configure(text='已完成 %d/%d' % (self.done, self.total))
        if 'daily' in kw:
            self.status.configure(text='今日已学 %.1f 分钟' % kw['daily'])

    # ---- 日志 ----
    def _log(self, text, kind=''):
        self.q.put((text, kind))

    def _tick(self):
        try:
            while True:
                text, kind = self.q.get_nowait()
                ts = datetime.datetime.now().strftime('%H:%M:%S')
                self.txt.configure(state='normal')
                self.txt.insert('end', '%s %s\n' % (ts, text), (kind,))
                self.txt.see('end')
                self.txt.configure(state='disabled')
        except queue.Empty:
            pass
        self.root.after(150, self._tick)


def main():
    ensure_dir()
    try:
        import selenium  # noqa
    except ImportError:
        print('缺少依赖 selenium，正在安装…')
        os.system('%s -m pip install selenium' % sys.executable)
        try:
            import selenium  # noqa
        except ImportError:
            print('selenium 安装失败，请手动执行：%s -m pip install selenium' % sys.executable)
            return
    root = tk.Tk()
    App(root)
    root.mainloop()


if __name__ == '__main__':
    main()
