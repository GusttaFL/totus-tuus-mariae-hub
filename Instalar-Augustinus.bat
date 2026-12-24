@echo off
chcp 65001 >nul
setlocal
set "SCRIPT_DIR=%~dp0"
if exist "%SCRIPT_DIR%instalar-release.ps1" (
  powershell -NoProfile -ExecutionPolicy Bypass -File "%SCRIPT_DIR%instalar-release.ps1"
) else if exist "%SCRIPT_DIR%scripts\instalar-release.ps1" (
  powershell -NoProfile -ExecutionPolicy Bypass -File "%SCRIPT_DIR%scripts\instalar-release.ps1"
) else (
  echo [ERRO] Nao foi possivel encontrar instalar-release.ps1.
  echo Extraia todos os arquivos do ZIP para a mesma pasta antes de executar.
)
echo.
pause
