const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const {
  loadConfig,
  saveConfig,
  inspectExecutable,
  resolveCoverUrl
} = require('../src/main/configStore');

test('configStore persists and clamps resolution, RAM, and fixed cover URL', () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'launcher-cfg-'));
  const cfgPath = path.join(tempDir, 'launcher-config.json');
  const fakeExe = path.join(tempDir, 'MyGame.exe');
  const defaultCover = path.join(tempDir, 'default.jpg');
  fs.writeFileSync(fakeExe, 'MZ');
  fs.writeFileSync(defaultCover, 'jpg');

  try {
    const initial = loadConfig(cfgPath, tempDir, path.join(tempDir, 'Larp'));
    assert.equal(initial.installDir, tempDir);
    assert.equal(initial.enginePreset, 'larp');
    assert.equal(initial.larpConsole, 'series-s');
    assert.equal(initial.larpDisplayMode, 'auto');
    assert.equal(initial.larpResolution, 'auto');
    assert.ok(resolveCoverUrl(defaultCover).startsWith('file:///'));
    assert.equal(resolveCoverUrl(path.join(tempDir, 'missing.jpg')), '');

    const saved = saveConfig(cfgPath, {
      executablePath: fakeExe,
      resolution: { width: 100, height: 99999, preset: 'custom' },
      ramMb: 128,
      displayMode: 'fullscreen',
      enginePreset: 'unreal',
      lastInstalledLarp: {
        tagName: 'v1.3.1-rc.1',
        vendor: 'nvidia',
        packageType: 'full',
        assetName: 'larp-v1.3.1-rc.1-windows-FULL.zip',
        larpDir: path.join(tempDir, 'Larp')
      }
    }, tempDir, path.join(tempDir, 'Larp'));

    assert.equal(saved.resolution.width, 640);
    assert.equal(saved.resolution.height, 4320);
    assert.equal(saved.ramMb, 512);
    assert.equal(saved.displayMode, 'fullscreen');
    assert.equal(saved.lastInstalledLarp.tagName, 'v1.3.1-rc.1');
    assert.equal(saved.lastInstalledLarp.packageType, 'full');

    const reloaded = loadConfig(cfgPath, tempDir, path.join(tempDir, 'Larp'));
    assert.equal(reloaded.executablePath, fakeExe);
    assert.equal(reloaded.lastInstalledLarp.larpDir, path.join(tempDir, 'Larp'));

    const exeInfo = inspectExecutable(fakeExe);
    assert.equal(exeInfo.valid, true);
    assert.equal(exeInfo.isExeExtension, true);

    const missingInfo = inspectExecutable(path.join(tempDir, 'missing.exe'));
    assert.equal(missingInfo.configured, true);
    assert.equal(missingInfo.valid, false);
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});
