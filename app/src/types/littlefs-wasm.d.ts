declare module 'littlefs-wasm' {
  export interface LittleFSBlockDevice {
    read: (block: number, off: number, size: number) => Uint8Array;
    prog: (block: number, off: number, data: Uint8Array) => void;
    erase: (block: number) => void;
  }

  export interface LittleFSOptions {
    blockDevice?: LittleFSBlockDevice;
    blockSize: number;
    blockCount: number;
    formatOnInit?: boolean;
  }

  export interface LittleFSInstance {
    writeFile: (path: string, data: string | Uint8Array) => void;
    addFile?: (path: string, data: string | Uint8Array) => void;
    toImage: () => Uint8Array;
  }

  export function createLittleFS(options: LittleFSOptions): Promise<LittleFSInstance>;
}
