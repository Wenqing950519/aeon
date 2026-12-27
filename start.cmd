@echo off
rem Only plain ASCII in this file: other characters make the command window lose its place in it.
chcp 65001 >nul
cd /d "%~dp0"
title AEON
node -e "process.exit(Number(process.versions.node.split('.')[0]) < 24 ? 1 : 0)" >nul 2>nul
if errorlevel 1 goto missing
node scripts\dev.mjs --open
echo.
pause
exit /b

:missing
type scripts\need-node.txt
pause
start "" https://nodejs.org/zh-tw/download
