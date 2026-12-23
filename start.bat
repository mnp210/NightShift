@echo off
setlocal
title RepoNight Launcher

cd /d "%~dp0"

echo ============================================
echo   RepoNight - Starting Project
echo ============================================
echo.

where node >nul 2>nul
if errorlevel 1 (
    echo [ERROR] Node.js is not installed or not in PATH.
    pause
    exit /b 1
)

where npm.cmd >nul 2>nul
if errorlevel 1 (
    echo [ERROR] npm.cmd is not found in PATH.
    pause
    exit /b 1
)

if not exist "node_modules" (
    echo [INFO] Installing dependencies...
    call npm.cmd install
    if errorlevel 1 (
        echo [ERROR] npm install failed.
        pause
        exit /b 1
    )
)

REM Start Ollama in the background only if it is not already listening on 11434
powershell -NoProfile -Command "try { Invoke-RestMethod -Uri 'http://127.0.0.1:11434/api/version' -TimeoutSec 2 | Out-Null; exit 0 } catch { exit 1 }" >nul 2>nul
if errorlevel 1 (
    where ollama >nul 2>nul
    if not errorlevel 1 (
        echo [INFO] Starting Ollama server...
        start "Ollama Server" /min ollama serve
        timeout /t 3 /nobreak >nul
    ) else (
        echo [WARN] Ollama not found in PATH; continuing without starting Ollama.
    )
) else (
    echo [OK] Ollama is already running on http://127.0.0.1:11434
)

echo [INFO] Launching RepoNight API (http://localhost:4000) and Web UI (http://localhost:5173)...
echo [INFO] Your browser will open automatically in a few seconds.
echo [INFO] Press Ctrl+C in this window to stop RepoNight.
echo.

REM Open the browser once the Vite dev server responds
start "" /b powershell -NoProfile -WindowStyle Hidden -Command "for ($i = 0; $i -lt 30; $i++) { try { $r = Invoke-WebRequest -Uri 'http://localhost:5173' -UseBasicParsing -TimeoutSec 1; if ($r.StatusCode -ge 200) { Start-Process 'http://localhost:5173'; exit 0 } } catch {} ; Start-Sleep -Seconds 1 }"

call npm.cmd run dev
if errorlevel 1 (
    echo.
    echo [ERROR] RepoNight exited with an error.
    pause
    exit /b 1
)
