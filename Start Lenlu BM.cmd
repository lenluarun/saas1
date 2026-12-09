@echo off
setlocal
cd /d "%~dp0"
where node >nul 2>&1
if errorlevel 1 goto :node_required
node -e "process.exit(Number(process.versions.node.split('.')[0]) >= 22 ? 0 : 1)"
if errorlevel 1 goto :node_required
if not exist node_modules\tsx\package.json (
  call npm.cmd ci
  if errorlevel 1 goto :failed
)
if not exist dist\sw.js (
  call npm.cmd run build
  if errorlevel 1 goto :failed
)
if not exist ".env" if not defined ADMIN_EMAIL if not exist ".data\live\postgres\PG_VERSION" (
  echo Set up the first owner before starting Lenlu BM.
  echo Copy .env.example to .env, set ADMIN_EMAIL and ADMIN_PASSWORD, then run this launcher again.
  pause
  exit /b 1
)
echo Open http://localhost:3000 once the server is ready.
call npm.cmd start
if errorlevel 1 goto :failed
exit /b 0

:node_required
echo Install Node.js 22 or later, then reopen this file.
pause
exit /b 1

:failed
echo Startup failed. The message above contains the details.
pause
exit /b 1
