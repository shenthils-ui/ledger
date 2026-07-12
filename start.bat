@echo off
setlocal
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo.
  echo   Ledger needs Node.js, which is not installed ^(or not on your PATH^).
  echo   Download the free LTS version from  https://nodejs.org  install it,
  echo   then double-click start.bat again.
  echo.
  pause
  exit /b 1
)

if not exist node_modules (
  echo First run: installing dependencies. This happens only once...
  call npm install --no-audit --no-fund
  if errorlevel 1 goto :err
)

if not exist dist\index.html (
  echo First run: building the app. This happens only once...
  call npm run build
  if errorlevel 1 goto :err
)

echo Starting Ledger...
start "" "http://localhost:8765"
node server\index.js
goto :eof

:err
echo.
echo Something went wrong. Read the messages above; running start.bat again
echo usually helps if the problem was a flaky download.
pause
exit /b 1
