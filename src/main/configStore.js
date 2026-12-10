const fs = require('fs');
const path = require('path');
const os = require('os');
const { pathToFileURL } = require('url');

const DISPLAY_MODES = ['fullscreen', 'borderless', 'windowed'];
const ENGINE_PRESETS = ['larp', 'generic', 'unity', 'unreal', 'godot', 'java', 'custom-only'];
const ON_LAUNCH_ACTIONS = ['keep', 'minimize', 'close'];
const LARP_CONSOLES = ['series-s', 'series-x'];
const LARP_FRAME_RATES = ['30', '40', '60'];
const LARP_LANGS = ['auto', 'en', 'de', 'fr', 'es', 'pl', 'pt-BR', 'ru', 'tr', 'zh-CN', 'zh-TW'];
const LARP_DISPLAY_MODES = ['auto', 'borderless', 'windowed'];
const LARP_RESOLUTIONS = ['auto', '3840x2160', '3440x1440', '2560x1440', '1920x1080', '1664x936', '1280x720'];
const LARP_STRETCH_MODES = ['auto', '1', '0'];
const LARP_EXPOSURE_VALUES = ['auto', '-1.0', '-0.5', '0.0', '+0.5', '+1.0', '+1.5', '+2.0'];
const LARP_UPSCALERS = ['auto', 'dlss', 'fsr', 'off'];
const LARP_UPSCALER_SCALES = ['auto', '1', '0.77', '0.667', '0.58', '0.5', '0.333'];
const LARP_SHARPENINGS = ['auto', '0', '0.3', '0.5', '0.7', '0.9'];
const LARP_FRAME_GENS = ['auto', 'off', '2x', '3x', '4x'];

function getSystemSpecs() {
  const totalRamMb = Math.max(1024, Math.floor(os.totalmem() / (1024 * 1024)));
  const maxSelectableRamMb = Math.max(1024, Math.floor((totalRamMb * 0.85) / 512) * 512);
  return {
    totalRamMb,
    maxSelectableRamMb,
    cpuCount: os.cpus().length || 1,
    arch: process.arch,
    platform: process.platform
  };
}

function getDefaultConfig(defaultInstallDir = '', defaultLarpDir = '') {
  const specs = getSystemSpecs();
  const defaultRamMb = Math.min(4096, Math.max(1024, Math.floor((specs.totalRamMb / 2) / 512) * 512));

  return {
    gameName: 'BPAG Launcher',
    gameSubtitle: 'LarpCity v1.3.0-rc.1 • Built-in Runtime',
    executablePath: '',
    installDir: defaultInstallDir,
    resolution: {
      preset: '1920x1080',
      width: 1920,
      height: 1080
    },
    displayMode: 'borderless',
    ramMb: defaultRamMb,
    enginePreset: 'larp',
    passResolutionArgs: true,
    passRamArgs: true,
    launchArgs: '',
    larpDir: defaultLarpDir,
    larpConsole: 'series-s',
    larpFrameRate: '60',
    larpStreamBudget: 'default',
    larpCardBudget: '',
    larpSkipIntro: true,
    larpDsTriggers: true,
    larpTrainer: true,
    larpMfgUnlocker: false,
    larpHdr: false,
    larpLang: 'auto',
    larpDisplayMode: 'auto',
    larpResolution: 'auto',
    larpStretch: 'auto',
    larpExposure: 'auto',
    larpUpscaler: 'auto',
    larpUpscalerScale: 'auto',
    larpSharpening: 'auto',
    larpFrameGen: 'auto',
    larpPerfOverlay: false,
    autoLaunchAfterLarp: false,
    lastInstalledLarp: null,
    shortcutRegisteredExe: '',
    discordRpcEnabled: true,
    discordClientId: '1445160676522856458',
    discordLargeImage: 'https://cdn.discordapp.com/app-icons/1445160676522856458/251322eb2a778edc62ecce8d791e3701.png?size=512',
    discordDetails: 'In the launcher',
    discordState: 'Getting ready to play',
    discordButtonLabel: 'BPAG Launcher',
    discordButtonUrl: 'https://github.com/fgvur25-creator/bpag-launcher',
    onLaunchAction: 'minimize',
    totalPlaySeconds: 0,
    lastPlayedAt: null
  };
}

function clampNumber(value, min, max, fallback) {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.min(max, Math.max(min, Math.round(num)));
}

function sanitizeStreamBudget(value) {
  const str = typeof value === 'string' || typeof value === 'number' ? String(value).trim().toLowerCase() : '';
  if (!str || str === 'default') return 'default';
  if (/^[1-9][0-9]{0,6}$/.test(str)) return str;
  return 'default';
}

function sanitizeOptionalPositiveInt(value) {
  const str = typeof value === 'string' || typeof value === 'number' ? String(value).trim() : '';
  if (!str) return '';
  return /^[1-9][0-9]{0,6}$/.test(str) ? str : '';
}

function sanitizeLastInstalledLarp(rawVal) {
  if (!rawVal || typeof rawVal !== 'object') return null;
  const tagName = typeof rawVal.tagName === 'string' ? rawVal.tagName.trim().slice(0, 80) : '';
  const vendor = typeof rawVal.vendor === 'string' ? rawVal.vendor.trim().slice(0, 32) : '';
  const packageType = ['full', 'update'].includes(rawVal.packageType) ? rawVal.packageType : '';
  const assetName = typeof rawVal.assetName === 'string' ? rawVal.assetName.trim().slice(0, 160) : '';
  const larpDir = typeof rawVal.larpDir === 'string' ? rawVal.larpDir.trim() : '';
  const installedAt = typeof rawVal.installedAt === 'string' ? rawVal.installedAt : '';
  if (!tagName && !larpDir) return null;
  return { tagName, vendor, packageType, assetName, larpDir, installedAt };
}

function sanitizeConfig(rawConfig, defaultInstallDir = '', defaultLarpDir = '') {
  const defaults = getDefaultConfig(defaultInstallDir, defaultLarpDir);
  const specs = getSystemSpecs();
  const raw = rawConfig && typeof rawConfig === 'object' ? rawConfig : {};
  const rawRes = raw.resolution && typeof raw.resolution === 'object' ? raw.resolution : {};

  const width = clampNumber(rawRes.width, 640, 7680, defaults.resolution.width);
  const height = clampNumber(rawRes.height, 480, 4320, defaults.resolution.height);
  const preset = typeof rawRes.preset === 'string' && rawRes.preset.trim()
    ? rawRes.preset.trim()
    : `${width}x${height}`;

  return {
    gameName: typeof raw.gameName === 'string' && raw.gameName.trim()
      ? raw.gameName.trim().slice(0, 80)
      : defaults.gameName,
    gameSubtitle: typeof raw.gameSubtitle === 'string'
      ? raw.gameSubtitle.trim().slice(0, 120)
      : defaults.gameSubtitle,
    executablePath: typeof raw.executablePath === 'string' ? raw.executablePath.trim() : '',
    installDir: typeof raw.installDir === 'string' ? raw.installDir.trim() : defaults.installDir,
    resolution: {
      preset,
      width,
      height
    },
    displayMode: DISPLAY_MODES.includes(raw.displayMode) ? raw.displayMode : defaults.displayMode,
    ramMb: clampNumber(raw.ramMb, 512, specs.maxSelectableRamMb, defaults.ramMb),
    enginePreset: ENGINE_PRESETS.includes(raw.enginePreset) ? raw.enginePreset : defaults.enginePreset,
    passResolutionArgs: typeof raw.passResolutionArgs === 'boolean' ? raw.passResolutionArgs : defaults.passResolutionArgs,
    passRamArgs: typeof raw.passRamArgs === 'boolean' ? raw.passRamArgs : defaults.passRamArgs,
    launchArgs: typeof raw.launchArgs === 'string' ? raw.launchArgs : defaults.launchArgs,
    larpDir: typeof raw.larpDir === 'string' && raw.larpDir.trim() ? raw.larpDir.trim() : defaults.larpDir,
    larpConsole: LARP_CONSOLES.includes(raw.larpConsole) ? raw.larpConsole : defaults.larpConsole,
    larpFrameRate: LARP_FRAME_RATES.includes(String(raw.larpFrameRate)) ? String(raw.larpFrameRate) : defaults.larpFrameRate,
    larpStreamBudget: sanitizeStreamBudget(raw.larpStreamBudget),
    larpCardBudget: sanitizeOptionalPositiveInt(raw.larpCardBudget),
    larpSkipIntro: typeof raw.larpSkipIntro === 'boolean' ? raw.larpSkipIntro : defaults.larpSkipIntro,
    larpDsTriggers: typeof raw.larpDsTriggers === 'boolean' ? raw.larpDsTriggers : defaults.larpDsTriggers,
    larpTrainer: typeof raw.larpTrainer === 'boolean' ? raw.larpTrainer : defaults.larpTrainer,
    larpMfgUnlocker: typeof raw.larpMfgUnlocker === 'boolean' ? raw.larpMfgUnlocker : defaults.larpMfgUnlocker,
    larpHdr: typeof raw.larpHdr === 'boolean' ? raw.larpHdr : defaults.larpHdr,
    larpLang: LARP_LANGS.includes(raw.larpLang) ? raw.larpLang : defaults.larpLang,
    larpDisplayMode: LARP_DISPLAY_MODES.includes(raw.larpDisplayMode) ? raw.larpDisplayMode : defaults.larpDisplayMode,
    larpResolution: LARP_RESOLUTIONS.includes(raw.larpResolution) ? raw.larpResolution : defaults.larpResolution,
    larpStretch: LARP_STRETCH_MODES.includes(String(raw.larpStretch)) ? String(raw.larpStretch) : defaults.larpStretch,
    larpExposure: LARP_EXPOSURE_VALUES.includes(String(raw.larpExposure)) ? String(raw.larpExposure) : defaults.larpExposure,
    larpUpscaler: LARP_UPSCALERS.includes(raw.larpUpscaler) ? raw.larpUpscaler : defaults.larpUpscaler,
    larpUpscalerScale: LARP_UPSCALER_SCALES.includes(String(raw.larpUpscalerScale))
      ? String(raw.larpUpscalerScale)
      : defaults.larpUpscalerScale,
    larpSharpening: LARP_SHARPENINGS.includes(String(raw.larpSharpening)) ? String(raw.larpSharpening) : defaults.larpSharpening,
    larpFrameGen: LARP_FRAME_GENS.includes(String(raw.larpFrameGen)) ? String(raw.larpFrameGen) : defaults.larpFrameGen,
    larpPerfOverlay: typeof raw.larpPerfOverlay === 'boolean' ? raw.larpPerfOverlay : defaults.larpPerfOverlay,
    autoLaunchAfterLarp: typeof raw.autoLaunchAfterLarp === 'boolean' ? raw.autoLaunchAfterLarp : defaults.autoLaunchAfterLarp,
    lastInstalledLarp: sanitizeLastInstalledLarp(raw.lastInstalledLarp),
    shortcutRegisteredExe: typeof raw.shortcutRegisteredExe === 'string' ? raw.shortcutRegisteredExe.trim() : '',
    discordRpcEnabled: typeof raw.discordRpcEnabled === 'boolean' ? raw.discordRpcEnabled : defaults.discordRpcEnabled,
    discordClientId: typeof raw.discordClientId === 'string' && raw.discordClientId.replace(/\D/g, '').length >= 15
      ? raw.discordClientId.replace(/\D/g, '').slice(0, 22)
      : defaults.discordClientId,
    discordLargeImage: typeof raw.discordLargeImage === 'string' &&
      raw.discordLargeImage.trim() &&
      raw.discordLargeImage.trim() !== 'gta6' &&
      !raw.discordLargeImage.includes('thumb.wikimedia.org/wikipedia/commons/thumb/d/d6/Grand_Theft_Auto_VI_logo')
      ? raw.discordLargeImage.trim().slice(0, 512)
      : defaults.discordLargeImage,
    discordDetails: typeof raw.discordDetails === 'string' &&
      raw.discordDetails.trim() &&
      raw.discordDetails.trim() !== 'Dans le launcher'
      ? raw.discordDetails.trim().slice(0, 128)
      : defaults.discordDetails,
    discordState: typeof raw.discordState === 'string' &&
      raw.discordState.trim() &&
      raw.discordState.trim() !== 'Prépare sa partie'
      ? raw.discordState.trim().slice(0, 128)
      : defaults.discordState,
    discordButtonLabel: typeof raw.discordButtonLabel === 'string' && raw.discordButtonLabel.trim()
      ? raw.discordButtonLabel.trim().slice(0, 32)
      : defaults.discordButtonLabel,
    discordButtonUrl: typeof raw.discordButtonUrl === 'string' &&
      /^https?:\/\//i.test(raw.discordButtonUrl.trim()) &&
      raw.discordButtonUrl.trim() !== 'https://github.com/larpcity/larp/releases' &&
      raw.discordButtonUrl.trim() !== 'https://github.com/fgvur25-creator/bpag-launcher/releases'
      ? raw.discordButtonUrl.trim().slice(0, 256)
      : defaults.discordButtonUrl,
    onLaunchAction: ON_LAUNCH_ACTIONS.includes(raw.onLaunchAction) ? raw.onLaunchAction : defaults.onLaunchAction,
    totalPlaySeconds: clampNumber(raw.totalPlaySeconds, 0, Number.MAX_SAFE_INTEGER, 0),
    lastPlayedAt: typeof raw.lastPlayedAt === 'string' ? raw.lastPlayedAt : null
  };
}

function loadConfig(configFilePath, defaultInstallDir = '', defaultLarpDir = '') {
  try {
    if (!fs.existsSync(configFilePath)) {
      return getDefaultConfig(defaultInstallDir, defaultLarpDir);
    }
    const rawText = fs.readFileSync(configFilePath, 'utf8');
    const parsed = JSON.parse(rawText);
    return sanitizeConfig(parsed, defaultInstallDir, defaultLarpDir);
  } catch {
    return getDefaultConfig(defaultInstallDir, defaultLarpDir);
  }
}

function saveConfig(configFilePath, nextConfig, defaultInstallDir = '', defaultLarpDir = '') {
  const sanitized = sanitizeConfig(nextConfig, defaultInstallDir, defaultLarpDir);
  const dir = path.dirname(configFilePath);
  fs.mkdirSync(dir, { recursive: true });
  const tempPath = `${configFilePath}.tmp`;
  fs.writeFileSync(tempPath, JSON.stringify(sanitized, null, 2), 'utf8');
  fs.renameSync(tempPath, configFilePath);
  return sanitized;
}

function inspectExecutable(executablePath) {
  const trimmed = typeof executablePath === 'string' ? executablePath.trim() : '';
  if (!trimmed) {
    return {
      configured: false,
      exists: false,
      isFile: false,
      isExeExtension: false,
      valid: false,
      path: '',
      dir: '',
      fileName: '',
      sizeBytes: 0
    };
  }

  const resolved = path.resolve(trimmed);
  const fileName = path.basename(resolved);
  const dir = path.dirname(resolved);
  const isExeExtension = path.extname(resolved).toLowerCase() === '.exe';

  try {
    const stat = fs.statSync(resolved);
    const isFile = stat.isFile();
    return {
      configured: true,
      exists: true,
      isFile,
      isExeExtension,
      valid: isFile,
      path: resolved,
      dir,
      fileName,
      sizeBytes: isFile ? stat.size : 0
    };
  } catch {
    return {
      configured: true,
      exists: false,
      isFile: false,
      isExeExtension,
      valid: false,
      path: resolved,
      dir,
      fileName,
      sizeBytes: 0
    };
  }
}

function resolveCoverUrl(defaultCoverPath) {
  if (!defaultCoverPath) return '';
  try {
    const resolvedDefault = path.resolve(defaultCoverPath);
    const stat = fs.statSync(resolvedDefault);
    if (stat.isFile()) {
      return `${pathToFileURL(resolvedDefault).href}?t=${Math.floor(stat.mtimeMs)}`;
    }
  } catch {
    return '';
  }
  return '';
}

module.exports = {
  DISPLAY_MODES,
  ENGINE_PRESETS,
  ON_LAUNCH_ACTIONS,
  LARP_CONSOLES,
  LARP_FRAME_RATES,
  LARP_LANGS,
  getSystemSpecs,
  getDefaultConfig,
  sanitizeConfig,
  loadConfig,
  saveConfig,
  inspectExecutable,
  resolveCoverUrl
};
