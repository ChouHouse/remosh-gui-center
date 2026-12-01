@echo off
rem Remogui on this computer, without Docker (Windows). Needs Node.js 22.13+.
rem   start.bat [--port 8080] [--lan] [--password ^<pw^>] [--no-open] [--help]
rem Everything else is in scripts\start-local.mjs.
setlocal
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo [Remogui] Node.js is not installed. Get the LTS version ^(22 or newer^) from https://nodejs.org/
  echo           or run: winget install OpenJS.NodeJS.LTS
  pause
  exit /b 1
)
node -e "process.exit(parseInt(process.versions.node) >= 22 ? 0 : 1)" 2>nul
if errorlevel 1 (
  echo [Remogui] Node.js 22.13 or newer is needed. Get the LTS version from https://nodejs.org/
  pause
  exit /b 1
)
node scripts\start-local.mjs %*
if errorlevel 1 pause
endlocal
