@echo off
setlocal DisableDelayedExpansion
title Starting the game
set "HERE=%~dp0"
set "POWERSHELL=%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe"

rem Opened inside the zip, Windows unpacks only this one file into a temporary folder.
if not exist "%HERE%game-server.ps1" goto missing
if not exist "%HERE%dist\index.html" goto missing
if not exist "%HERE%dist\assets\" goto missing
if not exist "%POWERSHELL%" goto nopowershell

"%POWERSHELL%" -NoLogo -NoProfile -ExecutionPolicy Bypass -File "%HERE%game-server.ps1"
if not errorlevel 1 exit /b 0
echo.
echo   The game could not start. The reason is shown above.
goto stay

:missing
title The game cannot start yet
echo.
if /i not "%HERE:.zip=%"=="%HERE%" goto inzip
echo   The game files are missing.
echo.
echo   This file only works inside the full game folder, next to the
echo   folder named "dist".
echo.
echo   What to do:
echo     1. Find the game zip you downloaded.
echo     2. Right-click it, choose "Extract All...", then "Extract".
echo     3. Open the new folder and start the game from there.
echo        Do not move this file out of that folder.
goto stay

:inzip
echo   The game is still inside the zip file, so it cannot start yet.
echo.
echo   What to do:
echo     1. Close this window.
echo     2. Right-click the zip file, choose "Extract All...",
echo        then "Extract".
echo     3. Open the new folder that appears and start the game
echo        from there.
goto stay

:nopowershell
echo.
echo   Windows PowerShell is missing on this computer. It is a normal part
echo   of Windows 10 and 11, and the game needs it to start.

:stay
echo.
echo   Press any key to close this window.
pause >nul
exit /b 1
