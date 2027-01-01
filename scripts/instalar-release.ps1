param(
  [string[]]$Somente = @("augustinus", "aquinas", "caecilia", "acutis"),
  [switch]$SemHub,
  [switch]$SemMotor,
  [switch]$ComSons,
  [switch]$SemSons,
  # Só para testes: outra pasta no lugar de %APPDATA%, pacotes já baixados e nada fora da pasta de teste
  [string]$PastaAppData = "",
  [string]$PastaPacotes = "",
  [switch]$Teste
)

$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"
Set-StrictMode -Version 2

# <pacotes> gravado por scripts/prepare-release.js: não edite à mão
$Pacotes = @{
  augustinus = @{ Id = "com.totustuusmariae.augustinus"; Nome = "Augustinus"; Versao = "1.2.1"; Arquivo = "com.totustuusmariae.augustinus-1.2.1.zip"; Mb = 6
    Sha256 = "6087ccc82856c2b7c7422a639f65d71284f1b0047fb76bf61278e43e63d9584f"
    Url = "https://github.com/GusttaFL/totus-tuus-mariae-hub/releases/download/augustinus/com.totustuusmariae.augustinus-1.2.1.zip" }
  aquinas = @{ Id = "com.totustuusmariae.aquinas"; Nome = "Aquinas"; Versao = "1.1.1"; Arquivo = "com.totustuusmariae.aquinas-1.1.1.zip"; Mb = 6
    Sha256 = "cc05a63c0baae460c61b65b4fbbdcc70db621d877cf49212493584fe0ad33ea6"
    Url = "https://github.com/GusttaFL/totus-tuus-mariae-hub/releases/download/aquinas/com.totustuusmariae.aquinas-1.1.1.zip" }
  caecilia = @{ Id = "com.totustuusmariae.caecilia"; Nome = "Caecilia"; Versao = "1.2.0"; Arquivo = "com.totustuusmariae.caecilia-1.2.0.zip"; Mb = 6
    Sha256 = "16b1490059455aafd1146aeea4c8702764b7b77dd2492879d59af49166f7fdef"
    Url = "https://github.com/GusttaFL/totus-tuus-mariae-hub/releases/download/caecilia/com.totustuusmariae.caecilia-1.2.0.zip" }
  acutis = @{ Id = "com.totustuusmariae.acutis"; Nome = "Acutis"; Versao = "1.0.0"; Arquivo = "com.totustuusmariae.acutis-1.0.0.zip"; Mb = 6
    Sha256 = "8dd29780848ba2acbbf6c7e92f42a2a68b846a517ed59727b6086c6c9abd4826"
    Url = "https://github.com/GusttaFL/totus-tuus-mariae-hub/releases/download/acutis/com.totustuusmariae.acutis-1.0.0.zip" }
  motor = @{ Id = "com.totustuusmariae.motor"; Nome = "Motor TTM"; Versao = "1.0.1"; Arquivo = "com.totustuusmariae.motor-1.0.1.ccx"; Mb = 1
    Sha256 = "503b142e6b5ff55a0f3598ceb0b37dcea389266af51166db0dfa98ea795d52e6"
    Url = "https://github.com/GusttaFL/totus-tuus-mariae-hub/releases/download/hub/com.totustuusmariae.motor-1.0.1.ccx" }
  hub = @{ Id = "hub"; Nome = "HUB"; Versao = "1.1.1"; Arquivo = "totus-tuus-mariae-hub-1.1.1.zip"; Mb = 6
    Sha256 = "a5d31494554ab207abbdc2bb101be3a60af0da507f7338c752ba4e4d3fd25a43"
    Url = "https://github.com/GusttaFL/totus-tuus-mariae-hub/releases/download/hub/totus-tuus-mariae-hub-1.1.1.zip" }
}
# </pacotes>

# Programas de terceiros: vêm do endereço oficial de cada um e só entram se o SHA-256 bater
$Node = @{ Nome = "Node.js 26.15.1"; Arquivo = "node-v26.15.1-win-x64.zip"; Mb = 39; Sha256 = "d2547f11d5f9b9d227c73ae32ce7c47ea9acfdf1fe77421268909c5e0c37de1e"
  Url = "https://nodejs.org/dist/v26.15.1/node-v26.15.1-win-x64.zip" }
$Sons = @{
  python = @{ Nome = "Python 3.12.10"; Arquivo = "python-embed.zip"; Mb = 11; Sha256 = "4acbed6dd1c744b0376e3b1cf57ce906f9dc9e95e68824584c8099a63025a3c3"
    Url = "https://www.python.org/ftp/python/3.12.10/python-3.12.10-embed-amd64.zip" }
  numpy = @{ Nome = "NumPy 2.2.6"; Arquivo = "numpy.zip"; Mb = 12; Sha256 = "c1f9540be57940698ed329904db803cf7a402f3fc200bfe599334c9bd84a40b2"
    Url = "https://files.pythonhosted.org/packages/36/fa/8c9210162ca1b88529ab76b41ba02d433fd54fecaf6feb70ef9f124683f1/numpy-2.2.6-cp312-cp312-win_amd64.whl" }
  onnx = @{ Nome = "ONNX Runtime 1.32.0"; Arquivo = "onnxruntime.zip"; Mb = 16; Sha256 = "efe7456952c243a05a53d5b8732953625144642c2f3989094277f6217f0c0c40"
    Url = "https://files.pythonhosted.org/packages/a9/3e/27039badc39a1b01628b6b40b1ff1bf4a886e6dfb2f311c483606b7c86f7/onnxruntime-1.32.0-cp312-cp312-win_amd64.whl" }
  msvc = @{ Nome = "Bibliotecas do Visual C++"; Arquivo = "msvc.zip"; Mb = 2; Sha256 = "89f70d1a37bb64164cdb09d02dd82d6b1400e1310be2995b4ed5a9f23efe2222"
    Url = "https://files.pythonhosted.org/packages/98/33/be9ef68901200813fc174a06758b4ae48ca4eb58fa783280dd879d5fd048/msvc_runtime-14.51.36231-cp312-cp312-win_amd64.whl" }
  ffmpeg = @{ Nome = "FFmpeg"; Arquivo = "ffmpeg.zip"; Mb = 37; Sha256 = "c5d528e1daa9c17c71d7a600c31e1a0983ca739a20dd014159b2b7431b0b1ea7"
    Url = "https://files.pythonhosted.org/packages/d9/07/73b19acba7237928a8199c5526d9370b842bf51db457c4cbe835d7d2b9cd/imageio_ffmpeg-0.8.2-py3-none-win_amd64.whl" }
  modelo = @{ Nome = "Modelo de sons CED-mini"; Arquivo = "model.onnx"; Mb = 37; Sha256 = "d420f8b05b7850d9b5cdbffd944d5fff6dad5c9942c6be232a3230db42d757b8"
    Url = "https://huggingface.co/k2-fsa/sherpa-onnx-ced-mini-audio-tagging-2024-04-19/resolve/4da6df50dc47b25f91074b5ef7df4c1cc0dd7d4d/model.onnx" }
  rotulos = @{ Nome = "Nomes dos sons"; Arquivo = "class_labels_indices.csv"; Mb = 1; Sha256 = "cdd1049833c4b86127c2773ac0d14a2754b6a6d0d1798002ed5c66e699708429"
    Url = "https://huggingface.co/k2-fsa/sherpa-onnx-ced-mini-audio-tagging-2024-04-19/resolve/4da6df50dc47b25f91074b5ef7df4c1cc0dd7d4d/class_labels_indices.csv" }
}

$MaxBytes = 400MB
$MaxEntradas = 6000
$Avisos = New-Object System.Collections.ArrayList

function Etapa([string]$t) { Write-Host ""; Write-Host "> $t" -ForegroundColor Cyan }
function Certo([string]$t) { Write-Host "  OK  $t" -ForegroundColor Green }
function Avisar([string]$t) { Write-Host "  !   $t" -ForegroundColor Yellow; [void]$Avisos.Add($t) }
function Sha([string]$p) { return (Get-FileHash -LiteralPath $p -Algorithm SHA256).Hash.ToLowerInvariant() }

# Baixa (ou usa o arquivo ao lado do instalador) e só devolve se o conteúdo for exatamente o esperado
function Obter($item) {
  $destino = Join-Path $Temp $item.Arquivo
  $lados = @($PastaPacotes, $PSScriptRoot, (Join-Path (Split-Path -Parent $PSScriptRoot) "dist")) | Where-Object { $_ }
  foreach ($d in $lados) {
    $f = Join-Path $d $item.Arquivo
    if ((Test-Path -LiteralPath $f -PathType Leaf) -and ((Sha $f) -eq $item.Sha256)) {
      # Cópia própria: o arquivo conferido é o mesmo que será aberto
      Copy-Item -LiteralPath $f -Destination $destino -Force
      if ((Sha $destino) -eq $item.Sha256) { return $destino }
    }
  }
  if ($PastaPacotes) { throw "O pacote $($item.Arquivo) não está na pasta de pacotes ou não confere." }
  Write-Host "      Baixando $($item.Nome) (cerca de $($item.Mb) MB)..."
  for ($i = 1; $i -le 3; $i++) {
    try {
      Invoke-WebRequest -Uri $item.Url -OutFile $destino -UseBasicParsing -TimeoutSec 600
      break
    } catch {
      if ($i -eq 3) { throw "Não consegui baixar $($item.Nome). Confira a internet e tente de novo. ($($_.Exception.Message))" }
      Start-Sleep -Seconds (2 * $i)
    }
  }
  if ((Sha $destino) -ne $item.Sha256) {
    Remove-Item -LiteralPath $destino -Force
    throw "$($item.Nome) chegou diferente do original (SHA-256 não confere). Nada dele foi instalado."
  }
  return $destino
}

function Extrair([string]$zip, [string]$destino, [string]$filtro = "") {
  New-Item -ItemType Directory -Path $destino -Force | Out-Null
  $raizDestino = [IO.Path]::GetFullPath($destino).TrimEnd('\') + '\'
  $arq = [IO.Compression.ZipFile]::OpenRead($zip)
  try {
    if ($arq.Entries.Count -gt $MaxEntradas) { throw "Pacote com arquivos demais." }
    [int64]$total = 0
    foreach ($e in $arq.Entries) {
      $nome = $e.FullName -replace '/', '\'
      if ($nome.Contains([string][char]0) -or $nome.StartsWith('\') -or $nome.Contains(':') -or
        $nome -match '(^|\\)\.\.[. ]*(\\|$)' -or $nome -match '(^|\\)(con|prn|aux|nul|com\d|lpt\d)(\.[^\\]*)?(\\|$)') {
        throw "Pacote recusado: nome de arquivo perigoso ($($e.FullName))."
      }
      if ($nome.EndsWith('\')) { continue }
      if ($filtro -and $nome -notmatch $filtro) { continue }
      $alvo = [IO.Path]::GetFullPath((Join-Path $destino $nome))
      if (-not $alvo.StartsWith($raizDestino, [StringComparison]::OrdinalIgnoreCase)) { throw "Pacote recusado: arquivo fora da pasta ($($e.FullName))." }
      $total += [int64]$e.Length
      if ($total -gt $MaxBytes) { throw "Pacote grande demais depois de aberto." }
      New-Item -ItemType Directory -Path ([IO.Path]::GetDirectoryName($alvo)) -Force | Out-Null
      [IO.Compression.ZipFileExtensions]::ExtractToFile($e, $alvo, $true)
    }
  } finally { $arq.Dispose() }
}

# Troca a pasta inteira de uma vez; se algo falhar, a versão anterior volta
function Trocar([string]$nova, [string]$alvo) {
  $antiga = "$alvo.backup-" + [Guid]::NewGuid().ToString("N").Substring(0, 8)
  New-Item -ItemType Directory -Path (Split-Path -Parent $alvo) -Force | Out-Null
  $tinha = Test-Path -LiteralPath $alvo
  if ($tinha) { Move-Item -LiteralPath $alvo -Destination $antiga }
  try { Move-Item -LiteralPath $nova -Destination $alvo } catch {
    if ($tinha -and -not (Test-Path -LiteralPath $alvo)) { Move-Item -LiteralPath $antiga -Destination $alvo }
    throw
  }
  if ($tinha) { Remove-Item -LiteralPath $antiga -Recurse -Force -ErrorAction SilentlyContinue }
}

# Preparada ao lado do destino: mover dentro do mesmo disco é instantâneo
function Pasta-Preparo([string]$alvo) { return "$alvo.staging-" + [Guid]::NewGuid().ToString("N").Substring(0, 8) }
function Limpar([string]$pasta) { if (Test-Path -LiteralPath $pasta) { Remove-Item -LiteralPath $pasta -Recurse -Force -ErrorAction SilentlyContinue } }

function Instalar-Plugin($p) {
  $zip = Obter $p
  $alvo = Join-Path $Extensoes $p.Id
  $prep = Pasta-Preparo $alvo
  try {
    Extrair $zip $prep
    $m = Get-Content -LiteralPath (Join-Path $prep "hub.manifest.json") -Raw -Encoding UTF8 | ConvertFrom-Json
    if ($m.id -ne $p.Id -or $m.version -ne $p.Versao) { throw "O pacote do $($p.Nome) não é o esperado." }
    if ($p.Id -like "*.augustinus" -and -not $Teste) {
      Get-Process -Name "AugustinusOverlay" -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
      Start-Sleep -Milliseconds 400
    }
    Trocar $prep $alvo
  } finally { Limpar $prep }
  Certo "$($p.Nome) $($p.Versao)"
}

function Versao-Motor {
  $f = Join-Path $AppData "Adobe\UXP\PluginsInfo\v1\premierepro.json"
  if (-not (Test-Path -LiteralPath $f)) { return "" }
  try {
    foreach ($x in @((Get-Content -LiteralPath $f -Raw -Encoding UTF8 | ConvertFrom-Json).plugins)) {
      if ($x.pluginId -eq "com.totustuusmariae.motor") { return [string]$x.versionString }
    }
  } catch {}
  return ""
}

function Instalar-Motor($p) {
  $semMotor = "Os plugins funcionam sem ele, mas as curvas não entram com as alças exatas."
  if ((Versao-Motor) -eq $p.Versao) { Certo "Motor TTM $($p.Versao) (já estava instalado)"; return }
  $agente = Join-Path $env:CommonProgramFiles "Adobe\Adobe Desktop Common\RemoteComponents\UPI\UnifiedPluginInstallerAgent\UnifiedPluginInstallerAgent.exe"
  if (-not (Test-Path -LiteralPath $agente)) {
    Avisar "Motor TTM não instalado: abra o aplicativo Creative Cloud uma vez e rode este instalador de novo. $semMotor"
    return
  }
  $ccx = Obter $p
  if (Versao-Motor) { & $agente /remove "Motor TTM" | Out-Null }
  & $agente /install $ccx | Out-Null
  if ((Versao-Motor) -eq $p.Versao) { Certo "Motor TTM $($p.Versao)" }
  else { Avisar "Motor TTM não instalado: ele precisa do Premiere 26.2 ou mais novo. $semMotor" }
}

function Garantir-WebView2 {
  $id = "{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}"
  foreach ($k in @("HKLM:\SOFTWARE\WOW6432Node\Microsoft\EdgeUpdate\Clients\$id", "HKLM:\SOFTWARE\Microsoft\EdgeUpdate\Clients\$id", "HKCU:\Software\Microsoft\EdgeUpdate\Clients\$id")) {
    $v = Get-ItemProperty -LiteralPath $k -Name pv -ErrorAction SilentlyContinue
    if ($v -and $v.pv -and $v.pv -ne "0.0.0.0") { Certo "WebView2 (já estava no Windows)"; return }
  }
  $exe = Join-Path $Temp "MicrosoftEdgeWebview2Setup.exe"
  Write-Host "      Baixando o WebView2 da Microsoft..."
  Invoke-WebRequest -Uri "https://go.microsoft.com/fwlink/p/?LinkId=2124703" -OutFile $exe -UseBasicParsing -TimeoutSec 120
  # Este arquivo a Microsoft atualiza sempre: em vez do SHA-256, vale a assinatura digital dela
  $s = Get-AuthenticodeSignature -LiteralPath $exe
  if ($s.Status -ne "Valid" -or $s.SignerCertificate.Subject -notmatch 'O=Microsoft Corporation(,|$)') { throw "O WebView2 baixado não tem a assinatura da Microsoft." }
  $r = Start-Process -FilePath $exe -ArgumentList "/silent", "/install" -Wait -PassThru
  if ($r.ExitCode -eq 0) { Certo "WebView2" } else { Avisar "O WebView2 não instalou (código $($r.ExitCode)). Sem ele, a barra do Augustinus não abre." }
}

function Achar-Node {
  foreach ($c in @((Join-Path $Runtime "node\node.exe"), (Join-Path $env:ProgramFiles "nodejs\node.exe"))) {
    if ($Teste -and $c -notlike "$Runtime*") { continue }
    if (Test-Path -LiteralPath $c) {
      if ([string](& $c --version) -match '^v(\d+)\.' -and [int]$Matches[1] -ge 18) { return $c }
    }
  }
  return ""
}

function Instalar-Hub($p) {
  $zip = Obter $p
  $alvo = Join-Path $Raiz "app"
  $prep = Pasta-Preparo $alvo
  try {
    Extrair $zip $prep
    if (-not (Test-Path -LiteralPath (Join-Path $prep "hub\hub-server.js"))) { throw "O pacote do HUB está incompleto." }
    Trocar $prep $alvo
  } finally { Limpar $prep }
  if (-not (Achar-Node)) {
    $np = Join-Path $Temp "node"
    Extrair (Obter $Node) $np '^node-v[^\\]+\\(node\.exe|LICENSE)$'
    Trocar (Get-ChildItem -LiteralPath $np -Directory | Select-Object -First 1).FullName (Join-Path $Runtime "node")
    if (-not (Achar-Node)) { throw "O Node.js não abriu neste computador." }
  }
  if (-not $Teste) {
    $atalho = (New-Object -ComObject WScript.Shell).CreateShortcut((Join-Path ([Environment]::GetFolderPath("Desktop")) "Totus Tuus Mariae HUB.lnk"))
    $atalho.TargetPath = Join-Path $alvo "Abrir-HUB.bat"
    $atalho.WorkingDirectory = $alvo
    $atalho.Description = "Instalar, atualizar e recuperar os plugins e trocar o tema"
    $atalho.Save()
  }
  Certo "HUB $($p.Versao)"
}

function Instalar-Sons {
  $alvo = Join-Path $Runtime "sons"
  $receita = ($Sons.Keys | Sort-Object | ForEach-Object { $Sons[$_].Sha256 }) -join "-"
  $marca = Join-Path $alvo "receita.txt"
  if ((Test-Path -LiteralPath $marca) -and [IO.File]::ReadAllText($marca) -eq $receita) { Certo "Análise de som (já estava instalada)"; return }
  $prep = Pasta-Preparo $alvo
  try {
    $py = Join-Path $prep "python"
    $site = Join-Path $py "Lib\site-packages"
    $semTestes = '^(?!.*\\tests\\)'
    Extrair (Obter $Sons.python) $py
    Extrair (Obter $Sons.numpy) $site $semTestes
    Extrair (Obter $Sons.onnx) $site $semTestes
    [IO.File]::WriteAllText((Join-Path $py "python312._pth"), "python312.zip`r`n.`r`nLib\site-packages`r`n")
    $vc = Join-Path $Temp "vc"
    Extrair (Obter $Sons.msvc) $vc '\.dll$'
    Get-ChildItem -LiteralPath $vc -Recurse -Filter *.dll | Copy-Item -Destination $py -Force
    $ff = Join-Path $Temp "ff"
    Extrair (Obter $Sons.ffmpeg) $ff '\\ffmpeg-[^\\]+\.exe$'
    New-Item -ItemType Directory -Path (Join-Path $prep "ffmpeg"), (Join-Path $prep "ced-mini") -Force | Out-Null
    Copy-Item -LiteralPath (Get-ChildItem -LiteralPath $ff -Recurse -Filter "ffmpeg-*.exe" | Select-Object -First 1).FullName -Destination (Join-Path $prep "ffmpeg\ffmpeg.exe")
    Copy-Item -LiteralPath (Obter $Sons.modelo) -Destination (Join-Path $prep "ced-mini\model.onnx")
    Copy-Item -LiteralPath (Obter $Sons.rotulos) -Destination (Join-Path $prep "ced-mini\class_labels_indices.csv")
    # Só troca a pasta depois de abrir de verdade neste computador
    if ([string](& (Join-Path $py "python.exe") -I -B -c "import numpy, onnxruntime; print('pronto')") -ne "pronto") { throw "O reconhecimento de sons não abriu neste computador." }
    & (Join-Path $prep "ffmpeg\ffmpeg.exe") -hide_banner -loglevel error -version | Out-Null
    if ($LASTEXITCODE -ne 0) { throw "O FFmpeg não abriu neste computador." }
    [IO.File]::WriteAllText((Join-Path $prep "receita.txt"), $receita)
    Trocar $prep $alvo
  } finally { Limpar $prep }
  Certo "Análise de som da Caecilia"
}

$Temp = Join-Path ([IO.Path]::GetTempPath()) ("ttm-instalar-" + [Guid]::NewGuid().ToString("N"))
try {
  Write-Host "==============================================" -ForegroundColor Cyan
  Write-Host "  Totus Tuus Mariae HUB: instalação" -ForegroundColor Cyan
  Write-Host "==============================================" -ForegroundColor Cyan

  Add-Type -AssemblyName System.IO.Compression, System.IO.Compression.FileSystem
  [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
  if (-not [Environment]::Is64BitOperatingSystem) { throw "É preciso Windows de 64 bits." }
  $Somente = @($Somente | ForEach-Object { $_ -split "," } | ForEach-Object { $_.Trim().ToLowerInvariant() } | Where-Object { $_ })
  foreach ($s in $Somente) { if (@("augustinus", "aquinas", "caecilia", "acutis") -notcontains $s) { throw "Plugin desconhecido: $s" } }

  $AppData = if ($PastaAppData) { $PastaAppData } else { $env:APPDATA }
  if (-not $AppData) { throw "A pasta de dados do Windows (APPDATA) não foi encontrada." }
  $Extensoes = Join-Path $AppData "Adobe\CEP\extensions"
  $Raiz = Join-Path $AppData "TotusTuusMariaeHub"
  $Runtime = Join-Path $Raiz "runtime"
  New-Item -ItemType Directory -Path $Temp, $Extensoes, $Raiz -Force | Out-Null

  if (-not $Teste) {
    if (-not (Get-ChildItem -Path (Join-Path $env:ProgramFiles "Adobe") -Directory -Filter "Adobe Premiere Pro*" -ErrorAction SilentlyContinue)) {
      Avisar "Não achei o Premiere Pro na pasta padrão. Se ele estiver em outra pasta, tudo bem."
    }
    while (Get-Process -Name "Adobe Premiere*" -ErrorAction SilentlyContinue) {
      Write-Host ""
      Write-Host "  O Premiere está aberto. Salve o projeto, feche o Premiere e aperte Enter." -ForegroundColor Yellow
      [void](Read-Host)
    }
    if (-not $ComSons -and -not $SemSons -and $Somente -contains "caecilia") {
      $mb = 0
      $Sons.Values | ForEach-Object { $mb += $_.Mb }
      Write-Host ""
      Write-Host "  A Caecilia pode reconhecer o que é cada som (porta, trovão, risada), tudo no seu PC."
      Write-Host "  É opcional e baixa cerca de $mb MB a mais. Dá para instalar depois, rodando este arquivo de novo."
      $ComSons = (Read-Host "  Instalar a análise de som? [S/n]") -notmatch '^\s*n'
    }
  }

  Etapa "Plugins"
  foreach ($s in $Somente) { Instalar-Plugin $Pacotes[$s] }
  if (-not $Teste) {
    # Sem isto o Premiere não carrega extensões que não vêm da loja da Adobe
    9..15 | ForEach-Object {
      $k = "HKCU:\Software\Adobe\CSXS.$_"
      if (-not (Test-Path -LiteralPath $k)) { New-Item -Path $k -Force | Out-Null }
      New-ItemProperty -Path $k -Name "PlayerDebugMode" -Value "1" -PropertyType String -Force | Out-Null
    }
  }

  # Daqui em diante, uma falha vira aviso: os plugins já estão instalados e funcionam
  $partes = New-Object System.Collections.ArrayList
  $usaMotor = $Somente -contains "augustinus" -or $Somente -contains "aquinas" -or $Somente -contains "acutis"
  if ($Somente -contains "augustinus" -and -not $Teste) { [void]$partes.Add(@{ Nome = "Barra do Augustinus"; Fazer = { Garantir-WebView2 } }) }
  if ($usaMotor -and -not $SemMotor -and -not $Teste) { [void]$partes.Add(@{ Nome = "Motor das curvas"; Fazer = { Instalar-Motor $Pacotes.motor } }) }
  if (-not $SemHub) { [void]$partes.Add(@{ Nome = "HUB"; Fazer = { Instalar-Hub $Pacotes.hub } }) }
  if ($ComSons -and $Somente -contains "caecilia") { [void]$partes.Add(@{ Nome = "Análise de som"; Fazer = { Instalar-Sons } }) }
  foreach ($x in $partes) {
    Etapa $x.Nome
    try { & $x.Fazer } catch { Avisar "$($x.Nome): $($_.Exception.Message)" }
  }

  Write-Host ""
  if ($Avisos.Count) {
    Write-Host "Plugins instalados, com $($Avisos.Count) aviso(s):" -ForegroundColor Yellow
    $Avisos | ForEach-Object { Write-Host "  - $_" }
  } else { Write-Host "Tudo instalado." -ForegroundColor Green }
  Write-Host ""
  Write-Host "Agora abra o Premiere Pro:"
  if ($Somente -contains "augustinus") { Write-Host "  Augustinus: selecione um clipe e aperte Ctrl + Espaço." }
  if ($Somente -contains "aquinas" -or $Somente -contains "caecilia" -or $Somente -contains "acutis") { Write-Host "  Painéis: menu Janela > Extensões." }
  if (-not $SemHub) { Write-Host "  Atualizações e temas: atalho Totus Tuus Mariae HUB na área de trabalho." }
  if ($Teste -and $Avisos.Count) { exit 2 }
  exit 0
} catch {
  Write-Host ""
  Write-Host "[ERRO] $($_.Exception.Message)" -ForegroundColor Red
  exit 1
} finally {
  Limpar $Temp
}
