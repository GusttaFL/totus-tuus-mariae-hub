$ErrorActionPreference = "Stop"
$scriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$repoRoot = Split-Path -Parent $scriptDir
Set-Location $repoRoot
node "hub/hub-server.js" --open
if ($LASTEXITCODE -ne 0) {
  exit $LASTEXITCODE
}
