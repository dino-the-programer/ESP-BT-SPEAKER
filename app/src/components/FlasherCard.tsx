import React, { useEffect, useState } from 'react';
import { downloadBlob, formatBytes } from '../utils/audioPcm';
import { flashEsp32Images, isWebSerialSupported, type FlashImagePart } from '../utils/espFlasher';
import {
  buildLittleFsImage,
  fetchBinaryAsset,
  fetchFirmwareManifest,
  fetchFirmwareVersions,
  type FirmwareManifest
} from '../utils/littlefsBuilder';

interface FlasherCardProps {
  defaultBtName: string;
  uiButtonsCfgText?: string;
  uiEqCfgText?: string;
}

const encoder = new TextEncoder();

export const FlasherCard: React.FC<FlasherCardProps> = ({
  defaultBtName,
  uiButtonsCfgText,
  uiEqCfgText
}) => {
  const [manifest, setManifest] = useState<FirmwareManifest | null>(null);
  const [versions, setVersions] = useState<string[]>([]);
  const [selectedVersion, setSelectedVersion] = useState<string>('latest');
  const [selectedBoardId, setSelectedBoardId] = useState<string>('');
  const [manifestError, setManifestError] = useState<string>('');
  const [btName, setBtName] = useState<string>(defaultBtName || 'ESP32_DAC_Speaker');
  const [flashModeChoice, setFlashModeChoice] = useState<'full' | 'littlefs-only'>('full');
  const [useUiConfigs, setUseUiConfigs] = useState<boolean>(false);
  const [baudrate, setBaudrate] = useState<number>(460800);
  const [flashing, setFlashing] = useState<boolean>(false);
  const [progressPct, setProgressPct] = useState<number>(0);
  const [progressLabel, setProgressLabel] = useState<string>('Ready');
  const [logs, setLogs] = useState<string[]>([]);

  const webSerialOk = isWebSerialSupported();

  const appendLog = (msg: string) => {
    setLogs((prev) => [...prev.slice(-80), `[${new Date().toLocaleTimeString()}] ${msg}`]);
  };

  useEffect(() => {
    void fetchFirmwareVersions().then(setVersions);
  }, []);

  useEffect(() => {
    fetchFirmwareManifest(selectedVersion)
      .then((m) => {
        setManifest(m);
        if (m.boards.length > 0) {
          setSelectedBoardId((prev) => prev || m.boards[0].id);
        }
        setManifestError('');
      })
      .catch((err) => {
        setManifestError(err instanceof Error ? err.message : String(err));
      });
  }, [selectedVersion]);

  const selectedBoard =
    manifest?.boards.find((b) => b.id === selectedBoardId) ?? manifest?.boards[0] ?? null;

  const buildCurrentLittleFs = async (m: FirmwareManifest): Promise<Uint8Array> => {
    if (!selectedBoard) throw new Error('No target board selected');
    const overrides: Record<string, Uint8Array> = {};
    if (useUiConfigs) {
      if (uiButtonsCfgText) overrides['/buttons.cfg'] = encoder.encode(uiButtonsCfgText);
      if (uiEqCfgText) overrides['/eq.cfg'] = encoder.encode(uiEqCfgText);
    }
    return buildLittleFsImage(selectedBoard, m.littlefsFiles, {
      btName,
      overrides,
      onLog: appendLog
    });
  };

  const handleFlash = async () => {
    if (!manifest || !selectedBoard) return;
    setFlashing(true);
    setProgressPct(0);
    setLogs([]);

    try {
      setProgressLabel('Building littlefs.bin in browser...');
      appendLog(`Target board: ${selectedBoard.name} (${manifest.version})`);
      appendLog('Building littlefs.bin from /data/ assets...');
      const littleFsBin = await buildCurrentLittleFs(manifest);
      appendLog(`Built littlefs.bin (${formatBytes(littleFsBin.length)})`);

      const parts: FlashImagePart[] = [];
      if (flashModeChoice === 'full') {
        setProgressLabel('Downloading firmware binaries...');
        for (const fwPart of selectedBoard.firmwareParts) {
          appendLog(`Fetching ${fwPart.label} (${fwPart.url})...`);
          const data = await fetchBinaryAsset(fwPart.url);
          parts.push({
            label: fwPart.label,
            address: fwPart.address,
            data
          });
        }
      }

      parts.push({
        label: 'LittleFS (/data)',
        address: selectedBoard.littlefs.address,
        data: littleFsBin
      });

      setProgressLabel('Select ESP32 USB Serial port...');
      const chip = await flashEsp32Images(parts, {
        baudrate,
        flashMode: selectedBoard.flashMode,
        flashFreq: selectedBoard.flashFreq,
        flashSize: selectedBoard.flashSize,
        onProgress: (info) => {
          setProgressPct(info.percent);
          setProgressLabel(`Flashing ${info.label}: ${info.percent}%`);
        },
        onLog: appendLog
      });

      setProgressPct(100);
      setProgressLabel(`Done! ${chip} flashed and rebooted.`);
      appendLog(`Success: ${chip} flashed with BT name "${btName.trim() || 'default'}"`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      appendLog(`Error: ${msg}`);
      setProgressLabel(`Failed: ${msg}`);
    } finally {
      setFlashing(false);
    }
  };

  const handleDownloadLittleFs = async () => {
    if (!manifest) return;
    setFlashing(true);
    try {
      setProgressLabel('Building littlefs.bin...');
      const littleFsBin = await buildCurrentLittleFs(manifest);
      downloadBlob(new Uint8Array(littleFsBin), 'littlefs.bin');
      setProgressLabel(`Downloaded littlefs.bin (${formatBytes(littleFsBin.length)})`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      appendLog(`Build error: ${msg}`);
      setProgressLabel(`Failed: ${msg}`);
    } finally {
      setFlashing(false);
    }
  };

  return (
    <section className="card">
      <h2>
        <span>USB Factory Flasher (Firmware + LittleFS)</span>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          {manifest && (
            <span className="badge">
              Firmware {manifest.version}
            </span>
          )}
          <span className="badge">
            {webSerialOk ? 'WebSerial Ready' : 'Use Chrome / Edge'}
          </span>
        </div>
      </h2>

      {manifestError && (
        <div className="cfg-empty" style={{ marginBottom: 12 }}>
          {manifestError}
        </div>
      )}

      <div className="form-grid" style={{ marginBottom: 12 }}>
        <div className="field-group">
          <label className="field-label">Firmware Version</label>
          <select
            value={selectedVersion}
            onChange={(e) => setSelectedVersion(e.target.value)}
            disabled={flashing}
          >
            <option value="latest">Latest</option>
            {versions.map((v) => (
              <option key={v} value={v}>
                {v}
              </option>
            ))}
          </select>
        </div>

        <div className="field-group">
          <label className="field-label">Target Board</label>
          <select
            value={selectedBoard?.id ?? ''}
            onChange={(e) => setSelectedBoardId(e.target.value)}
            disabled={flashing || !manifest}
          >
            {(manifest?.boards ?? []).map((b) => (
              <option key={b.id} value={b.id}>
                {b.name} ({b.id})
              </option>
            ))}
          </select>
        </div>

        <div className="field-group">
          <label className="field-label">Bluetooth Name (/bt_name.txt)</label>
          <input
            type="text"
            maxLength={28}
            placeholder="ESP32_DAC_Speaker"
            value={btName}
            onChange={(e) => setBtName(e.target.value)}
            disabled={flashing}
          />
        </div>

        <div className="field-group">
          <label className="field-label">Flash Mode</label>
          <select
            value={flashModeChoice}
            onChange={(e) => setFlashModeChoice(e.target.value as 'full' | 'littlefs-only')}
            disabled={flashing}
          >
            <option value="full">Firmware + LittleFS (Full Flash)</option>
            <option value="littlefs-only">LittleFS Only (/data + BT Name)</option>
          </select>
        </div>

        <div className="field-group">
          <label className="field-label">Serial Baudrate</label>
          <select
            value={baudrate}
            onChange={(e) => setBaudrate(Number(e.target.value))}
            disabled={flashing}
          >
            <option value={921600}>921600 (Fastest)</option>
            <option value={460800}>460800 (Recommended)</option>
            <option value={115200}>115200 (Safe)</option>
          </select>
        </div>
      </div>

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center', marginBottom: 12 }}>
        <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: '0.82rem', color: 'var(--muted)' }}>
          <input
            type="checkbox"
            checked={useUiConfigs}
            onChange={(e) => setUseUiConfigs(e.target.checked)}
            disabled={flashing}
          />
          Use current UI Buttons &amp; EQ configs instead of defaults
        </label>
      </div>

      {manifest && selectedBoard && (
        <p style={{ margin: '0 0 12px', fontSize: '0.8rem', color: 'var(--muted)' }}>
          Target: <code>{selectedBoard.id}</code> &bull; Version: <code>{manifest.version}</code> &bull; Filesystem:{' '}
          <code>{formatBytes(selectedBoard.littlefs.blockSize * selectedBoard.littlefs.blockCount)}</code> at{' '}
          <code>0x{selectedBoard.littlefs.address.toString(16).toUpperCase()}</code> &bull; Packing{' '}
          <code>{manifest.littlefsFiles.length}</code> files
        </p>
      )}

      <div className="budget-bar-wrap">
        <div className="budget-bar" style={{ width: `${progressPct}%` }} />
      </div>
      <div style={{ fontSize: '0.8rem', color: 'var(--muted)', marginBottom: 12 }}>
        {progressLabel}
      </div>

      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <button
          type="button"
          className="primary"
          disabled={!webSerialOk || !manifest || flashing}
          onClick={() => void handleFlash()}
        >
          {flashing ? 'Flashing...' : 'Build & Flash ESP32 (USB)'}
        </button>
        <button
          type="button"
          disabled={!manifest || flashing}
          onClick={() => void handleDownloadLittleFs()}
        >
          Download littlefs.bin
        </button>
      </div>

      {logs.length > 0 && <pre style={{ marginTop: 12 }}>{logs.join('\n')}</pre>}
    </section>
  );
};
