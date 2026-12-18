const LITTLEFS_WASM_CDN = 'https://esm.sh/littlefs@0.1.0';

export interface FirmwarePartManifest {
  label: string;
  url: string;
  address: number;
}

export interface LittleFsFileEntry {
  path: string;
  url: string;
}

export interface BoardManifest {
  id: string;
  name: string;
  chip: string;
  flashMode: string;
  flashFreq: string;
  flashSize: string;
  firmwareParts: FirmwarePartManifest[];
  littlefs: {
    address: number;
    blockSize: number;
    blockCount: number;
  };
}

export interface FirmwareManifest {
  version: string;
  boards: BoardManifest[];
  littlefsFiles: LittleFsFileEntry[];
}

export interface BuildLittleFsOptions {
  btName: string;
  overrides?: Record<string, Uint8Array>;
  onLog?: (msg: string) => void;
}

const FIRMWARE_RAW_BASE =
  'https://raw.githubusercontent.com/dino-the-programer/ESP-BT-SPEAKER/firmware/';

const encoder = new TextEncoder();

export async function fetchFirmwareVersions(): Promise<string[]> {
  try {
    const res = await fetch(`${FIRMWARE_RAW_BASE}versions.json`, { cache: 'no-store' });
    if (res.ok) {
      const list = (await res.json()) as unknown;
      if (Array.isArray(list)) {
        return list.filter((v): v is string => typeof v === 'string');
      }
    }
  } catch {
    // ignore if offline or versions.json does not exist yet
  }
  return [];
}

export async function fetchFirmwareManifest(
  version?: string,
  fallbackUrl = 'firmware/manifest.json'
): Promise<FirmwareManifest> {
  let targetVersion = version;
  if (!targetVersion || targetVersion === 'latest') {
    const versions = await fetchFirmwareVersions();
    if (versions.length > 0) {
      targetVersion = versions[0];
    }
  }

  const base =
    targetVersion && targetVersion !== 'latest'
      ? `${FIRMWARE_RAW_BASE}versions/${encodeURIComponent(targetVersion)}/`
      : FIRMWARE_RAW_BASE;

  try {
    const mRes = await fetch(`${base}manifest.json`, { cache: 'no-store' });
    if (mRes.ok) {
      const manifest = (await mRes.json()) as FirmwareManifest;
      manifest.boards = manifest.boards.map((b) => ({
        ...b,
        firmwareParts: b.firmwareParts.map((p) => ({
          ...p,
          url: p.url.startsWith('http') ? p.url : `${base}${p.url}`
        }))
      }));
      return manifest;
    }
  } catch {
    // Fall back to local public/firmware/manifest.json
  }

  const res = await fetch(fallbackUrl, { cache: 'no-store' });
  if (!res.ok) {
    throw new Error(`Failed to load firmware manifest (${fallbackUrl}): HTTP ${res.status}`);
  }
  return (await res.json()) as FirmwareManifest;
}

export async function fetchBinaryAsset(url: string): Promise<Uint8Array> {
  const res = await fetch(url, { cache: 'no-store' });
  if (!res.ok) {
    throw new Error(
      `Missing asset ${url} (HTTP ${res.status}). Copy built files to app/public/firmware/ or app/public/data/.`
    );
  }
  const contentType = res.headers.get('content-type') || '';
  if (contentType.includes('text/html')) {
    throw new Error(
      `Missing asset ${url} (server returned HTML fallback instead of binary). Copy it to app/public/firmware/ or app/public/data/.`
    );
  }
  const buf = await res.arrayBuffer();
  return new Uint8Array(buf);
}

/**
 * Fetches all LittleFS /data files from the server, applies custom bt_name.txt
 * (and optional UI config overrides), and packs a valid ESP32 littlefs.bin image.
 */
export async function buildLittleFsImage(
  board: BoardManifest,
  files: LittleFsFileEntry[],
  options: BuildLittleFsOptions
): Promise<Uint8Array> {
  const { blockSize, blockCount } = board.littlefs;
  const totalBytes = blockSize * blockCount;
  const flashBuffer = new Uint8Array(totalBytes);
  flashBuffer.fill(0xff);

  const mod = (await import(/* @vite-ignore */ LITTLEFS_WASM_CDN)) as Record<string, unknown>;
  const createLittleFsFn = (
    mod.createLittleFS ??
    (mod.default as Record<string, unknown> | undefined)?.createLittleFS ??
    mod.default
  ) as ((opts: Record<string, unknown>) => Promise<Record<string, unknown>>) | undefined;

  if (typeof createLittleFsFn !== 'function') {
    throw new Error(
      `createLittleFS not found in littlefs module (exports: ${Object.keys(mod).join(', ')})`
    );
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const lfsMod: any = await createLittleFsFn({
    locateFile: (file: string) => `https://cdn.jsdelivr.net/npm/littlefs@0.1.0/dist/${file}`
  });
  if (lfsMod.ready) await lfsMod.ready;

  const readCb = lfsMod.addFunction(
    (_c: number, block: number, off: number, buffer: number, size: number) => {
      const start = block * blockSize + off;
      lfsMod.HEAPU8.set(flashBuffer.subarray(start, start + size), buffer);
      return 0;
    },
    'iiiiii'
  );
  const progCb = lfsMod.addFunction(
    (_c: number, block: number, off: number, buffer: number, size: number) => {
      const start = block * blockSize + off;
      flashBuffer.set(lfsMod.HEAPU8.subarray(buffer, buffer + size), start);
      return 0;
    },
    'iiiiii'
  );
  const eraseCb = lfsMod.addFunction((_c: number, block: number) => {
    const start = block * blockSize;
    flashBuffer.fill(0xff, start, start + blockSize);
    return 0;
  }, 'iii');
  const syncCb = lfsMod.addFunction(() => 0, 'ii');

  const lfs = lfsMod._new_lfs();
  const cfg = lfsMod._new_lfs_config(readCb, progCb, eraseCb, syncCb);
  const cfgIdx = cfg >> 2;
  lfsMod.HEAPU32[cfgIdx + 1] = readCb;
  lfsMod.HEAPU32[cfgIdx + 2] = progCb;
  lfsMod.HEAPU32[cfgIdx + 3] = eraseCb;
  lfsMod.HEAPU32[cfgIdx + 4] = syncCb;
  lfsMod.HEAPU32[cfgIdx + 5] = 256; // read_size
  lfsMod.HEAPU32[cfgIdx + 6] = 256; // prog_size
  lfsMod.HEAPU32[cfgIdx + 7] = blockSize; // block_size (4096)
  lfsMod.HEAPU32[cfgIdx + 8] = blockCount; // block_count (224)
  lfsMod.HEAPU32[cfgIdx + 9] = 500; // block_cycles
  lfsMod.HEAPU32[cfgIdx + 10] = 256; // cache_size
  lfsMod.HEAPU32[cfgIdx + 11] = 32; // lookahead_size

  const fmtErr = lfsMod._lfs_format(lfs, cfg);
  if (fmtErr !== 0) throw new Error(`lfs_format failed with code ${fmtErr}`);
  const mntErr = lfsMod._lfs_mount(lfs, cfg);
  if (mntErr !== 0) throw new Error(`lfs_mount failed with code ${mntErr}`);

  const cleanBtName = options.btName.trim();

  try {
    for (const entry of files) {
      let bytes: Uint8Array;
      if (options.overrides && options.overrides[entry.path]) {
        bytes = options.overrides[entry.path];
        options.onLog?.(`Using UI override for ${entry.path} (${bytes.length} B)`);
      } else if (entry.path === '/bt_name.txt' && cleanBtName.length > 0) {
        bytes = encoder.encode(`${cleanBtName}\n`);
        options.onLog?.(`Setting ${entry.path} -> "${cleanBtName}"`);
      } else {
        bytes = await fetchBinaryAsset(entry.url);
        options.onLog?.(`Packed ${entry.path} (${bytes.length} B)`);
      }

      const sp = lfsMod.stackSave();
      try {
        const pathBytes = encoder.encode(`${entry.path}\0`);
        const pathPtr = lfsMod.stackAlloc(pathBytes.length);
        lfsMod.HEAPU8.set(pathBytes, pathPtr);

        const dataPtr = lfsMod.stackAlloc(Math.max(1, bytes.length));
        if (bytes.length > 0) {
          lfsMod.HEAPU8.set(bytes, dataPtr);
        }

        const wErr = lfsMod._lfs_write_file(lfs, pathPtr, dataPtr, bytes.length);
        if (wErr < 0) {
          throw new Error(`lfs_write_file(${entry.path}) failed with code ${wErr}`);
        }
      } finally {
        lfsMod.stackRestore(sp);
      }
    }
  } finally {
    lfsMod._lfs_unmount(lfs);
    lfsMod._free(lfs);
    lfsMod._free(cfg);
  }

  return flashBuffer;
}
