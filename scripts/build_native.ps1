# Build native Rust CLIs (tinytranslate-cli + tinyasr-cli) from upstream GitHub sources
$ErrorActionPreference = "Stop"

$Root = Split-Path -Parent $PSScriptRoot
$NativeDir = Join-Path $Root "native"

Write-Host "==> Preparing upstream TinyTranslate & TinyASR crates..." -ForegroundColor Cyan

$TrSrc = Join-Path $NativeDir "tinytranslate-src"
if (-not (Test-Path $TrSrc)) {
    git clone --depth 1 --filter=blob:none --sparse https://github.com/dkaraush/tinytranslate.git $TrSrc
    Push-Location $TrSrc
    git sparse-checkout set src
    Pop-Location
}

$AsrSrc = Join-Path $NativeDir "tinyasr-src"
if (-not (Test-Path $AsrSrc)) {
    git clone --depth 1 https://github.com/dkaraush/tinyasr.git $AsrSrc
}

Write-Host "==> Building tinytranslate-cli (release)..." -ForegroundColor Cyan
Push-Location (Join-Path $NativeDir "tinytranslate-cli")
cargo build --release
Pop-Location

Write-Host "==> Building tinyasr-cli (release)..." -ForegroundColor Cyan
Push-Location (Join-Path $NativeDir "tinyasr-cli")
cargo build --release
Pop-Location

Write-Host "==> Done! Native binaries are ready." -ForegroundColor Green
