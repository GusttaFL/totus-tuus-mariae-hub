# Desenvolvimento: fecha SÓ o Premiere aberto no projeto do laboratório, atualiza o motor e abre de novo.
param([switch]$SoFechar)
$ErrorActionPreference = 'Stop'
$lab = Join-Path (Resolve-Path "$PSScriptRoot\..\..").Path 'tmp\motor-lab'
$base = "$lab\projetos\TTM Motor Lab.prproj"
$p = Get-Process 'Adobe Premiere Pro' -EA SilentlyContinue
if ($p) {
  if ($p.MainWindowTitle -notlike '*motor-lab*') { throw 'O Premiere está com outro projeto. Nada foi feito.' }
  node -e "require('./cliente.js').motor('salva',{},15000).then(r=>console.log('salvo',r.ok)).catch(e=>console.log(e.message))"
  Start-Sleep 1; [void]$p.CloseMainWindow()
  if (-not $p.WaitForExit(60000)) { throw 'O Premiere não fechou (talvez haja uma pergunta na tela).' }
}
if ($SoFechar) { exit 0 }
Remove-Item "$lab\motor-vivo.json","$lab\ponte-vivo.json",$base -EA SilentlyContinue
node prepara.js | Out-Null
$ext = "$env:APPDATA\Adobe\UXP\Plugins\External\com.totustuusmariae.motorlab_0.1.0"
Copy-Item "$lab\pacote\*" $ext -Force
Start-Process explorer.exe -ArgumentList "`"$base`""
for ($i = 0; $i -lt 120; $i++) { Start-Sleep -Milliseconds 500; if ((Test-Path "$lab\motor-vivo.json") -and (Test-Path "$lab\ponte-vivo.json")) { break } }
"motor=$(Test-Path "$lab\motor-vivo.json") ponte=$(Test-Path "$lab\ponte-vivo.json") em $([math]::Round($i/2))s"
