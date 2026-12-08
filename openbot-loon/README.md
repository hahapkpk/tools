# OpenBot × Loon 分流规则

给 iPhone / iPad 上 Loon 用的 OpenBot 分流规则。订阅后，OpenBot 的云端服务域名会按你选的策略组走，不再被其它规则误伤。

## 订阅地址

| 文件 | 用途 | 地址 |
| --- | --- | --- |
| `OpenBot.plugin` | 推荐。Loon 插件，安装时手动选策略组 | `https://raw.githubusercontent.com/hahapkpk/tools/main/openbot-loon/OpenBot.plugin` |
| `OpenBot-All.list` | 域名 + IP 全量规则，策略写死为 `PROXY`，自行替换成你的策略组 | `https://raw.githubusercontent.com/hahapkpk/tools/main/openbot-loon/OpenBot-All.list` |
| `OpenBot.list` | 仅域名规则，策略写死为 `PROXY` | `https://raw.githubusercontent.com/hahapkpk/tools/main/openbot-loon/OpenBot.list` |
| `OpenBot-DIRECT.list` | 仅域名规则，OpenBot 流量走直连 | `https://raw.githubusercontent.com/hahapkpk/tools/main/openbot-loon/OpenBot-DIRECT.list` |
| `OpenBot-JP-C-Split.lpx` | C 版：信令走代理 + STUN/TURN 媒体面直连，用于「代理能连上但一直重试」 | `https://raw.githubusercontent.com/hahapkpk/tools/main/openbot-loon/OpenBot-JP-C-Split.lpx` |

`gen-openbot-list.ps1` 是生成脚本：`.\gen-openbot-list.ps1 -Policy "我的代理"`，会按当前 DNS 重新解析并写出 `OpenBot-All.list`。

## A / B / C 三版怎么选

三个 `.lpx` 互斥，同时只能启用一个。

| 版本 | 文件 | 信令 / API | STUN / TURN | 适用场景 |
| --- | --- | --- | --- | --- |
| A 全直连 | `OpenBot-WebRTC-Fix.lpx` | 直连 | 直连 | 直连能连通时首选，延迟最低 |
| B 全代理 | `OpenBot-JP-B-Proxy.lpx` | 代理 | 代理 | 信令入口被墙、直连完全连不上时用 |
| C 混合 | `OpenBot-JP-C-Split.lpx` | 代理 | 直连 | B 能连上但一直「连接重试」时用 |

C 版解决的问题：B 版把 STUN 也代理了，手机拿到的公网候选是代理节点出口 IP，而代理节点不接受入站连接，P2P 必然失败，只能全程绕 TURN 中继再穿代理，表现为反复重试。C 版把媒体面（UDP）放回直连，ICE 才能拿到真实公网 IP。

切换时注意：主配置的 `bypass-tun` / `skip-proxy` 里不要残留 `openbot.run`（A 版会写这两项），否则规则不生效；同时保持 `disable-stun = false`、`udp-fallback-mode = DIRECT`。

## 安装（插件方式）

1. Loon → 配置 → 插件 → 右上角 `+` → 粘贴上面的 `OpenBot.plugin` 地址。
2. 安装时会让你为 `PROXY` 选一个策略组，选你的代理组（想让 OpenBot 直连就选 `DIRECT`）。
3. 保存并启用，重开 OpenBot App 即可。

规则集方式：Loon → 配置 → 规则 → `+` → 粘贴 `.list` 地址。注意 `.list` 里的 `PROXY` 必须是你配置中真实存在的策略组名，否则请改用插件。

远程 `.list` 不能像插件那样在安装时选组，需要改策略名就二选一：把仓库里对应文件全局替换成你的组名后再订阅（或用 `gen-openbot-list.ps1 -Policy "你的组名"` 生成），或者订阅后在本机 Loon 里编辑该规则集。

## 服务域名与实测 IP（2026-11-29）

| 域名 | 用途 | 解析 IP |
| --- | --- | --- |
| `openbot.run` / `www.openbot.run` | 官网、网页端 `/app`、账号 | `104.21.46.68`、`172.67.136.14` |
| `api.openbot.run` | 手机 App ↔ 电脑的主通道（账号、会话、推送注册） | `104.21.46.68`、`172.67.136.14` |
| `analytics.openbot.run` | 匿名统计 `/api/track` | `104.21.46.68`、`172.67.136.14` |
| `discord.openbot.run` | 社区入口跳转 | `104.21.46.68`、`172.67.136.14` |
| `nearintents.openbot.run` | 额度 / 支付相关跳转 | `104.21.46.68`、`172.67.136.14` |
| `updates.openbot.run` | 更新检查 | `104.21.46.68`、`172.67.136.14` |
| `mail.openbot.run` | 邮件相关跳转 | `104.21.46.68`、`172.67.136.14` |
| `signal.openbot.run`、`turn.openbot.run` | WebRTC 信令 / TURN 中继（443、3478、5349，STUN 实测可用） | `95.216.243.233`（欧洲主节点） |
| `signal-sg.openbot.run`、`turn-sg.openbot.run` | 新加坡 TURN 节点 | `172.255.212.149`（Leaseweb SG） |
| `signal-us.openbot.run`、`turn-us.openbot.run` | 美国 TURN 节点 | `23.106.44.143` |
| `signal-au.openbot.run`、`turn-au.openbot.run` | 澳洲 TURN 节点 | `23.106.243.56` |
| `openbot.site` / `*.openbot.site` | 静态站点托管（泛解析，任意子域同一入口） | `104.21.68.194`、`172.67.198.13` |
| `status.openbot.run` | 服务状态页（GitHub Pages） | `185.199.108.153`、`185.199.109.153`、`185.199.110.153`、`185.199.111.153` |

以上 IPv4 为当前解析结果，属于 Cloudflare 共享 Anycast 地址段（`104.21.0.0/16`、`172.67.0.0/16`），随时会变。

## 为什么规则里不用 IP

`104.21.x.x`、`172.67.x.x` 是 Cloudflare 全站共用地址，几十万个网站都在上面。写成 `IP-CIDR` 会把无关流量一起代理或直连，所以默认规则优先用 `DOMAIN-SUFFIX`。域名规则也不会因为 CDN 换 IP 失效。

`95.216.243.233`、`172.255.212.149`、`23.106.44.143`、`23.106.243.56` 这四台是 OpenBot 的 TURN 中继，按 IP 放行不会误伤，可以放心用。

`OpenBot-All.list` 里两类都给了，域名规则在前、IP 规则在后，命中即停。

确实需要兜底时，可在规则末尾自行追加（`no-resolve` 避免 DNS 泄漏）：

```
IP-CIDR,104.21.46.68/32,PROXY,no-resolve
IP-CIDR,172.67.136.14/32,PROXY,no-resolve
```

## 说明

- OpenBot 桌面端在本机监听 `127.0.0.1`，手机无法直接访问；iPhone App 是通过 `api.openbot.run` 中继连回这台电脑，所以手机侧要放行的是 `openbot.run`。
- 桌面端自动更新走 GitHub（`github.com/nightly-labs/openbot`、`objects.githubusercontent.com`），属于电脑侧流量，不在本规则范围；若你的 GitHub 规则把更新挡了，另建一条放行即可。
- 规则随 OpenBot 域名变化更新，日期见文件头。
