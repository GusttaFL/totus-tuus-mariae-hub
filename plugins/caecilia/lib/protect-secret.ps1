# Tranca (protect) ou destranca (unprotect) chaves com a conta do Windows (DPAPI).
# Entrada e saida pela conversa entre os programas, uma por linha: nome<espaco>base64. A chave nunca vai na linha de comando.
param([Parameter(Mandatory = $true)][ValidateSet("protect", "unprotect")][string]$Mode)

$ErrorActionPreference = "Stop"
Add-Type -AssemblyName System.Security
$scope = [System.Security.Cryptography.DataProtectionScope]::CurrentUser
$salt = [System.Text.Encoding]::UTF8.GetBytes("com.totustuusmariae.caecilia/1")

while ($null -ne ($line = [Console]::In.ReadLine())) {
    $parts = $line.Trim().Split(" ")
    if ($parts.Length -ne 2) { continue }
    try {
        $bytes = [Convert]::FromBase64String($parts[1])
        if ($Mode -eq "protect") {
            $out = [Convert]::ToBase64String([System.Security.Cryptography.ProtectedData]::Protect($bytes, $salt, $scope))
            # So vale se abrir de novo e der a mesma chave
            $back = [System.Security.Cryptography.ProtectedData]::Unprotect([Convert]::FromBase64String($out), $salt, $scope)
            if ([Convert]::ToBase64String($back) -ne [Convert]::ToBase64String($bytes)) { throw "conferencia" }
        } else {
            $out = [Convert]::ToBase64String([System.Security.Cryptography.ProtectedData]::Unprotect($bytes, $salt, $scope))
        }
        [Console]::Out.WriteLine($parts[0] + " " + $out)
    } catch {
        [Console]::Out.WriteLine($parts[0] + " !")
    }
}
