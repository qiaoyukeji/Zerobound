# Generate PNG assets required by AppxManifest.xml (MSIX)
# Usage: powershell -NoProfile -ExecutionPolicy Bypass -File msix-assets.ps1 -Source <icon.png> -OutDir <assets dir>
# Uses built-in .NET System.Drawing, no external dependencies.
# NOTE: keep this file ASCII-only (PowerShell 5.1 reads BOM-less scripts as ANSI).
param(
  [Parameter(Mandatory = $true)][string]$Source,
  [Parameter(Mandatory = $true)][string]$OutDir
)

Add-Type -AssemblyName System.Drawing

if (-not (Test-Path -LiteralPath $Source)) {
  Write-Error "source icon not found: $Source"
  exit 1
}
if (-not (Test-Path -LiteralPath $OutDir)) {
  New-Item -ItemType Directory -Path $OutDir -Force | Out-Null
}

$src = [System.Drawing.Image]::FromFile($Source)
$bg = [System.Drawing.Color]::FromArgb(255, 11, 18, 32) # #0B1220 matches manifest BackgroundColor

function New-Tile([string]$name, [int]$w, [int]$h, [bool]$contain) {
  $bmp = New-Object System.Drawing.Bitmap($w, $h)
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::HighQuality
  $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
  $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
  $g.Clear($bg)
  if ($contain) {
    # Non-square tile: keep icon aspect ratio, centered
    $side = [Math]::Min($h, [int]($w * 0.8))
    $pad = [int](($h - $side) / 2)
    $dst = New-Object System.Drawing.Rectangle([int](($w - $side) / 2), $pad, $side, $side)
    $g.DrawImage($src, $dst)
  } else {
    $g.DrawImage($src, 0, 0, $w, $h)
  }
  $g.Dispose()
  $out = Join-Path $OutDir $name
  $bmp.Save($out, [System.Drawing.Imaging.ImageFormat]::Png)
  $bmp.Dispose()
  Write-Host "generated $name ($w x $h)"
}

New-Tile 'StoreLogo.png' 50 50 $true
New-Tile 'Square44x44Logo.png' 44 44 $true
New-Tile 'Square150x150Logo.png' 150 150 $true
New-Tile 'Square310x310Logo.png' 310 310 $true
New-Tile 'Wide310x150Logo.png' 310 150 $false
New-Tile 'SplashScreen.png' 620 300 $false

$src.Dispose()
