# Smart one-command launcher for Windows PowerShell
$ErrorActionPreference = "Stop"
[Console]::InputEncoding = [System.Text.UTF8Encoding]::new($false)
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
$OutputEncoding = [System.Text.UTF8Encoding]::new($false)
$env:PYTHONUTF8 = "1"
$env:PYTHONIOENCODING = "utf-8"
$Root = $PSScriptRoot
$VenvPy = Join-Path $Root ".venv\Scripts\python.exe"

if (Test-Path $VenvPy) {
    & $VenvPy (Join-Path $Root "scripts\smart_launch.py") @args
} elseif (Get-Command py -ErrorAction SilentlyContinue) {
    & py -3 (Join-Path $Root "scripts\smart_launch.py") @args
} elseif (Get-Command python -ErrorAction SilentlyContinue) {
    & python (Join-Path $Root "scripts\smart_launch.py") @args
} else {
    Write-Host "[ERROR] Python 3.12+ was not found in PATH. Install Python from https://www.python.org/downloads/" -ForegroundColor Red
    exit 1
}
exit $LASTEXITCODE
