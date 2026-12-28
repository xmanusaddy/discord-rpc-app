param(
  [int]$Port = 47291,
  [int]$ServerPid = 0
)

Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
Add-Type @"
using System;
using System.Runtime.InteropServices;
public class PresenceWin {
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
  [DllImport("user32.dll")] public static extern bool MoveWindow(IntPtr hWnd, int X, int Y, int nWidth, int nHeight, bool bRepaint);
}
"@

$appUrl = "http://127.0.0.1:$Port"

function New-PresenceIcon {
  $bmp = New-Object System.Drawing.Bitmap(32, 32)
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
  $g.Clear([System.Drawing.Color]::Transparent)

  $bgBrush = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(255, 88, 101, 242))
  $g.FillEllipse($bgBrush, 1, 1, 30, 30)

  $ringPen = New-Object System.Drawing.Pen([System.Drawing.Color]::White, 3)
  $g.DrawEllipse($ringPen, 8, 8, 16, 16)

  $dotBorder = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(255, 18, 20, 26))
  $g.FillEllipse($dotBorder, 19, 19, 12, 12)
  $dotBrush = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(255, 35, 165, 90))
  $g.FillEllipse($dotBrush, 21, 21, 8, 8)

  $g.Dispose()
  $hIcon = $bmp.GetHicon()
  $icon = [System.Drawing.Icon]::FromHandle($hIcon)
  return $icon
}

function Fit-PresenceWindow {
  $w = 920; $h = 600
  $wa = [System.Windows.Forms.Screen]::PrimaryScreen.WorkingArea
  $x = [Math]::Max($wa.X, $wa.X + [int](($wa.Width - $w) / 2))
  $y = [Math]::Max($wa.Y, $wa.Y + [int](($wa.Height - $h) / 2))
  for ($i = 0; $i -lt 25; $i++) {
    $p = Get-Process | Where-Object { $_.MainWindowHandle -ne 0 -and $_.MainWindowTitle -like 'Presence*' } | Select-Object -First 1
    if ($p) {
      [PresenceWin]::ShowWindow($p.MainWindowHandle, 9) | Out-Null
      [PresenceWin]::MoveWindow($p.MainWindowHandle, $x, $y, $w, $h, $true) | Out-Null
      return
    }
    Start-Sleep -Milliseconds 150
  }
}

function Open-PresenceWindow {
  $candidates = @(
    "C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
    "C:\Program Files\Microsoft\Edge\Application\msedge.exe",
    "C:\Program Files\Google\Chrome\Application\chrome.exe"
  )
  foreach ($exe in $candidates) {
    if (Test-Path $exe) {
      Start-Process -FilePath $exe -ArgumentList @("--app=$appUrl", "--window-size=920,600", "--disable-extensions") | Out-Null
      Fit-PresenceWindow
      return
    }
  }
  Start-Process $appUrl | Out-Null
}

function Invoke-LocalPost([string]$path) {
  try {
    Invoke-RestMethod -Uri "$appUrl$path" -Method Post -Headers @{
      "X-Presence-Local" = "1"
    } -ContentType "application/json" -Body "{}" -TimeoutSec 3 | Out-Null
  } catch {}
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
$discItem.Add_Click({ Invoke-LocalPost "/api/disconnect" })

$sep = New-Object System.Windows.Forms.ToolStripSeparator

$exitItem = New-Object System.Windows.Forms.ToolStripMenuItem("Salir (cerrar Presence)")
$exitItem.Add_Click({
  $tray.Visible = $false
  Invoke-LocalPost "/api/shutdown"
  $tray.Dispose()
  [System.Windows.Forms.Application]::Exit()
})

[void]$menu.Items.Add($openItem)
[void]$menu.Items.Add($discItem)
[void]$menu.Items.Add($sep)
[void]$menu.Items.Add($exitItem)
$tray.ContextMenuStrip = $menu

$tray.Add_DoubleClick({ Open-PresenceWindow })

# Auto-exit if Node server exits on its own
$timer = New-Object System.Windows.Forms.Timer
$timer.Interval = 2000
$timer.Add_Tick({
  if ($ServerPid -gt 0) {
    $proc = Get-Process -Id $ServerPid -ErrorAction SilentlyContinue
    if (-not $proc) {
      $timer.Stop()
      $tray.Visible = $false
      $tray.Dispose()
      [System.Windows.Forms.Application]::Exit()
    }
  }
})
$timer.Start()

[System.Windows.Forms.Application]::Run()
