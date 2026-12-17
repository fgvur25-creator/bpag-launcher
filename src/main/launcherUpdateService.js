const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile, spawn } = require('child_process');
const {
  decodeXmlEntities,
  fetchTextUrl,
  parseReleasesAtom,
  parseTagsPageHtml,
  downloadLarpReleaseAsset
} = require('./larpReleaseService');

const LAUNCHER_REPO_URL = 'https://github.com/fgvur25-creator/bpag-launcher';
const LAUNCHER_RELEASES_ATOM = `${LAUNCHER_REPO_URL}/releases.atom`;
const LAUNCHER_TAGS_PAGE = `${LAUNCHER_REPO_URL}/tags`;
const LAUNCHER_RELEASES_PAGE = `${LAUNCHER_REPO_URL}/releases`;

function normalizeVersionString(version = '') {
  return String(version || '').trim().replace(/^v/i, '');
}

function parseSemver(version = '') {
  const clean = normalizeVersionString(version);
  const match = clean.match(/^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?/);
  if (!match) return null;
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    pre: match[4] || ''
  };
}

function compareSemver(a, b) {
  const pa = parseSemver(a);
  const pb = parseSemver(b);
  if (!pa && !pb) return 0;
  if (!pa) return -1;
  if (!pb) return 1;

  for (const key of ['major', 'minor', 'patch']) {
    if (pa[key] !== pb[key]) {
      return pa[key] > pb[key] ? 1 : -1;
    }
  }

  if (!pa.pre && pb.pre) return 1;
  if (pa.pre && !pb.pre) return -1;
  if (pa.pre === pb.pre) return 0;
  return pa.pre > pb.pre ? 1 : -1;
}

function parseLauncherExpandedAssetsHtml(htmlText, origin = 'https://github.com') {
  const html = String(htmlText || '');
  const cleanOrigin = origin.replace(/\/+$/, '');
  const listItems = html.match(/<li[\s\S]*?<\/li>/gi) || [];
  const candidates = [];

  for (const li of listItems) {
    const hrefMatch = li.match(/href="([^"]*\/releases\/download\/[^"]+\.zip)"/i);
    if (!hrefMatch?.[1]) continue;

    const rawHref = decodeXmlEntities(hrefMatch[1]);
    const fullUrl = rawHref.startsWith('http') ? rawHref : `${cleanOrigin}${rawHref}`;
    const fileName = decodeURIComponent(fullUrl.split('/').pop().split('?')[0] || '');
    const sizeMatch = li.match(/>(\d+(?:\.\d+)?\s*(?:KB|MB|GB|Bytes?))</i);
    const sizeLabel = sizeMatch?.[1]?.trim() || '';

    candidates.push({
      name: fileName,
      size: 0,
      sizeLabel,
      url: fullUrl
    });
  }

  if (candidates.length === 0) return null;
  const preferred = candidates.find((c) => /bpag[-_ ]?launcher.*\.zip$/i.test(c.name)) || candidates[0];
  return preferred;
}

async function fetchLauncherReleaseEntries({
  atomUrl = LAUNCHER_RELEASES_ATOM,
  tagsUrl = LAUNCHER_TAGS_PAGE,
  signal
} = {}) {
  try {
    const atomXml = await fetchTextUrl(atomUrl, {
      signal,
      accept: 'application/atom+xml, application/xml, text/xml',
      timeoutMs: 10000
    });
    const parsedAtom = parseReleasesAtom(atomXml);
    if (parsedAtom.entries.length > 0) {
      return parsedAtom.entries;
    }
  } catch {
    // Fallback cleanly to /tags HTML
  }

  const tagsOrigin = new URL(tagsUrl).origin;
  const tagsHtml = await fetchTextUrl(tagsUrl, {
    signal,
    accept: 'text/html',
    timeoutMs: 12000
  });
  return parseTagsPageHtml(tagsHtml, tagsOrigin).entries;
}

async function checkForLauncherUpdate({
  currentVersion,
  atomUrl = LAUNCHER_RELEASES_ATOM,
  tagsUrl = LAUNCHER_TAGS_PAGE,
  expandedAssetsBaseUrl = `${LAUNCHER_RELEASES_PAGE}/expanded_assets`,
  signal
} = {}) {
  const normalizedCurrent = normalizeVersionString(currentVersion);
  const entries = await fetchLauncherReleaseEntries({ atomUrl, tagsUrl, signal });

  const candidates = entries
    .filter((entry) => entry?.tagName && parseSemver(entry.tagName))
    .sort((a, b) => compareSemver(b.tagName, a.tagName));

  const latest = candidates[0] || null;
  if (!latest || compareSemver(latest.tagName, normalizedCurrent) <= 0) {
    return {
      updateAvailable: false,
      currentVersion: normalizedCurrent,
      latestVersion: latest ? normalizeVersionString(latest.tagName) : normalizedCurrent,
      tagName: latest?.tagName || `v${normalizedCurrent}`,
      htmlUrl: latest?.htmlUrl || LAUNCHER_RELEASES_PAGE,
      checkedAt: new Date().toISOString()
    };
  }

  const cleanBase = expandedAssetsBaseUrl.replace(/\/+$/, '');
  const assetsUrl = `${cleanBase}/${encodeURIComponent(latest.tagName)}`;
  const assetsOrigin = new URL(assetsUrl).origin;
  const assetsHtml = await fetchTextUrl(assetsUrl, { signal, accept: 'text/html', timeoutMs: 12000 });
  const asset = parseLauncherExpandedAssetsHtml(assetsHtml, assetsOrigin);

  if (!asset) {
    return {
      updateAvailable: false,
      currentVersion: normalizedCurrent,
      latestVersion: normalizeVersionString(latest.tagName),
      tagName: latest.tagName,
      htmlUrl: latest.htmlUrl || `${LAUNCHER_RELEASES_PAGE}/tag/${encodeURIComponent(latest.tagName)}`,
      checkedAt: new Date().toISOString()
    };
  }

  return {
    updateAvailable: true,
    currentVersion: normalizedCurrent,
    latestVersion: normalizeVersionString(latest.tagName),
    tagName: latest.tagName,
    name: latest.name || `BPAG Launcher ${latest.tagName}`,
    publishedAt: latest.updated || '',
    htmlUrl: latest.htmlUrl || `${LAUNCHER_RELEASES_PAGE}/tag/${encodeURIComponent(latest.tagName)}`,
    asset,
    checkedAt: new Date().toISOString()
  };
}

function psSingleQuote(value = '') {
  return `'${String(value).replace(/'/g, "''")}'`;
}

function extractArchiveToDir(zipPath, destDir) {
  return new Promise((resolve, reject) => {
    const psScript = [
      'Add-Type -AssemblyName System.IO.Compression.FileSystem;',
      'if (Test-Path -LiteralPath $env:BPAG_UPD_DEST) { Remove-Item -LiteralPath $env:BPAG_UPD_DEST -Recurse -Force };',
      '[System.IO.Compression.ZipFile]::ExtractToDirectory($env:BPAG_UPD_ZIP, $env:BPAG_UPD_DEST)'
    ].join(' ');

    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', psScript],
      {
        windowsHide: true,
        env: {
          ...process.env,
          BPAG_UPD_ZIP: path.resolve(zipPath),
          BPAG_UPD_DEST: path.resolve(destDir)
        }
      },
      (err, _stdout, stderr) => {
        if (err) {
          reject(new Error(stderr?.trim() || err.message));
          return;
        }
        resolve();
      }
    );
  });
}

function resolveExtractedAppRoot(extractDir, exeName = 'BPAG Launcher.exe') {
  const resolved = path.resolve(extractDir);
  if (fs.existsSync(path.join(resolved, exeName)) || fs.existsSync(path.join(resolved, 'resources', 'app', 'package.json'))) {
    return resolved;
  }
  const nested = path.join(resolved, 'BPAG Launcher');
  if (fs.existsSync(path.join(nested, exeName)) || fs.existsSync(path.join(nested, 'resources', 'app', 'package.json'))) {
    return nested;
  }
  const entries = fs.readdirSync(resolved, { withFileTypes: true }).filter((e) => e.isDirectory());
  for (const entry of entries) {
    const sub = path.join(resolved, entry.name);
    if (fs.existsSync(path.join(sub, exeName)) || fs.existsSync(path.join(sub, 'resources', 'app', 'package.json'))) {
      return sub;
    }
  }
  return '';
}

function buildWindowsSelfUpdateScript({
  pid,
  sourceRoot,
  targetDir,
  stagingCleanupDirs = [],
  exeName = 'BPAG Launcher.exe',
  relaunch = true
}) {
  const quotedCleanup = stagingCleanupDirs.map((d) => psSingleQuote(path.resolve(d))).join(', ');
  const relaunchLine = relaunch
    ? `$exeToStart = Join-Path $targetDir ${psSingleQuote(exeName)}\nif (Test-Path -LiteralPath $exeToStart) { Start-Process -FilePath $exeToStart -WorkingDirectory $targetDir }`
    : '';

  return [
    "$ErrorActionPreference = 'Stop'",
    `$parentPid = ${Number(pid) || 0}`,
    `$sourceRoot = ${psSingleQuote(path.resolve(sourceRoot))}`,
    `$targetDir = ${psSingleQuote(path.resolve(targetDir))}`,
    `$cleanupItems = @(${quotedCleanup})`,
    '',
    'for ($i = 0; $i -lt 120; $i++) {',
    '  if ($parentPid -le 0) { break }',
    '  $p = Get-Process -Id $parentPid -ErrorAction SilentlyContinue',
    '  if (-not $p) { break }',
    '  Start-Sleep -Milliseconds 250',
    '}',
    'Start-Sleep -Milliseconds 350',
    '',
    '$targetApp = Join-Path $targetDir "resources\\app"',
    '$sourceApp = Join-Path $sourceRoot "resources\\app"',
    '$targetLocales = Join-Path $targetDir "locales"',
    '$sourceLocales = Join-Path $sourceRoot "locales"',
    '$targetLarp = Join-Path $targetDir "resources\\Larp"',
    '$sourceLarp = Join-Path $sourceRoot "resources\\Larp"',
    '',
    'Get-ChildItem -LiteralPath $sourceRoot -File | ForEach-Object {',
    '  Copy-Item -LiteralPath $_.FullName -Destination (Join-Path $targetDir $_.Name) -Force',
    '}',
    '',
    'Get-ChildItem -LiteralPath $sourceRoot -Directory | ForEach-Object {',
    '  if ($_.Name -ieq "resources" -or $_.Name -ieq "locales") { return }',
    '  Copy-Item -LiteralPath $_.FullName -Destination $targetDir -Recurse -Force',
    '}',
    '',
    'if (Test-Path -LiteralPath $sourceLocales) {',
    '  if (Test-Path -LiteralPath $targetLocales) { Remove-Item -LiteralPath $targetLocales -Recurse -Force -ErrorAction SilentlyContinue }',
    '  Copy-Item -LiteralPath $sourceLocales -Destination $targetDir -Recurse -Force',
    '}',
    '',
    '$targetResources = Join-Path $targetDir "resources"',
    'New-Item -ItemType Directory -Path $targetResources -Force | Out-Null',
    '$sourceResources = Join-Path $sourceRoot "resources"',
    'if (Test-Path -LiteralPath $sourceResources) {',
    '  Get-ChildItem -LiteralPath $sourceResources -File | ForEach-Object {',
    '    Copy-Item -LiteralPath $_.FullName -Destination (Join-Path $targetResources $_.Name) -Force',
    '  }',
    '}',
    '',
    'if (Test-Path -LiteralPath $sourceApp) {',
    '  if (Test-Path -LiteralPath $targetApp) { Remove-Item -LiteralPath $targetApp -Recurse -Force -ErrorAction SilentlyContinue }',
    '  Copy-Item -LiteralPath $sourceApp -Destination $targetResources -Recurse -Force',
    '}',
    '',
    'if ((Test-Path -LiteralPath $sourceLarp) -and -not (Test-Path -LiteralPath (Join-Path $targetLarp "bin\\vodka.exe")) -and -not (Test-Path -LiteralPath (Join-Path $targetLarp "bin\\larp.exe"))) {',
    '  Copy-Item -LiteralPath $sourceLarp -Destination $targetResources -Recurse -Force',
    '} elseif (Test-Path -LiteralPath $sourceLarp) {',
    '  $srcThaiHost = Join-Path $sourceLarp "bin\\mods\\ThaiHost.dll"',
    '  $tgtThaiOn = Join-Path $targetLarp "bin\\mods\\ThaiHost.dll"',
    '  $tgtThaiOff = Join-Path $targetLarp "bin\\mods\\ThaiHost.dll.off"',
    '  if ((Test-Path -LiteralPath $srcThaiHost) -and -not (Test-Path -LiteralPath $tgtThaiOn) -and -not (Test-Path -LiteralPath $tgtThaiOff)) {',
    '    New-Item -ItemType Directory -Path (Join-Path $targetLarp "bin\\mods") -Force | Out-Null',
    '    Copy-Item -LiteralPath $srcThaiHost -Destination $tgtThaiOn -Force',
    '  }',
    '  $srcMenyoo = Join-Path $sourceLarp "bin\\menyooStuff"',
    '  $tgtThaiPlugin = Join-Path $targetLarp "bin\\menyooStuff\\plugins\\gta6_thai.dll"',
    '  if ((Test-Path -LiteralPath $srcMenyoo) -and -not (Test-Path -LiteralPath $tgtThaiPlugin)) {',
    '    Copy-Item -LiteralPath $srcMenyoo -Destination (Join-Path $targetLarp "bin") -Recurse -Force',
    '  }',
    '}',
    '',
    relaunchLine,
    '',
    'foreach ($item in $cleanupItems) {',
    '  if ($item -and (Test-Path -LiteralPath $item)) {',
    '    Remove-Item -LiteralPath $item -Recurse -Force -ErrorAction SilentlyContinue',
    '  }',
    '}',
    'Remove-Item -LiteralPath $PSCommandPath -Force -ErrorAction SilentlyContinue',
    ''
  ].join('\r\n');
}

async function downloadAndStageLauncherUpdate(updateInfo, {
  targetDir,
  currentPid = process.pid,
  exeName = 'BPAG Launcher.exe',
  tempDir = os.tmpdir(),
  relaunch = true,
  onProgress,
  signal
} = {}) {
  if (!updateInfo?.asset?.url) {
    throw new Error('ไม่พบลิงก์ดาวน์โหลดไฟล์อัปเดต');
  }

  const stamp = `${Date.now()}-${process.pid}`;
  const zipPath = path.join(tempDir, `bpag-launcher-update-${stamp}.zip`);
  const extractDir = path.join(tempDir, `bpag-launcher-extract-${stamp}`);
  const scriptPath = path.join(tempDir, `bpag-apply-update-${stamp}.ps1`);

  try {
    await downloadLarpReleaseAsset(updateInfo.asset.url, zipPath, {
      expectedSize: Number(updateInfo.asset.size) || 0,
      signal,
      onProgress
    });

    await extractArchiveToDir(zipPath, extractDir);
    const sourceRoot = resolveExtractedAppRoot(extractDir, exeName);
    if (!sourceRoot) {
      throw new Error('ไม่พบไฟล์ BPAG Launcher ภายในแพ็กเกจอัปเดต');
    }

    const scriptContent = buildWindowsSelfUpdateScript({
      pid: currentPid,
      sourceRoot,
      targetDir,
      stagingCleanupDirs: [zipPath, extractDir],
      exeName,
      relaunch
    });
    fs.writeFileSync(scriptPath, `\uFEFF${scriptContent}`, 'utf8');

    return {
      zipPath,
      extractDir,
      sourceRoot,
      scriptPath
    };
  } catch (err) {
    await fs.promises.unlink(zipPath).catch(() => {});
    await fs.promises.rm(extractDir, { recursive: true, force: true }).catch(() => {});
    await fs.promises.unlink(scriptPath).catch(() => {});
    throw err;
  }
}

function launchSelfUpdateApplier(scriptPath) {
  const child = spawn(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden', '-File', path.resolve(scriptPath)],
    {
      detached: true,
      stdio: 'ignore',
      windowsHide: true
    }
  );
  child.unref();
  return child.pid;
}

module.exports = {
  LAUNCHER_REPO_URL,
  LAUNCHER_RELEASES_ATOM,
  LAUNCHER_TAGS_PAGE,
  LAUNCHER_RELEASES_PAGE,
  normalizeVersionString,
  parseSemver,
  compareSemver,
  parseLauncherExpandedAssetsHtml,
  checkForLauncherUpdate,
  resolveExtractedAppRoot,
  buildWindowsSelfUpdateScript,
  downloadAndStageLauncherUpdate,
  launchSelfUpdateApplier
};
