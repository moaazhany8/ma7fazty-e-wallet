@echo off
setlocal
cd /d "%~dp0"
title MA7fazty Wallet

echo ========================================
echo        MA7fazty - Windows Launcher
echo ========================================

where pnpm >nul 2>nul
if errorlevel 1 (
  echo pnpm was not found. Install Node.js 20+ and pnpm 10+, then run this file again.
  pause
  exit /b 1
)

if not exist ".env" (
  copy /Y ".env.example" ".env" >nul
  echo A new .env file was created.
  echo Enter your MySQL DATABASE_URL, save Notepad, close it, then run this file again.
  notepad ".env"
  pause
  exit /b 0
)

echo Installing dependencies...
pnpm install
if errorlevel 1 goto :error

echo Applying database migrations...
pnpm db:migrate
if errorlevel 1 goto :error

echo Starting MA7fazty...
start "MA7fazty Server" cmd /k "cd /d "%~dp0" && pnpm dev"
timeout /t 5 /nobreak >nul
start "" "http://localhost:3000"
echo The server is running at http://localhost:3000
exit /b 0

:error
echo.
echo Something failed. Read the error above, then send it for support.
pause
exit /b 1
