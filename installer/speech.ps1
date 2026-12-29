param([Parameter(Mandatory=$true)][string]$Destination)
Push-Location (Split-Path $PSScriptRoot)
try{
$ErrorActionPreference='Stop'
New-Item .tools/speech -ItemType Directory -Force |Out-Null
Set-Location .tools/speech
function Save-SnapResource($url,$file,$hash){
 if(!(Test-Path $file)){Invoke-WebRequest $url -OutFile $file}
 if((Get-FileHash $file).Hash -ne $hash){throw "Hash mismatch $file"}
}
Save-SnapResource https://github.com/ggml-org/whisper.cpp/releases/download/v1.8.2/whisper-bin-x64.zip windows.zip b1514ebc099765e39fa37eb780b92a140a94c86bb0b3b3d98226b38825979732
if(!(Test-Path engine/Release/whisper-cli.exe)){Expand-Archive windows.zip -DestinationPath engine -Force}

if(!(Test-Path engine.txt)){Invoke-WebRequest https://raw.githubusercontent.com/ggml-org/whisper.cpp/v1.8.2/LICENSE -OutFile engine.txt}
if(!(Test-Path model.txt)){Invoke-WebRequest https://raw.githubusercontent.com/openai/whisper/main/LICENSE -OutFile model.txt}
Save-SnapResource https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-tiny.bin tiny.bin be07e048e1e599ad46341c8d2a135645097a538221678b7acdd1b1919c6e1b21
'Verified'
New-Item $Destination -ItemType Directory -Force|Out-Null
foreach($file in 'whisper-cli.exe','ggml.dll','ggml-base.dll','ggml-cpu.dll','whisper.dll'){
  Copy-Item -LiteralPath "engine/Release/$file" -Destination $Destination -Force
}
Copy-Item -LiteralPath 'tiny.bin','engine.txt','model.txt' -Destination $Destination -Force
}finally{Pop-Location}
