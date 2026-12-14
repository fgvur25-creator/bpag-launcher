param(
  [string]$OutExe = '',
  [switch]$ReuseStage
)

$ErrorActionPreference = 'Stop'

$projectRoot = Split-Path $PSScriptRoot -Parent
$distRoot = Join-Path $projectRoot 'dist'
$stageDir = Join-Path $distRoot 'BPAG Launcher'
$issPath = Join-Path $PSScriptRoot 'bpag-installer.iss'
$packageZipScript = Join-Path $PSScriptRoot 'package-zip.ps1'

if (-not $OutExe) {
  $OutExe = Join-Path $distRoot 'BPAG-Launcher-Setup.exe'
}

$isccCandidates = @(
  (Join-Path $env:LOCALAPPDATA 'Programs\Inno Setup 6\ISCC.exe'),
  'C:\Program Files (x86)\Inno Setup 6\ISCC.exe',
  'C:\Program Files\Inno Setup 6\ISCC.exe'
)
$iscc = $isccCandidates | Where-Object { Test-Path -LiteralPath $_ } | Select-Object -First 1
if (-not $iscc) {
  $cmd = Get-Command 'ISCC.exe' -ErrorAction SilentlyContinue
  if ($cmd) { $iscc = $cmd.Source }
}
if (-not $iscc) {
  throw 'ไม่พบ Inno Setup Compiler (ISCC.exe) กรุณาติดตั้ง JRSoftware.InnoSetup'
}

if (-not $ReuseStage -or -not (Test-Path -LiteralPath (Join-Path $stageDir 'BPAG Launcher.exe'))) {
  Write-Host 'Preparing staged BPAG Launcher package...'
  & $packageZipScript -SkipZip
  if ($LASTEXITCODE -ne 0) {
    throw "Staging build failed with exit code $LASTEXITCODE"
  }
}

$pkg = Get-Content -LiteralPath (Join-Path $projectRoot 'package.json') -Raw | ConvertFrom-Json
$pkgVersion = if ($pkg.version) { [string]$pkg.version } else { '1.3.0' }

# Ensure UTF-8 with BOM on .iss so Inno Setup displays Thai text cleanly
$issText = [System.IO.File]::ReadAllText($issPath, [System.Text.Encoding]::UTF8)
[System.IO.File]::WriteAllText($issPath, $issText, (New-Object System.Text.UTF8Encoding($true)))

$outDir = Split-Path $OutExe -Parent
$outBase = [System.IO.Path]::GetFileNameWithoutExtension($OutExe)
New-Item -ItemType Directory -Path $outDir -Force | Out-Null
if (Test-Path -LiteralPath $OutExe) {
  Remove-Item -LiteralPath $OutExe -Force
}

Write-Host "Compiling setup installer with ISCC ($iscc)..."
& $iscc "/DMyAppVersion=$pkgVersion" "/O$outDir" "/F$outBase" $issPath
if ($LASTEXITCODE -ne 0 -or -not (Test-Path -LiteralPath $OutExe)) {
  throw "ISCC failed with exit code $LASTEXITCODE"
}

$setupItem = Get-Item -LiteralPath $OutExe
Write-Host ("Created installer EXE: {0} ({1:N2} MB)" -f $setupItem.FullName, ($setupItem.Length / 1MB))
