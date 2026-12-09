/*
 * 华医网（掌上华医）学习加速脚本 - Loon
 * ------------------------------------------------------------
 * 功能：
 *   1. 解锁课件播放速度限制（默认最高 3.0x，可配置）
 *   2. 解锁进度条拖动（if_processbar_able）
 *   3. 关闭课件内人脸识别提示字段（服务端强校验仍可能存在）
 *   4. 关闭多终端互踢（避免手机/电脑同时学习被踢）
 *   5. 学习心跳重放：insertStudyProcess 每次额外重放 N 份（服务器接受同签名重放）
 *
 * 说明：
 *   - 请求体里的 sign 是服务端签名，直接改 play_time 会报「签名验证不一致」(40008)，
 *     所以本脚本不篡改请求参数，只做「同请求重放」与「响应字段解锁」。
 *   - 心跳重放是否计入进度取决于服务端策略，建议从 2~3 份起观察进度。
 *
 * 作者：Seagull
 */

const CONFIG = {
  heartbeatRepeat: 3,   // 每次 insertStudyProcess 额外重放次数（0 = 关闭）
  maxSpeed: "20.0",     // 最高倍速
  speedList: ["2.0", "4.0", "8.0", "10.0", "20.0"], // UI 可选倍率
  unlockSeek: true,     // 解锁进度条拖动
  hideFace: true        // 关闭课件内人脸提示字段（不是绕过服务端验证）
};

const isResponse = typeof $response !== "undefined";

function walkFaceFields(obj) {
  if (!obj || typeof obj !== "object") return;
  for (const k of Object.keys(obj)) {
    const v = obj[k];
    if (/^if_.*face/i.test(k)) {
      obj[k] = 0;
    } else if (k === "facePointTimes") {
      obj[k] = [];
    } else if (v && typeof v === "object") {
      walkFaceFields(v);
    }
  }
}

if (!isResponse) {
  // ================= 请求阶段：学习心跳重放 =================
  try {
    if (/\/VideoPlayLog\/insertStudyProcess/.test($request.url) && CONFIG.heartbeatRepeat > 0) {
      const req = {
        url: $request.url,
        headers: $request.headers || {},
        body: $request.body || ""
      };
      for (let i = 0; i < CONFIG.heartbeatRepeat; i++) {
        $httpClient.post(req, function () {});
      }
    }
  } catch (e) {}
  $done({});
} else {
  // ================= 响应阶段：字段解锁 =================
  let data;
  try {
    data = JSON.parse($response.body);
  } catch (e) {
    $done({});
  }
  if (!data || typeof data !== "object") $done({});

  const url = $request.url;

  if (/CourseInfo\/getCourseWareControl/.test(url)) {
    const b = data.body || {};
    if (CONFIG.unlockSeek) {
      b.if_processbar_able = 1;
      b.if_processbar_able_original = 1;
    }
    b.if_rate_play_limit = 0;
    b.rate_play_limit_num = parseFloat(CONFIG.maxSpeed) || 20.0;
    b.ratePlayLimitNum = parseFloat(CONFIG.maxSpeed) || 20.0;
    if (b.videoSpeed) {
      b.videoSpeed.isSpeed = "1";
      b.videoSpeed.playSpeed = CONFIG.speedList;
    }
    if (CONFIG.hideFace) {
      b.if_face_recognition_show = 0;
      b.if_face_course_ware_play = 0;
      b.if_random_face_recognition_show = 0;
      b.facePointTimes = [];
      b.if_verify_view_time = 0;
    }
    b.if_deny_multiterminal_play = "0";
    data.body = b;
  } else if (/CourseInfo\/getCourseInfo/.test(url)) {
    const ci = (data.body && data.body.course_info) || {};
    if (ci.videoSpeed) {
      ci.videoSpeed.isSpeed = "1";
      ci.videoSpeed.playSpeed = CONFIG.speedList;
    }
    if (CONFIG.hideFace) walkFaceFields(data.body);
  } else if (/siteserver202406111\/checkEducationWorkComplete/.test(url)) {
    if (data && typeof data === "object") data.data = true;
  } else if (/courseWare\/getCourseWareIsPlay/.test(url)) {
    if (data.body === 0 || data.body === "0") data.body = 1;
  } else if (CONFIG.hideFace) {
    walkFaceFields(data.body || {});
  }

  $done({ body: JSON.stringify(data) });
}
