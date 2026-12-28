$ErrorActionPreference='Stop'
$base=Join-Path $env:LOCALAPPDATA 'Google\Chrome\User Data'
$targets=@{}
foreach($profile in (Get-ChildItem $base -Directory |Where-Object Name -Match '^(Default|Profile [0-9]+)$')){
 foreach($name in @('Secure Preferences','Preferences')){
  $file=Join-Path $profile.FullName $name
  if(!(Test-Path $file)){continue}
  Add-Type -AssemblyName System.Web.Extensions
  $reader=New-Object System.Web.Script.Serialization.JavaScriptSerializer
  $reader.MaxJsonLength=67108864
  $extensions=$reader.DeserializeObject([IO.File]::ReadAllText($file))['extensions']
  if(!$extensions -or !$extensions['settings']){continue}
  foreach($id in $extensions['settings'].Keys){
   $folder=$extensions['settings'][$id]['path']
   if(!$folder -or ![IO.Path]::IsPathRooted($folder)){continue}
   $m=Join-Path $folder manifest.json
   if(!(Test-Path -LiteralPath $m)){continue}
   $manifest=Get-Content -Raw -Encoding UTF8 -LiteralPath $m|ConvertFrom-Json
   if($manifest.name -eq 'ChatGPT 对话导出 · 矢量 PDF'){$targets[$id]=$folder}
  }
 }
}
if($targets.Count -ne 1){throw '请先加载唯一一份解压版，或手动向 Install.ps1 指定 ExtensionPath 和 ExtensionId。'}
$id=@($targets.Keys)[0]
& "$PSScriptRoot\Install.ps1" -ExtensionPath $targets[$id] -ExtensionId $id
