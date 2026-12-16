import { ESPLoader, Transport, type FlashOptions, type IEspLoaderTerminal } from 'esptool-js';

export interface FlashImagePart {
  label: string;
  address: number;
  data: Uint8Array;
}

export interface FlashProgressInfo {
  fileIndex: number;
  label: string;
  written: number;
  total: number;
  percent: number;
}

function uint8ToBinaryString(bytes: Uint8Array): string {
  const chunks: string[] = [];
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    chunks.push(String.fromCharCode(...bytes.subarray(i, i + chunkSize)));
  }
  return chunks.join('');
}

export function isWebSerialSupported(): boolean {
  return typeof navigator !== 'undefined' && 'serial' in navigator;
}

export async function flashEsp32Images(
  parts: FlashImagePart[],
  options: {
    baudrate?: number;
    flashMode?: string;
    flashFreq?: string;
    flashSize?: string;
    eraseAll?: boolean;
    onProgress?: (info: FlashProgressInfo) => void;
    onLog?: (msg: string) => void;
  } = {}
): Promise<string> {
  if (!isWebSerialSupported()) {
    throw new Error('Web Serial API is not supported in this browser. Use Chrome or Edge.');
  }

  const serialApi = (navigator as unknown as {
    serial: { requestPort: () => Promise<ConstructorParameters<typeof Transport>[0]> };
  }).serial;

  const port = await serialApi.requestPort();
  const transport = new Transport(port, true);

  const terminal: IEspLoaderTerminal = {
    clean() {},
    writeLine(data: string) {
      if (data.trim()) options.onLog?.(data);
    },
    write(data: string) {
      if (data.trim()) options.onLog?.(data);
    }
  };

  try {
    options.onLog?.('Connecting to ESP32 bootloader...');
    const esploader = new ESPLoader({
      transport,
      baudrate: options.baudrate ?? 460800,
      romBaudrate: 115200,
      terminal
    });

    const chip = await esploader.main('default_reset');
    options.onLog?.(`Connected to ${chip}`);

    const flashOptions: FlashOptions = {
      fileArray: parts.map((p) => ({
        data: uint8ToBinaryString(p.data),
        address: p.address
      })),
      flashSize: options.flashSize ?? '4MB',
      flashMode: options.flashMode ?? 'dio',
      flashFreq: options.flashFreq ?? '40m',
      eraseAll: options.eraseAll ?? false,
      compress: true,
      reportProgress: (fileIndex: number, written: number, total: number) => {
        const part = parts[fileIndex];
        const percent = total > 0 ? Math.min(100, Math.round((written / total) * 100)) : 0;
        options.onProgress?.({
          fileIndex,
          label: part?.label ?? `Part ${fileIndex + 1}`,
          written,
          total,
          percent
        });
      }
    };

    await esploader.writeFlash(flashOptions);
    options.onLog?.('Flash complete. Resetting ESP32...');
    await esploader.after('hard_reset');
    return chip;
  } finally {
    try {
      await transport.disconnect();
    } catch {
      // ignore disconnect cleanup errors
    }
  }
}
