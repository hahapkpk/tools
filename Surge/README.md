# Surge iOS 6

[v4 主配置模板](Config/Surge6.conf) · [可选模块](Modules/) · [移动脚本](Scripts/)

模板使用 example.invalid 占位，导入前请在本地替换为自己的节点，添加个人分流并检查各组选择。请勿提交个人配置、机场订阅、节点密码、证书材料、登录态和密钥。原 Loon 文件仍可独立使用。

## 安装

1. 在 Surge iOS 6 中导入已填好节点的本地配置，选择规则模式。登录内置 Tailscale，按需在管理端批准新设备。
2. 在 Surge 内生成新的 CA，按 iOS 提示安装并信任。只在自己的设备上开启需要的 HTTPS 解密及脚本功能。先审阅脚本和域名，外部脚本会按各自上游更新。
3. v4 主配置不含插件。按需打开 [独立模块地址清单](Modules.txt)，复制单个完整 HTTPS 地址，在 Surge 模块页从 URL 安装并启用。旧版内嵌配置不要再叠加这些模块。模块规则优先于主配置，Telegram 模块需要同名策略组。
4. 中国移动脚本沿用原签到及保活时段。导入后用自己的中国移动 App 进入签到页，再从 Surge 手动运行签到检查结果。登录态保存在本机。登录处理只在移动签到模块注册，首次使用周三活动前请先启用移动签到并打开签到页。周三充值日活动是活动打卡，按原逻辑每日检查。脚本不执行充值付款。切换客户端时避免重复签到。
5. Siri.LLM 的模型密钥在本人设备填写。Sub-Store 只包含按需处理请求的两条脚本，不附加同步或定时生成任务。单独使用 B 站模块时保留默认参数即可。

## 模块与来源

| 功能 | 建议状态 | 文件 | 来源 |
|---|---|---|---|
| Siri大模型 | 启用 | [SiriLLM](Modules/SiriLLM.sgmodule) | [原生版](https://raw.githubusercontent.com/githubdulong/Script/master/BabyBackup/siri-llm/Siri.LLM.sgmodule) |
| ScriptHub | 启用 | [ScriptHub](Modules/ScriptHub.sgmodule) | [原生版](https://raw.githubusercontent.com/Script-Hub-Org/Script-Hub/main/modules/script-hub.surge.sgmodule) |
| Sub-Store | 启用 | [SubStore](Modules/SubStore.sgmodule) | [原生版](https://raw.githubusercontent.com/sub-store-org/Sub-Store/master/config/Surge.sgmodule) |
| 墨迹天气 | 启用 | [Moji](Modules/Moji.sgmodule) | [原始插件](https://raw.githubusercontent.com/hahapkpk/js/main/main/MoJiWeather_AdBlock_V10.lpx) |
| 小蚁智能 | 启用 | [YiHome](Modules/YiHome.sgmodule) | [原始插件](https://raw.githubusercontent.com/hahapkpk/js/main/main/YiHome_AdBlock.plugin) |
| OpenBot分流 | 停用 | [OpenBot-Split](Modules/OpenBot-Split.sgmodule) | [原始插件](https://raw.githubusercontent.com/hahapkpk/tools/main/openbot-loon/OpenBot-JP-C-Split.lpx) |
| 移动签到 | 启用 | [CMCC](Modules/CMCC.sgmodule) | [原始插件](https://cdn.jsdelivr.net/gh/hahapkpk/tools@dfc4e3d/cmcc-checkin/cmcc-checkin.plugin) |
| 移动周三充值 | 启用 | [CMCC-Wednesday](Modules/CMCC-Wednesday.sgmodule) | [原始插件](https://cdn.jsdelivr.net/gh/hahapkpk/tools@dfc4e3d/cmcc-checkin/cmcc-wedrecharge.plugin) |
| OpenBot代理 | 停用 | [OpenBot-Global](Modules/OpenBot-Global.sgmodule) | [原始插件](https://raw.githubusercontent.com/hahapkpk/tools/refs/heads/main/openbot-loon/OpenBot-JP-B-Proxy.lpx) |
| OpenBot直连 | 停用 | [OpenBot-WebRTC](Modules/OpenBot-WebRTC.sgmodule) | [原始插件](https://raw.githubusercontent.com/hahapkpk/tools/refs/heads/main/openbot-loon/OpenBot-WebRTC-Fix.lpx) |
| Grok | 停用 | [Grok](Modules/Grok.sgmodule) | [原始插件](https://raw.githubusercontent.com/hahapkpk/tools/cursor/grok-loon-rules-17ed/grok-loon/Grok.plugin) |
| 哔哩哔哩 | 启用 | [Bilibili](Modules/Bilibili.sgmodule) | [原生版](https://raw.githubusercontent.com/ifflagged/Romeo/main/Modules/Surge/sooyaaabo/Beta/Bilibili.sgmodule) |
| Telegram分流 | 启用 | [Telegram](Modules/Telegram.sgmodule) | [原始插件](https://raw.githubusercontent.com/hahapkpk/js/main/loon/Telegram.plugin) |
| 腾讯文档 | 停用 | [TencentDocs](Modules/TencentDocs.sgmodule) | [原始插件](https://raw.githubusercontent.com/hahapkpk/js/refs/heads/main/main/TencentDocs_AdBlock.plugin) |
| 凤凰新闻 | 停用 | [iFeng](Modules/iFeng.sgmodule) | [原始插件](https://raw.githubusercontent.com/hahapkpk/js/refs/heads/main/main/iFengNews_AdBlock.plugin) |
| 咪咕去广告 | 停用 | [MiguAds](Modules/MiguAds.sgmodule) | [原生版](https://raw.githubusercontent.com/ifflagged/Romeo/main/Modules/Surge/ddgksf2013/MiGuVideoAds.sgmodule) |
| 测网速 | 启用 | [SpeedTest](Modules/SpeedTest.sgmodule) | [原始插件](https://raw.githubusercontent.com/hahapkpk/js/main/SpeedTest_AdBlock.plugin) |
| 咪咕旧账号共享片段 | 停用 | 不分发 | 外部代码含固定账号与设备信息 |
| 开屏广告 | 停用 | [上游模块](https://raw.githubusercontent.com/ifflagged/Romeo/main/Modules/Surge/ddgksf2013/StartUpAds.sgmodule) | [原生版](https://raw.githubusercontent.com/ifflagged/Romeo/main/Modules/Surge/ddgksf2013/StartUpAds.sgmodule) |
| 网易云音乐 | 启用 | [Netease](Modules/Netease.sgmodule) | [原生版](https://raw.githubusercontent.com/ifflagged/Romeo/main/Modules/Surge/ddgksf2013/NeteaseAds.sgmodule) |
| 微博 | 启用 | [Weibo](Modules/Weibo.sgmodule) | [原生版](https://raw.githubusercontent.com/ifflagged/Romeo/main/Modules/Surge/ddgksf2013/WeiboAds.sgmodule) |
| 知乎 | 启用 | [Zhihu](Modules/Zhihu.sgmodule) | [原生版](https://raw.githubusercontent.com/ifflagged/Romeo/main/Modules/Surge/Kelee/Beta/Zhihu_remove_ads.sgmodule) |

脚本与配置按各原作者的项目维护。中国移动以 dfc4e3d 插件引用的版本为基准，适配 Surge 的 policy 参数与秒级请求超时。知乎采用可莉同系列的 Surge Beta 版。需要 Telegram 或 OpenBot 独立分流时，确保主配置已有 Telegram、Global 策略组。OpenBot 不同方案分开使用。

## 参考文档

[Loon 插件](https://nsloon.app/docs/Plugin/) · [Loon 规则](https://nsloon.app/docs/Rule/) · [Surge 脚本](https://manual.nssurge.com/scripting/overview.html) · [模块](https://manual.nssurge.com/profile/module.html) · [外部策略](https://manual.nssurge.com/policy-groups/policy-including.html) · [VLESS](https://manual.nssurge.com/policies/vless.html) · [Tailscale](https://manual.nssurge.com/policies/tailscale.html)
