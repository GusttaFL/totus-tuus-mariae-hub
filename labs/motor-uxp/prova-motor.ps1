# Prova completa: instala o Motor TTM e a ponte de teste, abre o projeto do laboratório, mede e limpa. Exige o Premiere fechado.
param([switch]$SoLimpar, [switch]$DeixarAberto, [string]$Prova = 'prova-motor.js')
$ErrorActionPreference = 'Stop'
$repo = (Resolve-Path "$PSScriptRoot\..\..").Path; $lab = "$repo\tmp\motor-lab"
$cep = "$env:APPDATA\Adobe\CEP\extensions\com.totustuusmariae.motorprova"; $base = "$lab\projetos\TTM Motor Lab.prproj"
function Fecha {
  $p = Get-Process 'Adobe Premiere Pro' -EA SilentlyContinue
  if (-not $p) { return }
  if ($p.MainWindowTitle -notlike '*motor-lab*') { throw 'O Premiere está com outro projeto. Nada foi feito.' }
  node "$PSScriptRoot\prova-motor.js" --salva # sem isso o Premiere pergunta se quer salvar
  Start-Sleep 2; [void]$p.CloseMainWindow(); if (-not $p.WaitForExit(60000)) { throw 'O Premiere do laboratório não fechou (talvez haja uma pergunta na tela).' }
}
if ($SoLimpar) { Fecha; Remove-Item -LiteralPath $cep -Recurse -Force -EA SilentlyContinue; 'Ponte de teste removida.'; exit 0 }
if (Get-Process 'Adobe Premiere Pro' -EA SilentlyContinue) { throw 'Feche o Premiere e tente de novo. Nada foi mudado.' }
node "$repo\scripts\install-motor.js"; if ($LASTEXITCODE) { exit 1 }
New-Item -ItemType Directory -Force "$lab\projetos", $cep | Out-Null
Copy-Item "$PSScriptRoot\ponte-prova\*" $cep -Recurse -Force
[IO.File]::WriteAllText("$cep\config.json", (@{ lab = $lab; repo = $repo } | ConvertTo-Json -Compress))
Remove-Item "$lab\ponte-vivo.json", $base -EA SilentlyContinue
node -e "require('fs').writeFileSync(process.argv[1], require(process.argv[2]).buildAdjustmentLayerPrproj({ width: 1920, height: 1080, frameTicks: '4233600000' }))" $base "$repo\packages\core-bridge\adjustment-layer.js"
Start-Process explorer.exe -ArgumentList "`"$base`""
for ($i = 0; $i -lt 240 -and -not (Test-Path "$lab\ponte-vivo.json"); $i++) { Start-Sleep -Milliseconds 500 }
Start-Sleep 5
node "$PSScriptRoot\$Prova"; $codigo = $LASTEXITCODE
if (-not $DeixarAberto) { Fecha; Remove-Item -LiteralPath $cep -Recurse -Force }
exit $codigo
