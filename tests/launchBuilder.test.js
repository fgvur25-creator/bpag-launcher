const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const {
  parseLaunchArgs,
  buildLaunchSpec
} = require('../src/main/launchBuilder');

test('parseLaunchArgs parses quoted and unquoted arguments safely', () => {
  const args = parseLaunchArgs('-dx11 --server "127.0.0.1:7777" --title \'My Game\' -name "A\\"B"');
  assert.deepEqual(args, [
    '-dx11',
    '--server',
    '127.0.0.1:7777',
    '--title',
    'My Game',
    '-name',
    'A"B'
  ]);
  assert.deepEqual(parseLaunchArgs('   '), []);
});

test('buildLaunchSpec generates engine-specific flags and validates executable', () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'launcher-spec-'));
  const fakeExe = path.join(tempDir, 'TestGame.exe');
  fs.writeFileSync(fakeExe, 'MZ');

  try {
    const unitySpec = buildLaunchSpec({
      executablePath: fakeExe,
      installDir: tempDir,
      resolution: { width: 2560, height: 1440 },
      displayMode: 'borderless',
      ramMb: 4096,
      enginePreset: 'unity',
      passResolutionArgs: true,
      passRamArgs: true,
      launchArgs: '-skipintro'
    });

    assert.equal(unitySpec.valid, true);
    assert.deepEqual(unitySpec.args, [
      '-screen-width', '2560',
      '-screen-height', '1440',
      '-screen-fullscreen', '0',
      '-popupwindow',
      '--max-memory=4096',
      '-skipintro'
    ]);
    assert.equal(unitySpec.env.LAUNCHER_MAX_RAM_MB, '4096');
    assert.equal(unitySpec.env.LAUNCHER_RES_WIDTH, '2560');

    const javaSpec = buildLaunchSpec({
      executablePath: fakeExe,
      installDir: tempDir,
      resolution: { width: 1280, height: 720 },
      displayMode: 'fullscreen',
      ramMb: 8192,
      enginePreset: 'java',
      passResolutionArgs: false,
      passRamArgs: true,
      launchArgs: ''
    });

    assert.deepEqual(javaSpec.args, ['-Xmx8192M', '-Xms4096M']);

    const missingSpec = buildLaunchSpec({
      executablePath: path.join(tempDir, 'DoesNotExist.exe')
    });
    assert.equal(missingSpec.valid, false);
    assert.ok(missingSpec.errors.length > 0);
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

test('buildLaunchSpec builds LarpCity run command, flags, and LARP_* env variables', () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'launcher-larp-'));
  const larpDir = path.join(tempDir, 'Larp');
  const binDir = path.join(larpDir, 'bin');
  const gameDir = path.join(tempDir, 'Game');
  const larpExe = path.join(binDir, 'larp.exe');
  const scarlettExe = path.join(gameDir, 'game_scarlett_master.exe');

  fs.mkdirSync(binDir, { recursive: true });
  fs.mkdirSync(gameDir, { recursive: true });
  fs.writeFileSync(larpExe, 'MZ');
  fs.writeFileSync(scarlettExe, 'MZ');

  try {
    const spec = buildLaunchSpec({
      enginePreset: 'larp',
      larpDir,
      executablePath: scarlettExe,
      larpConsole: 'series-s',
      larpFrameRate: '40',
      larpStreamBudget: '2000',
      larpCardBudget: '6144',
      larpLang: 'en',
      larpSkipIntro: true,
      larpDsTriggers: true,
      larpTrainer: true,
      larpMfgUnlocker: true,
      larpHdr: true,
      launchArgs: '-customFlag'
    });

    assert.equal(spec.valid, true);
    assert.equal(spec.mode, 'larp');
    assert.equal(spec.executablePath, larpExe);
    assert.equal(spec.cwd, larpDir);
    assert.deepEqual(spec.args, [
      'run',
      scarlettExe,
      '--execute',
      '--lang', 'en',
      '--console', 'series-s',
      '--stream-budget', '2000',
      '--card-budget', '6144',
      '--',
      '-skipToIIS',
      '-customFlag'
    ]);
    assert.deepEqual(spec.stripEnvPrefixes, ['LARP_']);
    assert.equal(spec.env.LARP_FRAME_RATE, '40');
    assert.equal(spec.env.LARP_GAME_DIR, gameDir);
    assert.equal(spec.env.LARP_CACHE_DIR, path.join(larpDir, 'cache'));
    assert.equal(spec.env.LARP_DATA_DIR, path.join(larpDir, 'data'));
    assert.equal(spec.env.LARP_DLSS_PATH, path.join(binDir, 'dlss'));
    assert.equal(spec.env.LARP_FSR_PATH, path.join(binDir, 'fsr'));
    assert.equal(spec.env.LARP_MFG_UNLOCKER, '1');
    assert.equal(spec.env.LARP_HDR, '1');
    assert.equal(spec.env.LARP_DISPLAY_MODE, undefined);

    const displaySpec = buildLaunchSpec({
      enginePreset: 'larp',
      larpDir,
      executablePath: scarlettExe,
      larpDisplayMode: 'borderless',
      larpResolution: '1920x1080',
      larpStretch: '1',
      larpExposure: '+0.5',
      larpUpscaler: 'dlss',
      larpUpscalerScale: '0.667',
      larpSharpening: '0.5',
      larpFrameGen: '2x',
      larpPerfOverlay: true
    });
    assert.equal(displaySpec.env.LARP_DISPLAY_MODE, 'borderless');
    assert.equal(displaySpec.env.LARP_RESOLUTION, '1920x1080');
    assert.equal(displaySpec.env.LARP_STRETCH, '1');
    assert.equal(displaySpec.env.LARP_EXPOSURE, '+0.5');
    assert.equal(displaySpec.env.LARP_UPSCALER, 'dlss');
    assert.equal(displaySpec.env.LARP_UPSCALER_SCALE, '0.667');
    assert.equal(displaySpec.env.LARP_SHARPENING, '0.5');
    assert.equal(displaySpec.env.LARP_FRAME_GENERATION, '2x');
    assert.equal(displaySpec.env.LARP_PERF_OVERLAY, '1');
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});
