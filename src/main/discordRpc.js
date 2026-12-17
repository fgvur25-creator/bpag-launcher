const net = require('net');
const crypto = require('crypto');

const OPCODE_HANDSHAKE = 0;
const OPCODE_FRAME = 1;
const OPCODE_CLOSE = 2;
const RECONNECT_MS = 15000;
const FPS_UPDATE_MIN_INTERVAL_MS = 5000;
const DEFAULT_DISCORD_CLIENT_ID = '1445160676522856458';
const DEFAULT_DISCORD_LARGE_IMAGE = 'https://cdn.discordapp.com/app-icons/1445160676522856458/251322eb2a778edc62ecce8d791e3701.png?size=512';

function parseLiveFpsFromLog(text) {
  if (!text || typeof text !== 'string') return null;
  // Matches VODKA / Larp host.rs log lines: "59.8 fps, 16.7 ms/frame ..." or "| larp 60 fps 16.7 ms/frame"
  const match = text.match(/(\d+(?:\.\d+)?)\s*fps,\s*\d+(?:\.\d+)?\s*ms\/frame/i)
    || text.match(/\|\s*larp\s+(\d+(?:\.\d+)?)\s*fps\b/i);
  if (!match?.[1]) return null;
  const val = Number(match[1]);
  if (!Number.isFinite(val) || val < 0 || val > 999) return null;
  return Math.round(val);
}

function encodeRpcFrame(opcode, payloadObj) {
  const jsonBuf = Buffer.from(JSON.stringify(payloadObj), 'utf8');
  const header = Buffer.allocUnsafe(8);
  header.writeUInt32LE(opcode, 0);
  header.writeUInt32LE(jsonBuf.length, 4);
  return Buffer.concat([header, jsonBuf]);
}

function decodeRpcFrames(buffer) {
  const frames = [];
  let offset = 0;

  while (buffer.length - offset >= 8) {
    const opcode = buffer.readUInt32LE(offset);
    const length = buffer.readUInt32LE(offset + 4);
    if (length < 0 || length > 1024 * 1024) {
      return { frames, remaining: Buffer.alloc(0) };
    }
    if (buffer.length - offset - 8 < length) {
      break;
    }
    const payloadRaw = buffer.slice(offset + 8, offset + 8 + length).toString('utf8');
    let payload = null;
    try {
      payload = JSON.parse(payloadRaw);
    } catch {
      payload = null;
    }
    frames.push({ opcode, payload });
    offset += 8 + length;
  }

  return {
    frames,
    remaining: offset > 0 ? buffer.slice(offset) : buffer
  };
}

function buildPresenceActivity(config = {}, startEpochSec = Math.floor(Date.now() / 1000), playingState = null) {
  const isPlaying = Boolean(playingState?.playing);
  let details = (config.discordDetails || 'In the launcher').trim();
  let state = (config.discordState || 'Getting ready to play').trim();
  let effectiveStart = Number(startEpochSec) || Math.floor(Date.now() / 1000);

  if (isPlaying) {
    const consoleLabel = playingState.consoleMode === 'series-x' ? 'Series X' : 'Series S';
    const hasLiveFps = typeof playingState.fps === 'number' && Number.isFinite(playingState.fps) && playingState.fps >= 0;
    const capFps = playingState.targetFps ? String(playingState.targetFps).trim() : '';
    details = 'Playing GTA VI';
    state = hasLiveFps
      ? `${Math.round(playingState.fps)} FPS • ${consoleLabel}`
      : (capFps ? `Starting (Cap ${capFps} FPS) • ${consoleLabel}` : `In-Game • ${consoleLabel}`);
    if (playingState.startedAt) {
      effectiveStart = Math.floor(Number(playingState.startedAt) / 1000) || effectiveStart;
    }
  }

  const largeImage = (config.discordLargeImage || DEFAULT_DISCORD_LARGE_IMAGE).trim();
  const buttonLabel = (config.discordButtonLabel || 'BPAG Launcher').trim().slice(0, 32);
  const buttonUrl = /^https?:\/\//i.test(config.discordButtonUrl || '')
    ? config.discordButtonUrl.trim()
    : 'https://github.com/fgvur25-creator/bpag-launcher';

  const activity = {
    name: 'GTA VI',
    details,
    state,
    timestamps: {
      start: effectiveStart
    },
    assets: {
      large_image: largeImage,
      large_text: 'GTA VI'
    },
    instance: false
  };

  if (buttonLabel && buttonUrl) {
    activity.buttons = [
      {
        label: buttonLabel,
        url: buttonUrl
      }
    ];
  }

  return activity;
}

function connectFirstDiscordPipe(maxIndex = 9, pipeFactory = null) {
  const openSocket = pipeFactory || ((pipePath) => net.createConnection(pipePath));

  return new Promise((resolve, reject) => {
    let idx = 0;

    const tryNext = () => {
      if (idx > maxIndex) {
        reject(new Error('ไม่พบ Discord Desktop ที่เปิดอยู่บนเครื่อง'));
        return;
      }
      const pipePath = process.platform === 'win32'
        ? `\\\\.\\pipe\\discord-ipc-${idx}`
        : `${process.env.XDG_RUNTIME_DIR || '/tmp'}/discord-ipc-${idx}`;
      idx += 1;

      const socket = openSocket(pipePath);
      const onError = () => {
        socket.removeListener('connect', onConnect);
        socket.destroy();
        tryNext();
      };
      const onConnect = () => {
        socket.removeListener('error', onError);
        resolve({ socket, pipePath });
      };

      socket.once('error', onError);
      socket.once('connect', onConnect);
    };

    tryNext();
  });
}

function createDiscordRpcClient({ onStatusChange = null, onLog = null, pipeFactory = null, fpsMinIntervalMs = FPS_UPDATE_MIN_INTERVAL_MS } = {}) {
  const sessionStartSec = Math.floor(Date.now() / 1000);
  let currentCfg = {
    enabled: true,
    clientId: DEFAULT_DISCORD_CLIENT_ID,
    largeImage: DEFAULT_DISCORD_LARGE_IMAGE,
    details: 'In the launcher',
    state: 'Getting ready to play',
    buttonLabel: 'BPAG Launcher',
    buttonUrl: 'https://github.com/fgvur25-creator/bpag-launcher'
  };
  let playingState = {
    playing: false,
    fps: null,
    targetFps: '60',
    consoleMode: 'series-s',
    startedAt: null
  };
  let lastFpsSentAt = 0;
  let lastSentFps = null;
  let socket = null;
  let rxBuffer = Buffer.alloc(0);
  let reconnectTimer = null;
  let ready = false;
  let disposed = false;
  let statusState = { status: 'disabled', message: 'ปิดใช้งาน' };

  const setStatus = (status, message) => {
    statusState = { status, message };
    onStatusChange?.(statusState);
  };

  const clearReconnect = () => {
    if (reconnectTimer) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
  };

  const closeSocket = () => {
    ready = false;
    rxBuffer = Buffer.alloc(0);
    if (socket) {
      try {
        socket.write(encodeRpcFrame(OPCODE_CLOSE, { v: 1, client_id: currentCfg.clientId }));
      } catch {
        // Ignore socket write errors during teardown
      }
      socket.destroy();
      socket = null;
    }
  };

  const sendActivity = () => {
    if (!socket || !ready || socket.destroyed) return;
    const activity = buildPresenceActivity({
      discordDetails: currentCfg.details,
      discordState: currentCfg.state,
      discordLargeImage: currentCfg.largeImage,
      discordButtonLabel: currentCfg.buttonLabel,
      discordButtonUrl: currentCfg.buttonUrl
    }, sessionStartSec, playingState);

    socket.write(encodeRpcFrame(OPCODE_FRAME, {
      cmd: 'SET_ACTIVITY',
      args: {
        pid: process.pid,
        activity
      },
      nonce: crypto.randomUUID()
    }));
  };

  const scheduleReconnect = () => {
    clearReconnect();
    if (disposed || !currentCfg.enabled || !currentCfg.clientId) return;
    reconnectTimer = setTimeout(() => {
      connect();
    }, RECONNECT_MS);
  };

  const connect = async () => {
    clearReconnect();
    if (disposed) return;

    if (!currentCfg.enabled) {
      closeSocket();
      setStatus('disabled', 'ปิดใช้งาน');
      return;
    }

    if (!/^\d{15,22}$/.test(currentCfg.clientId)) {
      closeSocket();
      setStatus('waiting_client_id', 'รอใส่ Discord Client ID');
      return;
    }

    if (socket && !socket.destroyed && ready) {
      sendActivity();
      return;
    }

    closeSocket();
    setStatus('connecting', 'กำลังเชื่อมต่อ Discord...');

    try {
      const conn = await connectFirstDiscordPipe(9, pipeFactory);
      if (disposed || !currentCfg.enabled) {
        conn.socket.destroy();
        return;
      }

      socket = conn.socket;
      socket.on('data', (chunk) => {
        rxBuffer = Buffer.concat([rxBuffer, chunk]);
        const decoded = decodeRpcFrames(rxBuffer);
        rxBuffer = decoded.remaining;

        for (const frame of decoded.frames) {
          const payload = frame.payload;
          if (!payload) continue;
          if (payload.evt === 'ERROR') {
            const errMsg = payload.data?.message || 'Discord RPC Error';
            onLog?.('warn', `Discord RPC: ${errMsg}`);
            setStatus('error', errMsg);
            closeSocket();
            return;
          }
          if (payload.cmd === 'DISPATCH' && payload.evt === 'READY') {
            ready = true;
            setStatus('connected', 'เชื่อมต่อ Discord แล้ว');
            sendActivity();
          }
        }
      });

      socket.on('error', () => {
        // Handled on close
      });

      socket.on('close', () => {
        const wasConnected = ready;
        socket = null;
        ready = false;
        if (!disposed && currentCfg.enabled && /^\d{15,22}$/.test(currentCfg.clientId)) {
          if (wasConnected) {
            setStatus('disconnected', 'หลุดการเชื่อมต่อ Discord — กำลังเชื่อมใหม่');
          } else if (statusState.status !== 'error') {
            setStatus('disconnected', 'ยังไม่พบ Discord Desktop');
          }
          scheduleReconnect();
        }
      });

      socket.write(encodeRpcFrame(OPCODE_HANDSHAKE, {
        v: 1,
        client_id: currentCfg.clientId
      }));
    } catch {
      setStatus('disconnected', 'ไม่พบ Discord ที่เปิดอยู่');
      scheduleReconnect();
    }
  };

  return {
    configure(nextConfig = {}) {
      const prevClientId = currentCfg.clientId;
      const cleanedId = String(nextConfig.discordClientId || '').replace(/\D/g, '').trim();
      const nextClientId = cleanedId.length >= 15 ? cleanedId : DEFAULT_DISCORD_CLIENT_ID;
      const enabled = nextConfig.discordRpcEnabled !== false;
      const rawImg = String(nextConfig.discordLargeImage || '').trim();
      const nextLargeImage = rawImg && rawImg !== 'gta6' ? rawImg : DEFAULT_DISCORD_LARGE_IMAGE;

      currentCfg = {
        enabled,
        clientId: nextClientId,
        largeImage: nextLargeImage,
        details: String(nextConfig.discordDetails || 'In the launcher').trim(),
        state: String(nextConfig.discordState || 'Getting ready to play').trim(),
        buttonLabel: String(nextConfig.discordButtonLabel || 'BPAG Launcher').trim(),
        buttonUrl: String(nextConfig.discordButtonUrl || 'https://github.com/fgvur25-creator/bpag-launcher').trim()
      };

      if (!enabled) {
        clearReconnect();
        closeSocket();
        setStatus('disabled', 'ปิดใช้งาน');
        return statusState;
      }

      if (prevClientId !== nextClientId && socket) {
        closeSocket();
      }

      if (socket && ready) {
        sendActivity();
      } else {
        connect();
      }
      return statusState;
    },

    setPlayingState(nextState = {}) {
      const wasPlaying = playingState.playing;
      const nextPlaying = Boolean(nextState.playing);
      const nextFps = typeof nextState.fps === 'number' && Number.isFinite(nextState.fps)
        ? Math.round(nextState.fps)
        : (nextState.fps === null ? null : playingState.fps);

      playingState = {
        playing: nextPlaying,
        fps: nextPlaying ? nextFps : null,
        targetFps: nextState.targetFps ?? playingState.targetFps,
        consoleMode: nextState.consoleMode ?? playingState.consoleMode,
        startedAt: nextPlaying ? (nextState.startedAt ?? playingState.startedAt ?? Date.now()) : null
      };

      if (!currentCfg.enabled || !socket || !ready || socket.destroyed) {
        return;
      }

      const modeChanged = wasPlaying !== nextPlaying;
      if (modeChanged) {
        lastSentFps = playingState.fps;
        lastFpsSentAt = Date.now();
        sendActivity();
        return;
      }

      if (nextPlaying && nextFps !== null) {
        const now = Date.now();
        const isFirstFps = lastSentFps === null;
        const fpsChanged = nextFps !== lastSentFps;
        if (isFirstFps || (fpsChanged && now - lastFpsSentAt >= fpsMinIntervalMs)) {
          lastSentFps = nextFps;
          lastFpsSentAt = now;
          sendActivity();
        }
      }
    },

    getStatus() {
      return statusState;
    },

    stop() {
      disposed = true;
      clearReconnect();
      closeSocket();
    }
  };
}

module.exports = {
  OPCODE_HANDSHAKE,
  OPCODE_FRAME,
  OPCODE_CLOSE,
  encodeRpcFrame,
  decodeRpcFrames,
  parseLiveFpsFromLog,
  buildPresenceActivity,
  createDiscordRpcClient
};
