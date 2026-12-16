import { TARGET_RATE } from '../constants/ble';
import type { EqBand } from '../types/studio';

export interface BiquadCoeffs {
  b0: number;
  b1: number;
  b2: number;
  a1: number;
  a2: number;
}

export function computeBiquadCoeffs(b: EqBand, sr = TARGET_RATE): BiquadCoeffs {
  const A = Math.pow(10, b.gain / 40);
  const freq = Math.max(10, Math.min(sr * 0.48, b.freq));
  const q = Math.max(0.1, Math.min(20, b.q));
  const w0 = (2 * Math.PI * freq) / sr;
  const cosW0 = Math.cos(w0);
  const sinW0 = Math.sin(w0);
  const alpha = sinW0 / (2 * q);

  let b0 = 1, b1 = 0, b2 = 0, a0 = 1, a1 = 0, a2 = 0;
  if (b.type === 0) {
    const s = 2 * Math.sqrt(A) * alpha;
    b0 = A * ((A + 1) - (A - 1) * cosW0 + s);
    b1 = 2 * A * ((A - 1) - (A + 1) * cosW0);
    b2 = A * ((A + 1) - (A - 1) * cosW0 - s);
    a0 = (A + 1) + (A - 1) * cosW0 + s;
    a1 = -2 * ((A - 1) + (A + 1) * cosW0);
    a2 = (A + 1) + (A - 1) * cosW0 - s;
  } else if (b.type === 2) {
    const s = 2 * Math.sqrt(A) * alpha;
    b0 = A * ((A + 1) + (A - 1) * cosW0 + s);
    b1 = -2 * A * ((A - 1) + (A + 1) * cosW0);
    b2 = A * ((A + 1) + (A - 1) * cosW0 - s);
    a0 = (A + 1) - (A - 1) * cosW0 + s;
    a1 = 2 * ((A - 1) - (A + 1) * cosW0);
    a2 = (A + 1) - (A - 1) * cosW0 - s;
  } else {
    b0 = 1 + alpha * A;
    b1 = -2 * cosW0;
    b2 = 1 - alpha * A;
    a0 = 1 + alpha / A;
    a1 = -2 * cosW0;
    a2 = 1 - alpha / A;
  }

  return {
    b0: b0 / a0,
    b1: b1 / a0,
    b2: b2 / a0,
    a1: a1 / a0,
    a2: a2 / a0
  };
}

export function biquadMagDb(c: BiquadCoeffs, w: number): number {
  const cw = Math.cos(w);
  const sw = Math.sin(w);
  const c2w = Math.cos(2 * w);
  const s2w = Math.sin(2 * w);
  const numR = c.b0 + c.b1 * cw + c.b2 * c2w;
  const numI = -c.b1 * sw - c.b2 * s2w;
  const denR = 1 + c.a1 * cw + c.a2 * c2w;
  const denI = -c.a1 * sw - c.a2 * s2w;
  const mag2 = (numR * numR + numI * numI) / Math.max(1e-18, denR * denR + denI * denI);
  return 10 * Math.log10(Math.max(1e-12, mag2));
}
