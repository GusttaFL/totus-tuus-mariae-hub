param(
    [string]$PluginName = "augustinus"
)

$ErrorActionPreference = "Stop"

if ($PluginName -notmatch '^[a-zA-Z0-9._-]+$' -or $PluginName.Contains("..")) {
    throw "Nome de plugin inválido: $PluginName"
}

$Root = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
$SyncScript = Join-Path $Root "scripts\sync-plugin-assets.js"
$PluginSrc = Join-Path $Root "plugins\$PluginName"
$ManifestPath = Join-Path $PluginSrc "hub.manifest.json"

if (-not (Test-Path $ManifestPath)) {
    throw "hub.manifest.json não encontrado em $PluginSrc"
}

node $SyncScript $PluginName
if ($LASTEXITCODE -ne 0) {
    throw "Falha ao sincronizar assets do plugin."
}

$Manifest = Get-Content -Raw -Path $ManifestPath | ConvertFrom-Json
$ExtRoot = Join-Path $env:APPDATA "Adobe\CEP\extensions"
$TargetDir = Join-Path $ExtRoot $Manifest.id

New-Item -ItemType Directory -Force -Path $ExtRoot | Out-Null
# Stop running overlay helper cleanly before replacing binary
if ($PluginName -eq "augustinus") {
    Get-Process -Name "AugustinusOverlay" -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
    Start-Sleep -Milliseconds 300
}
if (Test-Path $TargetDir) {
    Remove-Item -Recurse -Force $TargetDir
}
New-Item -ItemType Directory -Force -Path $TargetDir | Out-Null
Copy-Item -Path (Join-Path $PluginSrc "*") -Destination $TargetDir -Recurse -Force

# Enable PlayerDebugMode=1 for unsigned CEP extensions (user-level HKCU, no admin required)
foreach ($ver in 9..15) {
    $regPath = "HKCU:\Software\Adobe\CSXS.$ver"
    if (-not (Test-Path $regPath)) {
        New-Item -Path $regPath -Force | Out-Null
    }
    Set-ItemProperty -Path $regPath -Name "PlayerDebugMode" -Value "1" -Type String
}

Write-Output "Instalado em: $TargetDir"
Write-Output "PlayerDebugMode=1 configurado em HKCU:\Software\Adobe\CSXS.9..15"
Write-Output "Se o Premiere Pro estiver aberto, reinicie-o para carregar o $($Manifest.name) automaticamente."
