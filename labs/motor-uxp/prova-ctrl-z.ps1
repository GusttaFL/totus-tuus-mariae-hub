# Prova do Ctrl+Z com teclado e mouse de verdade. Troca Augustinus e Aquinas por cópias do repositório com dados de teste e devolve os instalados no fim.
# Exige o Premiere fechado. Não use o mouse nem o teclado durante a prova.
param([switch]$SoDevolver)
$ErrorActionPreference = 'Stop'
$repo = (Resolve-Path "$PSScriptRoot\..\..").Path; $lab = "$repo\tmp\motor-lab"; $ext = "$env:APPDATA\Adobe\CEP\extensions"; $guarda = "$lab\instalados"
$ids = 'augustinus', 'aquinas' | ForEach-Object { "com.totustuusmariae.$_" }
function Soma($d) { (Get-ChildItem -LiteralPath $d -Recurse -File -Force | Sort-Object FullName | ForEach-Object { $_.FullName.Substring($d.Length) + (Get-FileHash -LiteralPath $_.FullName).Hash }) -join "`n" }
function Fecha-Barra { # só a barra que roda a partir da pasta do plugin
  Get-Process AugustinusOverlay -EA SilentlyContinue | Where-Object { $_.Path -like "$ext\*" } | Stop-Process -Force; Start-Sleep 1
}
function Devolve {
  $sobra = $false
  foreach ($id in $ids) {
    if (-not (Test-Path "$guarda\$id")) { continue }
    try {
      if (Test-Path "$ext\$id") { Remove-Item -LiteralPath "$ext\$id" -Recurse -Force }
      Copy-Item -LiteralPath "$guarda\$id" "$ext\$id" -Recurse -Force
      if ((Soma "$guarda\$id") -ne (Soma "$ext\$id")) { throw 'cópia diferente' }
      Remove-Item -LiteralPath "$guarda\$id" -Recurse -Force; "Devolvido e conferido: $id"
    } catch { $sobra = $true; "ATENÇÃO: $id não voltou ($($_.Exception.Message)). O original está em $guarda\$id" }
  }
  if (-not $sobra -and (Test-Path $guarda)) { Remove-Item -LiteralPath $guarda -Recurse -Force }
}
if (Get-Process 'Adobe Premiere Pro' -EA SilentlyContinue) { throw 'Feche o Premiere e tente de novo. Nada foi mudado.' }
if ($SoDevolver) { Fecha-Barra; Devolve; exit 0 }
if (Test-Path $guarda) { throw "Sobrou uma troca anterior em $guarda. Rode com -SoDevolver." }
Fecha-Barra
New-Item -ItemType Directory -Force $guarda | Out-Null
foreach ($id in $ids) {
  Copy-Item -LiteralPath "$ext\$id" "$guarda\$id" -Recurse -Force
  if ((Soma "$ext\$id") -ne (Soma "$guarda\$id")) { throw "Cópia de segurança diferente: $id. Nada foi trocado." }
}
$codigo = 1
try {
  $porta = 8801
  foreach ($id in $ids) {
    Remove-Item -LiteralPath "$ext\$id" -Recurse -Force
    Copy-Item "$repo\plugins\$($id.Split('.')[-1])" "$ext\$id" -Recurse
    [IO.File]::WriteAllText("$ext\$id\client\prova.js", "process.env.TTM_TEST_HUB_ROOT = $(ConvertTo-Json "$lab\dados-prova");")
    foreach ($t in 'bg', 'panel') { $h = "$ext\$id\client\$t\index.html"; [IO.File]::WriteAllText($h, [IO.File]::ReadAllText($h).Replace('<head>', '<head><script src="../prova.js"></script>')) }
    [IO.File]::WriteAllText("$ext\$id\.debug", "<?xml version=""1.0"" encoding=""UTF-8""?><ExtensionList><Extension Id=""$id.bg""><HostList><Host Name=""PPRO"" Port=""$porta""/></HostList></Extension><Extension Id=""$id.panel""><HostList><Host Name=""PPRO"" Port=""$($porta + 1)""/></HostList></Extension></ExtensionList>")
    $porta += 2
  }
  Remove-Item "$lab\dados-prova" -Recurse -Force -EA SilentlyContinue; New-Item -ItemType Directory "$lab\dados-prova" | Out-Null
  & powershell -NoProfile -ExecutionPolicy Bypass -File "$PSScriptRoot\prova-motor.ps1" -Prova prova-ctrl-z.js -DeixarAberto; $codigo = $LASTEXITCODE
} finally {
  $ErrorActionPreference = 'Continue'
  & powershell -NoProfile -ExecutionPolicy Bypass -File "$PSScriptRoot\prova-motor.ps1" -SoLimpar
  Fecha-Barra; Devolve
}
exit $codigo
