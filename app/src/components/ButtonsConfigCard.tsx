import React, { useState } from 'react';
import { ACTIONS, DEFAULT_CFG_TEMPLATE, SAFE_GPIOS } from '../constants/ble';
import type { ButtonConfigRow, CfgSourceState } from '../types/studio';
import { downloadBlob } from '../utils/audioPcm';
import { buildButtonsCfgText } from '../utils/cfgParser';

interface ButtonsConfigCardProps {
  cfgRows: ButtonConfigRow[];
  sourceState: CfgSourceState;
  customBadgeText?: string;
  bleConnected: boolean;
  bleBusy: boolean;
  canFetch: boolean;
  onChangeRows: (rows: ButtonConfigRow[], nextSource?: CfgSourceState) => void;
  onLoadFromEsp: () => Promise<void>;
  onUploadToEsp: () => Promise<void>;
}

const GESTURE_LABELS = ['Single', 'Double', 'Triple', 'Long'] as const;

const BADGE_LABELS: Record<CfgSourceState, string> = {
  unloaded: 'Not loaded from ESP32',
  esp32: 'Loaded from ESP32 /buttons.cfg',
  fallback: 'ESP32 missing /buttons.cfg (fallback GPIO 13)',
  template: 'Sample template (not synced)',
  modified: 'Modified locally (not uploaded)'
};

function getPinChoices(selectedPins: number[]): number[] {
  const merged = new Set([...SAFE_GPIOS, ...selectedPins.filter((p) => Number.isInteger(p))]);
  return Array.from(merged).sort((a, b) => a - b);
}

export const ButtonsConfigCard: React.FC<ButtonsConfigCardProps> = ({
  cfgRows,
  sourceState,
  customBadgeText,
  bleConnected,
  bleBusy,
  canFetch,
  onChangeRows,
  onLoadFromEsp,
  onUploadToEsp
}) => {
  const [copied, setCopied] = useState(false);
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

  const cfgText = buildButtonsCfgText(cfgRows);

  const updateRow = (idx: number, updater: (row: ButtonConfigRow) => ButtonConfigRow) => {
    const next = cfgRows.map((r, i) => (i === idx ? updater(r) : r));
    const nextSource: CfgSourceState = sourceState === 'template' ? 'template' : 'modified';
    onChangeRows(next, nextSource);
  };

  return (
    <>
      <section className="card">
        <h2>
          <span>
            Hardware Buttons
            <span
              className="badge"
              style={{ marginLeft: 8, color: badgeColor, borderColor: badgeBorder }}
            >
              {badgeText}
            </span>
          </span>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button type="button" onClick={() => void onLoadFromEsp()} disabled={!canFetch}>
              Load from ESP32
            </button>
            <button
              type="button"
              className="success"
              onClick={() => void onUploadToEsp()}
              disabled={!bleConnected || bleBusy}
            >
              Upload to ESP32
            </button>
            <button
              type="button"
              onClick={() =>
                onChangeRows(
                  DEFAULT_CFG_TEMPLATE.map((r) => ({
                    type: r.type,
                    gpios: [...r.gpios],
                    actions: [...r.actions] as [string, string, string, string]
                  })),
                  'template'
                )
              }
            >
              Load Sample Template
            </button>
            <button
              type="button"
              onClick={() =>
                onChangeRows(
                  [
                    ...cfgRows,
                    { type: 'single', gpios: [27], actions: ['PLAY_PAUSE', 'NONE', 'NONE', 'NONE'] }
                  ],
                  'modified'
                )
              }
            >
              + Single GPIO
            </button>
            <button
              type="button"
              onClick={() =>
                onChangeRows(
                  [
                    ...cfgRows,
                    { type: 'combo', gpios: [13, 14], actions: ['DISCONNECT', 'NONE', 'NONE', 'NONE'] }
                  ],
                  'modified'
                )
              }
            >
              + Multi-GPIO Combo
            </button>
          </div>
        </h2>

        {cfgRows.length === 0 ? (
          <div className="cfg-empty">
            {sourceState === 'esp32'
              ? 'ESP32 /buttons.cfg has no active button rules. Add a rule above or click "Load Sample Template".'
              : 'No button config loaded yet. Connect BLE to load /buttons.cfg from ESP32, or click "Load Sample Template" / "+ Single GPIO".'}
          </div>
        ) : (
          <div className="rules-grid">
            {cfgRows.map((row, idx) => (
              <div key={idx} className="rule-card">
                <div className="rule-card-header">
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', flex: 1, minWidth: 0 }}>
                    <span className="badge">Rule #{idx + 1}</span>
                    <select
                      value={row.type}
                      onChange={(e) => {
                        const nextType = e.target.value as 'single' | 'combo';
                        updateRow(idx, (r) => {
                          if (nextType === 'combo' && r.gpios.length < 2) {
                            const nextPin = SAFE_GPIOS.find((p) => !r.gpios.includes(p)) || 33;
                            return { ...r, type: nextType, gpios: [...r.gpios, nextPin] };
                          }
                          if (nextType === 'single') {
                            return { ...r, type: nextType, gpios: [r.gpios[0] ?? 13] };
                          }
                          return { ...r, type: nextType };
                        });
                      }}
                    >
                      <option value="single">Single GPIO</option>
                      <option value="combo">Multi-Combo</option>
                    </select>

                    {row.type === 'single' ? (
                      <select
                        value={row.gpios[0] ?? 13}
                        onChange={(e) => updateRow(idx, (r) => ({ ...r, gpios: [Number(e.target.value)] }))}
                      >
                        {getPinChoices(row.gpios).map((p) => (
                          <option key={p} value={p}>
                            GPIO {p}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <div className="combo-pins">
                        {row.gpios.map((p, pIdx) => (
                          <span key={p} className="pin-chip">
                            GPIO {p}
                            {row.gpios.length > 2 && (
                              <button
                                type="button"
                                onClick={() =>
                                  updateRow(idx, (r) => ({
                                    ...r,
                                    gpios: r.gpios.filter((_, i) => i !== pIdx)
                                  }))
                                }
                              >
                                ×
                              </button>
                            )}
                          </span>
                        ))}
                        <select
                          value=""
                          style={{ width: 'auto' }}
                          onChange={(e) => {
                            if (!e.target.value) return;
                            const pin = Number(e.target.value);
                            updateRow(idx, (r) => ({ ...r, gpios: [...r.gpios, pin] }));
                          }}
                        >
                          <option value="">+ Pin</option>
                          {SAFE_GPIOS.filter((p) => !row.gpios.includes(p)).map((p) => (
                            <option key={p} value={p}>
                              GPIO {p}
                            </option>
                          ))}
                        </select>
                      </div>
                    )}
                  </div>

                  <button
                    type="button"
                    className="danger"
                    onClick={() =>
                      onChangeRows(
                        cfgRows.filter((_, i) => i !== idx),
                        'modified'
                      )
                    }
                  >
                    ✕
                  </button>
                </div>

                <div className="gesture-grid">
                  {GESTURE_LABELS.map((label, gIdx) => {
                    const currentAct = row.actions[gIdx] || 'NONE';
                    const choices = ACTIONS.includes(currentAct) ? ACTIONS : [...ACTIONS, currentAct];
                    return (
                      <div key={label} className="gesture-cell">
                        <label className="field-label">{label} Press</label>
                        <select
                          value={currentAct}
                          onChange={(e) => {
                            const val = e.target.value;
                            updateRow(idx, (r) => {
                              const nextActions = [...r.actions] as [string, string, string, string];
                              nextActions[gIdx] = val;
                              return { ...r, actions: nextActions };
                            });
                          }}
                        >
                          {choices.map((act) => (
                            <option key={act} value={act}>
                              {act}
                            </option>
                          ))}
                        </select>
                      </div>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      <section className="card">
        <h2>
          <span>Config Export &amp; Raw File</span>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button
              type="button"
              onClick={async () => {
                await navigator.clipboard.writeText(cfgText);
                setCopied(true);
                setTimeout(() => setCopied(false), 1200);
              }}
            >
              {copied ? 'Copied!' : 'Copy Config'}
            </button>
            <button
              type="button"
              className="primary"
              onClick={() => downloadBlob(cfgText, 'buttons.cfg', 'text/plain')}
            >
              Download buttons.cfg
            </button>
            <button type="button" onClick={() => setShowRawCfg((prev) => !prev)}>
              {showRawCfg ? 'Hide Raw /buttons.cfg' : 'Show Raw /buttons.cfg'}
            </button>
          </div>
        </h2>

        <p style={{ margin: 0, fontSize: '0.83rem', color: 'var(--muted)' }}>
          Format: <code>&lt;gpio&gt;:&lt;single&gt;,&lt;double&gt;,&lt;triple&gt;,&lt;long&gt;</code> and{' '}
          <code>combo+&lt;gpioA&gt;+&lt;gpioB&gt;[+...]:&lt;single&gt;,&lt;double&gt;,&lt;triple&gt;,&lt;long&gt;</code>
        </p>

        {showRawCfg && <pre style={{ marginTop: 12 }}>{cfgText}</pre>}
      </section>
    </>
  );
};
