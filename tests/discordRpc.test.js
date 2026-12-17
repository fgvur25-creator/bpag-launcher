const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');

const {
  OPCODE_HANDSHAKE,
  OPCODE_FRAME,
  OPCODE_CLOSE,
  encodeRpcFrame,
  decodeRpcFrames,
  parseLiveFpsFromLog,
  buildPresenceActivity,
  createDiscordRpcClient
} = require('../src/main/discordRpc');

test('encodeRpcFrame and decodeRpcFrames handle framing and split chunks', () => {
  const f1 = encodeRpcFrame(OPCODE_HANDSHAKE, { v: 1, client_id: '123456789012345678' });
  const f2 = encodeRpcFrame(OPCODE_FRAME, { cmd: 'SET_ACTIVITY', ok: true });
  const combined = Buffer.concat([f1, f2]);

  // Split halfway through the second frame
  const partA = combined.slice(0, f1.length + 5);
  const partB = combined.slice(f1.length + 5);

  const firstDecode = decodeRpcFrames(partA);
  assert.equal(firstDecode.frames.length, 1);
  assert.equal(firstDecode.frames[0].opcode, OPCODE_HANDSHAKE);
  assert.equal(firstDecode.frames[0].payload.client_id, '123456789012345678');

  const secondDecode = decodeRpcFrames(Buffer.concat([firstDecode.remaining, partB]));
  assert.equal(secondDecode.frames.length, 1);
  assert.equal(secondDecode.frames[0].opcode, OPCODE_FRAME);
  assert.equal(secondDecode.frames[0].payload.cmd, 'SET_ACTIVITY');
  assert.equal(secondDecode.remaining.length, 0);
});

test('buildPresenceActivity sets exact GTA VI launcher presence with BPAG Launcher button', () => {
  const act = buildPresenceActivity({}, 1700000000);
  assert.equal(act.name, 'GTA VI');
  assert.equal(act.details, 'In the launcher');
  assert.equal(act.state, 'Getting ready to play');
  assert.equal(act.timestamps.start, 1700000000);
  assert.match(act.assets.large_image, /^https:\/\/cdn\.discordapp\.com\/app-icons\/1445160676522856458\//);
  assert.equal(act.assets.large_text, 'GTA VI');
  assert.equal(act.buttons[0].label, 'BPAG Launcher');
  assert.equal(act.buttons[0].url, 'https://github.com/fgvur25-creator/bpag-launcher');
});

test('createDiscordRpcClient handshakes and sends SET_ACTIVITY on READY', async () => {
  const sentFrames = [];
  let latestStatus = null;

  class MockSocket extends EventEmitter {
    constructor() {
      super();
      this.destroyed = false;
    }
    write(buf) {
      const { frames } = decodeRpcFrames(buf);
      for (const f of frames) sentFrames.push(f);
      if (frames[0]?.opcode === OPCODE_HANDSHAKE) {
        queueMicrotask(() => {
          this.emit('data', encodeRpcFrame(OPCODE_FRAME, { cmd: 'DISPATCH', evt: 'READY' }));
        });
      }
    }
    destroy() {
      this.destroyed = true;
      this.emit('close');
    }
  }

  const client = createDiscordRpcClient({
    onStatusChange: (s) => { latestStatus = s; },
    pipeFactory: () => {
      const sock = new MockSocket();
      queueMicrotask(() => sock.emit('connect'));
      return sock;
    }
  });

  client.configure({
    discordRpcEnabled: true,
    discordClientId: '123456789012345678',
    discordLargeImage: 'gta6'
  });

  await new Promise((r) => setTimeout(r, 40));

  assert.equal(latestStatus.status, 'connected');
  assert.equal(sentFrames[0].opcode, OPCODE_HANDSHAKE);
  assert.equal(sentFrames[0].payload.client_id, '123456789012345678');
  assert.equal(sentFrames[1].opcode, OPCODE_FRAME);
  assert.equal(sentFrames[1].payload.cmd, 'SET_ACTIVITY');
  assert.equal(sentFrames[1].payload.args.activity.name, 'GTA VI');
  assert.equal(sentFrames[1].payload.args.activity.details, 'In the launcher');
  assert.equal(sentFrames[1].payload.args.activity.state, 'Getting ready to play');
  assert.equal(sentFrames[1].payload.args.activity.buttons[0].label, 'BPAG Launcher');

  // Switch to playing state -> shows Playing GTA VI + Starting Cap FPS
  client.setPlayingState({
    playing: true,
    fps: null,
    targetFps: '60',
    consoleMode: 'series-s',
    startedAt: 1700001000000
  });
  const playingAct = sentFrames[sentFrames.length - 1].payload.args.activity;
  assert.equal(playingAct.details, 'Playing GTA VI');
  assert.equal(playingAct.state, 'Starting (Cap 60 FPS) • Series S');
  assert.equal(playingAct.timestamps.start, 1700001000);

  // Live FPS parsed from VODKA log updates Discord presence immediately on first reading
  const parsed = parseLiveFpsFromLog('2026-12-17T12:00:00Z INFO larp_gpu::host: 58.6 fps, 17.1 ms/frame (4.2 ms preparing)');
  assert.equal(parsed, 59);
  client.setPlayingState({
    playing: true,
    fps: parsed,
    targetFps: '60',
    consoleMode: 'series-s',
    startedAt: 1700001000000
  });
  const liveFpsAct = sentFrames[sentFrames.length - 1].payload.args.activity;
  assert.equal(liveFpsAct.details, 'Playing GTA VI');
  assert.equal(liveFpsAct.state, '59 FPS • Series S');

  // Exit game -> reverts back to In the launcher
  client.setPlayingState({ playing: false });
  const backAct = sentFrames[sentFrames.length - 1].payload.args.activity;
  assert.equal(backAct.details, 'In the launcher');
  assert.equal(backAct.state, 'Getting ready to play');

  client.stop();
  assert.equal(sentFrames.some((f) => f.opcode === OPCODE_CLOSE), true);
});
