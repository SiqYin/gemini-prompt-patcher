@echo off
chcp 65001 >nul
setlocal EnableExtensions
title gemini-prompt-patcher - Install
cd /d "%~dp0"

echo ==============================================================
echo   gemini-prompt-patcher  -  install the plugin bundle and both rule carriers
echo ==============================================================
echo.

where node >nul 2>nul
if errorlevel 1 (
  echo [FAIL] Node.js not found on PATH. Install Node 18+ and retry.
  pause
  exit /b 1
)

set "ARGS=%*"
if "%ARGS%"=="" set "ARGS="

node "%~dp0tools\install.mjs" %ARGS%
set "CODE=%errorlevel%"
echo.
pause
exit /b %CODE%
