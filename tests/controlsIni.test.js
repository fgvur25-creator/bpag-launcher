const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const {
  readControlsIni,
  writeControlsIni,
  resetControlsIni
} = require('../src/main/controlsIni');

test('controlsIni reads example, sanitizes, writes, and resets controls.ini', () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'larp-ctrl-'));
  const examplePath = path.join(tempDir, 'controls.example.ini');
  fs.writeFileSync(
    examplePath,
    'profile = classic\nsensitivity = 1.0\nmove_up = W\nsprint = SPACE\n',
    'utf8'
  );

  try {
    const initial = readControlsIni(tempDir);
    assert.equal(initial.exists, false);
    assert.equal(initial.fromExample, true);
    assert.equal(initial.controls.profile, 'classic');
    assert.equal(initial.controls.move_up, 'W');

    const saved = writeControlsIni(tempDir, {
      profile: 'modern',
      sensitivity: '99',
      ads_sensitivity: '0.75',
      stick_drag_range: '1200',
      invert_y: '1',
      move_up: 'W, UP',
      sprint: 'SHIFT'
    });

    assert.equal(saved.exists, true);
    assert.equal(saved.fromExample, false);
    assert.equal(saved.controls.profile, 'modern');
    assert.equal(saved.controls.sensitivity, '5');
    assert.equal(saved.controls.ads_sensitivity, '0.75');
    assert.equal(saved.controls.stick_drag_range, '1200');
    assert.equal(saved.controls.invert_y, '1');
    assert.equal(saved.controls.move_up, 'W, UP');
    assert.equal(saved.controls.sprint, 'SHIFT');

    const reloaded = readControlsIni(tempDir);
    assert.equal(reloaded.controls.profile, 'modern');
    assert.equal(reloaded.controls.move_up, 'W, UP');

    const reset = resetControlsIni(tempDir);
    assert.equal(reset.exists, true);
    assert.equal(reset.controls.profile, 'classic');
    assert.equal(reset.controls.move_up, 'W');
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});
