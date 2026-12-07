@echo off
title Kanon Hotel - Back Office
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo.
  echo Node.js is not installed on this computer.
  echo Please install the "LTS" version from https://nodejs.org then run this file again.
  echo.
  start https://nodejs.org/en/download
  pause
  exit /b 1
)
if not exist .env (
  copy /Y .env.example .env >nul
  echo.
  echo FIRST TIME SETUP: Notepad will open the private settings file.
  echo Type your admin password after ADMIN_PASSWORD=  then press Ctrl+S to save and close Notepad.
  echo.
  start "" /wait notepad .env
)
if not exist node_modules\pg\package.json (
  echo Installing or updating the system. This takes a minute...
  call npm install --omit=dev
  if errorlevel 1 (
    echo Installation failed. Check the internet connection and try again.
    pause
    exit /b 1
  )
)
echo.
echo Kanon back office is starting...
echo Staff login:  http://localhost:3000/staff
echo Keep this window open while you use the system. Close it to stop.
echo.
start "" http://localhost:3000/staff
node server.js
pause
