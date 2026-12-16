import { TARGET_RATE } from '../constants/ble';
import type { AudioSlot } from '../types/studio';

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  return `${(bytes / 1024).toFixed(1)} KB`;
}

export function getSlotByteLength(slot: AudioSlot): number {
  if (!slot.buffer) return 0;
  const totalFrames = slot.buffer.length;
  const startFrame = Math.floor(slot.trimStart * totalFrames);
  const endFrame = Math.max(startFrame, Math.floor(slot.trimEnd * totalFrames));
  return (endFrame - startFrame) * 4;
}

export function encodeSlotToPcm16(slot: AudioSlot): Uint8Array {
  if (!slot.buffer) return new Uint8Array(0);
  const totalFrames = slot.buffer.length;
  const startFrame = Math.floor(slot.trimStart * totalFrames);
  const endFrame = Math.max(startFrame, Math.floor(slot.trimEnd * totalFrames));
  const frameCount = endFrame - startFrame;
  const out = new Uint8Array(frameCount * 4);
  const view = new DataView(out.buffer);

  const left = slot.buffer.getChannelData(0);
  const right = slot.buffer.numberOfChannels > 1 ? slot.buffer.getChannelData(1) : left;
  const gain = slot.gainPct / 100;
  const fadeFrames = Math.min(Math.floor(frameCount / 2), Math.floor((slot.fadeMs / 1000) * TARGET_RATE));

  for (let i = 0; i < frameCount; i++) {
    let env = 1.0;
    if (fadeFrames > 0) {
      if (i < fadeFrames) env = i / fadeFrames;
      else if (i >= frameCount - fadeFrames) env = (frameCount - 1 - i) / fadeFrames;
    }
    const idx = startFrame + i;
    const l = Math.max(-1, Math.min(1, left[idx] * gain * env));
    const r = Math.max(-1, Math.min(1, right[idx] * gain * env));
    view.setInt16(i * 4, Math.round(l * 32767), true);
    view.setInt16(i * 4 + 2, Math.round(r * 32767), true);
  }
  return out;
}

export function decodePcm16ToAudioBuffer(uint8Bytes: Uint8Array, ctx: AudioContext): AudioBuffer {
  const frameCount = Math.floor(uint8Bytes.length / 4);
  if (frameCount <= 0) {
    throw new Error('Empty audio file');
  }
  const audioBuf = ctx.createBuffer(2, frameCount, TARGET_RATE);
  const lOut = audioBuf.getChannelData(0);
  const rOut = audioBuf.getChannelData(1);
  const view = new DataView(uint8Bytes.buffer, uint8Bytes.byteOffset, frameCount * 4);
  for (let i = 0; i < frameCount; i++) {
    lOut[i] = view.getInt16(i * 4, true) / 32768;
    rOut[i] = view.getInt16(i * 4 + 2, true) / 32768;
  }
  return audioBuf;
}

export async function resampleTo44kStereo(arrayBuffer: ArrayBuffer, ctx: AudioContext): Promise<AudioBuffer> {
  const decoded = await ctx.decodeAudioData(arrayBuffer);
  const outFrames = Math.max(1, Math.ceil(decoded.duration * TARGET_RATE));
  const offline = new OfflineAudioContext(2, outFrames, TARGET_RATE);
  const src = offline.createBufferSource();
  src.buffer = decoded;
  src.connect(offline.destination);
  src.start(0);
  return await offline.startRendering();
}

export function downloadBlob(data: BlobPart, filename: string, mime = 'application/octet-stream'): void {
  const blob = new Blob([data], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
