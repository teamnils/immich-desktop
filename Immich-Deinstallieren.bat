@echo off
setlocal
chcp 65001 >nul
title Immich deinstallieren

set "KEY=HKCU\Software\Microsoft\Windows\CurrentVersion\Uninstall\Immich"
set "RUN=HKCU\Software\Microsoft\Windows\CurrentVersion\Run"
set "APPROVED=HKCU\Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run"
set "ID=de.teamnils.immichapp"

echo.
echo Immich wird beendet ...
taskkill /F /T /IM Immich.exe >nul 2>&1
ping -n 3 127.0.0.1 >nul

set "UNINSTALLER="
for /f "tokens=2,*" %%A in ('reg query "%KEY%" /v UninstallString 2^>nul ^| find "UninstallString"') do set "UNINSTALLER=%%B"
if not defined UNINSTALLER goto :notinstalled
set "UNINSTALLER=%UNINSTALLER:"=%"
if not exist "%UNINSTALLER%" goto :notinstalled
for %%F in ("%UNINSTALLER%") do set "DIR=%%~dpF"
set "DIR=%DIR:~0,-1%"

echo Immich wird deinstalliert ...
rem _?= makes the uninstaller run in place, so that we can wait for it.
start "" /wait "%UNINSTALLER%" /S _?=%DIR%
if errorlevel 1 goto :failed
del /q "%UNINSTALLER%" >nul 2>&1
rmdir "%DIR%" >nul 2>&1
goto :autostart

:notinstalled
echo Immich ist nicht installiert.

:autostart
reg delete "%RUN%" /v Immich /f >nul 2>&1
reg delete "%APPROVED%" /v Immich /f >nul 2>&1
echo Autostart-Eintrag entfernt.

echo.
echo Sollen auch alle App-Daten gelöscht werden?
echo (Einstellungen, Anmeldung und WebView-Daten dieser App)
choice /c JN /n /m "Löschen? (J/N) "
if errorlevel 2 goto :keep
if not errorlevel 1 goto :keep

if exist "%APPDATA%\%ID%" rmdir /s /q "%APPDATA%\%ID%"
if exist "%LOCALAPPDATA%\%ID%" rmdir /s /q "%LOCALAPPDATA%\%ID%"
if exist "%APPDATA%\%ID%" goto :locked
if exist "%LOCALAPPDATA%\%ID%" goto :locked
echo App-Daten gelöscht.
goto :done

:locked
echo Einige Dateien sind noch in Benutzung. Bitte Windows neu starten und
echo diese Datei erneut ausführen.
goto :done

:keep
echo App-Daten bleiben erhalten.

:done
echo.
echo Fertig.
pause
exit /b 0

:failed
echo.
echo Die Deinstallation ist fehlgeschlagen.
pause
exit /b 1
