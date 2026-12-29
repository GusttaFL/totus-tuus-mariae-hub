# Mouse e teclado de verdade, só se a janela da frente for o Premiere do laboratório. Lê comandos do stdin: "clica x y", "ctrlz", "frente", "onde".
Add-Type @'
using System; using System.Text; using System.Runtime.InteropServices;
public static class E {
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint f, uint x, uint y, uint d, UIntPtr e);
  [DllImport("user32.dll")] public static extern void keybd_event(byte v, byte s, uint f, UIntPtr e);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [StructLayout(LayoutKind.Sequential)] public struct P { public int X, Y; }
  [DllImport("user32.dll")] public static extern IntPtr WindowFromPoint(P p);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out int p);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int n);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [StructLayout(LayoutKind.Sequential)] public struct R { public int L, T, Ri, B; }
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out R r);
  public static string Frente() { var s = new StringBuilder(500); GetWindowText(GetForegroundWindow(), s, 500); return s.ToString(); }
}
'@
[void][E]::SetProcessDPIAware()
# Janela da frente é do Premiere, e o projeto aberto nele é o do laboratório (o painel flutuante tem outro título)
function Certo { $id = 0; [void][E]::GetWindowThreadProcessId([E]::GetForegroundWindow(), [ref]$id); $p = Get-Process -Id $id -EA SilentlyContinue; $p -and $p.ProcessName -eq 'Adobe Premiere Pro' -and $p.MainWindowTitle -like '*motor-lab*' }
# De quem é a janela embaixo do ponto: 'premiere', o Id da extensão CEP ou outro programa
function Dono($x, $y) {
  $q = New-Object 'E+P'; $q.X = $x; $q.Y = $y; $id = 0; [void][E]::GetWindowThreadProcessId([E]::WindowFromPoint($q), [ref]$id)
  $c = Get-CimInstance Win32_Process -Filter "ProcessId=$id"
  if ($c.Name -eq 'Adobe Premiere Pro.exe') { return 'premiere' }
  if ($c.Name -like 'CEPHtmlEngine*') {
    for ($i = 0; $i -lt 4 -and $c; $i++) { if ($c.CommandLine -match 'com\.[a-z0-9.]+\.panel') { return $Matches[0] }; $c = Get-CimInstance Win32_Process -Filter "ProcessId=$($c.ParentProcessId)" }
  }
  return "outro ($($c.Name))"
}
while ($null -ne ($l = [Console]::In.ReadLine())) {
  $a = $l.Split(' '); $r = 'ok'
  switch ($a[0]) {
    'frente' {
      $p = Get-Process 'Adobe Premiere Pro' -EA SilentlyContinue
      if (-not $p -or $p.MainWindowTitle -notlike '*motor-lab*') { $r = 'sem laboratorio' } else {
        [E]::keybd_event(0xE8, 0, 0, [UIntPtr]::Zero); [void][E]::ShowWindow($p.MainWindowHandle, 3); [void][E]::SetForegroundWindow($p.MainWindowHandle); [E]::keybd_event(0xE8, 0, 2, [UIntPtr]::Zero); Start-Sleep -Milliseconds 700
        $w = New-Object 'E+R'; [void][E]::GetWindowRect($p.MainWindowHandle, [ref]$w); $r = "$($w.L) $($w.T) $($w.Ri) $($w.B) | $([E]::Frente())" }
    }
    'foto' { if (Certo) { Add-Type -AssemblyName System.Drawing; $p = Get-Process 'Adobe Premiere Pro'; $w = New-Object 'E+R'; [void][E]::GetWindowRect($p.MainWindowHandle, [ref]$w); $b = New-Object Drawing.Bitmap ($w.Ri - $w.L), ($w.B - $w.T); $g = [Drawing.Graphics]::FromImage($b); $g.CopyFromScreen($w.L, $w.T, 0, 0, $b.Size); $b.Save($l.Substring(5)); $g.Dispose(); $b.Dispose() } else { $r = 'outra janela na frente: ' + [E]::Frente() } }
    'ctrlshiftz' { if (Certo) { foreach ($v in 0x11, 0x10, 0x5A) { [E]::keybd_event($v, 0, 0, [UIntPtr]::Zero); Start-Sleep -Milliseconds 30 }; foreach ($v in 0x5A, 0x10, 0x11) { [E]::keybd_event($v, 0, 2, [UIntPtr]::Zero) } } else { $r = 'outra janela na frente: ' + [E]::Frente() } }
    'dono' { $r = Dono ([int]$a[1]) ([int]$a[2]) }
    # clica x y dono: só clica se a janela embaixo do ponto for a esperada
    'clica' { $d = Dono ([int]$a[1]) ([int]$a[2]); if ($d -ne $a[3]) { $r = "alvo errado: $d em $($a[1]),$($a[2])" } elseif (Certo) { [void][E]::SetCursorPos([int]$a[1], [int]$a[2]); Start-Sleep -Milliseconds 60; [E]::mouse_event(2, 0, 0, 0, [UIntPtr]::Zero); Start-Sleep -Milliseconds 40; [E]::mouse_event(4, 0, 0, 0, [UIntPtr]::Zero) } else { $r = 'outra janela na frente: ' + [E]::Frente() } }
    'ctrlz' { if (Certo) { [E]::keybd_event(0x11, 0x1D, 0, [UIntPtr]::Zero); Start-Sleep -Milliseconds 30; [E]::keybd_event(0x5A, 0x2C, 0, [UIntPtr]::Zero); Start-Sleep -Milliseconds 30; [E]::keybd_event(0x5A, 0x2C, 2, [UIntPtr]::Zero); [E]::keybd_event(0x11, 0x1D, 2, [UIntPtr]::Zero) } else { $r = 'outra janela na frente: ' + [E]::Frente() } }
  }
  [Console]::Out.WriteLine($r)
}
