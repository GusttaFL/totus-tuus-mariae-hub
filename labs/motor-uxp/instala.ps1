# Instala ou remove o laboratório (motor UXP + ponte CEP). Não toca em Augustinus, Aquinas nem Caecilia.
param([switch]$Remover)
$ErrorActionPreference = 'Stop'
$lab = Join-Path (Resolve-Path "$PSScriptRoot\..\..").Path 'tmp\motor-lab'
$cep = Join-Path $env:APPDATA 'Adobe\CEP\extensions\com.totustuusmariae.motorlab'
$upia = Join-Path $env:CommonProgramFiles 'Adobe\Adobe Desktop Common\RemoteComponents\UPI\UnifiedPluginInstallerAgent\UnifiedPluginInstallerAgent.exe'
if (Get-Process -Name 'Adobe Premiere Pro' -ErrorAction SilentlyContinue) { throw 'Feche o Premiere e tente de novo. Nada foi mudado.' }
if (-not (Test-Path -LiteralPath $upia)) { throw 'Falta o aplicativo Creative Cloud.' }
if (Test-Path -LiteralPath $cep) { Remove-Item -LiteralPath $cep -Recurse -Force }
if ($Remover) { & $upia /remove 'TTM Motor Lab'; Write-Host 'Laboratório removido.'; exit 0 }
& $upia /install (Join-Path $lab 'ttm-motor-lab.ccx')
New-Item -ItemType Directory -Force -Path $cep | Out-Null
Copy-Item -Path "$PSScriptRoot\ponte-cep\*" -Destination $cep -Recurse -Force
[IO.File]::WriteAllText("$cep\config.json", (@{ lab = $lab } | ConvertTo-Json -Compress))
& $upia /list all | Select-String 'Premiere|Motor Lab'
