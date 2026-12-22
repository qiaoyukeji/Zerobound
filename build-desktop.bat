@echo off
chcp 65001 >nul
setlocal EnableDelayedExpansion
cd /d "%~dp0"

echo ============================================================
echo   Zero-Trust Portal - One-click Desktop Build
echo ============================================================
echo.

REM ---- Request administrator privileges (needed for toolchain install) ----
net session >nul 2>&1
if %errorlevel% neq 0 (
  echo [INFO] Requesting administrator privileges...
  powershell -NoProfile -Command "Start-Process -FilePath '%~f0' -ArgumentList '%*' -Verb RunAs"
  if %errorlevel% neq 0 (
    echo [ERROR] Failed to request elevation. Please right-click this file and choose "Run as administrator".
    pause
    exit /b 1
  )
  exit /b 0
)

echo [INFO] Running with administrator privileges.
echo.

REM ---- Locate node ----
where node >nul 2>&1
if %errorlevel% neq 0 (
  echo [ERROR] Node.js not found in PATH. Please install Node.js 18+ first.
  pause
  exit /b 1
)

REM ---- Run the one-click build script ----
node scripts\build-desktop.js %*
set BUILD_CODE=%errorlevel%

echo.
if %BUILD_CODE% equ 0 (
  echo [DONE] Build finished successfully.
) else (
  echo [FAIL] Build failed with exit code %BUILD_CODE%. See the messages above.
)
echo.
echo Press any key to close...
pause >nul
exit /b %BUILD_CODE%
