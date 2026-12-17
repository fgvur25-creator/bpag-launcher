param(
  [string]$OutZip = ''
)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression.FileSystem

$projectRoot = Split-Path $PSScriptRoot -Parent
$distRoot = Join-Path $projectRoot 'dist'
$stageDir = Join-Path $distRoot '_thaimod_stage'
if (-not $OutZip) {
  $OutZip = Join-Path $distRoot 'BPAG-ThaiMod.zip'
}

$srcBin = Join-Path $projectRoot 'runtime\Larp\bin'
$srcHostOn = Join-Path $srcBin 'mods\ThaiHost.dll'
$srcHostOff = Join-Path $srcBin 'mods\ThaiHost.dll.off'
$srcHost = if (Test-Path -LiteralPath $srcHostOn) { $srcHostOn } elseif (Test-Path -LiteralPath $srcHostOff) { $srcHostOff } else { '' }

if (-not $srcHost) {
  throw "ไม่พบ ThaiHost.dll ใน $srcBin\mods"
}

$requiredFiles = @(
  'menyooStuff\rvas.json',
  'menyooStuff\plugins\gta6_thai.dll',
  'menyooStuff\plugins\gta6_thai_strings.tsv'
)
foreach ($rel in $requiredFiles) {
  $p = Join-Path $srcBin $rel
  if (-not (Test-Path -LiteralPath $p)) {
    throw "ไม่พบไฟล์ม็อดภาษาไทยที่จำเป็น: $p"
  }
}

if (Test-Path -LiteralPath $stageDir) {
  Remove-Item -LiteralPath $stageDir -Recurse -Force
}

$stageBin = Join-Path $stageDir 'bin'
New-Item -ItemType Directory -Path (Join-Path $stageBin 'mods') -Force | Out-Null
Copy-Item -LiteralPath $srcHost -Destination (Join-Path $stageBin 'mods\ThaiHost.dll') -Force

foreach ($rel in $requiredFiles) {
  $src = Join-Path $srcBin $rel
  $dst = Join-Path $stageBin $rel
  New-Item -ItemType Directory -Path (Split-Path -Parent $dst) -Force | Out-Null
  Copy-Item -LiteralPath $src -Destination $dst -Force
}

$fontSrc = Join-Path $srcBin 'menyooStuff\plugins\gta6_thai\replace'
if (Test-Path -LiteralPath $fontSrc) {
  $fontDst = Join-Path $stageBin 'menyooStuff\plugins\gta6_thai\replace'
  New-Item -ItemType Directory -Path $fontDst -Force | Out-Null
  Copy-Item -Path (Join-Path $fontSrc '*') -Destination $fontDst -Recurse -Force
}

$readme = @(
  'BPAG Launcher - Thai Translation Mod Package (Translation-Only)',
  '===============================================================',
  '',
  'วิธีติดตั้ง:',
  '- เปิด BPAG Launcher -> แท็บ "ตั้งค่าเกม" -> ส่วนที่ 3 "ภาษาไทยภายในเกม"',
  '- กด "ดาวน์โหลดม็อดภาษาไทย" (จาก GitHub Releases) หรือกด "ติดตั้งจาก .zip..." แล้วเลือกไฟล์ BPAG-ThaiMod.zip นี้',
  '- สลับภาษา ไทย / English ได้ทันทีจากหน้าตั้งค่า (ต้องปิดเกมก่อนสลับ)',
  '',
  'เครดิต:',
  '- คำแปลภาษาไทยและฟอนต์ GFX: Art&Zack (third-party mod)',
  '- ThaiHost translation-only host: LarpThai (ไม่มี Menyoo / dxgi.dll / cheat)',
  ''
) -join "`r`n"
$utf8Bom = New-Object System.Text.UTF8Encoding($true)
[System.IO.File]::WriteAllText((Join-Path $stageDir 'THAI-MOD-README.txt'), $readme, $utf8Bom)

New-Item -ItemType Directory -Path (Split-Path -Parent $OutZip) -Force | Out-Null
if (Test-Path -LiteralPath $OutZip) {
  Remove-Item -LiteralPath $OutZip -Force
}

Write-Host "Compressing Thai Mod package: $OutZip ..."
[System.IO.Compression.ZipFile]::CreateFromDirectory(
  $stageDir,
  $OutZip,
  [System.IO.Compression.CompressionLevel]::Optimal,
  $false
)

Remove-Item -LiteralPath $stageDir -Recurse -Force

$zipItem = Get-Item -LiteralPath $OutZip
Write-Host ("Created Thai Mod ZIP: {0} ({1:N2} MB)" -f $zipItem.FullName, ($zipItem.Length / 1MB))
