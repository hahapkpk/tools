# OpenBot × Loon 分流规则

给 iPhone / iPad 上 Loon 用的 OpenBot 分流规则。订阅后，OpenBot 的云端服务域名会按你选的策略组走，不再被其它规则误伤。

## 订阅地址

| 文件 | 用途 | 地址 |
| --- | --- | --- |
| `OpenBot.plugin` | 推荐。Loon 插件，安装时手动选策略组 | `https://raw.githubusercontent.com/hahapkpk/tools/main/openbot-loon/OpenBot.plugin` |
| `OpenBot.list` | 规则集订阅，策略写死为 `PROXY` | `https://raw.githubusercontent.com/hahapkpk/tools/main/openbot-loon/OpenBot.list` |
| `OpenBot-DIRECT.list` | 规则集订阅，OpenBot 流量走直连 | `https://raw.githubusercontent.com/hahapkpk/tools/main/openbot-loon/OpenBot-DIRECT.list` |

## 安装（插件方式）

1. Loon → 配置 → 插件 → 右上角 `+` → 粘贴上面的 `OpenBot.plugin` 地址。
2. 安装时会让你为 `PROXY` 选一个策略组，选你的代理组（想让 OpenBot 直连就选 `DIRECT`）。
3. 保存并启用，重开 OpenBot App 即可。

规则集方式：Loon → 配置 → 规则 → `+` → 粘贴 `.list` 地址。注意 `.list` 里的 `PROXY` 必须是你配置中真实存在的策略组名，否则请改用插件。

## 服务域名与实测 IP（2026-11-29）

| 域名 | 用途 | 解析 IP |
| --- | --- | --- |
| `openbot.run` / `www.openbot.run` | 官网、网页端 `/app`、账号 | `104.21.46.68`、`172.67.136.14` |
| `api.openbot.run` | 手机 App ↔ 电脑的主通道（账号、会话、推送注册） | `104.21.46.68`、`172.67.136.14` |
| `analytics.openbot.run` | 匿名统计 `/api/track` | `104.21.46.68`、`172.67.136.14` |
| `discord.openbot.run` | 社区入口跳转 | `104.21.46.68`、`172.67.136.14` |
| `nearintents.openbot.run` | 额度 / 支付相关跳转 | `104.21.46.68`、`172.67.136.14` |
| `openbot.site` / `*.openbot.site` | 静态站点托管（泛解析，任意子域同一入口） | `104.21.68.194`、`172.67.198.13` |
| `status.openbot.run` | 服务状态页（GitHub Pages） | `185.199.108.153`、`185.199.109.153`、`185.199.110.153`、`185.199.111.153` |

以上 IPv4 为当前解析结果，属于 Cloudflare 共享 Anycast 地址段（`104.21.0.0/16`、`172.67.0.0/16`），随时会变。

## 为什么规则里不用 IP

`104.21.x.x`、`172.67.x.x` 是 Cloudflare 全站共用地址，几十万个网站都在上面。写成 `IP-CIDR` 会把无关流量一起代理或直连，所以这里只用 `DOMAIN-SUFFIX`。域名规则也不会因为 CDN 换 IP 失效。

确实需要兜底时，可在规则末尾自行追加（`no-resolve` 避免 DNS 泄漏）：

```
IP-CIDR,104.21.46.68/32,PROXY,no-resolve
IP-CIDR,172.67.136.14/32,PROXY,no-resolve
```

## 说明

- OpenBot 桌面端在本机监听 `127.0.0.1`，手机无法直接访问；iPhone App 是通过 `api.openbot.run` 中继连回这台电脑，所以手机侧要放行的是 `openbot.run`。
- 桌面端自动更新走 GitHub（`github.com/nightly-labs/openbot`、`objects.githubusercontent.com`），属于电脑侧流量，不在本规则范围；若你的 GitHub 规则把更新挡了，另建一条放行即可。
- 规则随 OpenBot 域名变化更新，日期见文件头。
