@echo off
setlocal
cd /d "%~dp0"

set "NODE_DIR=%USERPROFILE%\.local\nodejs"
if exist "%NODE_DIR%\node.exe" set "PATH=%NODE_DIR%;%PATH%"

where node >nul 2>nul
if errorlevel 1 (
  echo [Serial Nexus] Node.js not found. Downloading portable Node.js v22.14.0 LTS ^(Windows x64^)...
  if not exist "%USERPROFILE%\.local" mkdir "%USERPROFILE%\.local"
  curl.exe -fsSL "https://nodejs.org/dist/v22.14.0/node-v22.14.0-win-x64.zip" -o "%TEMP%\node22.zip"
  if errorlevel 1 (
    echo [ERROR] Failed to download Node.js. Please install Node.js 22+ manually.
    exit /b 1
  )
  powershell -NoProfile -Command "Expand-Archive -Path '%TEMP%\node22.zip' -DestinationPath '%TEMP%\node22_extract' -Force; $inner = Get-ChildItem '%TEMP%\node22_extract' | Select-Object -First 1; if (Test-Path '%NODE_DIR%') { Remove-Item -Recurse -Force '%NODE_DIR%' }; Move-Item $inner.FullName '%NODE_DIR%'; Remove-Item -Force '%TEMP%\node22.zip'; Remove-Item -Recurse -Force '%TEMP%\node22_extract'"
  set "PATH=%NODE_DIR%;%PATH%"
)

echo [Serial Nexus] Using Node:
node -v

echo [Serial Nexus] Installing npm workspace dependencies...
call npm.cmd install --no-audit --no-fund
if errorlevel 1 exit /b 1

echo [Serial Nexus] Building shared SDK and Web UI...
call npm.cmd run build
if errorlevel 1 exit /b 1

echo.
echo [Serial Nexus] Setup complete! Run start.bat to launch Serial Nexus.
