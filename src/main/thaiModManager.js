const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');
const {
  decodeXmlEntities,
  fetchTextUrl,
  parseReleasesAtom,
  parseTagsPageHtml,
  downloadLarpReleaseAsset
} = require('./larpReleaseService');

const THAI_MOD_REPO_URL = 'https://github.com/fgvur25-creator/bpag-launcher';
const THAI_MOD_RELEASES_ATOM = `${THAI_MOD_REPO_URL}/releases.atom`;
const THAI_MOD_TAGS_PAGE = `${THAI_MOD_REPO_URL}/tags`;
const THAI_MOD_RELEASES_PAGE = `${THAI_MOD_REPO_URL}/releases`;

const RUNTIME_JUNK_FILES = new Set([
  'gta6_thai.log',
  'gta6_thai_host.log',
  'gta6_thai_seen.txt',
  'gta6_thai_files.txt'
]);

const RUNTIME_JUNK_DIRS = new Set([
  'dump'
]);

function isFileSafe(filePath) {
  try {
    return fs.statSync(filePath).isFile();
  } catch {
    return false;
  }
}

function isDirSafe(dirPath) {
  try {
    return fs.statSync(dirPath).isDirectory();
  } catch {
    return false;
  }
}

function getFileSizeSafe(filePath) {
  try {
    const stat = fs.statSync(filePath);
    return stat.isFile() ? stat.size : 0;
  } catch {
    return 0;
  }
}

function countFilesInDir(dirPath) {
  if (!isDirSafe(dirPath)) return 0;
  let count = 0;
  try {
    const entries = fs.readdirSync(dirPath, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.isFile()) count += 1;
      else if (entry.isDirectory()) count += countFilesInDir(path.join(dirPath, entry.name));
    }
  } catch {
    return count;
  }
  return count;
}

function readTailLines(filePath, maxLines = 30) {
  if (!isFileSafe(filePath)) return '';
  try {
    const text = fs.readFileSync(filePath, 'utf8');
    const lines = text.split(/\r?\n/).filter((l) => l.length > 0);
    return lines.slice(-maxLines).join('\n');
  } catch {
    return '';
  }
}

function getThaiModPaths(larpDir) {
  const resolvedLarpDir = larpDir ? path.resolve(String(larpDir)) : '';
  const binDir = resolvedLarpDir ? path.join(resolvedLarpDir, 'bin') : '';
  const modsDir = binDir ? path.join(binDir, 'mods') : '';
  const menyooDir = binDir ? path.join(binDir, 'menyooStuff') : '';
  const pluginsDir = menyooDir ? path.join(menyooDir, 'plugins') : '';
  const fontReplaceDir = pluginsDir ? path.join(pluginsDir, 'gta6_thai', 'replace') : '';

  return {
    larpDir: resolvedLarpDir,
    binDir,
    modsDir,
    hostEnabledPath: modsDir ? path.join(modsDir, 'ThaiHost.dll') : '',
    hostDisabledPath: modsDir ? path.join(modsDir, 'ThaiHost.dll.off') : '',
    menyooDir,
    pluginsDir,
    pluginDllPath: pluginsDir ? path.join(pluginsDir, 'gta6_thai.dll') : '',
    stringsPath: pluginsDir ? path.join(pluginsDir, 'gta6_thai_strings.tsv') : '',
    fontReplaceDir,
    rvasPath: menyooDir ? path.join(menyooDir, 'rvas.json') : '',
    hostLogPath: binDir ? path.join(binDir, 'logs', 'gta6_thai_host.log') : '',
    pluginLogPath: pluginsDir ? path.join(pluginsDir, 'gta6_thai.log') : ''
  };
}

function inspectThaiMod(larpDir, { includeLogs = false } = {}) {
  const paths = getThaiModPaths(larpDir);
  if (!paths.larpDir) {
    return {
      larpDir: '',
      installed: false,
      enabled: false,
      language: 'en',
      hostState: 'missing',
      hasHostEnabled: false,
      hasHostDisabled: false,
      hasPluginDll: false,
      hasStrings: false,
      hasFonts: false,
      hasRvas: false,
      stringsSizeBytes: 0,
      fontFileCount: 0,
      missingItems: ['ยังไม่ได้ตั้งค่าโฟลเดอร์ LarpCity'],
      paths,
      hostLogTail: '',
      pluginLogTail: ''
    };
  }

  const hasHostEnabled = isFileSafe(paths.hostEnabledPath);
  const hasHostDisabled = isFileSafe(paths.hostDisabledPath);
  const hasHost = hasHostEnabled || hasHostDisabled;
  const hasPluginDll = isFileSafe(paths.pluginDllPath);
  const hasStrings = isFileSafe(paths.stringsPath);
  const stringsSizeBytes = hasStrings ? getFileSizeSafe(paths.stringsPath) : 0;
  const fontFileCount = countFilesInDir(paths.fontReplaceDir);
  const hasFonts = fontFileCount > 0;
  const hasRvas = isFileSafe(paths.rvasPath);

  const missingItems = [];
  if (!hasHost) missingItems.push('bin\\mods\\ThaiHost.dll');
  if (!hasPluginDll) missingItems.push('bin\\menyooStuff\\plugins\\gta6_thai.dll');
  if (!hasStrings) missingItems.push('bin\\menyooStuff\\plugins\\gta6_thai_strings.tsv');
  if (!hasFonts) missingItems.push('bin\\menyooStuff\\plugins\\gta6_thai\\replace\\ (ฟอนต์ไทย)');

  const installed = hasHost && hasPluginDll && hasStrings;
  const enabled = hasHostEnabled && hasPluginDll && hasStrings;
  const hostState = hasHostEnabled ? 'enabled' : (hasHostDisabled ? 'disabled' : 'missing');

  return {
    larpDir: paths.larpDir,
    installed,
    enabled,
    language: enabled ? 'th' : 'en',
    hostState,
    hasHostEnabled,
    hasHostDisabled,
    hasPluginDll,
    hasStrings,
    hasFonts,
    hasRvas,
    stringsSizeBytes,
    fontFileCount,
    missingItems,
    paths,
    hostLogTail: includeLogs ? readTailLines(paths.hostLogPath, 30) : '',
    pluginLogTail: includeLogs ? readTailLines(paths.pluginLogPath, 30) : ''
  };
}

function setThaiModEnabled(larpDir, enabled, { gameRunning = false } = {}) {
  if (gameRunning) {
    return {
      ok: false,
      error: 'กรุณาปิดเกมก่อนสลับภาษาในเกม (Thai / English)'
    };
  }

  const status = inspectThaiMod(larpDir);
  if (!status.larpDir) {
    return { ok: false, error: 'ยังไม่ได้กำหนดโฟลเดอร์ LarpCity' };
  }

  const { hostEnabledPath, hostDisabledPath } = status.paths;

  if (enabled) {
    if (!status.hasPluginDll || !status.hasStrings) {
      return {
        ok: false,
        error: `ไฟล์ม็อดภาษาไทยไม่ครบ (${status.missingItems.join(', ')}) กรุณากด "นำเข้าม็อดภาษาไทย..."`
      };
    }
    if (!status.hasHostEnabled && !status.hasHostDisabled) {
      return {
        ok: false,
        error: 'ไม่พบไฟล์ bin\\mods\\ThaiHost.dll กรุณากด "นำเข้าม็อดภาษาไทย..."'
      };
    }
    if (!status.hasHostEnabled && status.hasHostDisabled) {
      fs.renameSync(hostDisabledPath, hostEnabledPath);
    } else if (status.hasHostEnabled && status.hasHostDisabled) {
      fs.rmSync(hostDisabledPath, { force: true });
    }
  } else {
    if (status.hasHostEnabled) {
      if (status.hasHostDisabled) {
        fs.rmSync(hostDisabledPath, { force: true });
      }
      fs.renameSync(hostEnabledPath, hostDisabledPath);
    }
  }

  return {
    ok: true,
    status: inspectThaiMod(larpDir)
  };
}

function isBinWithThaiMod(candidateBinDir) {
  if (!isDirSafe(candidateBinDir)) return false;
  const hasHost = isFileSafe(path.join(candidateBinDir, 'mods', 'ThaiHost.dll')) ||
    isFileSafe(path.join(candidateBinDir, 'mods', 'ThaiHost.dll.off'));
  const hasPlugin = isFileSafe(path.join(candidateBinDir, 'menyooStuff', 'plugins', 'gta6_thai.dll'));
  const hasStrings = isFileSafe(path.join(candidateBinDir, 'menyooStuff', 'plugins', 'gta6_thai_strings.tsv'));
  return hasHost && hasPlugin && hasStrings;
}

function resolveThaiModSourceBin(inputDir) {
  if (!inputDir || typeof inputDir !== 'string' || !inputDir.trim()) return '';
  const resolved = path.resolve(inputDir.trim());
  if (!isDirSafe(resolved)) return '';

  const candidates = [
    resolved,
    path.join(resolved, 'bin'),
    path.join(resolved, 'Larp', 'bin'),
    path.join(resolved, 'runtime', 'Larp', 'bin'),
    path.join(resolved, 'resources', 'Larp', 'bin'),
    path.join(resolved, 'BPAG Launcher', 'resources', 'Larp', 'bin')
  ];

  for (const candidate of candidates) {
    if (isBinWithThaiMod(candidate)) {
      return candidate;
    }
  }

  // Also check one level of nested directories (e.g. extracted ZIP with a top-level folder)
  try {
    const entries = fs.readdirSync(resolved, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const sub = path.join(resolved, entry.name);
      for (const nested of [sub, path.join(sub, 'bin'), path.join(sub, 'Larp', 'bin'), path.join(sub, 'resources', 'Larp', 'bin')]) {
        if (isBinWithThaiMod(nested)) {
          return nested;
        }
      }
    }
  } catch {
    // Ignore unreadable directories
  }
  return '';
}

function copyCleanTree(srcDir, destDir) {
  fs.mkdirSync(destDir, { recursive: true });
  let count = 0;
  const entries = fs.readdirSync(srcDir, { withFileTypes: true });
  for (const entry of entries) {
    const lower = entry.name.toLowerCase();
    const srcPath = path.join(srcDir, entry.name);
    const destPath = path.join(destDir, entry.name);
    if (entry.isDirectory()) {
      if (RUNTIME_JUNK_DIRS.has(lower)) continue;
      count += copyCleanTree(srcPath, destPath);
    } else if (entry.isFile()) {
      if (RUNTIME_JUNK_FILES.has(lower) || lower.endsWith('.log')) continue;
      fs.copyFileSync(srcPath, destPath);
      count += 1;
    }
  }
  return count;
}

function importThaiModFromFolder(sourceDir, targetLarpDir, { enableAfterImport = true, gameRunning = false } = {}) {
  if (gameRunning) {
    return { ok: false, error: 'กรุณาปิดเกมก่อนนำเข้าไฟล์ม็อดภาษาไทย' };
  }
  if (!targetLarpDir) {
    return { ok: false, error: 'ยังไม่ได้กำหนดโฟลเดอร์ LarpCity ปลายทาง' };
  }

  const sourceBin = resolveThaiModSourceBin(sourceDir);
  if (!sourceBin) {
    return {
      ok: false,
      error: 'ไม่พบชุดไฟล์ม็อดภาษาไทยครบถ้วน (ต้องมี mods\\ThaiHost.dll, menyooStuff\\plugins\\gta6_thai.dll และ gta6_thai_strings.tsv)'
    };
  }

  const targetPaths = getThaiModPaths(targetLarpDir);
  if (path.resolve(sourceBin).toLowerCase() === path.resolve(targetPaths.binDir).toLowerCase()) {
    const res = setThaiModEnabled(targetLarpDir, enableAfterImport, { gameRunning });
    return res.ok
      ? { ok: true, copiedFiles: 0, status: res.status }
      : res;
  }

  fs.mkdirSync(targetPaths.modsDir, { recursive: true });
  fs.mkdirSync(targetPaths.menyooDir, { recursive: true });

  let copiedFiles = 0;
  const srcHostEnabled = path.join(sourceBin, 'mods', 'ThaiHost.dll');
  const srcHostDisabled = path.join(sourceBin, 'mods', 'ThaiHost.dll.off');
  const srcHost = isFileSafe(srcHostEnabled) ? srcHostEnabled : srcHostDisabled;

  if (enableAfterImport) {
    if (isFileSafe(targetPaths.hostDisabledPath)) {
      fs.rmSync(targetPaths.hostDisabledPath, { force: true });
    }
    fs.copyFileSync(srcHost, targetPaths.hostEnabledPath);
  } else {
    if (isFileSafe(targetPaths.hostEnabledPath)) {
      fs.rmSync(targetPaths.hostEnabledPath, { force: true });
    }
    fs.copyFileSync(srcHost, targetPaths.hostDisabledPath);
  }
  copiedFiles += 1;

  copiedFiles += copyCleanTree(path.join(sourceBin, 'menyooStuff'), targetPaths.menyooDir);

  return {
    ok: true,
    copiedFiles,
    sourceBin,
    status: inspectThaiMod(targetLarpDir)
  };
}

function parseThaiModExpandedAssetsHtml(htmlText, origin = 'https://github.com') {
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
  const dedicated = candidates.find((c) => /thai[-_ ]?mod.*\.zip$/i.test(c.name) || /bpag[-_ ]?thai.*\.zip$/i.test(c.name));
  return dedicated || null;
}

async function fetchThaiModReleaseEntries({
  atomUrl = THAI_MOD_RELEASES_ATOM,
  tagsUrl = THAI_MOD_TAGS_PAGE,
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

async function fetchLatestThaiModRelease({
  atomUrl = THAI_MOD_RELEASES_ATOM,
  tagsUrl = THAI_MOD_TAGS_PAGE,
  expandedAssetsBaseUrl = `${THAI_MOD_RELEASES_PAGE}/expanded_assets`,
  maxReleasesToScan = 6,
  signal
} = {}) {
  const entries = await fetchThaiModReleaseEntries({ atomUrl, tagsUrl, signal });
  const cleanBase = expandedAssetsBaseUrl.replace(/\/+$/, '');
  const toScan = entries.filter((e) => e?.tagName).slice(0, maxReleasesToScan);

  for (const entry of toScan) {
    const assetsUrl = `${cleanBase}/${encodeURIComponent(entry.tagName)}`;
    const assetsOrigin = new URL(assetsUrl).origin;
    try {
      const assetsHtml = await fetchTextUrl(assetsUrl, {
        signal,
        accept: 'text/html',
        timeoutMs: 12000
      });
      const asset = parseThaiModExpandedAssetsHtml(assetsHtml, assetsOrigin);
      if (asset) {
        return {
          found: true,
          tagName: entry.tagName,
          name: entry.name || `BPAG Thai Mod ${entry.tagName}`,
          publishedAt: entry.updated || '',
          htmlUrl: entry.htmlUrl || `${THAI_MOD_RELEASES_PAGE}/tag/${encodeURIComponent(entry.tagName)}`,
          asset,
          checkedAt: new Date().toISOString()
        };
      }
    } catch (err) {
      if (signal?.aborted) throw err;
    }
  }

  return {
    found: false,
    tagName: toScan[0]?.tagName || '',
    htmlUrl: THAI_MOD_RELEASES_PAGE,
    asset: null,
    checkedAt: new Date().toISOString()
  };
}

function extractZipToTempDir(zipPath, destDir) {
  return new Promise((resolve, reject) => {
    const psScript = [
      'Add-Type -AssemblyName System.IO.Compression.FileSystem;',
      'if (Test-Path -LiteralPath $env:BPAG_THAI_DEST) { Remove-Item -LiteralPath $env:BPAG_THAI_DEST -Recurse -Force };',
      '[System.IO.Compression.ZipFile]::ExtractToDirectory($env:BPAG_THAI_ZIP, $env:BPAG_THAI_DEST)'
    ].join(' ');

    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', psScript],
      {
        windowsHide: true,
        env: {
          ...process.env,
          BPAG_THAI_ZIP: path.resolve(zipPath),
          BPAG_THAI_DEST: path.resolve(destDir)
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

async function installThaiModFromZip(zipPath, targetLarpDir, { enableAfterInstall = true, gameRunning = false } = {}) {
  if (gameRunning) {
    return { ok: false, error: 'กรุณาปิดเกมก่อนติดตั้งม็อดภาษาไทย' };
  }
  const resolvedZip = zipPath ? path.resolve(String(zipPath)) : '';
  if (!resolvedZip || !isFileSafe(resolvedZip)) {
    return { ok: false, error: 'ไม่พบไฟล์ ZIP ม็อดภาษาไทยที่เลือก' };
  }
  if (!targetLarpDir) {
    return { ok: false, error: 'ยังไม่ได้กำหนดโฟลเดอร์ LarpCity ปลายทาง' };
  }

  const tempExtractDir = path.join(os.tmpdir(), `bpag-thaimod-extract-${Date.now()}`);
  try {
    await extractZipToTempDir(resolvedZip, tempExtractDir);
    const res = importThaiModFromFolder(tempExtractDir, targetLarpDir, {
      enableAfterImport: enableAfterInstall,
      gameRunning
    });
    return res;
  } finally {
    fs.rmSync(tempExtractDir, { recursive: true, force: true });
  }
}

async function downloadAndInstallThaiMod(assetReq, {
  targetLarpDir,
  onProgress = () => {},
  signal,
  enableAfterInstall = true,
  gameRunning = false,
  downloader = downloadLarpReleaseAsset
} = {}) {
  if (gameRunning) {
    return { ok: false, error: 'กรุณาปิดเกมก่อนดาวน์โหลดและติดตั้งม็อดภาษาไทย' };
  }
  if (!assetReq?.url) {
    return { ok: false, error: 'ไม่พบลิงก์ดาวน์โหลดของไฟล์ม็อดภาษาไทย' };
  }
  if (!targetLarpDir) {
    return { ok: false, error: 'ยังไม่ได้กำหนดโฟลเดอร์ LarpCity ปลายทาง' };
  }

  const tempZipPath = path.join(os.tmpdir(), `bpag-thaimod-${Date.now()}.zip`);
  try {
    await downloader(assetReq.url, tempZipPath, {
      expectedSize: Number(assetReq.size) || 0,
      signal,
      onProgress: (p) => {
        onProgress({
          ...p,
          phase: 'downloading',
          fileName: assetReq.name || 'BPAG-ThaiMod.zip'
        });
      }
    });

    onProgress({
      phase: 'extracting',
      percent: 100,
      bytesDownloaded: Number(assetReq.size) || 0,
      totalBytes: Number(assetReq.size) || 0,
      speedBytesPerSec: 0,
      fileName: assetReq.name || 'BPAG-ThaiMod.zip'
    });

    const installRes = await installThaiModFromZip(tempZipPath, targetLarpDir, {
      enableAfterInstall,
      gameRunning
    });

    if (!installRes.ok) {
      return installRes;
    }

    onProgress({
      phase: 'complete',
      percent: 100,
      bytesDownloaded: Number(assetReq.size) || 0,
      totalBytes: Number(assetReq.size) || 0,
      speedBytesPerSec: 0,
      fileName: assetReq.name || 'BPAG-ThaiMod.zip'
    });

    return installRes;
  } finally {
    fs.rmSync(tempZipPath, { force: true });
  }
}

module.exports = {
  THAI_MOD_REPO_URL,
  THAI_MOD_RELEASES_ATOM,
  THAI_MOD_TAGS_PAGE,
  THAI_MOD_RELEASES_PAGE,
  getThaiModPaths,
  inspectThaiMod,
  setThaiModEnabled,
  resolveThaiModSourceBin,
  importThaiModFromFolder,
  parseThaiModExpandedAssetsHtml,
  fetchLatestThaiModRelease,
  installThaiModFromZip,
  downloadAndInstallThaiMod
};
