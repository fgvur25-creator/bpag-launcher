const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');

const {
  classifyAsset,
  parseReleasesPayload,
  parseReleasesAtom,
  parseTagsPageHtml,
  parseExpandedAssetsHtml,
  checkReleasesAtomUpdate,
  fetchLarpReleases,
  fetchLarpReleasesLive,
  downloadLarpReleaseAsset
} = require('../src/main/larpReleaseService');

test('classifyAsset categorizes Windows NVIDIA, AMD, and Intel Arc packages and ignores Linux', () => {
  assert.deepEqual(classifyAsset('larp-v1.3.0-windows-FULL.zip'), { vendor: 'nvidia', packageType: 'full' });
  assert.deepEqual(classifyAsset('larp-v1.3.0-windows-UPDATE.zip'), { vendor: 'nvidia', packageType: 'update' });
  assert.deepEqual(classifyAsset('larp-v1.3.0-amd-windows-amd-FULL.zip'), { vendor: 'amd', packageType: 'full' });
  assert.deepEqual(classifyAsset('larp-v1.3.0-amd-windows-amd-UPDATE.zip'), { vendor: 'amd', packageType: 'update' });
  assert.deepEqual(classifyAsset('larp-v1.3.0-arc-rc.1-windows-arc-FULL.zip'), { vendor: 'intel-arc', packageType: 'full' });
  assert.deepEqual(classifyAsset('larp-v1.3.0-arc-rc.1-windows-arc-UPDATE.zip'), { vendor: 'intel-arc', packageType: 'update' });

  assert.deepEqual(classifyAsset('larp-v1.3.1-rc.3-test1-windows-nvidia-UPDATE.zip'), { vendor: 'nvidia', packageType: 'update' });
  assert.deepEqual(classifyAsset('vodka-win64.zip'), { vendor: 'nvidia', packageType: 'full' });
  assert.equal(classifyAsset('vodka-linux-x86_64.tar.gz'), null);
  assert.equal(classifyAsset('larp-v1.3.0-linux-linux-FULL.zip'), null);
  assert.equal(classifyAsset('sha256.txt'), null);
});

test('parseReleasesPayload separates v1.3.0 and arc releases into GPU categories', () => {
  const sample = [
    {
      tag_name: 'v1.3.0',
      name: 'LarpCity v1.3.0 - NVIDIA, AMD and Linux',
      prerelease: false,
      published_at: '2026-12-09T01:12:27Z',
      assets: [
        { name: 'larp-v1.3.0-windows-FULL.zip', size: 1000, browser_download_url: 'https://example.com/nv-full.zip' },
        { name: 'larp-v1.3.0-windows-UPDATE.zip', size: 200, browser_download_url: 'https://example.com/nv-upd.zip' },
        { name: 'larp-v1.3.0-amd-windows-amd-FULL.zip', size: 1100, browser_download_url: 'https://example.com/amd-full.zip' },
        { name: 'larp-v1.3.0-amd-windows-amd-UPDATE.zip', size: 210, browser_download_url: 'https://example.com/amd-upd.zip' },
        { name: 'larp-v1.3.0-linux-linux-FULL.zip', size: 1200, browser_download_url: 'https://example.com/linux.zip' }
      ]
    },
    {
      tag_name: 'v1.3.0-arc-rc.1',
      name: 'LarpCity v1.3.0-arc-rc.1: Windows Intel Arc [Test]',
      prerelease: true,
      published_at: '2026-12-09T01:47:49Z',
      assets: [
        { name: 'larp-v1.3.0-arc-rc.1-windows-arc-FULL.zip', size: 1150, browser_download_url: 'https://example.com/arc-full.zip' },
        { name: 'larp-v1.3.0-arc-rc.1-windows-arc-UPDATE.zip', size: 220, browser_download_url: 'https://example.com/arc-upd.zip' }
      ]
    }
  ];

  const parsed = parseReleasesPayload(sample);
  assert.equal(parsed.categories.nvidia.length, 1);
  assert.equal(parsed.categories.nvidia[0].tagName, 'v1.3.0');
  assert.equal(parsed.categories.nvidia[0].fullAsset.name, 'larp-v1.3.0-windows-FULL.zip');
  assert.equal(parsed.categories.amd.length, 1);
  assert.equal(parsed.categories.amd[0].fullAsset.name, 'larp-v1.3.0-amd-windows-amd-FULL.zip');
  assert.equal(parsed.categories['intel-arc'].length, 1);
  assert.equal(parsed.categories['intel-arc'][0].tagName, 'v1.3.0-arc-rc.1');
});

test('fetchLarpReleases and downloadLarpReleaseAsset follow redirects and report progress', async () => {
  const payloadBytes = Buffer.from('PK\x03\x04MOCK_ZIP_PAYLOAD_DATA');
  let baseUrl = '';

  const server = http.createServer((req, res) => {
    if (req.url === '/releases') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify([
        {
          tag_name: 'v1.3.0',
          name: 'LarpCity v1.3.0',
          prerelease: false,
          assets: [
            {
              name: 'larp-v1.3.0-windows-FULL.zip',
              size: payloadBytes.length,
              browser_download_url: `${baseUrl}/redirect-asset`
            }
          ]
        }
      ]));
      return;
    }

    if (req.url === '/redirect-asset') {
      res.writeHead(302, { Location: `${baseUrl}/actual-file.zip` });
      res.end();
      return;
    }

    if (req.url === '/actual-file.zip') {
      res.writeHead(200, {
        'Content-Type': 'application/zip',
        'Content-Length': payloadBytes.length
      });
      res.end(payloadBytes);
      return;
    }

    res.writeHead(404);
    res.end();
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  baseUrl = `http://127.0.0.1:${addr.port}`;

  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'larp-dl-test-'));
  const destFile = path.join(tempDir, 'downloaded.zip');

  try {
    const releases = await fetchLarpReleases({ apiUrl: `${baseUrl}/releases` });
    const asset = releases.categories.nvidia[0].fullAsset;
    const progressEvents = [];

    const dl = await downloadLarpReleaseAsset(asset.url, destFile, {
      expectedSize: asset.size,
      onProgress: (p) => progressEvents.push(p)
    });

    assert.equal(dl.bytesDownloaded, payloadBytes.length);
    assert.deepEqual(fs.readFileSync(destFile), payloadBytes);
    assert.ok(progressEvents.some((p) => p.phase === 'extracting' && p.percent === 100));
  } finally {
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

test('parseReleasesAtom and parseExpandedAssetsHtml extract latest releases and GPU zips', () => {
  const atomXml = `<?xml version="1.0" encoding="UTF-8"?>
  <feed xmlns="http://www.w3.org/2005/Atom">
    <entry>
      <id>tag:github.com,2008:Repository/1/v1.3.2-rc.1</id>
      <updated>2026-12-09T11:05:00Z</updated>
      <link rel="alternate" type="text/html" href="https://github.com/larpcity/larp/releases/tag/v1.3.2-rc.1"/>
      <title>LarpCity v1.3.2-rc.1 - Windows NVIDIA [Test]</title>
    </entry>
  </feed>`;

  const atomParsed = parseReleasesAtom(atomXml);
  assert.equal(atomParsed.entries.length, 1);
  assert.equal(atomParsed.entries[0].tagName, 'v1.3.2-rc.1');
  assert.equal(atomParsed.entries[0].prerelease, true);
  assert.match(atomParsed.signature, /v1\.3\.2-rc\.1@2026-12-09T11:05:00Z/);

  const expandedHtml = `
    <ul>
      <li>
        <a href="/larpcity/larp/releases/download/v1.3.2-rc.1/larp-v1.3.2-rc.1-windows-FULL.zip">full</a>
        <span>127 MB</span>
      </li>
      <li>
        <a href="/larpcity/larp/releases/download/v1.3.2-rc.1/larp-v1.3.2-rc.1-windows-UPDATE.zip">upd</a>
        <span>17.2 MB</span>
      </li>
      <li>
        <a href="/larpcity/larp/releases/download/v1.3.2-rc.1/larp-v1.3.2-rc.1-linux-linux-FULL.zip">linux</a>
        <span>130 MB</span>
      </li>
    </ul>`;

  const grouped = parseExpandedAssetsHtml(expandedHtml, 'v1.3.2-rc.1');
  assert.equal(grouped.nvidia.full.name, 'larp-v1.3.2-rc.1-windows-FULL.zip');
  assert.equal(grouped.nvidia.full.sizeLabel, '127 MB');
  assert.equal(grouped.nvidia.update.name, 'larp-v1.3.2-rc.1-windows-UPDATE.zip');
  assert.equal(grouped.nvidia.update.sizeLabel, '17.2 MB');
  assert.equal(grouped.amd.full, null);
});

test('checkReleasesAtomUpdate uses ETag 304 and fetchLarpReleasesLive supplements lagging API cache', async () => {
  let hasNewVersion = false;
  let baseUrl = '';

  const server = http.createServer((req, res) => {
    if (req.url === '/releases.atom') {
      const currentEtag = hasNewVersion ? '"etag-v2"' : '"etag-v1"';
      if (req.headers['if-none-match'] === currentEtag) {
        res.writeHead(304, { ETag: currentEtag });
        res.end();
        return;
      }

      const entries = hasNewVersion
        ? `
          <entry>
            <updated>2026-12-09T11:10:00Z</updated>
            <link rel="alternate" href="https://github.com/larpcity/larp/releases/tag/v1.3.2"/>
            <title>LarpCity v1.3.2 - Windows NVIDIA</title>
          </entry>
          <entry>
            <updated>2026-12-09T11:00:00Z</updated>
            <link rel="alternate" href="https://github.com/larpcity/larp/releases/tag/v1.3.0"/>
            <title>LarpCity v1.3.0</title>
          </entry>`
        : `
          <entry>
            <updated>2026-12-09T11:00:00Z</updated>
            <link rel="alternate" href="https://github.com/larpcity/larp/releases/tag/v1.3.0"/>
            <title>LarpCity v1.3.0</title>
          </entry>`;

      res.writeHead(200, { 'Content-Type': 'application/atom+xml', ETag: currentEtag });
      res.end(`<feed xmlns="http://www.w3.org/2005/Atom">${entries}</feed>`);
      return;
    }

    // Simulated REST API still returning cached v1.3.0 only
    if (req.url === '/api/releases') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify([
        {
          tag_name: 'v1.3.0',
          name: 'LarpCity v1.3.0',
          prerelease: false,
          published_at: '2026-12-09T11:00:00Z',
          assets: [
            {
              name: 'larp-v1.3.0-windows-FULL.zip',
              size: 1024,
              browser_download_url: `${baseUrl}/old.zip`
            }
          ]
        }
      ]));
      return;
    }

    if (req.url === '/expanded/v1.3.2') {
      res.writeHead(200, { 'Content-Type': 'text/html' });
      res.end(`
        <ul>
          <li>
            <a href="/larpcity/larp/releases/download/v1.3.2/larp-v1.3.2-windows-FULL.zip">full</a>
            <span>128 MB</span>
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
    const firstAtom = await checkReleasesAtomUpdate({ atomUrl: `${baseUrl}/releases.atom` });
    assert.equal(firstAtom.notModified, false);
    assert.equal(firstAtom.etag, '"etag-v1"');

    const unchangedAtom = await checkReleasesAtomUpdate({
      atomUrl: `${baseUrl}/releases.atom`,
      etag: firstAtom.etag
    });
    assert.equal(unchangedAtom.notModified, true);

    // Simulate new release published on GitHub while API is still cached
    hasNewVersion = true;
    const secondAtom = await checkReleasesAtomUpdate({
      atomUrl: `${baseUrl}/releases.atom`,
      etag: firstAtom.etag
    });
    assert.equal(secondAtom.notModified, false);
    assert.equal(secondAtom.entries[0].tagName, 'v1.3.2');

    const live = await fetchLarpReleasesLive({
      apiUrl: `${baseUrl}/api/releases`,
      atomUrl: `${baseUrl}/releases.atom`,
      expandedAssetsBaseUrl: `${baseUrl}/expanded`,
      atomEntries: secondAtom.entries
    });

    assert.equal(live.categories.nvidia.length, 2);
    assert.equal(live.categories.nvidia[0].tagName, 'v1.3.2');
    assert.equal(live.categories.nvidia[0].fullAsset.name, 'larp-v1.3.2-windows-FULL.zip');
    assert.equal(live.categories.nvidia[1].tagName, 'v1.3.0');
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('fetchLarpReleasesLive aggregates paginated /tags HTML across NVIDIA, AMD, and Intel Arc without api.github.com', async () => {
  let baseUrl = '';
  const server = http.createServer((req, res) => {
    if (req.url === '/larpcity/larp/tags') {
      res.writeHead(200, { 'Content-Type': 'text/html' });
      res.end(`
        <div class="Box-row">
          <a href="/larpcity/larp/releases/tag/v1.3.1-rc.3">v1.3.1-rc.3</a>
          <relative-time datetime="2026-12-09T19:49:01Z"></relative-time>
        </div>
        <div class="Box-row">
          <a href="/larpcity/larp/releases/tag/v1.3.1-linux-rc.3">v1.3.1-linux-rc.3</a>
        </div>
        <a href="/larpcity/larp/tags?after=page2">Next</a>
      `);
      return;
    }

    if (req.url === '/larpcity/larp/tags?after=page2') {
      res.writeHead(200, { 'Content-Type': 'text/html' });
      res.end(`
        <div class="Box-row">
          <a href="/larpcity/larp/releases/tag/v1.3.1-amd-rc.3">v1.3.1-amd-rc.3</a>
          <relative-time datetime="2026-12-09T18:00:00Z"></relative-time>
        </div>
        <div class="Box-row">
          <a href="/larpcity/larp/releases/tag/v1.3.0">v1.3.0</a>
          <relative-time datetime="2026-12-08T12:00:00Z"></relative-time>
        </div>
      `);
      return;
    }

    if (req.url === '/expanded/v1.3.1-rc.3') {
      res.writeHead(200, { 'Content-Type': 'text/html' });
      res.end(`<ul><li><a href="/larpcity/larp/releases/download/v1.3.1-rc.3/larp-v1.3.1-rc.3-windows-FULL.zip">f</a><span>127 MB</span></li></ul>`);
      return;
    }

    if (req.url === '/expanded/v1.3.1-amd-rc.3') {
      res.writeHead(200, { 'Content-Type': 'text/html' });
      res.end(`<ul><li><a href="/larpcity/larp/releases/download/v1.3.1-amd-rc.3/larp-v1.3.1-amd-rc.3-windows-amd-FULL.zip">f</a><span>128 MB</span></li></ul>`);
      return;
    }

    if (req.url === '/expanded/v1.3.0') {
      res.writeHead(200, { 'Content-Type': 'text/html' });
      res.end(`<ul>
        <li><a href="/larpcity/larp/releases/download/v1.3.0/larp-v1.3.0-windows-FULL.zip">nv</a><span>126 MB</span></li>
        <li><a href="/larpcity/larp/releases/download/v1.3.0/larp-v1.3.0-amd-windows-amd-FULL.zip">amd</a><span>127 MB</span></li>
      </ul>`);
      return;
    }

    res.writeHead(404);
    res.end();
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;

  try {
    const parsedPage = parseTagsPageHtml('<div class="Box-row"><a href="/skuza-oss/vodka/releases/tag/v0.7.7">v0.7.7</a></div><a href="/skuza-oss/vodka/tags?after=abc">Next</a>');
    assert.equal(parsedPage.entries[0].tagName, 'v0.7.7');
    assert.equal(parsedPage.nextUrl, 'https://github.com/skuza-oss/vodka/tags?after=abc');

    const result = await fetchLarpReleasesLive({
      tagsUrl: `${baseUrl}/larpcity/larp/tags`,
      atomUrl: `${baseUrl}/missing.atom`,
      expandedAssetsBaseUrl: `${baseUrl}/expanded`
    });

    assert.equal(result.categories.nvidia.length, 2);
    assert.equal(result.categories.nvidia[0].tagName, 'v1.3.1-rc.3');
    assert.equal(result.categories.nvidia[1].tagName, 'v1.3.0');
    assert.equal(result.categories.amd.length, 2);
    assert.equal(result.categories.amd[0].tagName, 'v1.3.1-amd-rc.3');
    assert.equal(result.categories.amd[1].tagName, 'v1.3.0');
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('parseTagsPageHtml supports Forgejo ?page=N pagination and If-Modified-Since on releases.atom', async () => {
  const forgejoHtml = `
    <table>
      <tr>
        <td><a href="/larpcity/larp/releases/tag/v1.4-rc.1">v1.4-rc.1</a><time-since datetime="2026-12-14T05:22:51Z"></time-since></td>
      </tr>
      <tr>
        <td><a href="/larpcity/larp/releases/tag/v1.3.1">v1.3.1</a><relative-time datetime="2026-12-12T00:00:00Z"></relative-time></td>
      </tr>
    </table>
    <a href="/larpcity/larp/tags?page=2&amp;q=">2</a>
    <a href="/larpcity/larp/tags?page=3&amp;q=">3</a>
  `;
  const p1 = parseTagsPageHtml(forgejoHtml, 'https://git.larpcity.xyz', 'https://git.larpcity.xyz/larpcity/larp/tags');
  assert.equal(p1.entries.length, 2);
  assert.equal(p1.entries[0].tagName, 'v1.4-rc.1');
  assert.equal(p1.entries[1].tagName, 'v1.3.1');
  assert.equal(p1.entries[1].prerelease, false);
  assert.equal(p1.nextUrl, 'https://git.larpcity.xyz/larpcity/larp/tags?page=2&q=');

  const p2 = parseTagsPageHtml(forgejoHtml, 'https://git.larpcity.xyz', 'https://git.larpcity.xyz/larpcity/larp/tags?page=2&q=');
  assert.equal(p2.nextUrl, 'https://git.larpcity.xyz/larpcity/larp/tags?page=3&q=');

  const server = http.createServer((req, res) => {
    if (req.url === '/releases.atom') {
      if (req.headers['if-modified-since'] === 'Wed, 16 Dec 2026 08:57:53 GMT') {
        res.writeHead(304, { 'Last-Modified': 'Wed, 16 Dec 2026 08:57:53 GMT' });
        res.end();
        return;
      }
      res.writeHead(200, {
        'Content-Type': 'application/atom+xml',
        'Last-Modified': 'Wed, 16 Dec 2026 08:57:53 GMT'
      });
      res.end('<feed xmlns="http://www.w3.org/2005/Atom"><entry><link href="https://git.larpcity.xyz/larpcity/larp/releases/tag/v1.4-rc.1"/><title>LarpCity v1.4-rc.1</title><updated>2026-12-14T05:22:51Z</updated></entry></feed>');
      return;
    }
    res.writeHead(404);
    res.end();
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  try {
    const first = await checkReleasesAtomUpdate({ atomUrl: `${baseUrl}/releases.atom` });
    assert.equal(first.notModified, false);
    assert.equal(first.lastModified, 'Wed, 16 Dec 2026 08:57:53 GMT');
    const second = await checkReleasesAtomUpdate({
      atomUrl: `${baseUrl}/releases.atom`,
      lastModified: first.lastModified
    });
    assert.equal(second.notModified, true);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
