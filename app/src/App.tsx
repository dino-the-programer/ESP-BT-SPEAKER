import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AudioSlotsCard } from './components/AudioSlotsCard';
import { BleInterfaceCard } from './components/BleInterfaceCard';
import { ButtonsConfigCard } from './components/ButtonsConfigCard';
import { FlasherCard } from './components/FlasherCard';
import { ParametricEqCard } from './components/ParametricEqCard';
import { StorageBudgetCard } from './components/StorageBudgetCard';
import { WaveformEditorCard } from './components/WaveformEditorCard';
import { APP_NAME, createInitialSlots, TARGET_RATE } from './constants/ble';
import { useBleStudio } from './hooks/useBleStudio';
import { useThemePalette } from './theme/palette';
import type {
  AudioSlot,
  ButtonConfigRow,
  CfgSourceState,
  EqSourceState,
  EqState,
  SlotKey
} from './types/studio';
import {
  decodePcm16ToAudioBuffer,
  encodeSlotToPcm16,
  resampleTo44kStereo
} from './utils/audioPcm';
import {
  buildButtonsCfgText,
  buildEqCfgText,
  parseButtonsCfgText,
  parseEqCfgText
} from './utils/cfgParser';

type NavTab = 'home' | 'equalizer' | 'audio' | 'buttons' | 'firmware' | 'developer';

const NAV_ITEMS: Array<{ id: NavTab; label: string; icon: string }> = [
  { id: 'home', label: 'Home', icon: '⌂' },
  { id: 'equalizer', label: 'Equalizer', icon: '🎚' },
  { id: 'audio', label: 'Audio & Files', icon: '♫' },
  { id: 'buttons', label: 'Buttons', icon: '◉' },
  { id: 'firmware', label: 'Firmware', icon: '⚡' },
  { id: 'developer', label: 'Developer Mode', icon: '⚙' }
];

const encoder = new TextEncoder();
const decoder = new TextDecoder();

export const App: React.FC = () => {
  const { mode, toggleTheme } = useThemePalette();
  const [activeTab, setActiveTab] = useState<NavTab>('home');
  const [slots, setSlots] = useState<Record<SlotKey, AudioSlot>>(createInitialSlots);
  const [activeSlotKey, setActiveSlotKey] = useState<SlotKey>('bt_start');
  const [isPlayingPreview, setIsPlayingPreview] = useState(false);

  const [cfgRows, setCfgRows] = useState<ButtonConfigRow[]>([]);
  const [cfgSource, setCfgSource] = useState<CfgSourceState>('unloaded');
  const [cfgBadgeOverride, setCfgBadgeOverride] = useState<string | undefined>();

  const [eqState, setEqState] = useState<EqState>({ pregain: 0, bypass: false, bands: [] });
  const [eqSource, setEqSource] = useState<EqSourceState>('unloaded');
  const [eqBadgeOverride, setEqBadgeOverride] = useState<string | undefined>();

  const [btName, setBtName] = useState('');
  const [homeVol, setHomeVol] = useState(100);

  const audioCtxRef = useRef<AudioContext | null>(null);
  const previewSourceRef = useRef<AudioBufferSourceNode | null>(null);
  const volTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const syncAfterConnectRef = useRef<() => Promise<void>>(async () => {});

  const ble = useBleStudio(async () => {
    await syncAfterConnectRef.current();
  });

  useEffect(() => {
    document.title = APP_NAME;
  }, []);

  useEffect(() => {
    if (ble.telemetry.vol !== undefined) {
      setHomeVol(ble.telemetry.vol);
    }
  }, [ble.telemetry.vol]);

  const getAudioContext = useCallback((): AudioContext => {
    if (!audioCtxRef.current) {
      const Ctx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      audioCtxRef.current = new Ctx();
    }
    return audioCtxRef.current;
  }, []);

  const stopPlayback = useCallback(() => {
    if (previewSourceRef.current) {
      try {
        previewSourceRef.current.stop();
      } catch {
        // ignore already stopped
      }
      previewSourceRef.current.disconnect();
      previewSourceRef.current = null;
    }
    setIsPlayingPreview(false);
  }, []);

  useEffect(() => {
    if (ble.telemetry.eqBypass !== undefined) {
      setEqState((prev) =>
        prev.bypass === ble.telemetry.eqBypass
          ? prev
          : { ...prev, bypass: Boolean(ble.telemetry.eqBypass) }
      );
    }
  }, [ble.telemetry.eqBypass]);

  const loadButtonsCfgFromEsp = useCallback(async () => {
    try {
      const bytes = await ble.fetchBytesFromLittleFS('/buttons.cfg');
      const parsed = parseButtonsCfgText(decoder.decode(bytes));
      setCfgRows(parsed);
      setCfgSource('esp32');
      setCfgBadgeOverride(undefined);
      ble.logBle(`Loaded /buttons.cfg from ESP32 (${parsed.length} row(s))`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg === 'NOT_FOUND') {
        setCfgRows([
          { type: 'single', gpios: [13], actions: ['PLAY_PAUSE', 'NEXT_TRACK', 'PREV_TRACK', 'VOLUME_UP'] }
        ]);
        setCfgSource('fallback');
        setCfgBadgeOverride(undefined);
        ble.logBle('No /buttons.cfg on ESP32; showing firmware fallback (GPIO 13)');
      } else {
        ble.logBle(`Failed to load /buttons.cfg: ${msg}`);
        ble.setTransferStatus(`buttons.cfg: ${msg}`);
      }
    }
  }, [ble]);

  const loadEqCfgFromEsp = useCallback(async () => {
    try {
      const bytes = await ble.fetchBytesFromLittleFS('/eq.cfg');
      const parsed = parseEqCfgText(decoder.decode(bytes));
      setEqState(parsed);
      setEqSource('esp32');
      setEqBadgeOverride(undefined);
      ble.logBle(`Loaded /eq.cfg from ESP32 (${parsed.bands.length} band(s))`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg === 'NOT_FOUND') {
        setEqSource('unloaded');
        setEqBadgeOverride('No /eq.cfg on ESP32');
        ble.logBle('No /eq.cfg found on ESP32');
      } else {
        ble.logBle(`Failed to load /eq.cfg: ${msg}`);
        ble.setTransferStatus(`eq.cfg: ${msg}`);
      }
    }
  }, [ble]);

  const loadBtNameFromEsp = useCallback(async () => {
    try {
      const bytes = await ble.fetchBytesFromLittleFS('/bt_name.txt');
      const name = decoder.decode(bytes).trim();
      if (name) {
        setBtName(name);
        ble.logBle(`Loaded /bt_name.txt: ${name}`);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg !== 'NOT_FOUND') {
        ble.logBle(`Failed to load /bt_name.txt: ${msg}`);
      }
    }
  }, [ble]);

  syncAfterConnectRef.current = async () => {
    await ble.listLittleFSFiles();
    await loadButtonsCfgFromEsp();
    await loadEqCfgFromEsp();
    await loadBtNameFromEsp();
  };

  const fetchSlotFromEsp = useCallback(
    async (slotKey: SlotKey, silentIfMissing = false): Promise<boolean> => {
      const slot = slots[slotKey];
      try {
        const bytes = await ble.fetchBytesFromLittleFS(`/${slot.filename}`);
        if (activeSlotKey === slotKey) stopPlayback();
        const buf = decodePcm16ToAudioBuffer(bytes, getAudioContext());
        setSlots((prev) => ({
          ...prev,
          [slotKey]: {
            ...prev[slotKey],
            buffer: buf,
            trimStart: 0,
            trimEnd: 1,
            fadeMs: 0,
            gainPct: 100
          }
        }));
        setActiveSlotKey(slotKey);
        return true;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (silentIfMissing && msg === 'NOT_FOUND') return false;
        ble.logBle(`Fetch /${slot.filename} failed: ${msg}`);
        ble.setTransferStatus(`/${slot.filename}: ${msg}`);
        return false;
      }
    },
    [activeSlotKey, ble, getAudioContext, slots, stopPlayback]
  );

  const uploadSlotToEsp = useCallback(
    async (slotKey: SlotKey) => {
      const slot = slots[slotKey];
      if (!slot.buffer) return;
      const ok = await ble.uploadBytesToLittleFS(`/${slot.filename}`, encodeSlotToPcm16(slot));
      if (ok && ble.canFetch) await ble.listLittleFSFiles();
    },
    [ble, slots]
  );

  const uploadButtonsCfgToEsp = useCallback(async () => {
    const ok = await ble.uploadBytesToLittleFS('/buttons.cfg', encoder.encode(buildButtonsCfgText(cfgRows)));
    if (ok) {
      setCfgSource('esp32');
      setCfgBadgeOverride('Synced with ESP32 /buttons.cfg');
      if (ble.canFetch) await ble.listLittleFSFiles();
    }
  }, [ble, cfgRows]);

  const uploadEqCfgToEsp = useCallback(async () => {
    const ok = await ble.uploadBytesToLittleFS('/eq.cfg', encoder.encode(buildEqCfgText(eqState)));
    if (ok) {
      setEqSource('esp32');
      setEqBadgeOverride('Synced with ESP32 /eq.cfg');
      if (ble.canFetch) await ble.listLittleFSFiles();
    }
  }, [ble, eqState]);

  const handleLoadAudioFile = useCallback(
    async (file: File) => {
      stopPlayback();
      try {
        const arr = await file.arrayBuffer();
        const rendered = await resampleTo44kStereo(arr, getAudioContext());
        setSlots((prev) => ({
          ...prev,
          [activeSlotKey]: {
            ...prev[activeSlotKey],
            buffer: rendered,
            trimStart: 0,
            trimEnd: 1
          }
        }));
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        alert(`Could not decode audio file: ${msg}`);
      }
    },
    [activeSlotKey, getAudioContext, stopPlayback]
  );

  const handleTogglePreview = useCallback(async () => {
    if (previewSourceRef.current) {
      stopPlayback();
      return;
    }
    const slot = slots[activeSlotKey];
    if (!slot.buffer) return;

    const ctx = getAudioContext();
    if (ctx.state === 'suspended') await ctx.resume();

    const pcm = encodeSlotToPcm16(slot);
    const frames = pcm.length / 4;
    if (frames <= 0) return;

    const playBuf = ctx.createBuffer(2, frames, TARGET_RATE);
    const lOut = playBuf.getChannelData(0);
    const rOut = playBuf.getChannelData(1);
    const view = new DataView(pcm.buffer);
    for (let i = 0; i < frames; i++) {
      lOut[i] = view.getInt16(i * 4, true) / 32768;
      rOut[i] = view.getInt16(i * 4 + 2, true) / 32768;
    }

    const src = ctx.createBufferSource();
    src.buffer = playBuf;
    src.connect(ctx.destination);
    src.onended = () => {
      if (previewSourceRef.current === src) stopPlayback();
    };
    previewSourceRef.current = src;
    setIsPlayingPreview(true);
    src.start(0);
  }, [activeSlotKey, getAudioContext, slots, stopPlayback]);

  const activeSlot = slots[activeSlotKey];

  return (
    <div className="app-shell">
      {/* Desktop Sidebar */}
      <aside className="sidebar">
        <div>
          <div className="brand">
            <div className="brand-icon">♫</div>
            <div>
              <div className="brand-title">{APP_NAME}</div>
              <div className="brand-sub">Speaker Companion</div>
            </div>
          </div>
          <nav className="nav-list">
            {NAV_ITEMS.map((item) => (
              <button
                key={item.id}
                type="button"
                className={`nav-item${activeTab === item.id ? ' active' : ''}`}
                onClick={() => setActiveTab(item.id)}
              >
                <span>{item.icon}</span>
                <span>{item.label}</span>
              </button>
            ))}
          </nav>
        </div>

        <div className="sidebar-footer">
          <div style={{ fontWeight: 700, color: 'var(--text)', marginBottom: 4 }}>
            ESP32 A2DP + BLE
          </div>
          <div>Connect &bull; Control &bull; Enjoy</div>
        </div>
      </aside>

      {/* Main Content */}
      <main className="main-content">
        <div className="container">
          {/* Hero Banner */}
          <div className="hero-banner">
            <div>
              <h1 className="hero-title">
                {ble.connected ? 'Speaker Connected' : 'Your sound, your way'}
              </h1>
              <p className="hero-sub">
                {ble.connected
                  ? `${ble.deviceName || 'ESP32_DAC_Speaker'} • ${ble.transferStatus}`
                  : 'Connect over Web Bluetooth to control playback, EQ, chimes & buttons'}
              </p>
            </div>

            <div className="hero-status-row">
              <button
                type="button"
                onClick={toggleTheme}
                title={mode === 'dark' ? 'Switch to Light Theme' : 'Switch to Dark Theme'}
                aria-label={mode === 'dark' ? 'Switch to Light Theme' : 'Switch to Dark Theme'}
              >
                {mode === 'dark' ? '☀ Light' : '🌙 Dark'}
              </button>
              <span className="status-pill">
                <span className={`status-dot${ble.connected ? ' connected' : ''}`} />
                {ble.connected ? 'BLE Online' : 'Disconnected'}
              </span>
              {ble.telemetry.heap !== undefined && (
                <span className="status-pill">
                  Heap {(ble.telemetry.heap / 1024).toFixed(0)} KB
                </span>
              )}
              {!ble.connected ? (
                <button
                  type="button"
                  className="primary"
                  onClick={ble.connectBle}
                  disabled={ble.busy}
                >
                  Connect BLE
                </button>
              ) : (
                <button type="button" className="danger" onClick={ble.disconnectBle}>
                  Disconnect
                </button>
              )}
            </div>
          </div>

          <div className={activeTab === 'home' ? undefined : 'hidden'} style={{ display: 'grid', gap: 18 }}>
            <div className="dashboard-grid">
                {/* Now Playing Card */}
                <section className="card">
                  <h2>
                    <span>Now Playing</span>
                    <span className="badge">
                      {ble.telemetry.connected ? 'A2DP Active' : 'A2DP Idle'}
                    </span>
                  </h2>

                  <div className="now-playing-box">
                    <div className="album-art">♫</div>
                    <div className="track-meta">
                      <div className="track-title">{ble.telemetry.title || 'No Track Metadata'}</div>
                      <div className="track-artist">{ble.telemetry.artist || 'Connect phone via Bluetooth'}</div>
                    </div>
                  </div>

                  <div className="transport-bar">
                    <button
                      type="button"
                      disabled={!ble.connected || ble.busy}
                      onClick={() => void ble.sendBleCommand('PREV')}
                    >
                      ⏮
                    </button>
                    <button
                      type="button"
                      className="transport-play"
                      disabled={!ble.connected || ble.busy}
                      onClick={() => void ble.sendBleCommand('PLAY_PAUSE')}
                    >
                      {ble.telemetry.playing ? '❚❚' : '▶'}
                    </button>
                    <button
                      type="button"
                      disabled={!ble.connected || ble.busy}
                      onClick={() => void ble.sendBleCommand('NEXT')}
                    >
                      ⏭
                    </button>
                  </div>

                  <div className="control-box">
                    <label>
                      Volume{' '}
                      <span className="val">
                        {homeVol} ({Math.round((homeVol / 127) * 100)}%)
                      </span>
                    </label>
                    <input
                      type="range"
                      min={0}
                      max={127}
                      value={homeVol}
                      disabled={!ble.connected || ble.busy}
                      onChange={(e) => {
                        const v = Number(e.target.value);
                        setHomeVol(v);
                        if (volTimerRef.current) clearTimeout(volTimerRef.current);
                        volTimerRef.current = setTimeout(() => {
                          void ble.sendBleCommand(`VOL:${v}`);
                        }, 60);
                      }}
                    />
                  </div>
                </section>

                {/* Quick Equalizer Card */}
                <ParametricEqCard
                  compact
                  eqState={eqState}
                  sourceState={eqSource}
                  customBadgeText={eqBadgeOverride}
                  bleConnected={ble.connected}
                  bleBusy={ble.busy}
                  canFetch={ble.canFetch}
                  onChangeEq={(next, nextSource) => {
                    setEqState(next);
                    if (nextSource) {
                      setEqSource(nextSource);
                      setEqBadgeOverride(undefined);
                    }
                  }}
                  onSendCmd={ble.sendBleCommand}
                  onLoadFromEsp={loadEqCfgFromEsp}
                  onUploadToEsp={uploadEqCfgToEsp}
                />
              </div>

          </div>

          <div className={activeTab === 'equalizer' ? undefined : 'hidden'} style={{ display: 'grid', gap: 18 }}>
            <ParametricEqCard
              eqState={eqState}
              sourceState={eqSource}
              customBadgeText={eqBadgeOverride}
              bleConnected={ble.connected}
              bleBusy={ble.busy}
              canFetch={ble.canFetch}
              onChangeEq={(next, nextSource) => {
                setEqState(next);
                if (nextSource) {
                  setEqSource(nextSource);
                  setEqBadgeOverride(undefined);
                }
              }}
              onSendCmd={ble.sendBleCommand}
              onLoadFromEsp={loadEqCfgFromEsp}
              onUploadToEsp={uploadEqCfgToEsp}
            />
          </div>

          <div className={activeTab === 'audio' ? undefined : 'hidden'} style={{ display: 'grid', gap: 18 }}>
            <AudioSlotsCard
                slots={slots}
                activeSlotKey={activeSlotKey}
                bleConnected={ble.connected}
                bleBusy={ble.busy}
                canFetch={ble.canFetch}
                onSelectSlot={(key) => {
                  if (activeSlotKey !== key) {
                    stopPlayback();
                    setActiveSlotKey(key);
                  }
                }}
                onFetchSlot={(key) => fetchSlotFromEsp(key)}
                onFetchAllSlots={async () => {
                  for (const key of Object.keys(slots) as SlotKey[]) {
                    await fetchSlotFromEsp(key, true);
                  }
                }}
                onUploadSlot={uploadSlotToEsp}
                onClearSlot={(key) => {
                  if (activeSlotKey === key) stopPlayback();
                  setSlots((prev) => ({
                    ...prev,
                    [key]: { ...prev[key], buffer: null }
                  }));
                }}
              />

              <WaveformEditorCard
                slot={activeSlot}
                bleConnected={ble.connected}
                bleBusy={ble.busy}
                isPlaying={isPlayingPreview}
                onTogglePreview={() => void handleTogglePreview()}
                onResetTrim={() => {
                  stopPlayback();
                  setSlots((prev) => ({
                    ...prev,
                    [activeSlotKey]: { ...prev[activeSlotKey], trimStart: 0, trimEnd: 1 }
                  }));
                }}
                onUploadSlot={() => uploadSlotToEsp(activeSlotKey)}
                onLoadFile={handleLoadAudioFile}
                onUpdateSlot={(patch) => {
                  if (patch.trimStart !== undefined || patch.trimEnd !== undefined) stopPlayback();
                  setSlots((prev) => ({
                    ...prev,
                    [activeSlotKey]: { ...prev[activeSlotKey], ...patch }
                  }));
                }}
              />

              <StorageBudgetCard slots={slots} cfgRows={cfgRows} />
          </div>

          <div className={activeTab === 'buttons' ? undefined : 'hidden'} style={{ display: 'grid', gap: 18 }}>
            <ButtonsConfigCard
              cfgRows={cfgRows}
              sourceState={cfgSource}
              customBadgeText={cfgBadgeOverride}
              bleConnected={ble.connected}
              bleBusy={ble.busy}
              canFetch={ble.canFetch}
              onChangeRows={(rows, nextSource) => {
                setCfgRows(rows);
                if (nextSource) {
                  setCfgSource(nextSource);
                  setCfgBadgeOverride(undefined);
                }
              }}
              onLoadFromEsp={loadButtonsCfgFromEsp}
              onUploadToEsp={uploadButtonsCfgToEsp}
            />
          </div>

          <div className={activeTab === 'firmware' ? undefined : 'hidden'} style={{ display: 'grid', gap: 18 }}>
            <FlasherCard
              defaultBtName={btName}
              uiButtonsCfgText={buildButtonsCfgText(cfgRows)}
              uiEqCfgText={buildEqCfgText(eqState)}
            />
          </div>

          <div className={activeTab === 'developer' ? undefined : 'hidden'} style={{ display: 'grid', gap: 18 }}>
              <BleInterfaceCard
                connected={ble.connected}
                deviceName={ble.deviceName}
                busy={ble.busy}
                canFetch={ble.canFetch}
                transferStatus={ble.transferStatus}
                telemetry={ble.telemetry}
                remoteFiles={ble.remoteFiles}
                logs={ble.logs}
                btName={btName}
                onBtNameChange={setBtName}
                onConnect={ble.connectBle}
                onDisconnect={ble.disconnectBle}
                onSendCmd={ble.sendBleCommand}
                onUploadFile={async (p, b) => {
                  await ble.uploadBytesToLittleFS(p, b);
                }}
                onFetchFile={ble.fetchBytesFromLittleFS}
                onListFiles={ble.listLittleFSFiles}
                onUploadButtonsCfg={uploadButtonsCfgToEsp}
                onDeletePath={ble.deleteRemotePath}
                onLoadConfigIntoUi={async (path) => {
                  if (path === '/buttons.cfg') await loadButtonsCfgFromEsp();
                  else if (path === '/eq.cfg') await loadEqCfgFromEsp();
                  else if (path === '/bt_name.txt') await loadBtNameFromEsp();
                }}
                onLoadSlotFromEsp={(key) => fetchSlotFromEsp(key)}
                onLog={ble.logBle}
                onSetTransferStatus={ble.setTransferStatus}
              />
          </div>
        </div>
      </main>

      {/* Mobile Bottom Nav */}
      <nav className="mobile-nav">
        {NAV_ITEMS.map((item) => (
          <button
            key={item.id}
            type="button"
            className={activeTab === item.id ? 'active' : undefined}
            onClick={() => setActiveTab(item.id)}
          >
            <span style={{ fontSize: '1.05rem' }}>{item.icon}</span>
            <span>{item.label}</span>
          </button>
        ))}
      </nav>
    </div>
  );
};

export default App;
