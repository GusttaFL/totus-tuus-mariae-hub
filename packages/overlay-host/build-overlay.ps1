param(
    [string]$OutDir = "plugins\augustinus\bin"
)

$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"

$Root = (Resolve-Path (Join-Path $PSScriptRoot "..\..")).Path
$CacheDir = Join-Path $Root ".cache\webview2"
$Version = "1.0.2903.40"
$ExpectedSha256 = "EF128016DD1E51C59178C827ED5B8AA3322C57AFA8675D930F8109505542AD74"
$NupkgUrl = "https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/$Version/microsoft.web.webview2.$Version.nupkg"
$NupkgPath = Join-Path $CacheDir "microsoft.web.webview2.$Version.nupkg"
$ExtractDir = Join-Path $CacheDir "extracted-$Version"
$TargetBin = Join-Path $Root $OutDir
$SrcFile = Join-Path $PSScriptRoot "src\OverlayHost.cs"
$Csc = "C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe"

if (-not (Test-Path $Csc)) {
    throw "csc.exe (.NET Framework 4.x x64) não encontrado em $Csc"
}

New-Item -ItemType Directory -Force -Path $CacheDir | Out-Null
New-Item -ItemType Directory -Force -Path $TargetBin | Out-Null

if (-not (Test-Path $NupkgPath)) {
    Write-Output "Baixando Microsoft.Web.WebView2 $Version do NuGet oficial..."
    Invoke-WebRequest -Uri $NupkgUrl -OutFile $NupkgPath -UseBasicParsing
    if (-not (Test-Path $NupkgPath)) {
        throw "Falha ao baixar pacote WebView2."
    }
}

$Hash = (Get-FileHash -Path $NupkgPath -Algorithm SHA256).Hash
Write-Output "WebView2 nupkg SHA-256: $Hash"
if ($Hash -ne $ExpectedSha256) {
    throw "Falha de integridade SHA-256 no pacote WebView2! Esperado: $ExpectedSha256 | Obtido: $Hash"
}

if (-not (Test-Path (Join-Path $ExtractDir "lib\net462\Microsoft.Web.WebView2.Core.dll"))) {
    if (Test-Path $ExtractDir) { Remove-Item -Recurse -Force $ExtractDir }
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    [System.IO.Compression.ZipFile]::ExtractToDirectory($NupkgPath, $ExtractDir)
}

$CoreDll = Join-Path $ExtractDir "lib\net462\Microsoft.Web.WebView2.Core.dll"
$FormsDll = Join-Path $ExtractDir "lib\net462\Microsoft.Web.WebView2.WinForms.dll"
$LoaderDll = Join-Path $ExtractDir "runtimes\win-x64\native\WebView2Loader.dll"

if (-not (Test-Path $CoreDll) -or -not (Test-Path $FormsDll) -or -not (Test-Path $LoaderDll)) {
    # Fallback for older layout (net45)
    $CoreDll = Join-Path $ExtractDir "lib\net45\Microsoft.Web.WebView2.Core.dll"
    $FormsDll = Join-Path $ExtractDir "lib\net45\Microsoft.Web.WebView2.WinForms.dll"
}

if (-not (Test-Path $CoreDll) -or -not (Test-Path $FormsDll) -or -not (Test-Path $LoaderDll)) {
    throw "DLLs do WebView2 não encontradas após extração."
}

Copy-Item -Path $CoreDll -Destination $TargetBin -Force
Copy-Item -Path $FormsDll -Destination $TargetBin -Force
Copy-Item -Path $LoaderDll -Destination $TargetBin -Force

$OutExe = Join-Path $TargetBin "AugustinusOverlay.exe"
Write-Output "Compilando AugustinusOverlay.exe..."

& $Csc /nologo /platform:x64 /target:winexe /optimize+ `
    "/out:$OutExe" `
    "/r:$CoreDll" `
    "/r:$FormsDll" `
    "/r:System.dll" `
    "/r:System.Core.dll" `
    "/r:System.Drawing.dll" `
    "/r:System.Net.Http.dll" `
    "/r:System.Web.Extensions.dll" `
    "/r:System.Windows.Forms.dll" `
    "/r:System.Xml.dll" `
    $SrcFile

if ($LASTEXITCODE -ne 0) {
    throw "Erro ao compilar OverlayHost.cs (exit code $LASTEXITCODE)"
}

Write-Output "Build concluído: $OutExe"
