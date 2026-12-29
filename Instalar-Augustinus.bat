@echo off
chcp 65001 >nul
setlocal
rem Caminho completo: um powershell.exe falso na mesma pasta nunca e usado
set "PS=%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe"
set "SCRIPT=%~dp0instalar-release.ps1"
if not exist "%SCRIPT%" set "SCRIPT=%~dp0scripts\instalar-release.ps1"
if not exist "%SCRIPT%" goto semarquivos
"%PS%" -NoProfile -ExecutionPolicy Bypass -File "%SCRIPT%" -Somente augustinus -SemHub %*
echo.
pause
exit /b

:semarquivos
echo.
echo  Primeiro extraia o ZIP: clique com o botao direito nele e escolha "Extrair tudo".
echo  Depois abra a pasta extraida e clique em Instalar-Augustinus.bat.
echo.
pause
exit /b 1
