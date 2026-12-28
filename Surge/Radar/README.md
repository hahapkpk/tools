# Surge Radar · Scripting 小组件

「LoonRadar 的 Surge 版」——在 iPhone 桌面上看 Surge 的当前策略组/节点、节点延迟、流量、出口 IP 与纯净度、12 个平台的检测结果。

数据来自 **Surge HTTP API**（本机 `127.0.0.1:6171`，也支持局域网/网关地址），12 个平台的检测探针来自 LoonRadar（原 Egern 雷达思路）。

## 安装

1. 在 iPhone 上用 Safari 打开一键导入链接（或把 `SurgeRadar.scripting` 下载到手机，用 Scripting 打开导入）：

   https://www.scripting.fun/import_scripts/?urls=%5B%22https%3A%2F%2Fraw.githubusercontent.com%2Fhahapkpk%2Ftools%2Fmain%2FSurge%2FRadar%2FSurgeRadar.scripting%22%5D

   仓库目录：https://github.com/hahapkpk/tools/tree/main/Surge/Radar
2. 在 Surge 里打开 HTTP API：

   ```ini
   [General]
   http-api =你的KEY@127.0.0.1:6171
   ```

   （Surge → 设置 → HTTP API / 参数设置里能看到 Key。要让网关/其他设备连，可写 `0.0.0.0:6171`，但别暴露到公网。）
3. 在 Scripting App 里运行 **Surge Radar**，填入主机 `127.0.0.1`、端口 `6171`、X-Key → **验证并保存 Key**。
4. 点「读取策略组列表」，选一个**主策略组**（例如 `Proxy` / `节点选择`），再点「刷新基础数据」。
5. 到桌面添加 Scripting 小组件 → 长按 → 编辑小组件 → 脚本选 **Surge Radar**，参数留空。

## 小组件显示什么

| 尺寸 | 内容 |
| --- | --- |
| 小号 | Surge 图标 + 快照时间 · 分流模式 · 策略组（节点）· 节点延迟 · ChatGPT / YouTube 两个平台 |
| 中号 | 以上 + 累计下载 / 累计上传 / 内存 · 活跃请求 · ChatGPT / YouTube / Disney+ / DeepSeek |
| 大号 | 出口卡片（旗帜、地区、出口 IP、ISP、纯净度+风险）· 延迟 · 测速 · 累计下载/上传/活跃/内存 · 节点流量排行 · 12 平台检测网格 |

**可点的地方**（AppIntent）：
- 标题栏的 ↻ → 重新读 Surge 基础数据
- 标题栏的 ⚙︎ → 打开设置页
- 「节点延迟」→ 对当前节点做一次延迟测试（`POST /v1/policies/test`）
- 大号的延迟 / 测速 → 同上 / 4 MiB 下载测速（Cloudflare）
- 大号「检测」→ 用 18 秒预算续测没测完的平台（每次最多 3.2 秒/平台）

## 设置页里还能做

- 验证 / 保存 Key（Key 存 Keychain，只发给上面填的地址）
- 刷新基础数据、刷新出口 IP（ipapi.is，失败退 IPv4 trace + `/v1/geoip`）
- 下载测速 4 MiB（Cloudflare `speed.cloudflare.com`）
- 完整检测 12 平台（只在 Wi-Fi 下做第一次比较稳妥）、清空检测缓存
- 查看每个平台的状态说明（解锁 / 可用 / 可达 / 受限 / 待登录 / 验证 …）

## 数据来源（Surge HTTP API）

- `/v1/outbound` → 模式（自动分流 / 全局代理 / 全局直连）
- `/v1/policy_groups` + `/v1/policy_groups/select?group_name=` → 主策略组当前选中
- `/v1/policies/benchmark_results`、`/v1/policy_groups/test_results` → 缓存的节点延迟
- `/v1/traffic` → 累计流量、各 policy（connector）的流量排行
- `/v1/metrics` → 内存、运行时长、活跃请求数（Prometheus 文本）
- `POST /v1/policies/test` → 点一下测一次节点延迟

## 注意

- 平台检测的探针会加载公开页面（Netflix / YouTube 等），走的是手机当前网络（Surge 隧道）。第一次检测建议 Wi-Fi。
- 检测结果缓存：成功/待登录类 6 小时，可达/受限类 3 小时，限流/验证/异常类 1 小时。
- 出口 IP 的「纯净度」只是按 ipapi.is 的标记（机房、代理、VPN、Tor 等）做的估算，不是官方评分。
- 小组件每 15 分钟请求一次刷新（iOS 决定实际重绘时间）。Surge 的 `[General] http-api` 没设置时，Surge Radar 会显示「连接失败」。
- 只支持 `http-api-tls = false`（默认）的明文 HTTP；如需 HTTPS 需另改。
