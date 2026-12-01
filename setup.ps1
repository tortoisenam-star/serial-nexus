$ErrorActionPreference = "Stop"
Set-Location $PSScriptRoot

$nodeDir = "$env:USERPROFILE\.local\nodejs"
if (Test-Path "$nodeDir\node.exe") {
  $env:PATH = "$nodeDir;$env:PATH"
}

if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  Write-Host "[Serial Nexus] Node.js not found. Downloading portable Node.js v22.14.0 LTS (Windows x64)..."
  New-Item -ItemType Directory -Force -Path "$env:USERPROFILE\.local" | Out-Null
  $zipPath = "$env:TEMP\node22.zip"
  & curl.exe -fsSL "https://nodejs.org/dist/v22.14.0/node-v22.14.0-win-x64.zip" -o $zipPath
  if ($LASTEXITCODE -ne 0) { throw "Failed to download Node.js" }
  $extractTmp = "$env:TEMP\node22_extract"
  if (Test-Path $extractTmp) { Remove-Item -Recurse -Force $extractTmp }
  Expand-Archive -Path $zipPath -DestinationPath $extractTmp -Force
  $inner = Get-ChildItem $extractTmp | Select-Object -First 1
  if (Test-Path $nodeDir) { Remove-Item -Recurse -Force $nodeDir }
  Move-Item -Path $inner.FullName -Destination $nodeDir
  Remove-Item -Force $zipPath -ErrorAction SilentlyContinue
  Remove-Item -Recurse -Force $extractTmp -ErrorAction SilentlyContinue
  $env:PATH = "$nodeDir;$env:PATH"
}

Write-Host "[Serial Nexus] Node version: $(node -v)"
& npm.cmd install --no-audit --no-fund
if ($LASTEXITCODE -ne 0) { throw "npm install failed" }
& npm.cmd run build
if ($LASTEXITCODE -ne 0) { throw "build failed" }
Write-Host "[Serial Nexus] Setup complete! Run .\start.ps1 to launch."
