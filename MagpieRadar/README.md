# Magpie Radar · Scripting 小组件

把电脑上 Magpie 网关的剩余额度显示到 iPhone 桌面：按产品汇总 + 每个账号的剩余百分比。

数据来自 Magpie 网关的 `GET /v1/magpie/quotas`（`Authorization: Bearer <gateway key>`），手机经 Tailscale 访问电脑。

## 安装

1. iPhone Safari 打开一键导入链接，在 Scripting 中确认导入 **Magpie Radar**。
2. 电脑端（已经做过）：
   - `magpie lan on` → 网关监听 `[::]:3425`（Share on local network = on）
   - 网关 Key：Magpie → 设置 → 网关密钥里的 Key（或 `magpie gateway-key add "Magpie Radar" --read-only` 新建一把只读的）
3. 在 Scripting 运行 **Magpie Radar**：
   - 主机 `100.122.222.26`（这台 Windows 的 Tailscale IP）
   - 端口 `3425`
   - Key：网关 Key → **验证并保存 Key**
4. 桌面加 Scripting 小组件 → 编辑 → 脚本选 **Magpie Radar**。

## 小组件

| 尺寸 | 内容 |
| --- | --- |
| 小号 | 4 个产品的剩余百分比（2×2） |
| 中号 | 4 行：产品名 · 进度条 · 剩余% · 余/总量 |
| 大号 | 每个产品一张卡：汇总 % + 进度条 + 每个账号一个 chip（label + %） |

- 每个账号取「主窗口」（跳过 `aside` 的辅助窗口，如 Extra credits / token 估算），`remaining` 就是剩余百分比。
- 产品汇总 = Σ(limit × remaining%) / Σ(limit)，按 limit 加权。
- 点 ↻ → 重新拉一次 `/v1/magpie/quotas`；点 ⚙︎ → 设置页。
- 每次小组件刷新（15 分钟）也会重新拉一次；拉失败时用缓存。

## 注意

- 电脑与手机必须在同一个 Tailscale 网络（手机是 Surge 内置 Tailscale + 策略组 Tailscalenet）。
- 电脑上的 `magpie lan on` 必须开着；关掉就 401/连不上。
- 网关 Key 存 Scripting 的 Keychain，只发给上面填的 host:port。
