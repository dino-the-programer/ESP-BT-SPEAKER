import React, { useEffect, useRef, useState } from 'react';
import type { RemoteFileEntry, SlotKey, TelemetryState } from '../types/studio';
import { downloadBlob, formatBytes } from '../utils/audioPcm';

interface BleInterfaceCardProps {
  connected: boolean;
  deviceName: string;
  busy: boolean;
  canFetch: boolean;
  transferStatus: string;
  telemetry: TelemetryState;
  remoteFiles: RemoteFileEntry[];
  logs: string[];
  btName: string;
  onBtNameChange: (name: string) => void;
  onConnect: () => void;
  onDisconnect: () => void;
  onSendCmd: (cmd: string) => void;
  onUploadFile: (remotePath: string, bytes: Uint8Array) => Promise<void>;
  onFetchFile: (remotePath: string) => Promise<Uint8Array>;
  onListFiles: () => Promise<RemoteFileEntry[]>;
  onUploadButtonsCfg: () => Promise<void>;
  onDeletePath: (remotePath: string) => Promise<void>;
  onLoadConfigIntoUi: (path: '/buttons.cfg' | '/eq.cfg' | '/bt_name.txt') => Promise<void>;
  onLoadSlotFromEsp: (slotKey: SlotKey) => Promise<boolean>;
  onLog: (msg: string) => void;
  onSetTransferStatus: (status: string) => void;
}

const SLOT_FILENAMES: Record<string, SlotKey> = {
  '/bt_start.raw': 'bt_start',
  '/connect.raw': 'connect',
  '/disconnect.raw': 'disconnect'
};

export const BleInterfaceCard: React.FC<BleInterfaceCardProps> = ({
  connected,
  deviceName,
  busy,
  canFetch,
  transferStatus,
  telemetry,
  remoteFiles,
  logs,
  btName,
  onBtNameChange,
  onConnect,
  onDisconnect,
  onSendCmd,
  onUploadFile,
  onFetchFile,
  onListFiles,
  onUploadButtonsCfg,
  onDeletePath,
  onLoadConfigIntoUi,
  onLoadSlotFromEsp,
  onLog,
  onSetTransferStatus
}) => {
  const [volInput, setVolInput] = useState<number>(100);
  const [customCmd, setCustomCmd] = useState('');
  const [remotePath, setRemotePath] = useState('/buttons.cfg');
  const [pickedFile, setPickedFile] = useState<File | null>(null);
  const [showLogs, setShowLogs] = useState(false);
  const logRef = useRef<HTMLPreElement | null>(null);

  useEffect(() => {
    if (telemetry.vol !== undefined) {
      setVolInput(telemetry.vol);
    }
  }, [telemetry.vol]);

  useEffect(() => {
    if (logRef.current) {
      logRef.current.scrollTop = logRef.current.scrollHeight;
    }
  }, [logs]);

  const handleSetVol = () => {
    const v = Math.max(0, Math.min(127, Number(volInput) || 0));
    onSendCmd(`VOL:${v}`);
  };

  const handleSetBtName = () => {
    const clean = btName.trim();
    if (clean) onSendCmd(`SET_BT_NAME:${clean}`);
  };

  const handleSendCustom = () => {
    const clean = customCmd.trim();
    if (clean) onSendCmd(clean);
  };

  const handleArbitraryUpload = async () => {
    if (!pickedFile) return;
    const buf = new Uint8Array(await pickedFile.arrayBuffer());
    const target = remotePath.trim() || `/${pickedFile.name}`;
    await onUploadFile(target, buf);
    await onListFiles();
  };

  const handleFetchPath = async () => {
    const target = remotePath.trim();
    if (!target) return;
    try {
      const bytes = await onFetchFile(target);
      const base = target.split('/').pop() || 'file.bin';
      downloadBlob(new Uint8Array(bytes), base);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      onLog(`Fetch failed (${target}): ${msg}`);
      onSetTransferStatus(`Fetch error: ${msg}`);
    }
  };

  const handleDeletePath = async () => {
    const target = remotePath.trim();
    if (!target) return;
    await onDeletePath(target);
    if (canFetch) await onListFiles();
  };

  return (
    <>
      <section className="card">
        <h2>
          <span>BLE Connection &amp; Telemetry</span>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button type="button" className="primary" onClick={onConnect} disabled={connected || busy}>
              Connect BLE
            </button>
            <button type="button" className="danger" onClick={onDisconnect} disabled={!connected}>
              Disconnect BLE
            </button>
          </div>
        </h2>

        <div className="ble-status-bar">
          <div>
            <span className={`status-dot${connected ? ' connected' : ''}`} />
            <strong>{connected ? 'Connected' : 'Disconnected'}</strong>
            {deviceName && (
              <span style={{ color: 'var(--muted)', fontSize: '0.82rem', marginLeft: 8 }}>{deviceName}</span>
            )}
          </div>
          <div style={{ fontFamily: 'var(--mono)', fontSize: '0.78rem', color: 'var(--muted)' }}>
            {transferStatus}
          </div>
        </div>

        <div className="telemetry-grid">
          <div className="stat-box">
            <div className="stat-label">A2DP Sink</div>
            <div className="stat-val">{telemetry.connected === undefined ? '--' : telemetry.connected ? 'Connected' : 'Idle'}</div>
          </div>
          <div className="stat-box">
            <div className="stat-label">Playback</div>
            <div className="stat-val">{telemetry.playing === undefined ? '--' : telemetry.playing ? 'Playing' : 'Paused/Idle'}</div>
          </div>
          <div className="stat-box">
            <div className="stat-label">Volume (0–127)</div>
            <div className="stat-val">
              {telemetry.vol !== undefined ? `${telemetry.vol} (${Math.round((telemetry.vol / 127) * 100)}%)` : '--'}
            </div>
          </div>
          <div className="stat-box">
            <div className="stat-label">Track</div>
            <div className="stat-val">{telemetry.title || '--'}</div>
          </div>
          <div className="stat-box">
            <div className="stat-label">Artist</div>
            <div className="stat-val">{telemetry.artist || '--'}</div>
          </div>
          <div className="stat-box">
            <div className="stat-label">Free Heap</div>
            <div className="stat-val">
              {telemetry.heap !== undefined ? `${(telemetry.heap / 1024).toFixed(1)} KB` : '--'}
            </div>
          </div>
        </div>

        <div className="cmd-bar">
          {[
            ['PLAY_PAUSE', 'Play / Pause'],
            ['PLAY', 'Play'],
            ['PAUSE', 'Pause'],
            ['PREV', 'Prev Track'],
            ['NEXT', 'Next Track'],
            ['VOL_DOWN', 'Vol -'],
            ['VOL_UP', 'Vol +'],
            ['DISCONNECT', 'Disconnect A2DP'],
            ['INIT_BUTTONS', 'Reload Buttons'],
            ['INFO', 'Refresh Info']
          ].map(([cmd, label]) => (
            <button key={cmd} type="button" onClick={() => onSendCmd(cmd)} disabled={!connected || busy}>
              {label}
            </button>
          ))}
          <button type="button" className="danger" onClick={() => onSendCmd('REBOOT')} disabled={!connected || busy}>
            Reboot ESP32
          </button>
        </div>
      </section>

      <section className="card">
        <h2>
          <span>Device Settings &amp; Commands</span>
        </h2>

        <div className="form-grid">
          <div className="field-group">
            <label className="field-label">Volume (0–127)</label>
            <div className="field-row">
              <input
                type="number"
                min={0}
                max={127}
                value={volInput}
                onChange={(e) => setVolInput(Number(e.target.value))}
              />
              <button type="button" onClick={handleSetVol} disabled={!connected || busy}>
                Set VOL
              </button>
            </div>
          </div>

          <div className="field-group">
            <label className="field-label">Bluetooth Name (/bt_name.txt)</label>
            <div className="field-row">
              <input
                type="text"
                placeholder="New BT Name"
                maxLength={28}
                value={btName}
                onChange={(e) => onBtNameChange(e.target.value)}
              />
              <button type="button" onClick={handleSetBtName} disabled={!connected || busy}>
                Save Name
              </button>
            </div>
          </div>

          <div className="field-group">
            <label className="field-label">Custom Trigger Command</label>
            <div className="field-row">
              <input
                type="text"
                placeholder="e.g. INIT_BUTTONS"
                value={customCmd}
                onChange={(e) => setCustomCmd(e.target.value)}
              />
              <button type="button" onClick={handleSendCustom} disabled={!connected || busy}>
                Send Cmd
              </button>
            </div>
          </div>
        </div>
      </section>

      <section className="card">
        <h2>
          <span>LittleFS File Manager</span>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button type="button" onClick={() => void onListFiles()} disabled={!canFetch}>
              List LittleFS
            </button>
            <button type="button" className="success" onClick={() => void onUploadButtonsCfg()} disabled={!connected || busy}>
              Upload buttons.cfg
            </button>
          </div>
        </h2>

        <div className="form-grid" style={{ marginBottom: 12 }}>
          <div className="field-group">
            <label className="field-label">Select Local File</label>
            <div className="field-row">
              <label className="btn-label" htmlFor="bleArbitraryFileInput">
                {pickedFile ? pickedFile.name : 'Choose File'}
              </label>
              <input
                id="bleArbitraryFileInput"
                type="file"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) {
                    setPickedFile(f);
                    setRemotePath(`/${f.name}`);
                  }
                }}
              />
              <button
                type="button"
                className="success"
                onClick={handleArbitraryUpload}
                disabled={!connected || busy || !pickedFile}
              >
                Upload
              </button>
            </div>
          </div>

          <div className="field-group">
            <label className="field-label">Remote LittleFS Path</label>
            <div className="field-row">
              <input
                type="text"
                value={remotePath}
                onChange={(e) => setRemotePath(e.target.value)}
              />
              <button type="button" className="primary" onClick={handleFetchPath} disabled={!canFetch}>
                Fetch
              </button>
              <button type="button" className="danger" onClick={handleDeletePath} disabled={!connected || busy}>
                Delete
              </button>
            </div>
          </div>
        </div>

        {connected && remoteFiles.length > 0 && (
          <div className="file-list">
            {remoteFiles.map((entry) => {
              const slotKey = SLOT_FILENAMES[entry.path];
              const isConfigOrSlot =
                entry.path === '/buttons.cfg' ||
                entry.path === '/eq.cfg' ||
                entry.path === '/bt_name.txt' ||
                Boolean(slotKey);
              return (
                <div key={entry.path} className="file-item">
                  <div className="file-item-meta">
                    <span>{entry.path}</span>
                    <span className="file-item-size">{formatBytes(entry.size)}</span>
                  </div>
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                    {isConfigOrSlot && (
                      <button
                        type="button"
                        disabled={busy || !canFetch}
                        onClick={() => {
                          if (slotKey) {
                            void onLoadSlotFromEsp(slotKey);
                          } else if (entry.path === '/buttons.cfg' || entry.path === '/eq.cfg' || entry.path === '/bt_name.txt') {
                            void onLoadConfigIntoUi(entry.path);
                          }
                        }}
                      >
                        {slotKey ? 'Load into Slot' : 'Load into UI'}
                      </button>
                    )}
                    <button
                      type="button"
                      className="primary"
                      disabled={busy || !canFetch}
                      onClick={async () => {
                        try {
                          const bytes = await onFetchFile(entry.path);
                          const base = entry.path.split('/').pop() || 'file.bin';
                          downloadBlob(new Uint8Array(bytes), base);
                        } catch (err) {
                          const msg = err instanceof Error ? err.message : String(err);
                          onLog(`Fetch failed (${entry.path}): ${msg}`);
                          onSetTransferStatus('Fetch error');
                        }
                      }}
                    >
                      Download
                    </button>
                    <button
                      type="button"
                      className="danger"
                      disabled={busy}
                      onClick={async () => {
                        await onDeletePath(entry.path);
                        await onListFiles();
                      }}
                    >
                      Delete
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      <section className="card">
        <h2>
          <span>BLE Console Log ({logs.length})</span>
          <button type="button" onClick={() => setShowLogs((prev) => !prev)}>
            {showLogs ? 'Hide Console Log' : 'Show Console Log'}
          </button>
        </h2>
        {showLogs && <pre ref={logRef}>{logs.join('\n')}</pre>}
      </section>
    </>
  );
};
