@echo off
title FronkChain
cd /d "%~dp0"
if not exist fronk.js (
  echo Please unzip the whole folder first, then open this file from the unzipped folder.
  pause
  exit /b
)
set "NODE=node"
where node >nul 2>nul
if not errorlevel 1 goto start
if exist "%ProgramFiles%\nodejs\node.exe" goto found
echo FronkChain runs on Node.js, a free program that this computer doesn't have yet.
where winget >nul 2>nul
if errorlevel 1 goto byhand
echo Windows can download and install it from the makers of Node.js. Windows may ask you to allow it.
echo.
choice /c YN /m "Install Node.js now"
if errorlevel 2 goto byhand
winget install --id OpenJS.NodeJS.LTS --exact --source winget --accept-source-agreements --accept-package-agreements
if exist "%ProgramFiles%\nodejs\node.exe" goto found
echo.
echo That didn't work.
:byhand
echo Install the LTS version from https://nodejs.org and open this file again.
pause
exit /b
:found
set "NODE=%ProgramFiles%\nodejs\node.exe"
:start
echo Leave this window open. Closing it stops FronkChain.
"%NODE%" fronk.js --open
pause
