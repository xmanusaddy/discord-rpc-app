# Hand-drawn Presence monogram. Regenerate PNG and multi-size Windows ICO
# using the drawing libraries included with Windows; no external assets.
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
$public = Join-Path (Split-Path -Parent $PSScriptRoot) 'public'
$sizes = @(16, 24, 32, 48, 64, 128, 256)
$images = New-Object System.Collections.Generic.List[object]

function Paint-Mark([int]$size) {
    $bmp = New-Object System.Drawing.Bitmap $size,$size
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
    $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
    $g.Clear([System.Drawing.Color]::Transparent)
    $factor = [single]($size / 64.0)
    $g.ScaleTransform($factor, $factor)
    $tile = New-Object System.Drawing.Drawing2D.GraphicsPath
    $mark = New-Object System.Drawing.Drawing2D.GraphicsPath
    $signal = New-Object System.Drawing.Drawing2D.GraphicsPath
    $base = New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(16,42,36))
    $ivory = New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(238,255,247))
    $mint = New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(99,216,181))
    $rim = New-Object System.Drawing.Pen ([System.Drawing.Color]::FromArgb(45,84,71), 1.5)
    try {
        # A squared-off tile with a subtle rim.
        $tile.AddArc(1,1,26,26,180,90)
        $tile.AddArc(37,1,26,26,270,90)
        $tile.AddArc(37,37,26,26,0,90)
        $tile.AddArc(1,37,26,26,90,90)
        $tile.CloseFigure()
        $g.FillPath($base, $tile)
        $g.DrawPath($rim, $tile)
        # The P has a sliced stem and a squared counter, like an active cursor.
        $mark.FillMode = [System.Drawing.Drawing2D.FillMode]::Alternate
        $mark.AddLine(16,53,16,18)
        $mark.AddBezier(16,18,16,16,17,15,20,15)
        $mark.AddLine(20,15,34,15)
        $mark.AddBezier(34,15,44,15,50,21,50,29)
        $mark.AddBezier(50,29,50,37,44,41,34,41)
        $mark.AddLine(34,41,26,41)
        $mark.AddLine(26,41,26,47)
        $mark.CloseFigure()
        $mark.StartFigure()
        $mark.AddLine(26,25,34,25)
        $mark.AddBezier(34,25,38,25,40,26,40,29)
        $mark.AddBezier(40,29,40,32,38,33,34,33)
        $mark.AddLine(34,33,26,33)
        $mark.CloseFigure()
        $g.FillPath($ivory, $mark)
        # The detached mint signal bar gives the letter its own silhouette.
        $signal.AddLine(32,52,36,46)
        $signal.AddLine(36,46,47,46)
        $signal.AddBezier(47,46,49,46,50,47,50,49)
        $signal.AddBezier(50,49,50,51,49,52,47,52)
        $signal.CloseFigure()
        $g.FillPath($mint, $signal)
        return $bmp
    } finally {
        $g.Dispose(); $tile.Dispose(); $mark.Dispose(); $signal.Dispose()
        $base.Dispose(); $ivory.Dispose(); $mint.Dispose(); $rim.Dispose()
    }
}

foreach ($size in $sizes) {
    $bmp = Paint-Mark $size
    try {
        if ($size -eq 128) {
            $bmp.Save((Join-Path $public 'presence.png'), [System.Drawing.Imaging.ImageFormat]::Png)
        }
        $memory = New-Object IO.MemoryStream
        try {
            $bmp.Save($memory, [System.Drawing.Imaging.ImageFormat]::Png)
            $images.Add(@{ size = $size; bytes = $memory.ToArray() })
        } finally { $memory.Dispose() }
    } finally { $bmp.Dispose() }
}

# Windows ICO directory with standard 32-bit PNG entries, including small
# tray/taskbar sizes and a 256px Explorer icon.
$stream = [IO.File]::Create((Join-Path $public 'presence.ico'))
$writer = New-Object IO.BinaryWriter($stream)
try {
    $writer.Write([uint16]0); $writer.Write([uint16]1); $writer.Write([uint16]$images.Count)
    $offset = 6 + 16 * $images.Count
    foreach ($entry in $images) {
        $dimension = if ($entry.size -eq 256) { 0 } else { $entry.size }
        $writer.Write([byte]$dimension); $writer.Write([byte]$dimension)
        $writer.Write([byte]0); $writer.Write([byte]0); $writer.Write([uint16]1); $writer.Write([uint16]32)
        $writer.Write([uint32]$entry.bytes.Length); $writer.Write([uint32]$offset)
        $offset += $entry.bytes.Length
    }
    foreach ($entry in $images) { $writer.Write([byte[]]$entry.bytes) }
} finally { $writer.Dispose(); $stream.Dispose() }
Write-Host 'Presence identity generated (PNG and 7-size ICO).'
