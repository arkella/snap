param([Parameter(Mandatory=$true)][string]$App)
$ErrorActionPreference='Stop'
$root=Split-Path $PSScriptRoot
$wix=Join-Path $root '.tools/wix/tools'
if(!(Test-Path "$wix/candle.exe")){
  $pkg=Join-Path $root '.tools/wix.3.14.1.nupkg'
  New-Item -ItemType Directory -Force (Split-Path $pkg)|Out-Null
  Invoke-WebRequest 'https://api.nuget.org/v3-flatcontainer/wix/3.14.1/wix.3.14.1.nupkg' -OutFile $pkg
  if((Get-FileHash $pkg).Hash -ne '15D50463C73DCE31FBEA5440AC33AF47E92D54D4188166D207E9E39577B8FE0F'){throw 'WiX package mismatch'}
  Add-Type -AssemblyName System.IO.Compression.FileSystem
  [IO.Compression.ZipFile]::ExtractToDirectory($pkg,(Split-Path $wix))
}
$temp=Join-Path $root 'target/setup'
New-Item $temp -ItemType Directory -Force|Out-Null
$appDir=(Resolve-Path $App).Path
& "$wix/candle.exe" -nologo "-dApp=$appDir" -out "$temp/Snap.wixobj" "$PSScriptRoot/Snap.wxs"
if($LASTEXITCODE){throw 'WiX compile failed'}
& "$wix/light.exe" -nologo -sval -out "$temp/Snap.msi" "$temp/Snap.wixobj"
if($LASTEXITCODE){throw 'WiX link failed'}
$net="$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319"
$exe=Join-Path (Split-Path $appDir) 'Snap-Setup-0.13.exe'
& "$net/csc.exe" /nologo /target:winexe "/win32icon:$root\ui\snap.ico" "/resource:$root\ui\snap.ico,Snap.ico" /platform:x64 /optimize+ /codepage:65001 "/out:$exe" "/resource:$temp\Snap.msi,Snap.msi" "/resource:$PSScriptRoot\Wizard.xaml,Wizard.xaml" "/reference:$net\WPF\PresentationFramework.dll" "/reference:$net\WPF\PresentationCore.dll" "/reference:$net\WPF\WindowsBase.dll" /reference:System.Xaml.dll /reference:System.Windows.Forms.dll "$PSScriptRoot\Setup.cs"
if($LASTEXITCODE){throw 'Installer UI build failed'}
Get-FileHash -LiteralPath $exe -Algorithm SHA256
