# Grok / Grok Bot × Loon 分流规则

给 iPhone / iPad 上 Loon 用的 Grok 与 Grok Bot 分流。订阅后，下面这批官方域名按你选的策略走，并尽量避开 Fake-IP 和 MITM 把语音长连接掐断。

两份插件不要一起开。`Grok.plugin` 把域名交给你选的策略组；`Grok-WebRTC-Fix.lpx` 把同一批域名改成直连并绕过 TUN / HTTP 代理。同时启用时，同一条流量不能既走代理又直连。

## 订阅地址

合并进 `main` 之后使用：

| 文件 | 用途 | 地址 |
| --- | --- | --- |
| `Grok.plugin` | 推荐。安装时为 `PROXY` 选策略组，并带上真实 IP 与 MITM 排除 | `https://raw.githubusercontent.com/hahapkpk/tools/main/grok-loon/Grok.plugin` |
| `Grok-WebRTC-Fix.lpx` | 语音仍断、且手机能直连这些域名时再用。强制 DIRECT，并绕过 TUN / HTTP 代理 | `https://raw.githubusercontent.com/hahapkpk/tools/main/grok-loon/Grok-WebRTC-Fix.lpx` |
| `Grok.list` | 仅域名规则，策略写死为 `PROXY` | `https://raw.githubusercontent.com/hahapkpk/tools/main/grok-loon/Grok.list` |
| `Grok-DIRECT.list` | 仅域名规则，策略写死为 `DIRECT`。不绕过 TUN | `https://raw.githubusercontent.com/hahapkpk/tools/main/grok-loon/Grok-DIRECT.list` |

## 安装（插件）

1. 先只装一份。需要代理才能打开 Grok / Grok Bot 时，用 `Grok.plugin`。手机本身就能直连、只是 Loon 把语音掐断时，用 `Grok-WebRTC-Fix.lpx`。
2. Loon → 配置 → 插件 → 右上角 `+` → 粘贴对应的 raw 地址。
3. 安装 `Grok.plugin` 时会让你为 `PROXY` 选一个策略组。选你的代理组。只有确认直连可用时才选 `DIRECT`。
4. 保存并启用。若之前开过另一份，先关掉它。重开 Grok 或 Grok Bot。

规则集：Loon → 配置 → 规则 → `+` → 粘贴 `.list` 地址。`.list` 里的 `PROXY` 必须是配置里真实存在的策略组名，否则用插件。`.list` 改不了 `[General]` 和 `[MitM]`，没有真实 IP 和 MITM 排除。

Loon 的优先级是本地规则高于插件，插件高于订阅规则。本地规则若已经匹配 `grok.com` 或 `x.ai`，要改的是那条本地规则。

## 主配置里必须手写的两项

插件的 `[General]` 只能写 `bypass-tun`、`skip-proxy`、`real-ip`、`dns-server`（[插件文档](https://nsloon.com.cn/plugin)）。下面两项写进插件不会生效。Loon → 配置 → 编辑配置文件，在主配置的 `[General]` 里加上：

```
disable-stun = false
udp-fallback-mode = DIRECT
```

`disable-stun` 在 [Loon 通用配置](https://nsloon.com.cn/general) 里有说明：设为 `true` 会丢掉 STUN 的 UDP，用来防 WebRTC 泄漏真实 IP。很多现成配置默认就是 `true`。语音需要 STUN 时把它改成 `false`。原来没有这一行就补上。

`udp-fallback-mode` 不在上面这份官方通用配置页里。本仓库的 OpenBot 模块和常见 Loon 配置用它表示：规则选中的节点没有 UDP 时，UDP 改走 DIRECT，而不是丢掉。节点本身支持 UDP 时，这一行不起作用。

还在用 `Grok.plugin`（流量仍要进代理）时，不要把 `Grok-WebRTC-Fix.lpx` 里的 `bypass-tun` / `skip-proxy` 抄进主配置。那两项会让名单里的域名完全不进 Loon，等于直连。代理插件已经带了 `real-ip` 和 MITM 排除。

## 收录的域名

规则只有域名。`DOMAIN-SUFFIX` 含本域和任意深度子域，所以官方写的 `*.cursorvm.com` 与 `*.*.cursorvm.com` 用一条即可。没有为每个子域再写一条。

| 规则 | 它覆盖的、已经对上官方说明的主机 | 来源 |
| --- | --- | --- |
| `DOMAIN-SUFFIX,grok.com` | `grok.com`、`auth.grok.com`、`assets.grok.com`、`code.grok.com`、`cli-chat-proxy.grok.com`、`docs.grok.com`。FAQ 把 grok.com 网站和 iOS / Android App 并列为面向用户的 Grok，没有另给一套 App 主机名 | [登录域名](https://docs.grok.com/x-subscription/sign-in-domains)、[Enterprise 允许列表](https://docs.grok.com/build/agents-window/enterprise)、[Grok FAQ](https://docs.grok.com/grok/faq) |
| `DOMAIN-SUFFIX,x.ai` | `api.x.ai`、`us.api.x.ai`、`management-api.x.ai`、`accounts.x.ai`、`auth.x.ai`、`console.x.ai`、`docs.x.ai`、`media.x.ai`、`grok.x.ai` | [推理 API](https://docs.grok.com/developers/rest-api-reference/inference)、[区域端点](https://docs.grok.com/developers/advanced-api-usage/regions)、[账号 FAQ](https://docs.grok.com/console/faq/accounts)、[Enterprise 部署](https://docs.grok.com/build/enterprise) |
| `DOMAIN-SUFFIX,grokusercontent.com` | `auth.grokusercontent.com`，以及该后缀下的用户生成内容 | [登录域名](https://docs.grok.com/x-subscription/sign-in-domains) |
| `DOMAIN-SUFFIX,grokipedia.com` | `grokipedia.com`、`auth.grokipedia.com`。Grokipedia 与 Grok 共用账号，登录允许列表要求这个后缀 | [登录域名](https://docs.grok.com/x-subscription/sign-in-domains) |
| `DOMAIN-SUFFIX,spacexsi.com` | `accounts.spacexsi.com`（当前登录页）以及相关认证主机。`auth.spacexsi.com` 能解析，路径返回 404，仍在官方通配范围内 | [登录域名](https://docs.grok.com/x-subscription/sign-in-domains) |
| `DOMAIN-SUFFIX,grokbot.com` | `grokbot.com`、`www.grokbot.com`。2026-12-06 实测两者都 `308` 到 `https://x.ai/bot`，该页再进入 Grok Bot 产品页 | 当日 HTTP 响应；[v2fly `data/xai`](https://github.com/v2fly/domain-list-community/blob/master/data/xai) 也列了这个后缀 |
| `DOMAIN,grok.x.com` | 只此一个名字。2026-12-06 实测 `302` 到 `https://x.com/i/grok` | 当日 HTTP 响应；同一份 v2fly 列表 |
| `DOMAIN-SUFFIX,cursor.sh` | Grok Bot 的聊天、登录、审批和 API。文档点名的包括 `api2.cursor.sh`、`api3.cursor.sh`、`api4.cursor.sh`、`api5.cursor.sh` 及其 `agent*` 子域、`repo42.cursor.sh`、`*.gcpp.cursor.sh`、`authenticate.cursor.sh`、`authenticator.cursor.sh`、`authentication.cursor.sh`、`prod.authentication.cursor.sh` | [Grok Bot 代理](https://docs.grok.com/grok-bot/proxies)、[网络配置](https://docs.grok.com/build/agents-window/enterprise/network-configuration) |
| `DOMAIN-SUFFIX,cursorvm.com` | 托管电脑和控制面。主机名是 `*.*.cursorvm.com`，文档里的探测名是 `test.us9.cursorvm.com` | [Grok Bot 代理](https://docs.grok.com/grok-bot/proxies) |
| `DOMAIN-SUFFIX,cursor.com` | `cursor.com`、`downloads.cursor.com`。仪表盘、Cloud Agents、代码审查和桌面安装包。桌面端关联 Grok 账号的页面是 `cursor.com/bot/onboarding` | [Grok Bot 部署](https://docs.grok.com/grok-bot/deployment)、[入门](https://docs.grok.com/grok-bot/get-started)、[网络配置](https://docs.grok.com/build/agents-window/enterprise/network-configuration) |
| `DOMAIN-SUFFIX,cursor-cdn.com` | 静态资源 | [Grok Bot 代理](https://docs.grok.com/grok-bot/proxies) |
| `DOMAIN-SUFFIX,cursorapi.com` | `marketplace.cursorapi.com` 等。官方 Grok Bot 允许列表用这个后缀；它同时覆盖 Cursor 扩展市场 | [Grok Bot 代理](https://docs.grok.com/grok-bot/proxies) |

`cursor.sh`、`cursorvm.com`、`cursor.com`、`cursor-cdn.com`、`cursorapi.com` 也会命中 Cursor 编辑器。Grok Bot 的代理文档写明这份列表本来就同时覆盖编辑器，没有更窄的「仅语音」主机名。

## 为什么规则里没有 IP

2026-12-06 用 Cloudflare DoH 看过当前解析，全部是共享或会变的地址，写成 `IP-CIDR` 会牵连别的网站，或者过几天就失效：

| 名字 | 当日 A 记录 | 说明 |
| --- | --- | --- |
| `grok.com` 及其已解析子域 | `104.18.28.234`、`104.18.29.234` | Cloudflare 共享 Anycast |
| `x.ai` 及其已解析子域 | `104.18.18.80`、`104.18.19.80` | Cloudflare 共享 Anycast |
| `accounts.spacexsi.com`、`auth.spacexsi.com`、`spacexsi.com` | `104.18.18.202`、`104.18.19.202` | Cloudflare 共享 Anycast |
| `grokipedia.com`、`auth.grokipedia.com` | `104.18.18.2`、`104.18.19.2` | Cloudflare 共享 Anycast |
| `auth.grokusercontent.com` | `172.67.205.229`、`104.21.37.78` | Cloudflare 共享 Anycast。apex `grokusercontent.com` 当日无 A/AAAA |
| `api2.cursor.sh` | `34.225.159.174`、`52.21.130.202`、`3.92.129.183` | CNAME 到 `api2geo.cursor.sh` / `api2direct.cursor.sh`，AWS，随地理位置变。`api5.cursor.sh` 当日无 A/AAAA |
| `test.us9.cursorvm.com` | `16.144.209.184`、`52.26.68.166`、`184.33.246.162`、`54.186.72.58`、`44.230.96.127`、`16.145.104.167` | 文档中的探测名，不是某一台固定中继。apex `cursorvm.com` 当日无记录 |
| `cursor.com` | `76.76.21.21` | Vercel 共享 Anycast |
| `downloads.cursor.com`、`cursor-cdn.com`、`marketplace.cursorapi.com` | Cloudflare 地址 | 共享 CDN |
| `grok.x.com` | CNAME `wr.x.com` → `172.66.0.227` | Cloudflare，而且是 X 的边缘 |
| `grokbot.com` | `76.76.21.21` | Vercel，只做跳转 |

这些地址会变。域名规则不依赖它们。没有找到只属于 Grok 语音、可以像 OpenBot 的 TURN 那样按 `/32` 放行的地址。

## 语音：核对过的，和仍不确定的

已文档化的 Grok 语音 API 是 `wss://api.x.ai/v1/realtime`（区域端点为 `us.api.x.ai`），走 443 的 WebSocket，见[语音文档](https://docs.grok.com/developers/model-capabilities/audio/speech-to-speech)。Fake-IP、证书中间人、把响应缓冲到连接结束，都会让这种流断掉。Grok Bot 代理文档对 `*.cursor.sh` 和 `cursorvm.com` 提的也是同一件事：不要 TLS 检查，不要缓冲。

Grok Bot 自己的手机语音没有单独的主机名。手机文档只说语音聊天在电话 App 里可用，并且和桌面端连同一批 Bot；安全文档说 App 把请求发到 Cursor 的服务器。所以语音修复插件只能把上面整批官方主机一起直连，不能只放行一个 TURN 域名。

下面这些查过，**没有**写进规则：

- `voice.grok.com`、`voice.x.ai`、`realtime.x.ai`、`turn.x.ai`、`stun.x.ai`、`turn.grok.com`、`stun.grok.com`：2026-12-06 Cloudflare DoH 无 A/AAAA。
- 官方 WebRTC 食谱里的 `stun:stun.l.google.com:19302` 和 `turn:openrelay.metered.ca`：那是示例程序自己的 ICE，浏览器连的是示例服务器，再由示例服务器用 WebSocket 去 `api.x.ai`。不是 Grok Bot 的生产中继。
- `accounts.spacex.ai` / `spacex.ai`：旧文和部分社区列表还在写这个名字。当前[登录域名](https://docs.grok.com/x-subscription/sign-in-domains)写的是 `accounts.spacexsi.com`。当日 `spacex.ai` 仍解析到 Cloudflare，但这里访问得到的是 HTTP 403，没有看到它还在提供登录页，所以不收录。
- `storage.googleapis.com`、`anysphere-binaries.s3.us-east-1.amazonaws.com`、`agent-stores.s3.amazonaws.com`、`cursor.blob.core.windows.net`：出现在 Grok Build 桌面/CLI 的允许列表里，是共享云主机名。Grok Bot 给终端设备的代理页没有把它们列为聊天或语音所需，写进后缀规则会带上无关流量。
- `x.com`、`twimg.com` 以及整个 X：`grok.x.com` 跳转之后的 Grok in X 仍走 X 自己的域名。域名规则分不出「这条 x.com 请求是不是 Grok」。需要和 Grok 同一出口时，把现有的 X 策略组选成同一个节点。
- 托管电脑的出口网段：安全文档说地址向客户经理索取，没有公开清单。那是电脑访问外网时的源地址，不是 iPhone 要去连的目标。

还不确定的是：iPhone 上 Grok Bot 语音到底是只走 `*.cursor.sh` / `api.x.ai` 的 WebSocket，还是另外使用了未公开的 WebRTC 中继。本目录没有通话抓包。若直连模块仍断线，在 Loon 的连接记录里看语音期间新出现的域名，再决定要不要加规则。
