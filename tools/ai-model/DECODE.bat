@echo off
title AutoPoint - decode transfer
setlocal
set "PSModulePath="

rem Double-click entry point on the far side of the transfer device. Ships next to
rem AutoPoint-Decode.ps1 and the AutoPoint-Text-*.txt chunks, and works from wherever they
rem were copied: every path is derived from this file's own location (%~dp0). pushd rather
rem than `cd /d` so it also works from a network share or a redirected Desktop.
pushd "%~dp0" || (
  echo Could not open "%~dp0".
  pause
  exit /b 1
)

echo.
echo   AutoPoint - decode transfer
echo   ===========================
echo   Folder: %CD%
echo.

where powershell >nul 2>&1 || (
  echo   PowerShell was not found, which should not be possible on Windows 10 or 11.
  echo   Nothing has been changed.
  pause
  popd
  exit /b 1
)

rem -ExecutionPolicy Bypass is scoped to THIS run only and changes no machine setting.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0AutoPoint-Decode.ps1" %*
set "RC=%ERRORLEVEL%"

echo.
if "%RC%"=="0" (
  echo   Decoded. Next: double-click INSTALL-OFFLINE.bat in the decoded folder.
) else (
  echo   Decoding stopped. Read the message above -- it names what to re-send.
)
echo.
pause
popd
exit /b %RC%
