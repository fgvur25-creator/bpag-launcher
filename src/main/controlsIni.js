const fs = require('fs');
const path = require('path');

const DEFAULT_CONTROLS = {
  profile: 'classic',
  sensitivity: '1.0',
  ads_sensitivity: '1.0',
  invert_y: '0',
  wheel_invert: '0',
  vehicle_auto_center: '1',
  keyboard_driving: '1',
  lmb_melee: '0',
  walk_scale: '0.4',
  stick_drag_range: '400',
  flight_mouse: '0',

  move_up: 'W',
  move_down: 'S',
  move_left: 'A',
  move_right: 'D',
  walk: 'G',

  sprint: 'SPACE',
  confirm: 'ENTER',
  jump: 'B',
  reload: 'CTRL',
  cancel: 'BACKSPACE',
  enter_vehicle: 'F, E',
  interact: 'none',
  weapon_wheel: 'TAB',
  cover: 'Q, MOUSE3',
  crouch: 'SHIFT',
  look_behind: 'C',
  focus: 'CAPSLOCK',
  view: 'V, M',
  menu: 'ESC',
  pause: 'P',
  map: 'none',
  right_stick_mouse: 'ALT',
  handbrake: 'SPACE',
  aim_key: 'Z',
  shoot_key: 'X',

  dpad_up: 'UP, T',
  dpad_down: 'DOWN',
  dpad_left: 'LEFT',
  dpad_right: 'RIGHT',

  horn: 'G',
  radio_wheel: 'Q',
  headlights: 'H',

  left_stick_drag: 'MOUSE4',
  right_stick_drag: 'R, MOUSE5',

  flight_throttle_up: 'NUMADD',
  flight_throttle_down: 'NUMSUBTRACT',
  flight_yaw_left: 'Q, NUM7',
  flight_yaw_right: 'E, NUM9',
  flight_pitch_down: 'W, NUM8',
  flight_pitch_up: 'S, NUM5',
  flight_roll_left: 'A, NUM4',
  flight_roll_right: 'D, NUM6',
  flight_fire: 'SPACE, NUM0',
  flight_gear: 'G'
};

const FLIGHT_KEYS = [
  'flight_throttle_up',
  'flight_throttle_down',
  'flight_yaw_left',
  'flight_yaw_right',
  'flight_pitch_down',
  'flight_pitch_up',
  'flight_roll_left',
  'flight_roll_right',
  'flight_fire',
  'flight_gear'
];

function clampFloatString(value, min, max, fallback) {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return String(Math.min(max, Math.max(min, Number(num.toFixed(2)))));
}

function clampIntString(value, min, max, fallback) {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return String(Math.min(max, Math.max(min, Math.round(num))));
}

function sanitizeKeyVal(value, fallback) {
  if (typeof value !== 'string') return fallback;
  const cleaned = value.replace(/[\r\n;#]/g, '').trim();
  return cleaned || 'none';
}

function parseIniText(text) {
  const parsed = {};
  const lines = String(text || '').split(/\r?\n/);

  for (const rawLine of lines) {
    const stripped = rawLine.replace(/[;#].*$/, '').trim();
    if (!stripped || !stripped.includes('=')) continue;
    const eqIndex = stripped.indexOf('=');
    const key = stripped.slice(0, eqIndex).trim().toLowerCase();
    const val = stripped.slice(eqIndex + 1).trim();
    if (key in DEFAULT_CONTROLS) {
      parsed[key] = val;
    }
  }

  return parsed;
}

function sanitizeControls(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const profile = ['classic', 'modern', 'custom'].includes(String(src.profile).toLowerCase())
    ? String(src.profile).toLowerCase()
    : DEFAULT_CONTROLS.profile;

  const out = {
    profile,
    sensitivity: clampFloatString(src.sensitivity, 0.1, 5.0, DEFAULT_CONTROLS.sensitivity),
    ads_sensitivity: clampFloatString(src.ads_sensitivity, 0.1, 2.0, DEFAULT_CONTROLS.ads_sensitivity),
    invert_y: String(src.invert_y) === '1' || src.invert_y === true ? '1' : '0',
    wheel_invert: String(src.wheel_invert) === '1' || src.wheel_invert === true ? '1' : '0',
    vehicle_auto_center: src.vehicle_auto_center === undefined
      ? DEFAULT_CONTROLS.vehicle_auto_center
      : (String(src.vehicle_auto_center) === '1' || src.vehicle_auto_center === true ? '1' : '0'),
    keyboard_driving: src.keyboard_driving === undefined
      ? DEFAULT_CONTROLS.keyboard_driving
      : (String(src.keyboard_driving) === '1' || src.keyboard_driving === true ? '1' : '0'),
    lmb_melee: String(src.lmb_melee) === '1' || src.lmb_melee === true ? '1' : '0',
    walk_scale: clampFloatString(src.walk_scale, 0.1, 1.0, DEFAULT_CONTROLS.walk_scale),
    stick_drag_range: clampIntString(src.stick_drag_range, 50, 5000, DEFAULT_CONTROLS.stick_drag_range),
    flight_mouse: String(src.flight_mouse) === '1' || src.flight_mouse === true ? '1' : '0'
  };

  for (const key of Object.keys(DEFAULT_CONTROLS)) {
    if (key in out) continue;
    out[key] = sanitizeKeyVal(src[key], DEFAULT_CONTROLS[key]);
  }

  return out;
}

function readControlsIni(larpDir) {
  if (!larpDir) {
    return {
      exists: false,
      fromExample: false,
      filePath: '',
      controls: { ...DEFAULT_CONTROLS }
    };
  }

  const resolvedDir = path.resolve(larpDir);
  const controlsPath = path.join(resolvedDir, 'controls.ini');
  const examplePath = path.join(resolvedDir, 'controls.example.ini');

  if (fs.existsSync(controlsPath)) {
    const parsed = parseIniText(fs.readFileSync(controlsPath, 'utf8'));
    return {
      exists: true,
      fromExample: false,
      filePath: controlsPath,
      controls: sanitizeControls({ ...DEFAULT_CONTROLS, ...parsed })
    };
  }

  if (fs.existsSync(examplePath)) {
    const parsed = parseIniText(fs.readFileSync(examplePath, 'utf8'));
    return {
      exists: false,
      fromExample: true,
      filePath: controlsPath,
      controls: sanitizeControls({ ...DEFAULT_CONTROLS, ...parsed })
    };
  }

  return {
    exists: false,
    fromExample: false,
    filePath: controlsPath,
    controls: { ...DEFAULT_CONTROLS }
  };
}

function writeControlsIni(larpDir, nextValues) {
  if (!larpDir) {
    throw new Error('ยังไม่ได้ระบุโฟลเดอร์ Larp');
  }
  const resolvedDir = path.resolve(larpDir);
  fs.mkdirSync(resolvedDir, { recursive: true });

  const sanitized = sanitizeControls({ ...DEFAULT_CONTROLS, ...nextValues });
  const controlsPath = path.join(resolvedDir, 'controls.ini');

  const lines = [
    '; Managed by BPAG Launcher (LarpCity controls.ini)',
    `profile = ${sanitized.profile}`,
    '',
    '; Mouse & Camera',
    `sensitivity = ${sanitized.sensitivity}`,
    `ads_sensitivity = ${sanitized.ads_sensitivity}`,
    `invert_y = ${sanitized.invert_y}`,
    `wheel_invert = ${sanitized.wheel_invert}`,
    `vehicle_auto_center = ${sanitized.vehicle_auto_center}`,
    `keyboard_driving = ${sanitized.keyboard_driving}`,
    `lmb_melee = ${sanitized.lmb_melee}`,
    `walk_scale = ${sanitized.walk_scale}`,
    `stick_drag_range = ${sanitized.stick_drag_range}`,
    `flight_mouse = ${sanitized.flight_mouse}`,
    '',
    '; Movement',
    `move_up = ${sanitized.move_up}`,
    `move_down = ${sanitized.move_down}`,
    `move_left = ${sanitized.move_left}`,
    `move_right = ${sanitized.move_right}`,
    `walk = ${sanitized.walk}`,
    '',
    '; Actions',
    `sprint = ${sanitized.sprint}`,
    `confirm = ${sanitized.confirm}`,
    `jump = ${sanitized.jump}`,
    `reload = ${sanitized.reload}`,
    `cancel = ${sanitized.cancel}`,
    `enter_vehicle = ${sanitized.enter_vehicle}`,
    `interact = ${sanitized.interact}`,
    `weapon_wheel = ${sanitized.weapon_wheel}`,
    `cover = ${sanitized.cover}`,
    `crouch = ${sanitized.crouch}`,
    `look_behind = ${sanitized.look_behind}`,
    `focus = ${sanitized.focus}`,
    `view = ${sanitized.view}`,
    `menu = ${sanitized.menu}`,
    `pause = ${sanitized.pause}`,
    `map = ${sanitized.map}`,
    `right_stick_mouse = ${sanitized.right_stick_mouse}`,
    `handbrake = ${sanitized.handbrake}`,
    `aim_key = ${sanitized.aim_key}`,
    `shoot_key = ${sanitized.shoot_key}`,
    '',
    '; D-Pad',
    `dpad_up = ${sanitized.dpad_up}`,
    `dpad_down = ${sanitized.dpad_down}`,
    `dpad_left = ${sanitized.dpad_left}`,
    `dpad_right = ${sanitized.dpad_right}`,
    '',
    '; Vehicle & Drag Extras',
    `horn = ${sanitized.horn}`,
    `radio_wheel = ${sanitized.radio_wheel}`,
    `headlights = ${sanitized.headlights}`,
    `left_stick_drag = ${sanitized.left_stick_drag}`,
    `right_stick_drag = ${sanitized.right_stick_drag}`,
    '',
    '; Flight Seat'
  ];

  for (const fk of FLIGHT_KEYS) {
    lines.push(`${fk} = ${sanitized[fk]}`);
  }
  lines.push('');

  const tmpPath = `${controlsPath}.tmp`;
  fs.writeFileSync(tmpPath, lines.join('\r\n'), 'utf8');
  fs.renameSync(tmpPath, controlsPath);

  return readControlsIni(resolvedDir);
}

function resetControlsIni(larpDir) {
  if (!larpDir) {
    throw new Error('ยังไม่ได้ระบุโฟลเดอร์ Larp');
  }
  const resolvedDir = path.resolve(larpDir);
  const controlsPath = path.join(resolvedDir, 'controls.ini');
  const examplePath = path.join(resolvedDir, 'controls.example.ini');

  if (fs.existsSync(examplePath)) {
    fs.copyFileSync(examplePath, controlsPath);
    return readControlsIni(resolvedDir);
  }
  return writeControlsIni(resolvedDir, DEFAULT_CONTROLS);
}

module.exports = {
  DEFAULT_CONTROLS,
  FLIGHT_KEYS,
  parseIniText,
  sanitizeControls,
  readControlsIni,
  writeControlsIni,
  resetControlsIni
};
