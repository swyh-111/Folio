@echo off
setlocal
cd /d "%~dp0.."

echo [1/3] TypeScript check: npx tsc --noEmit
call npx.cmd tsc --noEmit
if errorlevel 1 goto :fail

echo.
echo [2/3] Frontend tests: npm test
call npm.cmd test
if errorlevel 1 goto :fail

echo.
echo [3/3] Rust tests: cargo test
pushd src-tauri
cargo test
set TEST_RC=%errorlevel%
popd
if not "%TEST_RC%"=="0" goto :fail

echo.
echo [git status]
git status --short
echo.
echo [ok] all checks passed.
exit /b 0

:fail
echo.
echo [x] checks failed, fix before committing.
exit /b 1
