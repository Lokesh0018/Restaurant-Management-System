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
$Version = '1.2'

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

// Print receipt rows through the printer's own Windows driver (works with any printer that prints from Windows):
// a monospaced font sized so `cols` characters fill the paper width, double size for big rows, the pay QR as a picture.
public static class EuphoriaDriverPrint {
  public static void Print(string printer, string docName, int cols, string[] kinds, string[] texts, string[] rights, int[] flags,
                           int imgW, int imgH, byte[] img) { Print(printer, docName, cols, kinds, texts, rights, flags, imgW, imgH, img, null); }
  // outFile: print into a file instead (testing with "Microsoft Print to PDF")
  public static void Print(string printer, string docName, int cols, string[] kinds, string[] texts, string[] rights, int[] flags,
                           int imgW, int imgH, byte[] img, string outFile) {
    System.Drawing.Printing.PrintDocument pd = new System.Drawing.Printing.PrintDocument();
    pd.DocumentName = docName;
    if (!String.IsNullOrEmpty(printer)) pd.PrinterSettings.PrinterName = printer;
    if (!String.IsNullOrEmpty(outFile)) { pd.PrinterSettings.PrintToFile = true; pd.PrinterSettings.PrintFileName = outFile; }
    if (!pd.PrinterSettings.IsValid) throw new Exception("Cannot find the printer '" + printer + "' on this PC");
    pd.PrintController = new System.Drawing.Printing.StandardPrintController(); // no "Printing..." window
    pd.DefaultPageSettings.Margins = new System.Drawing.Printing.Margins(0, 0, 0, 0);
    System.Drawing.Bitmap bmp = null;
    if (img != null && imgW > 0 && imgH > 0) {
      bmp = new System.Drawing.Bitmap(imgW, imgH);
      int wb = imgW / 8;
      for (int y = 0; y < imgH; y++)
        for (int x = 0; x < imgW; x++)
          bmp.SetPixel(x, y, (img[y * wb + (x >> 3)] & (0x80 >> (x & 7))) != 0 ? System.Drawing.Color.Black : System.Drawing.Color.White);
    }
    int next = 0;
    pd.PrintPage += delegate(object sender, System.Drawing.Printing.PrintPageEventArgs e) {
      System.Drawing.Graphics g = e.Graphics;
      g.TextRenderingHint = System.Drawing.Text.TextRenderingHint.SingleBitPerPixelGridFit;
      System.Drawing.RectangleF area = e.PageSettings.PrintableArea;
      bool turned = e.PageSettings.Landscape;
      // never wider than the receipt paper (72 mm / 48 mm printable), also on an A4 printer
      float width = Math.Min((turned ? area.Height : area.Width) - 2, cols <= 32 ? 189f : 283f);
      float height = turned ? area.Width : area.Height;
      System.Drawing.StringFormat tight = System.Drawing.StringFormat.GenericTypographic;
      float size;
      using (System.Drawing.Font probe = new System.Drawing.Font("Consolas", 10f, System.Drawing.FontStyle.Bold))
        size = 10f * width / g.MeasureString(new String('0', cols), probe, int.MaxValue, tight).Width;
      using (System.Drawing.Font small = new System.Drawing.Font("Consolas", size, System.Drawing.FontStyle.Bold))
      using (System.Drawing.Font big = new System.Drawing.Font("Consolas", size * 2, System.Drawing.FontStyle.Bold)) {
        float y = 0;
        float lh = small.GetHeight(g);
        while (next < kinds.Length) {
          string k = kinds[next];
          bool isBig = (flags[next] & 4) != 0 || k == "total";
          System.Drawing.Font f = isBig ? big : small;
          float h = k == "image" && bmp != null ? width * imgW / (cols <= 32 ? 384f : 576f) * imgH / imgW + lh / 2 : f.GetHeight(g);
          if (y + h > height && y > 0) { e.HasMorePages = true; return; }
          if (k == "text") {
            string s = texts[next] ?? "";
            float x = (flags[next] & 2) != 0 ? Math.Max(0, (width - g.MeasureString(s, f, int.MaxValue, tight).Width) / 2) : 0;
            g.DrawString(s, f, System.Drawing.Brushes.Black, x, y, tight);
          } else if (k == "rule") {
            g.DrawString(new String('-', cols), small, System.Drawing.Brushes.Black, 0, y, tight);
          } else if (k == "total") {
            g.DrawString(texts[next] ?? "", big, System.Drawing.Brushes.Black, 0, y, tight);
            string r = rights[next] ?? "";
            g.DrawString(r, big, System.Drawing.Brushes.Black, width - g.MeasureString(r, big, int.MaxValue, tight).Width, y, tight);
          } else if (k == "image" && bmp != null) {
            float w = width * imgW / (cols <= 32 ? 384f : 576f);
            g.InterpolationMode = System.Drawing.Drawing2D.InterpolationMode.NearestNeighbor;
            g.DrawImage(bmp, (width - w) / 2, y, w, w * imgH / imgW);
          }
          y += h;
          next++;
        }
      }
      e.HasMorePages = false;
    };
    try { pd.Print(); } finally { if (bmp != null) bmp.Dispose(); }
  }

  // Print a picture of the bill (from Edge) through the printer's driver: blank space below it trimmed, as wide as the
  // receipt paper (never wider than 72 mm / 48 mm printable), split over pages if the printer's page is shorter.
  public static void PrintImage(string printer, string docName, string pngPath, int paperMm, string outFile) {
    System.Drawing.Bitmap full;
    using (System.Drawing.Image loaded = System.Drawing.Image.FromFile(pngPath)) full = new System.Drawing.Bitmap(loaded);
    int bottom = LastInkRow(full);
    System.Drawing.Bitmap bmp = full.Clone(new System.Drawing.Rectangle(0, 0, full.Width, Math.Min(full.Height, bottom + 24)), full.PixelFormat);
    full.Dispose();
    System.Drawing.Printing.PrintDocument pd = new System.Drawing.Printing.PrintDocument();
    pd.DocumentName = docName;
    if (!String.IsNullOrEmpty(printer)) pd.PrinterSettings.PrinterName = printer;
    if (!String.IsNullOrEmpty(outFile)) { pd.PrinterSettings.PrintToFile = true; pd.PrinterSettings.PrintFileName = outFile; }
    if (!pd.PrinterSettings.IsValid) throw new Exception("Cannot find the printer '" + printer + "' on this PC");
    pd.PrintController = new System.Drawing.Printing.StandardPrintController();
    pd.DefaultPageSettings.Margins = new System.Drawing.Printing.Margins(0, 0, 0, 0);
    int done = 0;
    pd.PrintPage += delegate(object sender, System.Drawing.Printing.PrintPageEventArgs e) {
      System.Drawing.RectangleF area = e.PageSettings.PrintableArea;
      bool turned = e.PageSettings.Landscape;
      float pageW = (turned ? area.Height : area.Width) - 2;
      float pageH = turned ? area.Width : area.Height;
      float w = Math.Min(pageW, paperMm <= 58 ? 189f : 283f);
      float scale = w / bmp.Width; // hundredths of an inch per picture pixel
      int rows = Math.Max(1, (int)(pageH / scale));
      int take = Math.Min(rows, bmp.Height - done);
      e.Graphics.InterpolationMode = System.Drawing.Drawing2D.InterpolationMode.HighQualityBicubic;
      e.Graphics.DrawImage(bmp, new System.Drawing.RectangleF((pageW - w) / 2, 0, w, take * scale),
        new System.Drawing.RectangleF(0, done, bmp.Width, take), System.Drawing.GraphicsUnit.Pixel);
      done += take;
      e.HasMorePages = done < bmp.Height;
    };
    try { pd.Print(); } finally { bmp.Dispose(); }
  }

  // The last row of the picture with anything darker than near-white on it.
  static int LastInkRow(System.Drawing.Bitmap b) {
    System.Drawing.Imaging.BitmapData d = b.LockBits(new System.Drawing.Rectangle(0, 0, b.Width, b.Height),
      System.Drawing.Imaging.ImageLockMode.ReadOnly, System.Drawing.Imaging.PixelFormat.Format32bppArgb);
    try {
      int[] px = new int[d.Stride / 4 * d.Height];
      Marshal.Copy(d.Scan0, px, 0, px.Length);
      int per = d.Stride / 4;
      for (int y = b.Height - 1; y >= 0; y--)
        for (int x = 0; x < b.Width; x++) {
          int c = px[y * per + x];
          if (((c >> 16) & 255) < 200 || ((c >> 8) & 255) < 200 || (c & 255) < 200) return y;
        }
      return b.Height - 1;
    } finally { b.UnlockBits(d); }
  }
}
'@ -ReferencedAssemblies System.Drawing

function Get-Printers {
  try { @(Get-CimInstance Win32_Printer | ForEach-Object { $_.Name }) } catch { @() }
}
# Each printer's driver, port and whether Windows has it offline: shown in Settings to help pick the right one.
function Get-PrinterDetails {
  try {
    @(Get-CimInstance Win32_Printer | ForEach-Object {
      @{ name = $_.Name; driver = $_.DriverName; port = $_.PortName; offline = [bool]$_.WorkOffline; status = [int]$_.PrinterStatus }
    })
  } catch { @() }
}

# A bill laid out as receipt rows (format 'layout'): print it through the Windows driver.
function Send-Layout([string]$printer, [string]$label, $layout) {
  $rows = @($layout.rows)
  $kinds = [string[]]($rows | ForEach-Object { [string]$_.kind })
  $texts = [string[]]($rows | ForEach-Object { if ($_.kind -eq 'total') { [string]$_.l } else { [string]$_.s } })
  $rights = [string[]]($rows | ForEach-Object { [string]$_.r })
  $flags = [int[]]($rows | ForEach-Object { ([int][bool]$_.bold) + 2 * [int][bool]$_.center + 4 * [int][bool]$_.size })
  $img = $null; $imgW = 0; $imgH = 0
  if ($layout.image) { $img = [Convert]::FromBase64String($layout.image.data); $imgW = [int]$layout.image.width; $imgH = [int]$layout.image.height }
  [EuphoriaDriverPrint]::Print($printer, $label, [int]$layout.cols, $kinds, $texts, $rights, $flags, $imgW, $imgH, $img)
}

# Microsoft Edge (on every Windows 10/11 PC) turns the bill page into a picture, exactly as the browser prints it.
function Find-Edge {
  foreach ($p in @("${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe", "$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe", "$env:LOCALAPPDATA\Microsoft\Edge\Application\msedge.exe")) {
    if ($p -and (Test-Path $p)) { return $p }
  }
  $null
}

# A bill as the browser's bill page (format 'html'): picture from Edge, printed through the driver.
function Send-Html([string]$printer, [string]$label, [string]$html, [int]$paperMm) {
  $edge = Find-Edge
  if (-not $edge) { throw 'Microsoft Edge was not found on this PC' }
  $work = Join-Path $env:TEMP 'EuphoriaPrintAgent'
  New-Item -ItemType Directory -Force -Path $work | Out-Null
  $page = Join-Path $work 'bill.html'
  $shot = Join-Path $work 'bill.png'
  [IO.File]::WriteAllText($page, $html, (New-Object Text.UTF8Encoding($false)))
  Remove-Item $shot -ErrorAction SilentlyContinue
  # 80 mm is 303 CSS pixels; 2.5x gives about 240 dots per inch, sharper than a thermal printer prints
  $edgeArgs = @('--headless=new', '--disable-gpu', '--hide-scrollbars', '--no-first-run', '--no-default-browser-check',
    "--user-data-dir=`"$(Join-Path $work 'edge')`"", '--force-device-scale-factor=2.5', '--window-size=303,5000',
    '--virtual-time-budget=3000', "--screenshot=`"$shot`"", ('"file:///' + ($page -replace '\\', '/') + '"'))
  $proc = Start-Process -FilePath $edge -ArgumentList $edgeArgs -WindowStyle Hidden -PassThru
  if (-not $proc.WaitForExit(40000)) { try { $proc.Kill() } catch { }; throw 'Edge took too long to draw the bill' }
  for ($i = 0; $i -lt 20 -and -not (Test-Path $shot); $i++) { Start-Sleep -Milliseconds 250 }
  if (-not (Test-Path $shot)) { throw 'Edge did not draw the bill' }
  [EuphoriaDriverPrint]::PrintImage($printer, $label, $shot, $paperMm, $null)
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
$details = Get-PrinterDetails
$defaultPrinter = Get-DefaultPrinter
$printersAt = Get-Date
$backoff = 2

while ($true) {
  try {
    if (((Get-Date) - $printersAt).TotalSeconds -gt 60) { $printers = Get-Printers; $details = Get-PrinterDetails; $defaultPrinter = Get-DefaultPrinter; $printersAt = Get-Date }
    $reply = Invoke-Server '/api/print-agent/poll' @{ version = $Version; computer = $env:COMPUTERNAME; printers = @($printers); details = @($details); defaultPrinter = $defaultPrinter } 45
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
          if ($job.format -eq 'html') {
            $doc = [Text.Encoding]::UTF8.GetString($bytes) | ConvertFrom-Json
            $paper = if ([int]$doc.layout.cols -le 32) { 58 } else { 80 }
            try { Send-Html $name $job.label ([string]$doc.html) $paper }
            catch {
              # the bill page could not be drawn: print the plain receipt instead, so the bill still comes out
              Write-Log "bill page not drawn ($($_.Exception.Message)); printing the plain receipt"
              Send-Layout $name $job.label $doc.layout
            }
          }
          elseif ($job.format -eq 'layout') { Send-Layout $name $job.label ([Text.Encoding]::UTF8.GetString($bytes) | ConvertFrom-Json) }
          else { [EuphoriaRawPrint]::Send($name, $job.label, $bytes) }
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
