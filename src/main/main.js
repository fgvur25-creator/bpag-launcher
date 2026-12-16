const fs = require('fs');
const path = require('path');
const os = require('os');
const { spawn, execFile } = require('child_process');
const { app, BrowserWindow, ipcMain, dialog, shell } = require('electron');

const {
  getSystemSpecs,
  loadConfig,
  saveConfig,
  inspectExecutable,
  resolveCoverUrl
} = require('./configStore');
const { buildLaunchSpec } = require('./launchBuilder');
const {
  readLarpGameDirTxt,
  autoDetectGameExe,
  normalizeLarpDir,
  inspectLarpRuntime,
  syncLarpConfigFiles,
  importLarpZip,
  importFromOldLarpFolder,
  runNvProfile
} = require('./larpManager');
const {
  readControlsIni,
  writeControlsIni,
  resetControlsIni
} = require('./controlsIni');
const {
  VENDOR_LABELS,
  checkReleasesAtomUpdate,
  fetchLarpReleasesLive,
  downloadLarpReleaseAsset
} = require('./larpReleaseService');
const { createOrUpdateWindowsShortcuts } = require('./shortcutManager');
const { createDiscordRpcClient } = require('./discordRpc');
const {
  resolveGameSaveDataDir,
  importSaveSourceToAllLocations,
  preparePersistentSaves,
  syncSavesAfterExit
} = require('./saveManager');
const {
  checkForLauncherUpdate,
  downloadAndStageLauncherUpdate,
  launchSelfUpdateApplier
} = require('./launcherUpdateService');
const { version: APP_VERSION } = require('../../package.json');

let discordRpcClient = null;
let persistentSaveDir = '';
let saveBackupDir = '';

let mainWindow = null;
let configFilePath = '';
let defaultInstallDir = '';
let defaultCoverPath = '';
let defaultLarpDir = '';
let currentConfig = null;
let activeGameProcess = null;
let gameStartedAt = null;
let downloadAbortController = null;
let isDownloadingLarp = false;
let latestReleasesData = null;
let activeReleaseSyncPromise = null;

const releaseWatcherState = {
  timer: null,
  followUpTimers: [],
  lastAtomEtag: '',
  lastAtomModified: '',
  lastAtomSignature: '',
  lastApiSyncAt: 0,
  lastCheckedAt: 0,
  knownTags: new Set(),
  knownAssetKeys: new Set(),
  hasBaseline: false
};

const appUpdateState = {
  timer: null,
  initialTimer: null,
  status: {
    state: 'idle',
    updateAvailable: false,
    currentVersion: APP_VERSION,
    latestVersion: APP_VERSION
  },
  installing: false
};

function sendToRenderer(channel, payload) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send(channel, payload);
  }
}

function appendLog(level, message) {
  sendToRenderer('launcher:log', {
    timestamp: new Date().toISOString(),
    level,
    message: String(message)
  });
}

function isProtectedSystemDir(dirPath) {
  if (!dirPath) return false;
  const resolved = path.resolve(dirPath).toLowerCase();
  const winDir = (process.env.WINDIR || 'C:\\Windows').toLowerCase();
  return resolved === winDir || resolved.startsWith(`${winDir}\\`);
}

function resolvePreferredSaveDataDir(cfg = currentConfig) {
  const gameSaveDir = resolveGameSaveDataDir({ executablePath: cfg?.executablePath });
  if (gameSaveDir) {
    return gameSaveDir;
  }
  return persistentSaveDir || (cfg?.larpDir ? path.join(cfg.larpDir, 'data') : '');
}

function getLaunchConfigWithSaves(cfg = currentConfig, activeDataDirOverride = '') {
  const effectiveDataDir = activeDataDirOverride || resolvePreferredSaveDataDir(cfg);
  return {
    ...cfg,
    larpDataDir: effectiveDataDir
  };
}

function syncConfiguredSaveLocations(cfg = currentConfig) {
  if (!cfg || (cfg.enginePreset || 'larp') !== 'larp' || !cfg.larpDir) {
    return null;
  }
  return preparePersistentSaves({
    vaultDataDir: persistentSaveDir,
    executablePath: cfg.executablePath,
    larpDir: cfg.larpDir,
    backupDir: saveBackupDir
  });
}

function buildConfigResponse() {
  const activeSaveDir = resolvePreferredSaveDataDir(currentConfig);
  const larpInfo = inspectLarpRuntime(currentConfig.larpDir, currentConfig.executablePath, activeSaveDir);
  return {
    appVersion: APP_VERSION || app.getVersion(),
    config: currentConfig,
    exeInfo: inspectExecutable(currentConfig.executablePath),
    larpInfo,
    coverUrl: resolveCoverUrl(defaultCoverPath),
    launchPreview: buildLaunchSpec(getLaunchConfigWithSaves(currentConfig), { skipFsCheck: true }).preview
  };
}

function launchConfiguredGame() {
  if (activeGameProcess) {
    return { ok: false, error: 'เกมกำลังทำงานอยู่แล้ว' };
  }

  if ((currentConfig?.enginePreset || 'larp') === 'larp' && currentConfig?.larpDir) {
    const hasValidExe = currentConfig.executablePath &&
      fs.existsSync(currentConfig.executablePath) &&
      path.basename(currentConfig.executablePath).toLowerCase() !== 'larp.exe';
    if (!hasValidExe) {
      const detectedExe = autoDetectGameExe(currentConfig.larpDir);
      if (detectedExe) {
        currentConfig = saveConfig(configFilePath, {
          ...currentConfig,
          executablePath: detectedExe,
          installDir: path.dirname(detectedExe)
        }, defaultInstallDir, defaultLarpDir);
        syncLarpConfigFiles(currentConfig.larpDir, currentConfig);
        appendLog('info', `พบ game_scarlett_master.exe และตั้งค่า Larp (game-dir.txt) อัตโนมัติ: ${detectedExe}`);
      }
    }
  }

  let activeDataDir = resolvePreferredSaveDataDir(currentConfig);
  if ((currentConfig?.enginePreset || 'larp') === 'larp' && currentConfig?.larpDir) {
    const savePrep = syncConfiguredSaveLocations(currentConfig);
    if (savePrep) {
      activeDataDir = savePrep.activeDataDir;
      if (!savePrep.writable) {
        appendLog('warn', `คำเตือน: โฟลเดอร์เซฟอาจไม่มีสิทธิ์เขียน (${activeDataDir})`);
      }
      if (savePrep.importedFrom) {
        appendLog('info', `ซิงก์/ย้ายเซฟอัตโนมัติจาก ${savePrep.importedFrom} -> ${savePrep.titleDir}`);
      }
      if (savePrep.backedUp) {
        appendLog('info', `สำรองเซฟควบคู่ใน %APPDATA% แล้ว (${savePrep.savesFileCount} ไฟล์)`);
      }
    }
  }

  const spec = buildLaunchSpec(getLaunchConfigWithSaves(currentConfig, activeDataDir));
  if (!spec.valid) {
    const msg = spec.errors.join(', ');
    appendLog('error', `เปิดเกมไม่สำเร็จ: ${msg}`);
    return { ok: false, error: msg };
  }

  appendLog('info', `กำลังเปิดเกม: ${spec.preview}`);
  appendLog('info', `Working Directory: ${spec.cwd}`);
  if (spec.env?.LARP_DATA_DIR) {
    appendLog('info', `ตำแหน่งเก็บเซฟเกม (LARP_DATA_DIR): ${spec.env.LARP_DATA_DIR}`);
  }

  const childEnv = { ...process.env };
  for (const prefix of spec.stripEnvPrefixes || []) {
    for (const key of Object.keys(childEnv)) {
      if (key.startsWith(prefix)) {
        delete childEnv[key];
      }
    }
  }
  Object.assign(childEnv, spec.env);

  let playLogStream = null;
  if (spec.mode === 'larp') {
    syncLarpConfigFiles(currentConfig.larpDir, currentConfig);
    const logsDir = path.join(currentConfig.larpDir, 'logs');
    fs.mkdirSync(logsDir, { recursive: true });
    const playLogPath = path.join(logsDir, 'play.log');
    if (currentConfig.onLaunchAction !== 'close') {
      playLogStream = fs.createWriteStream(playLogPath, { flags: 'w' });
    }
  }

  try {
    if (currentConfig.onLaunchAction === 'close') {
      let stdioOption = 'ignore';
      let logFd = null;
      if (spec.mode === 'larp') {
        const playLogPath = path.join(currentConfig.larpDir, 'logs', 'play.log');
        logFd = fs.openSync(playLogPath, 'w');
        stdioOption = ['ignore', logFd, logFd];
      }

      const detachedChild = spawn(spec.executablePath, spec.args, {
        cwd: spec.cwd,
        env: childEnv,
        detached: true,
        stdio: stdioOption,
        windowsHide: false
      });
      detachedChild.unref();
      if (logFd !== null) {
        fs.closeSync(logFd);
      }

      currentConfig = saveConfig(configFilePath, {
        ...currentConfig,
        lastPlayedAt: new Date().toISOString()
      }, defaultInstallDir, defaultLarpDir);

      setTimeout(() => app.quit(), 350);
      return { ok: true, pid: detachedChild.pid, closingLauncher: true };
    }

    const child = spawn(spec.executablePath, spec.args, {
      cwd: spec.cwd,
      env: childEnv,
      windowsHide: false
    });

    activeGameProcess = child;
    gameStartedAt = Date.now();
    sendToRenderer('game:status', { running: true, startedAt: gameStartedAt, pid: child.pid });

    if (currentConfig.onLaunchAction === 'minimize') {
      mainWindow?.minimize();
    }

    child.stdout?.on('data', (chunk) => {
      playLogStream?.write(chunk);
      const line = chunk.toString('utf8').trim();
      if (line) appendLog('game', line);
    });

    child.stderr?.on('data', (chunk) => {
      playLogStream?.write(chunk);
      const line = chunk.toString('utf8').trim();
      if (line) appendLog('warn', `[stderr] ${line}`);
    });

    child.on('error', (err) => {
      playLogStream?.end();
      appendLog('error', `เกิดข้อผิดพลาดระหว่างรันเกม: ${err.message}`);
      activeGameProcess = null;
      gameStartedAt = null;
      sendToRenderer('game:status', { running: false, startedAt: null });
    });

    child.on('exit', (code, signal) => {
      playLogStream?.end();
      const elapsedSec = gameStartedAt ? Math.max(0, Math.round((Date.now() - gameStartedAt) / 1000)) : 0;
      activeGameProcess = null;
      gameStartedAt = null;

      if (spec.mode === 'larp') {
        const playLogPath = path.join(currentConfig.larpDir || '', 'logs', 'play.log');
        const syncRes = syncSavesAfterExit({
          activeDataDir: activeDataDir || resolvePreferredSaveDataDir(currentConfig),
          vaultDataDir: persistentSaveDir,
          executablePath: currentConfig.executablePath,
          larpDir: currentConfig.larpDir,
          backupDir: saveBackupDir,
          playLogPath
        });
        if (syncRes.saveErrors?.length > 0) {
          appendLog('warn', `ตรวจพบปัญหาการบันทึกเซฟใน play.log: ${syncRes.saveErrors[0]}`);
        } else {
          appendLog('info', `ซิงก์และสำรองเซฟ (${syncRes.savesFileCount} ไฟล์ใน saves\\) ไปยัง BPAG-Saves และ %APPDATA% แล้ว`);
        }
      }

      currentConfig = saveConfig(configFilePath, {
        ...currentConfig,
        totalPlaySeconds: (currentConfig.totalPlaySeconds || 0) + elapsedSec,
        lastPlayedAt: new Date().toISOString()
      }, defaultInstallDir, defaultLarpDir);

      const nextLarpInfo = inspectLarpRuntime(
        currentConfig.larpDir,
        currentConfig.executablePath,
        resolvePreferredSaveDataDir(currentConfig)
      );
      appendLog('info', `เกมปิดตัวลงแล้ว (exit code: ${code ?? 'null'}, signal: ${signal ?? 'none'}, เล่นไป ${elapsedSec} วินาที)`);
      sendToRenderer('game:status', {
        running: false,
        startedAt: null,
        exitCode: code,
        config: currentConfig,
        larpInfo: nextLarpInfo
      });

      if (currentConfig.onLaunchAction === 'minimize' && mainWindow && !mainWindow.isDestroyed()) {
        if (mainWindow.isMinimized()) mainWindow.restore();
        mainWindow.focus();
      }
    });

    return { ok: true, pid: child.pid, ...buildConfigResponse() };
  } catch (err) {
    playLogStream?.end();
    activeGameProcess = null;
    gameStartedAt = null;
    appendLog('error', `ไม่สามารถเริ่มโปรเซสเกมได้: ${err.message}`);
    return { ok: false, error: err.message };
  }
}

function finalizeLarpInstall(targetDir, info, { vendorKey = '', tagName = '', packageType = '', assetName = '', autoLaunch = false } = {}) {
  const effectiveVendor = vendorKey || info.detectedVendor || '';
  const vendorText = VENDOR_LABELS[effectiveVendor] ? ` (${VENDOR_LABELS[effectiveVendor]})` : '';
  const verText = info.shortVersion || tagName || '';

  const nextPatch = {
    larpDir: targetDir,
    enginePreset: 'larp',
    gameSubtitle: verText ? `LarpCity ${verText}${vendorText} • Built-in Runtime` : currentConfig.gameSubtitle,
    lastInstalledLarp: {
      tagName: tagName || info.shortVersion || '',
      vendor: effectiveVendor,
      packageType: ['full', 'update'].includes(packageType) ? packageType : '',
      assetName: assetName || '',
      larpDir: targetDir,
      installedAt: new Date().toISOString()
    }
  };

  const currentExeBad = !currentConfig.executablePath ||
    !fs.existsSync(currentConfig.executablePath) ||
    path.basename(currentConfig.executablePath).toLowerCase() === 'larp.exe';

  if (currentExeBad) {
    const foundGameExe = autoDetectGameExe(targetDir);
    if (foundGameExe) {
      nextPatch.executablePath = foundGameExe;
      nextPatch.installDir = path.dirname(foundGameExe);
      appendLog('info', `ตรวจพบและเชื่อมต่อตัวเกมอัตโนมัติ: ${foundGameExe}`);
    } else if (path.basename(currentConfig.executablePath || '').toLowerCase() === 'larp.exe') {
      nextPatch.executablePath = '';
    }
  }

  currentConfig = saveConfig(configFilePath, {
    ...currentConfig,
    ...nextPatch
  }, defaultInstallDir, defaultLarpDir);

  syncLarpConfigFiles(targetDir, currentConfig);
  syncConfiguredSaveLocations(currentConfig);

  let autoLaunchResult = null;
  if (autoLaunch && currentConfig.executablePath && fs.existsSync(currentConfig.executablePath)) {
    appendLog('info', 'เปิดเกมอัตโนมัติหลังติดตั้ง Larp เสร็จ...');
    autoLaunchResult = launchConfiguredGame();
  }

  return {
    ...buildConfigResponse(),
    autoLaunchResult
  };
}

function createWindow() {
  const projectRoot = path.resolve(__dirname, '..', '..');
  const iconPng = path.join(projectRoot, 'assets', 'bpag-icon.png');
  const iconIco = path.join(projectRoot, 'assets', 'bpag-icon.ico');
  const windowIcon = fs.existsSync(iconPng) ? iconPng : (fs.existsSync(iconIco) ? iconIco : undefined);

  mainWindow = new BrowserWindow({
    width: 1160,
    height: 730,
    minWidth: 960,
    minHeight: 620,
    frame: false,
    backgroundColor: '#0b0e14',
    icon: windowIcon,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, '..', 'preload', 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });

  mainWindow.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));

  mainWindow.once('ready-to-show', () => {
    mainWindow.show();
  });

  mainWindow.on('maximize', () => sendToRenderer('window:maximized', true));
  mainWindow.on('unmaximize', () => sendToRenderer('window:maximized', false));
  mainWindow.on('focus', () => {
    if (Date.now() - releaseWatcherState.lastCheckedAt > 8000) {
      syncReleasesLive({ source: 'focus' }).catch(() => {});
    }
    scheduleNextReleasePoll();
  });
  mainWindow.on('blur', () => {
    scheduleNextReleasePoll();
  });

  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (!url.startsWith('file://')) {
      event.preventDefault();
    }
  });
}

function registerIpcHandlers() {
  ipcMain.handle('window:minimize', () => mainWindow?.minimize());
  ipcMain.handle('window:toggleMaximize', () => {
    if (!mainWindow) return false;
    if (mainWindow.isMaximized()) {
      mainWindow.unmaximize();
    } else {
      mainWindow.maximize();
    }
    return mainWindow.isMaximized();
  });
  ipcMain.handle('window:close', () => mainWindow?.close());
  ipcMain.handle('window:isMaximized', () => Boolean(mainWindow?.isMaximized()));

  ipcMain.handle('config:get', () => buildConfigResponse());

  ipcMain.handle('config:save', (_event, partial) => {
    const nextPartial = { ...partial };
    if (typeof nextPartial.larpDir === 'string' && nextPartial.larpDir.trim()) {
      nextPartial.larpDir = normalizeLarpDir(nextPartial.larpDir);
    }
    const merged = {
      ...currentConfig,
      ...nextPartial,
      resolution: {
        ...currentConfig.resolution,
        ...(nextPartial?.resolution || {})
      }
    };
    currentConfig = saveConfig(configFilePath, merged, defaultInstallDir, defaultLarpDir);
    if (currentConfig.enginePreset === 'larp') {
      syncLarpConfigFiles(currentConfig.larpDir, currentConfig);
      syncConfiguredSaveLocations(currentConfig);
    }
    discordRpcClient?.configure(currentConfig);
    appendLog('info', 'บันทึกการตั้งค่าเรียบร้อยแล้ว');
    return buildConfigResponse();
  });

  ipcMain.handle('config:getSystemSpecs', () => getSystemSpecs());

  ipcMain.handle('config:previewLaunch', (_event, candidateConfig) => {
    const merged = {
      ...currentConfig,
      ...candidateConfig,
      resolution: {
        ...currentConfig.resolution,
        ...(candidateConfig?.resolution || {})
      }
    };
    return buildLaunchSpec(merged, { skipFsCheck: true });
  });

  ipcMain.handle('dialog:browseExe', async () => {
    const defaultPath = currentConfig.executablePath
      ? path.dirname(currentConfig.executablePath)
      : currentConfig.installDir || app.getPath('desktop');

    const result = await dialog.showOpenDialog(mainWindow, {
      title: 'เลือกไฟล์เกม (.exe)',
      defaultPath,
      properties: ['openFile'],
      filters: [
        { name: 'Executable Files (*.exe)', extensions: ['exe'] },
        { name: 'All Files (*.*)', extensions: ['*'] }
      ]
    });

    if (result.canceled || result.filePaths.length === 0) {
      return { canceled: true };
    }

    const selectedPath = path.resolve(result.filePaths[0]);
    if (currentConfig.enginePreset === 'larp' && path.basename(selectedPath).toLowerCase() === 'larp.exe') {
      return {
        canceled: false,
        error: 'ไฟล์ที่เลือกคือตัวรันของ Larp ไม่ใช่ไฟล์ตัวเกม กรุณาเลือกโฟลเดอร์ที่เก็บตัวเกมของคุณ'
      };
    }
    const exeDir = path.dirname(selectedPath);
    const inspection = inspectExecutable(selectedPath);

    let suggestedInstallDir = currentConfig.installDir || defaultInstallDir;
    if (!isProtectedSystemDir(exeDir)) {
      suggestedInstallDir = exeDir;
    } else {
      appendLog('warn', `ตรวจพบไฟล์ในโฟลเดอร์ระบบ (${exeDir}) จึงคงโฟลเดอร์ไว้ที่ ${suggestedInstallDir}`);
    }

    return {
      canceled: false,
      executablePath: selectedPath,
      suggestedInstallDir,
      inspection
    };
  });

  ipcMain.handle('dialog:browseFolder', async () => {
    const result = await dialog.showOpenDialog(mainWindow, {
      title: 'เลือกโฟลเดอร์เกม',
      defaultPath: currentConfig.installDir || defaultInstallDir,
      properties: ['openDirectory', 'createDirectory']
    });

    if (result.canceled || result.filePaths.length === 0) {
      return { canceled: true };
    }

    return {
      canceled: false,
      folderPath: path.resolve(result.filePaths[0])
    };
  });

  ipcMain.handle('larp:browseDir', async () => {
    const result = await dialog.showOpenDialog(mainWindow, {
      title: 'เลือกโฟลเดอร์ Larp (โฟลเดอร์ Larp หรือ bin)',
      defaultPath: currentConfig.larpDir || defaultLarpDir,
      properties: ['openDirectory']
    });
    if (result.canceled || result.filePaths.length === 0) {
      return { canceled: true };
    }
    const chosen = normalizeLarpDir(result.filePaths[0]);
    const info = inspectLarpRuntime(chosen, currentConfig.executablePath);
    if (!info.hasLarpExe) {
      const hint = info.hasBuildTxt
        ? `พบโฟลเดอร์ Larp (${chosen}) แต่ไม่พบ bin\\larp.exe (หากถูก Windows Defender กักกัน กรุณากู้ไฟล์คืนใน Windows Security)`
        : `ไม่พบ bin\\larp.exe ในโฟลเดอร์ ${chosen}`;
      return {
        canceled: false,
        valid: false,
        larpDir: chosen,
        larpInfo: info,
        error: hint
      };
    }
    return { canceled: false, valid: true, larpDir: info.larpDir, larpInfo: info };
  });

  ipcMain.handle('larp:browseExe', async () => {
    const startDir = currentConfig.larpDir
      ? path.join(normalizeLarpDir(currentConfig.larpDir), 'bin')
      : defaultLarpDir;
    const result = await dialog.showOpenDialog(mainWindow, {
      title: 'เลือกไฟล์ larp.exe (อยู่ใน Larp\\bin\\larp.exe)',
      defaultPath: fs.existsSync(startDir) ? startDir : (currentConfig.larpDir || app.getPath('downloads')),
      properties: ['openFile'],
      filters: [
        { name: 'Larp Executable (larp.exe)', extensions: ['exe'] },
        { name: 'All Files (*.*)', extensions: ['*'] }
      ]
    });
    if (result.canceled || result.filePaths.length === 0) {
      return { canceled: true };
    }
    const chosen = normalizeLarpDir(result.filePaths[0]);
    const info = inspectLarpRuntime(chosen, currentConfig.executablePath);
    if (!info.hasLarpExe) {
      return {
        canceled: false,
        valid: false,
        larpDir: chosen,
        error: `ไฟล์ที่เลือกไม่พบเป็น Larp\\bin\\larp.exe (${result.filePaths[0]})`
      };
    }
    return { canceled: false, valid: true, larpDir: info.larpDir, larpInfo: info };
  });

  ipcMain.handle('larp:browseGameFolder', async () => {
    const result = await dialog.showOpenDialog(mainWindow, {
      title: 'เลือกโฟลเดอร์ตัวเกม (ที่มี game_scarlett_master.exe)',
      defaultPath: currentConfig.executablePath
        ? path.dirname(currentConfig.executablePath)
        : app.getPath('desktop'),
      properties: ['openDirectory']
    });
    if (result.canceled || result.filePaths.length === 0) {
      return { canceled: true };
    }
    const folder = path.resolve(result.filePaths[0]);
    const scarlettExe = path.join(folder, 'game_scarlett_master.exe');
    if (!fs.existsSync(scarlettExe)) {
      return {
        canceled: false,
        valid: false,
        folderPath: folder,
        error: `ไม่พบไฟล์ game_scarlett_master.exe ในโฟลเดอร์ ${folder}`
      };
    }
    return {
      canceled: false,
      valid: true,
      executablePath: scarlettExe,
      installDir: folder,
      inspection: inspectExecutable(scarlettExe)
    };
  });

  ipcMain.handle('app:createShortcuts', () => {
    const projectRoot = path.resolve(__dirname, '..', '..');
    const res = createOrUpdateWindowsShortcuts({
      app,
      shell,
      projectRoot,
      currentConfig,
      force: true
    });
    if (res.ok && res.targetKey) {
      currentConfig = saveConfig(configFilePath, {
        ...currentConfig,
        shortcutRegisteredExe: res.targetKey
      }, defaultInstallDir, defaultLarpDir);
      appendLog('info', 'สร้างทางลัด BPAG Launcher บน Desktop และ Start Menu (Windows Search) แล้ว');
    } else if (!res.ok && res.error) {
      appendLog('warn', `สร้างทางลัดไม่สำเร็จ: ${res.error}`);
    }
    return res;
  });

  ipcMain.handle('larp:inspect', (_event, candidate) => {
    const larpDir = candidate?.larpDir ?? currentConfig.larpDir;
    const exePath = candidate?.executablePath ?? currentConfig.executablePath;
    return inspectLarpRuntime(larpDir, exePath, resolvePreferredSaveDataDir({
      ...currentConfig,
      larpDir,
      executablePath: exePath
    }));
  });

  ipcMain.handle('larp:nvProfile', async () => {
    const res = await runNvProfile(currentConfig.larpDir);
    if (!res.ok) {
      appendLog('warn', `larp nv-profile: ${res.error}`);
      return res;
    }
    const modeLabel = res.elevated ? ' (สิทธิ์ Administrator)' : '';
    appendLog('info', `ตั้งค่า NVIDIA Shader Heap (2048 MB) สำเร็จ${modeLabel}:\n${res.output || ''}`);
    return res;
  });

  ipcMain.handle('larp:zipLogs', () => new Promise((resolve) => {
    const larpExe = path.join(currentConfig.larpDir || '', 'bin', 'larp.exe');
    if (!fs.existsSync(larpExe)) {
      resolve({ ok: false, error: 'ไม่พบไฟล์ bin\\larp.exe' });
      return;
    }
    execFile(larpExe, ['zip-logs'], { cwd: currentConfig.larpDir, windowsHide: true }, async (err, stdout, stderr) => {
      const output = [stdout, stderr].filter(Boolean).join('\n').trim();
      if (err) {
        appendLog('error', `larp zip-logs ไม่สำเร็จ: ${output || err.message}`);
        resolve({ ok: false, error: output || err.message });
        return;
      }
      appendLog('info', `สร้างไฟล์ ZIP Log แล้ว: ${output}`);
      const logsDir = path.join(currentConfig.larpDir, 'logs');
      await fs.promises.mkdir(logsDir, { recursive: true }).catch(() => {});
      shell.openPath(logsDir);
      resolve({ ok: true, output });
    });
  }));

  ipcMain.handle('larp:getControls', () => {
    const targetDir = currentConfig.larpDir || defaultLarpDir;
    return {
      ok: true,
      ...readControlsIni(targetDir)
    };
  });

  ipcMain.handle('larp:saveControls', (_event, controlsPayload) => {
    try {
      const targetDir = currentConfig.larpDir || defaultLarpDir;
      const saved = writeControlsIni(targetDir, controlsPayload);
      appendLog('info', `บันทึกการตั้งค่าปุ่มควบคุมแล้ว (${saved.filePath})`);
      return {
        ok: true,
        ...saved,
        larpInfo: inspectLarpRuntime(targetDir, currentConfig.executablePath)
      };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });

  ipcMain.handle('larp:resetControls', () => {
    try {
      const targetDir = currentConfig.larpDir || defaultLarpDir;
      const reset = resetControlsIni(targetDir);
      appendLog('info', 'รีเซ็ตปุ่มควบคุมเป็นค่าเริ่มต้น (controls.example.ini) แล้ว');
      return {
        ok: true,
        ...reset,
        larpInfo: inspectLarpRuntime(targetDir, currentConfig.executablePath)
      };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });

  ipcMain.handle('larp:importZip', async () => {
    const result = await dialog.showOpenDialog(mainWindow, {
      title: 'เลือกไฟล์ LarpCity (.zip) เพื่อติดตั้งในตัวรันเชอร์',
      defaultPath: app.getPath('downloads'),
      properties: ['openFile'],
      filters: [{ name: 'ZIP Archives (*.zip)', extensions: ['zip'] }]
    });
    if (result.canceled || result.filePaths.length === 0) {
      return { canceled: true };
    }

    const zipPath = path.resolve(result.filePaths[0]);
    const targetDir = currentConfig.larpDir || defaultLarpDir;
    appendLog('info', `กำลังติดตั้ง Larp จาก ${zipPath} ลงใน ${targetDir}...`);

    try {
      const info = await importLarpZip(zipPath, targetDir);
      appendLog('info', `ติดตั้ง Larp สำเร็จ: ${info.buildVersionLine || targetDir}`);
      const payload = finalizeLarpInstall(targetDir, info, {
        vendorKey: info.detectedVendor || '',
        tagName: info.shortVersion || '',
        packageType: /update/i.test(zipPath) ? 'update' : 'full',
        assetName: path.basename(zipPath),
        autoLaunch: Boolean(currentConfig.autoLaunchAfterLarp)
      });
      return {
        canceled: false,
        ok: true,
        ...payload
      };
    } catch (err) {
      appendLog('error', `ติดตั้ง Larp ไม่สำเร็จ: ${err.message}`);
      return { canceled: false, ok: false, error: err.message };
    }
  });

  ipcMain.handle('larp:autoFindGame', () => {
    const targetDir = currentConfig.larpDir || defaultLarpDir;
    const foundExe = autoDetectGameExe(targetDir);
    if (!foundExe) {
      return {
        ok: false,
        error: 'ไม่พบไฟล์เกมอัตโนมัติ กรุณากด "เลือกโฟลเดอร์เกม..." เพื่อระบุตำแหน่งด้วยตนเอง'
      };
    }
    currentConfig = saveConfig(configFilePath, {
      ...currentConfig,
      executablePath: foundExe,
      installDir: path.dirname(foundExe)
    }, defaultInstallDir, defaultLarpDir);
    syncLarpConfigFiles(targetDir, currentConfig);
  syncConfiguredSaveLocations(currentConfig);
    syncConfiguredSaveLocations(currentConfig);
    appendLog('info', `ค้นหาและเชื่อมต่อตัวเกมอัตโนมัติแล้ว: ${foundExe}`);
    return { ok: true, ...buildConfigResponse() };
  });

  ipcMain.handle('larp:getGpuInfo', async () => {
    try {
      const info = await app.getGPUInfo('basic');
      const devices = Array.isArray(info?.gpuDevice) ? info.gpuDevice : [];
      const detectedVendors = [];
      for (const dev of devices) {
        const vid = Number(dev?.vendorId);
        if (vid === 0x10de && !detectedVendors.includes('nvidia')) detectedVendors.push('nvidia');
        else if (vid === 0x1002 && !detectedVendors.includes('amd')) detectedVendors.push('amd');
        else if (vid === 0x8086 && !detectedVendors.includes('intel-arc')) detectedVendors.push('intel-arc');
      }
      const recommendedVendor = detectedVendors.includes('nvidia')
        ? 'nvidia'
        : detectedVendors.includes('amd')
          ? 'amd'
          : detectedVendors[0] || 'nvidia';
      return {
        ok: true,
        recommendedVendor,
        detectedVendors
      };
    } catch {
      return { ok: false, recommendedVendor: 'nvidia', detectedVendors: [] };
    }
  });

  ipcMain.handle('larp:fetchReleases', async (_event, opts = {}) => {
    const forceFull = Boolean(opts?.force);
    const checkNow = Boolean(opts?.checkNow);
    try {
      if (!latestReleasesData || forceFull) {
        appendLog('info', 'กำลังดึงรายการเวอร์ชัน LarpCity จาก git.larpcity.xyz...');
      }
      const result = await syncReleasesLive({
        forceFull,
        source: forceFull ? 'manual' : (checkNow ? 'tab' : 'ipc')
      });
      return { ok: true, data: result.data, newTags: result.newTags || [], checkedAt: result.checkedAt };
    } catch (err) {
      appendLog('error', `ดึงรายการจาก git.larpcity.xyz ไม่สำเร็จ: ${err.message}`);
      return { ok: false, error: err.message };
    }
  });

  ipcMain.handle('larp:downloadAndInstall', async (_event, assetReq) => {
    if (isDownloadingLarp) {
      return { ok: false, error: 'กำลังดาวน์โหลดหรือติดตั้ง Larp อยู่แล้ว' };
    }
    if (!assetReq?.url) {
      return { ok: false, error: 'ไม่พบลิงก์ดาวน์โหลดของไฟล์ที่เลือก' };
    }

    isDownloadingLarp = true;
    downloadAbortController = new AbortController();
    const targetDir = currentConfig.larpDir || defaultLarpDir;
    const tempZipPath = path.join(os.tmpdir(), `bpag-larp-${Date.now()}.zip`);

    appendLog('info', `เริ่มดาวน์โหลด ${assetReq.name || assetReq.url}...`);

    try {
      await downloadLarpReleaseAsset(assetReq.url, tempZipPath, {
        expectedSize: Number(assetReq.size) || 0,
        signal: downloadAbortController.signal,
        onProgress: (p) => {
          sendToRenderer('larp:downloadProgress', {
            ...p,
            fileName: assetReq.name || ''
          });
        }
      });

      appendLog('info', `ดาวน์โหลดเสร็จแล้ว กำลังแตกไฟล์และติดตั้งลงใน ${targetDir}...`);
      const info = await importLarpZip(tempZipPath, targetDir, {
        packageType: assetReq.packageType || 'auto'
      });

      const payload = finalizeLarpInstall(targetDir, info, {
        vendorKey: assetReq.vendor || info.detectedVendor || '',
        tagName: assetReq.tagName || '',
        packageType: assetReq.packageType || (/update/i.test(assetReq.name || '') ? 'update' : 'full'),
        assetName: assetReq.name || '',
        autoLaunch: Boolean(assetReq.autoLaunch ?? currentConfig.autoLaunchAfterLarp)
      });

      sendToRenderer('larp:downloadProgress', {
        phase: 'complete',
        bytesDownloaded: Number(assetReq.size) || 0,
        totalBytes: Number(assetReq.size) || 0,
        speedBytesPerSec: 0,
        percent: 100,
        fileName: assetReq.name || ''
      });

      appendLog('info', `ติดตั้ง ${assetReq.name} ลงในตัวรันเชอร์สำเร็จ (ตำแหน่งไฟล์: ${targetDir})`);
      return { ok: true, ...payload };
    } catch (err) {
      appendLog('error', `ดาวน์โหลด/ติดตั้ง Larp ไม่สำเร็จ: ${err.message}`);
      return { ok: false, error: err.message };
    } finally {
      isDownloadingLarp = false;
      downloadAbortController = null;
      await fs.promises.unlink(tempZipPath).catch(() => {});
    }
  });

  ipcMain.handle('larp:cancelDownload', () => {
    if (downloadAbortController) {
      downloadAbortController.abort();
      appendLog('warn', 'ยกเลิกการดาวน์โหลด LarpCity แล้ว');
      return { ok: true };
    }
    return { ok: false };
  });

  ipcMain.handle('larp:importOldFolder', async () => {
    const result = await dialog.showOpenDialog(mainWindow, {
      title: 'เลือกโฟลเดอร์ Larp เก่า หรือโฟลเดอร์เซฟ (data / 7952987A / 00007952987a)',
      defaultPath: app.getPath('downloads'),
      properties: ['openDirectory']
    });
    if (result.canceled || result.filePaths.length === 0) {
      return { canceled: true };
    }

    const oldDir = result.filePaths[0];
    const targetDir = currentConfig.larpDir || defaultLarpDir;
    appendLog('info', `กำลังนำเข้าข้อมูล Larp/เซฟ จาก ${oldDir} ไปยัง ${targetDir}...`);

    try {
      const imported = importFromOldLarpFolder(oldDir, targetDir);
      const nextPatch = { larpDir: targetDir };
      const txtGameDir = readLarpGameDirTxt(targetDir);
      if (txtGameDir) {
        const scarlettExe = path.join(txtGameDir, 'game_scarlett_master.exe');
        if (fs.existsSync(scarlettExe)) {
          nextPatch.executablePath = scarlettExe;
          nextPatch.installDir = txtGameDir;
        }
      }
      currentConfig = saveConfig(configFilePath, {
        ...currentConfig,
        ...nextPatch
      }, defaultInstallDir, defaultLarpDir);
      if (imported.saveImportMode || fs.existsSync(path.join(targetDir, 'data'))) {
        const synced = importSaveSourceToAllLocations(path.join(targetDir, 'data'), {
          vaultDataDir: persistentSaveDir,
          executablePath: currentConfig.executablePath,
          larpDir: targetDir,
          backupDir: saveBackupDir
        });
        appendLog('info', `ซิงก์เซฟที่นำเข้าไปทุกตำแหน่งของ BPAG แล้ว (${synced.savesFileCount} ไฟล์)`);
      } else if (persistentSaveDir) {
        syncConfiguredSaveLocations(currentConfig);
      }
      appendLog('info', `นำเข้าข้อมูล Larp สำเร็จ: ${imported.copiedItems.join(', ') || 'ไม่มีรายการเพิ่มเติม'}`);
      return {
        canceled: false,
        ok: true,
        copiedItems: imported.copiedItems,
        ...buildConfigResponse()
      };
    } catch (err) {
      appendLog('error', `นำเข้าข้อมูล Larp เก่าไม่สำเร็จ: ${err.message}`);
      return { canceled: false, ok: false, error: err.message };
    }
  });

  ipcMain.handle('game:inspectExe', (_event, exePath) => inspectExecutable(exePath));

  ipcMain.handle('shell:openPath', async (_event, targetPath) => {
    if (!targetPath) return { ok: false, error: 'ไม่ได้ระบุตำแหน่งโฟลเดอร์' };
    const resolved = path.resolve(targetPath);
    await fs.promises.mkdir(resolved, { recursive: true }).catch(() => {});
    const errMsg = await shell.openPath(resolved);
    return errMsg ? { ok: false, error: errMsg } : { ok: true };
  });

  ipcMain.handle('shell:revealFile', async (_event, targetPath) => {
    if (!targetPath) return { ok: false, error: 'ไม่ได้ระบุตำแหน่งไฟล์' };
    const resolved = path.resolve(targetPath);
    if (!fs.existsSync(resolved)) {
      return { ok: false, error: 'ไม่พบไฟล์ตามตำแหน่งที่ระบุ' };
    }
    shell.showItemInFolder(resolved);
    return { ok: true };
  });

  ipcMain.handle('shell:openExternal', async (_event, url) => {
    if (typeof url !== 'string' || !/^https:\/\/discord\.com\/developers\/applications/i.test(url.trim())) {
      return { ok: false, error: 'URL ไม่ได้รับอนุญาต' };
    }
    await shell.openExternal(url.trim());
    return { ok: true };
  });

  ipcMain.handle('discord:getStatus', () => (
    discordRpcClient ? discordRpcClient.getStatus() : { status: 'disabled', message: 'ปิดใช้งาน' }
  ));

  ipcMain.handle('game:getStatus', () => ({
    running: Boolean(activeGameProcess),
    startedAt: gameStartedAt
  }));

  ipcMain.handle('game:launch', async () => launchConfiguredGame());

  ipcMain.handle('appUpdate:getStatus', () => appUpdateState.status);

  ipcMain.handle('appUpdate:check', async () => checkAppUpdateNow({ silent: false }));

  ipcMain.handle('appUpdate:install', async () => {
    if (appUpdateState.installing) {
      return { ok: false, error: 'กำลังดาวน์โหลดอัปเดตตัวรันเชอร์อยู่แล้ว' };
    }
    if (activeGameProcess) {
      return { ok: false, error: 'กรุณาปิดเกมก่อนทำการอัปเดต BPAG Launcher' };
    }

    let info = appUpdateState.status;
    if (!info?.updateAvailable || !info?.asset?.url) {
      info = await checkAppUpdateNow({ silent: true });
    }
    if (!info?.updateAvailable || !info?.asset?.url) {
      return { ok: false, error: 'BPAG Launcher เป็นเวอร์ชันล่าสุดแล้ว' };
    }

    if (!app.isPackaged) {
      return {
        ok: false,
        isDevMode: true,
        error: `พบเวอร์ชันใหม่ ${info.tagName} (โหมดพัฒนา npm start กรุณาอัปเดตผ่าน git pull หรือเปิดจาก BPAG Launcher.exe)`
      };
    }

    appUpdateState.installing = true;
    sendToRenderer('appUpdate:status', {
      ...info,
      state: 'downloading'
    });
    appendLog('info', `กำลังดาวน์โหลดอัปเดต BPAG Launcher ${info.tagName}...`);

    try {
      const exePath = path.resolve(app.getPath('exe'));
      const staged = await downloadAndStageLauncherUpdate(info, {
        targetDir: path.dirname(exePath),
        exeName: path.basename(exePath),
        currentPid: process.pid,
        onProgress: (p) => {
          sendToRenderer('appUpdate:progress', {
            ...p,
            tagName: info.tagName
          });
        }
      });

      sendToRenderer('appUpdate:status', {
        ...info,
        state: 'applying'
      });
      appendLog('info', `เตรียมไฟล์อัปเดต ${info.tagName} เสร็จแล้ว กำลังรีสตาร์ท BPAG Launcher...`);

      launchSelfUpdateApplier(staged.scriptPath);
      setTimeout(() => app.quit(), 250);
      return { ok: true, updatingTo: info.tagName };
    } catch (err) {
      appUpdateState.installing = false;
      sendToRenderer('appUpdate:status', {
        ...info,
        state: 'available',
        error: err.message
      });
      appendLog('error', `อัปเดต BPAG Launcher ไม่สำเร็จ: ${err.message}`);
      return { ok: false, error: err.message };
    }
  });
}

function collectReleaseSnapshot(data) {
  const tags = new Set();
  const assetKeys = new Set();
  const categories = data?.categories || {};

  for (const vendor of ['nvidia', 'amd', 'intel-arc']) {
    for (const rel of categories[vendor] || []) {
      if (!rel?.tagName) continue;
      tags.add(rel.tagName);
      const fullKey = `${rel.fullAsset?.name || ''}:${rel.fullAsset?.url || ''}`;
      const updKey = `${rel.updateAsset?.name || ''}:${rel.updateAsset?.url || ''}`;
      assetKeys.add(`${vendor}|${rel.tagName}|${fullKey}|${updKey}`);
    }
  }
  return { tags, assetKeys };
}

function clearFollowUpReleaseTimers() {
  for (const t of releaseWatcherState.followUpTimers) {
    clearTimeout(t);
  }
  releaseWatcherState.followUpTimers = [];
}

function scheduleFollowUpReleaseChecks() {
  clearFollowUpReleaseTimers();
  for (const delayMs of [25000, 65000]) {
    const timer = setTimeout(() => {
      syncReleasesLive({ forceFull: true, source: 'follow-up' }).catch(() => {});
    }, delayMs);
    releaseWatcherState.followUpTimers.push(timer);
  }
}

async function runReleaseSync({ forceFull = false, source = 'auto' } = {}) {
  const now = Date.now();
  let atomEntries = null;
  let atomChanged = false;

  try {
    const atomRes = await checkReleasesAtomUpdate({
      etag: forceFull ? '' : releaseWatcherState.lastAtomEtag,
      lastModified: forceFull ? '' : releaseWatcherState.lastAtomModified
    });
    if (!atomRes.notModified) {
      atomEntries = atomRes.entries;
      if (atomRes.etag) releaseWatcherState.lastAtomEtag = atomRes.etag;
      if (atomRes.lastModified) releaseWatcherState.lastAtomModified = atomRes.lastModified;
      if (atomRes.signature && atomRes.signature !== releaseWatcherState.lastAtomSignature) {
        atomChanged = releaseWatcherState.lastAtomSignature !== '';
        releaseWatcherState.lastAtomSignature = atomRes.signature;
      }
    }
  } catch {
    // Fallback cleanly to REST API check if Atom check fails transiently
  }

  releaseWatcherState.lastCheckedAt = Date.now();
  const apiStale = now - releaseWatcherState.lastApiSyncAt >= 180000;
  const needFullFetch = !latestReleasesData || forceFull || atomChanged || apiStale;

  if (!needFullFetch) {
    const checkedAt = new Date(releaseWatcherState.lastCheckedAt).toISOString();
    sendToRenderer('larp:releasesSyncStatus', { state: 'watching', checkedAt, source });
    return { data: latestReleasesData, newTags: [], updatedTags: [], changed: false, checkedAt };
  }

  const nextData = await fetchLarpReleasesLive({ atomEntries });
  releaseWatcherState.lastApiSyncAt = Date.now();
  releaseWatcherState.lastCheckedAt = releaseWatcherState.lastApiSyncAt;

  const snap = collectReleaseSnapshot(nextData);
  const isInitial = !releaseWatcherState.hasBaseline;
  const newTags = [];
  const updatedTags = [];

  if (!isInitial) {
    for (const tag of snap.tags) {
      if (!releaseWatcherState.knownTags.has(tag)) {
        newTags.push(tag);
      }
    }
    for (const key of snap.assetKeys) {
      if (!releaseWatcherState.knownAssetKeys.has(key)) {
        const tag = key.split('|')[1] || '';
        if (tag && !newTags.includes(tag) && !updatedTags.includes(tag)) {
          updatedTags.push(tag);
        }
      }
    }
  }

  const changed = !isInitial && (
    newTags.length > 0 ||
    updatedTags.length > 0 ||
    snap.assetKeys.size !== releaseWatcherState.knownAssetKeys.size
  );

  releaseWatcherState.hasBaseline = true;
  releaseWatcherState.knownTags = snap.tags;
  releaseWatcherState.knownAssetKeys = snap.assetKeys;
  latestReleasesData = nextData;

  const checkedAt = new Date(releaseWatcherState.lastCheckedAt).toISOString();
  sendToRenderer('larp:releasesSyncStatus', { state: 'watching', checkedAt, source });

  if (changed || newTags.length > 0 || updatedTags.length > 0) {
    if (newTags.length > 0) {
      appendLog('info', `พบเวอร์ชัน LarpCity ใหม่บน git.larpcity.xyz: ${newTags.join(', ')}`);
      scheduleFollowUpReleaseChecks();
    } else if (updatedTags.length > 0) {
      appendLog('info', `อัปเดตไฟล์แพ็กเกจเพิ่มเติมสำหรับเวอร์ชัน: ${updatedTags.join(', ')}`);
    }

    sendToRenderer('larp:releasesUpdated', {
      data: nextData,
      newTags,
      updatedTags,
      checkedAt,
      source
    });
  }

  return { data: nextData, newTags, updatedTags, changed, checkedAt };
}

function syncReleasesLive(options = {}) {
  if (activeReleaseSyncPromise) {
    return activeReleaseSyncPromise;
  }
  activeReleaseSyncPromise = runReleaseSync(options).finally(() => {
    activeReleaseSyncPromise = null;
  });
  return activeReleaseSyncPromise;
}

function scheduleNextReleasePoll() {
  if (releaseWatcherState.timer) {
    clearTimeout(releaseWatcherState.timer);
    releaseWatcherState.timer = null;
  }
  if (!mainWindow || mainWindow.isDestroyed()) return;

  const isFocused = mainWindow.isVisible() && !mainWindow.isMinimized() && mainWindow.isFocused();
  const intervalMs = isFocused ? 12000 : 45000;

  releaseWatcherState.timer = setTimeout(async () => {
    try {
      await syncReleasesLive({ source: 'poll' });
    } catch {
      sendToRenderer('larp:releasesSyncStatus', {
        state: 'retrying',
        checkedAt: new Date().toISOString(),
        source: 'poll'
      });
    } finally {
      scheduleNextReleasePoll();
    }
  }, intervalMs);
}

function stopReleaseWatcher() {
  if (releaseWatcherState.timer) {
    clearTimeout(releaseWatcherState.timer);
    releaseWatcherState.timer = null;
  }
  clearFollowUpReleaseTimers();
}

async function checkAppUpdateNow({ silent = true } = {}) {
  try {
    const res = await checkForLauncherUpdate({ currentVersion: APP_VERSION });
    const nextStatus = {
      ...res,
      state: res.updateAvailable ? 'available' : 'up-to-date'
    };
    const newlyFound = res.updateAvailable && (
      !appUpdateState.status?.updateAvailable ||
      appUpdateState.status?.tagName !== res.tagName
    );
    appUpdateState.status = nextStatus;
    sendToRenderer('appUpdate:status', nextStatus);
    if (newlyFound) {
      appendLog('info', `พบ BPAG Launcher เวอร์ชันใหม่ ${res.tagName} บน GitHub (เวอร์ชันปัจจุบัน v${APP_VERSION})`);
    }
    return nextStatus;
  } catch (err) {
    if (!silent) {
      appendLog('warn', `ตรวจสอบอัปเดต BPAG Launcher ไม่สำเร็จ: ${err.message}`);
    }
    return appUpdateState.status;
  }
}

function startAppUpdateWatcher() {
  if (appUpdateState.initialTimer) clearTimeout(appUpdateState.initialTimer);
  if (appUpdateState.timer) clearInterval(appUpdateState.timer);
  appUpdateState.initialTimer = setTimeout(() => {
    checkAppUpdateNow({ silent: true }).catch(() => {});
  }, 2500);
  appUpdateState.timer = setInterval(() => {
    checkAppUpdateNow({ silent: true }).catch(() => {});
  }, 15 * 60 * 1000);
}

function stopAppUpdateWatcher() {
  if (appUpdateState.initialTimer) {
    clearTimeout(appUpdateState.initialTimer);
    appUpdateState.initialTimer = null;
  }
  if (appUpdateState.timer) {
    clearInterval(appUpdateState.timer);
    appUpdateState.timer = null;
  }
}

app.whenReady().then(() => {
  if (process.platform === 'win32') {
    app.setAppUserModelId('com.bpag.launcher');
  }
  const projectRoot = path.resolve(__dirname, '..', '..');
  defaultInstallDir = app.isPackaged
    ? path.join(app.getPath('userData'), 'game-client')
    : path.join(projectRoot, 'game-client');
  defaultCoverPath = path.join(projectRoot, 'assets', 'default-cover.jpg');
  defaultLarpDir = app.isPackaged
    ? path.join(process.resourcesPath, 'Larp')
    : path.join(projectRoot, 'runtime', 'Larp');

  persistentSaveDir = path.join(app.getPath('userData'), 'game-saves');
  saveBackupDir = path.join(app.getPath('userData'), 'game-saves-backup');
  configFilePath = path.join(app.getPath('userData'), 'launcher-config.json');
  let rawHadLarpDir = false;

  if (fs.existsSync(configFilePath)) {
    try {
      const parsedRaw = JSON.parse(fs.readFileSync(configFilePath, 'utf8'));
      rawHadLarpDir = typeof parsedRaw?.larpDir === 'string' && parsedRaw.larpDir.trim().length > 0;
    } catch {
      rawHadLarpDir = false;
    }
  } else {
    const legacyCandidates = [
      path.join(app.getPath('appData'), 'bpag-launcher', 'launcher-config.json'),
      path.join(app.getPath('appData'), 'aetheria-game-launcher', 'launcher-config.json')
    ];
    for (const legacyPath of legacyCandidates) {
      if (legacyPath !== configFilePath && fs.existsSync(legacyPath)) {
        try {
          const legacyData = JSON.parse(fs.readFileSync(legacyPath, 'utf8'));
          rawHadLarpDir = typeof legacyData?.larpDir === 'string' && legacyData.larpDir.trim().length > 0;
          if (legacyData && legacyData.gameName === 'AETHERIA CHRONICLES') {
            legacyData.gameName = 'BPAG Launcher';
          }
          saveConfig(configFilePath, legacyData, defaultInstallDir, defaultLarpDir);
          break;
        } catch {
          // Ignore malformed legacy config
        }
      }
    }
  }

  currentConfig = loadConfig(configFilePath, defaultInstallDir, defaultLarpDir);

  let needsSave = false;
  const updated = { ...currentConfig };

  if (!updated.installDir) {
    updated.installDir = defaultInstallDir;
    needsSave = true;
  }

  if (updated.larpDir) {
    const normalizedLarp = normalizeLarpDir(updated.larpDir);
    if (normalizedLarp !== updated.larpDir) {
      updated.larpDir = normalizedLarp;
      needsSave = true;
    }
  }

  const bundledLarpExists = fs.existsSync(path.join(defaultLarpDir, 'bin', 'larp.exe'));
  const currentLarpExeExists = updated.larpDir && fs.existsSync(path.join(updated.larpDir, 'bin', 'larp.exe'));
  const wasPointingToDownloads = updated.larpDir && updated.larpDir.toLowerCase().includes('\\downloads\\larp-');

  // Prefer the launcher's built-in Larp folder so Larp stays installed inside the launcher
  if (bundledLarpExists && (!rawHadLarpDir || !currentLarpExeExists || wasPointingToDownloads)) {
    const bundledInfo = inspectLarpRuntime(defaultLarpDir);
    const bundledVer = bundledInfo.shortVersion || 'v1.3.0';
    updated.larpDir = defaultLarpDir;
    updated.enginePreset = 'larp';
    updated.gameSubtitle = `LarpCity ${bundledVer} • Built-in Runtime`;
    needsSave = true;
  }

  if (updated.enginePreset === 'larp' && updated.larpDir) {
    // Clean up if larp.exe was accidentally saved as the game executable earlier
    if (updated.executablePath && path.basename(updated.executablePath).toLowerCase() === 'larp.exe') {
      updated.executablePath = '';
      needsSave = true;
    }

    if (!updated.executablePath || !fs.existsSync(updated.executablePath)) {
      const detectedGameExe = autoDetectGameExe(updated.larpDir);
      if (detectedGameExe) {
        updated.executablePath = detectedGameExe;
        updated.installDir = path.dirname(detectedGameExe);
        needsSave = true;
      }
    }
  }

  if (process.env.BPAG_SKIP_SHORTCUTS !== '1') {
    const shortcutRes = createOrUpdateWindowsShortcuts({
      app,
      shell,
      projectRoot,
      currentConfig: updated,
      force: false
    });
    if (!shortcutRes.skipped && shortcutRes.ok && shortcutRes.targetKey) {
      updated.shortcutRegisteredExe = shortcutRes.targetKey;
      needsSave = true;
    }
  }

  if (needsSave) {
    currentConfig = saveConfig(configFilePath, updated, defaultInstallDir, defaultLarpDir);
  }

  if (currentConfig?.enginePreset === 'larp' && currentConfig?.larpDir) {
    syncConfiguredSaveLocations(currentConfig);
  }

  registerIpcHandlers();
  createWindow();
  scheduleNextReleasePoll();
  startAppUpdateWatcher();

  discordRpcClient = createDiscordRpcClient({
    onStatusChange: (status) => sendToRenderer('discord:status', status),
    onLog: (level, msg) => appendLog(level, msg)
  });
  if (process.env.BPAG_SKIP_SHORTCUTS !== '1') {
    discordRpcClient.configure(currentConfig);
  }

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

app.on('before-quit', () => {
  stopReleaseWatcher();
  stopAppUpdateWatcher();
  discordRpcClient?.stop();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
