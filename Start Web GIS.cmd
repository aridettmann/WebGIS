@echo off
rem Starts Web GIS on this laptop if it is not running, then opens it in the browser.
rem WEBGIS_PORT (default 8800) and WEBGIS_NOBROWSER=1 are for tests. The last run's logs are kept as *.previous.log.
setlocal
if not defined WEBGIS_PORT set "WEBGIS_PORT=8800"
set "URL=http://127.0.0.1:%WEBGIS_PORT%/"
set "LOGS=%~dp0logs"
if not exist "%LOGS%" mkdir "%LOGS%"
rem Opening Web GIS ends a pause of the keep-running watchdog ("node tools\keep_running.mjs stop").
if "%WEBGIS_PORT%"=="8800" if exist "%LOGS%\watchdog.paused" del "%LOGS%\watchdog.paused"
curl -s -f -o nul --max-time 5 "%URL%api/health"
if not errorlevel 1 goto open
set "TAG="
if not "%WEBGIS_PORT%"=="8800" set "TAG=-%WEBGIS_PORT%"
if exist "%LOGS%\server%TAG%.out.log" copy /y "%LOGS%\server%TAG%.out.log" "%LOGS%\server%TAG%.out.previous.log" >nul
if exist "%LOGS%\server%TAG%.err.log" copy /y "%LOGS%\server%TAG%.err.log" "%LOGS%\server%TAG%.err.previous.log" >nul
echo Starting Web GIS ...
powershell -NoProfile -Command "Start-Process -FilePath '%~dp0..\tools\node\node.exe' -ArgumentList 'app/server/src/main.ts' -WorkingDirectory '%~dp0.' -WindowStyle Hidden -RedirectStandardOutput '%LOGS%\server%TAG%.out.log' -RedirectStandardError '%LOGS%\server%TAG%.err.log'"
set TRIES=0
:wait
curl -s -f -o nul --max-time 5 "%URL%api/health"
if not errorlevel 1 goto open
set /a TRIES+=1
if %TRIES% GEQ 30 goto failed
ping -n 2 127.0.0.1 >nul
goto wait
:open
if not defined WEBGIS_NOBROWSER start "" "%URL%"
exit /b 0
:failed
echo.
echo Web GIS did not start. The reason should be in "%LOGS%\server%TAG%.err.log".
rem Run hidden by tools\owner-open.vbs (WEBGIS_HIDDEN=1): no key to wait for; that script shows a message window instead.
if not defined WEBGIS_HIDDEN pause
exit /b 1
