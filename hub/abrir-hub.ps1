$ErrorActionPreference = "Stop"
# Primeiro o Node.js que o instalador trouxe; depois o do computador. Nunca um node.exe solto na pasta atual
$candidatos = @(
  (Join-Path $env:APPDATA "TotusTuusMariaeHub\runtime\node\node.exe"),
  (Join-Path $env:ProgramFiles "nodejs\node.exe")
)
$cmd = Get-Command node.exe -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
if ($cmd) { $candidatos += $cmd.Path }
$node = $candidatos | Where-Object { [IO.Path]::IsPathRooted($_) -and (Test-Path -LiteralPath $_ -PathType Leaf) } | Select-Object -First 1
if (-not $node) {
  Write-Host ""
  Write-Host "Falta o Node.js para abrir o HUB. Rode o Instalar-TTM-HUB.bat: ele cuida disso sozinho." -ForegroundColor Yellow
  Write-Host "https://github.com/GusttaFL/totus-tuus-mariae-hub/releases/tag/hub"
  exit 1
}
Set-Location -LiteralPath (Split-Path -Parent $PSScriptRoot)
Write-Host "O HUB abre no navegador. Deixe esta janela aberta enquanto usar."
& $node "hub/hub-server.js" --open
if ($LASTEXITCODE -ne 0) { Write-Host "[ERRO] O HUB fechou com erro." -ForegroundColor Red }
exit $LASTEXITCODE
