const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const {
  inspectThaiMod,
  setThaiModEnabled,
  resolveThaiModSourceBin,
  importThaiModFromFolder,
  parseThaiModExpandedAssetsHtml,
  fetchLatestThaiModRelease,
  installThaiModFromZip,
  downloadAndInstallThaiMod
} = require('../src/main/thaiModManager');

function createFakeThaiModBin(binDir, { enabled = true, withFont = true, withJunk = false } = {}) {
  fs.mkdirSync(path.join(binDir, 'mods'), { recursive: true });
  fs.mkdirSync(path.join(binDir, 'menyooStuff', 'plugins', 'gta6_thai', 'replace'), { recursive: true });

  const hostFile = enabled ? 'ThaiHost.dll' : 'ThaiHost.dll.off';
  fs.writeFileSync(path.join(binDir, 'mods', hostFile), 'FAKE-HOST-DLL');
  fs.writeFileSync(path.join(binDir, 'menyooStuff', 'rvas.json'), '{"version":1}');
  fs.writeFileSync(path.join(binDir, 'menyooStuff', 'plugins', 'gta6_thai.dll'), 'FAKE-PLUGIN-DLL');
  fs.writeFileSync(path.join(binDir, 'menyooStuff', 'plugins', 'gta6_thai_strings.tsv'), 'KEY\tคำแปลภาษาไทย\n');

  if (withFont) {
    fs.writeFileSync(
      path.join(binDir, 'menyooStuff', 'plugins', 'gta6_thai', 'replace', '00004(1063799)@926563'),
      'FAKE-GFX-FONT'
    );
  }
  if (withJunk) {
    fs.writeFileSync(path.join(binDir, 'menyooStuff', 'plugins', 'gta6_thai.log'), 'old log');
    fs.writeFileSync(path.join(binDir, 'menyooStuff', 'plugins', 'gta6_thai_seen.txt'), 'seen');
    fs.mkdirSync(path.join(binDir, 'menyooStuff', 'plugins', 'gta6_thai', 'dump'), { recursive: true });
    fs.writeFileSync(path.join(binDir, 'menyooStuff', 'plugins', 'gta6_thai', 'dump', 'test.gfx'), 'dump');
  }
}

test('inspectThaiMod and setThaiModEnabled toggle ThaiHost.dll without touching translation data', () => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'bpag-thaimod-'));
  try {
    const larpDir = path.join(tempRoot, 'Larp');
    createFakeThaiModBin(path.join(larpDir, 'bin'), { enabled: true });

    const initial = inspectThaiMod(larpDir);
    assert.equal(initial.installed, true);
    assert.equal(initial.enabled, true);
    assert.equal(initial.language, 'th');
    assert.equal(initial.hostState, 'enabled');
    assert.equal(initial.hasFonts, true);
    assert.equal(initial.fontFileCount, 1);

    // Reject toggling while game is running
    const blocked = setThaiModEnabled(larpDir, false, { gameRunning: true });
    assert.equal(blocked.ok, false);
    assert.match(blocked.error, /ปิดเกม/);

    // Disable Thai -> English
    const disabledRes = setThaiModEnabled(larpDir, false);
    assert.equal(disabledRes.ok, true);
    assert.equal(disabledRes.status.installed, true);
    assert.equal(disabledRes.status.enabled, false);
    assert.equal(disabledRes.status.language, 'en');
    assert.equal(disabledRes.status.hostState, 'disabled');
    assert.equal(fs.existsSync(path.join(larpDir, 'bin', 'mods', 'ThaiHost.dll')), false);
    assert.equal(fs.existsSync(path.join(larpDir, 'bin', 'mods', 'ThaiHost.dll.off')), true);
    // Translation data remains intact
    assert.equal(fs.existsSync(path.join(larpDir, 'bin', 'menyooStuff', 'plugins', 'gta6_thai_strings.tsv')), true);

    // Re-enable Thai
    const enabledRes = setThaiModEnabled(larpDir, true);
    assert.equal(enabledRes.ok, true);
    assert.equal(enabledRes.status.enabled, true);
    assert.equal(enabledRes.status.language, 'th');
    assert.equal(fs.existsSync(path.join(larpDir, 'bin', 'mods', 'ThaiHost.dll')), true);
    assert.equal(fs.existsSync(path.join(larpDir, 'bin', 'mods', 'ThaiHost.dll.off')), false);
  } finally {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
});

test('setThaiModEnabled refuses enabling when translation data is missing', () => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'bpag-thaimod-missing-'));
  try {
    const larpDir = path.join(tempRoot, 'Larp');
    fs.mkdirSync(path.join(larpDir, 'bin', 'mods'), { recursive: true });
    fs.writeFileSync(path.join(larpDir, 'bin', 'mods', 'ThaiHost.dll.off'), 'FAKE-HOST');

    const res = setThaiModEnabled(larpDir, true);
    assert.equal(res.ok, false);
    assert.match(res.error, /ไม่ครบ/);
  } finally {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
});

test('importThaiModFromFolder accepts LarpThai root or bin dir and skips runtime logs/dumps', () => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'bpag-thaimod-import-'));
  try {
    const sourceRoot = path.join(tempRoot, 'LarpThai');
    createFakeThaiModBin(path.join(sourceRoot, 'bin'), { enabled: false, withJunk: true });

    const resolved = resolveThaiModSourceBin(sourceRoot);
    assert.equal(resolved, path.join(sourceRoot, 'bin'));

    const targetLarp = path.join(tempRoot, 'TargetLarp');
    fs.mkdirSync(path.join(targetLarp, 'bin'), { recursive: true });

    const res = importThaiModFromFolder(sourceRoot, targetLarp, { enableAfterImport: true });
    assert.equal(res.ok, true);
    assert.equal(res.status.installed, true);
    assert.equal(res.status.enabled, true);
    assert.equal(fs.existsSync(path.join(targetLarp, 'bin', 'mods', 'ThaiHost.dll')), true);
    assert.equal(fs.existsSync(path.join(targetLarp, 'bin', 'menyooStuff', 'plugins', 'gta6_thai.dll')), true);
    assert.equal(fs.existsSync(path.join(targetLarp, 'bin', 'menyooStuff', 'plugins', 'gta6_thai.log')), false);
    assert.equal(fs.existsSync(path.join(targetLarp, 'bin', 'menyooStuff', 'plugins', 'gta6_thai_seen.txt')), false);
    assert.equal(fs.existsSync(path.join(targetLarp, 'bin', 'menyooStuff', 'plugins', 'gta6_thai', 'dump')), false);
  } finally {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
});

test('parseThaiModExpandedAssetsHtml selects dedicated BPAG-ThaiMod zip and ignores launcher zip', () => {
  const html = `
    <ul>
      <li><a href="/fgvur25-creator/bpag-launcher/releases/download/v1.3.3/BPAG-Launcher-win-x64.zip">BPAG-Launcher-win-x64.zip</a><span>293.9 MB</span></li>
      <li><a href="/fgvur25-creator/bpag-launcher/releases/download/v1.3.3/BPAG-ThaiMod.zip">BPAG-ThaiMod.zip</a><span>16.4 MB</span></li>
    </ul>
  `;
  const asset = parseThaiModExpandedAssetsHtml(html, 'https://github.com');
  assert.ok(asset);
  assert.equal(asset.name, 'BPAG-ThaiMod.zip');
  assert.equal(asset.sizeLabel, '16.4 MB');
  assert.equal(asset.url, 'https://github.com/fgvur25-creator/bpag-launcher/releases/download/v1.3.3/BPAG-ThaiMod.zip');

  const launcherOnlyHtml = `
    <ul>
      <li><a href="/fgvur25-creator/bpag-launcher/releases/download/v1.3.2/BPAG-Launcher-win-x64.zip">BPAG-Launcher-win-x64.zip</a><span>278.9 MB</span></li>
    </ul>
  `;
  assert.equal(parseThaiModExpandedAssetsHtml(launcherOnlyHtml, 'https://github.com'), null);
});

test('fetchLatestThaiModRelease and downloadAndInstallThaiMod download and install real Thai mod ZIP', async () => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'bpag-thaimod-dl-'));
  const srcStage = path.join(tempRoot, 'stage');
  const zipPath = path.join(tempRoot, 'BPAG-ThaiMod.zip');
  const targetLarp = path.join(tempRoot, 'TargetLarp');
  fs.mkdirSync(path.join(targetLarp, 'bin'), { recursive: true });
  createFakeThaiModBin(path.join(srcStage, 'bin'), { enabled: true, withFont: true });

  execFileSync(
    'powershell.exe',
    [
      '-NoProfile',
      '-Command',
      'Add-Type -AssemblyName System.IO.Compression.FileSystem; [System.IO.Compression.ZipFile]::CreateFromDirectory($env:TM_SRC, $env:TM_ZIP)'
    ],
    {
      windowsHide: true,
      env: { ...process.env, TM_SRC: srcStage, TM_ZIP: zipPath }
    }
  );
  const zipBytes = fs.readFileSync(zipPath);

  const server = http.createServer((req, res) => {
    if (req.url === '/releases.atom') {
      res.writeHead(200, { 'Content-Type': 'application/atom+xml' });
      res.end(`<?xml version="1.0" encoding="UTF-8"?>
        <feed xmlns="http://www.w3.org/2005/Atom">
          <entry>
            <id>tag:github.com,2008:Repository/1/v1.3.4</id>
            <updated>2026-12-18T00:00:00Z</updated>
            <link rel="alternate" type="text/html" href="https://github.com/fgvur25-creator/bpag-launcher/releases/tag/v1.3.4"/>
            <title>BPAG Launcher v1.3.4</title>
          </entry>
          <entry>
            <id>tag:github.com,2008:Repository/1/v1.3.3</id>
            <updated>2026-12-17T00:00:00Z</updated>
            <link rel="alternate" type="text/html" href="https://github.com/fgvur25-creator/bpag-launcher/releases/tag/v1.3.3"/>
            <title>BPAG Launcher v1.3.3</title>
          </entry>
        </feed>`);
      return;
    }
    if (req.url === '/expanded_assets/v1.3.4') {
      res.writeHead(200, { 'Content-Type': 'text/html' });
      res.end('<ul><li><a href="/releases/download/v1.3.4/BPAG-Launcher-win-x64.zip">BPAG-Launcher-win-x64.zip</a></li></ul>');
      return;
    }
    if (req.url === '/expanded_assets/v1.3.3') {
      res.writeHead(200, { 'Content-Type': 'text/html' });
      res.end('<ul><li><a href="/releases/download/v1.3.3/BPAG-ThaiMod.zip">BPAG-ThaiMod.zip</a><span>16.2 MB</span></li></ul>');
      return;
    }
    if (req.url === '/releases/download/v1.3.3/BPAG-ThaiMod.zip') {
      res.writeHead(200, {
        'Content-Type': 'application/zip',
        'Content-Length': String(zipBytes.length)
      });
      res.end(zipBytes);
      return;
    }
    res.writeHead(404);
    res.end('Not found');
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const release = await fetchLatestThaiModRelease({
      atomUrl: `${baseUrl}/releases.atom`,
      tagsUrl: `${baseUrl}/tags`,
      expandedAssetsBaseUrl: `${baseUrl}/expanded_assets`
    });
    assert.equal(release.found, true);
    assert.equal(release.tagName, 'v1.3.3');
    assert.equal(release.asset.name, 'BPAG-ThaiMod.zip');
    assert.equal(release.asset.url, `${baseUrl}/releases/download/v1.3.3/BPAG-ThaiMod.zip`);

    const phases = [];
    const dlRes = await downloadAndInstallThaiMod(release.asset, {
      targetLarpDir: targetLarp,
      onProgress: (p) => phases.push(p.phase)
    });
    assert.equal(dlRes.ok, true);
    assert.equal(dlRes.status.installed, true);
    assert.equal(dlRes.status.enabled, true);
    assert.equal(dlRes.status.hasFonts, true);
    assert.ok(phases.includes('extracting'));
    assert.ok(phases.includes('complete'));

    // Also verify direct local installThaiModFromZip
    const targetLarp2 = path.join(tempRoot, 'TargetLarp2');
    fs.mkdirSync(path.join(targetLarp2, 'bin'), { recursive: true });
    const localZipRes = await installThaiModFromZip(zipPath, targetLarp2);
    assert.equal(localZipRes.ok, true);
    assert.equal(localZipRes.status.enabled, true);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
});
