$ErrorActionPreference = 'Stop'

$projectRoot = Split-Path $PSScriptRoot -Parent
$iconScript = Join-Path $PSScriptRoot 'build-icon.ps1'
$iconPath = Join-Path $projectRoot 'assets\bpag-icon.ico'
$stubPath = Join-Path $PSScriptRoot 'launcher-stub.cs'
$outExe = Join-Path $projectRoot 'BPAG Launcher.exe'

& $iconScript -OutIco $iconPath

$csc = Get-ChildItem 'C:\Windows\Microsoft.NET\Framework64' -Filter 'csc.exe' -Recurse -ErrorAction SilentlyContinue |
  Sort-Object FullName -Descending |
  Select-Object -First 1 -ExpandProperty FullName

if (-not $csc) {
  throw 'ไม่พบ csc.exe (.NET Framework C# compiler) บนเครื่อง'
}

& $csc `
  /nologo `
  /optimize+ `
  /platform:x64 `
  /target:winexe `
  "/win32icon:$iconPath" `
  "/out:$outExe" `
  /reference:System.Windows.Forms.dll `
  $stubPath

if ($LASTEXITCODE -ne 0) {
  throw "Compile BPAG Launcher.exe failed with exit code $LASTEXITCODE"
}

Write-Host "Built executable: $outExe"
