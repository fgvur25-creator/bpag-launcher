const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');
const {
  TITLE_ID,
  isTitleFolderName,
  findRawSavesContainerRoot,
  inspectTitleSaveDir,
  copySaveContainer
} = require('./saveManager');

function isFileSafe(filePath) {
  try {
    return fs.statSync(filePath).isFile();
  } catch {
    return false;
  }
}

function isDirSafe(dirPath) {
  try {
    return fs.statSync(dirPath).isDirectory();
  } catch {
    return false;
  }
}

function readFirstLine(filePath) {
  try {
    const content = fs.readFileSync(filePath, 'utf8');
    const first = content.split(/\r?\n/).find((line) => line.trim().length > 0);
    return first ? first.trim() : '';
  } catch {
    return '';
  }
}

function readLarpGameDirTxt(larpDir) {
  if (!larpDir) return '';
  return readFirstLine(path.join(larpDir, 'game-dir.txt'));
}

const SKIP_SCAN_DIRS = new Set([
  'windows',
  'programdata',
  'appdata',
  'node_modules',
  '$recycle.bin',
  'system volume information',
  'windowsapps',
  'recovery',
  '.git',
  'msocache',
  'perflogs',
  'boot',
  'efi',
  'winsxs'
]);

function getDefaultGameSearchRoots(larpDir) {
  const priorityRoots = [];
  const driveRoots = [];

  if (larpDir) {
    const resolvedLarp = path.resolve(larpDir);
    priorityRoots.push(
      path.dirname(resolvedLarp),
      path.resolve(resolvedLarp, '..', '..'),
      path.resolve(resolvedLarp, '..', '..', '..')
    );
  }

  const userProfile = process.env.USERPROFILE || os.homedir() || '';
  if (userProfile) {
    for (const sub of [
      'Downloads',
      'Desktop',
      'Documents',
      path.join('OneDrive', 'Desktop'),
      path.join('OneDrive', 'Downloads'),
      path.join('OneDrive', 'Documents')
    ]) {
      const p = path.join(userProfile, sub);
      if (isDirSafe(p)) priorityRoots.push(p);
    }
  }

  const commonSubdirs = ['TeraBoxDownload', 'Games', 'Game', 'XboxGames', 'Xbox', 'GTA6', 'GTA VI', 'Scarlett', 'Download', 'Downloads'];
  for (let code = 67; code <= 90; code += 1) {
    const driveRoot = `${String.fromCharCode(code)}:\\`;
    if (!isDirSafe(driveRoot)) continue;
    for (const sub of commonSubdirs) {
      const candidate = path.join(driveRoot, sub);
      if (isDirSafe(candidate)) priorityRoots.push(candidate);
    }
    driveRoots.push(driveRoot);
  }

  return [...new Set([...priorityRoots, ...driveRoots].map((r) => path.resolve(r)))];
}

function autoDetectGameExe(larpDir, customRoots = null) {
  if (larpDir) {
    const fromTxt = readLarpGameDirTxt(larpDir);
    if (fromTxt) {
      const txtExe = path.join(fromTxt, 'game_scarlett_master.exe');
      if (isFileSafe(txtExe)) {
        return txtExe;
      }
    }
  }

  const roots = Array.isArray(customRoots) && customRoots.length > 0
    ? customRoots
    : getDefaultGameSearchRoots(larpDir);

  const queue = roots.map((dir) => ({ dir, depth: 0 }));
  const visited = new Set();
  const maxDepth = 4;
  const maxDirs = 2500;

  while (queue.length > 0 && visited.size < maxDirs) {
    const { dir, depth } = queue.shift();
    const key = dir.toLowerCase();
    if (visited.has(key) || !isDirSafe(dir)) continue;
    visited.add(key);

    const directHit = path.join(dir, 'game_scarlett_master.exe');
    if (isFileSafe(directHit)) {
      return directHit;
    }

    if (depth >= maxDepth) continue;

    let entries = [];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }

    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      if (SKIP_SCAN_DIRS.has(entry.name.toLowerCase())) continue;
      queue.push({ dir: path.join(dir, entry.name), depth: depth + 1 });
    }
  }

  return '';
}

function extractShortVersion(buildVersionLine) {
  if (!buildVersionLine) return '';
  const match = buildVersionLine.match(/v\d+\.\d+\.\d+(?:-[a-zA-Z0-9.-]+)?/i);
  return match ? match[0] : '';
}

function detectVendorFromBuildLine(buildVersionLine) {
  if (!buildVersionLine) return '';
  if (/intel\s*arc|\barc\b/i.test(buildVersionLine)) return 'intel-arc';
  if (/\bamd\b/i.test(buildVersionLine)) return 'amd';
  if (/\bnvidia\b/i.test(buildVersionLine)) return 'nvidia';
  return '';
}

function normalizeLarpDir(inputPath) {
  if (!inputPath || typeof inputPath !== 'string' || !inputPath.trim()) {
    return '';
  }

  const resolved = path.resolve(inputPath.trim());

  if (isFileSafe(resolved) && path.basename(resolved).toLowerCase() === 'larp.exe') {
    const parent = path.dirname(resolved);
    if (path.basename(parent).toLowerCase() === 'bin') {
      return path.dirname(parent);
    }
    return parent;
  }

  if (isFileSafe(path.join(resolved, 'bin', 'larp.exe'))) {
    return resolved;
  }

  if (path.basename(resolved).toLowerCase() === 'bin') {
    const parent = path.dirname(resolved);
    if (
      isFileSafe(path.join(resolved, 'larp.exe')) ||
      isFileSafe(path.join(parent, 'BUILD.txt')) ||
      isFileSafe(path.join(parent, 'options.ini'))
    ) {
      return parent;
    }
  }

  const nestedLarp = path.join(resolved, 'Larp');
  if (
    isFileSafe(path.join(nestedLarp, 'bin', 'larp.exe')) ||
    isFileSafe(path.join(nestedLarp, 'BUILD.txt'))
  ) {
    return nestedLarp;
  }

  return resolved;
}

function countFilesShallow(dirPath) {
  try {
    if (!isDirSafe(dirPath)) return 0;
    return fs.readdirSync(dirPath).length;
  } catch {
    return 0;
  }
}

function inspectLarpRuntime(larpDir, executablePath = '', activeDataDir = '') {
  const resolvedLarpDir = normalizeLarpDir(larpDir);
  const larpExePath = resolvedLarpDir ? path.join(resolvedLarpDir, 'bin', 'larp.exe') : '';
  const buildTxtPath = resolvedLarpDir ? path.join(resolvedLarpDir, 'BUILD.txt') : '';

  const hasLarpExe = Boolean(larpExePath && isFileSafe(larpExePath));
  const hasBuildTxt = Boolean(buildTxtPath && isFileSafe(buildTxtPath));
  const buildVersionLine = hasBuildTxt ? readFirstLine(buildTxtPath) : '';
  const shortVersion = extractShortVersion(buildVersionLine);
  const detectedVendor = detectVendorFromBuildLine(buildVersionLine);
  const gameDirFromTxt = readLarpGameDirTxt(resolvedLarpDir);

  const resolvedGameExe = executablePath ? path.resolve(executablePath) : '';
  const hasGameExe = Boolean(resolvedGameExe && isFileSafe(resolvedGameExe));
  const gameExeName = resolvedGameExe ? path.basename(resolvedGameExe) : '';
  const isScarlettMaster = gameExeName.toLowerCase() === 'game_scarlett_master.exe';

  const hasDlss = Boolean(resolvedLarpDir && isDirSafe(path.join(resolvedLarpDir, 'bin', 'dlss')));
  const hasFsr = Boolean(resolvedLarpDir && isDirSafe(path.join(resolvedLarpDir, 'bin', 'fsr')));
  const hasOptionsIni = Boolean(resolvedLarpDir && isFileSafe(path.join(resolvedLarpDir, 'options.ini')));
  const hasCache = Boolean(resolvedLarpDir && isDirSafe(path.join(resolvedLarpDir, 'cache')));
  const localDataDir = resolvedLarpDir ? path.join(resolvedLarpDir, 'data') : '';
  const effectiveDataDir = activeDataDir ? path.resolve(activeDataDir) : localDataDir;
  const saveInfo = inspectTitleSaveDir(effectiveDataDir);
  const hasData = Boolean(effectiveDataDir && isDirSafe(effectiveDataDir));
  const hasControlsIni = Boolean(resolvedLarpDir && isFileSafe(path.join(resolvedLarpDir, 'controls.ini')));
  const defenderScriptPath = resolvedLarpDir
    ? path.join(resolvedLarpDir, '2b-Optional-Defender-Exclusion-RunAsAdmin.bat')
    : '';
  const hasDefenderScript = Boolean(defenderScriptPath && isFileSafe(defenderScriptPath));

  return {
    larpDir: resolvedLarpDir,
    larpExePath,
    hasLarpExe,
    hasBuildTxt,
    buildVersionLine,
    shortVersion,
    detectedVendor,
    gameDirFromTxt,
    gameExePath: resolvedGameExe,
    gameExeName,
    hasGameExe,
    isScarlettMaster,
    hasDlss,
    hasFsr,
    hasOptionsIni,
    hasCache,
    hasData,
    saveDataDir: effectiveDataDir,
    saveTitleDir: saveInfo.titleDir,
    cacheEntries: hasCache ? countFilesShallow(path.join(resolvedLarpDir, 'cache')) : 0,
    dataEntries: saveInfo.savesFileCount,
    storageEntries: saveInfo.storageFileCount,
    hasControlsIni,
    hasDefenderScript,
    defenderScriptPath,
    readyToLaunch: hasLarpExe && hasGameExe
  };
}

function syncLarpConfigFiles(larpDir, config) {
  if (!larpDir) return;
  const resolvedLarpDir = path.resolve(larpDir);
  if (!isFileSafe(path.join(resolvedLarpDir, 'bin', 'larp.exe'))) {
    return;
  }

  fs.mkdirSync(path.join(resolvedLarpDir, 'cache'), { recursive: true });
  fs.mkdirSync(path.join(resolvedLarpDir, 'data'), { recursive: true });
  fs.mkdirSync(path.join(resolvedLarpDir, 'logs'), { recursive: true });

  if (config?.executablePath) {
    const gameDir = path.dirname(path.resolve(config.executablePath));
    fs.writeFileSync(path.join(resolvedLarpDir, 'game-dir.txt'), `${gameDir}\r\n`, 'utf8');
  }

  const frameRate = ['30', '40', '60'].includes(String(config?.larpFrameRate))
    ? String(config.larpFrameRate)
    : '60';
  const rawBudget = String(config?.larpStreamBudget || 'default').trim().toLowerCase();
  const streamBudget = /^[1-9][0-9]{0,6}$/.test(rawBudget) ? rawBudget : 'default';

  const optionsContent = [
    '; Managed by BPAG Launcher (and read by series-x.cmd / series-s.cmd)',
    '; Frame-rate cap: 30, 40, or 60',
    `frame_rate = ${frameRate}`,
    '; Stream budget in MB (default or a positive integer such as 2000)',
    `stream_budget = ${streamBudget}`,
    ''
  ].join('\r\n');

  fs.writeFileSync(path.join(resolvedLarpDir, 'options.ini'), optionsContent, 'utf8');
  ensureControlsIni(resolvedLarpDir);

  const envBridgeLines = [
    '# Managed by BPAG Launcher - passed to bin\\larp.exe at launch',
    `LARP_FRAME_RATE=${frameRate}`,
    `LARP_STREAM_BUDGET=${streamBudget}`
  ];
  const optionalPairs = [
    ['LARP_DISPLAY_MODE', config?.larpDisplayMode],
    ['LARP_RESOLUTION', config?.larpResolution],
    ['LARP_STRETCH', config?.larpStretch],
    ['LARP_EXPOSURE', config?.larpExposure],
    ['LARP_UPSCALER', config?.larpUpscaler],
    ['LARP_UPSCALER_SCALE', config?.larpUpscalerScale],
    ['LARP_SHARPENING', config?.larpSharpening],
    ['LARP_FRAME_GENERATION', config?.larpFrameGen]
  ];
  for (const [key, val] of optionalPairs) {
    if (val && val !== 'auto') {
      envBridgeLines.push(`${key}=${val}`);
    }
  }
  if (config?.larpPerfOverlay) {
    envBridgeLines.push('LARP_PERF_OVERLAY=1');
  }
  fs.writeFileSync(path.join(resolvedLarpDir, 'bpag-display.env'), `${envBridgeLines.join('\r\n')}\r\n`, 'utf8');
}

function ensureControlsIni(larpDir) {
  const resolvedLarpDir = path.resolve(larpDir);
  const controlsPath = path.join(resolvedLarpDir, 'controls.ini');
  const examplePath = path.join(resolvedLarpDir, 'controls.example.ini');

  if (!fs.existsSync(controlsPath) && fs.existsSync(examplePath)) {
    fs.copyFileSync(examplePath, controlsPath);
  }
  return controlsPath;
}

function copyTree(srcDir, destDir, skipTopLevelNames = new Set()) {
  fs.mkdirSync(destDir, { recursive: true });
  const entries = fs.readdirSync(srcDir, { withFileTypes: true });

  for (const entry of entries) {
    if (skipTopLevelNames.has(entry.name.toLowerCase())) {
      continue;
    }
    const srcPath = path.join(srcDir, entry.name);
    const destPath = path.join(destDir, entry.name);
    if (entry.isDirectory()) {
      copyTree(srcPath, destPath);
    } else if (entry.isFile()) {
      fs.copyFileSync(srcPath, destPath);
    }
  }
}

function importLarpZip(zipPath, targetLarpDir, options = {}) {
  const { packageType = 'auto' } = options;
  const resolvedZip = path.resolve(zipPath);
  const resolvedTarget = path.resolve(targetLarpDir);
  const tempExtractDir = `${resolvedTarget}-extract-${Date.now()}`;

  if (!isFileSafe(resolvedZip)) {
    return Promise.reject(new Error(`ไม่พบไฟล์ ZIP ที่ต้องการติดตั้ง: ${resolvedZip}`));
  }

  return new Promise((resolve, reject) => {
    const psScript = [
      'Add-Type -AssemblyName System.IO.Compression.FileSystem;',
      'if (Test-Path -LiteralPath $env:BPAG_ZIP_DEST) { Remove-Item -LiteralPath $env:BPAG_ZIP_DEST -Recurse -Force };',
      '[System.IO.Compression.ZipFile]::ExtractToDirectory($env:BPAG_ZIP_PATH, $env:BPAG_ZIP_DEST)'
    ].join(' ');

    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', psScript],
      {
        windowsHide: true,
        env: {
          ...process.env,
          BPAG_ZIP_PATH: resolvedZip,
          BPAG_ZIP_DEST: tempExtractDir
        }
      },
      (err, _stdout, stderr) => {
        if (err) {
          fs.rmSync(tempExtractDir, { recursive: true, force: true });
          reject(new Error(stderr?.trim() || err.message));
          return;
        }

        try {
          const candidateNested = path.join(tempExtractDir, 'Larp');
          const sourceRoot = isFileSafe(path.join(candidateNested, 'bin', 'larp.exe'))
            ? candidateNested
            : tempExtractDir;

          if (!isFileSafe(path.join(sourceRoot, 'bin', 'larp.exe'))) {
            throw new Error('ไม่พบไฟล์ Larp\\bin\\larp.exe ภายในไฟล์ ZIP ที่เลือก');
          }

          const targetAlreadyHasLarp = isFileSafe(path.join(resolvedTarget, 'bin', 'larp.exe'));
          const isFullZip = packageType === 'full' || /full/i.test(path.basename(resolvedZip));

          // For a FULL install over an existing Larp dir, clean old bin/ to avoid mixing NVIDIA/AMD/Intel Arc DLLs
          if (targetAlreadyHasLarp && isFullZip) {
            fs.rmSync(path.join(resolvedTarget, 'bin'), { recursive: true, force: true });
          }

          const preserveIfTargetExists = targetAlreadyHasLarp
            ? new Set(['data', 'cache', 'logs', 'game-dir.txt', 'controls.ini', 'options.ini', 'mods', 'mfg'])
            : new Set();

          copyTree(sourceRoot, resolvedTarget, preserveIfTargetExists);
          resolve(inspectLarpRuntime(resolvedTarget));
        } catch (copyErr) {
          reject(copyErr);
        } finally {
          fs.rmSync(tempExtractDir, { recursive: true, force: true });
        }
      }
    );
  });
}

function importFromOldLarpFolder(oldLarpDir, targetLarpDir) {
  const rawResolved = oldLarpDir ? path.resolve(String(oldLarpDir)) : '';
  const sourceLarp = normalizeLarpDir(oldLarpDir);
  const targetLarp = path.resolve(targetLarpDir);

  if (!rawResolved || !isDirSafe(rawResolved)) {
    throw new Error('ไม่พบโฟลเดอร์ต้นทาง');
  }
  if (path.resolve(sourceLarp).toLowerCase() === targetLarp.toLowerCase()) {
    throw new Error('โฟลเดอร์ต้นทางและปลายทางต้องไม่ใช่โฟลเดอร์เดียวกัน');
  }

  // Allow user to select a save container folder (data\, BPAG-Saves\, 7952987A, 00007952987a GUID, or raw saves\)
  const directSaveCheck = inspectTitleSaveDir(rawResolved);
  const rawSavesRoot = directSaveCheck.rawSavesDir || findRawSavesContainerRoot(rawResolved, 2);
  const baseLower = path.basename(rawResolved).toLowerCase();
  const isDirectSaveDir =
    baseLower === 'data' ||
    baseLower === 'bpag-saves' ||
    baseLower === 'saves' ||
    isTitleFolderName(path.basename(rawResolved)) ||
    path.basename(rawResolved).toUpperCase() === TITLE_ID ||
    directSaveCheck.hasSavesDir ||
    directSaveCheck.hasStorageDir ||
    Boolean(rawSavesRoot);

  if (isDirectSaveDir && !isFileSafe(path.join(sourceLarp, 'bin', 'larp.exe'))) {
    if (!directSaveCheck.hasSavesDir && !directSaveCheck.hasStorageDir && !rawSavesRoot) {
      throw new Error(`ไม่พบโฟลเดอร์ saves\\, storage\\ หรือไฟล์เซฟเกมใน ${rawResolved}`);
    }
    const copiedInfo = copySaveContainer(rawResolved, path.join(targetLarp, 'data'), { replaceSaves: true });
    return {
      copiedItems: [`data\\ (Saves ${copiedInfo.savesFileCount} ไฟล์${copiedInfo.storageFileCount ? `, Storage ${copiedInfo.storageFileCount} ไฟล์` : ''})`],
      saveImportMode: true,
      larpInfo: inspectLarpRuntime(targetLarp)
    };
  }

  const hasLarpMarkers = isFileSafe(path.join(sourceLarp, 'bin', 'larp.exe')) ||
    isDirSafe(path.join(sourceLarp, 'data')) ||
    isDirSafe(path.join(sourceLarp, 'cache'));

  if (!hasLarpMarkers) {
    throw new Error(`ไม่พบข้อมูล Larp (bin\\larp.exe, data\\ หรือ cache\\) ใน ${sourceLarp}`);
  }

  fs.mkdirSync(targetLarp, { recursive: true });
  const copiedItems = [];

  for (const dirName of ['data', 'cache', 'mods', 'mfg']) {
    const src = path.join(sourceLarp, dirName);
    if (isDirSafe(src)) {
      copyTree(src, path.join(targetLarp, dirName));
      copiedItems.push(`${dirName}\\`);
    }
  }

  for (const fileName of ['game-dir.txt', 'controls.ini', 'options.ini']) {
    const src = path.join(sourceLarp, fileName);
    if (isFileSafe(src)) {
      fs.copyFileSync(src, path.join(targetLarp, fileName));
      copiedItems.push(fileName);
    }
  }

  return {
    copiedItems,
    larpInfo: inspectLarpRuntime(targetLarp)
  };
}

function psSingleQuote(value) {
  return `'${String(value || '').replace(/'/g, "''")}'`;
}

function needsNvProfileElevation(outputText) {
  return /-137|administrator|elevated|access is denied|refused the change/i.test(String(outputText || ''));
}

function buildElevatedNvProfilePsScript(larpExePath, larpDirPath, outLogPath, mb = 2048) {
  const safeExe = psSingleQuote(path.resolve(larpExePath));
  const safeDir = psSingleQuote(path.resolve(larpDirPath));
  const safeLog = psSingleQuote(path.resolve(outLogPath));
  return [
    "$ErrorActionPreference = 'Continue'",
    `Set-Location -LiteralPath ${safeDir}`,
    `$out = & ${safeExe} 'nv-profile' '--mb' ${psSingleQuote(String(mb))} 2>&1 | Out-String`,
    `[System.IO.File]::WriteAllText(${safeLog}, $out, [System.Text.Encoding]::UTF8)`,
    'exit $LASTEXITCODE'
  ].join('\n');
}

function runElevatedNvProfile(larpExePath, larpDirPath, mb = 2048) {
  const tempLogPath = path.join(os.tmpdir(), `bpag-nvprofile-${Date.now()}.log`);
  const innerScript = buildElevatedNvProfilePsScript(larpExePath, larpDirPath, tempLogPath, mb);
  const encodedInner = Buffer.from(innerScript, 'utf16le').toString('base64');
  const outerCommand = [
    "$ErrorActionPreference = 'Stop';",
    "$p = Start-Process -FilePath 'powershell.exe' -ArgumentList @('-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-EncodedCommand', $env:BPAG_NV_ENC) -Verb RunAs -WindowStyle Hidden -Wait -PassThru;",
    'exit $p.ExitCode'
  ].join(' ');

  return new Promise((resolve) => {
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', outerCommand],
      {
        windowsHide: true,
        env: {
          ...process.env,
          BPAG_NV_ENC: encodedInner
        }
      },
      (err, stdout, stderr) => {
        let captured = '';
        try {
          if (fs.existsSync(tempLogPath)) {
            captured = fs.readFileSync(tempLogPath, 'utf8').replace(/^\uFEFF/, '').trim();
          }
        } catch {
          // Ignore temp log read failure
        } finally {
          fs.rmSync(tempLogPath, { force: true });
        }

        const combined = [captured, stdout, stderr].filter(Boolean).join('\n').trim();
        if (err) {
          const msg = combined || err.message || '';
          const canceled = /cancel|aborted|1223|ถูกยกเลิก|ยกเลิก/i.test(msg);
          resolve({
            ok: false,
            elevated: true,
            canceled,
            error: canceled
              ? 'ยกเลิกการขอสิทธิ์ Administrator — กรุณากดปุ่มอีกครั้งแล้วเลือก Yes เพื่ออนุญาตตั้งค่า NVIDIA Shader Heap'
              : (msg || 'ตั้งค่า NVIDIA Shader Heap ด้วยสิทธิ์ Administrator ไม่สำเร็จ')
          });
          return;
        }

        resolve({
          ok: true,
          elevated: true,
          output: combined
        });
      }
    );
  });
}

function runNvProfile(larpDir, options = {}) {
  const {
    mb = 2048,
    execFn = execFile,
    elevatedRunner = runElevatedNvProfile
  } = options;

  const resolvedLarpDir = path.resolve(String(larpDir || ''));
  const larpExe = path.join(resolvedLarpDir, 'bin', 'larp.exe');
  if (!larpDir || !isFileSafe(larpExe)) {
    return Promise.resolve({ ok: false, error: 'ไม่พบไฟล์ bin\\larp.exe' });
  }

  return new Promise((resolve) => {
    execFn(larpExe, ['nv-profile', '--mb', String(mb)], { cwd: resolvedLarpDir, windowsHide: true }, async (err, stdout, stderr) => {
      const output = [stdout, stderr].filter(Boolean).join('\n').trim();
      if (!err) {
        resolve({ ok: true, elevated: false, output });
        return;
      }

      const rawError = output || err.message || '';
      if (needsNvProfileElevation(rawError)) {
        const elevatedRes = await elevatedRunner(larpExe, resolvedLarpDir, mb);
        resolve(elevatedRes);
        return;
      }

      resolve({ ok: false, elevated: false, error: rawError });
    });
  });
}

module.exports = {
  readFirstLine,
  readLarpGameDirTxt,
  autoDetectGameExe,
  extractShortVersion,
  detectVendorFromBuildLine,
  normalizeLarpDir,
  inspectLarpRuntime,
  syncLarpConfigFiles,
  ensureControlsIni,
  importLarpZip,
  importFromOldLarpFolder,
  needsNvProfileElevation,
  buildElevatedNvProfilePsScript,
  runNvProfile
};
