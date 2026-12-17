const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const {
  inspectDlss5Runtime,
  downloadAndInstallDlss5,
  removeDlss5Runtime,
  syncVodkaPictureSettingsIni
} = require('../src/main/dlss5Manager');

test('syncVodkaPictureSettingsIni updates DLSS 5 and Frame Warp keys while preserving other INI settings', () => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'bpag-dlss5-ini-'));
  try {
    const dataDir = path.join(tempRoot, 'data');
    const titleDir = path.join(dataDir, '7952987A');
    fs.mkdirSync(titleDir, { recursive: true });
    const iniPath = path.join(titleDir, 'settings.ini');
    fs.writeFileSync(iniPath, '[picture]\r\nupscaler = dlss\r\n[other]\r\nfoo = bar\r\n', 'utf8');

    const res = syncVodkaPictureSettingsIni(dataDir, {
      vodkaNeuralRendering: 'on',
      vodkaNeuralRenderingScale: '75%',
      vodkaFrameWarp: 'on'
    });
    assert.equal(res.ok, true);
    assert.equal(res.written, true);
    const content = fs.readFileSync(iniPath, 'utf8');
    assert.match(content, /upscaler = dlss/);
    assert.match(content, /neural_rendering = on/);
    assert.match(content, /neural_rendering_scale = 75%/);
    assert.match(content, /frame_warp = on/);
    assert.match(content, /\[other\]\r\nfoo = bar/);

    // Resetting to auto removes managed keys cleanly without touching upscaler or [other]
    syncVodkaPictureSettingsIni(dataDir, {
      vodkaNeuralRendering: 'auto',
      vodkaNeuralRenderingScale: 'auto',
      vodkaFrameWarp: 'auto'
    });
    const cleaned = fs.readFileSync(iniPath, 'utf8');
    assert.match(cleaned, /upscaler = dlss/);
    assert.doesNotMatch(cleaned, /neural_rendering/);
    assert.doesNotMatch(cleaned, /frame_warp/);
    assert.match(cleaned, /foo = bar/);
  } finally {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
});

test('downloadAndInstallDlss5 extracts rtx20-40 and rtx50 DLLs with SHA-256 check and removeDlss5Runtime cleans them', async () => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'bpag-dlss5-dl-'));
  const stageDir = path.join(tempRoot, 'stage');
  const zipPath = path.join(tempRoot, 'dlss5-test.zip');
  const targetLarp = path.join(tempRoot, 'Larp');
  fs.mkdirSync(path.join(targetLarp, 'bin', 'dlss'), { recursive: true });
  fs.writeFileSync(path.join(targetLarp, 'bin', 'dlss', 'nvngx_latewarp.dll'), 'LATEWARP');

  fs.mkdirSync(path.join(stageDir, 'OptiScaler', 'streamline'), { recursive: true });
  fs.writeFileSync(path.join(stageDir, 'nvngx_dlssnr.dll'), 'FAKE-OPENNR-DLL');
  fs.writeFileSync(path.join(stageDir, 'OptiScaler', 'streamline', 'nvngx_dlssnr.dll'), 'FAKE-RTX50-DLL');

  execFileSync(
    'powershell.exe',
    [
      '-NoProfile',
      '-Command',
      'Add-Type -AssemblyName System.IO.Compression.FileSystem; [System.IO.Compression.ZipFile]::CreateFromDirectory($env:D5_SRC, $env:D5_ZIP)'
    ],
    {
      windowsHide: true,
      env: { ...process.env, D5_SRC: stageDir, D5_ZIP: zipPath }
    }
  );
  const zipBytes = fs.readFileSync(zipPath);
  const goodZipHash = crypto.createHash('sha256').update(zipBytes).digest('hex');

  const server = http.createServer((_req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/zip', 'Content-Length': String(zipBytes.length) });
    res.end(zipBytes);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${server.address().port}/dlss5.zip`;

  try {
    // Bad archive hash is rejected cleanly
    const badRes = await downloadAndInstallDlss5('rtx20-40', {
      targetLarpDir: targetLarp,
      archiveUrl: url,
      archiveSha256: '0000000000000000000000000000000000000000000000000000000000000000',
      expectedSize: zipBytes.length
    });
    assert.equal(badRes.ok, false);
    assert.match(badRes.error, /SHA-256/);

    // Valid download without archive pin (unit test with fake DLLs) extracts cleanly
    const res2040 = await downloadAndInstallDlss5('rtx20-40', {
      targetLarpDir: targetLarp,
      archiveUrl: url,
      archiveSha256: '',
      expectedSize: zipBytes.length
    });
    assert.equal(res2040.ok, true);
    assert.equal(res2040.status.hasRtx2040, true);
    assert.equal(res2040.status.hasLatewarp, true);
    assert.equal(
      fs.readFileSync(path.join(targetLarp, 'bin', 'dlss-nr-compat', 'nvngx_dlssnr.dll'), 'utf8'),
      'FAKE-OPENNR-DLL'
    );

    const res50 = await downloadAndInstallDlss5('rtx50', {
      targetLarpDir: targetLarp,
      archiveUrl: url,
      archiveSha256: '',
      expectedSize: zipBytes.length
    });
    assert.equal(res50.ok, true);
    assert.equal(res50.status.hasRtx50, true);
    assert.equal(
      fs.readFileSync(path.join(targetLarp, 'bin', 'dlss', 'nvngx_dlssnr.dll'), 'utf8'),
      'FAKE-RTX50-DLL'
    );
    assert.ok(goodZipHash.length === 64);

    const removed = removeDlss5Runtime(targetLarp);
    assert.equal(removed.ok, true);
    assert.equal(removed.status.installed, false);
    assert.equal(inspectDlss5Runtime(targetLarp).installed, false);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
});
