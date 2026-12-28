# Euphoria print agent (Windows).
#
# Runs on the restaurant PC that the bill printer is plugged into. It asks the Euphoria website for print jobs and
# prints them at once: bills on the printer wired to this PC, kitchen slips on the kitchen (KOT) printer on this
# PC's network. The website cannot reach your printers itself; this agent calls out to it, so no router setup is needed.
#
# Install: right-click this file > Run with PowerShell. It copies itself to %LOCALAPPDATA%\EuphoriaPrintAgent,
# starts in the background and starts again with Windows. Downloading it again from Admin > Settings > Printers
# gives a new key: the older copy then stops working, so run the new one.
# Remove: delete "Euphoria Print Agent" from the Startup folder (Win+R, shell:startup) and restart the PC.
# Log: %LOCALAPPDATA%\EuphoriaPrintAgent\agent.log
# Troubleshoot: powershell -ExecutionPolicy Bypass -File EuphoriaPrintAgent.ps1 -Here  (runs in this window, no install)
param([switch]$Here)

$Server = '__SERVER__'
$Key = '__KEY__'
$Version = '1.0'

$ErrorActionPreference = 'Stop'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$AgentDir = Join-Path $env:LOCALAPPDATA 'EuphoriaPrintAgent'
$Installed = Join-Path $AgentDir 'EuphoriaPrintAgent.ps1'
$LogFile = Join-Path $AgentDir 'agent.log'
$Me = $MyInvocation.MyCommand.Path

# ------------------------------------------------------------ install (when run from anywhere else)
if ($Me -and ($Me -ne $Installed) -and -not $Here) {
  try {
    New-Item -ItemType Directory -Force -Path $AgentDir | Out-Null
    Copy-Item -LiteralPath $Me -Destination $Installed -Force
    Unblock-File -LiteralPath $Installed -ErrorAction SilentlyContinue
    $ps = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
    $agentArgs = "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$Installed`""
    $shell = New-Object -ComObject WScript.Shell
    $link = $shell.CreateShortcut((Join-Path ([Environment]::GetFolderPath('Startup')) 'Euphoria Print Agent.lnk'))
    $link.TargetPath = $ps
    $link.Arguments = $agentArgs
    $link.WorkingDirectory = $AgentDir
    $link.Description = 'Prints Euphoria bills and kitchen slips'
    $link.Save()
    # stop an older copy that is running, then start this one in the background
    Get-CimInstance Win32_Process -Filter "Name='powershell.exe'" |
      Where-Object { $_.ProcessId -ne $PID -and $_.CommandLine -like '*EuphoriaPrintAgent*' } |
      ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
    Start-Process -FilePath $ps -ArgumentList $agentArgs -WindowStyle Hidden
    Write-Host ''
    Write-Host '  Euphoria print agent is installed and running.' -ForegroundColor Green
    Write-Host '  It works in the background and starts with Windows.'
    Write-Host '  Check Admin > Settings > Printers: it shows "Print agent online" in a few seconds.'
    Write-Host ''
    Start-Sleep -Seconds 8
  } catch {
    Write-Host "Could not install the print agent: $($_.Exception.Message)" -ForegroundColor Red
    Read-Host 'Press Enter to close'
  }
  exit
}

# ------------------------------------------------------------ one copy at a time
$created = $false
$mutex = New-Object System.Threading.Mutex($true, 'Local\EuphoriaPrintAgent', [ref]$created)
if (-not $created) { exit }

function Write-Log([string]$text) {
  if ($Here) { Write-Host ("{0}  {1}" -f (Get-Date -Format 'HH:mm:ss'), $text) }
  try {
    New-Item -ItemType Directory -Force -Path $AgentDir | Out-Null
    if ((Test-Path $LogFile) -and ((Get-Item $LogFile).Length -gt 1MB)) { Move-Item $LogFile "$LogFile.old" -Force }
    Add-Content -Path $LogFile -Value ("{0}  {1}" -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $text)
  } catch { }
}

# ------------------------------------------------------------ printing
Add-Type -TypeDefinition @'
using System;
using System.ComponentModel;
using System.Runtime.InteropServices;
public static class EuphoriaRawPrint {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  public class DOCINFO {
    [MarshalAs(UnmanagedType.LPWStr)] public string pDocName;
    [MarshalAs(UnmanagedType.LPWStr)] public string pOutputFile;
    [MarshalAs(UnmanagedType.LPWStr)] public string pDataType;
  }
  [DllImport("winspool.drv", EntryPoint = "OpenPrinterW", SetLastError = true, CharSet = CharSet.Unicode)]
  static extern bool OpenPrinter(string name, out IntPtr handle, IntPtr defaults);
  [DllImport("winspool.drv", SetLastError = true)] static extern bool ClosePrinter(IntPtr handle);
  [DllImport("winspool.drv", EntryPoint = "StartDocPrinterW", SetLastError = true, CharSet = CharSet.Unicode)]
  static extern int StartDocPrinter(IntPtr handle, int level, [In] DOCINFO info);
  [DllImport("winspool.drv", SetLastError = true)] static extern bool EndDocPrinter(IntPtr handle);
  [DllImport("winspool.drv", SetLastError = true)] static extern bool StartPagePrinter(IntPtr handle);
  [DllImport("winspool.drv", SetLastError = true)] static extern bool EndPagePrinter(IntPtr handle);
  [DllImport("winspool.drv", SetLastError = true)] static extern bool WritePrinter(IntPtr handle, byte[] data, int count, out int written);

  // Send bytes to a Windows printer as they are (RAW): thermal printers read the ESC/POS commands themselves.
  public static void Send(string printer, string docName, byte[] data) {
    IntPtr h;
    if (!OpenPrinter(printer, out h, IntPtr.Zero)) throw new Win32Exception(Marshal.GetLastWin32Error(), "Cannot open the printer '" + printer + "'");
    try {
      DOCINFO info = new DOCINFO();
      info.pDocName = docName;
      info.pDataType = "RAW";
      if (StartDocPrinter(h, 1, info) == 0) throw new Win32Exception(Marshal.GetLastWin32Error(), "The printer '" + printer + "' did not start the job");
      try {
        StartPagePrinter(h);
        int written;
        if (!WritePrinter(h, data, data.Length, out written) || written != data.Length) throw new Win32Exception(Marshal.GetLastWin32Error(), "The printer '" + printer + "' did not take the whole job");
        EndPagePrinter(h);
      } finally { EndDocPrinter(h); }
    } finally { ClosePrinter(h); }
  }
}
'@

function Get-Printers {
  try { @(Get-CimInstance Win32_Printer | ForEach-Object { $_.Name }) } catch { @() }
}
function Get-DefaultPrinter {
  try { (Get-CimInstance Win32_Printer -Filter 'Default=TRUE' | Select-Object -First 1).Name } catch { $null }
}

# Kitchen printer: raw TCP to a printer on this PC's network (port 9100 on most), local addresses only.
function Send-Network([string]$dest, [byte[]]$data) {
  $parts = $dest.Split(':')
  $ip = $parts[0]
  $port = if ($parts.Length -gt 1) { [int]$parts[1] } else { 9100 }
  if ($ip -notmatch '^(10\.|127\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)\d{1,3}\.\d{1,3}(\.\d{1,3})?$') { throw "Not a local network address: $ip" }
  $client = New-Object Net.Sockets.TcpClient
  try {
    $wait = $client.BeginConnect($ip, $port, $null, $null)
    if (-not $wait.AsyncWaitHandle.WaitOne(5000)) { throw "The kitchen printer at ${ip}:$port did not answer. Check it is switched on and on this PC's network." }
    try { $client.EndConnect($wait) } catch { throw "Could not reach the kitchen printer at ${ip}:$port. Check its IP address and port, and that it is switched on." }
    $stream = $client.GetStream()
    $stream.WriteTimeout = 10000
    $stream.Write($data, 0, $data.Length)
    $stream.Flush()
    Start-Sleep -Milliseconds 300
  } finally { $client.Close() }
}

function Invoke-Server([string]$path, $body, [int]$timeout) {
  $json = $body | ConvertTo-Json -Depth 4 -Compress
  Invoke-RestMethod -Method Post -Uri ($Server + $path) -TimeoutSec $timeout `
    -Headers @{ Authorization = "Bearer $Key" } -ContentType 'application/json; charset=utf-8' `
    -Body ([Text.Encoding]::UTF8.GetBytes($json)) -UseBasicParsing
}

# ------------------------------------------------------------ main loop
Write-Log "started (version $Version, server $Server)"
$printers = Get-Printers
$defaultPrinter = Get-DefaultPrinter
$printersAt = Get-Date
$backoff = 2

while ($true) {
  try {
    if (((Get-Date) - $printersAt).TotalSeconds -gt 60) { $printers = Get-Printers; $defaultPrinter = Get-DefaultPrinter; $printersAt = Get-Date }
    $reply = Invoke-Server '/api/print-agent/poll' @{ version = $Version; computer = $env:COMPUTERNAME; printers = @($printers); defaultPrinter = $defaultPrinter } 45
    $backoff = 2
    foreach ($job in @($reply.jobs)) {
      if (-not $job) { continue }
      $ok = $true
      $err = $null
      try {
        $bytes = [Convert]::FromBase64String($job.data)
        if ($job.target -eq 'kitchen') {
          Send-Network $job.dest $bytes
        } else {
          $name = if ($job.dest) { $job.dest } else { $defaultPrinter }
          if (-not $name) { throw 'This PC has no default printer. Pick the bill printer in Admin > Settings > Printers.' }
          [EuphoriaRawPrint]::Send($name, $job.label, $bytes)
        }
        Write-Log "printed #$($job.id) $($job.label)"
      } catch {
        $ok = $false
        $e = $_.Exception
        while ($e.InnerException) { $e = $e.InnerException } # the printer's own words, not PowerShell's wrapper
        $err = $e.Message
        Write-Log "FAILED #$($job.id) $($job.label): $err"
      }
      try { Invoke-Server "/api/print-agent/jobs/$($job.id)/result" @{ ok = $ok; error = $err } 20 | Out-Null } catch { Write-Log "could not report #$($job.id): $($_.Exception.Message)" }
    }
  } catch {
    $msg = $_.Exception.Message
    $status = $null
    try { $status = [int]$_.Exception.Response.StatusCode } catch { }
    if ($status -eq 401) {
      Write-Log 'this agent was replaced (a newer one was downloaded): stopping'
      exit
    }
    Write-Log "server not reachable ($msg); trying again in $backoff s"
    Start-Sleep -Seconds $backoff
    $backoff = [Math]::Min(60, $backoff * 2)
  }
}
