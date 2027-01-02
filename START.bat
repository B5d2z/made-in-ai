@echo off
chcp 65001 >nul
setlocal
cd /d "%~dp0"
title MADE IN AI
echo MADE IN AI
echo Build your AI. Teach it. Own it.
echo.

where node >nul 2>&1
if errorlevel 1 goto install_node
node -e "const [major,minor]=process.versions.node.split('.').map(Number);process.exit((major===22 && minor>=12) || major===24 || major>=26 ? 0 : 1)"
if errorlevel 1 (
  echo Please install Node.js 24 LTS or newer supported LTS from https://nodejs.org and reopen START.bat.
  pause
  exit /b 1
)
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
%PY% -c "import sys; raise SystemExit(0 if sys.version_info >= (3, 11) else 1)"
if errorlevel 1 (
  echo Please install Python 3.11 or newer from https://www.python.org and reopen START.bat.
  pause
  exit /b 1
)
echo [2/5] Python OK

if not exist "node_modules\.bin\install-electron.cmd" goto install_packages
if not exist "node_modules\.bin\vite.cmd" goto install_packages
node -e "const fs=require('node:fs');const lock=require('./package-lock.json');const pkg=require('./package.json');for(const n of Object.keys({...pkg.dependencies,...pkg.devDependencies})){const dir='node_modules/'+n;if(!fs.existsSync(dir+'/package.json') || require('./'+dir+'/package.json').version!==lock.packages[dir].version)process.exit(1)}"
if not errorlevel 1 goto npm_ok
:install_packages
echo [3/5] Installing app packages...
call npm ci --include=dev --no-fund
if errorlevel 1 goto fail
:npm_ok
echo [3/5] Checking Electron. The first download can take a few minutes...
call npm run setup
if errorlevel 1 goto electron_fail
if not exist "node_modules\electron\dist\electron.exe" goto electron_fail
echo [3/5] App packages OK
goto electron_ok
:electron_fail
echo Could not install Electron. Check access to GitHub Releases and run START.bat again.
goto fail
:electron_ok

if exist ".venv\.ready" goto env_refresh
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
"%VP%" -m pip install torch torchvision --index-url https://download.pytorch.org/whl/cu126
if not errorlevel 1 goto torch_done
echo CUDA build failed. Falling back to the standard build...
:torch_cpu
"%VP%" -m pip install torch torchvision
if errorlevel 1 goto fail
:torch_done
"%VP%" -m pip install -r backend\requirements.txt
if errorlevel 1 goto fail
echo Running a quick self-test...
"%VP%" backend\selftest.py
if errorlevel 1 echo Self-test reported a problem. The app will still start.
echo ok> ".venv\.ready"
goto env_ok
:env_refresh
if not exist ".venv\Scripts\python.exe" goto fail
echo [4/5] Updating training libraries...
".venv\Scripts\python.exe" -m pip install -r backend\requirements.txt
if errorlevel 1 goto fail
:env_ok
echo [4/5] Training environment OK

echo [5/5] Building MADE IN AI...
call npm run build
if errorlevel 1 goto fail
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "tools\desktop-shortcut.ps1"
if errorlevel 1 echo Could not create the desktop shortcut. Starting the app anyway.
start "" "node_modules\electron\dist\electron.exe" "%CD%"
if errorlevel 1 goto fail
exit /b 0

:fail
echo.
echo Something failed. Scroll up to read the error and send it to me.
pause
exit /b 1
