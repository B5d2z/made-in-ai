@echo off
chcp 65001 >nul
cd /d "%~dp0"
title MADE IN AI - Update
echo ============================================
echo    MADE IN AI  -  Update
echo ============================================
echo Close MADE IN AI before updating.
echo.
set "ZIPARG=%~1"
if "%ZIPARG%"=="" goto auto
powershell -NoProfile -ExecutionPolicy Bypass -File "tools\update.ps1" -Zip "%ZIPARG%"
goto after
:auto
powershell -NoProfile -ExecutionPolicy Bypass -File "tools\update.ps1"
:after
if errorlevel 1 goto fail
call START.bat
exit /b 0
:fail
echo.
echo Update failed. Your previous version is saved in the .backup folder.
pause
exit /b 1
