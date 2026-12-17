const fs = require('fs');
const path = require('path');
const { normalizeLarpDir, resolveRuntimeExe } = require('./larpManager');

/**
 * Splits a command-line argument string into tokens while respecting
 * single quotes, double quotes, and backslash-escaped quotes.
 */
function parseLaunchArgs(input) {
  if (typeof input !== 'string' || !input.trim()) {
    return [];
  }

  const tokens = [];
  let current = '';
  let quoteChar = null;
  let hasToken = false;

  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i];

    if (quoteChar) {
      if (ch === '\\' && input[i + 1] === quoteChar) {
        current += quoteChar;
        i += 1;
        hasToken = true;
      } else if (ch === quoteChar) {
        quoteChar = null;
      } else {
        current += ch;
        hasToken = true;
      }
      continue;
    }

    if (ch === '"' || ch === "'") {
      quoteChar = ch;
      hasToken = true;
      continue;
    }

    if (/\s/.test(ch)) {
      if (hasToken) {
        tokens.push(current);
        current = '';
        hasToken = false;
      }
      continue;
    }

    current += ch;
    hasToken = true;
  }

  if (hasToken) {
    tokens.push(current);
  }

  return tokens;
}

function buildResolutionArgs(preset, resolution, displayMode) {
  const width = Number(resolution?.width) || 1920;
  const height = Number(resolution?.height) || 1080;
  const mode = displayMode || 'borderless';

  switch (preset) {
    case 'unity': {
      const args = [
        '-screen-width', String(width),
        '-screen-height', String(height),
        '-screen-fullscreen', mode === 'fullscreen' ? '1' : '0'
      ];
      if (mode === 'borderless') {
        args.push('-popupwindow');
      }
      return args;
    }
    case 'unreal': {
      const args = [`-ResX=${width}`, `-ResY=${height}`];
      if (mode === 'fullscreen') {
        args.push('-FULLSCREEN');
      } else if (mode === 'borderless') {
        args.push('-WINDOWED', '-Borderless');
      } else {
        args.push('-WINDOWED');
      }
      return args;
    }
    case 'godot':
      return [
        '--resolution', `${width}x${height}`,
        mode === 'fullscreen' ? '--fullscreen' : '--windowed'
      ];
    case 'java': {
      const args = ['--width', String(width), '--height', String(height)];
      if (mode === 'fullscreen') {
        args.push('--fullscreen');
      }
      return args;
    }
    case 'generic':
      return [
        `--width=${width}`,
        `--height=${height}`,
        `--display-mode=${mode}`
      ];
    case 'custom-only':
    default:
      return [];
  }
}

function buildRamArgs(preset, ramMb) {
  const clampedRam = Math.max(512, Math.round(Number(ramMb) || 2048));

  switch (preset) {
    case 'java': {
      const xms = Math.min(clampedRam, Math.max(512, Math.floor(clampedRam / 2)));
      return [`-Xmx${clampedRam}M`, `-Xms${xms}M`];
    }
    case 'generic':
    case 'unity':
    case 'unreal':
    case 'godot':
      return [`--max-memory=${clampedRam}`];
    case 'custom-only':
    default:
      return [];
  }
}

function quoteForDisplay(token) {
  if (!token) return '""';
  if (/[\s"]/.test(token)) {
    return `"${token.replace(/"/g, '\\"')}"`;
  }
  return token;
}

function formatCommandPreview(executablePath, args) {
  const exe = executablePath ? quoteForDisplay(executablePath) : '"<เลือกไฟล์เกม .exe>"';
  if (!args || args.length === 0) {
    return exe;
  }
  return `${exe} ${args.map(quoteForDisplay).join(' ')}`;
}

function buildLarpLaunchSpec(config, options = {}) {
  const skipFsCheck = Boolean(options.skipFsCheck);
  const errors = [];

  const larpDirRaw = typeof config?.larpDir === 'string' ? config.larpDir.trim() : '';
  const larpDir = larpDirRaw ? normalizeLarpDir(larpDirRaw) : '';
  const runtime = larpDir ? resolveRuntimeExe(larpDir) : { exePath: '', exeName: 'vodka.exe', runtimeKind: 'vodka', exists: false };
  const larpExePath = runtime.exePath;
  const isVodka = runtime.runtimeKind === 'vodka';

  if (!larpDir) {
    errors.push('ยังไม่ได้ระบุตำแหน่งโฟลเดอร์ VODKA / Larp (bin\\vodka.exe)');
  } else if (!skipFsCheck && !runtime.exists) {
    errors.push(`ไม่พบไฟล์ bin\\vodka.exe หรือ bin\\larp.exe ใน ${larpDir}`);
  }

  const gameExeRaw = typeof config?.executablePath === 'string' ? config.executablePath.trim() : '';
  const gameExePath = gameExeRaw ? path.resolve(gameExeRaw) : '';

  if (!gameExeRaw) {
    errors.push('ยังไม่ได้ระบุตำแหน่งไฟล์เกม (game_scarlett_master.exe)');
  } else if (!skipFsCheck) {
    try {
      if (!fs.statSync(gameExePath).isFile()) {
        errors.push('ไม่พบไฟล์เกมตามตำแหน่งที่ระบุ');
      }
    } catch {
      errors.push('ไม่พบไฟล์เกมตามตำแหน่งที่ระบุ');
    }
  }

  const args = ['run', gameExePath || '<game_scarlett_master.exe>', '--execute'];

  if (!isVodka && config?.larpLang && config.larpLang !== 'auto') {
    args.push('--lang', String(config.larpLang));
  }
  if (config?.larpConsole !== 'series-x') {
    args.push('--console', 'series-s');
  }
  if (config?.larpStreamBudget && config.larpStreamBudget !== 'default') {
    args.push('--stream-budget', String(config.larpStreamBudget));
  }
  if (config?.larpCardBudget) {
    args.push('--card-budget', String(config.larpCardBudget));
  }

  const titleArgs = [];
  if (config?.larpSkipIntro !== false) {
    titleArgs.push('-skipToIIS');
  }
  titleArgs.push(...parseLaunchArgs(config?.launchArgs || ''));
  if (titleArgs.length > 0) {
    args.push('--', ...titleArgs);
  }

  const binDir = larpDir ? path.join(larpDir, 'bin') : '';
  const dataDir = typeof config?.larpDataDir === 'string' && config.larpDataDir.trim()
    ? path.resolve(config.larpDataDir.trim())
    : (larpDir ? path.join(larpDir, 'data') : '');
  const env = isVodka
    ? {
        LARP_LOG: 'info',
        LARP_CACHE_DIR: larpDir ? path.join(larpDir, 'cache') : '',
        LARP_DATA_DIR: dataDir,
        LARP_FRAME_RATE: String(config?.larpFrameRate || '60'),
        LARP_DLSS_PATH: binDir ? path.join(binDir, 'dlss') : '',
        LARP_FSR_PATH: binDir ? path.join(binDir, 'fsr') : '',
        LARP_RT: 'hardware',
        LARP_SUBRENDER_WORKERS: (config?.vodkaSubrenderWorkers && config.vodkaSubrenderWorkers !== 'auto')
          ? String(config.vodkaSubrenderWorkers)
          : '8',
        LARP_LAZY_PIPELINES: config?.vodkaLazyPipelines ? '1' : '0',
        LARP_PERF_OVERLAY: config?.larpPerfOverlay ? '1' : '0',
        LARP_ULTRAWIDE: config?.vodkaUltrawide ? '1' : '0'
      }
    : {
        LARP_CACHE_DIR: larpDir ? path.join(larpDir, 'cache') : '',
        LARP_DATA_DIR: dataDir,
        LARP_FRAME_RATE: String(config?.larpFrameRate || '60'),
        LARP_DLSS_PATH: binDir ? path.join(binDir, 'dlss') : '',
        LARP_FSR_PATH: binDir ? path.join(binDir, 'fsr') : '',
        LARP_DS_TRIGGERS: config?.larpDsTriggers !== false ? '1' : '0',
        LARP_PROMPTS: 'auto',
        LARP_TRAINER: config?.larpTrainer !== false ? '1' : '0'
      };

  if (isVodka && binDir) {
    const shaderReplaceDir = path.join(binDir, 'shader-replace');
    const xessDir = path.join(binDir, 'xess');
    const streamlineDir = path.join(binDir, 'streamline');
    const dlssInt8Dir = path.join(binDir, 'dlss-int8');
    const bindingsIni = path.join(binDir, 'bindings.ini');
    if (skipFsCheck || fs.existsSync(shaderReplaceDir)) env.LARP_SHADER_REPLACE = shaderReplaceDir;
    if (fs.existsSync(xessDir)) env.LARP_XESS_PATH = xessDir;
    if (fs.existsSync(streamlineDir)) env.LARP_STREAMLINE_DIR = streamlineDir;
    if (fs.existsSync(dlssInt8Dir)) env.LARP_DLSS_INT8_DIR = dlssInt8Dir;
    if (fs.existsSync(bindingsIni)) env.LARP_MNK_BINDINGS = bindingsIni;
  }

  if (gameExePath) {
    env.LARP_GAME_DIR = path.dirname(gameExePath);
  }
  if (config?.larpHdr) {
    env.LARP_HDR = '1';
  }
  if (config?.larpDisplayMode && config.larpDisplayMode !== 'auto') {
    env.LARP_DISPLAY_MODE = String(config.larpDisplayMode);
  }
  if (config?.larpResolution && config.larpResolution !== 'auto') {
    env.LARP_RESOLUTION = String(config.larpResolution);
  }
  if (config?.larpUpscaler && config.larpUpscaler !== 'auto') {
    env.LARP_UPSCALER = String(config.larpUpscaler);
  }
  if (config?.larpUpscalerScale && config.larpUpscalerScale !== 'auto') {
    env.LARP_UPSCALER_SCALE = String(config.larpUpscalerScale);
  }
  if (config?.larpSharpening && config.larpSharpening !== 'auto') {
    env.LARP_SHARPENING = String(config.larpSharpening);
  }
  if (config?.larpFrameGen && config.larpFrameGen !== 'auto') {
    env.LARP_FRAME_GENERATION = String(config.larpFrameGen);
  }

  if (isVodka) {
    if (config?.vodkaFrameGenerator && config.vodkaFrameGenerator !== 'auto') {
      env.LARP_FRAME_GENERATOR = String(config.vodkaFrameGenerator);
    }
    if (config?.vodkaDlssPreset && config.vodkaDlssPreset !== 'auto') {
      env.LARP_DLSS_PRESET = String(config.vodkaDlssPreset);
    }
    if (config?.vodkaReflex && config.vodkaReflex !== 'auto') {
      env.LARP_REFLEX = String(config.vodkaReflex);
    }
    if (config?.vodkaRayReconstruction && config.vodkaRayReconstruction !== 'auto') {
      env.LARP_RR = String(config.vodkaRayReconstruction);
    }
    if (config?.vodkaFrameWarpReach && config.vodkaFrameWarpReach !== 'auto') {
      env.LARP_FRAME_WARP_MAX_DEG = String(config.vodkaFrameWarpReach);
    }
    if (config?.vodkaTextureDetail && config.vodkaTextureDetail !== 'auto') {
      env.LARP_TEXTURE_DETAIL = String(config.vodkaTextureDetail);
    }
    if (config?.vodkaDrawScale && config.vodkaDrawScale !== 'auto') {
      env.LARP_DRAW_SCALE = String(config.vodkaDrawScale);
    }
    if (config?.vodkaCrowdDensity && config.vodkaCrowdDensity !== 'auto') {
      env.LARP_CROWD_DENSITY = String(config.vodkaCrowdDensity);
    }
    if (config?.vodkaTrafficDensity && config.vodkaTrafficDensity !== 'auto') {
      env.LARP_TRAFFIC_DENSITY = String(config.vodkaTrafficDensity);
    }
    if (config?.vodkaMipBias && config.vodkaMipBias !== 'auto') {
      env.LARP_MIP_BIAS = String(config.vodkaMipBias);
    }
    if (config?.vodkaAllowTearing === false) {
      env.LARP_NO_TEARING = '1';
    }
    if (config?.vodkaVsync) {
      env.LARP_VSYNC = '1';
    }
    if (config?.vodkaWeatherFix) {
      env.LARP_WEATHER_FIX = '1';
    }
    if (config?.vodkaDisableDof) {
      env.LARP_DEPTH_OF_FIELD = 'off';
    }
    if (config?.vodkaUnlockPacks) {
      env.LARP_OWNED = '9PN4LLBR8RCH,9PLVSSH8849X';
    }
    if (config?.larpDsTriggers === false) {
      env.LARP_DS_TRIGGERS = '0';
    }
    if (config?.vodkaDsHaptics === false) {
      env.LARP_DS_HAPTICS = '0';
    }
    if (config?.vodkaDsTriggerStrength && ['strong', 'medium', 'weak', 'off'].includes(config.vodkaDsTriggerStrength)) {
      env.LARP_DS_TRIGGER_STRENGTH = config.vodkaDsTriggerStrength;
    }
    if (config?.vodkaDsLightbar && config.vodkaDsLightbar !== 'dynamic') {
      env.LARP_DS_LIGHTBAR = config.vodkaDsLightbar;
    }
  } else {
    if (config?.larpMfgUnlocker) {
      env.LARP_MFG_UNLOCKER = '1';
    }
    if (config?.larpStretch && config.larpStretch !== 'auto') {
      env.LARP_STRETCH = String(config.larpStretch);
    }
    if (config?.larpExposure && config.larpExposure !== 'auto') {
      env.LARP_EXPOSURE = String(config.larpExposure);
    }
    if (config?.larpPerfOverlay) {
      env.LARP_PERF_OVERLAY = '1';
    }
  }

  return {
    valid: errors.length === 0,
    mode: 'larp',
    errors,
    executablePath: larpExePath,
    gameTargetPath: gameExePath,
    cwd: larpDir,
    args,
    env,
    stripEnvPrefixes: ['LARP_'],
    preview: formatCommandPreview(larpExePath || '<Larp\\bin\\larp.exe>', args)
  };
}

function buildLaunchSpec(config, options = {}) {
  const preset = config?.enginePreset || 'generic';
  if (preset === 'larp') {
    return buildLarpLaunchSpec(config, options);
  }

  const skipFsCheck = Boolean(options.skipFsCheck);
  const exeRaw = typeof config?.executablePath === 'string' ? config.executablePath.trim() : '';
  const errors = [];

  if (!exeRaw) {
    errors.push('ยังไม่ได้ระบุตำแหน่งไฟล์เกม (.exe)');
  }

  const executablePath = exeRaw ? path.resolve(exeRaw) : '';
  if (!skipFsCheck && executablePath) {
    try {
      const stat = fs.statSync(executablePath);
      if (!stat.isFile()) {
        errors.push('ตำแหน่งที่ระบุไม่ใช่ไฟล์');
      }
    } catch {
      errors.push('ไม่พบไฟล์เกมตามตำแหน่งที่ระบุ');
    }
  }

  const installDirRaw = typeof config?.installDir === 'string' ? config.installDir.trim() : '';
  let cwd = installDirRaw ? path.resolve(installDirRaw) : (executablePath ? path.dirname(executablePath) : '');

  if (!skipFsCheck && cwd) {
    try {
      if (!fs.statSync(cwd).isDirectory()) {
        cwd = executablePath ? path.dirname(executablePath) : '';
      }
    } catch {
      cwd = executablePath ? path.dirname(executablePath) : '';
    }
  }

  const args = [];

  if (config?.passResolutionArgs !== false) {
    args.push(...buildResolutionArgs(preset, config?.resolution, config?.displayMode));
  }

  if (config?.passRamArgs !== false) {
    args.push(...buildRamArgs(preset, config?.ramMb));
  }

  args.push(...parseLaunchArgs(config?.launchArgs || ''));

  const env = {
    LAUNCHER_GAME_NAME: config?.gameName || 'CustomGame',
    LAUNCHER_GAME_VERSION: config?.installedVersion || '0.0.0',
    LAUNCHER_RES_WIDTH: String(Number(config?.resolution?.width) || 1920),
    LAUNCHER_RES_HEIGHT: String(Number(config?.resolution?.height) || 1080),
    LAUNCHER_DISPLAY_MODE: config?.displayMode || 'borderless',
    LAUNCHER_MAX_RAM_MB: String(Math.max(512, Math.round(Number(config?.ramMb) || 2048)))
  };

  return {
    valid: errors.length === 0,
    mode: 'direct',
    errors,
    executablePath,
    gameTargetPath: executablePath,
    cwd,
    args,
    env,
    stripEnvPrefixes: [],
    preview: formatCommandPreview(executablePath, args)
  };
}

module.exports = {
  parseLaunchArgs,
  buildResolutionArgs,
  buildRamArgs,
  formatCommandPreview,
  buildLaunchSpec
};
