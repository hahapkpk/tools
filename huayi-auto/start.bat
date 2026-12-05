@echo off
setlocal
cd /d "%~dp0"
title Huayi Auto Learn

echo ============================================
echo   Huayi Auto Learn  (91huayi course helper)
echo ============================================
echo.

set "PY="
where py >nul 2>nul
if not errorlevel 1 set "PY=py -3"
if defined PY goto check_python
where python >nul 2>nul
if not errorlevel 1 set "PY=python"
if defined PY goto check_python
goto no_python

:check_python
echo [1/3] Python: %PY%
%PY% -c "import sys; print('      version', sys.version.split()[0])"
if errorlevel 1 goto no_python

echo [2/3] Checking selenium ...
%PY% -c "import selenium" >nul 2>nul
if not errorlevel 1 goto run

echo       selenium not found, installing ...
%PY% -m pip install selenium
if errorlevel 1 goto pip_fail

:run
echo [3/3] Starting GUI ...
echo.
%PY% huayi_auto_gui.py
set "RC=%ERRORLEVEL%"
echo.
echo --------------------------------------------
echo Program exited with code %RC%
if not "%RC%"=="0" (
  echo Something went wrong. The message above is the reason.
  pause
)
exit /b %RC%

:no_python
echo.
echo   Python was not found.
echo   Install Python 3.9+ from https://www.python.org/downloads/
echo   and tick "Add python.exe to PATH" during setup.
echo.
pause
exit /b 1

:pip_fail
echo.
echo   pip install failed.
echo   Try the mirror manually:
echo     %PY% -m pip install selenium -i https://pypi.tuna.tsinghua.edu.cn/simple
echo.
pause
exit /b 1
