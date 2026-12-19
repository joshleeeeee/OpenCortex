$ErrorActionPreference = "Stop"

$RootDir = Split-Path -Parent $PSScriptRoot
$WebDir = Join-Path $RootDir "web"
$ServerDir = Join-Path $RootDir "server"
$EmbedDir = Join-Path $ServerDir "internal\webui\dist"
$OutputExe = Join-Path $RootDir "opencortex.exe"

Write-Host "[1/3] Building frontend..." -ForegroundColor Cyan
Push-Location $WebDir
try {
    npm run build
    if ($LASTEXITCODE -ne 0) { throw "Frontend build failed." }
} finally {
    Pop-Location
}

Write-Host "[2/3] Syncing frontend assets into go:embed directory..." -ForegroundColor Cyan
if (Test-Path $EmbedDir) {
    Remove-Item -Recurse -Force (Join-Path $EmbedDir "*")
} else {
    New-Item -ItemType Directory -Force -Path $EmbedDir | Out-Null
}
Copy-Item -Recurse -Force (Join-Path $WebDir "dist\*") $EmbedDir

Write-Host "[3/3] Compiling single Go binary..." -ForegroundColor Cyan
Push-Location $ServerDir
try {
    go build -ldflags="-s -w" -o $OutputExe ./cmd/opencortex
    if ($LASTEXITCODE -ne 0) { throw "Go build failed." }
} finally {
    Pop-Location
}

Write-Host "Done! Output binary: $OutputExe" -ForegroundColor Green
