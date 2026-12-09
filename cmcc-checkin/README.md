# 中国移动每日签到（Loon）

每天 07:00 通过 Loon 自动完成中国移动 APP 签到，成功或失败都会发送 iOS 通知。

## 安装

在 Loon → 配置 → 插件 → 添加插件，填入以下任一地址：

- jsDelivr：`https://cdn.jsdelivr.net/gh/hahapkpk/tools@main/cmcc-checkin/cmcc-checkin.plugin`
- GitHub raw：`https://raw.githubusercontent.com/hahapkpk/tools/main/cmcc-checkin/cmcc-checkin.plugin`

要求 Loon 3.5.1 (983) 或更高版本。

## 首次配置

安装插件后，在插件参数中填写：

| 参数 | 说明 |
| --- | --- |
| `jwtToken` | 抓包 `appTokenLogin` 请求体中的 `jwtToken` |
| `token` | 抓包 `appTokenLogin` 请求体中的 `token` |
| `yx` | 签到页 URL 中的 `yx` 参数 |
| `userCheckId` | 抓包 `appTokenLogin` 请求体中的 `userCheckId` |
| `provinceCode` | 默认 `270`（湖北） |
| `cityCode` | 默认 `0712`（孝感） |
| `node` | 默认 `DIRECT`；也可填 Loon 节点名 |
| `cronExpression` | 默认 `0 7 * * *`，即每天 07:00 |
| `enabled` | 启用开关 |
| `force` | 更新凭据后如未生效，打开一次再运行 |

保存后，在 Loon 的脚本列表里点“中国移动签到（手动测试）”先运行一次。今天已经签到过时，通知会显示“今日已签到”；次日 07:00 的定时任务会显示“签到成功”。

## 说明

- 凭据只保存在本机 Loon 的 `$persistentStore`，不会写入仓库。
- `jwtToken` 每次登录会轮换，脚本会自动保存新值；插件参数里的旧值不会覆盖新值，除非你修改参数或打开 `force`。
- Loon 的 Cron 依赖 Loon/VPN 保持运行；iOS 后台调度可能有延迟，不保证精确到秒。
- 不要同时让电脑端和手机端在 07:00 使用同一份 `jwtToken` 签到，可能互相轮换导致失败。建议只保留一个主签到端，另一端作为手动备用。
