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
import base64
import threading
import traceback
import datetime
import webbrowser
import ctypes
import socket
import urllib.parse
import subprocess
from ctypes import wintypes

import tkinter as tk
from tkinter import ttk, messagebox

QR_TTL = 300          # 人脸二维码有效期（秒），到期自动换新
APP_NAME = '华医自动学习'
BASE = 'https://xxzpx.91huayi.com'
HOME = BASE + '/exercise/ExerciseHome/index'
PLAY = BASE + '/exercise/ExerciseCourse/BJYCoursePlay?courseware_id='
ENTRY = BASE + '/exercise/ExerciseHome/ProjectList'   # 登录后的落地页，不触发 SSO 重跳
LOGIN_PAGE = BASE + '/exercise/ExerciseHome/index'

# 同一个 chrome profile 只能被一个实例占用：登录 / 刷新 / 刷课 必须排队
BROWSER_LOCK = threading.Lock()

DATA_DIR = os.path.join(os.environ.get('APPDATA') or os.path.expanduser('~'), 'HuayiAuto')
PROFILE_DIR = os.path.join(DATA_DIR, 'chrome-profile')
CFG_PATH = os.path.join(DATA_DIR, 'config.json')
DAILY_PATH = os.path.join(DATA_DIR, 'daily.json')
COOKIE_PATH = os.path.join(DATA_DIR, 'cookies.json')
CRED_PATH = os.path.join(DATA_DIR, 'account.json')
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
    'multi_plan': True,
    'session_size': 3,
    'session_break_min': 20,
    'session_break_max': 60,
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
def beep(kind='ok'):
    """扫完/出新码给个提示音，不用一直盯着屏幕"""
    try:
        import winsound
        if kind == 'ok':
            winsound.Beep(1046, 110)
            time.sleep(0.09)
            winsound.Beep(1318, 140)
        elif kind == 'new':
            winsound.Beep(660, 130)
        else:
            winsound.Beep(420, 220)
    except Exception:
        pass


def kill_stale_chrome():
    """清掉上次残留的、用我们这个 profile 的 Chrome（否则新实例起不来）"""
    try:
        import subprocess
        subprocess.run(
            ['powershell', '-NoProfile', '-Command',
             "Get-CimInstance Win32_Process -Filter \"Name='chrome.exe'\" | "
             "Where-Object { $_.CommandLine -like '*HuayiAuto*' } | "
             "ForEach-Object { Stop-Process -Id $_.ProcessId -Force }"],
            capture_output=True, timeout=25)
        time.sleep(2)
    except Exception:
        pass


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
            if attempt == 0:
                kill_stale_chrome()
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


# ────────────────────────────── 账号密码（DPAPI 加密保存） ──────────────────────────────
class _DATA_BLOB(ctypes.Structure):
    _fields_ = [('cbData', wintypes.DWORD), ('pbData', ctypes.POINTER(ctypes.c_char))]


def _blob_of(data):
    buf = ctypes.create_string_buffer(data, len(data))
    return _DATA_BLOB(len(data), ctypes.cast(buf, ctypes.POINTER(ctypes.c_char))), buf


def dpapi_encrypt(text):
    """Windows DPAPI：只有当前用户能解开，拷到别的机器/账户没用"""
    if not text:
        return ''
    try:
        blob_in, _buf = _blob_of(text.encode('utf-8'))
        blob_out = _DATA_BLOB()
        ok = ctypes.windll.crypt32.CryptProtectData(
            ctypes.byref(blob_in), 'huayi-auto', None, None, None, 0, ctypes.byref(blob_out))
        if not ok:
            return ''
        try:
            raw = ctypes.string_at(blob_out.pbData, blob_out.cbData)
        finally:
            ctypes.windll.kernel32.LocalFree(blob_out.pbData)
        return base64.b64encode(raw).decode()
    except Exception:
        return ''


def dpapi_decrypt(b64):
    if not b64:
        return ''
    try:
        raw = base64.b64decode(b64)
        blob_in, _buf = _blob_of(raw)
        blob_out = _DATA_BLOB()
        ok = ctypes.windll.crypt32.CryptUnprotectData(
            ctypes.byref(blob_in), None, None, None, None, 0, ctypes.byref(blob_out))
        if not ok:
            return ''
        try:
            data = ctypes.string_at(blob_out.pbData, blob_out.cbData)
        finally:
            ctypes.windll.kernel32.LocalFree(blob_out.pbData)
        return data.decode('utf-8')
    except Exception:
        return ''


def load_account():
    a = load_json(CRED_PATH, {})
    if not isinstance(a, dict):
        return {'user': '', 'pwd': '', 'remember': True}
    return {
        'user': a.get('user') or '',
        'pwd': dpapi_decrypt(a.get('pwd_enc') or ''),
        'remember': bool(a.get('remember', True)),
    }


def save_account(user, pwd, remember):
    if not remember:
        save_json(CRED_PATH, {'user': user, 'pwd_enc': '', 'remember': False})
        return
    save_json(CRED_PATH, {'user': user, 'pwd_enc': dpapi_encrypt(pwd), 'remember': True})


# ────────────────────────────── 密码登录 ──────────────────────────────
JS_IMG = """
const cb = arguments[arguments.length - 1];
fetch('/code/ImageSecond?t=' + Math.random(), { credentials: 'include' })
  .then(r => r.blob())
  .then(b => { const fr = new FileReader(); fr.onload = () => cb(fr.result); fr.readAsDataURL(b); })
  .catch(e => cb('__ERR__' + e.message));
"""

JS_LOGIN = """
const acc = arguments[0], pwd = arguments[1], code = arguments[2];
const cb = arguments[arguments.length - 1];
fetch('/exercise/ExerciseLogin/UserNameLogin', {
  method: 'POST',
  credentials: 'include',
  headers: { 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
             'X-Requested-With': 'XMLHttpRequest',
             'Accept': 'application/json, text/javascript, */*; q=0.01' },
  body: 'user_name=' + encodeURIComponent(acc) +
        '&password=' + encodeURIComponent(pwd) +
        '&userCode=' + encodeURIComponent(code) +
        '&source=8&classify_id='
}).then(r => r.text()).then(t => cb(t)).catch(e => cb('__ERR__' + e.message));
"""


def open_login_page(driver, clear=False):
    """打开登录页（未登录时会自动落到 SSO 登录页）；clear=True 先清掉旧会话，保证换账号干净"""
    if clear:
        try:
            driver.get(BASE + '/areas/exercise/images/bx.png')
            time.sleep(0.3)
            driver.delete_all_cookies()
        except Exception:
            pass
    driver.get(HOME)
    time.sleep(1.2)


def fetch_captcha(driver, png_path):
    """取一张图形验证码，存成 png，返回是否成功"""
    data_url = driver.execute_async_script(JS_IMG) or ''
    if not data_url.startswith('data:image'):
        return False
    try:
        b64 = data_url.split(',', 1)[1]
        with open(png_path, 'wb') as f:
            f.write(base64.b64decode(b64))
        return True
    except Exception:
        return False


def submit_password_login(driver, user, pwd, code):
    raw = driver.execute_async_script(JS_LOGIN, user, pwd, code) or ''
    try:
        return json.loads(raw)
    except Exception:
        return {'state': 0, 'msg': '登录接口返回异常：%s' % (raw or '')[:120]}


def wait_left_login(driver, timeout=12):
    """等 SSO 那几跳走完：只要还停在 VerifySSOCode/ExerciseLogin 就算没登进去"""
    t0 = time.time()
    while time.time() - t0 < timeout:
        try:
            u = driver.current_url or ''
        except Exception:
            u = ''
        if u and ('VerifySSOCode' not in u) and ('ExerciseLogin' not in u):
            return True
        time.sleep(0.8)
    return False


JS_PROJECTS = """
var out = [];
document.querySelectorAll('[onclick]').forEach(function (e) {
  var oc = e.getAttribute('onclick') || '';
  var i = oc.indexOf('StartStudy(');
  if (i < 0) return;
  var k = oc.indexOf(String.fromCharCode(39), i);
  var k2 = oc.indexOf(String.fromCharCode(39), k + 1);
  if (k < 0 || k2 < 0) return;
  var pid = oc.slice(k + 1, k2);
  if (pid.length !== 36) return;
  var box = e.closest('.cent_box, .con_lis, li, .cent') || e.parentElement;
  var name = box ? (box.innerText || '').split(String.fromCharCode(10))[0].trim() : '';
  out.push({ pid: pid, name: name });
});
var seen = {};
return JSON.stringify(out.filter(function (o) { return !seen[o.pid] && (seen[o.pid] = 1); }));
"""


def find_projects(driver):
    try:
        return json.loads(driver.execute_script(JS_PROJECTS) or '[]')
    except Exception:
        return []


def enter_project(driver, prefer='', project_id=''):
    """密码登录后必须走 ProjectEnter 才算进入学习区，否则首页会被 SSO 弹回登录页"""
    pid = project_id or ''
    if not pid:
        try:
            driver.get(ENTRY)
            time.sleep(2.5)
            wait_left_login(driver, 6)
        except Exception:
            return False
        projs = find_projects(driver)
        if not projs:
            time.sleep(2)
            projs = find_projects(driver)
        if not projs:
            return False
        pick = None
        if prefer:
            for x in projs:
                if prefer in (x.get('name') or ''):
                    pick = x
                    break
        pid = (pick or projs[0])['pid']
    try:
        driver.get(BASE + '/exercise/ExerciseHome/ProjectEnter?menu=0&projectId=' + pid + '&device_id=')
        time.sleep(3)
        return 'ExerciseHome/index' in (driver.current_url or '')
    except Exception:
        return False


def finish_login(driver, data_url='', prefer=''):
    """登录成功后必须走 data 里的 SSO 地址，会话是在那一跳建起来的"""
    if data_url:
        try:
            driver.get(data_url)
        except Exception:
            pass
    if not wait_left_login(driver, 15):
        try:
            driver.get(ENTRY)
        except Exception:
            pass
        wait_left_login(driver, 8)
    # 关键一步：进项目学习区，否则首页会被 SSO 弹回登录页
    enter_project(driver, prefer=prefer)
    return page_user_name(driver)


def create_face_qr(driver, uid, cw):
    """拿人脸识别二维码：返回 (qrId, data:image/png;base64,...)"""
    url = ('/Exercise/FaceAuth/CreateFaceAuthQrCode?person_id=%s&unit_no=05'
           '&learn_courseware_id=%s&face_module=0&_=%d') % (uid, cw, int(time.time() * 1000))
    raw = js_fetch_raw(driver, url)
    try:
        j = json.loads(raw)
        return j.get('qrId') or '', j.get('qrmap') or ''
    except Exception:
        return '', ''


def poll_face_qr(driver, qr_id, uid, cw):
    """轮询扫码结果；未扫时通常返回 {"state":0}"""
    url = ('/Exercise/FaceAuth/GetQRCodeScanResult?qrcode_id=%s&unit_no=05&user_id=%s'
           '&exam_id=%s&face_source=0&remark=%s&number=1&log_type=7&exam_source=PC&t=%s') % (
        qr_id, uid, cw, urllib.parse.quote('PC端课程人脸识别日志'), random.random())
    raw = js_fetch_raw(driver, url)
    try:
        return json.loads(raw)
    except Exception:
        return {}


def page_user_name(driver):
    try:
        return driver.execute_script(
            "var e=document.querySelector('.user_name ss')||document.querySelector('.user_name span');"
            "return e? (e.innerText||e.textContent||'').trim() : '';") or ''
    except Exception:
        return ''


# ────────────────────────────── 引擎 ──────────────────────────────
class Engine:
    def __init__(self, cfg, emit, on_state, driver=None, on_face=None):
        self.cfg = dict(cfg)
        self.ext_driver = driver
        self.on_face = on_face
        self.face_skip = False
        self.face_refresh = False
        self.face_progress = ''
        self.fail_count = {}
        self.emit = emit          # emit(text, kind)
        self.on_state = on_state  # on_state(dict)
        self.driver = None
        self.stop_flag = False
        self.pause_flag = False
        self.daily_sec = load_daily()
        self.run_done = 0
        self.skipped_face = 0
        self.face_streak = 0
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
        if not self.ext_driver and not BROWSER_LOCK.acquire(timeout=90):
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
            if not self.ext_driver:
                BROWSER_LOCK.release()
            self._state(running=False, phase='idle', cur='')
            self.emit('=== 结束（本轮完成 %d 个，跳过需人脸 %d 个，今日累计 %.1f 分钟）==='
                      % (self.run_done, self.skipped_face, self.daily_sec / 60), 'ok')
            if self.skipped_face:
                self.emit('提示：%d 个课件因未扫码被跳过。点「批量扫码」可以把它们一次性解锁，'
                          '再回来点「开始学习」。' % self.skipped_face, 'warn')

    def _close(self):
        if self.ext_driver:
            self.driver = None
            return
        if self.driver:
            try:
                self.driver.quit()
            except Exception:
                pass
            self.driver = None

    def _ensure_login(self):
        """登录状态检查；失败就用保存的 cookie 恢复；再失败就打开窗口让用户登录"""
        self.driver.get(ENTRY)
        wait_left_login(self.driver, 8)
        if not is_login_page(self.driver):
            enter_project(self.driver, prefer=self.cfg.get('pkg_name') or '')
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
            wait_left_login(self.driver, 10)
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
            wait_left_login(self.driver, 8)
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
        self.headless = bool(self.cfg.get('headless'))

        self._state(phase='boot')
        if self.ext_driver:
            self.driver = self.ext_driver
            self.emit('使用已登录的浏览器会话')
        else:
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

        self.emit('培训包：%s' % (self.pkg or '—'))
        cur = self.cfg.get('plan_id')
        if self.cfg.get('multi_plan'):
            ids = [p['id'] for p in self.plans]
            if cur in ids:
                k = ids.index(cur)          # 从选中的那个计划开始，跑完再绕回开头
                ids = ids[k:] + ids[:k]
            plan_ids = ids
        else:
            plan_ids = [cur or self.plans[0]['id']]

        for pi, plan_id in enumerate(plan_ids):
            if self.stop_flag:
                break
            if self.daily_sec >= self.cfg['daily_min'] * 60:
                self.emit('⏸ 今日上限已到（%d 视频分钟）' % self.cfg['daily_min'], 'warn')
                break
            if self.run_done >= self.cfg['max_per_run']:
                self.emit('⏸ 本轮已学 %d 个课件，按设置停下' % self.run_done, 'warn')
                break

            pname = next((p['name'] for p in self.plans if p['id'] == plan_id), plan_id)
            self.cfg['plan_id'] = plan_id
            self.cfg['plan_name'] = pname
            if len(plan_ids) > 1:
                self.emit('=== 计划 %d/%d：%s ===' % (pi + 1, len(plan_ids), pname))
            else:
                self.emit('学习计划：%s' % pname)

            if self._run_plan(plan_id, pname) == 'stop':
                break

    def _break_after(self):
        """学完一个课件后的休息：每 session_size 个来一次长休息"""
        n = max(1, int(self.cfg.get('session_size') or 3))
        if self.run_done % n == 0:
            lo = int(self.cfg.get('session_break_min') or 20)
            hi = int(self.cfg.get('session_break_max') or 60)
            hi = max(lo, hi)
            mins = random.randint(lo, hi)
            self.emit('☕ 这一段学完 %d 个，长休息 %d 分钟（模拟离开）' % (n, mins))
            self._sleep(mins * 60)
            return
        wait = random.randint(int(self.cfg['break_min']), int(self.cfg['break_max']))
        if random.random() < 0.12:
            wait = random.randint(180, 480)
            self.emit('☕ 长休息 %d 秒（模拟离开）' % wait)
        else:
            self.emit('☕ 休息 %d 秒' % wait)
        self._sleep(wait)

    def _run_plan(self, plan_id, pname):
        """跑一个学习计划，返回 'done' 或 'stop'"""
        retry = []
        while not self.stop_flag:
            self._wait_unpause()
            if self.stop_flag:
                return 'stop'

            self._load_list(plan_id)
            if not self.list:
                self.emit('课件列表为空', 'err')
                return 'done'

            done = [c for c in self.list if int(c.get('Learning_state', -1)) == 1]
            pending = [c for c in self.list
                       if int(c.get('Learning_state', -1)) != 1
                       and c['LearningPlan_Courseware_Id'] not in self.skip_ids]
            self._state(done=len(done), total=len(self.list))

            if not pending:
                if retry and not self.stop_flag:
                    self.emit('↻ 《%s》有 %d 个课件失败，重试一轮' % (pname, len(retry)))
                    for cw in retry:
                        if self.stop_flag or self.run_done >= self.cfg['max_per_run']:
                            break
                        if self.daily_sec >= self.cfg['daily_min'] * 60:
                            break
                        ok2, r2 = self._do_courseware(cw)
                        self._report(cw, ok2, 'retry:' + (r2 or ''))
                        if ok2:
                            self.run_done += 1
                            self._state(run_done=self.run_done)
                            self.emit('  ✓ 重试成功（第 %d 个）' % self.run_done, 'ok')
                    retry = []
                left = len([c for c in self.list if int(c.get('Learning_state', -1)) != 1])
                if not left:
                    self.emit('🎉 《%s》全部课件已完成' % pname, 'ok')
                elif self.skipped_face:
                    self.emit('《%s》还剩 %d 个课件需要人脸识别：取消勾选「不扫码」，'
                              '点「批量扫码」一次性解锁' % (pname, left), 'warn')
                else:
                    self.emit('《%s》还剩 %d 个课件没学成（见日志，已跳过）' % (pname, left), 'warn')
                return 'done'
            if self.daily_sec >= self.cfg['daily_min'] * 60:
                self.emit('⏸ 今日上限已到（%d 视频分钟）' % self.cfg['daily_min'], 'warn')
                return 'stop'
            if self.run_done >= self.cfg['max_per_run']:
                self.emit('⏸ 本轮已学 %d 个课件，按设置停下' % self.run_done, 'warn')
                return 'stop'

            # 先续学「观看中」，再学「未观看」
            pending.sort(key=lambda c: 0 if int(c.get('Learning_state', -1)) == 0 else 1)
            cw = pending[0]

            ok, reason = self._do_courseware(cw)
            self._report(cw, ok, reason)

            if ok:
                self.run_done += 1
                self.face_streak = 0
                retry = [c for c in retry
                         if c['LearningPlan_Courseware_Id'] != cw['LearningPlan_Courseware_Id']]
                self._state(run_done=self.run_done)
                if self.run_done < self.cfg['max_per_run'] and not self.stop_flag:
                    self._break_after()
            elif reason == 'face':
                self.skipped_face += 1
                self.face_streak += 1
                self.skip_ids.add(cw['LearningPlan_Courseware_Id'])
                if self.face_streak >= 6:
                    self.emit('⏹ 连续 %d 个课件都要人脸识别，整批被卡住了。'
                              '取消勾选「不扫码」扫一次码再跑。' % self.face_streak, 'warn')
                    return 'stop'
                if not self._sleep(1):
                    return 'stop'
            elif reason in ('daily', 'hour'):
                return 'stop'
            elif reason == 'stopped':
                return 'stop'
            else:
                fid = cw['LearningPlan_Courseware_Id']
                self.fail_count[fid] = self.fail_count.get(fid, 0) + 1
                if self.fail_count[fid] >= 3:
                    self.emit('  ⏭ 这个课件连续失败 %d 次，先跳过，留到最后重试'
                              % self.fail_count[fid], 'warn')
                    self.skip_ids.add(fid)
                    if not any(c['LearningPlan_Courseware_Id'] == fid for c in retry):
                        retry.append(cw)
                if not self._sleep(3):
                    return 'stop'
        return 'stop'

    # ---- 批量扫码（只解锁，不学习）----
    def scan_batch(self, limit=10):
        if not self.ext_driver and not BROWSER_LOCK.acquire(timeout=90):
            self.emit('浏览器被占用（登录/刷新还没结束），请稍后再试', 'err')
            return
        try:
            return self._scan_batch_inner(limit)
        finally:
            self._close()
            if not self.ext_driver:
                BROWSER_LOCK.release()

    def _scan_batch_inner(self, limit=10):
        self.headless = bool(self.cfg.get('headless'))
        if not self.driver:
            self.emit('启动浏览器（%s）…' % ('无头后台' if self.headless else '可见窗口'))
            self.driver = make_driver(headless=self.headless)
            if not self._ensure_login():
                self.emit('未登录，无法扫码', 'err')
                return 0
        plan = self.cfg.get('plan_id')
        self._load_list(plan)
        pending = [c for c in self.list if int(c.get('Learning_state', -1)) != 1][:limit]
        if not pending:
            self.emit('没有待学课件', 'warn')
            return 0
        self.emit('=== 批量扫码：%d 个课件（只解锁，不学习）===' % len(pending))
        done = 0
        for cw in pending:
            if self.stop_flag:
                break
            cid = cw['LearningPlan_Courseware_Id']
            name = cw.get('Courseware_Name', '')
            self.emit('▶ 《%s》' % name)
            self._state(cur=name)
            self.face_progress = '第 %d / %d 个' % (pending.index(cw) + 1, len(pending))
            try:
                self.driver.get(PLAY + cid)
                time.sleep(2)
            except Exception as e:
                self.emit('  打开失败：%s' % str(e)[:80], 'err')
                continue
            info = self._page_info() or {}
            if info.get('face') != '1' and info.get('logid'):
                done += 1
                self.emit('  ✓ 之前已解锁（%d/%d）' % (done, len(pending)), 'ok')
                continue
            if self._wait_face_scan(cw):
                done += 1
                self.emit('  ✓ 已解锁（%d/%d）' % (done, len(pending)), 'ok')
            else:
                self.emit('  ⏭ 未扫码，跳过', 'warn')
        self.emit('=== 批量扫码结束：%d/%d 个已解锁 ===' % (done, len(pending)), 'ok')
        return done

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
    def _report(self, cw, ok, reason):
        """每个课件学完/失败都记一行，方便事后核对"""
        try:
            import csv
            path = os.path.join(DATA_DIR, 'report.csv')
            new = not os.path.exists(path)
            label = {'face': '需人脸未完成', 'hour': '学时限制', 'daily': '今日上限',
                     'stopped': '手动停止', 'save': '完成失败', 'load': '页面异常',
                     'logid': '无播放日志', 'dur': '时长未知'}.get(reason, reason or '')
            with open(path, 'a', encoding='utf-8-sig', newline='') as f:
                w = csv.writer(f)
                if new:
                    w.writerow(['时间', '学习计划', '课件', '时长(分钟)', '结果', '备注'])
                w.writerow([
                    datetime.datetime.now().strftime('%Y-%m-%d %H:%M:%S'),
                    self.cfg.get('plan_name') or self.cfg.get('plan_id', ''),
                    cw.get('Courseware_Name', ''),
                    round(int(cw.get('duration') or 0) / 60, 1),
                    '完成' if ok else '未完成',
                    '' if ok else label,
                ])
        except Exception:
            pass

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
            if not self._wait_face_scan(cw):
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

    def _face_cb(self, action, payload):
        if self.on_face:
            try:
                self.on_face(action, payload)
            except Exception:
                pass

    def _face_confirm(self, cid):
        """重新加载播放页，看人脸是否真的过了"""
        try:
            self.driver.get(PLAY + cid)
            time.sleep(1.8)
        except Exception:
            return False
        info = self._page_info() or {}
        return bool(info.get('logid')) and info.get('face') != '1'

    def _wait_face_scan(self, cw):
        """在程序窗口里显示二维码，等手机扫码；不弹浏览器"""
        name = cw.get('Courseware_Name', '')
        cid = cw['LearningPlan_Courseware_Id']
        info = self._page_info() or {}
        uid = info.get('uid') or ''
        self.emit('  ⚠ 需要人脸识别：二维码已显示在程序里，用手机 APP 扫一扫', 'warn')
        self._state(phase='face', cur=name)

        t0 = time.time()
        qr_id = ''
        last_qr = 0
        expire_at = 0
        last_page = 0
        scanned = False
        quick = 0
        seq = 0
        while time.time() - t0 < 600:
            if self.stop_flag or self.face_skip:
                self.face_skip = False   # 「跳过」只对当前课件生效
                self._face_cb('hide', {})
                return False

            if not qr_id or self.face_refresh or (time.time() > expire_at):
                if qr_id and not self.face_refresh:
                    self.emit('  二维码到期，自动换新码', 'warn')
                    beep('new')
                self.face_refresh = False
                seq += 1
                qr_id, img = create_face_qr(self.driver, uid, cid)
                last_qr = time.time()
                expire_at = last_qr + QR_TTL
                scanned = False
                quick = 0
                if img:
                    self._face_cb('show', {'img': img, 'name': name,
                                           'progress': self.face_progress})
                    self._face_cb('status', {'text': '等待手机扫码… 0s（%d 秒后自动换码）' % QR_TTL})
                    beep('new')
                    self.emit('  二维码 #%d 已生成（%s）' %
                              (seq, datetime.datetime.now().strftime('%H:%M:%S')))
                else:
                    self.emit('  二维码获取失败，3 秒后重试', 'warn')
                    time.sleep(3)
                    continue

            time.sleep(2)
            res = poll_face_qr(self.driver, qr_id, uid, cid)
            st = res.get('state')
            if st in (3, '3'):
                self.emit('  二维码已失效，自动刷新', 'warn')
                qr_id = ''
                continue
            if (st not in (0, '0', None)) and not scanned:
                scanned = True
                self.emit('  扫码已收到：%s' % json.dumps(res, ensure_ascii=False)[:140])
                self._face_cb('status', {'text': '已扫码，等待手机端验证…'})

            # 扫到后快速确认 4 次（约 20 秒）；平时每 30 秒兜底确认一次
            need_check = (scanned and quick < 4) or (time.time() - last_page > 30)
            if need_check:
                if scanned:
                    quick += 1
                    time.sleep(2.5)
                last_page = time.time()
                if self._face_confirm(cid):
                    self._face_cb('hide', {})
                    self.emit('  ✓ 人脸识别通过', 'ok')
                    beep('ok')
                    return True
                if scanned and quick < 4:
                    self._face_cb('status', {'text': '已扫码，确认中… %d/4' % quick})
                    continue

            if scanned and quick >= 4:
                self.emit('  扫的可能是旧二维码（上一个课件的），点「刷新二维码」重新扫', 'warn')
                self._face_cb('status', {'text': '没通过，点「刷新二维码」重试'})
                while not (self.stop_flag or self.face_skip or self.face_refresh):
                    time.sleep(0.5)
                if self.face_skip:
                    self.face_skip = False
                    self._face_cb('hide', {})
                    return False
                continue

            if not scanned:
                left = max(0, int(expire_at - time.time()))
                self._face_cb('status', {
                    'text': '等待手机扫码… %ds（%ds 后自动换码）'
                            % (int(time.time() - t0), left)})

        self._face_cb('hide', {})
        self.emit('  等满 10 分钟没收到扫码结果，跳过这个课件', 'warn')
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
        self._uiq = queue.Queue()
        self.engine = None
        self.worker = None
        self.cfg = load_json(CFG_PATH, DEFAULTS)
        for k, v in DEFAULTS.items():
            self.cfg.setdefault(k, v)
        self.daily_sec = load_daily()
        self.plans = []
        self.done = 0
        self.total = 0
        self.acct = load_account()
        self.driver = None
        self._login_lock_held = False
        self._captcha_img = None
        self.user_name = ''
        self.logged_in = False

        root.title('%s v1.1' % APP_NAME)
        root.geometry('790x900')
        root.minsize(740, 720)
        root.protocol('WM_DELETE_WINDOW', self._on_close)
        self._style()
        self._build()
        self._tick()

    def _on_close(self):
        try:
            self._close_login_driver()
        except Exception:
            pass
        self.root.destroy()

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

    def _card(self, title=None, expand=False, pady=(0, 8)):
        f = tk.Frame(self.root, bg='#ffffff', highlightbackground='#e2e6ee', highlightthickness=1)
        f.pack(fill='both' if expand else 'x', padx=12, pady=pady, expand=expand)
        if title:
            tk.Label(f, text=title, bg='#ffffff', fg='#6b7484',
                     font=('Microsoft YaHei UI', 9, 'bold')).pack(anchor='w', padx=14, pady=(8, 0))
        body = tk.Frame(f, bg='#ffffff')
        body.pack(fill='both' if expand else 'x', padx=14, pady=(6, 12), expand=expand)
        return f, body

    def _build(self):
        root = self.root
        root.configure(bg='#f4f5f7')

        # ── 顶部 ──
        _f, top = self._card(pady=(12, 8))
        tk.Label(top, text='华医网培训 · 自动学习', bg='#ffffff', fg='#111318',
                 font=('Microsoft YaHei UI', 12, 'bold')).pack(anchor='w')
        self.lbl_pkg = ttk.Label(top, text='培训包：未读取（点「刷新列表」）', style='Card.TLabel',
                                 foreground='#6b7484')
        self.lbl_pkg.pack(anchor='w', pady=(4, 0))

        row = tk.Frame(top, bg='#ffffff')
        row.pack(fill='x', pady=(8, 0))
        ttk.Label(row, text='学习计划', style='Card.TLabel').pack(side='left')
        self.var_plan = tk.StringVar()
        self.cb_plan = ttk.Combobox(row, textvariable=self.var_plan, state='readonly', width=30)
        self.cb_plan.pack(side='left', padx=(8, 12))
        self.cb_plan.bind('<<ComboboxSelected>>', self._on_plan)
        self.lbl_prog = ttk.Label(row, text='已完成 0/0', style='Card.TLabel', foreground='#6b7484')
        self.lbl_prog.pack(side='left')

        self.pb = ttk.Progressbar(top, mode='determinate', maximum=100)
        self.pb.pack(fill='x', pady=(8, 2))
        self.lbl_cur = ttk.Label(top, text='就绪', style='Card.TLabel', foreground='#6b7484')
        self.lbl_cur.pack(anchor='w')

        # ── 账号 ──
        _f, acct = self._card('账号')

        r1 = tk.Frame(acct, bg='#ffffff')
        r1.pack(fill='x')
        ttk.Label(r1, text='账号', style='Card.TLabel').pack(side='left')
        self.var_user = tk.StringVar(value=self.acct.get('user', ''))
        ttk.Entry(r1, textvariable=self.var_user, width=24).pack(side='left', padx=(6, 14))
        ttk.Label(r1, text='密码', style='Card.TLabel').pack(side='left')
        self.var_pwd = tk.StringVar(value=self.acct.get('pwd', ''))
        self.ent_pwd = ttk.Entry(r1, textvariable=self.var_pwd, width=20, show='●')
        self.ent_pwd.pack(side='left', padx=(6, 6))
        self.var_showpwd = tk.BooleanVar(value=False)
        ttk.Checkbutton(r1, text='显示', variable=self.var_showpwd,
                        command=self._toggle_pwd).pack(side='left')
        self.lbl_acct = tk.Label(r1, text='● 未登录', bg='#ffffff', fg='#b26b00',
                                 font=('Microsoft YaHei UI', 9, 'bold'))
        self.lbl_acct.pack(side='right')

        r2 = tk.Frame(acct, bg='#ffffff')
        r2.pack(fill='x', pady=(8, 0))
        ttk.Label(r2, text='验证码', style='Card.TLabel').pack(side='left', pady=(38, 0))
        self.var_code = tk.StringVar()
        ttk.Entry(r2, textvariable=self.var_code, width=8).pack(side='left', padx=(6, 10), pady=(38, 0))
        self.lbl_captcha = tk.Label(r2, text='点「换一张」获取', bg='#ffffff', fg='#8b94a7',
                                    relief='solid', bd=1, width=12, height=3, cursor='hand2')
        self.lbl_captcha.pack(side='left', padx=(0, 8))
        self.lbl_captcha.bind('<Button-1>', lambda e: self._acct_captcha())
        self.btn_captcha = ttk.Button(r2, text='换一张', width=8, command=self._acct_captcha)
        self.btn_captcha.pack(side='left', pady=(38, 0))
        self.var_remember = tk.BooleanVar(value=bool(self.acct.get('remember', True)))
        ttk.Checkbutton(r2, text='记住账号密码', variable=self.var_remember).pack(side='left', padx=(14, 0), pady=(38, 0))

        r3 = tk.Frame(acct, bg='#ffffff')
        r3.pack(fill='x', pady=(8, 0))
        self.btn_acct_login = ttk.Button(r3, text='登录', width=10, command=self._acct_login)
        self.btn_acct_login.pack(side='left')
        self.btn_acct_switch = ttk.Button(r3, text='换账号 / 退出', command=self._acct_switch)
        self.btn_acct_switch.pack(side='left', padx=8)
        self.btn_acct_qr = ttk.Button(r3, text='扫码登录', command=self._acct_browser)
        self.btn_acct_qr.pack(side='left')
        self.lbl_acct_hint = ttk.Label(r3, text='密码用 Windows DPAPI 加密，只在本机可解',
                                       style='Card.TLabel', foreground='#8b94a7')
        self.lbl_acct_hint.pack(side='left', padx=12)

        # ── 参数 ──
        _f, box = self._card('参数')

        def num(parent, label, var, width=6, r=0, c=0):
            ttk.Label(parent, text=label, style='Card.TLabel').grid(row=r, column=c, sticky='e', padx=(0, 4), pady=4)
            e = ttk.Spinbox(parent, from_=0, to=9999, textvariable=var, width=width)
            e.grid(row=r, column=c + 1, sticky='w', padx=(0, 16), pady=4)
            return e

        self.var_speed = tk.StringVar(value=str(self.cfg['speed']))
        self.var_daily = tk.IntVar(value=int(self.cfg['daily_min']))
        self.var_maxrun = tk.IntVar(value=int(self.cfg['max_per_run']))
        self.var_tick = tk.IntVar(value=int(self.cfg['tick_sec']))
        self.var_bmin = tk.IntVar(value=int(self.cfg['break_min']))
        self.var_bmax = tk.IntVar(value=int(self.cfg['break_max']))
        self.var_seg = tk.IntVar(value=int(self.cfg.get('session_size') or 3))
        self.var_segmin = tk.IntVar(value=int(self.cfg.get('session_break_min') or 20))
        self.var_segmax = tk.IntVar(value=int(self.cfg.get('session_break_max') or 60))

        ttk.Label(box, text='倍速', style='Card.TLabel').grid(row=0, column=0, sticky='e', padx=(0, 4))
        cb = ttk.Combobox(box, textvariable=self.var_speed, state='readonly', width=5,
                          values=['1', '1.5', '2', '3', '5', '8', '10', '15', '20'])
        cb.grid(row=0, column=1, sticky='w', padx=(0, 16))
        num(box, '每日上限(视频分钟)', self.var_daily, 6, 0, 2)
        num(box, '单轮课件数', self.var_maxrun, 5, 0, 4)

        num(box, '上报间隔(秒)', self.var_tick, 5, 1, 0)
        ttk.Label(box, text='课件间隔(秒)', style='Card.TLabel').grid(row=1, column=2, sticky='e', padx=(0, 4))
        fr = tk.Frame(box, bg='#ffffff')
        fr.grid(row=1, column=3, sticky='w')
        ttk.Spinbox(fr, from_=5, to=600, textvariable=self.var_bmin, width=5).pack(side='left')
        ttk.Label(fr, text=' ~ ', style='Card.TLabel').pack(side='left')
        ttk.Spinbox(fr, from_=5, to=900, textvariable=self.var_bmax, width=5).pack(side='left')

        chk = tk.Frame(box, bg='#ffffff')
        chk.grid(row=2, column=0, columnspan=6, sticky='w', pady=(8, 0))
        self.var_eval = tk.BooleanVar(value=bool(self.cfg['auto_eval']))
        self.var_hw = tk.BooleanVar(value=bool(self.cfg['auto_homework']))
        self.var_sign = tk.BooleanVar(value=bool(self.cfg['auto_signin']))
        ttk.Checkbutton(chk, text='自动评价', variable=self.var_eval).pack(side='left', padx=(0, 14))
        ttk.Checkbutton(chk, text='自动答题', variable=self.var_hw).pack(side='left', padx=(0, 14))
        ttk.Checkbutton(chk, text='自动签到', variable=self.var_sign).pack(side='left')

        chk2 = tk.Frame(box, bg='#ffffff')
        chk2.grid(row=3, column=0, columnspan=6, sticky='w', pady=(6, 0))
        self.var_skip = tk.BooleanVar(value=bool(self.cfg['skip_face']))
        ttk.Checkbutton(chk2, text='不扫码：遇到人脸识别直接跳过，换下一个能学的',
                        variable=self.var_skip, command=self._on_skip).pack(side='left')
        self.var_headless = tk.BooleanVar(value=bool(self.cfg['headless']))
        ttk.Checkbutton(chk2, text='无头模式（后台运行，不弹浏览器）',
                        variable=self.var_headless).pack(side='left', padx=(16, 0))
        tk.Label(chk2, text='（人脸二维码直接显示在本程序里）', bg='#ffffff', fg='#8b94a7',
                 font=('Microsoft YaHei UI', 9)).pack(side='left', padx=(6, 0))

        chk3 = tk.Frame(box, bg='#ffffff')
        chk3.grid(row=4, column=0, columnspan=6, sticky='w', pady=(6, 0))
        self.var_multi = tk.BooleanVar(value=bool(self.cfg.get('multi_plan', True)))
        ttk.Checkbutton(chk3, text='排队跑完所有学习计划', variable=self.var_multi).pack(side='left', padx=(0, 16))
        ttk.Label(chk3, text='每', style='Card.TLabel').pack(side='left')
        ttk.Spinbox(chk3, from_=1, to=50, textvariable=self.var_seg, width=4).pack(side='left', padx=3)
        ttk.Label(chk3, text='个课件后长休息', style='Card.TLabel').pack(side='left')
        ttk.Spinbox(chk3, from_=1, to=240, textvariable=self.var_segmin, width=4).pack(side='left', padx=3)
        ttk.Label(chk3, text='~', style='Card.TLabel').pack(side='left')
        ttk.Spinbox(chk3, from_=1, to=480, textvariable=self.var_segmax, width=4).pack(side='left', padx=3)
        ttk.Label(chk3, text='分钟', style='Card.TLabel').pack(side='left')

        # ── 操作栏 ──
        _f, bar = self._card(pady=(0, 8))
        bar.pack_configure(pady=(2, 12))
        self.btn_refresh = ttk.Button(bar, text='刷新列表', command=self._refresh)
        self.btn_refresh.pack(side='left')
        self.btn_start = tk.Button(bar, text='开始学习', command=self._start,
                                   bg='#2f7cff', fg='#ffffff', activebackground='#1f6bee',
                                   activeforeground='#ffffff', relief='flat', bd=0,
                                   font=('Microsoft YaHei UI', 9, 'bold'),
                                   padx=16, pady=5, cursor='hand2')
        self.btn_start.pack(side='left', padx=(8, 0))
        self.btn_scan = ttk.Button(bar, text='批量扫码', command=self._scan_batch)
        self.btn_scan.pack(side='left', padx=(8, 0))
        self.btn_pause = ttk.Button(bar, text='暂停', command=self._pause, state='disabled')
        self.btn_pause.pack(side='left', padx=8)
        self.btn_stop = ttk.Button(bar, text='停止', command=self._stop, state='disabled')
        self.btn_stop.pack(side='left')

        # ── 日志 ──
        _f, logbody = self._card('日志', expand=True, pady=(0, 6))
        self.txt = tk.Text(logbody, height=6, bg='#0f1218', fg='#c8d0dc', insertbackground='#c8d0dc',
                           font=('Consolas', 9), relief='flat', wrap='word', state='disabled')
        sb = ttk.Scrollbar(logbody, command=self.txt.yview)
        self.txt.configure(yscrollcommand=sb.set)
        sb.pack(side='right', fill='y')
        self.txt.pack(fill='both', expand=True)
        self.txt.tag_configure('ok', foreground='#4ade80')
        self.txt.tag_configure('warn', foreground='#fbbf24')
        self.txt.tag_configure('err', foreground='#f87171')
        self.txt.tag_configure('dim', foreground='#7c8798')

        self.status = ttk.Label(root, text='就绪', style='Muted.TLabel', anchor='w')
        self.status.pack(fill='x', padx=14, pady=(0, 8))

        self._log('助手已启动：填账号密码 → 点「换一张」→ 输入验证码 → 点「登录」。', 'dim')
        self._log('数据目录：%s' % DATA_DIR, 'dim')
        self.status.configure(text='今日已学 %.1f 分钟' % (self.daily_sec / 60))
        if self.acct.get('user'):
            self._log('已带出上次的账号：%s' % self.acct['user'], 'dim')
        if os.path.exists(COOKIE_PATH):
            self.root.after(600, self._refresh)

    # ---- 交互 ----
    def _on_skip(self):
        # 二维码现在直接画在程序窗口里，不再需要可见浏览器
        pass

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
            'multi_plan': bool(self.var_multi.get()),
            'session_size': int(self.var_seg.get() or 3),
            'session_break_min': int(self.var_segmin.get() or 20),
            'session_break_max': int(self.var_segmax.get() or 60),
            'auto_eval': bool(self.var_eval.get()),
            'auto_homework': bool(self.var_hw.get()),
            'auto_signin': bool(self.var_sign.get()),
            'skip_face': bool(self.var_skip.get()),
            'headless': bool(self.var_headless.get()),
        })
        save_json(CFG_PATH, self.cfg)

    # ---- 账号 / 登录 ----
    def _toggle_pwd(self):
        self.ent_pwd.configure(show='' if self.var_showpwd.get() else '●')

    def _close_login_driver(self):
        if self.driver:
            try:
                self.driver.quit()
            except Exception:
                pass
            self.driver = None
        if self._login_lock_held:
            self._login_lock_held = False
            try:
                BROWSER_LOCK.release()
            except Exception:
                pass

    def _set_acct_state(self, text, color='#b26b00'):
        self.lbl_acct.configure(text=text, foreground=color)

    def _acct_browser(self):
        """扫码/浏览器登录（老办法，微信扫码用这个）"""
        if self.driver:
            self._close_login_driver()
        self.btn_acct_qr.configure(state='disabled')
        self._log('打开浏览器窗口，请完成登录…')
        do_login(self._log, lambda: self.root.after(0, self._on_browser_login_done))

    def _on_browser_login_done(self):
        self.btn_acct_qr.configure(state='normal')
        self.root.after(300, self._refresh)

    def _acct_captcha(self):
        if self.worker and self.worker.is_alive():
            self._log('任务运行中，先停止再登录', 'warn')
            return
        self.btn_captcha.configure(state='disabled')
        threading.Thread(target=self._captcha_worker, daemon=True).start()

    def _captcha_worker(self):
        try:
            if self.driver is None:
                if BROWSER_LOCK.locked():
                    self._log('等浏览器空闲（正在刷新列表）…')
                if not BROWSER_LOCK.acquire(timeout=90):
                    self._log('浏览器被占用太久，稍后再点「换一张」', 'warn')
                    return
                self._login_lock_held = True
                self.driver = make_driver(headless=True)
                open_login_page(self.driver, clear=True)
            path = os.path.join(DATA_DIR, 'captcha.png')
            if fetch_captcha(self.driver, path):
                try:
                    sz = os.path.getsize(path)
                except Exception:
                    sz = -1
                self._log('验证码已刷新（%s, %d 字节）' % (path, sz))
                self.ui(self._show_captcha, path)
            else:
                self._log('验证码获取失败，再点一次「换一张」', 'err')
        except Exception as e:
            self._log('验证码异常：%s' % str(e).split('\n')[0][:120], 'err')
        finally:
            self.ui(lambda: self.btn_captcha.configure(state='normal'))

    def _show_captcha(self, path):
        try:
            img = tk.PhotoImage(file=path)
            self._captcha_img = img
            self.lbl_captcha.configure(image=img, text='', width=img.width(), height=img.height())
        except Exception as e:
            self.lbl_captcha.configure(text='图片加载失败', image='')

    def _acct_login(self):
        user = self.var_user.get().strip()
        pwd = self.var_pwd.get()
        code = self.var_code.get().strip()
        if not user or not pwd:
            messagebox.showwarning(APP_NAME, '请填写账号和密码')
            return
        if self.driver is None:
            self._log('先取一张验证码…', 'warn')
            self._acct_captcha()
            return
        if not code:
            messagebox.showwarning(APP_NAME, '请输入图片上的验证码')
            return
        remember = bool(self.var_remember.get())
        self.btn_acct_login.configure(state='disabled')
        threading.Thread(target=self._login_worker, args=(user, pwd, code, remember), daemon=True).start()

    def _login_worker(self, user, pwd, code, remember=True):
        try:
            res = submit_password_login(self.driver, user, pwd, code)
            state = res.get('state')
            result = res.get('result')
            data = res.get('data')
            # 平台约定：state=1 且 result!=7 且 data 有跳转地址才算成功
            ok = (state == 1) and (result != 7) and bool(data)
            if ok:
                # 登录成功：先走 SSO 的 data 地址把会话建起来
                prefer = (self.cfg.get('pkg_name') or '')
                name = finish_login(self.driver, data or '', prefer=prefer)
                dump_cookies(self.driver)
                save_account(user, pwd, remember)
                self.ui(self._on_login_ok, name)
            else:
                msg = res.get('msg') or '账号或密码/验证码不正确'
                self._log('登录失败：%s' % msg, 'err')
                path = os.path.join(DATA_DIR, 'captcha.png')
                try:
                    if fetch_captcha(self.driver, path):
                        self.ui(self._show_captcha, path)
                except Exception:
                    pass
                self.ui(lambda: self.var_code.set(''))
        except Exception as e:
            self._log('登录异常：%s' % str(e).split('\n')[0][:120], 'err')
        finally:
            self.ui(lambda: self.btn_acct_login.configure(state='normal'))

    def _on_login_ok(self, name):
        self.logged_in = True
        self.user_name = name
        self._set_acct_state('● 已登录 %s' % (name or ''), '#1a7f37')
        self._log('✓ 登录成功%s' % (('：' + name) if name else ''), 'ok')
        self.var_code.set('')
        self.lbl_captcha.configure(image='', text='已登录', width=16, height=2)
        self.root.after(300, self._refresh)

    def _acct_switch(self):
        """换账号：清掉本地登录态和已存密码，回到未登录"""
        if self.worker and self.worker.is_alive():
            self._log('任务运行中，先停止再换账号', 'warn')
            return
        if not messagebox.askyesno(APP_NAME, '退出当前账号并清空已保存的密码？\n（重新登录时填新账号即可）'):
            return
        self._close_login_driver()
        try:
            if os.path.exists(COOKIE_PATH):
                os.remove(COOKIE_PATH)
        except Exception:
            pass
        save_account('', '', False)
        self.var_pwd.set('')
        self.var_code.set('')
        self.var_remember.set(False)
        self.logged_in = False
        self.user_name = ''
        self._set_acct_state('● 未登录')
        self.lbl_captcha.configure(image='', text='点「换一张」获取', width=16, height=2)
        self._log('已退出登录，请填写新账号后点「登录」', 'warn')

    def _login(self):
        self._acct_browser()

    def _refresh(self):
        if self.worker and self.worker.is_alive():
            self._log('正在学习/暂停中，刷新会打断当前进度。先点「停止」再刷新', 'warn')
            return
        self._save_cfg()
        self._close_login_driver()
        self._log('读取培训包与课件列表…')
        threading.Thread(target=self._refresh_worker, daemon=True).start()

    def _refresh_worker(self):
        own = self.driver is None          # 没有现成会话才自己开浏览器
        d = None
        if own and not BROWSER_LOCK.acquire(timeout=8):
            self._log('浏览器正忙，稍后再刷新', 'warn')
            return
        try:
            if own:
                d = make_driver(headless=True)
            else:
                d = self.driver

            d.get(ENTRY)
            wait_left_login(d, 8)
            if is_login_page(d) and own:
                # 自建浏览器：试试用上次保存的 cookie 恢复
                try:
                    d.get(BASE + '/areas/exercise/images/bx.png')
                    time.sleep(0.4)
                except Exception:
                    pass
                restore_cookies(d)
                d.get(ENTRY)
                wait_left_login(d, 10)

            if is_login_page(d):
                self._log('未登录：请在「账号」区填账号密码登录，或点「扫码登录」', 'err')
                self.ui(lambda: self._set_acct_state('● 未登录'))
                self.ui(lambda: setattr(self, 'logged_in', False))
                return

            # 进项目学习区（密码登录后必须这一步）
            if 'ExerciseHome/index' not in (d.current_url or ''):
                ok = enter_project(d, prefer=self.cfg.get('pkg_name') or '')
                self._log('进入项目学习区：%s（%s）' % ('成功' if ok else '失败', (d.current_url or '')[:60]))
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
            if not plans:
                self._log('首页没解析到学习计划，当前页面：%s' % (d.current_url or '')[:80], 'warn')
            self.plans = plans
            uname = page_user_name(d)
            self.ui(self._apply_plans, plans, pkg, uname)
            if plans:
                self._refresh_list(d, self.cfg.get('plan_id') or plans[0]['id'])
        except Exception as e:
            self._log('刷新失败：%s' % str(e).split(chr(10))[0][:120], 'err')
        finally:
            if own:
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
        self.ui(self._apply_list, arr, done)

    def _apply_plans(self, plans, pkg, uname=''):
        self.plans = plans
        if pkg:
            self.cfg['pkg_name'] = pkg
            save_json(CFG_PATH, self.cfg)
        self.lbl_pkg.configure(text='培训包：%s' % (pkg or '未读取'))
        if uname:
            self.logged_in = True
            self.user_name = uname
            self._set_acct_state('● 已登录 %s' % uname, '#1a7f37')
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
        self.engine = Engine(self.cfg, self._log, self._on_state,
                             driver=self.driver, on_face=self._on_face)
        self.btn_start.configure(state='disabled')
        self.btn_stop.configure(state='normal')
        self.btn_pause.configure(state='normal', text='暂停')
        self.btn_acct_login.configure(state='disabled')
        self.btn_acct_qr.configure(state='disabled')
        self.btn_acct_switch.configure(state='disabled')
        self.btn_captcha.configure(state='disabled')
        self.btn_refresh.configure(state='disabled')
        self.btn_scan.configure(state='disabled')
        self.worker = threading.Thread(target=self._engine_thread, daemon=True)
        self.worker.start()

    def _scan_batch(self):
        if self.worker and self.worker.is_alive():
            return
        self._save_cfg()
        if not self.cfg.get('plan_id'):
            messagebox.showwarning(APP_NAME, '请先「刷新列表」并选择学习计划')
            return
        self.engine = Engine(self.cfg, self._log, self._on_state,
                             driver=self.driver, on_face=self._on_face)
        self.btn_start.configure(state='disabled')
        self.btn_scan.configure(state='disabled')
        self.btn_refresh.configure(state='disabled')
        self.btn_acct_login.configure(state='disabled')
        self.btn_stop.configure(state='normal')
        self.worker = threading.Thread(target=self._scan_thread, daemon=True)
        self.worker.start()

    def _scan_thread(self):
        done = 0
        try:
            done = self.engine.scan_batch(int(self.cfg.get('max_per_run') or 10)) or 0
        except Exception as e:
            self._log('批量扫码异常：%s' % str(e).split(chr(10))[0][:120], 'err')
        finally:
            self.ui(self._on_finish)
        if done and self.cfg.get('auto_learn_after_scan', True):
            self._log('✓ 已解锁 %d 个，5 秒后自动开始学习（点「停止」可取消）' % done, 'ok')
            for _ in range(10):
                time.sleep(0.5)
                if self.engine and self.engine.stop_flag:
                    self._log('已取消自动开始')
                    return
            self.worker = None          # 让 _start 的存活检查放行
            self.ui(self._start)

    def _engine_thread(self):
        try:
            self.engine.run()
        finally:
            self.ui(self._on_finish)

    def _on_finish(self):
        self._apply_face('hide', {})
        self.btn_start.configure(state='normal')
        self.btn_scan.configure(state='normal')
        self.btn_stop.configure(state='disabled')
        self.btn_pause.configure(state='disabled', text='暂停')
        self.btn_acct_login.configure(state='normal')
        self.btn_acct_qr.configure(state='normal')
        self.btn_acct_switch.configure(state='normal')
        self.btn_captcha.configure(state='normal')
        self.btn_refresh.configure(state='normal')
        self.status.configure(text='已结束')
        if self.engine:
            self._log('本轮完成 %d 个，跳过需人脸 %d 个' % (self.engine.run_done, self.engine.skipped_face), 'ok')
            if self.engine.skipped_face and self.engine.run_done == 0:
                self._log('提示：取消勾选「不扫码」再点开始，扫一次码就能连续学下去', 'warn')

    # ---- 人脸识别窗口 ----
    def _on_face(self, action, payload):
        self.ui(self._apply_face, action, payload)

    def _build_face_win(self):
        if getattr(self, 'face_win', None) and self.face_win.winfo_exists():
            return
        w = tk.Toplevel(self.root)
        w.title('人脸识别')
        w.configure(bg='#ffffff')
        w.geometry('420x600')
        w.resizable(False, False)
        w.protocol('WM_DELETE_WINDOW', lambda: None)
        self.face_win = w
        self.face_name = ''

        tk.Label(w, text='人脸识别', bg='#ffffff', fg='#111318',
                 font=('Microsoft YaHei UI', 13, 'bold')).pack(anchor='w', padx=18, pady=(14, 2))
        self.face_title = tk.Label(w, text='', bg='#ffffff', fg='#6b7484',
                                   font=('Microsoft YaHei UI', 9), wraplength=380, justify='left')
        self.face_title.pack(anchor='w', padx=18)
        self.face_prog_lbl = tk.Label(w, text='', bg='#ffffff', fg='#2f7cff',
                                      font=('Microsoft YaHei UI', 11, 'bold'))
        self.face_prog_lbl.pack(anchor='w', padx=18, pady=(4, 0))

        tip = chr(10).join([
            '1. 打开手机「掌上华医 / 华医网」APP',
            '2. 登录后点首页右上角「扫一扫」',
            '3. 扫描下方二维码完成人脸识别，成功后自动继续',
        ])
        tk.Label(w, text=tip, bg='#ffffff', fg='#4a5568', justify='left',
                 font=('Microsoft YaHei UI', 9)).pack(anchor='w', padx=18, pady=(10, 8))

        box = tk.Frame(w, bg='#ffffff')
        box.pack(pady=(0, 6))
        self.face_img_lbl = tk.Label(box, bg='#ffffff', width=300, height=300)
        self.face_img_lbl.pack()

        self.face_status = tk.Label(w, text='', bg='#ffffff', fg='#2f7cff',
                                    font=('Microsoft YaHei UI', 10, 'bold'))
        self.face_status.pack(pady=(4, 10))

        btns = tk.Frame(w, bg='#ffffff')
        btns.pack(pady=(0, 14))
        ttk.Button(btns, text='复制二维码', command=self._face_copy).pack(side='left', padx=4)
        ttk.Button(btns, text='刷新二维码', command=self._face_refresh).pack(side='left', padx=4)
        ttk.Button(btns, text='跳过这个课件', command=self._face_skip).pack(side='left', padx=4)

    def _labeled_qr(self, name):
        """把课件名和时间印在二维码上方，避免发错/扫错"""
        try:
            from PIL import Image, ImageDraw, ImageFont
            src = os.path.join(DATA_DIR, 'face_qr.png')
            qr = Image.open(src).convert('RGB').resize((720, 720), Image.NEAREST)
            title = '《%s》' % (name or '')
            if len(title) > 26:
                title = title[:25] + '…》'
            sub = '华医网人脸识别  ' + datetime.datetime.now().strftime('%m-%d %H:%M:%S')
            W, TOP, BOT = 800, 104, 74
            canvas = Image.new('RGB', (W, 720 + TOP + BOT), 'white')
            canvas.paste(qr, ((W - 720) // 2, TOP))
            d = ImageDraw.Draw(canvas)
            f1 = ImageFont.truetype('C:/Windows/Fonts/msyh.ttc', 30)
            f2 = ImageFont.truetype('C:/Windows/Fonts/msyh.ttc', 20)
            for text, font, y, color in [(title, f1, 26, (20, 24, 34)), (sub, f2, 70, (120, 128, 144))]:
                bb = d.textbbox((0, 0), text, font=font)
                d.text(((W - (bb[2] - bb[0])) // 2, y), text, font=font, fill=color)
            out = os.path.join(DATA_DIR, 'face_qr_labeled.png')
            canvas.save(out)
            return out
        except Exception:
            return os.path.join(DATA_DIR, 'face_qr.png')

    def _face_copy(self):
        """把带课件名的二维码图放进剪贴板，可直接 Ctrl+V 粘贴发送"""
        path = os.path.join(DATA_DIR, 'face_qr.png')
        if not os.path.exists(path):
            self.face_status.configure(text='还没有二维码，等一下再试')
            return
        path = self._labeled_qr(getattr(self, 'face_name', ''))
        try:
            ps = (
                'Add-Type -AssemblyName System.Windows.Forms;'
                'Add-Type -AssemblyName System.Drawing;'
                '$p = "%s";'
                '$img = [System.Drawing.Image]::FromFile($p);'
                '[System.Windows.Forms.Clipboard]::SetImage($img);'
                '$img.Dispose();'
                'if ([System.Windows.Forms.Clipboard]::ContainsImage()) { "OK" } else { "FAIL" }'
            ) % path.replace(os.sep, '/')
            r = subprocess.run(['powershell', '-STA', '-NoProfile', '-Command', ps],
                               capture_output=True, text=True, timeout=25)
            if 'OK' in (r.stdout or ''):
                self.face_status.configure(text='✓ 二维码已复制，Ctrl+V 直接粘贴发送')
            else:
                self.face_status.configure(
                    text='复制失败：%s' % ((r.stdout or r.stderr or '').strip()[:60] or '未知'))
        except Exception as e:
            self.face_status.configure(text='复制失败：%s' % str(e)[:60])

    def _face_refresh(self):
        if self.engine:
            self.engine.face_refresh = True
        self.face_status.configure(text='正在刷新二维码…')

    def _face_skip(self):
        if self.engine:
            self.engine.face_skip = True
        self.face_status.configure(text='已跳过')

    def _apply_face(self, action, payload):
        if action == 'show':
            self._build_face_win()
            self.face_name = payload.get('name', '')
            self.face_title.configure(text='《%s》需要人脸识别' % self.face_name)
            if getattr(self, 'face_prog_lbl', None):
                self.face_prog_lbl.configure(text=payload.get('progress') or '')
            self._set_face_img(payload.get('img') or '')
            self.face_win.deiconify()
            self.face_win.lift()
            try:
                self.face_win.attributes('-topmost', True)
                self.face_win.after(500, lambda: self.face_win.attributes('-topmost', False))
            except Exception:
                pass
        elif action == 'status':
            if getattr(self, 'face_win', None) and self.face_win.winfo_exists():
                self.face_status.configure(text=payload.get('text', ''))
        elif action == 'hide':
            if getattr(self, 'face_win', None) and self.face_win.winfo_exists():
                self.face_win.withdraw()

    def _set_face_img(self, data_url):
        try:
            b64 = data_url.split(',', 1)[1]
            path = os.path.join(DATA_DIR, 'face_qr.png')
            with open(path, 'wb') as f:
                f.write(base64.b64decode(b64))
            img = tk.PhotoImage(file=path)
            n = max(1, img.width() // 300)
            if n > 1:
                img = img.subsample(n)
            self._face_img = img
            self.face_img_lbl.configure(image=img, width=img.width(), height=img.height())
        except Exception as e:
            self.face_status.configure(text='二维码加载失败：%s' % e)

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
        self.ui(self._apply_state, kw)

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

    def ui(self, fn, *args):
        """工作线程改界面只能走这里：Tk 不允许跨线程碰控件"""
        try:
            self._uiq.put((fn, args))
        except Exception:
            pass

    def _tick(self):
        try:
            while True:
                fn, args = self._uiq.get_nowait()
                try:
                    fn(*args)
                except Exception:
                    pass
        except queue.Empty:
            pass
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


_INSTANCE_SOCK = None


def single_instance():
    """同一个 chrome profile 只能给一个程序用，第二个实例直接挡住"""
    global _INSTANCE_SOCK
    sk = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    try:
        sk.bind(('127.0.0.1', 51888))
        sk.listen(1)
        _INSTANCE_SOCK = sk
        return True
    except OSError:
        return False


def main():
    ensure_dir()
    if not single_instance():
        r = tk.Tk()
        r.withdraw()
        messagebox.showinfo(APP_NAME, '程序已经在运行了，看一下任务栏。'
                                      '（同一个浏览器配置只能给一个实例用）')
        r.destroy()
        return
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
