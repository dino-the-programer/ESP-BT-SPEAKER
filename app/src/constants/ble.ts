import type { AudioSlot, ButtonConfigRow, EqState, SlotKey } from '../types/studio';

export const APP_NAME = 'ESP-BT-SPEAKER';

export const TARGET_RATE = 44100;
export const BYTES_PER_SEC = TARGET_RATE * 2 * 2;
export const MAX_LITTLEFS_BYTES = 896 * 1024;
export const BLE_CHUNK_SIZE = 128;
export const EQ_MAX_BANDS = 16;

export const SVC_FILE_UUID = '6e400001-b5a3-f393-e0a9-e50e24dcca9e';
export const CHR_FILE_META_UUID = '6e400002-b5a3-f393-e0a9-e50e24dcca9e';
export const CHR_FILE_DATA_UUID = '6e400003-b5a3-f393-e0a9-e50e24dcca9e';
export const CHR_FILE_READ_UUID = '6e400004-b5a3-f393-e0a9-e50e24dcca9e';

export const SVC_TRIG_UUID = '6e400010-b5a3-f393-e0a9-e50e24dcca9e';
export const CHR_TRIG_CMD_UUID = '6e400011-b5a3-f393-e0a9-e50e24dcca9e';

export const SVC_INFO_UUID = '6e400020-b5a3-f393-e0a9-e50e24dcca9e';
export const CHR_INFO_DATA_UUID = '6e400021-b5a3-f393-e0a9-e50e24dcca9e';

export const SAFE_GPIOS = [0, 2, 4, 5, 12, 13, 14, 15, 18, 19, 21, 22, 23, 27, 32, 33];

export const ACTIONS = [
  'NONE',
  'PLAY_PAUSE',
  'PLAY',
  'PAUSE',
  'NEXT_TRACK',
  'PREV_TRACK',
  'VOLUME_UP',
  'VOLUME_DOWN',
  'DISCONNECT',
  'RELOAD_BUTTONS'
];

export const DEFAULT_CFG_TEMPLATE: ButtonConfigRow[] = [
  { type: 'single', gpios: [0], actions: ['PLAY_PAUSE', 'NEXT_TRACK', 'PREV_TRACK', 'VOLUME_UP'] },
  { type: 'single', gpios: [32], actions: ['VOLUME_UP', 'NONE', 'NONE', 'NONE'] },
  { type: 'single', gpios: [33], actions: ['VOLUME_DOWN', 'NONE', 'NONE', 'NONE'] },
  { type: 'single', gpios: [14], actions: ['PREV_TRACK', 'NEXT_TRACK', 'NONE', 'NONE'] },
  { type: 'combo', gpios: [32, 33], actions: ['DISCONNECT', 'NONE', 'NONE', 'NONE'] }
];

export const EQ_SAMPLE_PRESET: EqState = {
  pregain: -4.0,
  bypass: false,
  bands: [
    { type: 0, freq: 80, gain: 4.5, q: 0.707 },
    { type: 1, freq: 250, gain: -3.0, q: 1.4 },
    { type: 1, freq: 1200, gain: 1.5, q: 1.0 },
    { type: 1, freq: 4500, gain: -2.0, q: 2.0 },
    { type: 2, freq: 10000, gain: 3.5, q: 0.707 }
  ]
};

export function createInitialSlots(): Record<SlotKey, AudioSlot> {
  return {
    bt_start: { key: 'bt_start', title: 'Bluetooth Start', filename: 'bt_start.raw', buffer: null, trimStart: 0, trimEnd: 1, fadeMs: 15, gainPct: 100 },
    connect: { key: 'connect', title: 'Device Connected', filename: 'connect.raw', buffer: null, trimStart: 0, trimEnd: 1, fadeMs: 15, gainPct: 100 },
    disconnect: { key: 'disconnect', title: 'Device Disconnected', filename: 'disconnect.raw', buffer: null, trimStart: 0, trimEnd: 1, fadeMs: 15, gainPct: 100 }
  };
}
