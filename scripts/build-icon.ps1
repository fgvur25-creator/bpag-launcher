param(
  [string]$OutIco = (Join-Path (Split-Path $PSScriptRoot -Parent) 'assets\bpag-icon.ico'),
  [string]$PreviewPng = ''
)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing

function New-RoundedRectPath {
  param([float]$X, [float]$Y, [float]$Width, [float]$Height, [float]$Radius)
  $path = New-Object System.Drawing.Drawing2D.GraphicsPath
  $d = $Radius * 2.0
  $path.AddArc($X, $Y, $d, $d, 180, 90)
  $path.AddArc($X + $Width - $d, $Y, $d, $d, 270, 90)
  $path.AddArc($X + $Width - $d, $Y + $Height - $d, $d, $d, 0, 90)
  $path.AddArc($X, $Y + $Height - $d, $d, $d, 90, 90)
  $path.CloseFigure()
  return $path
}

function Convert-BitmapToIcoDibBytes {
  param([System.Drawing.Bitmap]$Bitmap)

  $w = $Bitmap.Width
  $h = $Bitmap.Height
  $rect = New-Object System.Drawing.Rectangle(0, 0, $w, $h)
  $bmpData = $Bitmap.LockBits($rect, [System.Drawing.Imaging.ImageLockMode]::ReadOnly, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)

  try {
    $stride = [Math]::Abs($bmpData.Stride)
    $rawLen = $stride * $h
    $rawBytes = New-Object byte[] $rawLen
    [System.Runtime.InteropServices.Marshal]::Copy($bmpData.Scan0, $rawBytes, 0, $rawLen)
  } finally {
    $Bitmap.UnlockBits($bmpData)
  }

  $xorSize = $w * $h * 4
  $andRowBytes = [int]([Math]::Ceiling($w / 32.0) * 4)
  $andSize = $andRowBytes * $h

  $ms = New-Object System.IO.MemoryStream
  $bw = New-Object System.IO.BinaryWriter($ms)

  # BITMAPINFOHEADER (40 bytes); biHeight is 2 * h for XOR + AND masks in ICO
  $bw.Write([uint32]40)
  $bw.Write([int32]$w)
  $bw.Write([int32]($h * 2))
  $bw.Write([uint16]1)
  $bw.Write([uint16]32)
  $bw.Write([uint32]0)
  $bw.Write([uint32]($xorSize + $andSize))
  $bw.Write([int32]0)
  $bw.Write([int32]0)
  $bw.Write([uint32]0)
  $bw.Write([uint32]0)

  # Bottom-up BGRA XOR bitmap
  for ($y = $h - 1; $y -ge 0; $y--) {
    $rowStart = $y * $stride
    $bw.Write($rawBytes, $rowStart, $w * 4)
  }

  # Bottom-up 1bpp AND mask (1 = transparent pixel)
  for ($y = $h - 1; $y -ge 0; $y--) {
    $andRow = New-Object byte[] $andRowBytes
    $rowStart = $y * $stride
    for ($x = 0; $x -lt $w; $x++) {
      $alpha = $rawBytes[$rowStart + ($x * 4) + 3]
      if ($alpha -lt 128) {
        $byteIndex = [int][Math]::Floor($x / 8)
        $bitOffset = 7 - ($x % 8)
        $andRow[$byteIndex] = $andRow[$byteIndex] -bor (1 -shl $bitOffset)
      }
    }
    $bw.Write($andRow)
  }

  $bw.Flush()
  $bytes = $ms.ToArray()
  $bw.Dispose()
  $ms.Dispose()
  return ,$bytes
}

function Render-IconDibBytes {
  param([int]$Size, [string]$SavePngPath = '')

  $bmp = New-Object System.Drawing.Bitmap($Size, $Size, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
  $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
  $g.Clear([System.Drawing.Color]::Transparent)

  $s = [float]$Size
  $pad = $s * 0.04
  $box = $s - ($pad * 2.0)
  $radius = $box * 0.22

  $bgPath = New-RoundedRectPath -X $pad -Y $pad -Width $box -Height $box -Radius $radius
  $bgBrush = New-Object System.Drawing.Drawing2D.LinearGradientBrush(
    [System.Drawing.PointF]::new(0, 0),
    [System.Drawing.PointF]::new($s, $s),
    [System.Drawing.Color]::FromArgb(255, 17, 29, 52),
    [System.Drawing.Color]::FromArgb(255, 8, 13, 24)
  )
  $g.FillPath($bgBrush, $bgPath)

  $borderPenWidth = [Math]::Max(1.2, $s * 0.032)
  $borderPen = New-Object System.Drawing.Pen([System.Drawing.Color]::FromArgb(140, 59, 130, 246), $borderPenWidth)
  $g.DrawPath($borderPen, $bgPath)

  $mapPt = {
    param([float]$vx, [float]$vy)
    $inset = $s * 0.16
    $span = $s - ($inset * 2.0)
    return [System.Drawing.PointF]::new($inset + ($vx / 24.0) * $span, $inset + ($vy / 24.0) * $span)
  }

  $outerPts = [System.Drawing.PointF[]]@(
    (& $mapPt 12 2),
    (& $mapPt 21 7),
    (& $mapPt 21 17),
    (& $mapPt 12 22),
    (& $mapPt 3 17),
    (& $mapPt 3 7)
  )

  $innerPts = [System.Drawing.PointF[]]@(
    (& $mapPt 12 7),
    (& $mapPt 17 10),
    (& $mapPt 17 14),
    (& $mapPt 12 17),
    (& $mapPt 7 14),
    (& $mapPt 7 10)
  )

  $accentBrush = New-Object System.Drawing.Drawing2D.LinearGradientBrush(
    [System.Drawing.PointF]::new(0, 0),
    [System.Drawing.PointF]::new($s, $s),
    [System.Drawing.Color]::FromArgb(255, 59, 130, 246),
    [System.Drawing.Color]::FromArgb(255, 34, 211, 238)
  )

  $glowPen = New-Object System.Drawing.Pen([System.Drawing.Color]::FromArgb(70, 56, 189, 248), [Math]::Max(2.0, $s * 0.11))
  $glowPen.LineJoin = [System.Drawing.Drawing2D.LineJoin]::Round
  $g.DrawPolygon($glowPen, $outerPts)

  $mainPen = New-Object System.Drawing.Pen($accentBrush, [Math]::Max(1.6, $s * 0.068))
  $mainPen.LineJoin = [System.Drawing.Drawing2D.LineJoin]::Round
  $g.DrawPolygon($mainPen, $outerPts)

  $innerFill = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(55, 34, 211, 238))
  $g.FillPolygon($innerFill, $innerPts)

  $innerPen = New-Object System.Drawing.Pen([System.Drawing.Color]::FromArgb(255, 125, 211, 252), [Math]::Max(1.3, $s * 0.056))
  $innerPen.LineJoin = [System.Drawing.Drawing2D.LineJoin]::Round
  $g.DrawPolygon($innerPen, $innerPts)

  if ($SavePngPath) {
    $pngDir = Split-Path $SavePngPath -Parent
    if ($pngDir) { New-Item -ItemType Directory -Path $pngDir -Force | Out-Null }
    $bmp.Save($SavePngPath, [System.Drawing.Imaging.ImageFormat]::Png)
  }

  $bytes = Convert-BitmapToIcoDibBytes -Bitmap $bmp

  $innerPen.Dispose()
  $innerFill.Dispose()
  $mainPen.Dispose()
  $glowPen.Dispose()
  $accentBrush.Dispose()
  $borderPen.Dispose()
  $bgBrush.Dispose()
  $bgPath.Dispose()
  $g.Dispose()
  $bmp.Dispose()

  return ,$bytes
}

$sizes = @(16, 32, 48, 64, 128)
$frames = @()
foreach ($sz in $sizes) {
  $savePath = ''
  $dibBytes = Render-IconDibBytes -Size $sz -SavePngPath $savePath
  $frames += [pscustomobject]@{
    Size  = $sz
    Bytes = $dibBytes
  }
}

$iconPngOut = Join-Path (Split-Path $OutIco -Parent) 'bpag-icon.png'
$pngTarget = if ($PreviewPng) { $PreviewPng } else { $iconPngOut }
$null = Render-IconDibBytes -Size 256 -SavePngPath $pngTarget
if ($PreviewPng -and $PreviewPng -ne $iconPngOut) {
  Copy-Item -LiteralPath $PreviewPng -Destination $iconPngOut -Force
}

$outDir = Split-Path $OutIco -Parent
if ($outDir) { New-Item -ItemType Directory -Path $outDir -Force | Out-Null }

$fs = New-Object System.IO.FileStream($OutIco, [System.IO.FileMode]::Create, [System.IO.FileAccess]::Write)
$bw = New-Object System.IO.BinaryWriter($fs)

# ICONDIR header
$bw.Write([uint16]0)
$bw.Write([uint16]1)
$bw.Write([uint16]$frames.Count)

$offset = 6 + (16 * $frames.Count)
foreach ($frame in $frames) {
  $dim = if ($frame.Size -eq 256) { [byte]0 } else { [byte]$frame.Size }
  $bw.Write($dim)
  $bw.Write($dim)
  $bw.Write([byte]0)
  $bw.Write([byte]0)
  $bw.Write([uint16]1)
  $bw.Write([uint16]32)
  $bw.Write([uint32]$frame.Bytes.Length)
  $bw.Write([uint32]$offset)
  $offset += $frame.Bytes.Length
}

foreach ($frame in $frames) {
  [byte[]]$buf = $frame.Bytes
  $fs.Write($buf, 0, $buf.Length)
}

$bw.Dispose()
$fs.Dispose()
Write-Host "Generated icon: $OutIco"
