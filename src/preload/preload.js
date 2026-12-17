const { contextBridge, ipcRenderer } = require('electron');

function subscribe(channel, callback) {
  const listener = (_event, data) => callback(data);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
}

contextBridge.exposeInMainWorld('launcherAPI', {
  windowControl: {
    minimize: () => ipcRenderer.invoke('window:minimize'),
    toggleMaximize: () => ipcRenderer.invoke('window:toggleMaximize'),
    close: () => ipcRenderer.invoke('window:close'),
    isMaximized: () => ipcRenderer.invoke('window:isMaximized'),
    onMaximizeChange: (cb) => subscribe('window:maximized', cb)
  },

  config: {
    get: () => ipcRenderer.invoke('config:get'),
    save: (partial) => ipcRenderer.invoke('config:save', partial),
    getSystemSpecs: () => ipcRenderer.invoke('config:getSystemSpecs'),
    previewLaunch: (candidateConfig) => ipcRenderer.invoke('config:previewLaunch', candidateConfig)
  },

  files: {
    browseExe: () => ipcRenderer.invoke('dialog:browseExe'),
    browseFolder: () => ipcRenderer.invoke('dialog:browseFolder'),
    inspectExe: (exePath) => ipcRenderer.invoke('game:inspectExe', exePath),
    openFolder: (targetPath) => ipcRenderer.invoke('shell:openPath', targetPath),
    revealFile: (targetPath) => ipcRenderer.invoke('shell:revealFile', targetPath),
    openDiscordPortal: () => ipcRenderer.invoke('shell:openExternal', 'https://discord.com/developers/applications'),
    createWindowsShortcuts: () => ipcRenderer.invoke('app:createShortcuts')
  },

  larp: {
    browseDir: () => ipcRenderer.invoke('larp:browseDir'),
    browseExe: () => ipcRenderer.invoke('larp:browseExe'),
    browseGameFolder: () => ipcRenderer.invoke('larp:browseGameFolder'),
    inspect: (candidate) => ipcRenderer.invoke('larp:inspect', candidate),
    nvProfile: () => ipcRenderer.invoke('larp:nvProfile'),
    zipLogs: () => ipcRenderer.invoke('larp:zipLogs'),
    getControls: () => ipcRenderer.invoke('larp:getControls'),
    saveControls: (values) => ipcRenderer.invoke('larp:saveControls', values),
    resetControls: () => ipcRenderer.invoke('larp:resetControls'),
    importZip: () => ipcRenderer.invoke('larp:importZip'),
    importOldFolder: () => ipcRenderer.invoke('larp:importOldFolder'),
    autoFindGame: () => ipcRenderer.invoke('larp:autoFindGame'),
    getGpuInfo: () => ipcRenderer.invoke('larp:getGpuInfo'),
    fetchReleases: (opts) => ipcRenderer.invoke('larp:fetchReleases', opts),
    downloadAndInstall: (assetReq) => ipcRenderer.invoke('larp:downloadAndInstall', assetReq),
    cancelDownload: () => ipcRenderer.invoke('larp:cancelDownload'),
    onDownloadProgress: (cb) => subscribe('larp:downloadProgress', cb),
    onReleasesUpdated: (cb) => subscribe('larp:releasesUpdated', cb),
    onReleasesSyncStatus: (cb) => subscribe('larp:releasesSyncStatus', cb)
  },

  game: {
    launch: () => ipcRenderer.invoke('game:launch'),
    getStatus: () => ipcRenderer.invoke('game:getStatus'),
    onStatusChange: (cb) => subscribe('game:status', cb),
    onLog: (cb) => subscribe('launcher:log', cb),
    getDiscordStatus: () => ipcRenderer.invoke('discord:getStatus'),
    onDiscordStatusChange: (cb) => subscribe('discord:status', cb)
  },

  appUpdate: {
    getStatus: () => ipcRenderer.invoke('appUpdate:getStatus'),
    check: () => ipcRenderer.invoke('appUpdate:check'),
    install: () => ipcRenderer.invoke('appUpdate:install'),
    onStatusChange: (cb) => subscribe('appUpdate:status', cb),
    onProgress: (cb) => subscribe('appUpdate:progress', cb)
  },

  thaiMod: {
    getStatus: () => ipcRenderer.invoke('thaiMod:getStatus'),
    setEnabled: (enabled) => ipcRenderer.invoke('thaiMod:setEnabled', enabled),
    checkRelease: (opts) => ipcRenderer.invoke('thaiMod:checkRelease', opts),
    downloadAndInstall: (opts) => ipcRenderer.invoke('thaiMod:downloadAndInstall', opts),
    cancelDownload: () => ipcRenderer.invoke('thaiMod:cancelDownload'),
    importZip: () => ipcRenderer.invoke('thaiMod:importZip'),
    importFolder: () => ipcRenderer.invoke('thaiMod:importFolder'),
    openLogsFolder: () => ipcRenderer.invoke('thaiMod:openLogsFolder'),
    onDownloadProgress: (cb) => subscribe('thaiMod:downloadProgress', cb)
  },

  dlss5: {
    getStatus: () => ipcRenderer.invoke('dlss5:getStatus'),
    install: (variantKey) => ipcRenderer.invoke('dlss5:install', variantKey),
    cancelDownload: () => ipcRenderer.invoke('dlss5:cancelDownload'),
    remove: () => ipcRenderer.invoke('dlss5:remove'),
    onDownloadProgress: (cb) => subscribe('dlss5:downloadProgress', cb)
  }
});
