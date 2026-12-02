@echo off
rem Local dev server for developing MangaView (Vite). Regular users do not need this:
rem just open https://nohnolife.github.io/mangaview/ in Chrome or Edge.
setlocal
title MangaView local server
cd /d "%~dp0"
if not exist "index.html" (
    echo index.html not found. Keep local_run.bat in the MangaView project root.
    pause
    exit /b 1
)

where node >nul 2>&1
if errorlevel 1 goto nonode
node -e "const [a, b] = process.versions.node.split('.').map(Number); process.exit(a > 22 || (a === 22 && b >= 18) ? 0 : 1)" >nul 2>&1
if errorlevel 1 goto nonode
goto hasnode
:nonode
echo Node.js 22.18 or newer was not found. Install the LTS version from https://nodejs.org/
echo then run this file again.
pause
exit /b 1
:hasnode

if not exist "node_modules\vite" (
    echo Installing dependencies ^(first run only^)...
    call npm install
    if errorlevel 1 (
        echo.
        echo npm install failed. Check your network connection and run this file again.
        pause
        exit /b 1
    )
)

echo MangaView: http://127.0.0.1:4173/
echo Keep this window open while working. Close it or press Ctrl+C to stop.
echo Edits to files under src\ show up in the browser right away.
node node_modules\vite\bin\vite.js
if errorlevel 1 (
    echo.
    echo The server stopped. If port 4173 is already in use, close the other MangaView window first.
    pause
    exit /b 1
)
