const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const {
  TITLE_ID,
  inspectTitleSaveDir,
  preparePersistentSaves,
  syncSavesAfterExit
} = require('../src/main/saveManager');
const { buildLaunchSpec } = require('../src/main/launchBuilder');
const { importFromOldLarpFolder } = require('../src/main/larpManager');

test('preparePersistentSaves migrates legacy saves+storage, creates backup, and preserves saves across new Larp folders', () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bpag-saves-'));
  const localAppData = path.join(tempDir, 'LocalAppData');
  const vaultDataDir = path.join(tempDir, 'UserData', 'game-saves');
  const backupDir = path.join(tempDir, 'UserData', 'game-saves-backup');
  const larpDir1 = path.join(tempDir, 'LauncherV1', 'resources', 'Larp');
  const larpDir2 = path.join(tempDir, 'LauncherV2', 'resources', 'Larp');

  // Legacy saves sitting in Darner root
  const legacyTitle = path.join(localAppData, 'darner', 'data', TITLE_ID);
  fs.mkdirSync(path.join(legacyTitle, 'saves', '0009000000000001'), { recursive: true });
  fs.mkdirSync(path.join(legacyTitle, 'storage'), { recursive: true });
  fs.writeFileSync(path.join(legacyTitle, 'saves', '0009000000000001', 'slot0.sav'), 'SAVE_V1');
  fs.writeFileSync(path.join(legacyTitle, 'storage', 'profile.bin'), 'STOR_V1');

  fs.mkdirSync(path.join(larpDir1, 'bin'), { recursive: true });
  fs.writeFileSync(path.join(larpDir1, 'bin', 'larp.exe'), 'MZ');
  fs.mkdirSync(path.join(larpDir2, 'bin'), { recursive: true });
  fs.writeFileSync(path.join(larpDir2, 'bin', 'larp.exe'), 'MZ');

  try {
    const prep1 = preparePersistentSaves({
      vaultDataDir,
      larpDir: larpDir1,
      backupDir,
      localAppData
    });

    assert.equal(prep1.writable, true);
    assert.equal(prep1.activeDataDir, vaultDataDir);
    assert.equal(prep1.savesFileCount, 1);
    assert.equal(prep1.storageFileCount, 1);
    assert.equal(prep1.backedUp, true);
    assert.equal(
      fs.readFileSync(path.join(vaultDataDir, TITLE_ID, 'saves', '0009000000000001', 'slot0.sav'), 'utf8'),
      'SAVE_V1'
    );
    assert.equal(
      fs.readFileSync(path.join(backupDir, 'latest', TITLE_ID, 'saves', '0009000000000001', 'slot0.sav'), 'utf8'),
      'SAVE_V1'
    );
    assert.equal(
      fs.readFileSync(path.join(larpDir1, 'data', TITLE_ID, 'storage', 'profile.bin'), 'utf8'),
      'STOR_V1'
    );

    // Simulate closing game after writing a new save in vault
    fs.writeFileSync(path.join(vaultDataDir, TITLE_ID, 'saves', '0009000000000001', 'autosave.sav'), 'AUTO_NEW');
    const playLogPath = path.join(larpDir1, 'logs', 'play.log');
    fs.mkdirSync(path.dirname(playLogPath), { recursive: true });
    fs.writeFileSync(playLogPath, 'game save: failed (os error 5)\nnormal exit\n', 'utf8');

    const exitSync = syncSavesAfterExit({
      activeDataDir: vaultDataDir,
      larpDir: larpDir1,
      backupDir,
      playLogPath
    });
    assert.equal(exitSync.savesFileCount, 2);
    assert.equal(exitSync.saveErrors.length, 1);

    // Reopen with brand new Larp folder (LauncherV2) — saves persist automatically!
    const prep2 = preparePersistentSaves({
      vaultDataDir,
      larpDir: larpDir2,
      backupDir,
      localAppData
    });
    assert.equal(prep2.savesFileCount, 2);
    assert.equal(
      fs.readFileSync(path.join(larpDir2, 'data', TITLE_ID, 'saves', '0009000000000001', 'autosave.sav'), 'utf8'),
      'AUTO_NEW'
    );

    const spec = buildLaunchSpec({
      enginePreset: 'larp',
      larpDir: larpDir2,
      larpDataDir: prep2.activeDataDir,
      executablePath: path.join(tempDir, 'Game', 'game_scarlett_master.exe')
    }, { skipFsCheck: true });
    assert.equal(spec.env.LARP_DATA_DIR, vaultDataDir);
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

test('importFromOldLarpFolder accepts a direct 7952987A save folder', () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'bpag-direct-save-'));
  const friendSave = path.join(tempDir, 'FriendExport', TITLE_ID);
  const targetLarp = path.join(tempDir, 'TargetLarp');
  fs.mkdirSync(path.join(friendSave, 'saves'), { recursive: true });
  fs.mkdirSync(path.join(friendSave, 'storage'), { recursive: true });
  fs.writeFileSync(path.join(friendSave, 'saves', 'slot1.sav'), 'FRIEND_SAVE');
  fs.writeFileSync(path.join(friendSave, 'storage', 'header.bin'), 'FRIEND_STOR');

  fs.mkdirSync(path.join(targetLarp, 'bin'), { recursive: true });
  fs.writeFileSync(path.join(targetLarp, 'bin', 'larp.exe'), 'MZ');

  try {
    const res = importFromOldLarpFolder(friendSave, targetLarp);
    assert.ok(res.copiedItems.some((item) => item.includes('Saves')));
    const info = inspectTitleSaveDir(path.join(targetLarp, 'data'));
    assert.equal(info.savesFileCount, 1);
    assert.equal(info.storageFileCount, 1);
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});
