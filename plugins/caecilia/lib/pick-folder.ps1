param(
    [string]$Title = "Selecionar pasta"
)

[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -AssemblyName System.Windows.Forms

$owner = $null
$dialog = $null
try {
    [System.Windows.Forms.Application]::EnableVisualStyles()
    $owner = New-Object System.Windows.Forms.Form
    $owner.TopMost = $true
    $owner.ShowInTaskbar = $false
    $owner.StartPosition = [System.Windows.Forms.FormStartPosition]::CenterScreen
    $owner.Width = 1
    $owner.Height = 1
    $owner.Opacity = 0
    $owner.FormBorderStyle = [System.Windows.Forms.FormBorderStyle]::None
    $owner.Show()
    $owner.Activate()
    $owner.BringToFront()

    $dialog = New-Object System.Windows.Forms.OpenFileDialog
    $dialog.Title = $Title
    $dialog.ValidateNames = $false
    $dialog.CheckFileExists = $false
    $dialog.CheckPathExists = $true
    $dialog.DereferenceLinks = $true
    $dialog.FileName = "Selecionar Pasta"
    $dialog.Filter = "Pastas|*.folder_picker_none"

    $result = $dialog.ShowDialog($owner)
    if ($result -eq [System.Windows.Forms.DialogResult]::OK -and $dialog.FileName) {
        $chosen = Split-Path -Path $dialog.FileName -Parent
        if ($chosen -and (Test-Path -LiteralPath $chosen -PathType Container)) {
            @{ cancelled = $false; path = $chosen } | ConvertTo-Json -Compress
            exit 0
        }
    }
    @{ cancelled = $true; path = "" } | ConvertTo-Json -Compress
    exit 0
} catch {
    @{ cancelled = $true; path = ""; error = $_.Exception.Message } | ConvertTo-Json -Compress
    exit 1
} finally {
    if ($dialog) { $dialog.Dispose() }
    if ($owner) { $owner.Close(); $owner.Dispose() }
}
