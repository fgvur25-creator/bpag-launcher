const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const {
  resolveShortcutTarget,
  getWindowsShortcutPaths,
  createOrUpdateWindowsShortcuts
} = require('../src/main/shortcutManager');

test('resolveShortcutTarget prefers BPAG Launcher.exe in dev root and app.getPath(exe) when packaged', () => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'bpag-sc-root-'));
  const fakeLauncherExe = path.join(tempRoot, 'BPAG Launcher.exe');
  const fakeAssets = path.join(tempRoot, 'assets');
  fs.mkdirSync(fakeAssets, { recursive: true });
  fs.writeFileSync(fakeLauncherExe, 'EXE');
  fs.writeFileSync(path.join(fakeAssets, 'bpag-icon.ico'), 'ICO');

  try {
    const devResolved = resolveShortcutTarget({
      app: { isPackaged: false, getPath: () => '' },
      projectRoot: tempRoot
    });
    assert.equal(devResolved.target, fakeLauncherExe);
    assert.equal(devResolved.args, '');
    assert.equal(devResolved.icon, path.join(fakeAssets, 'bpag-icon.ico'));

    const pkgExe = path.join(tempRoot, 'dist', 'BPAG Launcher.exe');
    const pkgResolved = resolveShortcutTarget({
      app: { isPackaged: true, getPath: (k) => (k === 'exe' ? pkgExe : '') },
      projectRoot: tempRoot
    });
    assert.equal(pkgResolved.target, pkgExe);
    assert.equal(pkgResolved.args, '');
  } finally {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
});

test('createOrUpdateWindowsShortcuts writes Desktop and Start Menu shortcuts and skips redundant writes', () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bpag-sc-links-'));
  const desktopDir = path.join(tempDir, 'Desktop');
  const appDataDir = path.join(tempDir, 'AppData');
  const projectDir = path.join(tempDir, 'App');
  fs.mkdirSync(projectDir, { recursive: true });
  fs.writeFileSync(path.join(projectDir, 'BPAG Launcher.exe'), 'EXE');

  const fakeApp = {
    isPackaged: false,
    getPath: (key) => {
      if (key === 'desktop') return desktopDir;
      if (key === 'appData') return appDataDir;
      return tempDir;
    }
  };

  const writtenCalls = [];
  const fakeShell = {
    writeShortcutLink: (linkPath, op, opts) => {
      writtenCalls.push({ linkPath, op, opts });
      fs.writeFileSync(linkPath, JSON.stringify(opts));
      return true;
    }
  };

  try {
    const expectedPaths = getWindowsShortcutPaths(fakeApp);
    assert.equal(expectedPaths.desktopPath, path.join(desktopDir, 'BPAG Launcher.lnk'));
    assert.equal(
      expectedPaths.startMenuPath,
      path.join(appDataDir, 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'BPAG Launcher.lnk')
    );

    const first = createOrUpdateWindowsShortcuts({
      app: fakeApp,
      shell: fakeShell,
      projectRoot: projectDir,
      currentConfig: {}
    });

    assert.equal(first.ok, true);
    assert.equal(first.skipped, false);
    assert.equal(writtenCalls.length, 2);
    assert.equal(fs.existsSync(expectedPaths.desktopPath), true);
    assert.equal(fs.existsSync(expectedPaths.startMenuPath), true);
    assert.equal(writtenCalls[0].opts.appUserModelId, 'com.bpag.launcher');

    // Second run with same registered target should skip unless force: true
    const second = createOrUpdateWindowsShortcuts({
      app: fakeApp,
      shell: fakeShell,
      projectRoot: projectDir,
      currentConfig: { shortcutRegisteredExe: first.targetKey }
    });
    assert.equal(second.skipped, true);
    assert.equal(writtenCalls.length, 2);

    // Forced call recreates both shortcuts
    const forced = createOrUpdateWindowsShortcuts({
      app: fakeApp,
      shell: fakeShell,
      projectRoot: projectDir,
      currentConfig: { shortcutRegisteredExe: first.targetKey },
      force: true
    });
    assert.equal(forced.skipped, false);
    assert.equal(writtenCalls.length, 4);
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});
