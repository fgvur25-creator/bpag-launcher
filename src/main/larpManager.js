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

function resolveRuntimeExe(larpDir) {
  if (!larpDir) {
    return { exePath: '', exeName: 'vodka.exe', runtimeKind: 'vodka', exists: false };
  }
  const resolved = path.resolve(String(larpDir));
  const vodkaPath = path.join(resolved, 'bin', 'vodka.exe');
  if (isFileSafe(vodkaPath)) {
    return { exePath: vodkaPath, exeName: 'vodka.exe', runtimeKind: 'vodka', exists: true };
  }
  const larpPath = path.join(resolved, 'bin', 'larp.exe');
  if (isFileSafe(larpPath)) {
    return { exePath: larpPath, exeName: 'larp.exe', runtimeKind: 'larp', exists: true };
  }
  return { exePath: vodkaPath, exeName: 'vodka.exe', runtimeKind: 'vodka', exists: false };
}

function normalizeLarpDir(inputPath) {
  if (!inputPath || typeof inputPath !== 'string' || !inputPath.trim()) {
    return '';
  }

  const resolved = path.resolve(inputPath.trim());
  const baseLower = path.basename(resolved).toLowerCase();

  if (isFileSafe(resolved) && (baseLower === 'vodka.exe' || baseLower === 'larp.exe')) {
    const parent = path.dirname(resolved);
    if (path.basename(parent).toLowerCase() === 'bin') {
      return path.dirname(parent);
    }
    return parent;
  }

  if (isFileSafe(path.join(resolved, 'bin', 'vodka.exe')) || isFileSafe(path.join(resolved, 'bin', 'larp.exe'))) {
    return resolved;
  }

  if (baseLower === 'bin') {
    const parent = path.dirname(resolved);
    if (
      isFileSafe(path.join(resolved, 'vodka.exe')) ||
      isFileSafe(path.join(resolved, 'larp.exe')) ||
      isFileSafe(path.join(resolved, 'vodka-version.txt')) ||
      isFileSafe(path.join(parent, 'BUILD.txt')) ||
      isFileSafe(path.join(parent, 'options.ini'))
    ) {
      return parent;
    }
  }

  const nestedLarp = path.join(resolved, 'Larp');
  if (
    isFileSafe(path.join(nestedLarp, 'bin', 'vodka.exe')) ||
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
  const runtime = resolveRuntimeExe(resolvedLarpDir);
  const larpExePath = runtime.exePath;
  const hasLarpExe = runtime.exists;
  const runtimeKind = runtime.runtimeKind;
  const runtimeExeName = runtime.exeName;
  const hasVodkaExe = Boolean(resolvedLarpDir && isFileSafe(path.join(resolvedLarpDir, 'bin', 'vodka.exe')));
  const vodkaVersionPath = resolvedLarpDir ? path.join(resolvedLarpDir, 'bin', 'vodka-version.txt') : '';
  const buildTxtPath = resolvedLarpDir ? path.join(resolvedLarpDir, 'BUILD.txt') : '';

  const hasBuildTxt = Boolean(buildTxtPath && isFileSafe(buildTxtPath));
  const rawVodkaVer = vodkaVersionPath && isFileSafe(vodkaVersionPath) ? readFirstLine(vodkaVersionPath) : '';
  const rawBuildLine = hasBuildTxt ? readFirstLine(buildTxtPath) : '';

  let shortVersion = '';
  let buildVersionLine = rawBuildLine;
  if (hasVodkaExe && rawVodkaVer) {
    const cleanVer = rawVodkaVer.replace(/^v/i, '');
    shortVersion = `v${cleanVer}`;
    buildVersionLine = `VODKA v${cleanVer} - Windows x64`;
  } else {
    shortVersion = extractShortVersion(rawBuildLine);
  }
  const detectedVendor = hasVodkaExe ? 'nvidia' : detectVendorFromBuildLine(buildVersionLine);
  const gameDirFromTxt = readLarpGameDirTxt(resolvedLarpDir);

  const resolvedGameExe = executablePath ? path.resolve(executablePath) : '';
  const hasGameExe = Boolean(resolvedGameExe && isFileSafe(resolvedGameExe));
  const gameExeName = resolvedGameExe ? path.basename(resolvedGameExe) : '';
  const isScarlettMaster = gameExeName.toLowerCase() === 'game_scarlett_master.exe';

  const hasDlss = Boolean(resolvedLarpDir && isDirSafe(path.join(resolvedLarpDir, 'bin', 'dlss')));
  const hasFsr = Boolean(resolvedLarpDir && isDirSafe(path.join(resolvedLarpDir, 'bin', 'fsr')));
  const hasXess = Boolean(resolvedLarpDir && isDirSafe(path.join(resolvedLarpDir, 'bin', 'xess')));
  const hasStreamline = Boolean(resolvedLarpDir && isDirSafe(path.join(resolvedLarpDir, 'bin', 'streamline')));
  const hasMfg = Boolean(resolvedLarpDir && isDirSafe(path.join(resolvedLarpDir, 'bin', 'mfg')));
  const hasBindingsIni = Boolean(resolvedLarpDir && isFileSafe(path.join(resolvedLarpDir, 'bin', 'bindings.ini')));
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
    hasVodkaExe,
    runtimeKind,
    runtimeExeName,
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
    hasXess,
    hasStreamline,
    hasMfg,
    hasBindingsIni,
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
  if (!resolveRuntimeExe(resolvedLarpDir).exists) {
    return;
  }

  fs.mkdirSync(path.join(resolvedLarpDir, 'cache'), { recursive: true });
  fs.mkdirSync(path.join(resolvedLarpDir, 'data'), { recursive: true });
  fs.mkdirSync(path.join(resolvedLarpDir, 'logs'), { recursive: true });

  if (config?.executablePath) {
    const gameDir = path.dirname(path.resolve(config.executablePath));
    fs.writeFileSync(path.join(resolvedLarpDir, 'game-dir.txt'), `${gameDir}\r\n`, 'utf8');
  }

  const frameRate = ['20', '30', '40', '60'].includes(String(config?.larpFrameRate))
    ? String(config.larpFrameRate)
    : '60';
  const rawBudget = String(config?.larpStreamBudget || 'default').trim().toLowerCase();
  const streamBudget = /^[1-9][0-9]{0,6}$/.test(rawBudget) ? rawBudget : 'default';

  const optionsContent = [
    '; Managed by BPAG Launcher (VODKA Runtime)',
    '; Frame-rate cap: 20, 30, 40, or 60',
    `frame_rate = ${frameRate}`,
    '; Stream budget in MB (default or a positive integer such as 2000)',
    `stream_budget = ${streamBudget}`,
    ''
  ].join('\r\n');

  fs.writeFileSync(path.join(resolvedLarpDir, 'options.ini'), optionsContent, 'utf8');
  ensureControlsIni(resolvedLarpDir);

  const envBridgeLines = [
    '# Managed by BPAG Launcher - passed to bin\\vodka.exe at launch',
    `LARP_FRAME_RATE=${frameRate}`,
    `LARP_STREAM_BUDGET=${streamBudget}`
  ];
  const optionalPairs = [
    ['LARP_DISPLAY_MODE', config?.larpDisplayMode],
    ['LARP_RESOLUTION', config?.larpResolution],
    ['LARP_UPSCALER', config?.larpUpscaler],
    ['LARP_UPSCALER_SCALE', config?.larpUpscalerScale],
    ['LARP_DLSS_PRESET', config?.vodkaDlssPreset],
    ['LARP_SHARPENING', config?.larpSharpening],
    ['LARP_FRAME_GENERATION', config?.larpFrameGen],
    ['LARP_FRAME_GENERATOR', config?.vodkaFrameGenerator],
    ['LARP_REFLEX', config?.vodkaReflex],
    ['LARP_RR', config?.vodkaRayReconstruction],
    ['LARP_TEXTURE_DETAIL', config?.vodkaTextureDetail],
    ['LARP_DRAW_SCALE', config?.vodkaDrawScale],
    ['LARP_CROWD_DENSITY', config?.vodkaCrowdDensity],
    ['LARP_TRAFFIC_DENSITY', config?.vodkaTrafficDensity],
    ['LARP_SUBRENDER_WORKERS', config?.vodkaSubrenderWorkers],
    ['LARP_MIP_BIAS', config?.vodkaMipBias]
  ];
  for (const [key, val] of optionalPairs) {
    if (val && val !== 'auto') {
      envBridgeLines.push(`${key}=${val}`);
    }
  }
  if (config?.larpPerfOverlay) envBridgeLines.push('LARP_PERF_OVERLAY=1');
  if (config?.vodkaUltrawide) envBridgeLines.push('LARP_ULTRAWIDE=1');
  if (config?.vodkaAllowTearing === false) envBridgeLines.push('LARP_NO_TEARING=1');
  if (config?.vodkaVsync) envBridgeLines.push('LARP_VSYNC=1');
  if (config?.vodkaLazyPipelines) envBridgeLines.push('LARP_LAZY_PIPELINES=1');
  if (config?.vodkaWeatherFix) envBridgeLines.push('LARP_WEATHER_FIX=1');
  if (config?.vodkaDisableDof) envBridgeLines.push('LARP_DEPTH_OF_FIELD=off');
  if (config?.vodkaUnlockPacks) envBridgeLines.push('LARP_OWNED=9PN4LLBR8RCH,9PLVSSH8849X');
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

function findVodkaSourceRoot(extractDir) {
  const candidates = [
    extractDir,
    path.join(extractDir, 'bin'),
    path.join(extractDir, 'Larp', 'bin')
  ];
  for (const c of candidates) {
    if (isFileSafe(path.join(c, 'vodka.exe'))) return c;
  }
  try {
    const entries = fs.readdirSync(extractDir, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const sub = path.join(extractDir, entry.name);
      if (isFileSafe(path.join(sub, 'vodka.exe'))) return sub;
      if (isFileSafe(path.join(sub, 'bin', 'vodka.exe'))) return path.join(sub, 'bin');
    }
  } catch {
    // Ignore unreadable dirs
  }
  return '';
}

function applyVodkaReleaseDir(vodkaSrcRoot, targetLarpDir, { tagName = '', zipName = '' } = {}) {
  const targetBinDir = path.join(targetLarpDir, 'bin');
  fs.mkdirSync(targetBinDir, { recursive: true });
  fs.mkdirSync(path.join(targetLarpDir, 'data'), { recursive: true });
  fs.mkdirSync(path.join(targetLarpDir, 'cache'), { recursive: true });
  fs.mkdirSync(path.join(targetLarpDir, 'logs'), { recursive: true });

  // Copy allowed top-level Vodka runtime files (skip vodka-launcher.exe; never touch dlss/fsr/xess/mods/menyooStuff)
  const allowedFiles = ['vodka.exe', 'LICENSE', 'README.md', 'CHANGELOG.md'];
  for (const fname of allowedFiles) {
    const src = path.join(vodkaSrcRoot, fname);
    if (isFileSafe(src)) {
      fs.copyFileSync(src, path.join(targetBinDir, fname));
    }
  }

  // Prune retired shader-replace files when the new Vodka archive ships shader-replace/
  const srcShaderReplace = path.join(vodkaSrcRoot, 'shader-replace');
  const dstShaderReplace = path.join(targetBinDir, 'shader-replace');
  if (isDirSafe(srcShaderReplace)) {
    fs.rmSync(dstShaderReplace, { recursive: true, force: true });
    copyTree(srcShaderReplace, dstShaderReplace);
  }

  for (const sub of ['scripts', 'licenses']) {
    const srcSub = path.join(vodkaSrcRoot, sub);
    if (isDirSafe(srcSub)) {
      copyTree(srcSub, path.join(targetBinDir, sub));
    }
  }

  // Clean up legacy larp.exe if switching to Vodka so runtimeKind is unambiguous
  const legacyLarpExe = path.join(targetBinDir, 'larp.exe');
  if (isFileSafe(legacyLarpExe) && isFileSafe(path.join(targetBinDir, 'vodka.exe'))) {
    fs.rmSync(legacyLarpExe, { force: true });
  }

  const versionMatch = String(tagName || '').match(/(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)/)
    || String(zipName || '').match(/(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)/);
  if (versionMatch?.[1]) {
    const cleanVer = versionMatch[1];
    fs.writeFileSync(path.join(targetBinDir, 'vodka-version.txt'), `${cleanVer}\n`, 'utf8');
    fs.writeFileSync(
      path.join(targetLarpDir, 'BUILD.txt'),
      `VODKA v${cleanVer} - Windows x64 (Built-in Runtime)\r\nOfficial VODKA builds: https://github.com/skuza-oss/vodka/releases\r\n`,
      'utf8'
    );
  }
}

function importLarpZip(zipPath, targetLarpDir, options = {}) {
  const { packageType = 'auto', tagName = '' } = options;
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
          const vodkaSrcRoot = findVodkaSourceRoot(tempExtractDir);
          if (vodkaSrcRoot) {
            applyVodkaReleaseDir(vodkaSrcRoot, resolvedTarget, {
              tagName,
              zipName: path.basename(resolvedZip)
            });
            resolve(inspectLarpRuntime(resolvedTarget));
            return;
          }

          const candidateNested = path.join(tempExtractDir, 'Larp');
          const sourceRoot = isFileSafe(path.join(candidateNested, 'bin', 'larp.exe'))
            ? candidateNested
            : tempExtractDir;

          if (!isFileSafe(path.join(sourceRoot, 'bin', 'larp.exe'))) {
            throw new Error('ไม่พบไฟล์ vodka.exe หรือ Larp\\bin\\larp.exe ภายในไฟล์ ZIP ที่เลือก');
          }

          const targetAlreadyHasLarp = isFileSafe(path.join(resolvedTarget, 'bin', 'larp.exe'));
          const isFullZip = packageType === 'full' || /full/i.test(path.basename(resolvedZip));

          // Preserve user-installed bin\mods (e.g. ThaiHost.dll) and bin\menyooStuff across FULL bin/ refreshes
          const preservedBinSubdirs = ['mods', 'menyooStuff'];
          const preservedBackupRoot = path.join(tempExtractDir, '__bpag_preserved_bin');
          const backedUpSubdirs = [];

          // For a FULL install over an existing Larp dir, clean old bin/ to avoid mixing NVIDIA/AMD/Intel Arc DLLs
          if (targetAlreadyHasLarp && isFullZip) {
            const targetBinDir = path.join(resolvedTarget, 'bin');
            for (const sub of preservedBinSubdirs) {
              const srcSub = path.join(targetBinDir, sub);
              if (isDirSafe(srcSub)) {
                copyTree(srcSub, path.join(preservedBackupRoot, sub));
                backedUpSubdirs.push(sub);
              }
            }
            fs.rmSync(targetBinDir, { recursive: true, force: true });
          }

          const preserveIfTargetExists = targetAlreadyHasLarp
            ? new Set(['data', 'cache', 'logs', 'game-dir.txt', 'controls.ini', 'options.ini', 'mods', 'mfg'])
            : new Set();

          copyTree(sourceRoot, resolvedTarget, preserveIfTargetExists);

          if (backedUpSubdirs.length > 0) {
            const targetBinDir = path.join(resolvedTarget, 'bin');
            for (const sub of backedUpSubdirs) {
              copyTree(path.join(preservedBackupRoot, sub), path.join(targetBinDir, sub));
            }
          }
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

  if (isDirectSaveDir && !resolveRuntimeExe(sourceLarp).exists) {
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

  const hasLarpMarkers = resolveRuntimeExe(sourceLarp).exists ||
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

  for (const binSub of ['mods', 'menyooStuff']) {
    const src = path.join(sourceLarp, 'bin', binSub);
    if (isDirSafe(src)) {
      copyTree(src, path.join(targetLarp, 'bin', binSub));
      copiedItems.push(`bin\\${binSub}\\`);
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
  const isVodka = path.basename(String(larpExePath || '')).toLowerCase() === 'vodka.exe';
  const invokeLine = isVodka
    ? `$out = & ${safeExe} 'nvprofile' 2>&1 | Out-String`
    : `$out = & ${safeExe} 'nv-profile' '--mb' ${psSingleQuote(String(mb))} 2>&1 | Out-String`;
  const exitLine = isVodka
    ? 'if ($LASTEXITCODE -eq 3) { exit 0 } else { exit $LASTEXITCODE }'
    : 'exit $LASTEXITCODE';
  return [
    "$ErrorActionPreference = 'Continue'",
    `Set-Location -LiteralPath ${safeDir}`,
    invokeLine,
    `[System.IO.File]::WriteAllText(${safeLog}, $out, [System.Text.Encoding]::UTF8)`,
    exitLine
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
  const runtime = resolveRuntimeExe(resolvedLarpDir);
  if (!larpDir || !runtime.exists) {
    return Promise.resolve({ ok: false, error: 'ไม่พบไฟล์ bin\\vodka.exe หรือ bin\\larp.exe' });
  }

  const isVodka = runtime.runtimeKind === 'vodka';
  const cliArgs = isVodka ? ['nvprofile'] : ['nv-profile', '--mb', String(mb)];

  return new Promise((resolve) => {
    execFn(runtime.exePath, cliArgs, { cwd: resolvedLarpDir, windowsHide: true }, async (err, stdout, stderr) => {
      const output = [stdout, stderr].filter(Boolean).join('\n').trim();
      // Vodka nvprofile exit code 3 = already configured / nothing to do
      if (!err || (isVodka && Number(err.code) === 3)) {
        resolve({ ok: true, elevated: false, output: output || (isVodka ? 'ตั้งค่าโปรไฟล์ NVIDIA Shader Heap เรียบร้อยแล้ว' : '') });
        return;
      }

      const rawError = output || err.message || '';
      // Vodka nvprofile exit code 2 = needs administrator rights
      if ((isVodka && Number(err.code) === 2) || needsNvProfileElevation(rawError)) {
        const elevatedRes = await elevatedRunner(runtime.exePath, resolvedLarpDir, mb);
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
  resolveRuntimeExe,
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
