import React, { useEffect, useRef, useState } from 'react';
import { EQ_MAX_BANDS, TARGET_RATE } from '../constants/ble';
import type { EqBand, EqSourceState, EqState } from '../types/studio';
import { downloadBlob } from '../utils/audioPcm';
import { biquadMagDb, computeBiquadCoeffs } from '../utils/biquad';
import { buildEqCfgText } from '../utils/cfgParser';

interface ParametricEqCardProps {
  eqState: EqState;
  sourceState: EqSourceState;
  customBadgeText?: string;
  bleConnected: boolean;
  bleBusy: boolean;
  canFetch: boolean;
  compact?: boolean;
  onChangeEq: (next: EqState, nextSource?: EqSourceState) => void;
  onSendCmd: (cmd: string) => Promise<void>;
  onLoadFromEsp: () => Promise<void>;
  onUploadToEsp: () => Promise<void>;
}

const BADGE_LABELS: Record<EqSourceState, string> = {
  unloaded: 'Not loaded from ESP32',
  esp32: 'Loaded from ESP32 /eq.cfg',
  template: 'Preset (not saved)',
  modified: 'Modified (live / unsaved)'
};

const EQ_PRESETS: Record<string, EqState> = {
  Flat: {
    pregain: 0,
    bypass: false,
    bands: [
      { type: 0, freq: 80, gain: 0, q: 0.707 },
      { type: 1, freq: 250, gain: 0, q: 1.4 },
      { type: 1, freq: 1200, gain: 0, q: 1.0 },
      { type: 1, freq: 4500, gain: 0, q: 2.0 },
      { type: 2, freq: 10000, gain: 0, q: 0.707 }
    ]
  },
  'Bass Boost': {
    pregain: -4.5,
    bypass: false,
    bands: [
      { type: 0, freq: 80, gain: 6.0, q: 0.707 },
      { type: 1, freq: 230, gain: 2.5, q: 1.2 },
      { type: 1, freq: 1000, gain: 0, q: 1.0 },
      { type: 1, freq: 4000, gain: 1.0, q: 1.4 },
      { type: 2, freq: 12000, gain: 2.0, q: 0.707 }
    ]
  },
  Vocal: {
    pregain: -2.5,
    bypass: false,
    bands: [
      { type: 0, freq: 80, gain: -2.0, q: 0.707 },
      { type: 1, freq: 250, gain: -1.5, q: 1.4 },
      { type: 1, freq: 1200, gain: 3.5, q: 1.1 },
      { type: 1, freq: 3600, gain: 3.0, q: 1.5 },
      { type: 2, freq: 12000, gain: 1.5, q: 0.707 }
    ]
  },
  Cinema: {
    pregain: -4.0,
    bypass: false,
    bands: [
      { type: 0, freq: 70, gain: 5.0, q: 0.707 },
      { type: 1, freq: 250, gain: -2.5, q: 1.4 },
      { type: 1, freq: 1000, gain: 1.0, q: 1.0 },
      { type: 1, freq: 4500, gain: 2.5, q: 1.6 },
      { type: 2, freq: 14000, gain: 4.5, q: 0.707 }
    ]
  }
};

function formatFreqShort(hz: number): string {
  return hz >= 1000 ? `${(hz / 1000).toFixed(hz % 1000 === 0 ? 0 : 1)}kHz` : `${Math.round(hz)}Hz`;
}

export const ParametricEqCard: React.FC<ParametricEqCardProps> = ({
  eqState,
  sourceState,
  customBadgeText,
  bleConnected,
  bleBusy,
  canFetch,
  compact = false,
  onChangeEq,
  onSendCmd,
  onLoadFromEsp,
  onUploadToEsp
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const activeBandRef = useRef<number | null>(null);
  const liveTimersRef = useRef<Record<string, ReturnType<typeof setTimeout>>>({});
  const [showRawCfg, setShowRawCfg] = useState(false);

  const badgeText = customBadgeText || BADGE_LABELS[sourceState];
  const badgeColor =
    sourceState === 'esp32' ? '#86efac' : sourceState === 'modified' ? '#fcd34d' : 'var(--accent)';
  const badgeBorder =
    sourceState === 'esp32'
      ? 'rgba(34, 197, 94, 0.45)'
      : sourceState === 'modified'
        ? 'rgba(245, 158, 11, 0.45)'
        : 'rgba(56, 189, 248, 0.35)';

  const scheduleLiveEqCmd = (key: string, cmdStr: string) => {
    if (!bleConnected) return;
    if (liveTimersRef.current[key]) clearTimeout(liveTimersRef.current[key]);
    liveTimersRef.current[key] = setTimeout(() => {
      void onSendCmd(cmdStr);
    }, 0);
  };

  useEffect(() => {
    if (compact) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const draw = () => {
      const rect = canvas.getBoundingClientRect();
      const w = Math.max(1, rect.width || canvas.clientWidth || 320);
      const h = Math.max(1, rect.height || canvas.clientHeight || 190);
      const dpr = window.devicePixelRatio || 1;
      const targetW = Math.round(w * dpr);
      const targetH = Math.round(h * dpr);
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      ctx.clearRect(0, 0, w, h);
      ctx.fillStyle = '#070913';
      ctx.fillRect(0, 0, w, h);

      const minDb = -18;
      const maxDb = 18;
      const yForDb = (db: number) => ((maxDb - db) / (maxDb - minDb)) * h;
      const xForFreq = (f: number) => (Math.log10(f / 20) / Math.log10(20000 / 20)) * w;

      ctx.lineWidth = 1;
      ctx.font = '11px monospace';
      [-12, -6, 0, 6, 12].forEach((db) => {
        const y = yForDb(db);
        ctx.strokeStyle = db === 0 ? '#475569' : '#1e293b';
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(w, y);
        ctx.stroke();
        ctx.fillStyle = '#64748b';
        ctx.fillText(`${db > 0 ? '+' : ''}${db} dB`, 6, y - 3);
      });

      [50, 100, 250, 500, 1000, 2000, 5000, 10000].forEach((f) => {
        const x = xForFreq(f);
        ctx.strokeStyle = '#1e293b';
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x, h);
        ctx.stroke();
        ctx.fillStyle = '#64748b';
        ctx.fillText(f >= 1000 ? `${f / 1000}k` : `${f}`, x + 3, h - 5);
      });

      const coeffs = eqState.bands.map((b) => computeBiquadCoeffs(b, TARGET_RATE));
      ctx.strokeStyle = eqState.bypass ? '#64748b' : '#38bdf8';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      for (let px = 0; px < w; px++) {
        const freq = 20 * Math.pow(20000 / 20, px / Math.max(1, w - 1));
        const rad = (2 * Math.PI * freq) / TARGET_RATE;
        let totalDb = eqState.bypass ? 0 : eqState.pregain;
        if (!eqState.bypass) {
          for (let k = 0; k < coeffs.length; k++) {
            totalDb += biquadMagDb(coeffs[k], rad);
          }
        }
        const y = Math.max(2, Math.min(h - 2, yForDb(totalDb)));
        if (px === 0) ctx.moveTo(px, y);
        else ctx.lineTo(px, y);
      }
      ctx.stroke();

      // Draw movable band nodes
      eqState.bands.forEach((band, idx) => {
        const bx = Math.max(8, Math.min(w - 8, xForFreq(Math.max(20, Math.min(20000, band.freq)))));
        const by = Math.max(8, Math.min(h - 8, yForDb(Math.max(-18, Math.min(18, band.gain)))));
        ctx.fillStyle = eqState.bypass ? '#64748b' : '#7c3aed';
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(bx, by, 7, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();

        ctx.fillStyle = '#ffffff';
        ctx.font = 'bold 9px system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(String(idx + 1), bx, by + 0.5);
      });
      ctx.textAlign = 'start';
      ctx.textBaseline = 'alphabetic';
    };

    draw();
    const ro = new ResizeObserver(draw);
    ro.observe(canvas);
    return () => ro.disconnect();
  }, [compact, eqState]);

  const handleEqPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas || eqState.bands.length === 0) return;
    const rect = canvas.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const w = Math.max(1, rect.width);
    const h = Math.max(1, rect.height);
    const yForDb = (db: number) => ((18 - db) / 36) * h;
    const xForFreq = (f: number) => (Math.log10(f / 20) / Math.log10(20000 / 20)) * w;

    let bestIdx: number | null = null;
    let bestDist = 26;
    eqState.bands.forEach((band, idx) => {
      const bx = xForFreq(Math.max(20, Math.min(20000, band.freq)));
      const by = yForDb(Math.max(-18, Math.min(18, band.gain)));
      const d = Math.hypot(x - bx, y - by);
      if (d < bestDist) {
        bestDist = d;
        bestIdx = idx;
      }
    });

    if (bestIdx !== null) {
      activeBandRef.current = bestIdx;
      canvas.setPointerCapture(e.pointerId);
    }
  };

  const handleEqPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (activeBandRef.current === null) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const x = Math.max(0, Math.min(rect.width, e.clientX - rect.left));
    const y = Math.max(0, Math.min(rect.height, e.clientY - rect.top));
    const w = Math.max(1, rect.width);
    const h = Math.max(1, rect.height);

    const freq = Math.round(20 * Math.pow(20000 / 20, x / w));
    const rawGain = 18 - (y / h) * 36;
    const gain = Math.max(-18, Math.min(18, Math.round(rawGain * 2) / 2));

    updateBand(activeBandRef.current, {
      freq: Math.max(20, Math.min(20000, freq)),
      gain
    });
  };

  const handleEqPointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (activeBandRef.current !== null) {
      activeBandRef.current = null;
      canvasRef.current?.releasePointerCapture(e.pointerId);
    }
  };

  const eqText = buildEqCfgText(eqState);

  const updateBand = (idx: number, patch: Partial<EqBand>) => {
    const nextBands = eqState.bands.map((b, i) => (i === idx ? { ...b, ...patch } : b));
    const updated = nextBands[idx];
    onChangeEq({ ...eqState, bands: nextBands }, 'modified');
    scheduleLiveEqCmd(
      `band_${idx}`,
      `EQ_SET:${idx},${updated.type},${updated.freq},${updated.gain},${updated.q}`
    );
  };

  const applyPreset = async (presetName: string) => {
    const src = EQ_PRESETS[presetName];
    if (!src) return;
    const preset: EqState = {
      pregain: src.pregain,
      bypass: src.bypass,
      bands: src.bands.map((b) => ({ ...b }))
    };
    onChangeEq(preset, 'template');
    if (bleConnected) {
      await onSendCmd('EQ_CLEAR');
      await onSendCmd(`EQ_PREGAIN:${preset.pregain}`);
      await onSendCmd(`EQ_BYPASS:${preset.bypass ? 1 : 0}`);
      for (const b of preset.bands) {
        await onSendCmd(`EQ_ADD:${b.type},${b.freq},${b.gain},${b.q}`);
      }
    }
  };

  return (
    <>
      <section className="card">
        <h2>
          <span>
            Equalizer
            <span
              className="badge"
              style={{ marginLeft: 8, color: badgeColor, borderColor: badgeBorder }}
            >
              {badgeText}
            </span>
          </span>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button
              type="button"
              className={eqState.bypass ? 'danger' : undefined}
              onClick={() => {
                const nextBypass = !eqState.bypass;
                onChangeEq({ ...eqState, bypass: nextBypass }, 'modified');
                if (bleConnected) void onSendCmd(`EQ_BYPASS:${nextBypass ? 1 : 0}`);
              }}
            >
              {eqState.bypass ? 'Bypass: ON' : 'Bypass: OFF'}
            </button>
            {!compact && (
              <>
                <button type="button" onClick={() => void onLoadFromEsp()} disabled={!canFetch}>
                  Load from ESP32
                </button>
                <button
                  type="button"
                  className="success"
                  onClick={() => void onUploadToEsp()}
                  disabled={!bleConnected || bleBusy}
                >
                  Save &amp; Upload /eq.cfg
                </button>
              </>
            )}
          </div>
        </h2>

        {/* Vertical Glowing Fader Bank */}
        {eqState.bands.length > 0 && (
          <div className="eq-faders-grid">
            {eqState.bands.map((band, idx) => (
              <div key={idx} className="eq-fader-col">
                <span className="eq-fader-db">
                  {band.gain > 0 ? '+' : ''}
                  {Number(band.gain).toFixed(1)}dB
                </span>
                <div className="eq-fader-track">
                  <input
                    type="range"
                    className="eq-fader-vertical"
                    min={-12}
                    max={12}
                    step={0.5}
                    value={Math.max(-12, Math.min(12, band.gain))}
                    onChange={(e) => updateBand(idx, { gain: Number(e.target.value) })}
                  />
                </div>
                <span className="eq-fader-freq">{formatFreqShort(band.freq)}</span>
              </div>
            ))}
          </div>
        )}

        {/* Preset Pills */}
        <div className="preset-pills">
          {Object.keys(EQ_PRESETS).map((name) => (
            <button
              key={name}
              type="button"
              className="preset-pill"
              onClick={() => void applyPreset(name)}
            >
              {name}
            </button>
          ))}
        </div>

        {!compact && (
          <>
            <canvas
              ref={canvasRef}
              style={{ height: 190, touchAction: 'none', cursor: 'grab' }}
              onPointerDown={handleEqPointerDown}
              onPointerMove={handleEqPointerMove}
              onPointerUp={handleEqPointerUp}
              onPointerCancel={handleEqPointerUp}
            />

            <div className="control-box" style={{ marginTop: 12 }}>
              <label>
                Master Pre-Gain (Headroom){' '}
                <span className="val">
                  {eqState.pregain > 0 ? '+' : ''}
                  {Number(eqState.pregain).toFixed(1)} dB
                </span>
              </label>
              <input
                type="range"
                min={-18}
                max={6}
                step={0.5}
                value={eqState.pregain}
                onChange={(e) => {
                  const v = Number(e.target.value);
                  onChangeEq({ ...eqState, pregain: v }, 'modified');
                  scheduleLiveEqCmd('pregain', `EQ_PREGAIN:${v}`);
                }}
              />
            </div>
          </>
        )}
      </section>

      {!compact && (
        <section className="card">
          <h2>
            <span>Band Parameters ({eqState.bands.length}/{EQ_MAX_BANDS})</span>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <button
                type="button"
                onClick={() => {
                  if (eqState.bands.length >= EQ_MAX_BANDS) {
                    alert(`Maximum ${EQ_MAX_BANDS} EQ bands supported.`);
                    return;
                  }
                  const band: EqBand = { type: 1, freq: 1000, gain: 0.0, q: 1.0 };
                  onChangeEq({ ...eqState, bands: [...eqState.bands, band] }, 'modified');
                  if (bleConnected) void onSendCmd(`EQ_ADD:${band.type},${band.freq},${band.gain},${band.q}`);
                }}
              >
                + Add Band
              </button>
              <button
                type="button"
                className="danger"
                onClick={() => {
                  onChangeEq({ ...eqState, bands: [] }, 'modified');
                  if (bleConnected) void onSendCmd('EQ_CLEAR');
                }}
              >
                Clear Bands
              </button>
              <button
                type="button"
                className="primary"
                onClick={() => downloadBlob(eqText, 'eq.cfg', 'text/plain')}
              >
                Download eq.cfg
              </button>
              <button type="button" onClick={() => setShowRawCfg((prev) => !prev)}>
                {showRawCfg ? 'Hide Raw /eq.cfg' : 'Show Raw /eq.cfg'}
              </button>
            </div>
          </h2>

          {eqState.bands.length === 0 ? (
            <div className="cfg-empty">
              {sourceState === 'esp32'
                ? 'ESP32 /eq.cfg has 0 bands (flat/pregain only). Click "+ Add Band" or pick a preset.'
                : 'No EQ bands loaded yet. Connect BLE to load /eq.cfg from ESP32, or click "+ Add Band" / pick a preset.'}
            </div>
          ) : (
            <div className="band-params-grid">
              {eqState.bands.map((band, idx) => (
                <div key={idx} className="band-card">
                  <div className="rule-card-header">
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, flex: 1, minWidth: 0 }}>
                      <span className="badge" style={{ flexShrink: 0 }}>
                        #{idx + 1}
                      </span>
                      <select
                        value={band.type}
                        onChange={(e) => updateBand(idx, { type: Number(e.target.value) })}
                        style={{ flex: 1, minWidth: 0 }}
                      >
                        <option value={0}>Low Shelf</option>
                        <option value={1}>Peaking</option>
                        <option value={2}>High Shelf</option>
                      </select>
                    </div>
                    <button
                      type="button"
                      className="danger"
                      onClick={() => {
                        onChangeEq(
                          { ...eqState, bands: eqState.bands.filter((_, i) => i !== idx) },
                          'modified'
                        );
                        if (bleConnected) void onSendCmd(`EQ_DEL:${idx}`);
                      }}
                    >
                      ✕
                    </button>
                  </div>

                  <div className="band-card-inputs">
                    <div className="field-group">
                      <label className="field-label">Frequency (Hz)</label>
                      <input
                        type="number"
                        min={10}
                        max={20000}
                        step={1}
                        value={band.freq}
                        onChange={(e) => {
                          const v = Number(e.target.value);
                          if (Number.isFinite(v) && v >= 10) {
                            updateBand(idx, { freq: Math.min(20000, v) });
                          }
                        }}
                      />
                    </div>
                    <div className="field-group">
                      <label className="field-label">Q Factor</label>
                      <input
                        type="number"
                        min={0.1}
                        max={20}
                        step={0.05}
                        value={band.q}
                        onChange={(e) => {
                          const v = Number(e.target.value);
                          if (Number.isFinite(v) && v >= 0.1) {
                            updateBand(idx, { q: Math.min(20, v) });
                          }
                        }}
                      />
                    </div>
                  </div>

                  <div className="field-group">
                    <label className="field-label">Gain</label>
                    <div className="eq-gain-wrap">
                      <input
                        type="range"
                        min={-18}
                        max={18}
                        step={0.5}
                        value={band.gain}
                        onChange={(e) => updateBand(idx, { gain: Number(e.target.value) })}
                      />
                      <span className="eq-gain-val">
                        {band.gain > 0 ? '+' : ''}
                        {Number(band.gain).toFixed(1)} dB
                      </span>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}

          {showRawCfg && <pre style={{ marginTop: 14 }}>{eqText}</pre>}
        </section>
      )}
    </>
  );
};
