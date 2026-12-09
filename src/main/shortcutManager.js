const fs = require('fs');
const path = require('path');

function resolveShortcutTarget({ app, projectRoot }) {
  if (app.isPackaged) {
    const exePath = path.resolve(app.getPath('exe'));
    const resIcon = path.join(process.resourcesPath || path.dirname(exePath), 'app', 'assets', 'bpag-icon.ico');
    return {
      target: exePath,
      args: '',
      cwd: path.dirname(exePath),
      icon: fs.existsSync(resIcon) ? resIcon : exePath,
      iconIndex: 0
    };
  }

  const rootDir = path.resolve(projectRoot);
  const launcherExe = path.join(rootDir, 'BPAG Launcher.exe');
  const devIcon = path.join(rootDir, 'assets', 'bpag-icon.ico');
  const icon = fs.existsSync(devIcon) ? devIcon : (fs.existsSync(launcherExe) ? launcherExe : process.execPath);

  if (fs.existsSync(launcherExe)) {
    return {
      target: launcherExe,
      args: '',
      cwd: rootDir,
      icon,
      iconIndex: 0
    };
  }

  return {
    target: process.execPath,
    args: `"${rootDir}"`,
    cwd: rootDir,
    icon,
    iconIndex: 0
  };
}

function getWindowsShortcutPaths(app) {
  const desktopDir = app.getPath('desktop');
  const startProgramsDir = path.join(app.getPath('appData'), 'Microsoft', 'Windows', 'Start Menu', 'Programs');
  return {
    desktopPath: path.join(desktopDir, 'BPAG Launcher.lnk'),
    startMenuPath: path.join(startProgramsDir, 'BPAG Launcher.lnk')
  };
}

function createOrUpdateWindowsShortcuts({
  app,
  shell,
  projectRoot,
  currentConfig = {},
  force = false,
  shortcutPaths = null
}) {
  if (process.platform !== 'win32') {
    return { ok: false, skipped: true, error: 'รองรับเฉพาะระบบปฏิบัติการ Windows' };
  }

  const resolved = resolveShortcutTarget({ app, projectRoot });
  const targetKey = `${resolved.target}|${resolved.args}`.toLowerCase();
  const prevKey = String(currentConfig?.shortcutRegisteredExe || '').toLowerCase();
  const paths = shortcutPaths || getWindowsShortcutPaths(app);

  const missingStartMenu = !fs.existsSync(paths.startMenuPath);
  const pathChanged = !prevKey || prevKey !== targetKey;

  if (!force && !pathChanged && !missingStartMenu) {
    return {
      ok: true,
      skipped: true,
      targetKey,
      desktopPath: paths.desktopPath,
      startMenuPath: paths.startMenuPath
    };
  }

  const linkOptions = {
    target: resolved.target,
    args: resolved.args,
    cwd: resolved.cwd,
    description: 'BPAG Launcher - Built-in LarpCity Game Launcher',
    icon: resolved.icon,
    iconIndex: resolved.iconIndex,
    appUserModelId: 'com.bpag.launcher'
  };

  const results = {};
  for (const [label, linkPath] of [['desktop', paths.desktopPath], ['startMenu', paths.startMenuPath]]) {
    try {
      fs.mkdirSync(path.dirname(linkPath), { recursive: true });
      const written = shell.writeShortcutLink(linkPath, 'create', linkOptions);
      results[label] = Boolean(written) && fs.existsSync(linkPath);
    } catch {
      results[label] = false;
    }
  }

  const anyCreated = results.desktop || results.startMenu;
  return {
    ok: anyCreated,
    skipped: false,
    targetKey,
    results,
    desktopPath: paths.desktopPath,
    startMenuPath: paths.startMenuPath,
    error: anyCreated ? '' : 'ไม่สามารถสร้างไฟล์ Shortcut บน Windows ได้'
  };
}

module.exports = {
  resolveShortcutTarget,
  getWindowsShortcutPaths,
  createOrUpdateWindowsShortcuts
};
