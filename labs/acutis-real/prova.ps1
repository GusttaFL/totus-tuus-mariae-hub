# Prova do Acutis no Premiere real, num projeto descartável em tmp/acutis-lab. Exige o Premiere fechado. Não instala nem troca nenhum plugin.
param([switch]$DeixarAberto, [switch]$SoLimpar, [string[]]$Partes = @())
$ErrorActionPreference = 'Stop'
$repo = (Resolve-Path "$PSScriptRoot\..\..").Path; $lab = "$repo\tmp\acutis-lab"
$cep = "$env:APPDATA\Adobe\CEP\extensions\com.totustuusmariae.acutisprova"; $base = "$lab\projetos\TTM Acutis Lab.prproj"
function Fecha {
  $p = Get-Process 'Adobe Premiere Pro' -EA SilentlyContinue
  if (-not $p) { return }
  if ($p.MainWindowTitle -notlike '*acutis-lab*') { throw 'O Premiere está com outro projeto. Nada foi feito.' }
  node "$PSScriptRoot\prova.js" --salva # sem isso o Premiere pergunta se quer salvar
  Start-Sleep 2; [void]$p.CloseMainWindow(); if (-not $p.WaitForExit(60000)) { throw 'O Premiere do laboratório não fechou (talvez haja uma pergunta na tela).' }
}
if ($SoLimpar) { Fecha; Remove-Item -LiteralPath $cep -Recurse -Force -EA SilentlyContinue; 'Ponte de teste removida.'; exit 0 }
if (Get-Process 'Adobe Premiere Pro' -EA SilentlyContinue) { throw 'Feche o Premiere e tente de novo. Nada foi mudado.' }
New-Item -ItemType Directory -Force "$lab\projetos", "$lab\midia", "$lab\fotos", $cep | Out-Null
Copy-Item "$PSScriptRoot\ponte\*" $cep -Recurse -Force
[IO.File]::WriteAllText("$cep\config.json", (@{ lab = $lab; repo = $repo } | ConvertTo-Json -Compress))
Remove-Item "$lab\vivo.json", $base -EA SilentlyContinue
node -e "require('fs').writeFileSync(process.argv[1], require(process.argv[2]).buildAdjustmentLayerPrproj({ width: 1920, height: 1080, frameTicks: '8475667200' }))" $base "$repo\packages\core-bridge\adjustment-layer.js"
Start-Process explorer.exe -ArgumentList "`"$base`""
for ($i = 0; $i -lt 240 -and -not (Test-Path "$lab\vivo.json"); $i++) { Start-Sleep -Milliseconds 500 }
Start-Sleep 8
node "$PSScriptRoot\prova.js" @Partes; $codigo = $LASTEXITCODE
if (-not $DeixarAberto) { Fecha; Remove-Item -LiteralPath $cep -Recurse -Force }
exit $codigo
