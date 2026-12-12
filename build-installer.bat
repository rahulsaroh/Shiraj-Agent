@echo off
setlocal DisableDelayedExpansion
title Shiraj Agent Installer Build

pushd "%~dp0" || goto :failure

where node.exe >nul 2>&1
if errorlevel 1 (
    echo [ERROR] Install Node.js 24 LTS and add it to PATH.
    goto :build_failed
)

where bun >nul 2>&1
if errorlevel 1 (
    echo [ERROR] Install Bun from https://bun.sh/ and add it to PATH.
    goto :build_failed
)

if not exist "node_modules\electron-builder\package.json" (
    call bun install --frozen-lockfile
    if errorlevel 1 goto :build_failed
)

set "APP_VERSION="
for /f "delims=" %%V in ('node -p "require('./package.json').version"') do set "APP_VERSION=%%V"
if not defined APP_VERSION goto :build_failed

set "ELECTRON_BUILDER_COMPRESSION_LEVEL=1"
call bun run build-win:x64
if errorlevel 1 goto :build_failed

set "INSTALLER=%CD%\out\Shiraj Agent-%APP_VERSION%-win-x64.exe"
if not exist "%INSTALLER%" (
    echo [ERROR] Expected installer was not found at "%INSTALLER%".
    goto :build_failed
)

echo.
echo Installer created at "%INSTALLER%".
popd
if /i not "%~1"=="--no-pause" pause
exit /b 0

:build_failed
popd
:failure
echo.
echo [ERROR] Installer build failed. Review the output above.
if /i not "%~1"=="--no-pause" pause
exit /b 1
