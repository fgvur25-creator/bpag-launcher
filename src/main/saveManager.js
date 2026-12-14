const fs = require('fs');
const path = require('path');

const TITLE_ID = '7952987A';
const TITLE_GUID_REGEX = /^(?:0+-)*7952987a$/i;
const GAME_SAVE_DIR_NAME = 'BPAG-Saves';
const SAVE_SUBDIRS = ['saves', 'storage', 'temp'];

function isDirSafe(dirPath) {
  try {
    return Boolean(dirPath) && fs.statSync(dirPath).isDirectory();
  } catch {
    return false;
  }
}

function isFileSafe(filePath) {
  try {
    return Boolean(filePath) && fs.statSync(filePath).isFile();
  } catch {
    return false;
  }
}

function countFilesRecursive(dirPath) {
  if (!isDirSafe(dirPath)) return 0;
  let total = 0;
  try {
    const entries = fs.readdirSync(dirPath, { withFileTypes: true });
    for (const entry of entries) {
      const fullPath = path.join(dirPath, entry.name);
      if (entry.isDirectory()) {
        total += countFilesRecursive(fullPath);
      } else if (entry.isFile()) {
        total += 1;
      }
    }
  } catch {
    return total;
  }
  return total;
}

function getLatestMtimeMs(dirPath) {
  if (!isDirSafe(dirPath)) return 0;
  let latest = 0;
  try {
    const entries = fs.readdirSync(dirPath, { withFileTypes: true });
    for (const entry of entries) {
      const fullPath = path.join(dirPath, entry.name);
      if (entry.isDirectory()) {
        const subLatest = getLatestMtimeMs(fullPath);
        if (subLatest > latest) latest = subLatest;
      } else if (entry.isFile()) {
        const st = fs.statSync(fullPath);
        if (st.mtimeMs > latest) latest = st.mtimeMs;
      }
    }
  } catch {
    return latest;
  }
  return latest;
}

function isTitleFolderName(name = '') {
  return TITLE_GUID_REGEX.test(String(name || '').trim());
}

function isXGameSaveContainerDir(dirPath) {
  if (!isDirSafe(dirPath)) return false;
  if (isFileSafe(path.join(dirPath, 'manifest'))) return true;

  try {
    const entries = fs.readdirSync(dirPath, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      if (/^v\d+$/i.test(entry.name)) {
        const verDir = path.join(dirPath, entry.name);
        if (
          isFileSafe(path.join(verDir, 'manifest')) ||
          isFileSafe(path.join(verDir, '0')) ||
          isFileSafe(path.join(verDir, '1'))
        ) {
          return true;
        }
      }
    }
    const base = path.basename(dirPath);
    if (/^(?:Player|SARC\d+|SettingsProfileSettings)~[0-9a-f]+$/i.test(base) && countFilesRecursive(dirPath) > 0) {
      return true;
    }
  } catch {
    return false;
  }
  return false;
}

function isRawSavesContainerRoot(dirPath) {
  if (!isDirSafe(dirPath)) return false;
  if (
    isFileSafe(path.join(dirPath, 'bin', 'larp.exe')) ||
    isDirSafe(path.join(dirPath, 'saves')) ||
    isDirSafe(path.join(dirPath, 'storage')) ||
    isDirSafe(path.join(dirPath, TITLE_ID))
  ) {
    return false;
  }

  try {
    const entries = fs.readdirSync(dirPath, { withFileTypes: true });
    return entries.some((entry) => entry.isDirectory() && isXGameSaveContainerDir(path.join(dirPath, entry.name)));
  } catch {
    return false;
  }
}

function findRawSavesContainerRoot(rootPath, maxDepth = 2) {
  if (!rootPath || !isDirSafe(rootPath)) return '';
  const resolved = path.resolve(rootPath);
  if (isRawSavesContainerRoot(resolved)) return resolved;
  if (maxDepth <= 0) return '';

  try {
    const entries = fs.readdirSync(resolved, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const lower = entry.name.toLowerCase();
      if (['bin', 'cache', 'logs', 'mods', 'mfg', 'node_modules', '.git'].includes(lower)) continue;
      const found = findRawSavesContainerRoot(path.join(resolved, entry.name), maxDepth - 1);
      if (found) return found;
    }
  } catch {
    return '';
  }
  return '';
}

function resolveTitleDir(rootPath) {
  if (!rootPath) return '';
  const resolved = path.resolve(rootPath);
  if (path.basename(resolved).toUpperCase() === TITLE_ID) {
    return resolved;
  }
  if (isDirSafe(path.join(resolved, 'saves')) || isDirSafe(path.join(resolved, 'storage'))) {
    return resolved;
  }
  return path.join(resolved, TITLE_ID);
}

function inspectTitleSaveDir(rootPath) {
  const titleDir = resolveTitleDir(rootPath);
  const savesDir = titleDir ? path.join(titleDir, 'saves') : '';
  const storageDir = titleDir ? path.join(titleDir, 'storage') : '';
  const settingsIni = titleDir ? path.join(titleDir, 'settings.ini') : '';

  const hasSavesDir = isDirSafe(savesDir);
  const hasStorageDir = isDirSafe(storageDir);
  const savesFileCount = countFilesRecursive(savesDir);
  const storageFileCount = countFilesRecursive(storageDir);
  const rawSavesDir = (!hasSavesDir && !hasStorageDir) ? findRawSavesContainerRoot(rootPath, 2) : '';
  const rawSavesFileCount = rawSavesDir ? countFilesRecursive(rawSavesDir) : 0;
  const totalSaveFiles = savesFileCount + storageFileCount + rawSavesFileCount;

  return {
    titleDir,
    savesDir,
    storageDir,
    rawSavesDir,
    rawSavesFileCount,
    hasSavesDir,
    hasStorageDir,
    hasSettingsIni: isFileSafe(settingsIni),
    savesFileCount,
    storageFileCount,
    totalSaveFiles,
    hasSaves: savesFileCount > 0 || rawSavesFileCount > 0,
    validSaveContainer: (savesFileCount > 0 && (hasStorageDir || storageFileCount > 0)) || rawSavesFileCount > 0,
    latestMtimeMs: Math.max(
      getLatestMtimeMs(savesDir),
      getLatestMtimeMs(storageDir),
      getLatestMtimeMs(rawSavesDir)
    )
  };
}

function copyTree(srcDir, destDir) {
  fs.mkdirSync(destDir, { recursive: true });
  const entries = fs.readdirSync(srcDir, { withFileTypes: true });
  for (const entry of entries) {
    const srcPath = path.join(srcDir, entry.name);
    const destPath = path.join(destDir, entry.name);
    if (entry.isDirectory()) {
      copyTree(srcPath, destPath);
    } else if (entry.isFile()) {
      fs.copyFileSync(srcPath, destPath);
    }
  }
}

function copySaveContainer(srcRoot, destRoot, options = {}) {
  const { replaceSaves = false } = options;
  const srcResolved = path.resolve(srcRoot);
  const srcTitle = resolveTitleDir(srcResolved);
  const destTitle = resolveTitleDir(destRoot);
  const destSaves = path.join(destTitle, 'saves');

  fs.mkdirSync(destTitle, { recursive: true });

  const rawSavesDir = (!isDirSafe(path.join(srcTitle, 'saves')) && !isDirSafe(path.join(srcTitle, 'storage')))
    ? findRawSavesContainerRoot(srcResolved, 2)
    : '';

  if (rawSavesDir) {
    if (path.resolve(rawSavesDir).toLowerCase() !== path.resolve(destSaves).toLowerCase()) {
      if (replaceSaves && countFilesRecursive(rawSavesDir) > 0 && isDirSafe(destSaves)) {
        fs.rmSync(destSaves, { recursive: true, force: true });
      }
      copyTree(rawSavesDir, destSaves);
    }
    fs.mkdirSync(path.join(destTitle, 'storage'), { recursive: true });
    fs.mkdirSync(path.join(destTitle, 'temp'), { recursive: true });
    return inspectTitleSaveDir(destTitle);
  }

  for (const sub of ['saves', 'storage']) {
    const srcSub = path.join(srcTitle, sub);
    const destSub = path.join(destTitle, sub);
    if (isDirSafe(srcSub)) {
      if (path.resolve(srcSub).toLowerCase() !== path.resolve(destSub).toLowerCase()) {
        if (replaceSaves && sub === 'saves' && countFilesRecursive(srcSub) > 0 && isDirSafe(destSub)) {
          fs.rmSync(destSub, { recursive: true, force: true });
        }
        copyTree(srcSub, destSub);
      }
    } else {
      fs.mkdirSync(destSub, { recursive: true });
    }
  }
  fs.mkdirSync(path.join(destTitle, 'temp'), { recursive: true });

  const srcSettings = path.join(srcTitle, 'settings.ini');
  const destSettings = path.join(destTitle, 'settings.ini');
  if (isFileSafe(srcSettings) && path.resolve(srcSettings).toLowerCase() !== path.resolve(destSettings).toLowerCase()) {
    fs.copyFileSync(srcSettings, destSettings);
  }

  return inspectTitleSaveDir(destTitle);
}

function testDirWritable(dirPath) {
  try {
    fs.mkdirSync(dirPath, { recursive: true });
    const probe = path.join(dirPath, `.bpag-write-probe-${process.pid}.tmp`);
    fs.writeFileSync(probe, 'ok', 'utf8');
    fs.rmSync(probe, { force: true });
    return true;
  } catch {
    return false;
  }
}

function ensureSaveLayout(dataRoot) {
  const titleDir = resolveTitleDir(dataRoot);
  for (const sub of SAVE_SUBDIRS) {
    fs.mkdirSync(path.join(titleDir, sub), { recursive: true });
  }
  return titleDir;
}

function resolveGameDir(executablePath = '') {
  if (!executablePath) return '';
  const resolvedExe = path.resolve(String(executablePath));
  if (path.basename(resolvedExe).toLowerCase() === 'larp.exe') return '';
  const parentDir = path.dirname(resolvedExe);
  return isDirSafe(parentDir) ? parentDir : '';
}

function resolveGameSaveDataDir({ gameDir = '', executablePath = '' } = {}) {
  const effectiveGameDir = gameDir && isDirSafe(gameDir)
    ? path.resolve(String(gameDir))
    : resolveGameDir(executablePath);
  if (!effectiveGameDir) return '';
  return path.join(effectiveGameDir, GAME_SAVE_DIR_NAME);
}

function findLegacySaveSources({ larpDir = '', localAppData = process.env.LOCALAPPDATA || '' } = {}) {
  const candidates = [];
  if (larpDir) {
    candidates.push(path.join(path.resolve(larpDir), 'data'));
  }
  if (localAppData) {
    candidates.push(
      path.join(localAppData, 'larp', 'data'),
      path.join(localAppData, 'darner', 'data'),
      path.join(localAppData, 'victory', 'data'),
      path.join(localAppData, 'VIctory', 'luz', 'data')
    );
  }
  return [...new Set(candidates.map((p) => path.resolve(p)))];
}

function pickNewestSaveSource(rootDirs = []) {
  const inspected = [];
  const seen = new Set();

  for (const dir of rootDirs) {
    if (!dir) continue;
    const resolved = path.resolve(dir);
    const key = resolved.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);

    const info = inspectTitleSaveDir(resolved);
    if (info.hasSaves) {
      inspected.push({ rootDir: resolved, info });
    }
  }

  if (inspected.length === 0) return null;

  const validPool = inspected.filter((item) => item.info.validSaveContainer);
  const pool = validPool.length > 0 ? validPool : inspected;

  pool.sort((a, b) => b.info.latestMtimeMs - a.info.latestMtimeMs);
  return pool[0];
}

function mirrorSaveContainer(sourceDataDir, destRoots = [], options = {}) {
  if (!sourceDataDir) return [];
  const sourceResolved = path.resolve(sourceDataDir);
  const sourceKey = sourceResolved.toLowerCase();
  const seen = new Set([sourceKey]);
  const synced = [];

  for (const rawDest of destRoots) {
    if (!rawDest) continue;
    const destResolved = path.resolve(rawDest);
    const destKey = destResolved.toLowerCase();
    if (seen.has(destKey)) continue;
    seen.add(destKey);

    try {
      copySaveContainer(sourceResolved, destResolved, options);
      synced.push(destResolved);
    } catch {
      // Non-fatal if a secondary mirror target is unavailable or read-only
    }
  }

  return synced;
}

function importSaveSourceToAllLocations(srcPath, {
  vaultDataDir = '',
  gameDir = '',
  executablePath = '',
  larpDir = '',
  backupDir = ''
} = {}) {
  const vaultRoot = vaultDataDir ? path.resolve(vaultDataDir) : '';
  const gameSaveDataDir = resolveGameSaveDataDir({ gameDir, executablePath });
  const larpDataDir = larpDir ? path.join(path.resolve(larpDir), 'data') : '';
  const backupLatestDir = backupDir ? path.join(path.resolve(backupDir), 'latest') : '';

  const gameWritable = gameSaveDataDir ? testDirWritable(path.join(gameSaveDataDir, TITLE_ID)) : false;
  const vaultWritable = vaultRoot ? testDirWritable(path.join(vaultRoot, TITLE_ID)) : false;
  const larpWritable = larpDataDir ? testDirWritable(path.join(larpDataDir, TITLE_ID)) : false;

  const activeDataDir = (gameSaveDataDir && gameWritable)
    ? gameSaveDataDir
    : (vaultRoot && vaultWritable ? vaultRoot : (larpWritable ? larpDataDir : (vaultRoot || gameSaveDataDir || larpDataDir)));

  let preImportBackupDir = '';
  const existingSource = pickNewestSaveSource([activeDataDir, vaultRoot, gameSaveDataDir, larpDataDir]);
  if (existingSource && backupDir) {
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    preImportBackupDir = path.join(path.resolve(backupDir), `before-import-${stamp}`);
    try {
      copySaveContainer(existingSource.rootDir, preImportBackupDir);
    } catch {
      preImportBackupDir = '';
    }
  }

  const importedInfo = copySaveContainer(srcPath, activeDataDir, { replaceSaves: true });
  const mirroredTargets = mirrorSaveContainer(
    activeDataDir,
    [vaultRoot, gameSaveDataDir, backupLatestDir, larpDataDir],
    { replaceSaves: true }
  );

  return {
    activeDataDir,
    gameSaveDataDir,
    vaultDataDir: vaultRoot,
    larpDataDir,
    backupLatestDir,
    preImportBackupDir,
    mirroredTargets,
    savesFileCount: importedInfo.savesFileCount,
    storageFileCount: importedInfo.storageFileCount
  };
}

function preparePersistentSaves({
  vaultDataDir,
  gameDir = '',
  executablePath = '',
  larpDir = '',
  backupDir = '',
  localAppData = process.env.LOCALAPPDATA || ''
}) {
  const vaultRoot = vaultDataDir ? path.resolve(vaultDataDir) : '';
  const gameSaveDataDir = resolveGameSaveDataDir({ gameDir, executablePath });
  const larpDataDir = larpDir ? path.join(path.resolve(larpDir), 'data') : '';

  const gameWritable = gameSaveDataDir ? testDirWritable(path.join(gameSaveDataDir, TITLE_ID)) : false;
  const vaultWritable = vaultRoot ? testDirWritable(path.join(vaultRoot, TITLE_ID)) : false;

  let activeDataDir = '';
  let writable = false;

  if (gameSaveDataDir && gameWritable) {
    activeDataDir = gameSaveDataDir;
    writable = true;
  } else if (vaultRoot && vaultWritable) {
    activeDataDir = vaultRoot;
    writable = true;
  } else if (larpDataDir) {
    activeDataDir = larpDataDir;
    writable = testDirWritable(path.join(larpDataDir, TITLE_ID));
  } else {
    activeDataDir = vaultRoot || gameSaveDataDir;
    writable = activeDataDir ? testDirWritable(path.join(activeDataDir, TITLE_ID)) : false;
  }

  if (activeDataDir) ensureSaveLayout(activeDataDir);
  if (vaultRoot && vaultWritable) ensureSaveLayout(vaultRoot);
  if (larpDataDir) {
    try {
      ensureSaveLayout(larpDataDir);
    } catch {
      // Non-fatal if larpDir\data is not writable
    }
  }

  let currentInfo = inspectTitleSaveDir(activeDataDir);
  let importedFrom = '';

  const newestExisting = pickNewestSaveSource([activeDataDir, gameSaveDataDir, vaultRoot, larpDataDir]);
  if (newestExisting) {
    if (newestExisting.rootDir.toLowerCase() !== path.resolve(activeDataDir).toLowerCase()) {
      currentInfo = copySaveContainer(newestExisting.rootDir, activeDataDir);
      importedFrom = newestExisting.info.titleDir;
    } else {
      currentInfo = newestExisting.info;
    }
  } else {
    const sources = findLegacySaveSources({ larpDir, localAppData });
    for (const srcRoot of sources) {
      if (srcRoot.toLowerCase() === path.resolve(activeDataDir).toLowerCase()) continue;
      const srcInfo = inspectTitleSaveDir(srcRoot);
      if (srcInfo.validSaveContainer) {
        currentInfo = copySaveContainer(srcRoot, activeDataDir);
        importedFrom = srcInfo.titleDir;
        break;
      }
    }
  }

  const backupLatestDir = backupDir ? path.join(path.resolve(backupDir), 'latest') : '';
  let backedUp = false;
  if (currentInfo.hasSaves) {
    const synced = mirrorSaveContainer(activeDataDir, [
      vaultWritable ? vaultRoot : '',
      gameSaveDataDir && gameWritable ? gameSaveDataDir : '',
      backupLatestDir,
      larpDataDir
    ]);
    backedUp = synced.some((p) => p.toLowerCase() === backupLatestDir.toLowerCase() || p.toLowerCase() === vaultRoot.toLowerCase());
  }

  return {
    activeDataDir,
    gameSaveDataDir,
    vaultDataDir: vaultRoot,
    titleDir: currentInfo.titleDir,
    writable,
    importedFrom,
    backedUp,
    savesFileCount: currentInfo.savesFileCount,
    storageFileCount: currentInfo.storageFileCount
  };
}

function detectSaveErrorsInLog(playLogPath) {
  if (!isFileSafe(playLogPath)) return [];
  try {
    const text = fs.readFileSync(playLogPath, 'utf8');
    const lines = text.split(/\r?\n/);
    return lines
      .filter((line) => /game save:\s*failed|os error 5|sharing violation/i.test(line))
      .slice(-5);
  } catch {
    return [];
  }
}

function syncSavesAfterExit({
  activeDataDir,
  vaultDataDir = '',
  gameDir = '',
  executablePath = '',
  larpDir = '',
  backupDir = '',
  playLogPath = ''
}) {
  const info = inspectTitleSaveDir(activeDataDir);
  const vaultRoot = vaultDataDir ? path.resolve(vaultDataDir) : '';
  const gameSaveDataDir = resolveGameSaveDataDir({ gameDir, executablePath });
  const larpDataDir = larpDir ? path.join(path.resolve(larpDir), 'data') : '';
  const backupLatestDir = backupDir ? path.join(path.resolve(backupDir), 'latest') : '';

  if (info.hasSaves) {
    mirrorSaveContainer(activeDataDir, [vaultRoot, gameSaveDataDir, backupLatestDir, larpDataDir]);
  }

  return {
    ...info,
    gameSaveDataDir,
    vaultDataDir: vaultRoot,
    saveErrors: detectSaveErrorsInLog(playLogPath)
  };
}

module.exports = {
  TITLE_ID,
  GAME_SAVE_DIR_NAME,
  isTitleFolderName,
  isXGameSaveContainerDir,
  findRawSavesContainerRoot,
  countFilesRecursive,
  resolveTitleDir,
  resolveGameDir,
  resolveGameSaveDataDir,
  inspectTitleSaveDir,
  copySaveContainer,
  importSaveSourceToAllLocations,
  findLegacySaveSources,
  preparePersistentSaves,
  detectSaveErrorsInLog,
  syncSavesAfterExit
};
