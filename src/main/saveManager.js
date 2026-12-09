const fs = require('fs');
const path = require('path');

const TITLE_ID = '7952987A';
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
  const totalSaveFiles = savesFileCount + storageFileCount;

  return {
    titleDir,
    savesDir,
    storageDir,
    hasSavesDir,
    hasStorageDir,
    hasSettingsIni: isFileSafe(settingsIni),
    savesFileCount,
    storageFileCount,
    totalSaveFiles,
    hasSaves: savesFileCount > 0,
    validSaveContainer: savesFileCount > 0 && (hasStorageDir || storageFileCount > 0),
    latestMtimeMs: Math.max(getLatestMtimeMs(savesDir), getLatestMtimeMs(storageDir))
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

function copySaveContainer(srcRoot, destRoot) {
  const srcTitle = resolveTitleDir(srcRoot);
  const destTitle = resolveTitleDir(destRoot);

  fs.mkdirSync(destTitle, { recursive: true });
  for (const sub of ['saves', 'storage']) {
    const srcSub = path.join(srcTitle, sub);
    if (isDirSafe(srcSub)) {
      copyTree(srcSub, path.join(destTitle, sub));
    } else {
      fs.mkdirSync(path.join(destTitle, sub), { recursive: true });
    }
  }
  fs.mkdirSync(path.join(destTitle, 'temp'), { recursive: true });

  const srcSettings = path.join(srcTitle, 'settings.ini');
  if (isFileSafe(srcSettings)) {
    fs.copyFileSync(srcSettings, path.join(destTitle, 'settings.ini'));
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

function preparePersistentSaves({
  vaultDataDir,
  larpDir = '',
  backupDir = '',
  localAppData = process.env.LOCALAPPDATA || ''
}) {
  const larpDataDir = larpDir ? path.join(path.resolve(larpDir), 'data') : '';
  let activeDataDir = vaultDataDir ? path.resolve(vaultDataDir) : larpDataDir;
  let writable = testDirWritable(path.join(activeDataDir, TITLE_ID));

  if (!writable && larpDataDir && larpDataDir.toLowerCase() !== activeDataDir.toLowerCase()) {
    const fallbackWritable = testDirWritable(path.join(larpDataDir, TITLE_ID));
    if (fallbackWritable) {
      activeDataDir = larpDataDir;
      writable = true;
    }
  }

  ensureSaveLayout(activeDataDir);
  if (larpDataDir) {
    ensureSaveLayout(larpDataDir);
  }

  let currentInfo = inspectTitleSaveDir(activeDataDir);
  let importedFrom = '';

  if (!currentInfo.hasSaves) {
    const sources = findLegacySaveSources({ larpDir, localAppData });
    for (const srcRoot of sources) {
      if (srcRoot.toLowerCase() === activeDataDir.toLowerCase()) continue;
      const srcInfo = inspectTitleSaveDir(srcRoot);
      if (srcInfo.validSaveContainer) {
        currentInfo = copySaveContainer(srcRoot, activeDataDir);
        importedFrom = srcInfo.titleDir;
        break;
      }
    }
  } else if (larpDataDir && larpDataDir.toLowerCase() !== activeDataDir.toLowerCase()) {
    const larpInfo = inspectTitleSaveDir(larpDataDir);
    if (larpInfo.validSaveContainer && larpInfo.latestMtimeMs > currentInfo.latestMtimeMs + 2000) {
      currentInfo = copySaveContainer(larpDataDir, activeDataDir);
      importedFrom = larpInfo.titleDir;
    }
  }

  let backedUp = false;
  if (backupDir && currentInfo.hasSaves) {
    try {
      copySaveContainer(activeDataDir, path.join(path.resolve(backupDir), 'latest'));
      backedUp = true;
    } catch {
      backedUp = false;
    }
  }

  // Mirror active vault saves into <larpDir>\data so tools / "Open data\" always match
  if (larpDataDir && larpDataDir.toLowerCase() !== activeDataDir.toLowerCase() && currentInfo.hasSaves) {
    try {
      copySaveContainer(activeDataDir, larpDataDir);
    } catch {
      // Non-fatal if larpDir\data cannot mirror
    }
  }

  return {
    activeDataDir,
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

function syncSavesAfterExit({ activeDataDir, larpDir = '', backupDir = '', playLogPath = '' }) {
  const info = inspectTitleSaveDir(activeDataDir);
  const larpDataDir = larpDir ? path.join(path.resolve(larpDir), 'data') : '';

  if (larpDataDir && larpDataDir.toLowerCase() !== path.resolve(activeDataDir).toLowerCase() && info.hasSaves) {
    try {
      copySaveContainer(activeDataDir, larpDataDir);
    } catch {
      // Ignore mirror write errors
    }
  }

  if (backupDir && info.hasSaves) {
    try {
      copySaveContainer(activeDataDir, path.join(path.resolve(backupDir), 'latest'));
    } catch {
      // Ignore backup write errors
    }
  }

  return {
    ...info,
    saveErrors: detectSaveErrorsInLog(playLogPath)
  };
}

module.exports = {
  TITLE_ID,
  countFilesRecursive,
  resolveTitleDir,
  inspectTitleSaveDir,
  copySaveContainer,
  findLegacySaveSources,
  preparePersistentSaves,
  detectSaveErrorsInLog,
  syncSavesAfterExit
};
