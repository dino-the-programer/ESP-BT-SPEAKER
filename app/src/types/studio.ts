export type SlotKey = 'bt_start' | 'connect' | 'disconnect';

export interface AudioSlot {
  key: SlotKey;
  title: string;
  filename: string;
  buffer: AudioBuffer | null;
  trimStart: number;
  trimEnd: number;
  fadeMs: number;
  gainPct: number;
}

export interface ButtonConfigRow {
  type: 'single' | 'combo';
  gpios: number[];
  actions: [string, string, string, string];
}

export type CfgSourceState = 'unloaded' | 'esp32' | 'fallback' | 'template' | 'modified';

export interface EqBand {
  type: number; // 0 = LOW_SHELF, 1 = PEAKING, 2 = HIGH_SHELF
  freq: number;
  gain: number;
  q: number;
}

export interface EqState {
  pregain: number;
  bypass: boolean;
  bands: EqBand[];
}

export type EqSourceState = 'unloaded' | 'esp32' | 'template' | 'modified';

export interface TelemetryState {
  connected?: boolean;
  playing?: boolean;
  vol?: number;
  title?: string;
  artist?: string;
  heap?: number;
  eqBypass?: boolean;
}

export interface RemoteFileEntry {
  path: string;
  size: number;
}
