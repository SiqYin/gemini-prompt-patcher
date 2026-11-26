@echo off
chcp 65001 >nul
setlocal EnableExtensions
title gemini-prompt-patcher - Restore
cd /d "%~dp0"

echo ==============================================================
echo   gemini-prompt-patcher  -  remove the patch layer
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

node "%~dp0tools\restore.mjs" %ARGS%
set "CODE=%errorlevel%"
echo.
pause
exit /b %CODE%
