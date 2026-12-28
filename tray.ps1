param(
  [int]$Port = 47291,
  [int]$ServerPid = 0,
  [switch]$VerifyWindowCloser
)

# Chromium's app-mode window belongs to the browser process, which can be
# shared with normal Edge/Chrome tabs. Close ONLY our exact app-window title
# via WM_CLOSE; never terminate either browser or any other process.
Add-Type -TypeDefinition @'
using System;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;

public static class PresenceWindowCloser {
    private delegate bool EnumWindowProc(IntPtr hwnd, IntPtr param);
    [DllImport("user32.dll")] private static extern bool EnumWindows(EnumWindowProc callback, IntPtr param);
    [DllImport("user32.dll", CharSet=CharSet.Unicode)] private static extern int GetWindowText(IntPtr hwnd, StringBuilder text, int size);
    [DllImport("user32.dll", CharSet=CharSet.Unicode)] private static extern int GetClassName(IntPtr hwnd, StringBuilder text, int size);
    [DllImport("user32.dll")] private static extern uint GetWindowThreadProcessId(IntPtr hwnd, out uint pid);
    [DllImport("user32.dll")] private static extern bool PostMessage(IntPtr hwnd, uint msg, IntPtr wParam, IntPtr lParam);

    public static bool Matches(string title, string windowClass, string processName, string sessionTitle, bool includeOriginal) {
        if (!String.Equals(windowClass, "Chrome_WidgetWin_1", StringComparison.Ordinal)) return false;
        if (!String.Equals(processName, "msedge", StringComparison.OrdinalIgnoreCase) &&
            !String.Equals(processName, "chrome", StringComparison.OrdinalIgnoreCase)) return false;
        if (!String.IsNullOrEmpty(sessionTitle) && String.Equals(title, sessionTitle, StringComparison.Ordinal)) return true;
        return includeOriginal && (title == "Presence \u2014 Discord Rich Presence" || title == "Presence - Discord Rich Presence");
    }

    public static int CloseMatches(string sessionTitle, bool includeOriginal) {
        int posted = 0;
        EnumWindows(delegate(IntPtr hwnd, IntPtr unused) {
            StringBuilder title = new StringBuilder(512);
            StringBuilder cls = new StringBuilder(128);
            if (GetWindowText(hwnd, title, title.Capacity) == 0 || GetClassName(hwnd, cls, cls.Capacity) == 0) return true;
            string value = title.ToString();
            // Avoid looking up a process unless the title could actually match.
            if (value != sessionTitle && (!includeOriginal || (value != "Presence \u2014 Discord Rich Presence" && value != "Presence - Discord Rich Presence"))) return true;
            uint pid;
            GetWindowThreadProcessId(hwnd, out pid);
            try {
                using (Process proc = Process.GetProcessById((int)pid)) {
                    if (Matches(value, cls.ToString(), proc.ProcessName, sessionTitle, includeOriginal)) {
                        if (PostMessage(hwnd, 0x0010, IntPtr.Zero, IntPtr.Zero)) posted++;
                    }
                }
            } catch (ArgumentException) {} catch (InvalidOperationException) {} catch (System.ComponentModel.Win32Exception) {}
            return true;
        }, IntPtr.Zero);
        return posted;
    }
}
'@ -ErrorAction Stop

if ($VerifyWindowCloser) {
  $marker = 'Presence - Cerrando (1234)'
  $title = 'Presence ' + [char]0x2014 + ' Discord Rich Presence'
  if (-not [PresenceWindowCloser]::Matches($title, 'Chrome_WidgetWin_1', 'msedge', $marker, $true)) { exit 1 }
  if (-not [PresenceWindowCloser]::Matches($marker, 'Chrome_WidgetWin_1', 'chrome', $marker, $false)) { exit 2 }
  if ([PresenceWindowCloser]::Matches(($title + ' - Google Chrome'), 'Chrome_WidgetWin_1', 'chrome', $marker, $true)) { exit 3 }
  if ([PresenceWindowCloser]::Matches($title, 'OtherWindowClass', 'chrome', $marker, $true)) { exit 4 }
  if ([PresenceWindowCloser]::Matches($title, 'Chrome_WidgetWin_1', 'Discord', $marker, $true)) { exit 5 }
  if ([PresenceWindowCloser]::Matches($title, 'Chrome_WidgetWin_1', 'chrome', $marker, $false)) { exit 6 }
  if ([PresenceWindowCloser]::Matches('Presence - Cerrando (9999)', 'Chrome_WidgetWin_1', 'chrome', $marker, $true)) { exit 7 }
  Write-Output 'Presence-only window matcher verified; no live windows were touched.'
  exit 0
}

Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
$appUrl = "http://127.0.0.1:$Port"
$script:exitRequested = $false
$sessionTitle = "Presence - Cerrando ($ServerPid)"
$serverProcess = $null
if ($ServerPid -gt 0) {
  try {
    $serverProcess = [System.Diagnostics.Process]::GetProcessById($ServerPid)
    # Hold a handle to the original server so PID reuse cannot fool the timer.
    [void]$serverProcess.Handle
  } catch { $serverProcess = $null }
}

function Close-PresenceWindows([bool]$includeOriginal) {
  try { [void][PresenceWindowCloser]::CloseMatches($sessionTitle, $includeOriginal) } catch {}
}

function New-PresenceIcon {
  $iconPath = Join-Path $PSScriptRoot "public\presence.ico"
  try { return New-Object System.Drawing.Icon($iconPath, 32, 32) }
  catch { return [System.Drawing.SystemIcons]::Application }
}

function Open-PresenceWindow {
  if ($script:exitRequested) { return }
  $candidates = @(
    "C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
    "C:\Program Files\Microsoft\Edge\Application\msedge.exe",
    "C:\Program Files\Google\Chrome\Application\chrome.exe"
  )
  foreach ($exe in $candidates) {
    if (Test-Path $exe) {
      Start-Process -FilePath $exe -ArgumentList @("--app=$appUrl", "--window-size=1080,700", "--disable-extensions") | Out-Null
      return
    }
  }
  Start-Process $appUrl | Out-Null
}

function Invoke-LocalPost([string]$path) {
  try {
    return Invoke-RestMethod -Uri "$appUrl$path" -Method Post -Headers @{
      "X-Presence-Local" = "1"
    } -ContentType "application/json" -Body "{}" -TimeoutSec 3
  } catch { return $null }
}

$tray = New-Object System.Windows.Forms.NotifyIcon
$tray.Icon = New-PresenceIcon
$tray.Text = "Presence - Discord Rich Presence"
$tray.Visible = $true

$menu = New-Object System.Windows.Forms.ContextMenuStrip

$openItem = New-Object System.Windows.Forms.ToolStripMenuItem("Abrir Presence")
$openItem.Font = New-Object System.Drawing.Font($openItem.Font, [System.Drawing.FontStyle]::Bold)
$openItem.Add_Click({ Open-PresenceWindow })

$discItem = New-Object System.Windows.Forms.ToolStripMenuItem("Desconectar de Discord")
$discItem.Add_Click({ [void](Invoke-LocalPost "/api/disconnect") })

$sep = New-Object System.Windows.Forms.ToolStripSeparator

$exitItem = New-Object System.Windows.Forms.ToolStripMenuItem("Salir (cerrar Presence)")
$exitItem.Add_Click({
  if ($script:exitRequested) { return }
  $result = Invoke-LocalPost "/api/shutdown"
  if ($null -eq $result -or -not $result.ok) {
    $tray.ShowBalloonTip(3500, 'Presence', 'No se pudo cerrar el servidor. Intenta salir de nuevo.', [System.Windows.Forms.ToolTipIcon]::Warning)
    return
  }
  $script:exitRequested = $true
  $openItem.Enabled = $false
  $discItem.Enabled = $false
  $exitItem.Enabled = $false
  $exitItem.Text = 'Cerrando Presence...'
  # Also close an app window that failed to receive the SSE notification.
  Close-PresenceWindows $true
  # The icon disappears only once the actual server has finished shutting down.
})

[void]$menu.Items.Add($openItem)
[void]$menu.Items.Add($discItem)
[void]$menu.Items.Add($sep)
[void]$menu.Items.Add($exitItem)
$tray.ContextMenuStrip = $menu

$tray.Add_DoubleClick({ Open-PresenceWindow })

# Auto-exit if Node server exits on its own
$timer = New-Object System.Windows.Forms.Timer
$timer.Interval = 500
$timer.Add_Tick({
  if ($ServerPid -gt 0) {
    $serverGone = $null -eq $serverProcess
    if (-not $serverGone) {
      try { $serverGone = $serverProcess.HasExited } catch { $serverGone = $true }
    }
    if ($serverGone) {
      $timer.Stop()
      # A UI-triggered shutdown has marked its own window with this server's
      # title. Never match the generic title here (a new instance may now exist).
      Close-PresenceWindows $false
      $tray.Visible = $false
      [System.Windows.Forms.Application]::Exit()
    }
  }
})
$timer.Start()

try { [System.Windows.Forms.Application]::Run() }
finally {
  $timer.Stop()
  $timer.Dispose()
  $tray.Visible = $false
  $tray.Dispose()
  $menu.Dispose()
  if ($null -ne $serverProcess) { $serverProcess.Dispose() }
}
