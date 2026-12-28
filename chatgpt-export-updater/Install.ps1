param([Parameter(Mandatory=$true)][string]$ExtensionPath,[Parameter(Mandatory=$true)][ValidatePattern('^[a-p]{32}$')][string]$ExtensionId)
$ErrorActionPreference='Stop'
$dir=(Resolve-Path -LiteralPath $ExtensionPath).Path
$version=(Get-Content -LiteralPath (Join-Path $dir manifest.json) -Raw -Encoding UTF8 | ConvertFrom-Json).version
$homeDir=Join-Path $env:LOCALAPPDATA 'ChatGPT-Export-Updater'
$hostName='com.hahapkpk.chatgpt_export'
$key="HKCU:\Software\Google\Chrome\NativeMessagingHosts\$hostName"
if(Test-Path "$homeDir/config.json"){
 $old=Get-Content "$homeDir/config.json" -Raw -Encoding UTF8|ConvertFrom-Json
 if($old.id -ne $ExtensionId -or $old.path -ne $dir){throw '已绑定其他扩展目录，请先核对配置。'}
}
if((Test-Path $key) -and (Get-Item $key).GetValue('') -ne "$homeDir\native.json"){throw '已存在其他同名注册项。'}
foreach($sub in @('','trusted','backups')){[void][IO.Directory]::CreateDirectory((Join-Path $homeDir $sub))}
$compiler="$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319\csc.exe"
Push-Location -LiteralPath $PSScriptRoot
try {
 & $compiler /nologo /warn:0 /optimize+ /r:System.Web.Extensions.dll /r:System.IO.Compression.dll /r:System.IO.Compression.FileSystem.dll "/out:$homeDir\Host.exe" Host.cs
 if($LASTEXITCODE){throw '编译失败'}
 foreach($f in @('public.xml','Manage.ps1','Update.cmd','Rollback.cmd')){Copy-Item -LiteralPath $f -Destination $homeDir}
 $trusted="$homeDir\trusted\$version.json"
 if(!(Test-Path $trusted)){
  $meta=if($version -in @('2.0.0','2.1.0')){"baseline-$version.json"}else{'version.json'}
  if((Get-Content $meta -Raw -Encoding UTF8|ConvertFrom-Json).version -ne $version){throw '当前版本没有匹配的签名'}
  Copy-Item $meta $trusted
 }
} finally {Pop-Location}
$config=@{path=$dir;id=$ExtensionId}
[IO.File]::WriteAllText("$homeDir\config.json",($config|ConvertTo-Json))
& "$homeDir\Host.exe" status
if($LASTEXITCODE){throw '本地文件未通过校验，未注册本机服务。'}
$native=@{name=$hostName;description='ChatGPT Export signed updater';path="$homeDir\Host.exe";type='stdio';allowed_origins=@("chrome-extension://$ExtensionId/")}
[IO.File]::WriteAllText("$homeDir\native.json",($native|ConvertTo-Json))
if(!(Test-Path $key)){New-Item $key -Force|Out-Null}
Set-Item -LiteralPath $key -Value "$homeDir\native.json"
if((Get-Item $key).GetValue('') -ne "$homeDir\native.json"){throw '注册失败'}
Write-Output '已完成本机注册。'
