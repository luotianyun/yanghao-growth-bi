@echo off
cd /d "%~dp0"
where.exe node >nul 2>&1
if errorlevel 1 (
  echo Install Node.js 22.13 or later, then run this file again.
  pause
  exit /b 1
)
call npm.cmd ci --no-audit --no-fund
if errorlevel 1 goto failed
call npm.cmd run deploy -- --login
if errorlevel 1 goto failed
pause
exit /b 0
:failed
echo Deployment did not finish. Fix the error above, then run this file again.
pause
exit /b 1
