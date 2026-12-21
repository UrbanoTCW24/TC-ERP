param(
  [Parameter(Mandatory = $true)]
  [int]$ProcessId
)

Add-Type @"
using System;
using System.Runtime.InteropServices;
public class TcErpCtrlC {
  [DllImport("kernel32.dll", SetLastError = true)]
  public static extern bool AttachConsole(uint dwProcessId);
  [DllImport("kernel32.dll", SetLastError = true)]
  public static extern bool FreeConsole();
  [DllImport("kernel32.dll")]
  public static extern bool GenerateConsoleCtrlEvent(uint dwCtrlEvent, uint dwProcessGroupId);
  [DllImport("kernel32.dll")]
  public static extern bool SetConsoleCtrlHandler(IntPtr handler, bool add);
}
"@

[TcErpCtrlC]::FreeConsole() | Out-Null
if (-not [TcErpCtrlC]::AttachConsole([uint32]$ProcessId)) {
  exit 2
}
[TcErpCtrlC]::SetConsoleCtrlHandler([IntPtr]::Zero, $true) | Out-Null
$ok = [TcErpCtrlC]::GenerateConsoleCtrlEvent(0, 0)
Start-Sleep -Milliseconds 250
[TcErpCtrlC]::FreeConsole() | Out-Null
[TcErpCtrlC]::SetConsoleCtrlHandler([IntPtr]::Zero, $false) | Out-Null
if (-not $ok) { exit 3 }
exit 0
