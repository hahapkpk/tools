# 中国移动每日签到（Loon）

每天 06:00-11:30 每 30 分钟通过 Loon 自动重试中国移动 APP 签到，成功后当天不再重复执行，并自动领取累计/连签奖励。只在最终结果（签到成功、今日已签到、重试结束失败）时通知一次，登录、刷新会话等中间步骤只写 Loon 日志。

## 安装

在 Loon → 配置 → 插件 → 添加插件，填入以下任一地址：

- jsDelivr 固定版本（推荐，避免 CDN 缓存）：`https://cdn.jsdelivr.net/gh/hahapkpk/tools@39f0931/cmcc-checkin/cmcc-checkin.plugin`
- jsDelivr：`https://cdn.jsdelivr.net/gh/hahapkpk/tools@main/cmcc-checkin/cmcc-checkin.plugin`
- GitHub raw：`https://raw.githubusercontent.com/hahapkpk/tools/main/cmcc-checkin/cmcc-checkin.plugin`

要求 Loon 3.5.1 (983) 或更高版本。

## 首次配置

安装插件后，先信任 Loon 证书，并保持 MITM 开启。打开一次中国移动 App 的登录页或签到页，`cmcc-capture.loon.js` 会自动抓取 `appTokenLogin` 请求，把以下内容写入 Loon 的 `$persistentStore`，**不需要手工填写**：

| 自动抓取项 | 来源 |
| --- | --- |
| `jwtToken` | `appTokenLogin` 请求体 |
| `token` | `appTokenLogin` 请求体 |
| `yx` | `Referer`、请求 URL 或 Cookie 中的 `yx` |
| `userCheckId` | `appTokenLogin` 请求体 |
| `provinceCode` | `appTokenLogin` 请求体；未抓到时回退 `270` |
| `cityCode` | `appTokenLogin` 请求体；未抓到时回退 `0712` |
| `activityId` | 签到页 `Referer` 或 `actUrl` 中 `qwhdmark` 后的数字 |
| `channelId` | 签到页 `Referer` 或 `actUrl` 中的 `channelId` |
| `domarkUrl` | 实际签到接口地址；未抓到时使用默认 `mark31` 接口 |

插件参数里仍保留手工填写入口，作为抓取失败时的回退：

| 参数 | 说明 |
| --- | --- |
| `jwtToken` | 可留空；自动抓取失败时填 `appTokenLogin` 请求体中的 `jwtToken` |
| `token` | 可留空；自动抓取失败时填 `appTokenLogin` 请求体中的 `token` |
| `yx` | 可留空；自动抓取失败时填签到页 URL 中的 `yx` 参数 |
| `userCheckId` | 可留空；自动抓取失败时填 `appTokenLogin` 请求体中的 `userCheckId` |
| `provinceCode` | 留空自动抓取；抓取失败时手工填写 |
| `cityCode` | 留空自动抓取；抓取失败时手工填写 |
| `activityId` | 留空自动抓取；抓取失败时填签到页 `qwhdmark` 后的数字 |
| `channelId` | 留空自动抓取；抓取失败时填签到页 URL 中的 `channelId` |
| `node` | 默认 `DIRECT`；也可填 Loon 节点名 |
| `cronExpression` | 默认 `*/30 6-11 * * *`，即 06:00-11:30 每 30 分钟重试一次 |
| `keepaliveCron` | 默认 `5 * * * *`，即每小时第 5 分钟刷新一次 App 会话 |
| `keepaliveEnabled` | 默认开启；关闭后不再自动保活 |
| `enabled` | 启用开关 |
| `force` | 更新凭据后如未生效，打开一次再运行 |

保存后，打开一次中国移动 App 的登录页或签到页，让脚本保存登录凭据、活动信息和 `refreshSession` 模板；然后在 Loon 的脚本列表里点“中国移动签到（手动测试）”运行一次。今天已经签到过但还没领奖时，会静默补领，最终只发一条“今日已签到”；次日起 06:00 的定时任务会开始重试，成功时发一条“签到成功”。

如果签到活动不在默认的 `mark31` 接口上，在 App 里手动签到一次，脚本会自动记录实际使用的 `domark` 地址，后续定时任务沿用该地址。

`cmcc-capture.loon.js` 依赖 Loon 的 HTTPS 解密：请在 Loon 中安装并信任证书，且保持 `client.app.coc.10086.cn` 和 `wx.10086.cn` 的 MITM 开关开启。若该 App 有证书固定导致抓不到，可手工填写插件里的 `jwtToken`、`token`、`yx`、`userCheckId` 作为回退。

## 说明

- 凭据只保存在本机 Loon 的 `$persistentStore`，不会写入仓库。
- 运行“手动测试”时，Loon 日志会显示 `jwtToken`、`token`、`yx`、`userCheckId`、省份、城市、活动、渠道、签到接口的状态（已获取/缺失），不会显示完整令牌；失败通知只在重试窗口结束或配置缺失时发送一次。
- Loon 没有向插件参数输入框回写数据的接口；想查看实际保存的值，可在 Loon 的“数据持久化”页面查看 `cmcc_` 开头的键值。
- `jwtToken` 每次登录会轮换，脚本会自动保存新值；插件参数里的旧值不会覆盖新值，除非你修改参数或打开 `force`。
- 登录顺序是 jwt → token → refreshSession 后续期 token；旧 jwt 过期不会直接导致签到失败。
- `cmcc-keepalive.loon.js` 每小时重放一次 App 的 `refreshSession`，保持 App 会话不过夜失效；频率过高会触发服务端 429 限流，因此不要改回每 10 分钟。若手机长期关机、App 被卸载重装，或通知提示登录状态过期，需要打开 App 重新登录后抓一次。
- 主签到成功或返回“今日已签到”后，会把日期写入 `cmcc_checkin_date`；随后读取 `taskAwardChance` / `accumulateTaskInfo` / `fullmarkTask`，对已达标未领取的奖励 POST `/mark31/taskAward/{id}`，成功或确认已领取后写入 `cmcc_claim_date`。当天后续重试直接跳过；登录态失效、刷新会话失败、签到页临时异常等中间失败只写日志，11:30 重试结束后才通知一次。
- 如果当天已经签到、只是补领奖励，脚本会先重新走 `qwhdsso` 登录并打开签到页拿新的 `QWHD_SESSION_TOKEN`，再查 `markstatus`。这样不会因为旧会话返回 `GOTO_LOGIN` 而跳过领奖。
- `domark` 只负责签到；App 签到后弹出的“500M 日包流量券”等累计/连签奖励属于 `taskAward` 领取动作。脚本现在会自动完成这一步，通知里会显示“领取成功：500MB日包流量券”之类的奖品名。
- 通知只有三类：签到成功、今日已签到、重试结束失败。`PRIZE_NO_CONFIG`（未配置对应奖品）会显示为“签到成功但未配置奖品”，不会把原始 JSON 响应塞进通知。
- Loon 的 Cron 依赖 Loon/VPN 保持运行；iOS 后台调度可能有延迟，不保证精确到秒。
- 不要同时让电脑端和手机端在 06:00-11:30 使用同一份 `jwtToken` 签到，可能互相轮换导致失败。建议只保留一个主签到端，另一端作为手动备用。

## 分享给其他人

- 每人安装同一个插件地址，各自打开一次中国移动 App 完成抓取即可；省份、城市、活动、渠道和签到接口都按各自账号自动记录。
- **不要分享自己的 `jwtToken`、`token`、`yx`、`userCheckId` 或 Cookie**，这些等同于账号登录态。
- 不同省份/不同活动的签到页 `activityId`、`channelId` 可能不同；只要抓取到一次签到页请求，脚本就会自动使用对应值。
- 对方的 Loon 同样需要安装并信任证书、开启 `wx.10086.cn` 和 `client.app.coc.10086.cn` 的 MITM。

## 周三充值日连续打卡（可选）

这是另一个独立活动，和上面的每日签到插件分开安装、互不影响。

- 安装地址：`https://cdn.jsdelivr.net/gh/hahapkpk/tools@c871b86/cmcc-checkin/cmcc-wedrecharge.plugin`
- 默认 `06:00-11:30` 每 30 分钟重试一次，复用主插件保存的 `jwtToken`、`token`、`yx`、`userCheckId`；成功后在 `cmcc_wed_signed_date` 记录当天日期，后续重试直接跳过。
- 登录态失效、`GWT_LIMITED`、`[FL]`、活动太火爆等中间失败只写日志，下一轮继续重试；11:30 仍未成功才发一次失败通知。
- `querySignActInfo` 返回 `isTodaySign=0` 且 `rdStatus=4` 时视为今日已打卡，只发一条“今日已签到”，不再补打卡或领奖。
- 流程：登录 `qwhdsso` → 打开 `act-wedrecharge` 活动页 → `_pub/rec_login` 注册活动会话 → `signFinishTask` → 用 `querySignActInfo` 的 `isTodaySign=1` 确认成功。
- `llym` 可能早已完成（`status=2`），只报它不会把今天签上；脚本回读未签时会自动补一个未完成的 `taskType=5` 打卡任务（`ljdk2/4/6/7`），最多写两次，不碰充值/邀请类任务。
- 默认参数：活动 `1024101716`、`pageId=1849008675699650560`、`channelId=P00000144919`、`taskId=llym`；如果活动页变化，可在插件参数中修改。
- 插件自带 `appTokenLogin` 抓取规则；如果主插件已经抓过凭据，可以直接运行手动测试。

## 参考项目

- [mli84/cmcc-auto-checkin](https://github.com/mli84/cmcc-auto-checkin)：功能最全的 Python 实现，覆盖每日签到、周三充值日、AI豆等；用 `uamonekeylogin/autoLogin` 现签会话解决登录态闲置过期，`t` 票据约 30 天需重抓一次。
- [yuriyoung997/cmcc-auto-signin](https://github.com/yuriyoung997/cmcc-auto-signin)：福建版，`cmcc_wed.py` 记录了 `llym` 与 `ljdk*` 的实测差异，并先调 `_pub/rec_login` 注册活动插件会话。
- [wsng911/CMCC-sign](https://github.com/wsng911/CMCC-sign)：同一套 Python 脚本的青龙面板版本，适合有青龙/容器环境的场景。
- [ran2360/cmcc-signin](https://github.com/ran2360/cmcc-signin)：Loon 插件思路，仓库当前没有可读取文件，未能核对实现。
