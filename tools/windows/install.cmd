@echo off
setlocal EnableExtensions
chcp 65001 >nul

set "SRC_DIR=%~dp0"
set "INSTALL_DIR=%LOCALAPPDATA%\gopeed-extension-ef2"
set "VBS_PATH=%INSTALL_DIR%\ef2-open.vbs"
set "PS_PATH=%INSTALL_DIR%\ef2-open.ps1"

echo ============================================================
echo   Gopeed IDM EF2 - Windows .ef2 & ef2:// Handler Installer
echo ============================================================
echo.

if not exist "%SRC_DIR%ef2-open.vbs" (
    echo [ERROR] Missing ef2-open.vbs next to install.cmd.
    pause
    exit /b 1
)
if not exist "%SRC_DIR%ef2-open.ps1" (
    echo [ERROR] Missing ef2-open.ps1 next to install.cmd.
    pause
    exit /b 1
)

if not exist "%INSTALL_DIR%" mkdir "%INSTALL_DIR%"
copy /Y "%SRC_DIR%ef2-open.vbs" "%VBS_PATH%" >nul
copy /Y "%SRC_DIR%ef2-open.ps1" "%PS_PATH%" >nul

reg query "HKCU\Software\Classes\gopeed" >nul 2>&1
if errorlevel 1 (
    reg query "HKCR\gopeed" >nul 2>&1
    if errorlevel 1 (
        echo [WARN] gopeed:// protocol not detected yet. Make sure Gopeed Desktop is installed and has been launched at least once.
        echo.
    )
)

set "OPEN_CMD=wscript.exe \"%VBS_PATH%\" \"%%1\""

rem Associate .ef2 files (HKCU only, no Administrator rights needed)
reg add "HKCU\Software\Classes\.ef2" /ve /d "Gopeed.EF2File" /f >nul
reg add "HKCU\Software\Classes\Gopeed.EF2File" /ve /d "IDM EF2 Batch File (Gopeed)" /f >nul
reg add "HKCU\Software\Classes\Gopeed.EF2File\shell\open" /ve /d "Open with Gopeed" /f >nul
reg add "HKCU\Software\Classes\Gopeed.EF2File\shell\open\command" /ve /d "%OPEN_CMD%" /f >nul

rem Register ef2:// URL protocol forwarding to Gopeed
reg add "HKCU\Software\Classes\ef2" /ve /d "URL:IDM EF2 Protocol (Gopeed)" /f >nul
reg add "HKCU\Software\Classes\ef2" /v "URL Protocol" /d "" /f >nul
reg add "HKCU\Software\Classes\ef2\shell\open\command" /ve /d "%OPEN_CMD%" /f >nul

rem Notify Windows Explorer to refresh file associations
powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -Command "Add-Type -TypeDefinition 'using System; using System.Runtime.InteropServices; public static class S { [DllImport(\"shell32.dll\")] public static extern void SHChangeNotify(int e, int f, IntPtr i1, IntPtr i2); }'; [S]::SHChangeNotify(0x08000000, 0, [IntPtr]::Zero, [IntPtr]::Zero)" >nul 2>&1

echo [OK] Installed to: %INSTALL_DIR%
echo [OK] Associated .ef2 files and ef2:// links with Gopeed.
echo.
echo You can now double-click any .ef2 file (or click it in your browser download bar)
echo to open it directly in Gopeed!
echo.
echo To remove later, run uninstall.cmd.
echo.
pause
