const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');
const { downloadLarpReleaseAsset } = require('./larpReleaseService');
const { TITLE_ID } = require('./saveManager');

const DLSS5_ARCHIVE_URL = 'https://github.com/ShyVortex/dlss-unlocked/releases/download/NR-v0.10.11/dlss-unlocked-standalone-NR-v0.10.11.zip';
const DLSS5_ARCHIVE_SHA256 = 'ccdaeed76f8a1cf4247909b11635b79aa23a727012a7baf867c8b4796f7488e4';
const DLSS5_ARCHIVE_SIZE = 745405590;

const DLSS5_VARIANTS = {
  'rtx50': {
    id: 'rtx50',
    packageId: 'dlss-nr',
    label: 'RTX 50 (NVIDIA-signed)',
    folder: 'dlss',
    fileName: 'nvngx_dlssnr.dll',
    zipEntry: 'OptiScaler/streamline/nvngx_dlssnr.dll',
    sha256: '2bc19bc09a7b89dd44f73e2ac0108fcc586e2154bdd0830f242f4f040e28789f'
  },
  'rtx20-40': {
    id: 'rtx20-40',
    packageId: 'dlss-nr-compat',
    label: 'RTX 20/30/40 (openNR)',
    folder: 'dlss-nr-compat',
    fileName: 'nvngx_dlssnr.dll',
    zipEntry: 'nvngx_dlssnr.dll',
    sha256: 'cdfa6c1ec784867182164c7836f324f087b5c9f374d0c9fe46f54999feabf3ed'
  }
};

function isFileSafe(filePath) {
  try {
    return fs.statSync(filePath).isFile();
  } catch {
    return false;
  }
}

function getFileSizeSafe(filePath) {
  try {
    const stat = fs.statSync(filePath);
    return stat.isFile() ? stat.size : 0;
  } catch {
    return 0;
  }
}

function computeFileSha256(filePath) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const stream = fs.createReadStream(filePath);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('error', reject);
    stream.on('end', () => resolve(hash.digest('hex').toLowerCase()));
  });
}

function getDlss5Paths(larpDir) {
  const resolved = larpDir ? path.resolve(String(larpDir)) : '';
  const binDir = resolved ? path.join(resolved, 'bin') : '';
  return {
    larpDir: resolved,
    binDir,
    rtx50Path: binDir ? path.join(binDir, 'dlss', 'nvngx_dlssnr.dll') : '',
    rtx2040Path: binDir ? path.join(binDir, 'dlss-nr-compat', 'nvngx_dlssnr.dll') : '',
    latewarpPath: binDir ? path.join(binDir, 'dlss', 'nvngx_latewarp.dll') : ''
  };
}

function inspectDlss5Runtime(larpDir) {
  const paths = getDlss5Paths(larpDir);
  if (!paths.larpDir) {
    return {
      larpDir: '',
      installed: false,
      hasRtx50: false,
      hasRtx2040: false,
      hasLatewarp: false,
      rtx50SizeBytes: 0,
      rtx2040SizeBytes: 0,
      paths
    };
  }

  const hasRtx50 = isFileSafe(paths.rtx50Path);
  const hasRtx2040 = isFileSafe(paths.rtx2040Path);
  const hasLatewarp = isFileSafe(paths.latewarpPath);

  return {
    larpDir: paths.larpDir,
    installed: hasRtx50 || hasRtx2040,
    hasRtx50,
    hasRtx2040,
    hasLatewarp,
    rtx50SizeBytes: hasRtx50 ? getFileSizeSafe(paths.rtx50Path) : 0,
    rtx2040SizeBytes: hasRtx2040 ? getFileSizeSafe(paths.rtx2040Path) : 0,
    paths
  };
}

function extractSingleZipEntry(zipPath, entryName, destFilePath) {
  return new Promise((resolve, reject) => {
    const psScript = [
      'Add-Type -AssemblyName System.IO.Compression.FileSystem;',
      '$zip = [System.IO.Compression.ZipFile]::OpenRead($env:BPAG_DLSS5_ZIP);',
      'try {',
      '  $want = $env:BPAG_DLSS5_ENTRY.Replace("\\", "/").ToLowerInvariant();',
      '  $found = $null;',
      '  foreach ($e in $zip.Entries) {',
      '    $norm = $e.FullName.Replace("\\", "/").TrimStart("./").ToLowerInvariant();',
      '    if ($norm -eq $want) { $found = $e; break }',
      '  }',
      '  if (-not $found) { throw "ไม่พบไฟล์ " + $env:BPAG_DLSS5_ENTRY + " ภายในไฟล์ ZIP" }',
      '  $parent = Split-Path -Parent $env:BPAG_DLSS5_OUT;',
      '  if ($parent -and -not (Test-Path -LiteralPath $parent)) { New-Item -ItemType Directory -Path $parent -Force | Out-Null }',
      '  [System.IO.Compression.ZipFileExtensions]::ExtractToFile($found, $env:BPAG_DLSS5_OUT, $true);',
      '} finally { $zip.Dispose() }'
    ].join(' ');

    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', psScript],
      {
        windowsHide: true,
        env: {
          ...process.env,
          BPAG_DLSS5_ZIP: path.resolve(zipPath),
          BPAG_DLSS5_ENTRY: entryName,
          BPAG_DLSS5_OUT: path.resolve(destFilePath)
        }
      },
      (err, _stdout, stderr) => {
        if (err) {
          reject(new Error(stderr?.trim() || err.message));
          return;
        }
        resolve();
      }
    );
  });
}

async function downloadAndInstallDlss5(variantKey, {
  targetLarpDir,
  onProgress = () => {},
  signal,
  gameRunning = false,
  archiveUrl = DLSS5_ARCHIVE_URL,
  archiveSha256 = DLSS5_ARCHIVE_SHA256,
  expectedSize = DLSS5_ARCHIVE_SIZE,
  downloader = downloadLarpReleaseAsset
} = {}) {
  if (gameRunning) {
    return { ok: false, error: 'กรุณาปิดเกมก่อนติดตั้งรันไทม์ DLSS 5' };
  }
  const variant = DLSS5_VARIANTS[variantKey];
  if (!variant) {
    return { ok: false, error: `ไม่รู้จักรุ่น DLSS 5: ${variantKey}` };
  }
  if (!targetLarpDir) {
    return { ok: false, error: 'ยังไม่ได้กำหนดโฟลเดอร์ VODKA ปลายทาง' };
  }

  const paths = getDlss5Paths(targetLarpDir);
  const destFile = path.join(paths.binDir, variant.folder, variant.fileName);
  const tempZip = path.join(os.tmpdir(), `bpag-dlss5-${Date.now()}.zip`);
  const tempDll = `${destFile}.tmp-${Date.now()}`;

  try {
    await downloader(archiveUrl, tempZip, {
      expectedSize,
      signal,
      onProgress: (p) => {
        onProgress({
          ...p,
          phase: 'downloading',
          variant: variant.id,
          label: variant.label
        });
      }
    });

    if (archiveSha256) {
      onProgress({
        phase: 'verifying',
        percent: 100,
        bytesDownloaded: expectedSize,
        totalBytes: expectedSize,
        speedBytesPerSec: 0,
        variant: variant.id,
        label: variant.label
      });
      const actualZipHash = await computeFileSha256(tempZip);
      if (actualZipHash !== archiveSha256.toLowerCase()) {
        return {
          ok: false,
          error: `ตรวจสอบลายเซ็น SHA-256 ของไฟล์แพ็กเกจ DLSS 5 ไม่ผ่าน (ได้ ${actualZipHash.slice(0, 12)}...)`
        };
      }
    }

    onProgress({
      phase: 'extracting',
      percent: 100,
      bytesDownloaded: expectedSize,
      totalBytes: expectedSize,
      speedBytesPerSec: 0,
      variant: variant.id,
      label: variant.label
    });

    await extractSingleZipEntry(tempZip, variant.zipEntry, tempDll);

    if (variant.sha256 && archiveSha256) {
      const actualDllHash = await computeFileSha256(tempDll);
      if (actualDllHash !== variant.sha256.toLowerCase()) {
        fs.rmSync(tempDll, { force: true });
        return {
          ok: false,
          error: `ตรวจสอบลายเซ็น SHA-256 ของ nvngx_dlssnr.dll ไม่ผ่าน (ได้ ${actualDllHash.slice(0, 12)}...)`
        };
      }
    }

    fs.mkdirSync(path.dirname(destFile), { recursive: true });
    if (isFileSafe(destFile)) {
      fs.rmSync(destFile, { force: true });
    }
    fs.renameSync(tempDll, destFile);

    onProgress({
      phase: 'complete',
      percent: 100,
      bytesDownloaded: expectedSize,
      totalBytes: expectedSize,
      speedBytesPerSec: 0,
      variant: variant.id,
      label: variant.label
    });

    return {
      ok: true,
      variant: variant.id,
      label: variant.label,
      destFile,
      status: inspectDlss5Runtime(targetLarpDir)
    };
  } finally {
    fs.rmSync(tempZip, { force: true });
    fs.rmSync(tempDll, { force: true });
  }
}

function removeDlss5Runtime(targetLarpDir, { gameRunning = false } = {}) {
  if (gameRunning) {
    return { ok: false, error: 'กรุณาปิดเกมก่อนลบไฟล์ DLSS 5' };
  }
  const paths = getDlss5Paths(targetLarpDir);
  if (!paths.larpDir) {
    return { ok: false, error: 'ยังไม่ได้กำหนดโฟลเดอร์ VODKA' };
  }
  if (isFileSafe(paths.rtx50Path)) {
    fs.rmSync(paths.rtx50Path, { force: true });
  }
  if (isFileSafe(paths.rtx2040Path)) {
    fs.rmSync(paths.rtx2040Path, { force: true });
  }
  return {
    ok: true,
    status: inspectDlss5Runtime(targetLarpDir)
  };
}

/**
 * Updates VODKA's <dataDir>/7952987A/settings.ini with neural_rendering,
 * neural_rendering_scale, and frame_warp while preserving all other sections and keys.
 */
function syncVodkaPictureSettingsIni(dataDir, config) {
  if (!dataDir) return { ok: false, filePath: '' };
  const resolvedDataDir = path.resolve(String(dataDir));
  const titleDir = path.join(resolvedDataDir, TITLE_ID);
  const settingsPath = path.join(titleDir, 'settings.ini');

  const desired = {};
  if (config?.vodkaNeuralRendering && config.vodkaNeuralRendering !== 'auto') {
    desired.neural_rendering = String(config.vodkaNeuralRendering);
  }
  if (config?.vodkaNeuralRenderingScale && config.vodkaNeuralRenderingScale !== 'auto') {
    desired.neural_rendering_scale = String(config.vodkaNeuralRenderingScale);
  }
  if (config?.vodkaFrameWarp && config.vodkaFrameWarp !== 'auto') {
    desired.frame_warp = String(config.vodkaFrameWarp);
  }

  const managedKeys = new Set(['neural_rendering', 'neural_rendering_scale', 'frame_warp']);
  const fileExists = isFileSafe(settingsPath);
  if (!fileExists && Object.keys(desired).length === 0) {
    return { ok: true, filePath: settingsPath, written: false };
  }

  const rawText = fileExists
    ? fs.readFileSync(settingsPath, 'utf8').replace(/^\uFEFF/, '')
    : '';
  const lines = rawText ? rawText.split(/\r?\n/) : [];
  const outLines = [];
  const writtenKeys = new Set();
  let inPictureSection = false;
  let sawPictureSection = false;

  const flushPending = () => {
    for (const [k, v] of Object.entries(desired)) {
      if (!writtenKeys.has(k)) {
        outLines.push(`${k} = ${v}`);
        writtenKeys.add(k);
      }
    }
  };

  for (const line of lines) {
    const trimmed = line.trim();
    if (/^\[.+\]$/.test(trimmed)) {
      if (inPictureSection) {
        flushPending();
      }
      inPictureSection = trimmed.toLowerCase() === '[picture]';
      if (inPictureSection) sawPictureSection = true;
      outLines.push(line);
      continue;
    }

    const eqIdx = line.indexOf('=');
    if (eqIdx > 0 && !trimmed.startsWith(';') && !trimmed.startsWith('#')) {
      const key = line.slice(0, eqIdx).trim().toLowerCase();
      if (managedKeys.has(key)) {
        if (Object.prototype.hasOwnProperty.call(desired, key)) {
          if (!writtenKeys.has(key)) {
            outLines.push(`${key} = ${desired[key]}`);
            writtenKeys.add(key);
          }
        }
        // When set to 'auto', omit the key so VODKA falls back to default/F10
        continue;
      }
    }
    outLines.push(line);
  }

  if (inPictureSection) {
    flushPending();
  }

  if (Object.keys(desired).some((k) => !writtenKeys.has(k))) {
    if (!sawPictureSection) {
      if (outLines.length > 0 && outLines[outLines.length - 1].trim() !== '') {
        outLines.push('');
      }
      outLines.push('[picture]');
    }
    flushPending();
  }

  const finalText = `${outLines.join('\r\n').replace(/(\r\n)+$/, '')}\r\n`;
  fs.mkdirSync(titleDir, { recursive: true });
  fs.writeFileSync(settingsPath, finalText, 'utf8');
  return { ok: true, filePath: settingsPath, written: true };
}

module.exports = {
  DLSS5_ARCHIVE_URL,
  DLSS5_ARCHIVE_SHA256,
  DLSS5_ARCHIVE_SIZE,
  DLSS5_VARIANTS,
  getDlss5Paths,
  inspectDlss5Runtime,
  downloadAndInstallDlss5,
  removeDlss5Runtime,
  syncVodkaPictureSettingsIni
};
