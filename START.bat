@echo off
chcp 65001 >nul
setlocal
cd /d "%~dp0"
title MADE IN AI - Setup and Start
echo ============================================
echo    MADE IN AI  -  By GenssisAI
echo ============================================
echo.

where node >nul 2>&1
if errorlevel 1 goto install_node
echo [1/5] Node.js OK
goto node_ok
:install_node
echo [1/5] Node.js not found. Installing with winget...
winget install -e --id OpenJS.NodeJS.LTS --accept-package-agreements --accept-source-agreements
if errorlevel 1 goto node_manual
echo.
echo Node.js installed. Please CLOSE this window and run START.bat again.
pause
exit /b 0
:node_manual
echo Could not install Node.js automatically.
echo Install it from https://nodejs.org then run START.bat again.
pause
exit /b 1
:node_ok

set "PY="
py -3 --version >nul 2>&1
if not errorlevel 1 set "PY=py -3"
if defined PY goto py_ok
python --version >nul 2>&1
if not errorlevel 1 set "PY=python"
if defined PY goto py_ok
echo [2/5] Python not found. Installing Python 3.12 with winget...
winget install -e --id Python.Python.3.12 --accept-package-agreements --accept-source-agreements
if errorlevel 1 goto py_manual
echo.
echo Python installed. Please CLOSE this window and run START.bat again.
pause
exit /b 0
:py_manual
echo Could not install Python automatically.
echo Install it from https://www.python.org (tick "Add python.exe to PATH") then run START.bat again.
pause
exit /b 1
:py_ok
echo [2/5] Python OK

if exist "node_modules\electron" if exist "node_modules\.bin\vite.cmd" if exist "node_modules\react" if exist "node_modules\zustand" goto npm_ok
echo [3/5] Installing app packages. First time only, takes a few minutes...
call npm install
if errorlevel 1 goto fail
:npm_ok
set "ELECTRON_SKIP_BINARY_DOWNLOAD="
node node_modules\electron\install.js
if exist "node_modules\electron\path.txt" goto electron_ok
echo Electron binary was not installed by npm. Downloading it directly...
for /f "usebackq delims=" %%v in (`node -p "require('./node_modules/electron/package.json').version"`) do set "EV=%%v"
set "EA=x64"
if /i "%PROCESSOR_ARCHITECTURE%"=="ARM64" set "EA=arm64"
set "EZ=%TEMP%\electron-v%EV%.zip"
powershell -NoProfile -Command "$ProgressPreference='SilentlyContinue'; Invoke-WebRequest -UseBasicParsing -Uri 'https://github.com/electron/electron/releases/download/v%EV%/electron-v%EV%-win32-%EA%.zip' -OutFile '%EZ%'"
if errorlevel 1 goto fail
if exist "node_modules\electron\dist" rmdir /s /q "node_modules\electron\dist"
powershell -NoProfile -Command "Expand-Archive -Force -Path '%EZ%' -DestinationPath 'node_modules\electron\dist'"
if errorlevel 1 goto fail
powershell -NoProfile -Command "[IO.File]::WriteAllText('node_modules\electron\path.txt','electron.exe')"
del "%EZ%" >nul 2>&1
:electron_ok
echo [3/5] App packages OK

if exist ".venv\.ready" goto env_ok
echo [4/5] Preparing the training environment. First time only, large download...
if exist ".venv\Scripts\python.exe" goto venv_made
%PY% -m venv .venv
if errorlevel 1 goto fail
:venv_made
set "VP=.venv\Scripts\python.exe"
"%VP%" -m pip install --upgrade pip
where nvidia-smi >nul 2>&1
if errorlevel 1 goto torch_cpu
echo NVIDIA GPU detected. Installing PyTorch with CUDA, about 3 GB...
"%VP%" -m pip install torch --index-url https://download.pytorch.org/whl/cu124
if not errorlevel 1 goto torch_done
echo CUDA build failed. Falling back to the standard build...
:torch_cpu
"%VP%" -m pip install torch
if errorlevel 1 goto fail
:torch_done
"%VP%" -m pip install -r backend\requirements.txt
if errorlevel 1 goto fail
echo Running a quick self-test...
"%VP%" backend\selftest.py
if errorlevel 1 echo Self-test reported a problem. The app will still start.
echo ok> ".venv\.ready"
:env_ok
echo [4/5] Training environment OK

echo [5/5] Starting MADE IN AI...
call npm start
if errorlevel 1 goto fail
exit /b 0

:fail
echo.
echo Something failed. Scroll up to read the error and send it to me.
pause
exit /b 1
