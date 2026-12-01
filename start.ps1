param(
  [int]$Port = 4580,
  [switch]$NoBrowser
)

Set-Location $PSScriptRoot
if (Test-Path "$env:USERPROFILE\.local\nodejs\node.exe") {
  $env:PATH = "$env:USERPROFILE\.local\nodejs;$env:PATH"
}

if (-not (Test-Path "node_modules") -or -not (Test-Path "packages\web\dist\index.html")) {
  & "$PSScriptRoot\setup.ps1"
}

$env:PORT = "$Port"

if (-not $NoBrowser) {
  Start-Job -ScriptBlock {
    param($p)
    Start-Sleep -Seconds 2
    Start-Process "http://localhost:$p"
  } -ArgumentList $Port | Out-Null
}

& npm.cmd start
