@echo off
setlocal EnableExtensions
title RepoNight — One-Click Launcher

cd /d "%~dp0"

echo ============================================
echo   RepoNight 3.0 - One-Click Launcher
echo ============================================
echo.

REM 1. Verify Node.js and npm
where node >nul 2>nul
if errorlevel 1 (
    echo [ERROR] Node.js is not installed or not in PATH.
    echo         Install Node.js ^>= 22.18.0 and run start.bat again.
    pause
    exit /b 1
)

where npm.cmd >nul 2>nul
if errorlevel 1 (
    echo [ERROR] npm.cmd is not found in PATH.
    pause
    exit /b 1
)

REM 2. Bootstrap .env from .env.example on first launch (never overwrites existing .env)
if not exist ".env" (
    if exist ".env.example" (
        copy /Y ".env.example" ".env" >nul
        echo [INFO] Created .env from .env.example. Add your tokens locally if needed.
    ) else (
        echo [WARN] .env and .env.example not found; continuing with defaults.
    )
)

REM 3. Install dependencies if node_modules is missing
if not exist "node_modules" (
    echo [INFO] Installing dependencies...
    if exist "package-lock.json" (
        call npm.cmd ci
        if errorlevel 1 call npm.cmd install
    ) else (
        call npm.cmd install
    )
    if errorlevel 1 (
        echo [ERROR] Dependency installation failed.
        pause
        exit /b 1
    )
)

REM 4. Repair stale @reponight/* NTFS junctions if this folder was moved or renamed
powershell -NoProfile -ExecutionPolicy Bypass -Command ^
  "$root = (Get-Location).Path; " ^
  "$map = @{ shared='packages\shared'; persistence='packages\persistence'; integrations='packages\integrations'; agents='packages\agents'; orchestration='packages\orchestration'; api='apps\api'; web='apps\web' }; " ^
  "$fixed = 0; " ^
  "foreach ($k in $map.Keys) { " ^
  "  $link = Join-Path $root ('node_modules\@reponight\' + $k); " ^
  "  $target = Join-Path $root $map[$k]; " ^
  "  if (Test-Path $target) { " ^
  "    $it = Get-Item $link -ErrorAction SilentlyContinue; " ^
  "    $cur = if ($it -and $it.Target) { ($it.Target | Select-Object -First 1) } else { '' }; " ^
  "    if (-not $it -or ($it.LinkType -eq 'Junction' -and $cur -ne $target)) { " ^
  "      if ($it -and $it.LinkType -eq 'Junction') { cmd /c rmdir \"$link\" | Out-Null }; " ^
  "      $parent = Split-Path $link -Parent; if (-not (Test-Path $parent)) { New-Item -ItemType Directory -Path $parent -Force | Out-Null }; " ^
  "      cmd /c mklink /J \"$link\" \"$target\" | Out-Null; $fixed++ " ^
  "    } " ^
  "  } " ^
  "}; " ^
  "if ($fixed -gt 0) { Write-Host \"[INFO] Repaired $fixed workspace link(s) for current folder.\" }"

REM 5. Build shared workspace libraries if any compiled dist entrypoint is missing
set "NEED_BUILD=0"
if not exist "packages\shared\dist\index.js" set "NEED_BUILD=1"
if not exist "packages\persistence\dist\index.js" set "NEED_BUILD=1"
if not exist "packages\integrations\dist\index.js" set "NEED_BUILD=1"
if not exist "packages\agents\dist\index.js" set "NEED_BUILD=1"
if not exist "packages\orchestration\dist\index.js" set "NEED_BUILD=1"
if "%NEED_BUILD%"=="1" (
    echo [INFO] Building workspace libraries...
    call npm.cmd run build:libs
    if errorlevel 1 (
        echo [ERROR] npm run build:libs failed.
        pause
        exit /b 1
    )
)

REM 6. Start Ollama server if not already listening on loopback port 11434
powershell -NoProfile -Command "try { Invoke-RestMethod -Uri 'http://127.0.0.1:11434/api/version' -TimeoutSec 2 | Out-Null; exit 0 } catch { exit 1 }" >nul 2>nul
if errorlevel 1 (
    where ollama >nul 2>nul
    if not errorlevel 1 (
        echo [INFO] Starting Ollama server...
        start "Ollama Server" /min ollama serve
        powershell -NoProfile -Command "for ($i = 0; $i -lt 10; $i++) { try { Invoke-RestMethod -Uri 'http://127.0.0.1:11434/api/version' -TimeoutSec 1 | Out-Null; Write-Host '[OK] Ollama is ready on http://127.0.0.1:11434'; exit 0 } catch { Start-Sleep -Seconds 1 } }; Write-Host '[WARN] Ollama did not respond within 10s; continuing.'"
    ) else (
        echo [WARN] Ollama not found in PATH; continuing without starting Ollama.
    )
) else (
    echo [OK] Ollama is already running on http://127.0.0.1:11434
)

REM 7. If RepoNight Web UI + API are already running, just open the browser
powershell -NoProfile -Command "try { $w = Invoke-WebRequest -Uri 'http://localhost:5173' -UseBasicParsing -TimeoutSec 1; $a = Invoke-WebRequest -Uri 'http://127.0.0.1:4000/api/health' -UseBasicParsing -TimeoutSec 1; if ($w.StatusCode -ge 200 -and $a.StatusCode -ge 200) { exit 0 } } catch {}; exit 1" >nul 2>nul
if not errorlevel 1 (
    echo [OK] RepoNight is already running. Opening http://localhost:5173 ...
    start "" "http://localhost:5173"
    exit /b 0
)

echo.
echo [INFO] Starting RepoNight API (http://127.0.0.1:4000) and Web UI (http://localhost:5173)...
echo [INFO] Your browser will open automatically once both servers are ready.
echo [INFO] Press Ctrl+C in this window to stop RepoNight.
echo.

REM 8. Poll both Web UI and API health before opening browser
start "" /b powershell -NoProfile -WindowStyle Hidden -Command "for ($i = 0; $i -lt 45; $i++) { try { $w = Invoke-WebRequest -Uri 'http://localhost:5173' -UseBasicParsing -TimeoutSec 1; $a = Invoke-WebRequest -Uri 'http://127.0.0.1:4000/api/health' -UseBasicParsing -TimeoutSec 1; if ($w.StatusCode -ge 200 -and $a.StatusCode -ge 200) { Start-Process 'http://localhost:5173'; exit 0 } } catch {} ; Start-Sleep -Seconds 1 }"

call npm.cmd run dev
if errorlevel 1 (
    echo.
    echo [ERROR] RepoNight exited with an error.
    pause
    exit /b 1
)
