@echo off
setlocal
rem Double-click this file to trust the dev certificate (UAC prompt) and install the newest signed UWP package.
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0install.ps1" %* -Launch
set "EXITCODE=%ERRORLEVEL%"
echo.
if not "%EXITCODE%"=="0" (
  echo Installation failed with exit code %EXITCODE%. See the message above.
) else (
  echo Installation finished.
)
echo Press any key to close this window . . .
pause >nul
exit /b %EXITCODE%
