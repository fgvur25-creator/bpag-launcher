const fs = require('fs');
const path = require('path');
const http = require('http');
const https = require('https');

const LARP_REPO_ORIGIN = 'https://github.com';
const LARP_RELEASES_API = 'https://git.gtahub.st/api/v1/repos/skuza/vodka/releases?limit=25';
const LARP_RELEASE_BY_TAG_API = 'https://git.gtahub.st/api/v1/repos/skuza/vodka/releases/tags';
const LARP_TAGS_PAGE = 'https://github.com/skuza-oss/vodka/tags';
const LARP_RELEASES_PAGE = 'https://github.com/skuza-oss/vodka/releases';
const LARP_RELEASES_ATOM = 'https://github.com/skuza-oss/vodka/releases.atom';
const LARP_EXPANDED_ASSETS_BASE = `${LARP_RELEASES_PAGE}/expanded_assets`;

const GITHUB_RELEASES_API = LARP_RELEASES_API;
const GITHUB_TAGS_PAGE = LARP_TAGS_PAGE;
const GITHUB_RELEASES_PAGE = LARP_RELEASES_PAGE;
const GITHUB_RELEASES_ATOM = LARP_RELEASES_ATOM;
const MAX_REDIRECTS = 8;

const VENDOR_LABELS = {
  nvidia: 'NVIDIA',
  amd: 'AMD',
  'intel-arc': 'Intel Arc'
};

function classifyAsset(assetName) {
  if (!assetName || typeof assetName !== 'string') return null;
  const lower = assetName.toLowerCase();

  if (!lower.endsWith('.zip') || lower.includes('linux')) {
    return null;
  }

  // VODKA single universal Windows x64 archive (e.g. vodka-win64.zip)
  if (/^vodka(?:[-_].*)?-win(?:64|32|x64)?\.zip$/i.test(lower)) {
    return { vendor: 'nvidia', packageType: 'full' };
  }

  let packageType = null;
  if (lower.endsWith('-full.zip')) {
    packageType = 'full';
  } else if (lower.endsWith('-update.zip')) {
    packageType = 'update';
  } else {
    return null;
  }

  let vendor = null;
  if (lower.includes('-windows-arc-') || lower.includes('-arc-windows')) {
    vendor = 'intel-arc';
  } else if (lower.includes('-windows-amd-') || lower.includes('-amd-windows')) {
    vendor = 'amd';
  } else if (
    lower.includes('-windows-nvidia-') ||
    lower.includes('-nvidia-windows') ||
    /-windows-(full|update)\.zip$/i.test(lower)
  ) {
    vendor = 'nvidia';
  }

  if (!vendor) return null;
  return { vendor, packageType };
}

function parseReleasesPayload(apiReleases, releasesPageUrl = LARP_TAGS_PAGE) {
  if (!Array.isArray(apiReleases)) {
    throw new Error('LarpCity releases response is not an array');
  }

  const categories = {
    nvidia: [],
    amd: [],
    'intel-arc': []
  };

  for (const rel of apiReleases) {
    if (!rel || typeof rel !== 'object' || rel.draft) continue;

    const groupedByVendor = {
      nvidia: { full: null, update: null },
      amd: { full: null, update: null },
      'intel-arc': { full: null, update: null }
    };

    const assets = Array.isArray(rel.assets) ? rel.assets : [];
    for (const asset of assets) {
      const info = classifyAsset(asset?.name);
      if (!info) continue;
      if (!asset.browser_download_url) continue;

      groupedByVendor[info.vendor][info.packageType] = {
        name: asset.name,
        size: Number(asset.size) || 0,
        url: asset.browser_download_url
      };
    }

    for (const vendor of ['nvidia', 'amd', 'intel-arc']) {
      const pack = groupedByVendor[vendor];
      if (!pack.full && !pack.update) continue;

      categories[vendor].push({
        tagName: rel.tag_name || '',
        name: rel.name || rel.tag_name || 'LarpCity Release',
        prerelease: Boolean(rel.prerelease),
        publishedAt: rel.published_at || '',
        htmlUrl: rel.html_url || releasesPageUrl,
        vendor,
        vendorLabel: VENDOR_LABELS[vendor],
        fullAsset: pack.full,
        updateAsset: pack.update
      });
    }
  }

  return {
    fetchedAt: new Date().toISOString(),
    releasesPageUrl,
    categories
  };
}

function requestUrl(urlString, options = {}, redirectsLeft = MAX_REDIRECTS) {
  const { timeoutMs = 20000, signal, headers = {}, allowNotModified = false } = options;

  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new Error('Operation aborted'));
      return;
    }

    let urlObj;
    try {
      urlObj = new URL(urlString);
    } catch {
      reject(new Error(`Invalid URL: ${urlString}`));
      return;
    }

    if (urlObj.protocol !== 'https:' && urlObj.protocol !== 'http:') {
      reject(new Error(`Unsupported protocol: ${urlObj.protocol}`));
      return;
    }

    const client = urlObj.protocol === 'https:' ? https : http;
    const req = client.get(
      urlObj,
      {
        timeout: timeoutMs,
        headers: {
          'User-Agent': 'BPAG-Launcher',
          ...headers
        }
      },
      (res) => {
        const status = res.statusCode || 0;
        if ([301, 302, 303, 307, 308].includes(status) && res.headers.location) {
          res.resume();
          if (redirectsLeft <= 0) {
            reject(new Error(`Too many redirects for ${urlString}`));
            return;
          }
          const nextUrl = new URL(res.headers.location, urlObj).toString();
          requestUrl(nextUrl, options, redirectsLeft - 1).then(resolve, reject);
          return;
        }

        if (allowNotModified && status === 304) {
          res.resume();
          resolve(res);
          return;
        }

        if (status < 200 || status >= 300) {
          res.resume();
          reject(new Error(`HTTP ${status} from ${urlObj.hostname}`));
          return;
        }

        resolve(res);
      }
    );

    const onAbort = () => req.destroy(new Error('Operation aborted'));
    if (signal) {
      signal.addEventListener('abort', onAbort, { once: true });
      req.on('close', () => signal.removeEventListener('abort', onAbort));
    }

    req.on('timeout', () => req.destroy(new Error(`Request timed out (${urlObj.hostname})`)));
    req.on('error', reject);
  });
}

async function fetchLarpReleases(options = {}) {
  const apiUrl = options.apiUrl || LARP_RELEASES_API;
  const res = await requestUrl(apiUrl, {
    timeoutMs: 15000,
    signal: options.signal,
    headers: { Accept: 'application/json' }
  });

  const chunks = [];
  for await (const chunk of res) {
    chunks.push(chunk);
  }

  let parsed;
  try {
    parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new Error('ไม่สามารถอ่านข้อมูล JSON จาก git.larpcity.xyz ได้');
  }

  return parseReleasesPayload(parsed, options.releasesPageUrl || LARP_TAGS_PAGE);
}

function decodeXmlEntities(text = '') {
  return String(text)
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
}

function parseReleasesAtom(xmlText) {
  const xml = String(xmlText || '');
  const entryMatches = xml.match(/<entry>[\s\S]*?<\/entry>/g) || [];
  const entries = [];

  for (const block of entryMatches.slice(0, 15)) {
    const linkMatch = block.match(/<link[^>]+href="([^"]+)"/i);
    const idMatch = block.match(/<id>([\s\S]*?)<\/id>/i);
    const updatedMatch = block.match(/<updated>([\s\S]*?)<\/updated>/i);
    const titleMatch = block.match(/<title>([\s\S]*?)<\/title>/i);

    const htmlUrl = decodeXmlEntities(linkMatch?.[1] || '').trim();
    let tagName = '';
    if (htmlUrl) {
      const tagPart = htmlUrl.match(/\/releases\/tag\/([^/?#]+)/i);
      if (tagPart?.[1]) {
        try {
          tagName = decodeURIComponent(tagPart[1]);
        } catch {
          tagName = tagPart[1];
        }
      }
    }
    if (!tagName && idMatch?.[1]) {
      const parts = idMatch[1].trim().split('/');
      tagName = parts[parts.length - 1] || '';
    }
    if (!tagName) continue;

    const title = decodeXmlEntities(titleMatch?.[1] || tagName).trim();
    const updated = (updatedMatch?.[1] || '').trim();
    const prerelease = /\b(rc|test|alpha|beta)\b/i.test(tagName) || /\[test\]|release candidate/i.test(title);

    entries.push({
      tagName,
      name: title,
      updated,
      htmlUrl: htmlUrl || `${GITHUB_RELEASES_PAGE}/tag/${encodeURIComponent(tagName)}`,
      prerelease
    });
  }

  return {
    entries,
    signature: entries.map((e) => `${e.tagName}@${e.updated}`).join('|')
  };
}

function parseExpandedAssetsHtml(htmlText, tagName, origin = LARP_REPO_ORIGIN) {
  const html = String(htmlText || '');
  const listItems = html.match(/<li[\s\S]*?<\/li>/gi) || [];
  const grouped = {
    nvidia: { full: null, update: null },
    amd: { full: null, update: null },
    'intel-arc': { full: null, update: null }
  };

  for (const li of listItems) {
    const hrefMatch = li.match(/href="([^"]*\/releases\/download\/[^"]+\.zip)"/i);
    if (!hrefMatch?.[1]) continue;

    const rawHref = decodeXmlEntities(hrefMatch[1]);
    const fullUrl = rawHref.startsWith('http') ? rawHref : `${origin.replace(/\/+$/, '')}${rawHref}`;
    const fileName = decodeURIComponent(fullUrl.split('/').pop().split('?')[0] || '');
    const classified = classifyAsset(fileName);
    if (!classified) continue;

    const sizeMatch = li.match(/>(\d+(?:\.\d+)?\s*(?:KB|MB|GB|Bytes?))</i);
    const sizeLabel = sizeMatch?.[1]?.trim() || '';
    const dateMatch = li.match(/<relative-time[^>]+datetime="([^"]+)"/i);
    const publishedAt = dateMatch?.[1]?.trim() || '';

    grouped[classified.vendor][classified.packageType] = {
      name: fileName,
      size: 0,
      sizeLabel,
      publishedAt,
      url: fullUrl
    };
  }

  return grouped;
}

function isPreReleaseTag(tagName = '', title = '') {
  return /\b(rc|test|alpha|beta)\b/i.test(tagName) || /\[test\]|release candidate/i.test(title);
}

function parseTagsPageHtml(htmlText, origin = LARP_REPO_ORIGIN, currentUrl = '') {
  const html = String(htmlText || '');
  const cleanOrigin = origin.replace(/\/+$/, '');
  const entries = [];
  const seen = new Set();

  const rowRegex = /<div class="Box-row[^"]*"[\s\S]*?(?=<div class="Box-row|$)/gi;
  const hasBoxRows = rowRegex.test(html);
  const trRegex = /<tr[\s\S]*?<\/tr>/gi;
  const rows = hasBoxRows ? (html.match(rowRegex) || [html]) : (html.match(trRegex) || [html]);

  for (const block of rows) {
    const tagMatches = [...block.matchAll(/href="([^"]*\/releases\/tag\/([^"/?#]+))"/gi)];
    for (const match of tagMatches) {
      let tagName = match[2] || '';
      try {
        tagName = decodeURIComponent(tagName);
      } catch {
        // Keep raw tag name if malformed percent-encoding
      }
      tagName = tagName.trim();
      if (!tagName || seen.has(tagName)) continue;
      seen.add(tagName);

      const rawHref = decodeXmlEntities(match[1] || '');
      const htmlUrl = rawHref.startsWith('http') ? rawHref : `${cleanOrigin}${rawHref}`;
      const dateMatch = block.match(/<(?:relative-time|time-since|time)[^>]+datetime="([^"]+)"/i);
      const updated = (dateMatch?.[1] || '').trim();
      const prerelease = isPreReleaseTag(tagName);

      entries.push({
        tagName,
        name: `LarpCity ${tagName}${prerelease ? ' [Test]' : ''}`,
        updated,
        htmlUrl,
        prerelease
      });
    }
  }

  let nextUrl = '';
  const afterMatch = html.match(/href="([^"]*\/tags\?after=[^"]+)"/i);
  if (afterMatch?.[1]) {
    const decodedNext = decodeXmlEntities(afterMatch[1]);
    nextUrl = decodedNext.startsWith('http') ? decodedNext : `${cleanOrigin}${decodedNext}`;
  } else {
    let currentPage = 1;
    if (currentUrl) {
      const m = String(currentUrl).match(/[?&]page=(\d+)/i);
      if (m?.[1]) currentPage = Math.max(1, Number(m[1]));
    }
    const nextPageNum = currentPage + 1;
    const pageMatches = [...html.matchAll(/href="([^"]*\/tags\?[^"]*page=(\d+)[^"]*)"/gi)];
    const targetMatch = pageMatches.find((m) => Number(m[2]) === nextPageNum);
    if (targetMatch?.[1]) {
      const decodedNext = decodeXmlEntities(targetMatch[1]);
      nextUrl = decodedNext.startsWith('http') ? decodedNext : `${cleanOrigin}${decodedNext}`;
    }
  }

  return { entries, nextUrl };
}

async function fetchTextUrl(targetUrl, options = {}) {
  const res = await requestUrl(targetUrl, {
    timeoutMs: options.timeoutMs || 12000,
    signal: options.signal,
    headers: {
      Accept: options.accept || 'text/html',
      'Cache-Control': 'no-cache'
    }
  });
  const chunks = [];
  for await (const chunk of res) {
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

async function fetchTagEntriesFromTagsPage({ tagsUrl = LARP_TAGS_PAGE, maxPages = 5, signal } = {}) {
  const entries = [];
  const seen = new Set();
  let currentUrl = tagsUrl;

  for (let page = 0; page < maxPages && currentUrl; page += 1) {
    const urlObj = new URL(currentUrl);
    const html = await fetchTextUrl(currentUrl, { signal, accept: 'text/html' });
    const parsed = parseTagsPageHtml(html, urlObj.origin, currentUrl);
    for (const entry of parsed.entries) {
      if (!seen.has(entry.tagName)) {
        seen.add(entry.tagName);
        entries.push(entry);
      }
    }
    currentUrl = parsed.nextUrl && parsed.nextUrl !== currentUrl ? parsed.nextUrl : '';
  }

  return entries;
}

async function mapWithConcurrency(items, concurrency, worker) {
  const results = new Array(items.length);
  let cursor = 0;
  const workerCount = Math.min(Math.max(1, concurrency), items.length);

  await Promise.all(
    Array.from({ length: workerCount }, async () => {
      while (cursor < items.length) {
        const idx = cursor;
        cursor += 1;
        results[idx] = await worker(items[idx], idx);
      }
    })
  );

  return results;
}

async function checkReleasesAtomUpdate(options = {}) {
  const atomUrl = options.atomUrl || LARP_RELEASES_ATOM;
  const res = await requestUrl(atomUrl, {
    timeoutMs: 10000,
    signal: options.signal,
    allowNotModified: true,
    headers: {
      Accept: 'application/atom+xml, application/xml, text/xml',
      'Cache-Control': 'no-cache',
      ...(options.etag ? { 'If-None-Match': options.etag } : {}),
      ...(options.lastModified ? { 'If-Modified-Since': options.lastModified } : {})
    }
  });

  if (res.statusCode === 304) {
    return {
      notModified: true,
      etag: res.headers.etag || options.etag || '',
      lastModified: res.headers['last-modified'] || options.lastModified || '',
      entries: [],
      signature: ''
    };
  }

  const chunks = [];
  for await (const chunk of res) {
    chunks.push(chunk);
  }
  const xmlText = Buffer.concat(chunks).toString('utf8');
  const parsed = parseReleasesAtom(xmlText);

  return {
    notModified: false,
    etag: res.headers.etag || '',
    lastModified: res.headers['last-modified'] || '',
    ...parsed
  };
}

function compareReleaseItemsDesc(a, b) {
  const pa = String(a?.tagName || '').match(/(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?/);
  const pb = String(b?.tagName || '').match(/(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?/);
  if (pa && pb) {
    for (let i = 1; i <= 3; i += 1) {
      const diff = Number(pb[i]) - Number(pa[i]);
      if (diff !== 0) return diff;
    }
    if (!pa[4] && pb[4]) return -1;
    if (pa[4] && !pb[4]) return 1;
    if (pa[4] && pb[4] && pa[4] !== pb[4]) return pb[4].localeCompare(pa[4]);
  }
  const ta = Date.parse(a?.publishedAt || '') || 0;
  const tb = Date.parse(b?.publishedAt || '') || 0;
  return tb - ta;
}

async function fetchExpandedAssetsForTag(tagName, options = {}) {
  const baseUrl = (options.expandedAssetsBaseUrl || LARP_EXPANDED_ASSETS_BASE).replace(/\/+$/, '');
  const targetUrl = `${baseUrl}/${encodeURIComponent(tagName)}`;
  const urlObj = new URL(targetUrl);
  const res = await requestUrl(targetUrl, {
    timeoutMs: 10000,
    signal: options.signal,
    headers: {
      Accept: 'text/html',
      'Cache-Control': 'no-cache'
    }
  });

  const chunks = [];
  for await (const chunk of res) {
    chunks.push(chunk);
  }
  return parseExpandedAssetsHtml(Buffer.concat(chunks).toString('utf8'), tagName, urlObj.origin);
}

async function fetchSingleReleaseByTagApi(tagName, options = {}) {
  const baseUrl = (options.releaseByTagApiBase || LARP_RELEASE_BY_TAG_API).replace(/\/+$/, '');
  const targetUrl = `${baseUrl}/${encodeURIComponent(tagName)}`;
  const res = await requestUrl(targetUrl, {
    timeoutMs: 10000,
    signal: options.signal,
    headers: { Accept: 'application/json' }
  });
  const chunks = [];
  for await (const chunk of res) {
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

async function fetchLarpReleasesLive(options = {}) {
  const {
    tagsUrl = '',
    maxTagPages = 5,
    apiUrl = '',
    atomUrl = LARP_RELEASES_ATOM,
    expandedAssetsBaseUrl = '',
    atomEntries = null,
    signal
  } = options;

  const useExplicitTagsHtml = Boolean(tagsUrl);
  if (!useExplicitTagsHtml) {
    const effectiveApiUrl = apiUrl || LARP_RELEASES_API;
    const effectiveTagPageBase = expandedAssetsBaseUrl || LARP_EXPANDED_ASSETS_BASE;
    const [apiSettled, feedEntries] = await Promise.all([
      fetchLarpReleases({ apiUrl: effectiveApiUrl, releasesPageUrl: LARP_TAGS_PAGE, signal }).then(
        (data) => ({ ok: true, data }),
        (err) => ({ ok: false, err })
      ),
      Array.isArray(atomEntries)
        ? Promise.resolve(atomEntries)
        : checkReleasesAtomUpdate({ atomUrl, signal }).then((r) => r.entries).catch(() => [])
    ]);

    if (apiSettled.ok) {
      const apiResult = apiSettled.data;
      if (Array.isArray(feedEntries) && feedEntries.length > 0) {
        const existingTags = new Set();
        for (const vendor of ['nvidia', 'amd', 'intel-arc']) {
          for (const item of apiResult.categories[vendor] || []) {
            existingTags.add(item.tagName);
          }
        }

        const missingEntries = feedEntries
          .slice(0, 8)
          .filter((entry) => entry.tagName && !existingTags.has(entry.tagName) && !entry.tagName.toLowerCase().includes('linux'));

        if (missingEntries.length > 0) {
          const addedByVendor = { nvidia: [], amd: [], 'intel-arc': [] };
          const missingResults = await Promise.allSettled(
            missingEntries.map(async (entry) => {
              if (!expandedAssetsBaseUrl && !apiUrl) {
                try {
                  const singleRel = await fetchSingleReleaseByTagApi(entry.tagName, { signal });
                  const parsedSingle = parseReleasesPayload([singleRel], LARP_TAGS_PAGE);
                  return { entry, fromPayload: parsedSingle };
                } catch {
                  // fallback to release tag HTML below
                }
              }
              const grouped = await fetchExpandedAssetsForTag(entry.tagName, {
                expandedAssetsBaseUrl: effectiveTagPageBase,
                signal
              });
              return { entry, grouped };
            })
          );

          for (const settled of missingResults) {
            if (settled.status !== 'fulfilled') continue;
            const { entry, grouped, fromPayload } = settled.value;
            if (fromPayload) {
              for (const vendor of ['nvidia', 'amd', 'intel-arc']) {
                addedByVendor[vendor].push(...(fromPayload.categories[vendor] || []));
              }
              continue;
            }
            for (const vendor of ['nvidia', 'amd', 'intel-arc']) {
              const pack = grouped[vendor];
              if (!pack.full && !pack.update) continue;
              addedByVendor[vendor].push({
                tagName: entry.tagName,
                name: entry.name,
                prerelease: Boolean(entry.prerelease),
                publishedAt: entry.updated || pack.full?.publishedAt || pack.update?.publishedAt || '',
                htmlUrl: entry.htmlUrl || LARP_TAGS_PAGE,
                vendor,
                vendorLabel: VENDOR_LABELS[vendor],
                fullAsset: pack.full,
                updateAsset: pack.update
              });
            }
          }

          for (const vendor of ['nvidia', 'amd', 'intel-arc']) {
            if (addedByVendor[vendor].length > 0) {
              apiResult.categories[vendor] = [
                ...addedByVendor[vendor],
                ...(apiResult.categories[vendor] || [])
              ].sort(compareReleaseItemsDesc);
            }
          }
        }
      }
      return apiResult;
    }

    // If caller passed explicit apiUrl without tagsUrl, preserve strict API error/Atom fallback behavior
    if (apiUrl) {
      if (!Array.isArray(feedEntries) || feedEntries.length === 0) {
        throw apiSettled.err;
      }
      const fallbackResult = {
        fetchedAt: new Date().toISOString(),
        releasesPageUrl: LARP_TAGS_PAGE,
        categories: { nvidia: [], amd: [], 'intel-arc': [] }
      };
      const supplemented = await Promise.allSettled(
        feedEntries.slice(0, 8).map(async (entry) => ({
          entry,
          grouped: await fetchExpandedAssetsForTag(entry.tagName, { expandedAssetsBaseUrl: effectiveTagPageBase, signal })
        }))
      );
      for (const s of supplemented) {
        if (s.status !== 'fulfilled') continue;
        const { entry, grouped } = s.value;
        for (const vendor of ['nvidia', 'amd', 'intel-arc']) {
          const pack = grouped[vendor];
          if (!pack.full && !pack.update) continue;
          fallbackResult.categories[vendor].push({
            tagName: entry.tagName,
            name: entry.name,
            prerelease: Boolean(entry.prerelease),
            publishedAt: entry.updated || '',
            htmlUrl: entry.htmlUrl || LARP_TAGS_PAGE,
            vendor,
            vendorLabel: VENDOR_LABELS[vendor],
            fullAsset: pack.full,
            updateAsset: pack.update
          });
        }
      }
      return fallbackResult;
    }
    // Otherwise fall through to Forgejo /tags HTML scraping fallback!
  }

  const effectiveTagsUrl = tagsUrl || LARP_TAGS_PAGE;
  const effectiveAssetsBase = expandedAssetsBaseUrl || LARP_EXPANDED_ASSETS_BASE;
  const [tagEntriesRes, feedEntries] = await Promise.all([
    fetchTagEntriesFromTagsPage({ tagsUrl: effectiveTagsUrl, maxPages: maxTagPages, signal }).then(
      (entries) => ({ ok: true, entries }),
      (err) => ({ ok: false, err, entries: [] })
    ),
    Array.isArray(atomEntries)
      ? Promise.resolve(atomEntries)
      : checkReleasesAtomUpdate({ atomUrl, signal }).then((r) => r.entries).catch(() => [])
  ]);

  if (!tagEntriesRes.ok && (!Array.isArray(feedEntries) || feedEntries.length === 0)) {
    throw tagEntriesRes.err;
  }

  const mergedEntries = [];
  const seenTagNames = new Set();
  for (const entry of [...(feedEntries || []), ...(tagEntriesRes.entries || [])]) {
    if (!entry?.tagName || seenTagNames.has(entry.tagName)) continue;
    seenTagNames.add(entry.tagName);
    if (/(?:^|-)linux(?:-|$)/i.test(entry.tagName)) continue;
    mergedEntries.push(entry);
  }

  const expandedList = await mapWithConcurrency(mergedEntries, 6, async (entry) => {
    try {
      const grouped = await fetchExpandedAssetsForTag(entry.tagName, { expandedAssetsBaseUrl: effectiveAssetsBase, signal });
      return { entry, grouped };
    } catch {
      return null;
    }
  });

  const categories = {
    nvidia: [],
    amd: [],
    'intel-arc': []
  };

  for (const item of expandedList) {
    if (!item) continue;
    const { entry, grouped } = item;
    for (const vendor of ['nvidia', 'amd', 'intel-arc']) {
      const pack = grouped[vendor];
      if (!pack.full && !pack.update) continue;
      categories[vendor].push({
        tagName: entry.tagName,
        name: entry.name || `LarpCity ${entry.tagName}`,
        prerelease: Boolean(entry.prerelease),
        publishedAt: entry.updated || pack.full?.publishedAt || pack.update?.publishedAt || '',
        htmlUrl: entry.htmlUrl || effectiveTagsUrl,
        vendor,
        vendorLabel: VENDOR_LABELS[vendor],
        fullAsset: pack.full,
        updateAsset: pack.update
      });
    }
  }

  return {
    fetchedAt: new Date().toISOString(),
    releasesPageUrl: effectiveTagsUrl,
    categories
  };
}

async function downloadLarpReleaseAsset(assetUrl, destZipPath, options = {}) {
  const { expectedSize = 0, signal, onProgress } = options;
  const res = await requestUrl(assetUrl, { timeoutMs: 45000, signal });

  const headerLen = Number(res.headers['content-length']);
  const totalBytes = Number.isFinite(headerLen) && headerLen > 0 ? headerLen : (expectedSize || 0);

  await fs.promises.mkdir(path.dirname(destZipPath), { recursive: true });
  const writeStream = fs.createWriteStream(destZipPath);
  let bytesDownloaded = 0;
  let lastEmitAt = 0;
  const startedAt = Date.now();

  const emit = (force = false) => {
    if (!onProgress) return;
    const now = Date.now();
    if (!force && now - lastEmitAt < 90) return;
    lastEmitAt = now;
    const elapsedSec = Math.max(0.1, (now - startedAt) / 1000);
    const speedBytesPerSec = Math.round(bytesDownloaded / elapsedSec);
    const percent = totalBytes > 0
      ? Math.min(99, Math.round((bytesDownloaded / totalBytes) * 100))
      : 0;
    onProgress({
      phase: 'downloading',
      bytesDownloaded,
      totalBytes,
      speedBytesPerSec,
      percent
    });
  };

  try {
    emit(true);
    for await (const chunk of res) {
      if (signal?.aborted) {
        throw new Error('ยกเลิกการดาวน์โหลดแล้ว');
      }
      bytesDownloaded += chunk.length;
      if (!writeStream.write(chunk)) {
        await new Promise((resolve) => writeStream.once('drain', resolve));
      }
      emit(false);
    }

    await new Promise((resolve, reject) => {
      writeStream.end((err) => (err ? reject(err) : resolve()));
    });

    if (bytesDownloaded === 0) {
      throw new Error('ไฟล์ที่ดาวน์โหลดมีขนาด 0 ไบต์');
    }
    if (expectedSize > 0 && bytesDownloaded !== expectedSize) {
      throw new Error(`ขนาดไฟล์ไม่ตรงกัน (คาดหวัง ${expectedSize} ได้ ${bytesDownloaded})`);
    }

    if (onProgress) {
      onProgress({
        phase: 'extracting',
        bytesDownloaded,
        totalBytes: Math.max(totalBytes, bytesDownloaded),
        speedBytesPerSec: 0,
        percent: 100
      });
    }

    return { zipPath: destZipPath, bytesDownloaded };
  } catch (err) {
    writeStream.destroy();
    await fs.promises.unlink(destZipPath).catch(() => {});
    throw err;
  }
}

module.exports = {
  LARP_REPO_ORIGIN,
  LARP_RELEASES_API,
  LARP_RELEASE_BY_TAG_API,
  LARP_TAGS_PAGE,
  LARP_RELEASES_PAGE,
  LARP_RELEASES_ATOM,
  GITHUB_RELEASES_API,
  GITHUB_TAGS_PAGE,
  GITHUB_RELEASES_PAGE,
  GITHUB_RELEASES_ATOM,
  VENDOR_LABELS,
  decodeXmlEntities,
  requestUrl,
  fetchTextUrl,
  classifyAsset,
  parseReleasesPayload,
  parseReleasesAtom,
  parseTagsPageHtml,
  parseExpandedAssetsHtml,
  checkReleasesAtomUpdate,
  fetchLarpReleases,
  fetchLarpReleasesLive,
  downloadLarpReleaseAsset
};
