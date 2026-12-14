@echo off
setlocal
cd /d "%~dp0.."

echo ==================================================
echo  Folio release build
echo  target: src-tauri\target\release\folio_explorer.exe
echo ==================================================
echo.

tasklist /FI "IMAGENAME eq folio_explorer.exe" 2>nul | find /I "folio_explorer.exe" >nul
if not errorlevel 1 (
  echo [!] Folio is running. Overwriting the exe fails with os error 5.
  echo     Close the app first, then press any key to continue. Ctrl+C aborts.
  pause >nul
)

echo [1/4] verify checks: scripts\check.cmd
call "%~dp0check.cmd"
if errorlevel 1 goto :fail

echo.
echo [2/4] frontend build: npm run build
call npm.cmd run build
if errorlevel 1 goto :fail

echo.
echo [3/4] package exe: npx tauri build --no-bundle
call npx.cmd tauri build --no-bundle
if errorlevel 1 goto :fail

echo.
echo [4/4] sync root copy and write SHA256SUMS.txt
copy /Y "src-tauri\target\release\folio_explorer.exe" "folio_explorer.exe" >nul
if errorlevel 1 goto :fail

echo.
echo ==================================================
echo  Done. Paste the row below into docs\BUILDS.md
echo ==================================================
powershell -NoProfile -ExecutionPolicy Bypass -Command "$e='src-tauri\target\release\folio_explorer.exe'; $r='folio_explorer.exe'; $i=Get-Item $e; $full=(Get-FileHash $e -Algorithm SHA256).Hash; $rhash=(Get-FileHash $r -Algorithm SHA256).Hash; if ($full -ne $rhash) { throw 'Root copy SHA256 mismatch' }; $utf8=New-Object System.Text.UTF8Encoding($false); [System.IO.File]::WriteAllText((Join-Path (Get-Location) 'SHA256SUMS.txt'), (('{0}  folio_explorer.exe' -f $full.ToLower()) + [char]10), $utf8); $h=$full.Substring(0,16); $c=(git rev-parse --short HEAD); $t=$i.LastWriteTime.ToString('yyyy-MM-dd HH:mm'); $s=[math]::Round($i.Length/1MB,2); Write-Host ('| {0} | {1} | {2} MB | {3} | CHANGE-SUMMARY |' -f $t,$c,$s,$h); Write-Host ('SHA256SUMS.txt updated: {0}' -f $full)"
echo.
echo Remember to update CHANGELOG.md as well.
exit /b 0

:fail
echo.
echo [x] build failed, exe unchanged.
exit /b 1
