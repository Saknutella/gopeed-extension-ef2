@echo off
setlocal EnableExtensions
chcp 65001 >nul

set "INSTALL_DIR=%LOCALAPPDATA%\gopeed-extension-ef2"

echo ============================================================
echo   Gopeed IDM EF2 - Windows .ef2 & ef2:// Handler Uninstaller
echo ============================================================
echo.

rem Remove .ef2 association only if it currently points to Gopeed.EF2File
for /f "tokens=2,*" %%A in ('reg query "HKCU\Software\Classes\.ef2" /ve 2^>nul ^| findstr /I "REG_SZ"') do (
    if /I "%%B"=="Gopeed.EF2File" (
        reg delete "HKCU\Software\Classes\.ef2" /f >nul 2>&1
    )
)
reg delete "HKCU\Software\Classes\Gopeed.EF2File" /f >nul 2>&1

rem Remove ef2:// protocol handler only if it points to our ef2-open.vbs
reg query "HKCU\Software\Classes\ef2\shell\open\command" /ve 2>nul | findstr /I "ef2-open.vbs" >nul 2>&1
if not errorlevel 1 (
    reg delete "HKCU\Software\Classes\ef2" /f >nul 2>&1
)

if exist "%INSTALL_DIR%" rmdir /S /Q "%INSTALL_DIR%"

powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -Command "Add-Type -TypeDefinition 'using System; using System.Runtime.InteropServices; public static class S { [DllImport(\"shell32.dll\")] public static extern void SHChangeNotify(int e, int f, IntPtr i1, IntPtr i2); }'; [S]::SHChangeNotify(0x08000000, 0, [IntPtr]::Zero, [IntPtr]::Zero)" >nul 2>&1

echo [OK] Uninstalled Gopeed EF2 Windows handler.
echo.
pause
