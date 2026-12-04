@echo off
rem Local offline copy of MangaView: builds the project and serves it at http://127.0.0.1:4173/ (Vite preview).
rem After the first visit the app is cached by its service worker and keeps working offline, so you can close
rem this window and still open the installed app. Re-run this file to pick up a new build.
rem Regular users do not need this:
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

echo Building MangaView ^(a few seconds^)...
node "%~dp0node_modules\vite\bin\vite.js" build
if errorlevel 1 (
    echo.
    echo Build failed. Fix the errors above and run this file again.
    pause
    exit /b 1
)

node "%~dp0scripts\prepare-preview.ts"
if errorlevel 1 (
    echo.
    pause
    exit /b 1
)

echo.
echo MangaView: http://127.0.0.1:4173/
echo After the first visit the app is cached for offline use ^(install it from the browser's address bar if you like^).
echo You may close this window once the page has loaded: the installed app keeps working offline.
echo Run this file again after the code changes; the app then offers to refresh to the new version.
node "%~dp0node_modules\vite\bin\vite.js" preview
if errorlevel 1 (
    echo.
    echo The server stopped. If another program is using port 4173, close it and run local_run.bat again.
    pause
    exit /b 1
)
