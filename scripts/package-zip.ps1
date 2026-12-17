param(
  [string]$OutZip = '',
  [switch]$SkipZip
)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression.FileSystem

$projectRoot = Split-Path $PSScriptRoot -Parent
$distRoot = Join-Path $projectRoot 'dist'
$stageDir = Join-Path $distRoot 'BPAG Launcher'
if (-not $OutZip) {
  $OutZip = Join-Path $distRoot 'BPAG-Launcher-win-x64.zip'
}

$electronDist = Join-Path $projectRoot 'node_modules\electron\dist'
$electronExe = Join-Path $electronDist 'electron.exe'
$larpSrc = Join-Path $projectRoot 'runtime\Larp'
$iconScript = Join-Path $PSScriptRoot 'build-icon.ps1'
$iconIco = Join-Path $projectRoot 'assets\bpag-icon.ico'
$rceditExe = Join-Path $projectRoot '.tools\rcedit\node_modules\rcedit\bin\rcedit-x64.exe'

if (-not (Test-Path -LiteralPath $electronExe)) {
  throw "ไม่พบ Electron runtime ที่ $electronDist"
}
if (-not (Test-Path -LiteralPath (Join-Path $larpSrc 'bin\vodka.exe')) -and -not (Test-Path -LiteralPath (Join-Path $larpSrc 'bin\larp.exe'))) {
  throw "ไม่พบ VODKA / Larp runtime ที่ $larpSrc\bin\vodka.exe"
}

if (-not (Test-Path -LiteralPath $rceditExe)) {
  $rceditPrefix = Join-Path $projectRoot '.tools\rcedit'
  New-Item -ItemType Directory -Path $rceditPrefix -Force | Out-Null
  npm install --prefix $rceditPrefix rcedit --no-save
  if ($LASTEXITCODE -ne 0 -or -not (Test-Path -LiteralPath $rceditExe)) {
    throw 'ไม่สามารถติดตั้ง rcedit สำหรับตั้งไอคอน .exe ได้'
  }
}

# 1. Ensure latest icon assets exist
& $iconScript -OutIco $iconIco

# 2. Clean staging folder
if (Test-Path -LiteralPath $stageDir) {
  Remove-Item -LiteralPath $stageDir -Recurse -Force
}
New-Item -ItemType Directory -Path $stageDir -Force | Out-Null

# 3. Copy Electron runtime (keep only en-US & th locales to save ~47 MB uncompressed / ~11.5 MB ZIP)
Write-Host 'Copying Electron runtime...'
Copy-Item -Path (Join-Path $electronDist '*') -Destination $stageDir -Recurse -Force

$localesDir = Join-Path $stageDir 'locales'
if (Test-Path -LiteralPath $localesDir) {
  Get-ChildItem -LiteralPath $localesDir -File | Where-Object {
    $_.Name -notin @('en-US.pak', 'th.pak')
  } | Remove-Item -Force
}

$stagedExe = Join-Path $stageDir 'BPAG Launcher.exe'
Rename-Item -LiteralPath (Join-Path $stageDir 'electron.exe') -NewName 'BPAG Launcher.exe'

$defaultAsar = Join-Path $stageDir 'resources\default_app.asar'
if (Test-Path -LiteralPath $defaultAsar) {
  Remove-Item -LiteralPath $defaultAsar -Force
}

$pkg = Get-Content -LiteralPath (Join-Path $projectRoot 'package.json') -Raw | ConvertFrom-Json
$pkgVersion = if ($pkg.version) { [string]$pkg.version } else { '1.4.0' }
$winVersion = if ($pkgVersion -match '^\d+\.\d+\.\d+$') { "$pkgVersion.0" } else { '1.4.0.0' }

# 4. Patch executable icon and metadata
Write-Host 'Patching BPAG Launcher.exe icon and metadata...'
& $rceditExe $stagedExe `
  --set-icon $iconIco `
  --set-version-string 'ProductName' 'BPAG Launcher' `
  --set-version-string 'FileDescription' 'BPAG Launcher' `
  --set-version-string 'InternalName' 'BPAG Launcher' `
  --set-version-string 'OriginalFilename' 'BPAG Launcher.exe' `
  --set-version-string 'CompanyName' 'BPAG' `
  --set-file-version $winVersion `
  --set-product-version $winVersion

if ($LASTEXITCODE -ne 0) {
  throw "rcedit failed with exit code $LASTEXITCODE"
}

# 5. Copy application source & assets into resources\app
Write-Host 'Copying launcher app files...'
$appDest = Join-Path $stageDir 'resources\app'
New-Item -ItemType Directory -Path $appDest -Force | Out-Null
Copy-Item -LiteralPath (Join-Path $projectRoot 'package.json') -Destination (Join-Path $appDest 'package.json') -Force
Copy-Item -LiteralPath (Join-Path $projectRoot 'src') -Destination (Join-Path $appDest 'src') -Recurse -Force
Copy-Item -LiteralPath (Join-Path $projectRoot 'assets') -Destination (Join-Path $appDest 'assets') -Recurse -Force

# 6. Copy clean LarpCity runtime into resources\Larp (exclude user saves, cache, logs, and personal game-dir.txt)
Write-Host 'Copying clean LarpCity runtime...'
$larpDest = Join-Path $stageDir 'resources\Larp'
New-Item -ItemType Directory -Path $larpDest -Force | Out-Null

$binSrc = Join-Path $larpSrc 'bin'
$binDest = Join-Path $larpDest 'bin'
if (Test-Path -LiteralPath $binSrc) {
  Copy-Item -LiteralPath $binSrc -Destination $binDest -Recurse -Force

  # Clean runtime logs/dumps and heavy optional upscalers (dlss-int8, xess, streamline, mfg) to keep ZIP slim
  foreach ($junkRel in @(
    'logs',
    'dlss-int8',
    'xess',
    'streamline',
    'mfg',
    'menyooStuff\plugins\gta6_thai.log',
    'menyooStuff\plugins\gta6_thai_seen.txt',
    'menyooStuff\plugins\gta6_thai_files.txt',
    'menyooStuff\plugins\gta6_thai\dump'
  )) {
    $junkPath = Join-Path $binDest $junkRel
    if (Test-Path -LiteralPath $junkPath) {
      Remove-Item -LiteralPath $junkPath -Recurse -Force
    }
  }

  $stagedThaiOn = Join-Path $binDest 'mods\ThaiHost.dll'
  $stagedThaiOff = Join-Path $binDest 'mods\ThaiHost.dll.off'
  if ((Test-Path -LiteralPath $stagedThaiOff) -and -not (Test-Path -LiteralPath $stagedThaiOn)) {
    Rename-Item -LiteralPath $stagedThaiOff -NewName 'ThaiHost.dll'
  } elseif ((Test-Path -LiteralPath $stagedThaiOff) -and (Test-Path -LiteralPath $stagedThaiOn)) {
    Remove-Item -LiteralPath $stagedThaiOff -Force
  }
}

$larpIncludeFiles = @(
  'BUILD.txt',
  'controls.example.ini',
  'LICENSE.txt',
  'README.txt',
  'configure.cmd',
  'series-s.cmd',
  'series-x.cmd',
  'update-from-old-folder.cmd',
  '2b-Optional-Defender-Exclusion-RunAsAdmin.bat'
)
foreach ($fname in $larpIncludeFiles) {
  $srcFile = Join-Path $larpSrc $fname
  if (Test-Path -LiteralPath $srcFile) {
    Copy-Item -LiteralPath $srcFile -Destination (Join-Path $larpDest $fname) -Force
  }
}

foreach ($emptyDir in @('data', 'cache', 'logs')) {
  New-Item -ItemType Directory -Path (Join-Path $larpDest $emptyDir) -Force | Out-Null
}

$defaultOptionsIni = @(
  '; Managed by BPAG Launcher (and read by series-x.cmd / series-s.cmd)',
  '; Frame-rate cap: 30, 40, or 60',
  'frame_rate = 60',
  '; Stream budget in MB (default or a positive integer such as 2000)',
  'stream_budget = default',
  ''
) -join "`r`n"
[System.IO.File]::WriteAllText((Join-Path $larpDest 'options.ini'), $defaultOptionsIni, [System.Text.Encoding]::UTF8)

$exampleIni = Join-Path $larpDest 'controls.example.ini'
if (Test-Path -LiteralPath $exampleIni) {
  Copy-Item -LiteralPath $exampleIni -Destination (Join-Path $larpDest 'controls.ini') -Force
}

# 7. Write user guide inside packaged folder (UTF-8 with BOM for Notepad Thai support)
$userGuide = @(
  '========================================',
  'BPAG Launcher (Portable Windows x64)',
  '========================================',
  '',
  'วิธีใช้งานสำหรับเครื่องอื่น:',
  '1. แตกไฟล์ .zip ออกมาทั้งโฟลเดอร์ "BPAG Launcher" (ห้ามรันตรงจากในไฟล์ .zip)',
  '   * แนะนำให้วางในไดรฟ์ที่เขียนไฟล์ได้ เช่น D:\Games\BPAG Launcher หรือ Desktop/Documents',
  '2. ดับเบิลคลิกเปิดไฟล์ BPAG Launcher.exe ได้เลย (ไม่ต้องติดตั้ง Node.js หรือโปรแกรมเสริม)',
  '   * เมื่อเปิดครั้งแรก ระบบจะสร้างไอคอน BPAG Launcher บน Desktop และ Start Menu ให้อัตโนมัติ (ค้นหาชื่อ BPAG Launcher ใน Windows Search ได้ทันที)',
  '3. ไปที่หน้า "ตั้งค่าเกม" หรือ "ติดตั้ง Larp" แล้วกด "เลือกโฟลเดอร์เกม..." เพื่อเลือกโฟลเดอร์ที่มีไฟล์ game_scarlett_master.exe',
  '4. สามารถอัปเดตเวอร์ชัน VODKA Runtime (รองรับทั้ง NVIDIA / AMD ไฟล์เดียวกัน) ได้จากแท็บ "โหลด Vodka" แบบเรียลไทม์',
  '5. รองรับภาษาไทยภายในเกมในตัว (Thai Translation Mod โดย Art&Zack + ThaiHost) — สลับ ไทย / English และดาวน์โหลด/ซ่อมม็อดได้จากในแอพ',
  '6. กลับไปหน้าแรก แล้วกดปุ่ม PLAY ได้ทันที',
  ''
) -join "`r`n"
$utf8Bom = New-Object System.Text.UTF8Encoding($true)
[System.IO.File]::WriteAllText((Join-Path $stageDir 'วิธีใช้งาน.txt'), $userGuide, $utf8Bom)

if ($SkipZip) {
  Write-Host ("Prepared staging folder: {0}" -f $stageDir)
  exit 0
}

# 8. Build final .zip archive
New-Item -ItemType Directory -Path (Split-Path $OutZip -Parent) -Force | Out-Null
if (Test-Path -LiteralPath $OutZip) {
  Remove-Item -LiteralPath $OutZip -Force
}

Write-Host "Compressing ZIP archive: $OutZip ..."
[System.IO.Compression.ZipFile]::CreateFromDirectory(
  $stageDir,
  $OutZip,
  [System.IO.Compression.CompressionLevel]::Optimal,
  $true
)

$zipItem = Get-Item -LiteralPath $OutZip
Write-Host ("Created distributable ZIP: {0} ({1:N2} MB)" -f $zipItem.FullName, ($zipItem.Length / 1MB))
