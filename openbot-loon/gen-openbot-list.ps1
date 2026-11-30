<#
.SYNOPSIS
  生成 Loon 可订阅的 OpenBot 分流规则（域名 + IP）。

.DESCRIPTION
  通过 Cloudflare DoH 解析 OpenBot 全部已知服务域名，输出 DOMAIN-SUFFIX 与 IP-CIDR/IP-CIDR6 规则。
  策略名由 -Policy 指定，生成后也可直接文本替换。

.EXAMPLE
  .\gen-openbot-list.ps1
  .\gen-openbot-list.ps1 -Policy "我的代理" -OutFile OpenBot-All.list

.NOTES
  Domain: openbot.run / openbot.site
  Generated file lives next to this script.
#>
param(
    [string]$Policy  = "PROXY",
    [string]$OutFile = "OpenBot-All.list"
)

$ErrorActionPreference = "Stop"
$ProgressPreference    = "SilentlyContinue"

# 已知的 OpenBot 服务域名（openbot.site 为泛解析，任意子域同一入口）
$hosts = @(
    "openbot.run",
    "www.openbot.run",
    "api.openbot.run",
    "analytics.openbot.run",
    "discord.openbot.run",
    "nearintents.openbot.run",
    "status.openbot.run",
    "updates.openbot.run",
    "mail.openbot.run",
    "signal.openbot.run",
    "signal1.openbot.run",
    "signal2.openbot.run",
    "turn.openbot.run",
    "turn2.openbot.run",
    "signal-sg.openbot.run",
    "turn-sg.openbot.run",
    "signal-us.openbot.run",
    "turn-us.openbot.run",
    "signal-au.openbot.run",
    "turn-au.openbot.run",
    "openbot.site",
    "www.openbot.site",
    "api.openbot.site"
)

function Resolve-Doh {
    param([string]$Name, [string]$Type)
    $uri = "https://cloudflare-dns.com/dns-query?name=$Name&type=$Type"
    try {
        $r = Invoke-RestMethod -Uri $uri -Headers @{ accept = "application/dns-json" } -TimeoutSec 15
        return @($r.Answer | Where-Object { $_.type -in 1, 28 } | ForEach-Object { $_.data })
    } catch {
        Write-Warning "解析失败: $Name $Type"
        return @()
    }
}

# 用户实测有效：始终保留固定 DIRECT 例外，即使 DNS 暂未返回。
$directV4 = @("172.67.136.14", "104.21.46.68")
# 补充赫尔辛基备用节点，固定直连；尚待设备实测。
$backupDirectV4 = @("65.109.88.58")
$fixedDirectV4 = @($directV4 + $backupDirectV4)

$v4 = @()
$v6 = @()
foreach ($h in $hosts) {
    $a4 = Resolve-Doh -Name $h -Type A
    $a6 = Resolve-Doh -Name $h -Type AAAA
    $v4 += $a4
    $v6 += $a6
    Write-Host ("{0,-28} v4: {1}" -f $h, ($a4 -join ", "))
    if ($a6) { Write-Host ("{0,-28} v6: {1}" -f "", ($a6 -join ", ")) }
}

$v4 = $v4 | Where-Object { $_ -and $_ -notin $fixedDirectV4 } | Select-Object -Unique | Sort-Object { [version]$_ }
$v6 = $v6 | Where-Object { $_ } | Select-Object -Unique | Sort-Object

$now  = Get-Date -Format "yyyy-MM-dd HH:mm"
$lines = New-Object System.Collections.Generic.List[string]
$lines.Add("# OpenBot 分流规则（域名 + IP）")
$lines.Add("# 生成时间：$now    策略：$Policy")
$lines.Add("# 由 gen-openbot-list.ps1 生成，重跑脚本即可刷新；换策略改 -Policy 参数或全局替换策略名")
$lines.Add("# 注意：104.21/172.67 段为 Cloudflare 共享 Anycast，IP 规则会牵连其它站点，优先用域名规则")
$lines.Add("")
$lines.Add("# ---- 域名 ----")
$lines.Add("DOMAIN-SUFFIX,openbot.run,$Policy")
$lines.Add("DOMAIN-SUFFIX,openbot.site,$Policy")
$lines.Add("# signal1.openbot.run / signal2.openbot.run / turn2.openbot.run 已由后缀规则覆盖")
$lines.Add("")
$lines.Add("# ---- 用户实测固定直连例外（共享 IP，精确 /32）----")
foreach ($ip in $directV4) { $lines.Add("IP-CIDR,$ip/32,DIRECT,no-resolve") }
$lines.Add("")
$lines.Add("# ---- 补充赫尔辛基备用节点（固定直连）----")
foreach ($ip in $backupDirectV4) { $lines.Add("IP-CIDR,$ip/32,DIRECT,no-resolve") }
$lines.Add("")
$lines.Add("# ---- IPv4 ----")
foreach ($ip in $v4) {
    # 已知共享 CDN 地址仅记录为候选；不自动改变其他站点分流。
    if ($ip -match '^(104\.21\.|172\.67\.|185\.199\.(108|109|110|111)\.)') {
        $lines.Add("# IP-CIDR,$ip/32,$Policy,no-resolve")
    } else { $lines.Add("IP-CIDR,$ip/32,$Policy,no-resolve") }
}
$lines.Add("")
$lines.Add("# ---- IPv6 ----")
foreach ($ip in $v6) {
    if ($ip -match '^(2606:4700:|2606:50c0:)') {
        $lines.Add("# IP-CIDR6,$ip/128,$Policy,no-resolve")
    } else { $lines.Add("IP-CIDR6,$ip/128,$Policy,no-resolve") }
}

$path = Join-Path $PSScriptRoot $OutFile
$utf8 = New-Object System.Text.UTF8Encoding($false)
[System.IO.File]::WriteAllLines($path, $lines, $utf8)
Write-Host ""
Write-Host "已写入 $path（IPv4 $($v4.Count) 条，IPv6 $($v6.Count) 条）"
