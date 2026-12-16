import { useCallback, useRef, useState } from 'react';
import {
  BLE_CHUNK_SIZE,
  CHR_FILE_DATA_UUID,
  CHR_FILE_META_UUID,
  CHR_FILE_READ_UUID,
  CHR_INFO_DATA_UUID,
  CHR_TRIG_CMD_UUID,
  SVC_FILE_UUID,
  SVC_INFO_UUID,
  SVC_TRIG_UUID
} from '../constants/ble';
import type { RemoteFileEntry, TelemetryState } from '../types/studio';

interface ActiveDownload {
  path: string;
  label: string;
  expectedSize: number | null;
  chunks: Uint8Array[];
  received: number;
  resolve: (bytes: Uint8Array) => void;
  reject: (err: Error) => void;
  timer: ReturnType<typeof setTimeout> | null;
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();

export function useBleStudio(onAfterConnect?: () => Promise<void>) {
  const [connected, setConnected] = useState(false);
  const [deviceName, setDeviceName] = useState('');
  const [busy, setBusy] = useState(false);
  const [canFetch, setCanFetch] = useState(false);
  const [transferStatus, setTransferStatus] = useState('Idle');
  const [telemetry, setTelemetry] = useState<TelemetryState>({});
  const [remoteFiles, setRemoteFiles] = useState<RemoteFileEntry[]>([]);
  const [logs, setLogs] = useState<string[]>([
    'BLE log ready. Use Chrome/Edge over HTTPS or localhost with Web Bluetooth enabled.'
  ]);

  const deviceRef = useRef<BluetoothDevice | null>(null);
  const chrMetaRef = useRef<BluetoothRemoteGATTCharacteristic | null>(null);
  const chrDataRef = useRef<BluetoothRemoteGATTCharacteristic | null>(null);
  const chrReadRef = useRef<BluetoothRemoteGATTCharacteristic | null>(null);
  const chrTrigRef = useRef<BluetoothRemoteGATTCharacteristic | null>(null);
  const chrInfoRef = useRef<BluetoothRemoteGATTCharacteristic | null>(null);
  const downloadRef = useRef<ActiveDownload | null>(null);
  const onAfterConnectRef = useRef(onAfterConnect);
  onAfterConnectRef.current = onAfterConnect;

  const logBle = useCallback((msg: string) => {
    const ts = new Date().toLocaleTimeString();
    setLogs((prev) => [...prev.slice(-200), `[${ts}] ${msg}`]);
  }, []);

  const applyTelemetryJson = useCallback(
    (rawText: string) => {
      try {
        const obj = JSON.parse(rawText) as TelemetryState;
        setTelemetry(obj);
      } catch {
        logBle(`Info parse note: ${rawText}`);
      }
    },
    [logBle]
  );

  const finishActiveDownload = useCallback(() => {
    const dl = downloadRef.current;
    if (!dl) return;
    downloadRef.current = null;
    if (dl.timer) clearTimeout(dl.timer);
    const total = dl.expectedSize ?? dl.received;
    const out = new Uint8Array(total);
    let offset = 0;
    for (const chunk of dl.chunks) {
      const take = Math.min(chunk.length, total - offset);
      if (take > 0) {
        out.set(chunk.subarray(0, take), offset);
        offset += take;
      }
    }
    dl.resolve(out);
  }, []);

  const resetDownloadTimeout = useCallback(() => {
    const dl = downloadRef.current;
    if (!dl) return;
    if (dl.timer) clearTimeout(dl.timer);
    dl.timer = setTimeout(() => {
      if (downloadRef.current === dl) {
        downloadRef.current = null;
        dl.reject(new Error(`Timeout fetching ${dl.path}`));
      }
    }, 12000);
  }, []);

  const handleFileMetaNotification = useCallback(
    (event: Event) => {
      const target = event.target as BluetoothRemoteGATTCharacteristic;
      if (!target.value) return;
      const msg = decoder.decode(target.value).trim();
      const dl = downloadRef.current;
      if (!dl) return;
      if (msg.startsWith('M:')) {
        const size = Number(msg.slice(2));
        if (!Number.isFinite(size) || size < 0) return;
        dl.expectedSize = size;
        resetDownloadTimeout();
        setTransferStatus(`Fetching ${dl.label} (0%)`);
        if (size === 0 || dl.received >= size) {
          finishActiveDownload();
        }
      } else if (msg.startsWith('E:')) {
        const reason = msg.slice(2) || 'ERROR';
        downloadRef.current = null;
        if (dl.timer) clearTimeout(dl.timer);
        dl.reject(new Error(reason));
      }
    },
    [finishActiveDownload, resetDownloadTimeout]
  );

  const handleFileReadIndication = useCallback(
    (event: Event) => {
      const dl = downloadRef.current;
      if (!dl) return;
      const target = event.target as BluetoothRemoteGATTCharacteristic;
      const dv = target.value;
      if (!dv) return;
      const chunk = new Uint8Array(dv.buffer, dv.byteOffset, dv.byteLength).slice();
      dl.chunks.push(chunk);
      dl.received += chunk.length;
      resetDownloadTimeout();

      if (dl.expectedSize !== null && dl.expectedSize > 0) {
        const pct = Math.min(100, Math.round((dl.received / dl.expectedSize) * 100));
        setTransferStatus(`Fetching ${dl.label} (${pct}%)`);
        if (dl.received >= dl.expectedSize) {
          finishActiveDownload();
        }
      }
    },
    [finishActiveDownload, resetDownloadTimeout]
  );

  const writeMeta = useCallback(async (metaStr: string) => {
    const chr = chrMetaRef.current;
    if (!chr) throw new Error('File metadata characteristic not ready');
    const bytes = encoder.encode(metaStr);
    if (chr.properties.writeWithoutResponse) {
      await chr.writeValueWithoutResponse(bytes);
    } else {
      await chr.writeValueWithResponse(bytes);
    }
  }, []);

  const writeDataChunk = useCallback(async (chunk: Uint8Array) => {
    const chr = chrDataRef.current;
    if (!chr) throw new Error('File data characteristic not ready');
    const copy = new Uint8Array(chunk);
    if (chr.properties.write) {
      await chr.writeValueWithResponse(copy);
    } else {
      await chr.writeValueWithoutResponse(copy);
    }
  }, []);

  const runBleFetchCommand = useCallback(
    async (metaCommand: string, label: string): Promise<Uint8Array> => {
      if (!deviceRef.current?.gatt?.connected || !chrMetaRef.current || !chrReadRef.current) {
        throw new Error('BLE File Fetch not connected');
      }
      if (downloadRef.current) {
        throw new Error('Another BLE fetch is already in progress');
      }
      setBusy(true);
      try {
        const bytes = await new Promise<Uint8Array>((resolve, reject) => {
          downloadRef.current = {
            path: metaCommand,
            label,
            expectedSize: null,
            chunks: [],
            received: 0,
            resolve,
            reject,
            timer: null
          };
          resetDownloadTimeout();
          setTransferStatus(`Requesting ${label}...`);
          writeMeta(metaCommand).catch((err: unknown) => {
            if (downloadRef.current) {
              if (downloadRef.current.timer) clearTimeout(downloadRef.current.timer);
              downloadRef.current = null;
            }
            reject(err instanceof Error ? err : new Error(String(err)));
          });
        });
        setTransferStatus(`Fetched ${label}`);
        return bytes;
      } finally {
        setBusy(false);
      }
    },
    [resetDownloadTimeout, writeMeta]
  );

  const fetchBytesFromLittleFS = useCallback(
    async (remotePath: string): Promise<Uint8Array> => {
      const cleanPath = remotePath.startsWith('/') ? remotePath : `/${remotePath}`;
      logBle(`Fetching ${cleanPath} over BLE...`);
      const bytes = await runBleFetchCommand(`GET:${cleanPath}`, cleanPath);
      logBle(`Fetched ${cleanPath} (${bytes.length} bytes)`);
      return bytes;
    },
    [logBle, runBleFetchCommand]
  );

  const listLittleFSFiles = useCallback(async (): Promise<RemoteFileEntry[]> => {
    try {
      const bytes = await runBleFetchCommand('LIST', 'LittleFS file list');
      const list = JSON.parse(decoder.decode(bytes)) as RemoteFileEntry[];
      const sorted = Array.isArray(list) ? [...list] : [];
      sorted.sort((a, b) => String(a.path).localeCompare(String(b.path)));
      setRemoteFiles(sorted);
      logBle(`LittleFS list: ${sorted.length} file(s)`);
      return sorted;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      logBle(`List LittleFS failed: ${msg}`);
      setTransferStatus('List error');
      return [];
    }
  }, [logBle, runBleFetchCommand]);

  const uploadBytesToLittleFS = useCallback(
    async (remotePath: string, uint8Bytes: Uint8Array): Promise<boolean> => {
      if (!deviceRef.current?.gatt?.connected || !chrMetaRef.current || !chrDataRef.current) {
        logBle('BLE File Server not connected');
        return false;
      }
      const cleanPath = remotePath.startsWith('/') ? remotePath : `/${remotePath}`;
      setBusy(true);
      try {
        const total = uint8Bytes.length;
        logBle(`Uploading ${cleanPath} (${total} bytes)...`);
        setTransferStatus(`Uploading ${cleanPath} (0%)`);
        await writeMeta(`${cleanPath}|${total}`);
        await new Promise((r) => setTimeout(r, 40));

        let sent = 0;
        while (sent < total) {
          const end = Math.min(total, sent + BLE_CHUNK_SIZE);
          await writeDataChunk(uint8Bytes.subarray(sent, end));
          sent = end;
          if (sent % (BLE_CHUNK_SIZE * 8) === 0 || sent === total) {
            const pct = Math.round((sent / total) * 100);
            setTransferStatus(`Uploading ${cleanPath} (${pct}%)`);
            await new Promise((r) => setTimeout(r, 10));
          }
        }

        await new Promise((r) => setTimeout(r, 80));
        logBle(`Upload complete: ${cleanPath} (${total} bytes)`);
        setTransferStatus(`Uploaded ${cleanPath}`);
        return true;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        logBle(`Upload failed (${cleanPath}): ${msg}`);
        setTransferStatus('Upload error');
        return false;
      } finally {
        setBusy(false);
      }
    },
    [logBle, writeDataChunk, writeMeta]
  );

  const deleteRemotePath = useCallback(
    async (remotePath: string) => {
      if (!deviceRef.current?.gatt?.connected || !chrMetaRef.current) return;
      const cleanPath = remotePath.startsWith('/') ? remotePath : `/${remotePath}`;
      setBusy(true);
      try {
        await writeMeta(`DEL:${cleanPath}`);
        logBle(`Requested delete: ${cleanPath}`);
        setTransferStatus(`Deleted ${cleanPath}`);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        logBle(`Delete failed: ${msg}`);
      } finally {
        setBusy(false);
      }
    },
    [logBle, writeMeta]
  );

  const sendBleCommand = useCallback(
    async (cmdStr: string) => {
      const chr = chrTrigRef.current;
      if (!deviceRef.current?.gatt?.connected || !chr) {
        logBle('Trigger characteristic not ready');
        return;
      }
      try {
        const payload = encoder.encode(cmdStr);
        if (chr.properties.writeWithoutResponse) {
          await chr.writeValueWithoutResponse(payload);
        } else {
          await chr.writeValueWithResponse(payload);
        }
        logBle(`Sent cmd: ${cmdStr}`);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        logBle(`Cmd failed (${cmdStr}): ${msg}`);
      }
    },
    [logBle]
  );

  const connectBle = useCallback(async () => {
    if (!navigator.bluetooth) {
      alert('Web Bluetooth is not available in this browser context. Use Chrome/Edge on HTTPS or localhost.');
      return;
    }
    try {
      setBusy(true);
      logBle('Requesting ESP32 BLE device...');

      const device = await navigator.bluetooth.requestDevice({
        filters: [{ services: [SVC_TRIG_UUID] }],
        optionalServices: [SVC_FILE_UUID, SVC_TRIG_UUID, SVC_INFO_UUID]
      });
      deviceRef.current = device;
      setDeviceName(device.name || 'Unnamed ESP32');

      device.addEventListener('gattserverdisconnected', () => {
        chrMetaRef.current = null;
        chrDataRef.current = null;
        chrReadRef.current = null;
        chrTrigRef.current = null;
        chrInfoRef.current = null;
        if (downloadRef.current) {
          if (downloadRef.current.timer) clearTimeout(downloadRef.current.timer);
          downloadRef.current.reject(new Error('BLE disconnected during transfer'));
          downloadRef.current = null;
        }
        setConnected(false);
        setCanFetch(false);
        setRemoteFiles([]);
        setBusy(false);
        setTransferStatus('Disconnected');
        logBle('GATT disconnected');
      });

      const server = await device.gatt!.connect();
      setConnected(true);
      logBle('GATT connected, discovering services...');

      let readReady = false;
      try {
        const fileSvc = await server.getPrimaryService(SVC_FILE_UUID);
        chrMetaRef.current = await fileSvc.getCharacteristic(CHR_FILE_META_UUID);
        chrDataRef.current = await fileSvc.getCharacteristic(CHR_FILE_DATA_UUID);
        if (chrMetaRef.current.properties.notify) {
          await chrMetaRef.current.startNotifications();
          chrMetaRef.current.addEventListener('characteristicvaluechanged', handleFileMetaNotification);
        }
        try {
          chrReadRef.current = await fileSvc.getCharacteristic(CHR_FILE_READ_UUID);
          if (chrReadRef.current.properties.indicate || chrReadRef.current.properties.notify) {
            await chrReadRef.current.startNotifications();
            chrReadRef.current.addEventListener('characteristicvaluechanged', handleFileReadIndication);
          }
          readReady = true;
          setCanFetch(true);
          logBle('File Server ready (6e400001, upload + fetch)');
        } catch (readErr) {
          const msg = readErr instanceof Error ? readErr.message : String(readErr);
          chrReadRef.current = null;
          setCanFetch(false);
          logBle(`File fetch characteristic unavailable (flash updated firmware): ${msg}`);
        }
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        logBle(`File Server unavailable: ${msg}`);
      }

      try {
        const trigSvc = await server.getPrimaryService(SVC_TRIG_UUID);
        chrTrigRef.current = await trigSvc.getCharacteristic(CHR_TRIG_CMD_UUID);
        logBle('Trigger Endpoint ready (6e400010)');
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        logBle(`Trigger Endpoint unavailable: ${msg}`);
      }

      try {
        const infoSvc = await server.getPrimaryService(SVC_INFO_UUID);
        chrInfoRef.current = await infoSvc.getCharacteristic(CHR_INFO_DATA_UUID);
        if (chrInfoRef.current.properties.notify) {
          await chrInfoRef.current.startNotifications();
          chrInfoRef.current.addEventListener('characteristicvaluechanged', (ev) => {
            const c = ev.target as BluetoothRemoteGATTCharacteristic;
            if (c.value) applyTelemetryJson(decoder.decode(c.value));
          });
        }
        if (chrInfoRef.current.properties.read) {
          const initVal = await chrInfoRef.current.readValue();
          applyTelemetryJson(decoder.decode(initVal));
        }
        logBle('Info Endpoint ready (6e400020)');
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        logBle(`Info Endpoint unavailable: ${msg}`);
      }

      setBusy(false);
      setTransferStatus('Ready');

      if (readReady && onAfterConnectRef.current) {
        await onAfterConnectRef.current();
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setBusy(false);
      logBle(`Connect error: ${msg}`);
    }
  }, [applyTelemetryJson, handleFileMetaNotification, handleFileReadIndication, logBle]);

  const disconnectBle = useCallback(() => {
    if (deviceRef.current?.gatt?.connected) {
      deviceRef.current.gatt.disconnect();
    }
  }, []);

  return {
    connected,
    deviceName,
    busy,
    canFetch,
    transferStatus,
    setTransferStatus,
    telemetry,
    remoteFiles,
    logs,
    logBle,
    connectBle,
    disconnectBle,
    sendBleCommand,
    uploadBytesToLittleFS,
    fetchBytesFromLittleFS,
    deleteRemotePath,
    listLittleFSFiles
  };
}
