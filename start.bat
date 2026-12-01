@echo off
setlocal
cd /d "%~dp0"
set "PATH=%USERPROFILE%\.local\nodejs;%PATH%"

if not exist "node_modules" (
  call setup.bat
  if errorlevel 1 exit /b 1
) else if not exist "packages\web\dist\index.html" (
  call setup.bat
  if errorlevel 1 exit /b 1
)

if "%PORT%"=="" set "PORT=4580"

echo Starting Serial Nexus Core Server on port %PORT%...
if /i not "%~1"=="--no-browser" (
  start "" cmd /c "timeout /t 2 /nobreak >nul && start http://localhost:%PORT%"
)

call npm.cmd start
