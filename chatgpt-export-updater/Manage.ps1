param([ValidateSet('update','rollback')][string]$Action='update')
$ErrorActionPreference='Stop'
[Console]::OutputEncoding=New-Object System.Text.UTF8Encoding($false)
$exe=Join-Path $PSScriptRoot Host.exe
$op=if($Action -eq 'update'){'check'}else{'status'}
$state=(& $exe $op)|ConvertFrom-Json
if(!$state.ok){throw $state.error}
$to=if($op -eq 'check'){if($state.available){$state.latest}}else{$state.backup}
if(!$to){Write-Host '当前没有可切换的版本。';return}
if($op -eq 'check'){Write-Host $state.notes}
if((Read-Host "从 $($state.current) 切换到 $to 并备份当前版本？输入 Y 继续") -ne 'Y'){return}
$result=(& $exe $Action $to)|ConvertFrom-Json
if(!$result.ok){throw $result.error}
Write-Host "已切换到 $($result.current)。请在 chrome://extensions/ 重新加载该扩展并刷新对话页。"
