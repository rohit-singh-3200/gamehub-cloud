@echo off
setlocal
cd /d "%~dp0"
if not exist node_modules\@tauri-apps\cli\tauri.js (
  call npm ci --no-audit --no-fund
  if errorlevel 1 goto fail
)
call npm test
if errorlevel 1 goto fail
call npm run test:rust -- --locked
if errorlevel 1 goto fail
call npm run build:exe
if errorlevel 1 goto fail
echo Finished. The release app is in dist\GameHub.exe
if not defined CI pause
exit /b 0
:fail
echo Build failed. Check the first error above.
if not defined CI pause
exit /b 1
