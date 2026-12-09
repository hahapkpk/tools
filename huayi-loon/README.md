# 华医网 Loon 学习加速插件

掌上华医（91huayi.com）课程学习加速的 Loon 插件。基于实测抓包（2026-12，iOS 华医网 4.91.13）编写。

## 文件

| 文件 | 用途 |
|---|---|
| `91huayi-speed.plugin` | Loon 插件（含规则 + MITM 配置） |
| `91huayi-speed.js` | Loon 脚本主体 |

## 功能

1. **倍速解锁** — `getCourseWareControl` 响应改写：
   - `if_rate_play_limit: 0`
   - `rate_play_limit_num: 20.0`
   - `videoSpeed.isSpeed = "1"`，`playSpeed` 提供 `2.0/4.0/8.0/10.0/20.0`
2. **进度条解锁** — `if_processbar_able: 1`（部分课件可拖动）
3. **人脸提示屏蔽** — `if_face_recognition_show` / `if_face_course_ware_play` / `if_random_face_recognition_show` 置 0（仅隐藏客户端提示，服务端强校验不受影响）
4. **多终端互踢关闭** — `if_deny_multiterminal_play: "0"`
5. **学习心跳重放** — 对 `POST /zshy/common/v1/VideoPlayLog/insertStudyProcess` 每次额外重放 `heartbeatRepeat` 份（默认 3）。服务器对同一签名重放返回 `{"code":0,"message":"ok"}`（已实测），是否计入进度以实际课程进度为准，建议先设 2 观察。

## 安装（Loon）

1. Loon → 配置 → 插件 → 添加插件，填入插件地址（raw GitHub 链接）
2. 或者把 `.plugin` 与 `.js` 放到 Loon 的脚本目录，修改 `script-path` 为本地文件名
3. 确保 MITM 证书已安装并信任（Loon → 证书管理）
4. 打开「掌上华医」App，进入课程播放页

## 配置

编辑 `91huayi-speed.js` 顶部 `CONFIG`：

```js
const CONFIG = {
  heartbeatRepeat: 3,   // 心跳重放份数，0 = 关闭
  maxSpeed: "20.0",
  speedList: ["2.0", "4.0", "8.0", "10.0", "20.0"],
  unlockSeek: true,
  hideFace: true
};
```

## 已知限制

- 请求体 `sign` 为服务端签名，直接改 `play_time` 会返回 `40008 签名验证不一致`，因此不做请求参数篡改。
- 人脸验证出现在**课程学习完毕后的身份认证环节**（App「学习完毕 → 刷脸身份认证 → 课后习题」）。该环节的接口尚未抓到，抓到后会补充对应规则。
- 本插件仅用于学习研究，使用风险自负。
