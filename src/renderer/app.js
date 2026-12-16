const state = {
  appVersion: '1.3.2',
  config: null,
  exeInfo: null,
  larpInfo: null,
  coverUrl: '',
  specs: null,
  gpuInfo: null,
  releasesData: null,
  newlyDiscoveredTags: new Set(),
  hasUnseenNewRelease: false,
  selectedVendorTab: 'nvidia',
  controlsData: null,
  controlsDirty: false,
  listeningBindKey: null,
  launchPreview: '',
  isInstallingLarp: false,
  gameRunning: false,
  selectedDisplayMode: 'borderless',
  dirty: false,
  appUpdate: null,
  appUpdateDismissedTag: ''
};

const el = (id) => document.getElementById(id);

function formatBytes(bytes) {
  if (!bytes || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  let val = bytes;
  let idx = 0;
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024;
    idx += 1;
  }
  return `${val.toFixed(idx === 0 ? 0 : 2)} ${units[idx]}`;
}

function formatPlaytime(seconds) {
  const sec = Number(seconds) || 0;
  if (sec < 60) return `${sec} วินาที`;
  const mins = Math.floor(sec / 60);
  if (mins < 60) return `${mins} นาที`;
  const hrs = Math.floor(mins / 60);
  const remMins = mins % 60;
  return `${hrs} ชม. ${remMins} น.`;
}

function showToast(message, type = 'info', action = null) {
  const container = el('toastContainer');
  const item = document.createElement('div');
  item.className = `toast ${type}`;

  const msgSpan = document.createElement('span');
  msgSpan.className = 'toast-msg';
  msgSpan.textContent = message;
  item.appendChild(msgSpan);

  if (action && typeof action.onClick === 'function' && action.label) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'toast-action-btn';
    btn.textContent = action.label;
    btn.addEventListener('click', () => {
      action.onClick();
      item.remove();
    });
    item.appendChild(btn);
  }

  container.appendChild(item);
  setTimeout(() => {
    item.remove();
  }, action ? 7000 : 3600);
}

function openInstalledLarpLocation(overrideDir = '') {
  const dir = overrideDir || state.larpInfo?.larpDir || state.config?.larpDir || '';
  if (dir) {
    window.launcherAPI.files.openFolder(dir);
    return;
  }
  const exePath = state.larpInfo?.larpExePath;
  if (exePath) {
    window.launcherAPI.files.revealFile(exePath);
  }
}

function appendLogLine({ timestamp, level, message }) {
  const container = el('logOutput');
  const line = document.createElement('div');
  line.className = 'log-line';

  const time = document.createElement('span');
  time.className = 'log-time';
  time.textContent = new Date(timestamp).toLocaleTimeString('th-TH');

  const msg = document.createElement('span');
  msg.className = `log-level-${level || 'info'}`;
  msg.textContent = `[${String(level || 'info').toUpperCase()}] ${message}`;

  line.appendChild(time);
  line.appendChild(msg);
  container.appendChild(line);
  container.scrollTop = container.scrollHeight;
}

function switchTab(tabId) {
  document.querySelectorAll('.nav-item').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.tab === tabId);
  });
  document.querySelectorAll('.tab-view').forEach((view) => {
    view.classList.toggle('active', view.id === `tab-${tabId}`);
  });
  if (tabId === 'larp-installer' && state.hasUnseenNewRelease) {
    state.hasUnseenNewRelease = false;
    updateNavLarpBadge();
  }
}

function updateNavLarpBadge() {
  const navBadge = el('navLarpBadge');
  if (!navBadge) return;
  const missingLarp = !state.larpInfo || !state.larpInfo.hasLarpExe;
  if (missingLarp) {
    navBadge.textContent = '!';
    navBadge.classList.remove('is-new', 'hidden');
    return;
  }
  if (state.hasUnseenNewRelease) {
    navBadge.textContent = 'NEW';
    navBadge.classList.add('is-new');
    navBadge.classList.remove('hidden');
    return;
  }
  navBadge.classList.remove('is-new');
  navBadge.classList.add('hidden');
}

function setExeStatusPill(pillEl, exeInfo) {
  pillEl.classList.remove('ok', 'err');
  if (!exeInfo || !exeInfo.configured) {
    pillEl.textContent = 'ยังไม่ได้เลือกไฟล์';
    return;
  }
  if (exeInfo.valid) {
    pillEl.classList.add('ok');
    pillEl.textContent = `พร้อมใช้งาน (${formatBytes(exeInfo.sizeBytes)})`;
  } else {
    pillEl.classList.add('err');
    pillEl.textContent = 'ไม่พบไฟล์';
  }
}

function setDirty(isDirty) {
  state.dirty = isDirty;
  el('settingsDirtyBadge')?.classList.toggle('hidden', !isDirty);
  el('graphicsDirtyBadge')?.classList.toggle('hidden', !isDirty);
}

function applyFixedCover(coverUrl) {
  const img = el('heroCoverImg');
  if (!img) return;
  if (!coverUrl) {
    img.classList.add('hidden');
    img.removeAttribute('src');
    return;
  }
  if (img.getAttribute('src') !== coverUrl) {
    img.src = coverUrl;
  }
  img.classList.remove('hidden');
}

function setLarpStatusUi(larpInfo, enginePreset) {
  const homeBadge = el('larpRuntimeBadge');
  const settingsPill = el('settingsLarpStatusPill');
  const graphicsPill = el('graphicsLarpStatusPill');
  const installerPill = el('installerLarpStatusPill');
  const hint = el('settingsLarpHint');
  const isLarp = enginePreset === 'larp';

  homeBadge.classList.toggle('hidden', !isLarp);
  settingsPill.classList.remove('ok', 'err');
  graphicsPill?.classList.remove('ok', 'err');
  installerPill.classList.remove('ok', 'err');

  if (!larpInfo || !larpInfo.hasLarpExe) {
    homeBadge.textContent = 'ยังไม่ได้ติดตั้ง Larp (bin\\larp.exe)';
    homeBadge.className = `status-badge warn${isLarp ? '' : ' hidden'}`;
    settingsPill.classList.add('err');
    settingsPill.textContent = 'ไม่พบ bin\\larp.exe';
    if (graphicsPill) {
      graphicsPill.classList.add('err');
      graphicsPill.textContent = 'ไม่พบ bin\\larp.exe';
    }
    installerPill.classList.add('err');
    installerPill.textContent = 'ยังไม่พร้อมใช้งาน';
    updateNavLarpBadge();
    hint.textContent = larpInfo?.hasBuildTxt
      ? 'พบโฟลเดอร์ Larp แต่ไม่พบ bin\\larp.exe (หากไฟล์หายไป อาจถูก Windows Defender กักกันไว้ — ให้กู้คืนใน Windows Security)'
      : 'กรุณาติดตั้ง Larp จากไฟล์ .zip ในแท็บ "ติดตั้ง Larp" หรือเลือกโฟลเดอร์ที่มี bin\\larp.exe';
    return;
  }

  const shortVer = larpInfo.shortVersion || 'LarpCity';
  const vendorText = larpInfo.detectedVendor
    ? ` • ${({ nvidia: 'NVIDIA', amd: 'AMD', 'intel-arc': 'Intel Arc' }[larpInfo.detectedVendor] || larpInfo.detectedVendor)}`
    : '';
  homeBadge.textContent = `LarpCity ${shortVer}${vendorText} พร้อมใช้งาน`;
  homeBadge.className = `status-badge ready${isLarp ? '' : ' hidden'}`;
  settingsPill.classList.add('ok');
  settingsPill.textContent = `LarpCity ${shortVer}`;
  if (graphicsPill) {
    graphicsPill.classList.add('ok');
    graphicsPill.textContent = `LarpCity ${shortVer}`;
  }
  installerPill.classList.add('ok');
  installerPill.textContent = `ติดตั้งแล้ว (${shortVer}${vendorText})`;
  updateNavLarpBadge();
  hint.textContent = larpInfo.buildVersionLine || `พบ ${larpInfo.larpExePath}`;
}

function selectVendorTab(vendor) {
  state.selectedVendorTab = vendor;
  document.querySelectorAll('#vendorTabGroup .vendor-tab').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.vendor === vendor);
  });
  renderReleaseList();
}

function formatAssetSizeLabel(asset) {
  if (!asset) return '';
  if (asset.size > 0) return formatBytes(asset.size);
  if (asset.sizeLabel) return `~${asset.sizeLabel}`;
  return 'ล่าสุด';
}

function updateLiveSyncUi({ syncing = false, checkedAt = '' } = {}) {
  const pill = el('btnLiveSyncPill');
  const label = el('liveSyncText');
  if (!pill || !label) return;
  pill.classList.toggle('syncing', Boolean(syncing));
  if (syncing) {
    label.textContent = 'กำลังเช็ก...';
    return;
  }
  if (checkedAt) {
    const timeText = new Date(checkedAt).toLocaleTimeString('th-TH', {
      hour: '2-digit',
      minute: '2-digit'
    });
    label.textContent = `Live • ${timeText}`;
    pill.title = `ตรวจสอบเวอร์ชันใหม่อัตโนมัติแบบเรียลไทม์ (ล่าสุด ${new Date(checkedAt).toLocaleTimeString('th-TH')} — คลิกเพื่อเช็กทันที)`;
  } else {
    label.textContent = 'Live';
  }
}

function getInstalledReleaseMatch(rel) {
  const info = state.larpInfo;
  if (!info?.hasLarpExe || !rel?.tagName) {
    return { matched: false, packageType: '', larpDir: '' };
  }

  const installedDir = info.larpDir || state.config?.larpDir || '';
  const last = state.config?.lastInstalledLarp;
  const lastMatchesCard = Boolean(
    last &&
    last.tagName === rel.tagName &&
    (!last.vendor || last.vendor === rel.vendor) &&
    (!last.larpDir || !installedDir || last.larpDir.toLowerCase() === installedDir.toLowerCase())
  );
  const buildMatchesCard = Boolean(
    info.shortVersion === rel.tagName &&
    (info.detectedVendor || 'nvidia') === rel.vendor
  );

  if (!lastMatchesCard && !buildMatchesCard) {
    return { matched: false, packageType: '', larpDir: '' };
  }

  const inferredPkg = /update/i.test(info.buildVersionLine || '') ? 'update' : 'full';
  const pkgType = lastMatchesCard && last.packageType ? last.packageType : inferredPkg;
  return { matched: true, packageType: pkgType, larpDir: installedDir };
}

function renderReleaseList() {
  const container = el('releaseListContainer');
  if (!container) return;

  if (!state.releasesData) {
    container.innerHTML = '<div class="release-empty">กำลังโหลดรายการเวอร์ชันจาก git.larpcity.xyz...</div>';
    return;
  }

  const prevScrollTop = container.scrollTop;
  const list = state.releasesData.categories?.[state.selectedVendorTab] || [];
  container.innerHTML = '';

  if (list.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'release-empty';
    empty.textContent = 'ไม่พบไฟล์สำหรับหมวดหมู่การ์ดจอนี้';
    container.appendChild(empty);
    return;
  }

  const recommendedTag = list.find((item) => !item.prerelease)?.tagName || '';
  const orderedList = recommendedTag
    ? [
        ...list.filter((item) => item.tagName === recommendedTag),
        ...list.filter((item) => item.tagName !== recommendedTag)
      ]
    : list;

  for (const rel of orderedList) {
    const isRecommended = Boolean(recommendedTag && rel.tagName === recommendedTag);
    const isNewRelease = state.newlyDiscoveredTags.has(rel.tagName);
    const installedMatch = getInstalledReleaseMatch(rel);

    const card = document.createElement('div');
    card.className = `release-card${isRecommended ? ' is-recommended' : ''}${isNewRelease ? ' is-new' : ''}${installedMatch.matched ? ' is-installed' : ''}`;

    const top = document.createElement('div');
    top.className = 'release-card-top';

    const tagGroup = document.createElement('div');
    tagGroup.className = 'release-tag-group';

    const tag = document.createElement('span');
    tag.className = 'release-tag';
    tag.textContent = rel.tagName;

    const badge = document.createElement('span');
    badge.className = `check-badge ${rel.prerelease ? 'warn' : 'ok'}`;
    badge.textContent = rel.prerelease ? 'Test / RC' : 'Release';

    tagGroup.appendChild(tag);
    tagGroup.appendChild(badge);

    if (isRecommended) {
      const recBadge = document.createElement('span');
      recBadge.className = 'check-badge recommended';
      recBadge.textContent = '★ แนะนำ (เสถียร)';
      tagGroup.appendChild(recBadge);
    }

    if (installedMatch.matched) {
      const installedBadge = document.createElement('span');
      installedBadge.className = 'check-badge ok';
      installedBadge.textContent = 'ติดตั้งแล้ว';
      tagGroup.appendChild(installedBadge);
    }

    if (isNewRelease) {
      const newBadge = document.createElement('span');
      newBadge.className = 'check-badge new';
      newBadge.textContent = 'ใหม่';
      tagGroup.appendChild(newBadge);
    }

    const dateSpan = document.createElement('span');
    dateSpan.className = 'release-date';
    dateSpan.textContent = rel.publishedAt
      ? new Date(rel.publishedAt).toLocaleDateString('th-TH', { day: 'numeric', month: 'short', year: 'numeric' })
      : '';

    top.appendChild(tagGroup);
    top.appendChild(dateSpan);

    const title = document.createElement('div');
    title.className = 'release-title';
    title.textContent = rel.name;

    const actions = document.createElement('div');
    actions.className = 'release-actions';

    if (rel.fullAsset) {
      if (installedMatch.matched && installedMatch.packageType === 'full') {
        const btnOpenFull = document.createElement('button');
        btnOpenFull.type = 'button';
        btnOpenFull.className = 'btn btn-installed-loc';
        btnOpenFull.textContent = 'เปิดที่อยู่ไฟล์ (ติดตั้งแล้ว)';
        btnOpenFull.title = installedMatch.larpDir || '';
        btnOpenFull.addEventListener('click', () => openInstalledLarpLocation(installedMatch.larpDir));
        actions.appendChild(btnOpenFull);
      } else {
        const btnFull = document.createElement('button');
        btnFull.type = 'button';
        btnFull.className = 'btn btn-primary';
        btnFull.disabled = state.isInstallingLarp;
        btnFull.textContent = `ติดตั้ง FULL (${formatAssetSizeLabel(rel.fullAsset)})`;
        btnFull.addEventListener('click', () => handleDownloadAndInstallRelease(rel, rel.fullAsset, 'full'));
        actions.appendChild(btnFull);
      }
    }

    if (rel.updateAsset) {
      if (installedMatch.matched && installedMatch.packageType === 'update') {
        const btnOpenUpd = document.createElement('button');
        btnOpenUpd.type = 'button';
        btnOpenUpd.className = 'btn btn-installed-loc';
        btnOpenUpd.textContent = 'เปิดที่อยู่ไฟล์ (อัปเดตแล้ว)';
        btnOpenUpd.title = installedMatch.larpDir || '';
        btnOpenUpd.addEventListener('click', () => openInstalledLarpLocation(installedMatch.larpDir));
        actions.appendChild(btnOpenUpd);
      } else {
        const btnUpdate = document.createElement('button');
        btnUpdate.type = 'button';
        btnUpdate.className = 'btn btn-secondary';
        btnUpdate.disabled = state.isInstallingLarp;
        btnUpdate.textContent = `อัปเดต UPDATE (${formatAssetSizeLabel(rel.updateAsset)})`;
        btnUpdate.addEventListener('click', () => handleDownloadAndInstallRelease(rel, rel.updateAsset, 'update'));
        actions.appendChild(btnUpdate);
      }
    }

    card.appendChild(top);
    card.appendChild(title);
    card.appendChild(actions);

    container.appendChild(card);
  }

  container.scrollTop = prevScrollTop;
}

function applyLiveReleasesUpdate(payload) {
  if (!payload?.data) return;
  state.releasesData = payload.data;

  const addedTags = Array.isArray(payload.newTags) ? payload.newTags : [];
  if (addedTags.length > 0) {
    for (const tag of addedTags) {
      state.newlyDiscoveredTags.add(tag);
    }
    const installerActive = el('tab-larp-installer')?.classList.contains('active');
    if (!installerActive) {
      state.hasUnseenNewRelease = true;
      updateNavLarpBadge();
    }
    showToast(`พบเวอร์ชัน LarpCity ใหม่: ${addedTags.join(', ')} (อัปเดตรายการแล้ว)`, 'success');
  }

  updateLiveSyncUi({ syncing: false, checkedAt: payload.checkedAt || new Date().toISOString() });
  renderReleaseList();
}

async function fetchReleasesFromGitHub({ silent = false, force = false, checkNow = false } = {}) {
  const container = el('releaseListContainer');
  if (container && !state.releasesData) {
    container.innerHTML = '<div class="release-empty">กำลังดึงรายการเวอร์ชันจาก git.larpcity.xyz...</div>';
  }
  updateLiveSyncUi({ syncing: true });

  const res = await window.launcherAPI.larp.fetchReleases({ force, checkNow });
  if (!res.ok) {
    updateLiveSyncUi({ syncing: false });
    if (!silent) showToast(`ดึงรายการไม่สำเร็จ: ${res.error}`, 'error');
    if (container && !state.releasesData) {
      container.innerHTML = `<div class="release-empty">โหลดข้อมูล LarpCity ไม่สำเร็จ: ${res.error}</div>`;
    }
    return;
  }

  state.releasesData = res.data;
  if (Array.isArray(res.newTags) && res.newTags.length > 0) {
    for (const tag of res.newTags) {
      state.newlyDiscoveredTags.add(tag);
    }
    if (!silent) {
      showToast(`พบเวอร์ชัน LarpCity ใหม่: ${res.newTags.join(', ')}`, 'success');
    }
  } else if (force && !silent) {
    showToast('อัปเดตรายการจาก git.larpcity.xyz แล้ว (เป็นข้อมูลล่าสุด)', 'info');
  }

  updateLiveSyncUi({ syncing: false, checkedAt: res.checkedAt || new Date().toISOString() });
  renderReleaseList();
}

async function handleDownloadAndInstallRelease(releaseItem, asset, packageType) {
  if (state.isInstallingLarp) return;

  if (packageType === 'update' && !state.larpInfo?.hasLarpExe) {
    showToast('ยังไม่มี LarpCity ติดตั้งในตัวรันเชอร์ กรุณาเลือกติดตั้ง FULL ก่อน', 'error');
    return;
  }

  state.isInstallingLarp = true;
  el('larpDownloadBanner').classList.remove('hidden');
  el('larpDownloadText').textContent = `กำลังเตรียมดาวน์โหลด ${asset.name}...`;
  el('larpDownloadMeta').textContent = '0%';
  el('larpDownloadBar').style.width = '0%';
  renderPrimaryPlayButton();
  renderReleaseList();

  try {
    const res = await window.launcherAPI.larp.downloadAndInstall({
      url: asset.url,
      name: asset.name,
      size: asset.size,
      vendor: releaseItem.vendor,
      packageType,
      tagName: releaseItem.tagName
    });

    if (!res.ok) {
      showToast(res.error, 'error');
      return;
    }

    state.config = res.config;
    state.exeInfo = res.exeInfo;
    state.larpInfo = res.larpInfo;
    state.coverUrl = res.coverUrl || state.coverUrl;
    state.launchPreview = res.launchPreview;
    renderAll();
    populateSettingsForm(state.config, state.exeInfo);
    const installedDir = res.larpInfo?.larpDir || res.config?.larpDir || '';
    const autoCfgText = res.exeInfo?.valid ? ' + ตั้งค่าตัวเกมอัตโนมัติแล้ว' : '';
    showToast(
      `ติดตั้ง ${asset.name} สำเร็จ${autoCfgText}`,
      'success',
      installedDir ? { label: 'เปิดที่อยู่ไฟล์', onClick: () => openInstalledLarpLocation(installedDir) } : null
    );
  } finally {
    state.isInstallingLarp = false;
    el('larpDownloadBanner').classList.add('hidden');
    renderPrimaryPlayButton();
    renderReleaseList();
  }
}

function renderLarpInstallerTab() {
  const info = state.larpInfo;
  const cfg = state.config;
  if (!cfg) return;

  const resolvedLarpDir = info?.larpDir || cfg.larpDir || '';
  const pathNode = el('installerLarpPath');
  pathNode.textContent = resolvedLarpDir || '-';
  pathNode.classList.toggle('clickable', Boolean(resolvedLarpDir));
  pathNode.title = resolvedLarpDir ? `คลิกเพื่อเปิดโฟลเดอร์ ${resolvedLarpDir}` : '';
  el('installerBuildLine').textContent = info?.buildVersionLine || 'ยังไม่ได้ติดตั้ง LarpCity ในตัวรันเชอร์';

  if (state.exeInfo?.valid) {
    el('installerGameStatus').textContent = `พร้อมเข้าเล่น • เชื่อมต่อแล้ว: ${cfg.executablePath}`;
  } else {
    el('installerGameStatus').textContent = 'ยังไม่ได้เชื่อมตัวเกม — กด "เลือกโฟลเดอร์เกม..." หรือกด PLAY เพื่อค้นหาอัตโนมัติ';
  }

  const tileLarp = el('tileLarpSummary');
  if (tileLarp) {
    const con = cfg.larpConsole === 'series-x' ? 'Series X' : 'Series S';
    tileLarp.textContent = `${con} • ${cfg.larpFrameRate || '60'} FPS • ${cfg.larpStreamBudget || 'default'}`;
  }
  const tileCtrl = el('tileControlsSummary');
  if (tileCtrl) {
    const prof = state.controlsData?.profile || 'classic';
    tileCtrl.textContent = `โปรไฟล์ ${prof} • แก้ไขในแอพ`;
  }

  const list = el('installerChecklist');
  list.innerHTML = '';

  const checks = [
    {
      label: 'bin\\larp.exe',
      ok: Boolean(info?.hasLarpExe),
      detail: info?.hasLarpExe ? 'พร้อม' : 'ไม่พบ'
    },
    {
      label: 'dlss / fsr',
      ok: Boolean(info?.hasDlss && info?.hasFsr),
      detail: info?.hasDlss && info?.hasFsr ? 'ครบ' : 'ไม่ครบ'
    },
    {
      label: 'game-dir.txt',
      ok: Boolean(info?.gameDirFromTxt || state.exeInfo?.valid),
      detail: info?.gameDirFromTxt ? 'เชื่อมแล้ว' : 'รอเชื่อม'
    },
    {
      label: 'cache\\',
      ok: Boolean(info?.hasCache),
      detail: info?.hasCache ? `${info.cacheEntries} ไฟล์` : 'รอรัน'
    },
    {
      label: info?.hasGameExe ? 'BPAG-Saves' : 'Saves (data)',
      ok: Boolean(info?.hasData),
      detail: info?.dataEntries > 0 ? `มีเซฟ ${info.dataEntries} ไฟล์` : 'พร้อมบันทึก'
    },
    {
      label: 'options.ini',
      ok: Boolean(info?.hasOptionsIni),
      detail: info?.hasOptionsIni ? `${cfg.larpFrameRate || '60'} FPS` : 'รอสร้าง'
    }
  ];

  for (const item of checks) {
    const li = document.createElement('li');
    const left = document.createElement('span');
    left.textContent = item.label;
    const right = document.createElement('span');
    right.className = `check-badge ${item.ok ? 'ok' : 'warn'}`;
    right.textContent = item.detail;
    li.appendChild(left);
    li.appendChild(right);
    list.appendChild(li);
  }
}

function togglePresetSections(preset) {
  const isLarp = preset === 'larp';
  el('larpSettingsCard').classList.toggle('hidden', !isLarp);
  el('btnHomeBrowseGameFolder').classList.toggle('hidden', !isLarp);
  el('homeExeLabel').textContent = isLarp
    ? 'โฟลเดอร์ตัวเกมของคุณ'
    : 'ตำแหน่งไฟล์เกม (.exe)';
}

function renderAll() {
  const cfg = state.config;
  if (!cfg) return;

  const larpVer = state.larpInfo?.shortVersion || 'Built-in';
  const rawAppVer = String(state.appVersion || '1.3.2').trim();
  const launcherVer = rawAppVer.startsWith('v') ? rawAppVer : `v${rawAppVer}`;
  el('titlebarGameName').textContent = cfg.gameName || 'BPAG Launcher';
  el('titlebarVersionPill').textContent = launcherVer;
  el('heroGameTitle').textContent = cfg.gameName || 'BPAG Launcher';
  el('heroGameSubtitle').textContent = cfg.gameSubtitle || `LarpCity ${larpVer} • Built-in Runtime`;

  el('sidebarPlaytime').textContent = formatPlaytime(cfg.totalPlaySeconds);
  el('sidebarStatLabel1').textContent = cfg.enginePreset === 'larp' ? 'เฟรมเรต' : 'RAM จัดสรร';
  el('sidebarRam').textContent = cfg.enginePreset === 'larp'
    ? `${cfg.larpFrameRate || '60'} FPS`
    : `${cfg.ramMb} MB`;
  el('sidebarStatLabel2').textContent = cfg.enginePreset === 'larp' ? 'Console' : 'ความละเอียด';
  el('sidebarResolution').textContent = cfg.enginePreset === 'larp'
    ? (cfg.larpConsole === 'series-x' ? 'Series X' : 'Series S')
    : `${cfg.resolution.width}x${cfg.resolution.height}`;

  setExeStatusPill(el('homeExeStatusPill'), state.exeInfo);
  setExeStatusPill(el('settingsExeStatusPill'), state.exeInfo);
  setLarpStatusUi(state.larpInfo, cfg.enginePreset);
  togglePresetSections(cfg.enginePreset);
  renderLarpInstallerTab();

  el('homeExePathText').textContent = cfg.executablePath
    ? cfg.executablePath
    : (cfg.enginePreset === 'larp'
      ? 'กด "เลือกโฟลเดอร์เกม" เพื่อชี้ไปยังโฟลเดอร์ที่เก็บตัวเกม'
      : 'กรุณากดปุ่ม "เลือกไฟล์ .exe" เพื่อกำหนดไฟล์เกมของคุณ');

  if (cfg.enginePreset === 'larp') {
    const consoleLabel = cfg.larpConsole === 'series-x' ? 'Xbox Series X' : 'Xbox Series S';
    const screenParts = [consoleLabel, `${cfg.larpFrameRate || '60'} FPS`];
    if (cfg.larpDisplayMode && cfg.larpDisplayMode !== 'auto') {
      screenParts.push(cfg.larpDisplayMode === 'windowed' ? 'หน้าต่าง' : 'เต็มจอไร้ขอบ');
    }
    if (cfg.larpResolution && cfg.larpResolution !== 'auto') {
      screenParts.push(cfg.larpResolution);
    } else {
      screenParts.push(cfg.larpSkipIntro !== false ? 'ข้าม Intro' : 'เล่น Intro');
    }
    el('homeLaunchSummary').textContent = screenParts.join(' • ');
    el('homeLarpSummary').textContent = state.larpInfo?.hasLarpExe
      ? `ติดตั้ง ${larpVer} ในตัวรันเชอร์แล้ว (bin\\larp.exe พร้อมใช้งาน)`
      : 'ไม่พบ bin\\larp.exe ในตัวรันเชอร์ — ไปที่แท็บ "ติดตั้ง Larp" เพื่อติดตั้งจากไฟล์ .zip';
    el('dockVersionText').textContent = `LarpCity ${larpVer}`;
  } else {
    const modeNames = { fullscreen: 'Fullscreen', borderless: 'Borderless', windowed: 'Windowed' };
    el('homeLaunchSummary').textContent =
      `${cfg.resolution.width}x${cfg.resolution.height} • ${modeNames[cfg.displayMode] || cfg.displayMode} • ${cfg.ramMb} MB RAM (${cfg.enginePreset})`;
    el('homeLarpSummary').textContent = `โหมดเปิดไฟล์ .exe โดยตรง (${cfg.enginePreset})`;
    el('dockVersionText').textContent = `โหมด ${cfg.enginePreset}`;
  }

  applyFixedCover(state.coverUrl);
  renderPrimaryPlayButton();
}

function renderPrimaryPlayButton() {
  const btn = el('btnPrimaryPlay');
  const label = el('btnPrimaryPlayLabel');
  const processBadge = el('gameProcessBadge');
  const dockStatus = el('dockStatusText');
  const dockFill = el('dockBarFill');

  if (state.isInstallingLarp) {
    btn.disabled = true;
    label.textContent = 'INSTALLING...';
    dockStatus.textContent = 'สถานะ: กำลังติดตั้ง LarpCity ลงในตัวรันเชอร์...';
    dockFill.style.width = '60%';
    return;
  }

  if (state.gameRunning) {
    btn.disabled = true;
    label.textContent = 'RUNNING...';
    processBadge.textContent = 'เกมกำลังทำงาน';
    processBadge.className = 'status-badge ready';
    dockStatus.textContent = 'สถานะ: ตัวเกมกำลังทำงานอยู่';
    dockFill.style.width = '100%';
    return;
  }

  const isLarp = state.config?.enginePreset === 'larp';
  const larpOk = !isLarp || Boolean(state.larpInfo?.hasLarpExe);
  const exeOk = Boolean(state.exeInfo?.valid);

  processBadge.textContent = exeOk ? 'พร้อมเปิดเกม' : 'รอเลือกไฟล์เกม (.exe)';
  processBadge.className = `status-badge ${exeOk ? 'ready' : 'warn'}`;

  if (!larpOk) {
    dockStatus.textContent = 'สถานะ: ยังไม่พบ bin\\larp.exe ในตัวรันเชอร์ (กรุณาติดตั้งในแท็บ "ติดตั้ง Larp")';
    dockFill.style.width = '25%';
  } else if (!exeOk) {
    dockStatus.textContent = 'สถานะ: Larp พร้อมแล้ว — กรุณาเลือกโฟลเดอร์เกม (game_scarlett_master.exe)';
    dockFill.style.width = '65%';
  } else {
    dockStatus.textContent = 'สถานะ: พร้อมเปิดเกม';
    dockFill.style.width = '100%';
  }

  btn.disabled = false;
  label.textContent = 'PLAY GAME';
}

function populateSettingsForm(cfg, exeInfo) {
  el('inputExePath').value = cfg.executablePath || '';
  el('inputInstallDir').value = cfg.installDir || '';
  el('inputLarpDir').value = cfg.larpDir || '';
  el('selectLarpConsole').value = cfg.larpConsole || 'series-s';
  el('selectLarpFrameRate').value = String(cfg.larpFrameRate || '60');
  el('inputLarpStreamBudget').value = cfg.larpStreamBudget || 'default';
  el('inputLarpCardBudget').value = cfg.larpCardBudget || '';
  el('selectLarpLang').value = cfg.larpLang || 'auto';
  el('selectLarpDisplayMode').value = cfg.larpDisplayMode || 'auto';
  el('selectLarpResolution').value = cfg.larpResolution || 'auto';
  el('selectLarpStretch').value = cfg.larpStretch || 'auto';
  el('selectLarpExposure').value = cfg.larpExposure || 'auto';
  el('selectLarpUpscaler').value = cfg.larpUpscaler || 'auto';
  el('selectLarpUpscalerScale').value = cfg.larpUpscalerScale || 'auto';
  el('selectLarpSharpening').value = cfg.larpSharpening || 'auto';
  el('selectLarpFrameGen').value = cfg.larpFrameGen || 'auto';
  el('chkLarpSkipIntro').checked = cfg.larpSkipIntro !== false;
  el('chkLarpTrainer').checked = cfg.larpTrainer !== false;
  el('chkLarpDsTriggers').checked = cfg.larpDsTriggers !== false;
  el('chkLarpPerfOverlay').checked = Boolean(cfg.larpPerfOverlay);
  el('chkLarpMfgUnlocker').checked = Boolean(cfg.larpMfgUnlocker);
  el('chkLarpHdr').checked = Boolean(cfg.larpHdr);

  togglePresetSections(cfg.enginePreset);
  setLarpStatusUi(state.larpInfo, cfg.enginePreset);
  setExeStatusPill(el('settingsExeStatusPill'), exeInfo);
  setDirty(false);
}

function collectSettingsFromForm() {
  return {
    executablePath: el('inputExePath').value.trim(),
    installDir: el('inputInstallDir').value.trim(),
    enginePreset: state.config?.enginePreset || 'larp',
    larpDir: el('inputLarpDir').value.trim(),
    larpConsole: el('selectLarpConsole').value,
    larpFrameRate: el('selectLarpFrameRate').value,
    larpStreamBudget: el('inputLarpStreamBudget').value.trim() || 'default',
    larpCardBudget: el('inputLarpCardBudget').value.trim(),
    larpLang: el('selectLarpLang').value,
    larpDisplayMode: el('selectLarpDisplayMode').value,
    larpResolution: el('selectLarpResolution').value,
    larpStretch: el('selectLarpStretch').value,
    larpExposure: el('selectLarpExposure').value,
    larpUpscaler: el('selectLarpUpscaler').value,
    larpUpscalerScale: el('selectLarpUpscalerScale').value,
    larpSharpening: el('selectLarpSharpening').value,
    larpFrameGen: el('selectLarpFrameGen').value,
    larpSkipIntro: el('chkLarpSkipIntro').checked,
    larpTrainer: el('chkLarpTrainer').checked,
    larpDsTriggers: el('chkLarpDsTriggers').checked,
    larpPerfOverlay: el('chkLarpPerfOverlay').checked,
    larpMfgUnlocker: el('chkLarpMfgUnlocker').checked,
    larpHdr: el('chkLarpHdr').checked
  };
}

async function refreshLivePreview() {
  const candidate = collectSettingsFromForm();
  togglePresetSections(candidate.enginePreset);
  const [exeInfo, larpInfo] = await Promise.all([
    window.launcherAPI.files.inspectExe(candidate.executablePath),
    window.launcherAPI.larp.inspect({ larpDir: candidate.larpDir, executablePath: candidate.executablePath })
  ]);

  setExeStatusPill(el('settingsExeStatusPill'), exeInfo);
  setLarpStatusUi(larpInfo, candidate.enginePreset);

  if (exeInfo.configured && !exeInfo.valid) {
    el('settingsExeHint').textContent = 'ไม่พบไฟล์ตามตำแหน่งนี้ กรุณาตรวจสอบพาธหรือเลือกไฟล์ใหม่';
  } else if (exeInfo.valid) {
    if (candidate.enginePreset === 'larp' && !larpInfo.isScarlettMaster) {
      el('settingsExeHint').textContent =
        `พบไฟล์: ${exeInfo.fileName} (หมายเหตุ: โหมด LarpCity ออกแบบสำหรับ game_scarlett_master.exe)`;
    } else {
      el('settingsExeHint').textContent = `พบไฟล์: ${exeInfo.fileName} (${formatBytes(exeInfo.sizeBytes)})`;
    }
  } else {
    el('settingsExeHint').textContent = candidate.enginePreset === 'larp'
      ? 'เลือกโฟลเดอร์เกมที่มีไฟล์ game_scarlett_master.exe'
      : 'เลือกไฟล์ .exe ของเกมคุณเพื่อใช้สำหรับปุ่ม PLAY';
  }
}

async function saveCurrentSettings(partialOverride = null) {
  const payload = partialOverride || collectSettingsFromForm();
  const res = await window.launcherAPI.config.save(payload);
  state.config = res.config;
  state.exeInfo = res.exeInfo;
  state.larpInfo = res.larpInfo;
  state.coverUrl = res.coverUrl || '';
  state.launchPreview = res.launchPreview;
  renderAll();
  populateSettingsForm(state.config, state.exeInfo);
  showToast('บันทึกการตั้งค่าเรียบร้อยแล้ว', 'success');
}

async function handleBrowseGameFolder(saveImmediately) {
  const result = await window.launcherAPI.larp.browseGameFolder();
  if (result.canceled) return;
  if (!result.valid) {
    showToast(result.error, 'error');
    return;
  }

  el('inputExePath').value = result.executablePath;
  el('inputInstallDir').value = result.installDir;

  if (saveImmediately) {
    await saveCurrentSettings({
      executablePath: result.executablePath,
      installDir: result.installDir
    });
  } else {
    setDirty(true);
    await refreshLivePreview();
  }
}

async function handleBrowseLarpDir() {
  const result = await window.launcherAPI.larp.browseDir();
  if (result.canceled) return;
  if (!result.valid) {
    showToast(result.error, 'error');
    return;
  }
  el('inputLarpDir').value = result.larpDir;
  setDirty(true);
  await refreshLivePreview();
}

async function handleBrowseLarpExe() {
  const result = await window.launcherAPI.larp.browseExe();
  if (result.canceled) return;
  if (!result.valid) {
    showToast(result.error, 'error');
    return;
  }
  el('inputLarpDir').value = result.larpDir;
  setDirty(true);
  await refreshLivePreview();
}

function renderAppUpdateBanner(progress = null) {
  const banner = el('appUpdateBanner');
  if (!banner) return;

  const info = state.appUpdate;
  if (!info?.updateAvailable || (info.tagName && info.tagName === state.appUpdateDismissedTag && info.state === 'available')) {
    banner.classList.add('hidden');
    return;
  }

  banner.classList.remove('hidden');
  const titleEl = el('appUpdateTitle');
  const metaEl = el('appUpdateMeta');
  const trackEl = el('appUpdateProgressTrack');
  const barEl = el('appUpdateProgressBar');
  const installBtn = el('btnInstallAppUpdate');
  const dismissBtn = el('btnDismissAppUpdate');

  const sizeHint = info.asset?.sizeLabel ? ` (${info.asset.sizeLabel})` : '';
  titleEl.textContent = `พบ BPAG Launcher เวอร์ชันใหม่ ${info.tagName}${sizeHint} • เวอร์ชันปัจจุบัน v${info.currentVersion || state.appVersion}`;

  if (info.state === 'downloading') {
    trackEl.classList.remove('hidden');
    const pct = progress?.percent || 0;
    barEl.style.width = `${pct}%`;
    const speed = progress?.speedBytesPerSec ? ` • ${formatBytes(progress.speedBytesPerSec)}/s` : '';
    metaEl.textContent = progress?.phase === 'extracting'
      ? 'กำลังแตกไฟล์แพ็กเกจอัปเดต...'
      : `กำลังดาวน์โหลดอัปเดต ${pct}%${speed}`;
    installBtn.disabled = true;
    installBtn.textContent = 'กำลังอัปเดต...';
    dismissBtn.classList.add('hidden');
  } else if (info.state === 'applying') {
    trackEl.classList.remove('hidden');
    barEl.style.width = '100%';
    metaEl.textContent = 'กำลังติดตั้งอัปเดตและรีสตาร์ทตัวรันเชอร์อัตโนมัติ...';
    installBtn.disabled = true;
    installBtn.textContent = 'กำลังรีสตาร์ท...';
    dismissBtn.classList.add('hidden');
  } else {
    trackEl.classList.add('hidden');
    barEl.style.width = '0%';
    metaEl.textContent = 'เซฟเกม, LarpCity Runtime และ Shader Cache ทั้งหมดจะถูกเก็บไว้ครบ';
    installBtn.disabled = false;
    installBtn.textContent = 'อัปเดตและรีสตาร์ท';
    dismissBtn.classList.remove('hidden');
  }
}

async function handleInstallAppUpdate() {
  const res = await window.launcherAPI.appUpdate.install();
  if (!res?.ok) {
    showToast(res?.error || 'ไม่สามารถอัปเดตตัวรันเชอร์ได้', 'error');
    renderAppUpdateBanner();
  }
}

async function handleImportLarpZip() {
  state.isInstallingLarp = true;
  renderPrimaryPlayButton();
  try {
    const res = await window.launcherAPI.larp.importZip();
    if (res.canceled) return;
    if (!res.ok) {
      showToast(res.error, 'error');
      return;
    }
    state.config = res.config;
    state.exeInfo = res.exeInfo;
    state.larpInfo = res.larpInfo;
    state.coverUrl = res.coverUrl || state.coverUrl;
    state.launchPreview = res.launchPreview;
    renderAll();
    populateSettingsForm(state.config, state.exeInfo);
    const installedDir = res.larpInfo?.larpDir || res.config?.larpDir || '';
    showToast(
      installedDir ? `ติดตั้ง LarpCity สำเร็จที่ ${installedDir}` : 'ติดตั้ง LarpCity ในตัวรันเชอร์สำเร็จ',
      'success',
      installedDir ? { label: 'เปิดที่อยู่ไฟล์', onClick: () => openInstalledLarpLocation(installedDir) } : null
    );
  } finally {
    state.isInstallingLarp = false;
    renderPrimaryPlayButton();
  }
}

async function handleImportOldFolder() {
  state.isInstallingLarp = true;
  renderPrimaryPlayButton();
  try {
    const res = await window.launcherAPI.larp.importOldFolder();
    if (res.canceled) return;
    if (!res.ok) {
      showToast(res.error, 'error');
      return;
    }
    state.config = res.config;
    state.exeInfo = res.exeInfo;
    state.larpInfo = res.larpInfo;
    state.launchPreview = res.launchPreview;
    renderAll();
    populateSettingsForm(state.config, state.exeInfo);
    const itemsText = res.copiedItems?.length ? res.copiedItems.join(', ') : 'ข้อมูล';
    showToast(`นำเข้า ${itemsText} เรียบร้อยแล้ว`, 'success');
  } finally {
    state.isInstallingLarp = false;
    renderPrimaryPlayButton();
  }
}

async function handleRefreshLarpStatus() {
  const larpInfo = await window.launcherAPI.larp.inspect({
    larpDir: state.config?.larpDir,
    executablePath: state.config?.executablePath
  });
  state.larpInfo = larpInfo;
  renderAll();
  showToast('อัปเดตสถานะ LarpCity แล้ว', 'info');
}

async function handleAutoFindGame() {
  const res = await window.launcherAPI.larp.autoFindGame();
  if (!res.ok) {
    showToast(res.error, 'error');
    return;
  }
  state.config = res.config;
  state.exeInfo = res.exeInfo;
  state.larpInfo = res.larpInfo;
  state.launchPreview = res.launchPreview;
  renderAll();
  populateSettingsForm(state.config, state.exeInfo);
  showToast(`พบและเชื่อมต่อตัวเกมอัตโนมัติ: ${res.exeInfo.fileName}`, 'success');
}

async function handleBrowseExe(saveImmediately) {
  const result = await window.launcherAPI.files.browseExe();
  if (result.canceled) return;
  if (result.error) {
    showToast(result.error, 'error');
    return;
  }

  el('inputExePath').value = result.executablePath;
  if (!el('inputInstallDir').value.trim() || saveImmediately) {
    el('inputInstallDir').value = result.suggestedInstallDir;
  }

  if (saveImmediately) {
    await saveCurrentSettings({
      executablePath: result.executablePath,
      installDir: result.suggestedInstallDir || state.config.installDir
    });
  } else {
    setDirty(true);
    await refreshLivePreview();
  }
}

async function handleBrowseFolder() {
  const result = await window.launcherAPI.files.browseFolder();
  if (result.canceled) return;
  el('inputInstallDir').value = result.folderPath;
  setDirty(true);
}

async function handleRunNvProfile() {
  const btn = el('btnInstallerNvProfile');
  if (btn) btn.disabled = true;
  try {
    const res = await window.launcherAPI.larp.nvProfile();
    showToast(
      res.ok ? 'ตั้งค่า NVIDIA Heap 2048 MB สำเร็จ' : res.error,
      res.ok ? 'success' : 'error'
    );
  } finally {
    if (btn) btn.disabled = false;
  }
}

async function handleOpenControls() {
  switchTab('controls');
  if (!state.controlsData) {
    await loadControlsEditor();
  }
}

const CONTROL_GROUPS = [
  {
    title: 'การเคลื่อนไหว (Movement)',
    items: [
      ['move_up', 'เดินหน้า'],
      ['move_down', 'ถอยหลัง'],
      ['move_left', 'เดินซ้าย'],
      ['move_right', 'เดินขวา'],
      ['sprint', 'วิ่งเร็ว (Sprint)'],
      ['walk', 'เดินช้า (Walk)'],
      ['jump', 'กระโดด (Jump)'],
      ['crouch', 'ย่อตัว (Crouch)']
    ]
  },
  {
    title: 'แอคชั่น & การต่อสู้ (Actions & Combat)',
    items: [
      ['aim_key', 'เล็งอาวุธ (คีย์บอร์ด)'],
      ['shoot_key', 'ยิง (คีย์บอร์ด)'],
      ['reload', 'รีโหลดกระสุน'],
      ['cover', 'เข้าที่กำบัง (Cover)'],
      ['weapon_wheel', 'วงล้ออาวุธ'],
      ['enter_vehicle', 'ขึ้น/ลง ยานพาหนะ'],
      ['interact', 'โต้ตอบ (Interact)'],
      ['focus', 'สกิลพิเศษ (Focus)'],
      ['look_behind', 'มองข้างหลัง'],
      ['confirm', 'ยืนยัน'],
      ['cancel', 'ยกเลิก']
    ]
  },
  {
    title: 'ขับขี่ยานพาหนะ (Vehicles)',
    items: [
      ['handbrake', 'เบรกมือ'],
      ['horn', 'แตรรถ'],
      ['radio_wheel', 'วิทยุ / เมนูรถ'],
      ['headlights', 'ไฟหน้ารถ']
    ]
  },
  {
    title: 'เมนู กล้อง & D-Pad',
    items: [
      ['menu', 'เมนู'],
      ['pause', 'หยุดเกม (Pause)'],
      ['map', 'แผนที่'],
      ['view', 'เปลี่ยนมุมกล้อง'],
      ['right_stick_mouse', 'ใช้เมาส์แทนแกนขวา'],
      ['dpad_up', 'D-Pad ขึ้น'],
      ['dpad_down', 'D-Pad ลง'],
      ['dpad_left', 'D-Pad ซ้าย'],
      ['dpad_right', 'D-Pad ขวา'],
      ['left_stick_drag', 'ลากปริศนาแกนซ้าย'],
      ['right_stick_drag', 'ลากปริศนาแกนขวา']
    ]
  },
  {
    title: 'โหมดการบิน (Pilot Seat)',
    items: [
      ['flight_throttle_up', 'เร่งเครื่อง'],
      ['flight_throttle_down', 'ลดความเร็ว'],
      ['flight_pitch_down', 'กดหัวลง'],
      ['flight_pitch_up', 'เชิดหัวขึ้น'],
      ['flight_roll_left', 'เอียงซ้าย'],
      ['flight_roll_right', 'เอียงขวา'],
      ['flight_yaw_left', 'หันซ้าย (Yaw)'],
      ['flight_yaw_right', 'หันขวา (Yaw)'],
      ['flight_fire', 'ยิงอาวุธอากาศยาน'],
      ['flight_gear', 'กาง/พับล้อ']
    ]
  }
];

function formatDomKeyToLarp(e) {
  if (e.type === 'mousedown') {
    const map = { 0: 'MOUSE1', 1: 'MOUSE3', 2: 'MOUSE2', 3: 'MOUSE4', 4: 'MOUSE5' };
    return map[e.button] || null;
  }
  const code = e.code || '';
  if (code === 'Escape') return 'CANCEL_BIND';
  if (code === 'Space') return 'SPACE';
  if (code === 'ShiftLeft' || code === 'ShiftRight') return 'SHIFT';
  if (code === 'ControlLeft' || code === 'ControlRight') return 'CTRL';
  if (code === 'AltLeft' || code === 'AltRight') return 'ALT';
  if (code === 'Enter' || code === 'NumpadEnter') return 'ENTER';
  if (code === 'Backspace') return 'BACKSPACE';
  if (code === 'Tab') return 'TAB';
  if (code === 'CapsLock') return 'CAPSLOCK';
  if (code === 'ArrowUp') return 'UP';
  if (code === 'ArrowDown') return 'DOWN';
  if (code === 'ArrowLeft') return 'LEFT';
  if (code === 'ArrowRight') return 'RIGHT';
  if (code === 'NumpadAdd') return 'NUMADD';
  if (code === 'NumpadSubtract') return 'NUMSUBTRACT';
  if (/^Numpad[0-9]$/.test(code)) return `NUM${code.slice(6)}`;
  if (/^Key[A-Z]$/.test(code)) return code.slice(3);
  if (/^Digit[0-9]$/.test(code)) return code.slice(5);
  return code.toUpperCase();
}

function setControlsDirty(isDirty) {
  state.controlsDirty = isDirty;
  const badge = el('controlsDirtyBadge');
  if (badge) badge.classList.toggle('hidden', !isDirty);
}

function renderControlsProfileButtons(profile) {
  document.querySelectorAll('#controlsProfileGroup .seg-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.profile === profile);
  });
}

function renderControlGroups() {
  const container = el('controlsGroupsContainer');
  if (!container || !state.controlsData) return;
  container.innerHTML = '';

  for (const group of CONTROL_GROUPS) {
    const card = document.createElement('div');
    card.className = 'panel-card';

    const header = document.createElement('div');
    header.className = 'card-header';
    const h3 = document.createElement('h3');
    h3.textContent = group.title;
    header.appendChild(h3);
    card.appendChild(header);

    const grid = document.createElement('div');
    grid.className = 'keybind-grid';

    for (const [keyName, thaiLabel] of group.items) {
      const row = document.createElement('div');
      row.className = 'keybind-row';

      const meta = document.createElement('div');
      meta.className = 'keybind-meta';
      const lbl = document.createElement('div');
      lbl.className = 'keybind-label';
      lbl.textContent = thaiLabel;
      const code = document.createElement('div');
      code.className = 'keybind-ini-key';
      code.textContent = keyName;
      meta.appendChild(lbl);
      meta.appendChild(code);

      const ctrl = document.createElement('div');
      ctrl.className = 'keybind-controls';

      const input = document.createElement('input');
      input.type = 'text';
      input.className = 'keybind-input';
      input.value = state.controlsData[keyName] ?? 'none';
      input.dataset.ctrlKey = keyName;
      input.addEventListener('input', (e) => {
        state.controlsData[keyName] = e.target.value;
        setControlsDirty(true);
      });

      const bindBtn = document.createElement('button');
      bindBtn.type = 'button';
      bindBtn.className = 'bind-btn';
      bindBtn.textContent = state.listeningBindKey === keyName ? 'กดปุ่ม...' : 'ตั้งปุ่ม';
      if (state.listeningBindKey === keyName) bindBtn.classList.add('listening');

      bindBtn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        startKeyCapture(keyName, bindBtn, input);
      });

      ctrl.appendChild(input);
      ctrl.appendChild(bindBtn);
      row.appendChild(meta);
      row.appendChild(ctrl);
      grid.appendChild(row);
    }

    card.appendChild(grid);
    container.appendChild(card);
  }
}

function startKeyCapture(keyName, bindBtn, input) {
  state.listeningBindKey = keyName;
  bindBtn.classList.add('listening');
  bindBtn.textContent = 'กดปุ่ม...';

  const cleanup = () => {
    window.removeEventListener('keydown', onKey, true);
    window.removeEventListener('mousedown', onMouse, true);
    state.listeningBindKey = null;
    bindBtn.classList.remove('listening');
    bindBtn.textContent = 'ตั้งปุ่ม';
  };

  const applyValue = (mapped) => {
    cleanup();
    if (!mapped || mapped === 'CANCEL_BIND') return;
    input.value = mapped;
    state.controlsData[keyName] = mapped;
    setControlsDirty(true);
  };

  const onKey = (e) => {
    e.preventDefault();
    e.stopPropagation();
    applyValue(formatDomKeyToLarp(e));
  };

  const onMouse = (e) => {
    if (e.target === bindBtn) return;
    e.preventDefault();
    e.stopPropagation();
    applyValue(formatDomKeyToLarp(e));
  };

  window.addEventListener('keydown', onKey, true);
  window.addEventListener('mousedown', onMouse, true);
}

function populateControlsForm(res) {
  state.controlsData = { ...res.controls };
  const pill = el('controlsFileStatusPill');
  pill.classList.remove('ok', 'err');
  if (res.exists) {
    pill.classList.add('ok');
    pill.textContent = 'กำลังใช้ controls.ini';
  } else if (res.fromExample) {
    pill.textContent = 'ค่าตัวอย่าง (กดบันทึกเพื่อสร้างไฟล์)';
  } else {
    pill.textContent = 'ค่าเริ่มต้น';
  }

  renderControlsProfileButtons(state.controlsData.profile);
  el('rangeCtrlSensitivity').value = state.controlsData.sensitivity;
  el('ctrlSensLabel').textContent = state.controlsData.sensitivity;
  el('rangeCtrlAdsSens').value = state.controlsData.ads_sensitivity;
  el('ctrlAdsLabel').textContent = state.controlsData.ads_sensitivity;
  el('rangeCtrlWalkScale').value = state.controlsData.walk_scale;
  el('ctrlWalkLabel').textContent = state.controlsData.walk_scale;
  el('rangeCtrlStickDrag').value = state.controlsData.stick_drag_range;
  el('ctrlDragLabel').textContent = state.controlsData.stick_drag_range;

  el('chkCtrlInvertY').checked = state.controlsData.invert_y === '1';
  el('chkCtrlWheelInvert').checked = state.controlsData.wheel_invert === '1';
  el('chkCtrlVehicleCenter').checked = state.controlsData.vehicle_auto_center === '1';
  el('chkCtrlKbdDriving').checked = state.controlsData.keyboard_driving === '1';
  el('chkCtrlLmbMelee').checked = state.controlsData.lmb_melee === '1';
  el('chkCtrlFlightMouse').checked = state.controlsData.flight_mouse === '1';

  renderControlGroups();
  setControlsDirty(false);
}

async function loadControlsEditor({ silent = false } = {}) {
  const res = await window.launcherAPI.larp.getControls();
  if (!res.ok) {
    if (!silent) showToast(res.error || 'โหลด controls.ini ไม่สำเร็จ', 'error');
    return;
  }
  populateControlsForm(res);
}

async function saveControlsEditor() {
  if (!state.controlsData) return;
  const res = await window.launcherAPI.larp.saveControls(state.controlsData);
  if (!res.ok) {
    showToast(res.error, 'error');
    return;
  }
  if (res.larpInfo) state.larpInfo = res.larpInfo;
  populateControlsForm(res);
  renderAll();
  showToast('บันทึกปุ่มควบคุมลง controls.ini แล้ว', 'success');
}

async function resetControlsEditor() {
  const res = await window.launcherAPI.larp.resetControls();
  if (!res.ok) {
    showToast(res.error, 'error');
    return;
  }
  if (res.larpInfo) state.larpInfo = res.larpInfo;
  populateControlsForm(res);
  renderAll();
  showToast('รีเซ็ตปุ่มควบคุมกลับเป็นค่าเริ่มต้นแล้ว', 'info');
}

async function handleZipLogs() {
  const res = await window.launcherAPI.larp.zipLogs();
  showToast(res.ok ? 'สร้างไฟล์ ZIP Log แล้ว' : res.error, res.ok ? 'success' : 'error');
}

async function launchGame() {
  if (state.config?.enginePreset === 'larp' && !state.larpInfo?.hasLarpExe) {
    showToast('ยังไม่ได้ติดตั้ง bin\\larp.exe กรุณาติดตั้งในแท็บ "ติดตั้ง Larp"', 'error');
    switchTab('larp-installer');
    return;
  }

  if (!state.exeInfo?.valid && state.config?.enginePreset === 'larp') {
    showToast('กำลังค้นหา game_scarlett_master.exe และตั้งค่า Larp อัตโนมัติ...', 'info');
    const autoRes = await window.launcherAPI.larp.autoFindGame();
    if (autoRes?.ok) {
      state.config = autoRes.config;
      state.exeInfo = autoRes.exeInfo;
      state.larpInfo = autoRes.larpInfo;
      state.coverUrl = autoRes.coverUrl || state.coverUrl;
      state.launchPreview = autoRes.launchPreview;
      renderAll();
      populateSettingsForm(state.config, state.exeInfo);
      showToast('พบตัวเกมและตั้งค่า Larp อัตโนมัติแล้ว กำลังเปิดเกม...', 'success');
    } else {
      showToast('ไม่พบ game_scarlett_master.exe อัตโนมัติ — กรุณาเลือกโฟลเดอร์ตัวเกม', 'info');
      await handleBrowseGameFolder(true);
    }
  }

  if (!state.exeInfo?.valid) {
    showToast('กรุณาเลือกไฟล์เกม (.exe) ก่อนกดเปิดเกม', 'error');
    switchTab('larp-installer');
    return;
  }

  const res = await window.launcherAPI.game.launch();
  if (!res.ok) {
    showToast(res.error, 'error');
  } else {
    if (res.config) {
      state.config = res.config;
      state.exeInfo = res.exeInfo;
      state.larpInfo = res.larpInfo;
      state.launchPreview = res.launchPreview;
      renderAll();
      populateSettingsForm(state.config, state.exeInfo);
    }
    showToast('กำลังเปิดเกม...', 'success');
  }
}

function bindEvents() {
  el('btnMinimize').addEventListener('click', () => window.launcherAPI.windowControl.minimize());
  el('btnMaximize').addEventListener('click', () => window.launcherAPI.windowControl.toggleMaximize());
  el('btnClose').addEventListener('click', () => window.launcherAPI.windowControl.close());

  document.querySelectorAll('.nav-item').forEach((btn) => {
    btn.addEventListener('click', () => {
      switchTab(btn.dataset.tab);
      if (btn.dataset.tab === 'larp-installer') {
        fetchReleasesFromGitHub({ silent: true, checkNow: Boolean(state.releasesData) });
      } else if (btn.dataset.tab === 'controls' && !state.controlsData) {
        loadControlsEditor();
      }
    });
  });

  el('btnLiveSyncPill')?.addEventListener('click', () => {
    fetchReleasesFromGitHub({ silent: false, force: true });
  });

  el('btnQuickGoLarpSettings').addEventListener('click', () => {
    switchTab('settings');
  });

  // Home actions
  el('btnHomeBrowseExe').addEventListener('click', () => handleBrowseExe(true));
  el('btnHomeBrowseGameFolder').addEventListener('click', () => handleBrowseGameFolder(true));
  el('btnHomeOpenExeDir').addEventListener('click', () => {
    if (state.config?.executablePath) {
      window.launcherAPI.files.revealFile(state.config.executablePath);
    } else if (state.config?.installDir) {
      window.launcherAPI.files.openFolder(state.config.installDir);
    }
  });
  el('btnOpenLarpInstaller').addEventListener('click', () => switchTab('larp-installer'));
  el('btnPrimaryPlay').addEventListener('click', launchGame);

  // Larp Installer tab actions
  el('btnCancelLarpDownload').addEventListener('click', () => window.launcherAPI.larp.cancelDownload());
  document.querySelectorAll('#vendorTabGroup .vendor-tab').forEach((btn) => {
    btn.addEventListener('click', () => selectVendorTab(btn.dataset.vendor));
  });
  el('btnInstallerImportZip').addEventListener('click', handleImportLarpZip);
  el('btnInstallerImportOld').addEventListener('click', handleImportOldFolder);
  el('btnInstallerPickGame').addEventListener('click', () => handleBrowseGameFolder(true));
  el('btnInstallerNvProfile').addEventListener('click', handleRunNvProfile);
  el('btnInstallerOpenControls').addEventListener('click', handleOpenControls);
  el('btnInstallerZipLogs').addEventListener('click', handleZipLogs);
  el('btnInstallerRefresh').addEventListener('click', handleRefreshLarpStatus);
  el('btnInstallerOpenLarpDir').addEventListener('click', () => openInstalledLarpLocation());
  el('installerLarpPath')?.addEventListener('click', () => openInstalledLarpLocation());
  el('btnInstallerOpenCache').addEventListener('click', () => {
    const dir = state.larpInfo?.larpDir || state.config?.larpDir;
    if (dir) window.launcherAPI.files.openFolder(`${dir}\\cache`);
  });
  el('btnInstallerOpenData').addEventListener('click', () => {
    const target = state.larpInfo?.saveTitleDir || state.larpInfo?.saveDataDir || (state.config?.larpDir ? `${state.config.larpDir}\\data` : '');
    if (target) window.launcherAPI.files.openFolder(target);
  });
  el('btnInstallerRevealDefender').addEventListener('click', async () => {
    const p = state.larpInfo?.defenderScriptPath;
    if (!p) {
      showToast('ไม่พบไฟล์สคริปต์ข้อยกเว้น Defender ในโฟลเดอร์ Larp', 'error');
      return;
    }
    const res = await window.launcherAPI.files.revealFile(p);
    if (!res.ok) showToast(res.error, 'error');
  });

  // Settings events
  el('btnSettingsBrowseExe').addEventListener('click', () => handleBrowseExe(false));
  el('btnSettingsBrowseLarpDir').addEventListener('click', handleBrowseLarpDir);
  el('btnSettingsBrowseLarpExe').addEventListener('click', handleBrowseLarpExe);
  el('btnSettingsImportLarpZip').addEventListener('click', handleImportLarpZip);
  el('btnSettingsOpenLarpDir').addEventListener('click', () => {
    const dir = el('inputLarpDir').value.trim();
    if (dir) window.launcherAPI.files.openFolder(dir);
  });
  el('btnSettingsRevealExe').addEventListener('click', async () => {
    const exePath = el('inputExePath').value.trim();
    const res = await window.launcherAPI.files.revealFile(exePath);
    if (!res.ok) showToast(res.error, 'error');
  });
  el('btnSettingsBrowseFolder').addEventListener('click', handleBrowseFolder);
  el('btnSettingsOpenInstallDir').addEventListener('click', () => {
    const dir = el('inputInstallDir').value.trim();
    if (dir) window.launcherAPI.files.openFolder(dir);
  });

  [
    'inputExePath',
    'inputInstallDir',
    'inputLarpDir',
    'selectLarpConsole',
    'selectLarpFrameRate',
    'inputLarpStreamBudget',
    'inputLarpCardBudget',
    'selectLarpLang',
    'selectLarpDisplayMode',
    'selectLarpResolution',
    'selectLarpStretch',
    'selectLarpExposure',
    'selectLarpUpscaler',
    'selectLarpUpscalerScale',
    'selectLarpSharpening',
    'selectLarpFrameGen',
    'chkLarpSkipIntro',
    'chkLarpTrainer',
    'chkLarpDsTriggers',
    'chkLarpPerfOverlay',
    'chkLarpMfgUnlocker',
    'chkLarpHdr'
  ].forEach((id) => {
    const node = el(id);
    const eventName = node.tagName === 'SELECT' || node.type === 'checkbox' ? 'change' : 'input';
    node.addEventListener(eventName, () => {
      setDirty(true);
      refreshLivePreview();
    });
  });

  el('btnSaveSettings').addEventListener('click', () => saveCurrentSettings());
  el('btnSaveGraphics')?.addEventListener('click', () => saveCurrentSettings());
  el('btnSaveControls').addEventListener('click', saveControlsEditor);
  el('btnResetControls').addEventListener('click', resetControlsEditor);

  document.querySelectorAll('#controlsProfileGroup .seg-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (!state.controlsData) return;
      state.controlsData.profile = btn.dataset.profile;
      renderControlsProfileButtons(btn.dataset.profile);
      setControlsDirty(true);
    });
  });

  [
    ['rangeCtrlSensitivity', 'ctrlSensLabel', 'sensitivity'],
    ['rangeCtrlAdsSens', 'ctrlAdsLabel', 'ads_sensitivity'],
    ['rangeCtrlWalkScale', 'ctrlWalkLabel', 'walk_scale'],
    ['rangeCtrlStickDrag', 'ctrlDragLabel', 'stick_drag_range']
  ].forEach(([inputId, labelId, field]) => {
    el(inputId).addEventListener('input', (e) => {
      el(labelId).textContent = e.target.value;
      if (state.controlsData) state.controlsData[field] = e.target.value;
      setControlsDirty(true);
    });
  });

  [
    ['chkCtrlInvertY', 'invert_y'],
    ['chkCtrlWheelInvert', 'wheel_invert'],
    ['chkCtrlVehicleCenter', 'vehicle_auto_center'],
    ['chkCtrlKbdDriving', 'keyboard_driving'],
    ['chkCtrlLmbMelee', 'lmb_melee'],
    ['chkCtrlFlightMouse', 'flight_mouse']
  ].forEach(([chkId, field]) => {
    el(chkId).addEventListener('change', (e) => {
      if (state.controlsData) state.controlsData[field] = e.target.checked ? '1' : '0';
      setControlsDirty(true);
    });
  });
  el('btnClearLogs').addEventListener('click', () => {
    el('logOutput').innerHTML = '';
  });

  window.launcherAPI.larp.onDownloadProgress((p) => {
    el('larpDownloadBar').style.width = `${p.percent || 0}%`;
    if (p.phase === 'extracting') {
      el('larpDownloadText').textContent = `กำลังแตกไฟล์และติดตั้ง ${p.fileName || ''} ลงในตัวรันเชอร์...`;
      el('larpDownloadMeta').textContent = '100%';
    } else if (p.phase === 'complete') {
      el('larpDownloadText').textContent = `ติดตั้ง ${p.fileName || ''} สำเร็จ`;
      el('larpDownloadMeta').textContent = '100%';
    } else {
      const speed = p.speedBytesPerSec ? ` • ${formatBytes(p.speedBytesPerSec)}/s` : '';
      const loaded = formatBytes(p.bytesDownloaded || 0);
      const total = p.totalBytes ? ` / ${formatBytes(p.totalBytes)}` : '';
      el('larpDownloadText').textContent = `กำลังดาวน์โหลด ${p.fileName || ''}`;
      el('larpDownloadMeta').textContent = `${p.percent || 0}% (${loaded}${total}${speed})`;
    }
  });

  window.launcherAPI.game.onStatusChange((status) => {
    state.gameRunning = Boolean(status.running);
    if (status.larpInfo) {
      state.larpInfo = status.larpInfo;
    }
    if (status.config) {
      state.config = status.config;
      renderAll();
    } else {
      if (status.larpInfo) renderAll();
      else renderPrimaryPlayButton();
    }
  });

  window.launcherAPI.game.onLog((entry) => appendLogLine(entry));
  window.launcherAPI.larp.onReleasesUpdated((payload) => applyLiveReleasesUpdate(payload));
  window.launcherAPI.larp.onReleasesSyncStatus((status) => {
    if (status?.checkedAt) {
      updateLiveSyncUi({ syncing: false, checkedAt: status.checkedAt });
    }
  });

  el('btnInstallAppUpdate')?.addEventListener('click', handleInstallAppUpdate);
  el('btnDismissAppUpdate')?.addEventListener('click', () => {
    if (state.appUpdate?.tagName) {
      state.appUpdateDismissedTag = state.appUpdate.tagName;
    }
    renderAppUpdateBanner();
  });
  window.launcherAPI.appUpdate?.onStatusChange((status) => {
    const prevAvailable = Boolean(state.appUpdate?.updateAvailable);
    const prevTag = state.appUpdate?.tagName || '';
    state.appUpdate = status;
    renderAppUpdateBanner();
    if (status?.updateAvailable && (!prevAvailable || prevTag !== status.tagName)) {
      showToast(`พบ BPAG Launcher ${status.tagName} พร้อมให้อัปเดตแล้ว`, 'info');
    }
  });
  window.launcherAPI.appUpdate?.onProgress((progress) => {
    renderAppUpdateBanner(progress);
  });
}

async function init() {
  bindEvents();

  const [cfgRes, specs, gameStatus, gpuInfo, appUpdateStatus] = await Promise.all([
    window.launcherAPI.config.get(),
    window.launcherAPI.config.getSystemSpecs(),
    window.launcherAPI.game.getStatus(),
    window.launcherAPI.larp.getGpuInfo(),
    window.launcherAPI.appUpdate ? window.launcherAPI.appUpdate.getStatus() : Promise.resolve(null)
  ]);

  state.appVersion = cfgRes.appVersion || state.appVersion;
  state.appUpdate = appUpdateStatus;
  state.config = cfgRes.config;
  state.exeInfo = cfgRes.exeInfo;
  state.larpInfo = cfgRes.larpInfo;
  state.coverUrl = cfgRes.coverUrl || '';
  state.launchPreview = cfgRes.launchPreview;
  state.specs = specs;
  state.gpuInfo = gpuInfo;
  state.gameRunning = gameStatus.running;

  const vendorLabels = { nvidia: 'NVIDIA', amd: 'AMD', 'intel-arc': 'Intel Arc' };
  const gpuBadge = el('gpuDetectBadge');
  if (gpuBadge && gpuInfo?.detectedVendors?.length) {
    gpuBadge.classList.add('ok');
    gpuBadge.textContent = `ตรวจพบ: ${gpuInfo.detectedVendors.map((v) => vendorLabels[v] || v).join(' / ')}`;
  } else if (gpuBadge) {
    gpuBadge.textContent = 'เลือกตามการ์ดจอของคุณ';
  }

  selectVendorTab(gpuInfo?.recommendedVendor || 'nvidia');
  renderAll();
  renderAppUpdateBanner();
  populateSettingsForm(state.config, state.exeInfo);
  loadControlsEditor({ silent: true });
  fetchReleasesFromGitHub({ silent: true });

  appendLogLine({
    timestamp: new Date().toISOString(),
    level: 'info',
    message: state.larpInfo?.hasLarpExe
      ? `BPAG Launcher พร้อมใช้งาน (${state.larpInfo.buildVersionLine || 'LarpCity Built-in'})`
      : 'BPAG Launcher พร้อมใช้งาน — ไปที่แท็บ "ติดตั้ง Larp" เพื่อติดตั้ง LarpCity จากไฟล์ .zip'
  });
}

init().catch((err) => {
  appendLogLine({
    timestamp: new Date().toISOString(),
    level: 'error',
    message: `Initialization failed: ${err.message}`
  });
});
