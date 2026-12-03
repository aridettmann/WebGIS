@echo off
rem Web GIS: sends the live app and map data to the coworkers' install set in the team folder (only what changed).
rem The destination is the one line in web-gis-data\coworker-install-folder.txt (docs/dev/coworker-setup.md).
rem It ships app\web\dist as it is (what is live); it does not build the web app.
setlocal
cd /d "%~dp0"
python "%~dp0tools\make_coworker_package.py" --publish %*
echo.
pause
