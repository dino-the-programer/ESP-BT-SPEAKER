import { EQ_MAX_BANDS } from '../constants/ble';
import type { ButtonConfigRow, EqBand, EqState } from '../types/studio';

export function isValidCfgGpio(gpio: number): boolean {
  if (!Number.isInteger(gpio) || gpio < 0 || gpio > 33) return false;
  if (gpio === 25 || gpio === 26) return false;
  if (gpio >= 6 && gpio <= 11) return false;
  if (gpio >= 16 && gpio <= 17) return false;
  return true;
}

export function parseButtonsCfgText(rawText: string): ButtonConfigRow[] {
  const rows: ButtonConfigRow[] = [];
  for (const rawLine of rawText.split(/\r?\n/)) {
    const hashIdx = rawLine.indexOf('#');
    const clean = (hashIdx >= 0 ? rawLine.slice(0, hashIdx) : rawLine).trim();
    const colonIdx = clean.indexOf(':');
    if (!clean || colonIdx < 0) continue;

    const left = clean.slice(0, colonIdx).trim();
    const right = clean.slice(colonIdx + 1);
    const parts = right.split(',').slice(0, 4).map((s) => {
      const t = s.trim().toUpperCase();
      return t || 'NONE';
    });
    while (parts.length < 4) parts.push('NONE');
    const actions: [string, string, string, string] = [parts[0], parts[1], parts[2], parts[3]];

    if (left.toLowerCase().startsWith('combo+')) {
      const gpios: number[] = [];
      for (const tok of left.slice(6).split('+')) {
        const p = Number(tok.trim());
        if (!isValidCfgGpio(p)) {
          gpios.length = 0;
          break;
        }
        if (!gpios.includes(p)) gpios.push(p);
      }
      const hasAny = actions.some((a) => a !== 'NONE');
      if (gpios.length >= 2 && hasAny) {
        rows.push({ type: 'combo', gpios, actions });
      }
    } else {
      const p = Number(left);
      if (isValidCfgGpio(p)) {
        rows.push({ type: 'single', gpios: [p], actions });
      }
    }
  }
  return rows;
}

export function buildButtonsCfgText(rows: ButtonConfigRow[]): string {
  const lines = [
    '# ESP32 A2DP Runtime Button & Combo Config (/buttons.cfg)',
    '# Single: <gpio>:<single>,<double>,<triple>,<long>',
    '# Combo : combo+<gpioA>+<gpioB>[+...]:<single>,<double>,<triple>,<long>'
  ];
  rows.forEach((row) => {
    if (!row.gpios.length) return;
    const prefix = row.type === 'combo' ? `combo+${row.gpios.join('+')}` : `${row.gpios[0]}`;
    lines.push(`${prefix}:${row.actions.join(',')}`);
  });
  return lines.join('\n') + '\n';
}

export function parseEqCfgText(rawText: string): EqState {
  let pregain = 0;
  let bypass = false;
  const bands: EqBand[] = [];
  for (const rawLine of rawText.split(/\r?\n/)) {
    const hashIdx = rawLine.indexOf('#');
    const clean = (hashIdx >= 0 ? rawLine.slice(0, hashIdx) : rawLine).trim();
    if (!clean) continue;

    if (clean.startsWith('pregain=')) {
      const v = Number(clean.slice(8).trim());
      if (Number.isFinite(v)) pregain = Math.max(-24, Math.min(12, v));
    } else if (clean.startsWith('bypass=')) {
      bypass = Number(clean.slice(7).trim()) !== 0;
    } else if (clean.startsWith('band=')) {
      const parts = clean.slice(5).split(',').map((s) => Number(s.trim()));
      if (parts.length >= 4 && parts.every((n) => Number.isFinite(n))) {
        if (bands.length < EQ_MAX_BANDS) {
          bands.push({
            type: Math.max(0, Math.min(2, Math.round(parts[0]))),
            freq: Math.max(10, Math.min(20000, parts[1])),
            gain: Math.max(-24, Math.min(24, parts[2])),
            q: Math.max(0.1, Math.min(20, parts[3]))
          });
        }
      }
    }
  }
  return { pregain, bypass, bands };
}

export function buildEqCfgText(eqState: EqState): string {
  const lines = [
    '# ESP32 Parametric EQ Configuration',
    `pregain=${Number(eqState.pregain).toFixed(2)}`
  ];
  if (eqState.bypass) {
    lines.push('bypass=1');
  }
  lines.push('# Format: band=<type>,<freq_hz>,<gain_db>,<q>');
  lines.push('# Types: 0=LOW_SHELF, 1=PEAKING, 2=HIGH_SHELF');
  eqState.bands.forEach((b) => {
    lines.push(`band=${b.type},${Number(b.freq).toFixed(2)},${Number(b.gain).toFixed(2)},${Number(b.q).toFixed(3)}`);
  });
  return lines.join('\n') + '\n';
}
