@echo off
chcp 65001 >nul
setlocal
set "SCRIPT_DIR=%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo [AVISO] O Node.js nao foi encontrado neste computador.
  echo.
  echo Para instalar APENAS o plugin Augustinus, voce NAO precisa do Node.js:
  echo   use o arquivo Instalar-Augustinus.bat ^(disponivel nas Releases^).
  echo.
  echo Para abrir a interface grafica do HUB Totus Tuus Mariae:
  echo   1. Baixe e instale o Node.js 18+ em https://nodejs.org/
  echo   2. Depois execute Abrir-HUB.bat novamente.
  echo.
  pause
  exit /b 1
)
powershell -NoProfile -ExecutionPolicy Bypass -File "%SCRIPT_DIR%hub\abrir-hub.ps1"
if errorlevel 1 (
  echo.
  echo [ERRO] O servidor do HUB encerrou com erro.
  pause
)
