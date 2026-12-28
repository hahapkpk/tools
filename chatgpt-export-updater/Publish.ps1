param([string]$Source,[string]$Destination,[string]$Notes='更新导出功能',[switch]$InitialKey)
$ErrorActionPreference='Stop'
# The named, non-exportable key belongs to the publisher's Windows account.
$params=New-Object System.Security.Cryptography.CspParameters(24)
$params.KeyContainerName='hahapkpk.tools.ChatGPTExport.Signing.v1'
$params.Flags=if($InitialKey){[Security.Cryptography.CspProviderFlags]::UseNonExportableKey}else{[Security.Cryptography.CspProviderFlags]::UseExistingKey}
$key=New-Object System.Security.Cryptography.RSACryptoServiceProvider(3072,$params)
$pub=$key.ToXmlString($false)
$trust=Join-Path $PSScriptRoot 'public.xml'
if($InitialKey -and !(Test-Path $trust)){[IO.File]::WriteAllText($trust,$pub)}
if([IO.File]::ReadAllText($trust).Trim() -cne $pub){throw 'Wrong signing key'}
if(!$Source){return}
Add-Type -AssemblyName System.IO.Compression.FileSystem
$Source=(Resolve-Path $Source).Path
$version=(Get-Content (Join-Path $Source manifest.json) -Raw -Encoding UTF8|ConvertFrom-Json).version
if($version -notmatch '^\d+\.\d+\.\d+$'){throw 'Invalid version'}
$dest=[IO.Directory]::CreateDirectory($Destination).FullName
$files=[ordered]@{}
foreach($entry in (Get-ChildItem -LiteralPath $Source -Force|Sort-Object Name)){
 if($entry.PSIsContainer -or $entry.Name -notmatch '^[a-zA-Z0-9_-]+\.(js|css|html|json|md|txt)$'){throw "Unexpected file $($entry.Name)"}
 $files[$entry.Name]=(Get-FileHash -LiteralPath $entry.FullName -Algorithm SHA256).Hash
}
$zip=Join-Path $dest "ChatGPT-Vector-PDF-$version.zip"
[IO.Compression.ZipFile]::CreateFromDirectory($Source,$zip)
$data=[ordered]@{product='hahapkpk/chatgpt-export';version=$version;notes=$Notes;sha256=(Get-FileHash $zip).Hash;files=$files}
$bytes=[Text.Encoding]::UTF8.GetBytes(($data|ConvertTo-Json -Depth 5 -Compress))
$signature=$key.SignData($bytes,'SHA256')
$envelope=[ordered]@{version=$version;payload=[Convert]::ToBase64String($bytes);signature=[Convert]::ToBase64String($signature)}
[IO.File]::WriteAllText((Join-Path $dest 'version.json'),($envelope|ConvertTo-Json))
$key.Dispose()
