param(
  [string]$ExtensionsDir = "",
  [string]$LocalZipPath = "",
  [string]$ExpectedSha256 = "898800a0d7deded0cf0e079a77d4fa71f083d9528536acf1fd8afe99c66e4c95",
  [switch]$SkipRegistry,
  [switch]$SkipOverlayKill
)

$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"

$PluginId = "com.totustuusmariae.augustinus"
$ReleaseUrl = "https://github.com/GusttaFL/totus-tuus-mariae-hub/releases/download/augustinus-v1.0.0/com.totustuusmariae.augustinus-1.0.0.zip"
$ZipName = "com.totustuusmariae.augustinus-1.0.0.zip"
$MaxUncompressedBytes = 160 * 1024 * 1024
$MaxEntries = 2000

function Fail-Install([string]$Msg) {
  Write-Host ""
  Write-Host "[ERRO] $Msg" -ForegroundColor Red
  exit 1
}

try {
  Add-Type -AssemblyName System.IO.Compression
  Add-Type -AssemblyName System.IO.Compression.FileSystem
} catch {
  Fail-Install "Nao foi possivel carregar bibliotecas ZIP do .NET: $($_.Exception.Message)"
}

if ([string]::IsNullOrWhiteSpace($ExtensionsDir)) {
  if ([string]::IsNullOrWhiteSpace($env:APPDATA)) {
    Fail-Install "Variavel de ambiente APPDATA nao encontrada."
  }
  $ExtensionsDir = Join-Path $env:APPDATA "Adobe\CEP\extensions"
}

Write-Host "=====================================================" -ForegroundColor Cyan
Write-Host "  Instalador Augustinus v1.0.0 (Totus Tuus Mariae)   " -ForegroundColor Cyan
Write-Host "=====================================================" -ForegroundColor Cyan
Write-Host ""

$scriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$tempWork = Join-Path ([System.IO.Path]::GetTempPath()) ("ttm-install-" + [Guid]::NewGuid().ToString("N"))
New-Item -ItemType Directory -Path $tempWork -Force | Out-Null

try {
  $zipToUse = ""
  if (-not [string]::IsNullOrWhiteSpace($LocalZipPath)) {
    if (-not (Test-Path -LiteralPath $LocalZipPath -PathType Leaf)) {
      Fail-Install "Arquivo ZIP local nao encontrado: $LocalZipPath"
    }
    $zipToUse = (Resolve-Path -LiteralPath $LocalZipPath).Path
    Write-Host "[1/4] Usando pacote local..."
  } else {
    $sideBySide = Join-Path $scriptDir $ZipName
    $distCandidate = Join-Path (Split-Path -Parent $scriptDir) ("dist\" + $ZipName)
    if (Test-Path -LiteralPath $sideBySide -PathType Leaf) {
      $zipToUse = $sideBySide
      Write-Host "[1/4] Usando pacote encontrado ao lado do instalador..."
    } elseif (Test-Path -LiteralPath $distCandidate -PathType Leaf) {
      $zipToUse = $distCandidate
      Write-Host "[1/4] Usando pacote encontrado em dist\..."
    } else {
      $zipToUse = Join-Path $tempWork $ZipName
      Write-Host "[1/4] Baixando Augustinus v1.0.0 do GitHub..."
      [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
      Invoke-WebRequest -Uri $ReleaseUrl -OutFile $zipToUse -UseBasicParsing -TimeoutSec 60
    }
  }

  Write-Host "[2/4] Verificando integridade SHA-256..."
  $actualHash = (Get-FileHash -LiteralPath $zipToUse -Algorithm SHA256).Hash.ToLowerInvariant()
  $expectedNorm = $ExpectedSha256.Trim().ToLowerInvariant()
  if ([string]::IsNullOrWhiteSpace($expectedNorm) -or $actualHash -ne $expectedNorm) {
    Fail-Install "Falha na verificacao SHA-256! Esperado: $expectedNorm / Obtido: $actualHash"
  }
  Write-Host "      OK ($actualHash)" -ForegroundColor Green

  Write-Host "[3/4] Extraindo e validando pacote com seguranca..."
  $stagingDir = Join-Path $ExtensionsDir ($PluginId + ".staging-" + [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds())
  $targetDir = Join-Path $ExtensionsDir $PluginId
  $backupDir = Join-Path $ExtensionsDir ($PluginId + ".backup-" + [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds())
  New-Item -ItemType Directory -Path $ExtensionsDir -Force | Out-Null
  New-Item -ItemType Directory -Path $stagingDir -Force | Out-Null
  $resolvedStaging = [System.IO.Path]::GetFullPath($stagingDir).TrimEnd('\', '/') + [System.IO.Path]::DirectorySeparatorChar

  $zipArchive = [System.IO.Compression.ZipFile]::OpenRead($zipToUse)
  try {
    if ($zipArchive.Entries.Count -gt $MaxEntries) {
      Fail-Install "Pacote ZIP excede o limite seguro de arquivos ($MaxEntries)."
    }
    [int64]$totalBytes = 0
    foreach ($entry in $zipArchive.Entries) {
      $entryName = $entry.FullName
      if ($entryName.Contains([char]0)) {
        Fail-Install "Entrada ZIP invalida (NUL)."
      }
      $norm = $entryName -replace '/', '\'
      if ($norm.StartsWith('\') -or $norm -match '^[a-zA-Z]:' -or $norm -match '(^|\\)\.\.(\\|$)') {
        Fail-Install "Zip-slip bloqueado na entrada: $entryName"
      }
      $destPath = [System.IO.Path]::GetFullPath((Join-Path $stagingDir $norm))
      if (-not $destPath.StartsWith($resolvedStaging, [System.StringComparison]::OrdinalIgnoreCase)) {
        Fail-Install "Zip-slip bloqueado fora da pasta de instalacao: $entryName"
      }
      if ([string]::IsNullOrEmpty($entry.Name) -and $norm.EndsWith('\')) {
        New-Item -ItemType Directory -Path $destPath -Force | Out-Null
        continue
      }
      $totalBytes += [int64]$entry.Length
      if ($totalBytes -gt $MaxUncompressedBytes) {
        Fail-Install "Pacote descomprimido excede o limite seguro de 160 MB."
      }
      $parentDir = Split-Path -Parent $destPath
      if (-not (Test-Path -LiteralPath $parentDir)) {
        New-Item -ItemType Directory -Path $parentDir -Force | Out-Null
      }
      [System.IO.Compression.ZipFileExtensions]::ExtractToFile($entry, $destPath, $true)
    }
  } finally {
    $zipArchive.Dispose()
  }

  if (-not $SkipOverlayKill) {
    Get-Process -Name "AugustinusOverlay" -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
    Start-Sleep -Milliseconds 300
  }

  $hadExisting = Test-Path -LiteralPath $targetDir
  if ($hadExisting) {
    Move-Item -LiteralPath $targetDir -Destination $backupDir -Force
  }
  try {
    Move-Item -LiteralPath $stagingDir -Destination $targetDir -Force
  } catch {
    if ($hadExisting -and (Test-Path -LiteralPath $backupDir) -and -not (Test-Path -LiteralPath $targetDir)) {
      Move-Item -LiteralPath $backupDir -Destination $targetDir -Force
    }
    throw
  }
  if ($hadExisting -and (Test-Path -LiteralPath $backupDir)) {
    Remove-Item -LiteralPath $backupDir -Recurse -Force
  }

  if (-not $SkipRegistry) {
    Write-Host "[4/4] Ativando suporte a extensoes no Premiere Pro (PlayerDebugMode)..."
    9..15 | ForEach-Object {
      $regPath = "HKCU:\Software\Adobe\CSXS.$_"
      if (-not (Test-Path -LiteralPath $regPath)) {
        New-Item -Path $regPath -Force | Out-Null
      }
      New-ItemProperty -Path $regPath -Name "PlayerDebugMode" -Value "1" -PropertyType String -Force | Out-Null
    }
  } else {
    Write-Host "[4/4] Registro pulado (-SkipRegistry)."
  }

  Write-Host ""
  Write-Host "Instalacao concluida com sucesso!" -ForegroundColor Green
  Write-Host "Pasta: $targetDir"
  Write-Host ""
  Write-Host "Proximos passos:" -ForegroundColor Yellow
  Write-Host "  1. Abra (ou reinicie) o Adobe Premiere Pro."
  Write-Host "  2. Selecione um clipe na timeline e aperte Ctrl + Espaco."
  Write-Host "  3. Para configuracoes e temas: clique na engrenagem (ou Window > Extensions > Augustinus)."
  Write-Host ""
} finally {
  if (Test-Path -LiteralPath $tempWork) {
    Remove-Item -LiteralPath $tempWork -Recurse -Force -ErrorAction SilentlyContinue
  }
}
