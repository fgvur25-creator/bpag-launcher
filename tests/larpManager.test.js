const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { execFileSync } = require('node:child_process');
const {
  autoDetectGameExe,
  normalizeLarpDir,
  inspectLarpRuntime,
  syncLarpConfigFiles,
  ensureControlsIni,
  readLarpGameDirTxt,
  importFromOldLarpFolder,
  importLarpZip,
  needsNvProfileElevation,
  buildElevatedNvProfilePsScript,
  runNvProfile
} = require('../src/main/larpManager');

test('larpManager normalizes Larp, bin, outer folder, and larp.exe paths', () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'larp-norm-'));
  const outerDir = path.join(tempDir, 'larp-v1.3.0-rc.1-windows-FULL');
  const larpDir = path.join(outerDir, 'Larp');
  const binDir = path.join(larpDir, 'bin');
  const larpExe = path.join(binDir, 'larp.exe');

  fs.mkdirSync(binDir, { recursive: true });
  fs.writeFileSync(larpExe, 'MZ');

  try {
    assert.equal(normalizeLarpDir(larpDir), larpDir);
    assert.equal(normalizeLarpDir(binDir), larpDir);
    assert.equal(normalizeLarpDir(outerDir), larpDir);
    assert.equal(normalizeLarpDir(larpExe), larpDir);
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

test('larpManager inspects runtime and syncs options.ini, game-dir.txt, and controls.ini', () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'larp-mgr-'));
  const larpDir = path.join(tempDir, 'Larp');
  const binDir = path.join(larpDir, 'bin');
  const gameDir = path.join(tempDir, 'Game');
  const gameExe = path.join(gameDir, 'game_scarlett_master.exe');

  fs.mkdirSync(binDir, { recursive: true });
  fs.mkdirSync(gameDir, { recursive: true });
  fs.writeFileSync(path.join(binDir, 'larp.exe'), 'MZ');
  fs.writeFileSync(path.join(larpDir, 'BUILD.txt'), 'LarpCity v1.3.0-rc.1 - Windows NVIDIA (FULL)\n');
  fs.writeFileSync(path.join(larpDir, 'controls.example.ini'), 'profile = classic\n');
  fs.writeFileSync(gameExe, 'MZ');

  try {
    syncLarpConfigFiles(larpDir, {
      executablePath: gameExe,
      larpFrameRate: '40',
      larpStreamBudget: '3000'
    });

    assert.equal(readLarpGameDirTxt(larpDir), gameDir);
    const optionsTxt = fs.readFileSync(path.join(larpDir, 'options.ini'), 'utf8');
    assert.match(optionsTxt, /frame_rate = 40/);
    assert.match(optionsTxt, /stream_budget = 3000/);
    assert.equal(fs.existsSync(path.join(larpDir, 'cache')), true);
    assert.equal(fs.existsSync(path.join(larpDir, 'data')), true);
    assert.equal(fs.existsSync(path.join(larpDir, 'logs')), true);

    const controlsPath = ensureControlsIni(larpDir);
    assert.equal(fs.existsSync(controlsPath), true);

    const info = inspectLarpRuntime(larpDir, gameExe);
    assert.equal(info.hasLarpExe, true);
    assert.equal(info.hasGameExe, true);
    assert.equal(info.isScarlettMaster, true);
    assert.equal(info.readyToLaunch, true);
    assert.match(info.buildVersionLine, /LarpCity v1\.3\.0-rc\.1/);
    assert.equal(info.shortVersion, 'v1.3.0-rc.1');
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

test('larpManager imports saves, shader cache, and configs from an older Larp folder', () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'larp-migrate-'));
  const oldLarp = path.join(tempDir, 'OldLarp');
  const newLarp = path.join(tempDir, 'NewLarp');

  fs.mkdirSync(path.join(oldLarp, 'bin'), { recursive: true });
  fs.mkdirSync(path.join(oldLarp, 'data'), { recursive: true });
  fs.mkdirSync(path.join(oldLarp, 'cache'), { recursive: true });
  fs.writeFileSync(path.join(oldLarp, 'bin', 'larp.exe'), 'MZ');
  fs.writeFileSync(path.join(oldLarp, 'data', 'save01.dat'), 'SAVE');
  fs.writeFileSync(path.join(oldLarp, 'cache', 'shaders.bin'), 'CACHE');
  fs.writeFileSync(path.join(oldLarp, 'controls.ini'), 'profile = modern\n');
  fs.writeFileSync(path.join(oldLarp, 'game-dir.txt'), 'D:\\Games\\Scarlett\n');

  fs.mkdirSync(path.join(newLarp, 'bin'), { recursive: true });
  fs.writeFileSync(path.join(newLarp, 'bin', 'larp.exe'), 'MZ');

  try {
    const res = importFromOldLarpFolder(oldLarp, newLarp);
    assert.ok(res.copiedItems.includes('data\\'));
    assert.ok(res.copiedItems.includes('cache\\'));
    assert.ok(res.copiedItems.includes('controls.ini'));
    assert.ok(res.copiedItems.includes('game-dir.txt'));
    assert.equal(fs.readFileSync(path.join(newLarp, 'data', 'save01.dat'), 'utf8'), 'SAVE');
    assert.equal(fs.readFileSync(path.join(newLarp, 'cache', 'shaders.bin'), 'utf8'), 'CACHE');
    assert.equal(readLarpGameDirTxt(newLarp), 'D:\\Games\\Scarlett');
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

test('larpManager autoDetectGameExe locates game_scarlett_master.exe from custom roots or game-dir.txt', () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'larp-find-'));
  const larpDir = path.join(tempDir, 'Larp');
  const nestedGameDir = path.join(tempDir, 'TeraBoxDownload', 'GTA6.Xbox.v1.0.2.5');
  const scarlettExe = path.join(nestedGameDir, 'game_scarlett_master.exe');

  fs.mkdirSync(larpDir, { recursive: true });
  fs.mkdirSync(nestedGameDir, { recursive: true });
  fs.writeFileSync(scarlettExe, 'MZ');

  try {
    const foundByScan = autoDetectGameExe(larpDir, [tempDir]);
    assert.equal(foundByScan, scarlettExe);

    fs.writeFileSync(path.join(larpDir, 'game-dir.txt'), `${nestedGameDir}\n`, 'utf8');
    const foundByTxt = autoDetectGameExe(larpDir, []);
    assert.equal(foundByTxt, scarlettExe);

    fs.mkdirSync(path.join(larpDir, 'bin'), { recursive: true });
    fs.writeFileSync(path.join(larpDir, 'bin', 'larp.exe'), 'MZ');
    fs.writeFileSync(path.join(larpDir, 'controls.example.ini'), 'profile = classic\n');
    syncLarpConfigFiles(larpDir, { executablePath: scarlettExe, larpFrameRate: '60', larpStreamBudget: 'default' });
    assert.equal(readLarpGameDirTxt(larpDir), nestedGameDir);
    assert.equal(fs.existsSync(path.join(larpDir, 'controls.ini')), true);
    assert.equal(fs.existsSync(path.join(larpDir, 'options.ini')), true);
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

test('larpManager importLarpZip extracts real zip while preserving user saves and cache', async () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'larp-zip-'));
  const srcRoot = path.join(tempDir, 'src');
  const srcLarp = path.join(srcRoot, 'Larp');
  const zipPath = path.join(tempDir, 'larp-v1.3.0-windows-FULL.zip');
  const targetLarp = path.join(tempDir, 'target', 'Larp');

  fs.mkdirSync(path.join(srcLarp, 'bin'), { recursive: true });
  fs.writeFileSync(path.join(srcLarp, 'bin', 'larp.exe'), 'NEW_EXE');
  fs.writeFileSync(path.join(srcLarp, 'BUILD.txt'), 'LarpCity v1.3.0 - Windows NVIDIA (FULL)\n');

  fs.mkdirSync(path.join(targetLarp, 'bin', 'mods'), { recursive: true });
  fs.mkdirSync(path.join(targetLarp, 'bin', 'menyooStuff', 'plugins'), { recursive: true });
  fs.mkdirSync(path.join(targetLarp, 'data'), { recursive: true });
  fs.writeFileSync(path.join(targetLarp, 'bin', 'larp.exe'), 'OLD_EXE');
  fs.writeFileSync(path.join(targetLarp, 'bin', 'old-vendor.dll'), 'OLD_DLL');
  fs.writeFileSync(path.join(targetLarp, 'bin', 'mods', 'ThaiHost.dll'), 'THAI_HOST');
  fs.writeFileSync(path.join(targetLarp, 'bin', 'menyooStuff', 'plugins', 'gta6_thai.dll'), 'THAI_PLUGIN');
  fs.writeFileSync(path.join(targetLarp, 'data', 'save.dat'), 'MY_SAVE');

  execFileSync(
    'powershell.exe',
    [
      '-NoProfile',
      '-Command',
      'Add-Type -AssemblyName System.IO.Compression.FileSystem; [System.IO.Compression.ZipFile]::CreateFromDirectory($env:Z_SRC, $env:Z_OUT)'
    ],
    {
      windowsHide: true,
      env: { ...process.env, Z_SRC: srcRoot, Z_OUT: zipPath }
    }
  );

  try {
    const info = await importLarpZip(zipPath, targetLarp, { packageType: 'full' });
    assert.equal(info.hasLarpExe, true);
    assert.equal(info.shortVersion, 'v1.3.0');
    assert.equal(info.detectedVendor, 'nvidia');
    assert.equal(fs.readFileSync(path.join(targetLarp, 'bin', 'larp.exe'), 'utf8'), 'NEW_EXE');
    assert.equal(fs.existsSync(path.join(targetLarp, 'bin', 'old-vendor.dll')), false);
    assert.equal(fs.readFileSync(path.join(targetLarp, 'bin', 'mods', 'ThaiHost.dll'), 'utf8'), 'THAI_HOST');
    assert.equal(fs.readFileSync(path.join(targetLarp, 'bin', 'menyooStuff', 'plugins', 'gta6_thai.dll'), 'utf8'), 'THAI_PLUGIN');
    assert.equal(fs.readFileSync(path.join(targetLarp, 'data', 'save.dat'), 'utf8'), 'MY_SAVE');
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

test('needsNvProfileElevation detects driver -137 admin error and quotes spaced paths safely', () => {
  assert.equal(
    needsNvProfileElevation('Error: NvAPI_DRS_SetSetting: the driver refused the change (-137): run this from an administrator prompt'),
    true
  );
  assert.equal(needsNvProfileElevation('Access is denied'), true);
  assert.equal(needsNvProfileElevation('Set shader cache size to 2048 MB'), false);

  const script = buildElevatedNvProfilePsScript(
    "C:\\Program Files\\BPAG's Launcher\\resources\\Larp\\bin\\larp.exe",
    "C:\\Program Files\\BPAG's Launcher\\resources\\Larp",
    "C:\\Temp\\nv out.log"
  );
  assert.match(script, /BPAG''s Launcher/);
  assert.match(script, /'nv-profile' '--mb' '2048'/);
});

test('runNvProfile triggers elevated runner automatically on -137 error and handles UAC cancel', async () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'larp-nv-test-'));
  const larpDir = path.join(tempDir, 'Larp');
  fs.mkdirSync(path.join(larpDir, 'bin'), { recursive: true });
  fs.writeFileSync(path.join(larpDir, 'bin', 'larp.exe'), 'FAKE_EXE');

  try {
    let elevatedCalled = 0;
    const resOk = await runNvProfile(larpDir, {
      execFn: (_exe, _args, _opts, cb) => {
        cb(
          new Error('exit 1'),
          '',
          'Error: NvAPI_DRS_SetSetting: the driver refused the change (-137): run this from an administrator prompt'
        );
      },
      elevatedRunner: async (exe, dir, mb) => {
        elevatedCalled += 1;
        assert.equal(exe, path.join(larpDir, 'bin', 'larp.exe'));
        assert.equal(dir, larpDir);
        assert.equal(mb, 2048);
        return { ok: true, elevated: true, output: 'Shader cache set to 2048 MB' };
      }
    });
    assert.equal(elevatedCalled, 1);
    assert.equal(resOk.ok, true);
    assert.equal(resOk.elevated, true);

    const resCanceled = await runNvProfile(larpDir, {
      execFn: (_exe, _args, _opts, cb) => {
        cb(new Error('exit 1'), '', 'driver refused the change (-137)');
      },
      elevatedRunner: async () => ({
        ok: false,
        elevated: true,
        canceled: true,
        error: 'ยกเลิกการขอสิทธิ์ Administrator'
      })
    });
    assert.equal(resCanceled.ok, false);
    assert.equal(resCanceled.canceled, true);
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

test('larpManager supports VODKA runtime updates while preserving DLSS, saves, and Thai mod', async () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vodka-zip-'));
  const srcRoot = path.join(tempDir, 'vodka-src');
  const zipPath = path.join(tempDir, 'vodka-win64.zip');
  const targetLarp = path.join(tempDir, 'target', 'Larp');

  fs.mkdirSync(path.join(srcRoot, 'shader-replace'), { recursive: true });
  fs.writeFileSync(path.join(srcRoot, 'vodka.exe'), 'VODKA_077');
  fs.writeFileSync(path.join(srcRoot, 'vodka-launcher.exe'), 'SHOULD_SKIP');
  fs.writeFileSync(path.join(srcRoot, 'shader-replace', 'new.dxil'), 'NEW_SHADER');

  fs.mkdirSync(path.join(targetLarp, 'bin', 'dlss'), { recursive: true });
  fs.mkdirSync(path.join(targetLarp, 'bin', 'mods'), { recursive: true });
  fs.mkdirSync(path.join(targetLarp, 'bin', 'menyooStuff', 'plugins'), { recursive: true });
  fs.mkdirSync(path.join(targetLarp, 'bin', 'shader-replace'), { recursive: true });
  fs.mkdirSync(path.join(targetLarp, 'data'), { recursive: true });
  fs.writeFileSync(path.join(targetLarp, 'bin', 'vodka.exe'), 'VODKA_075');
  fs.writeFileSync(path.join(targetLarp, 'bin', 'dlss', 'nvngx_dlss.dll'), 'DLSS');
  fs.writeFileSync(path.join(targetLarp, 'bin', 'mods', 'ThaiHost.dll'), 'THAI_HOST');
  fs.writeFileSync(path.join(targetLarp, 'bin', 'menyooStuff', 'plugins', 'gta6_thai.dll'), 'THAI_DLL');
  fs.writeFileSync(path.join(targetLarp, 'bin', 'shader-replace', 'retired.dxil'), 'OLD_SHADER');
  fs.writeFileSync(path.join(targetLarp, 'data', 'save.dat'), 'MY_SAVE');

  execFileSync(
    'powershell.exe',
    [
      '-NoProfile',
      '-Command',
      'Add-Type -AssemblyName System.IO.Compression.FileSystem; [System.IO.Compression.ZipFile]::CreateFromDirectory($env:VZ_SRC, $env:VZ_OUT)'
    ],
    {
      windowsHide: true,
      env: { ...process.env, VZ_SRC: srcRoot, VZ_OUT: zipPath }
    }
  );

  try {
    const info = await importLarpZip(zipPath, targetLarp, { tagName: 'v0.7.7' });
    assert.equal(info.hasLarpExe, true);
    assert.equal(info.runtimeKind, 'vodka');
    assert.equal(info.shortVersion, 'v0.7.7');
    assert.equal(fs.readFileSync(path.join(targetLarp, 'bin', 'vodka.exe'), 'utf8'), 'VODKA_077');
    assert.equal(fs.existsSync(path.join(targetLarp, 'bin', 'vodka-launcher.exe')), false);
    assert.equal(fs.existsSync(path.join(targetLarp, 'bin', 'shader-replace', 'new.dxil')), true);
    assert.equal(fs.existsSync(path.join(targetLarp, 'bin', 'shader-replace', 'retired.dxil')), false);
    assert.equal(fs.readFileSync(path.join(targetLarp, 'bin', 'dlss', 'nvngx_dlss.dll'), 'utf8'), 'DLSS');
    assert.equal(fs.readFileSync(path.join(targetLarp, 'bin', 'mods', 'ThaiHost.dll'), 'utf8'), 'THAI_HOST');
    assert.equal(fs.readFileSync(path.join(targetLarp, 'bin', 'menyooStuff', 'plugins', 'gta6_thai.dll'), 'utf8'), 'THAI_DLL');
    assert.equal(fs.readFileSync(path.join(targetLarp, 'data', 'save.dat'), 'utf8'), 'MY_SAVE');
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});
