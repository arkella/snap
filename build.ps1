param([switch]$Test)
$ErrorActionPreference = 'Stop'
Push-Location $PSScriptRoot
$previousPath = $env:PATH
$previousCargo = $env:CARGO_HOME
$previousRustup = $env:RUSTUP_HOME
try {
    if (!(Get-Command rustc -ErrorAction SilentlyContinue) -and (Test-Path '.tools/cargo/bin/rustc.exe')) {
        $env:CARGO_HOME = Join-Path $PSScriptRoot '.tools/cargo'
        $env:RUSTUP_HOME = Join-Path $PSScriptRoot '.tools/rustup'
        $env:PATH = "$env:CARGO_HOME\bin;$PSScriptRoot\.tools\mingw\bin;$previousPath"
    }
    $hostTarget = ((rustc -vV | Select-String '^host: ').Line -split ' ')[1]
    if ($hostTarget -notin 'x86_64-pc-windows-gnu','x86_64-pc-windows-msvc') {
        throw 'Use an x86_64 Windows Rust host toolchain'
    }
    cargo build --locked --release
    if ($LASTEXITCODE) {throw 'Build failed'}
    $meta = cargo metadata --locked --offline --format-version 1 --filter-platform $hostTarget | ConvertFrom-Json
    if ($LASTEXITCODE) {throw 'Cargo metadata failed'}
    $out = Join-Path $meta.target_directory 'release'
    $dest = Join-Path $PSScriptRoot '../release/Snap-0.13-Windows-x64'
    New-Item -ItemType Directory -Force $dest | Out-Null
    if ($hostTarget -eq 'x86_64-pc-windows-gnu') {
        $package = $meta.packages | Where-Object name -EQ 'webview2-com-sys' | Select-Object -First 1
        $loader = Join-Path (Split-Path $package.manifest_path) 'x64/WebView2Loader.dll'
        Copy-Item -LiteralPath $loader -Destination $dest -Force
        Copy-Item -LiteralPath $loader -Destination $out -Force
        $env:PATH = "$out;$env:PATH"
    }
    if ($Test) {
        if (Get-Command node -ErrorAction SilentlyContinue) {
            node tests/player.cjs
            if ($LASTEXITCODE) {throw 'SoundCloud player bridge tests failed'}
        }
        cargo test --release --locked
        if ($LASTEXITCODE) {throw 'Tests failed'}
    }
    Copy-Item -LiteralPath (Join-Path $out 'snap.exe') -Destination (Join-Path $dest 'snap..exe') -Force
    Copy-Item -LiteralPath README.md -Destination $dest -Force
    Copy-Item -LiteralPath licenses -Destination $dest -Recurse -Force
    $notices = foreach ($pkg in ($meta.packages | Sort-Object name,version)) {
        if ($pkg.name -eq 'snap') {continue}
        "$($pkg.name) $($pkg.version)    $($pkg.license)    $($pkg.repository)"
        $files = Get-ChildItem -LiteralPath (Split-Path $pkg.manifest_path) -File | Where-Object Name -Match '^(license|licence|notice|copyright)'
        foreach ($file in $files) {Get-Content -LiteralPath $file.FullName -Raw -Encoding UTF8}
    }
    $notices | Set-Content -LiteralPath (Join-Path $dest 'licenses/Rust.txt') -Encoding UTF8
    & ./installer/speech.ps1 -Destination (Join-Path $dest 'speech')
    $zip = Join-Path $PSScriptRoot '../release/Snap-0.13-Windows-x64.zip'
    Compress-Archive -LiteralPath $dest -DestinationPath $zip -Force
    & ./installer/build.ps1 -App $dest
    Get-FileHash -LiteralPath $zip -Algorithm SHA256
} finally {
    $env:PATH = $previousPath
    $env:CARGO_HOME = $previousCargo
    $env:RUSTUP_HOME = $previousRustup
    Pop-Location
}
