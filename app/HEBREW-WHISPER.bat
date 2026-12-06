@echo off
setlocal enableextensions
rem Opens Hebrew Whisper. Since 2.0 the app is shell\HebrewWhisper.exe (Start menu / desktop
rem shortcut "תמלול עברית"); this file is only a fallback for an install without it.
set "HW_ROOT=%~dp0"
if exist "%HW_ROOT%shell\HebrewWhisper.exe" (
  start "" "%HW_ROOT%shell\HebrewWhisper.exe"
  exit /b 0
)
if not exist "%HW_ROOT%python\pythonw.exe" (
  echo   python\pythonw.exe is missing. Extract the bundle again.
  pause
  exit /b 1
)
start "" "%HW_ROOT%python\pythonw.exe" -X utf8 "%HW_ROOT%app\server.py"
exit /b 0
