@echo off
setlocal EnableExtensions
cd /d "%~dp0"

set "INTERACTIVE=0"
set "EXIT_CODE=0"

where npm.cmd >nul 2>&1
if errorlevel 1 (
    echo [ERROR] npm.cmd was not found on PATH. Install Node.js 22.18.0+ and try again.
    exit /b 1
)

if not exist "node_modules" (
    echo [ERROR] node_modules is missing. Run "npm.cmd install" first.
    exit /b 1
)

if "%~1"=="" goto :menu

set "CMD=%~1"
if /i "%CMD%"=="help" goto :usage
if /i "%CMD%"=="-h" goto :usage
if /i "%CMD%"=="--help" goto :usage
if /i "%CMD%"=="test" goto :do_test
if /i "%CMD%"=="check" goto :do_check
if /i "%CMD%"=="run" goto :do_run
if /i "%CMD%"=="resume" goto :do_resume
if /i "%CMD%"=="overnight" goto :do_overnight
if /i "%CMD%"=="status" goto :do_status
if /i "%CMD%"=="report" goto :do_report

call :require_env || goto :finish
call npm.cmd run dev -- %*
set "EXIT_CODE=%ERRORLEVEL%"
goto :finish

:menu
set "INTERACTIVE=1"
echo ==========================================
echo  CodeJanitor Launcher
echo ==========================================
echo   1. Check config
echo   2. Run once
echo   3. Resume last run
echo   4. Run overnight (6h)
echo   5. Show status
echo   6. Generate report
echo   7. Run tests
echo   8. Exit
echo.
set "CHOICE=1"
set /p "CHOICE=Select an option [1-8] (default 1): "

if "%CHOICE%"=="1" goto :do_check
if "%CHOICE%"=="2" goto :do_run
if "%CHOICE%"=="3" goto :do_resume
if "%CHOICE%"=="4" goto :do_overnight
if "%CHOICE%"=="5" goto :do_status
if "%CHOICE%"=="6" goto :do_report
if "%CHOICE%"=="7" goto :do_test
if "%CHOICE%"=="8" exit /b 0

echo [ERROR] Invalid choice: %CHOICE%
set "EXIT_CODE=1"
goto :finish

:do_check
call :require_env || goto :finish
call npm.cmd run check
set "EXIT_CODE=%ERRORLEVEL%"
goto :finish

:do_run
call :require_env || goto :finish
call npm.cmd run run:once
set "EXIT_CODE=%ERRORLEVEL%"
goto :finish

:do_resume
call :require_env || goto :finish
call npm.cmd run dev -- run --resume
set "EXIT_CODE=%ERRORLEVEL%"
goto :finish

:do_overnight
call :require_env || goto :finish
call npm.cmd run run:overnight
set "EXIT_CODE=%ERRORLEVEL%"
goto :finish

:do_status
call :require_env || goto :finish
call npm.cmd run dev -- status
set "EXIT_CODE=%ERRORLEVEL%"
goto :finish

:do_report
call :require_env || goto :finish
call npm.cmd run dev -- report
set "EXIT_CODE=%ERRORLEVEL%"
goto :finish

:do_test
call npm.cmd test
set "EXIT_CODE=%ERRORLEVEL%"
goto :finish

:usage
echo Usage: run.bat [command]
echo.
echo Commands:
echo   check       Validate config and target Git repo state
echo   run         Run a single maintenance cycle
echo   resume      Resume the latest run from its last checkpoint
echo   overnight   Run the unattended overnight loop
echo   status      Show the latest checkpoint status
echo   report      Regenerate the morning report
echo   test        Run the test suite
echo   help        Show this help message
echo.
echo Any other arguments are forwarded to: npm.cmd run dev -- ^<args^>
echo Run with no arguments for an interactive menu.
exit /b 0

:require_env
if exist ".env" exit /b 0
if defined SONARQUBE_TOKEN if defined SONARQUBE_ORG if defined SONARQUBE_PROJECT_KEY if defined TARGET_REPO_PATH exit /b 0
echo [ERROR] Missing .env file and required environment variables.
echo Copy .env.example to .env and fill in:
echo   SONARQUBE_TOKEN, SONARQUBE_ORG, SONARQUBE_PROJECT_KEY, TARGET_REPO_PATH
set "EXIT_CODE=1"
exit /b 1

:finish
if "%INTERACTIVE%"=="1" (
    echo.
    pause
)
exit /b %EXIT_CODE%
