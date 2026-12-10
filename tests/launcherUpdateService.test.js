const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { execFile, spawn } = require('node:child_process');

const {
  compareSemver,
  parseLauncherExpandedAssetsHtml,
  checkForLauncherUpdate,
  downloadAndStageLauncherUpdate
} = require('../src/main/launcherUpdateService');

function zipDirectorySync(srcDir, outZip) {
  return new Promise((resolve, reject) => {
    const script = [
      'Add-Type -AssemblyName System.IO.Compression.FileSystem;',
      'if (Test-Path -LiteralPath $env:Z_OUT) { Remove-Item -LiteralPath $env:Z_OUT -Force };',
      '[System.IO.Compression.ZipFile]::CreateFromDirectory($env:Z_SRC, $env:Z_OUT)'
    ].join(' ');
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', script],
      { windowsHide: true, env: { ...process.env, Z_SRC: srcDir, Z_OUT: outZip } },
      (err, _stdout, stderr) => (err ? reject(new Error(stderr || err.message)) : resolve())
    );
  });
}

test('compareSemver orders launcher release tags accurately', () => {
  assert.equal(compareSemver('v1.2.0', '1.1.0'), 1);
  assert.equal(compareSemver('v1.1.1', 'v1.1.0'), 1);
  assert.equal(compareSemver('v1.1.0', 'v1.1.0'), 0);
  assert.equal(compareSemver('v1.0.9', 'v1.1.0'), -1);
  assert.equal(compareSemver('v1.2.0', 'v1.2.0-rc.1'), 1);
});

test('checkForLauncherUpdate detects newer GitHub release via atom/tags and expanded_assets without api.github.com', async () => {
  let baseUrl = '';
  const server = http.createServer((req, res) => {
    if (req.url === '/releases.atom') {
      res.writeHead(200, { 'Content-Type': 'application/atom+xml' });
      res.end(`
        <feed xmlns="http://www.w3.org/2005/Atom">
          <entry>
            <updated>2026-12-10T10:00:00Z</updated>
            <link rel="alternate" href="https://github.com/fgvur25-creator/bpag-launcher/releases/tag/v1.2.0"/>
            <title>BPAG Launcher v1.2.0</title>
          </entry>
          <entry>
            <updated>2026-12-09T10:00:00Z</updated>
            <link rel="alternate" href="https://github.com/fgvur25-creator/bpag-launcher/releases/tag/v1.1.0"/>
            <title>BPAG Launcher v1.1.0</title>
          </entry>
        </feed>`);
      return;
    }

    if (req.url === '/expanded/v1.2.0') {
      res.writeHead(200, { 'Content-Type': 'text/html' });
      res.end(`
        <ul>
          <li>
            <a href="/fgvur25-creator/bpag-launcher/releases/download/v1.2.0/BPAG-Launcher-win-x64.zip">zip</a>
            <span>279 MB</span>
          </li>
        </ul>`);
      return;
    }

    res.writeHead(404);
    res.end();
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;

  try {
    const parsed = parseLauncherExpandedAssetsHtml(
      '<ul><li><a href="/a/b/releases/download/v1.2.0/BPAG-Launcher-win-x64.zip">zip</a><span>279 MB</span></li></ul>'
    );
    assert.equal(parsed.name, 'BPAG-Launcher-win-x64.zip');
    assert.equal(parsed.sizeLabel, '279 MB');

    const available = await checkForLauncherUpdate({
      currentVersion: '1.1.0',
      atomUrl: `${baseUrl}/releases.atom`,
      expandedAssetsBaseUrl: `${baseUrl}/expanded`
    });
    assert.equal(available.updateAvailable, true);
    assert.equal(available.tagName, 'v1.2.0');
    assert.equal(available.asset.url, `${baseUrl}/fgvur25-creator/bpag-launcher/releases/download/v1.2.0/BPAG-Launcher-win-x64.zip`);

    const upToDate = await checkForLauncherUpdate({
      currentVersion: '1.2.0',
      atomUrl: `${baseUrl}/releases.atom`,
      expandedAssetsBaseUrl: `${baseUrl}/expanded`
    });
    assert.equal(upToDate.updateAvailable, false);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('downloadAndStageLauncherUpdate replaces launcher files while preserving existing Larp runtime & cache', async () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bpag-self-upd-'));
  const targetDir = path.join(tempDir, 'Installed', 'BPAG Launcher');
  const pkgSrcDir = path.join(tempDir, 'PackageSrc', 'BPAG Launcher');
  const zipFile = path.join(tempDir, 'BPAG-Launcher-win-x64.zip');

  // Existing v1.1.0 installation with user's custom Larp + cache + stale app file
  fs.mkdirSync(path.join(targetDir, 'resources', 'app'), { recursive: true });
  fs.mkdirSync(path.join(targetDir, 'resources', 'Larp', 'bin'), { recursive: true });
  fs.mkdirSync(path.join(targetDir, 'resources', 'Larp', 'cache'), { recursive: true });
  fs.writeFileSync(path.join(targetDir, 'BPAG Launcher.exe'), 'OLD_EXE');
  fs.writeFileSync(path.join(targetDir, 'resources', 'app', 'package.json'), JSON.stringify({ version: '1.1.0' }));
  fs.writeFileSync(path.join(targetDir, 'resources', 'app', 'stale-old-file.js'), 'REMOVE_ME');
  fs.writeFileSync(path.join(targetDir, 'resources', 'Larp', 'bin', 'larp.exe'), 'USER_CUSTOM_LARP');
  fs.writeFileSync(path.join(targetDir, 'resources', 'Larp', 'cache', 'shader.bin'), 'KEEP_CACHE');

  // New v1.2.0 zip contents
  fs.mkdirSync(path.join(pkgSrcDir, 'resources', 'app'), { recursive: true });
  fs.mkdirSync(path.join(pkgSrcDir, 'resources', 'Larp', 'bin'), { recursive: true });
  fs.writeFileSync(path.join(pkgSrcDir, 'BPAG Launcher.exe'), 'NEW_EXE_V120');
  fs.writeFileSync(path.join(pkgSrcDir, 'resources', 'app', 'package.json'), JSON.stringify({ version: '1.2.0' }));
  fs.writeFileSync(path.join(pkgSrcDir, 'resources', 'Larp', 'bin', 'larp.exe'), 'BUNDLED_LARP');

  await zipDirectorySync(path.join(tempDir, 'PackageSrc'), zipFile);

  const server = http.createServer((req, res) => {
    if (req.url === '/update.zip') {
      const buf = fs.readFileSync(zipFile);
      res.writeHead(200, { 'Content-Type': 'application/zip', 'Content-Length': buf.length });
      res.end(buf);
      return;
    }
    res.writeHead(404);
    res.end();
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  try {
    // Dummy short-lived process representing the exiting launcher PID
    const dummyChild = spawn(process.execPath, ['-e', 'setTimeout(() => process.exit(0), 250)'], {
      stdio: 'ignore'
    });

    const staged = await downloadAndStageLauncherUpdate(
      {
        tagName: 'v1.2.0',
        asset: { name: 'BPAG-Launcher-win-x64.zip', url: `${baseUrl}/update.zip`, size: fs.statSync(zipFile).size }
      },
      {
        targetDir,
        currentPid: dummyChild.pid,
        tempDir,
        relaunch: false
      }
    );

    // Run staged updater script and wait for it to finish updating targetDir
    await new Promise((resolve, reject) => {
      execFile(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', staged.scriptPath],
        { windowsHide: true },
        (err, _stdout, stderr) => (err ? reject(new Error(stderr || err.message)) : resolve())
      );
    });

    assert.equal(fs.readFileSync(path.join(targetDir, 'BPAG Launcher.exe'), 'utf8'), 'NEW_EXE_V120');
    assert.equal(JSON.parse(fs.readFileSync(path.join(targetDir, 'resources', 'app', 'package.json'), 'utf8')).version, '1.2.0');
    assert.equal(fs.existsSync(path.join(targetDir, 'resources', 'app', 'stale-old-file.js')), false);
    assert.equal(fs.readFileSync(path.join(targetDir, 'resources', 'Larp', 'bin', 'larp.exe'), 'utf8'), 'USER_CUSTOM_LARP');
    assert.equal(fs.readFileSync(path.join(targetDir, 'resources', 'Larp', 'cache', 'shader.bin'), 'utf8'), 'KEEP_CACHE');
  } finally {
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});
