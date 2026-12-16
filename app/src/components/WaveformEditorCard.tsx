import React, { useEffect, useRef, useState } from 'react';
import { TARGET_RATE } from '../constants/ble';
import type { AudioSlot } from '../types/studio';
import { downloadBlob, encodeSlotToPcm16 } from '../utils/audioPcm';

interface WaveformEditorCardProps {
  slot: AudioSlot;
  bleConnected: boolean;
  bleBusy: boolean;
  isPlaying: boolean;
  onTogglePreview: () => void;
  onResetTrim: () => void;
  onUploadSlot: () => Promise<void>;
  onLoadFile: (file: File) => Promise<void>;
  onUpdateSlot: (patch: Partial<AudioSlot>) => void;
}

const SLOT_DISPLAY_NAMES: Record<AudioSlot['key'], string> = {
  bt_start: 'Bluetooth Start',
  connect: 'Device Connected',
  disconnect: 'Device Disconnected'
};

export const WaveformEditorCard: React.FC<WaveformEditorCardProps> = ({
  slot,
  bleConnected,
  bleBusy,
  isPlaying,
  onTogglePreview,
  onResetTrim,
  onUploadSlot,
  onLoadFile,
  onUpdateSlot
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const activeHandleRef = useRef<'trimStart' | 'trimEnd' | 'fadeIn' | 'fadeOut' | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const [viewRange, setViewRange] = useState<{ start: number; end: number }>({ start: 0, end: 1 });
  const [playheadNorm, setPlayheadNorm] = useState<number | null>(null);

  const hasBuf = Boolean(slot.buffer);
  const dur = slot.buffer ? slot.buffer.duration : 0;
  const db = (20 * Math.log10(slot.gainPct / 100)).toFixed(1);
  const slotDisplayName = SLOT_DISPLAY_NAMES[slot.key] || slot.filename;

  useEffect(() => {
    if (activeHandleRef.current) return;
    const span = Math.max(0.02, slot.trimEnd - slot.trimStart);
    if (span < 0.98) {
      const pad = span * 0.12;
      setViewRange({
        start: Math.max(0, slot.trimStart - pad),
        end: Math.min(1, slot.trimEnd + pad)
      });
    } else {
      setViewRange({ start: 0, end: 1 });
    }
  }, [slot.buffer, slot.trimStart, slot.trimEnd]);

  useEffect(() => {
    if (!isPlaying || !slot.buffer) {
      setPlayheadNorm(null);
      return;
    }
    const trimmedDurMs = Math.max(10, (slot.trimEnd - slot.trimStart) * slot.buffer.duration * 1000);
    const startTime = performance.now();
    let rafId = 0;

    const tick = (now: number) => {
      const progress = Math.min(1, (now - startTime) / trimmedDurMs);
      setPlayheadNorm(slot.trimStart + progress * (slot.trimEnd - slot.trimStart));
      if (progress < 1) {
        rafId = requestAnimationFrame(tick);
      }
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [isPlaying, slot.buffer, slot.trimStart, slot.trimEnd]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const draw = () => {
      const rect = canvas.getBoundingClientRect();
      const w = Math.max(1, rect.width || canvas.clientWidth || 320);
      const h = Math.max(1, rect.height || canvas.clientHeight || 150);
      const dpr = window.devicePixelRatio || 1;
      const targetW = Math.round(w * dpr);
      const targetH = Math.round(h * dpr);
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      ctx.clearRect(0, 0, w, h);
      ctx.fillStyle = '#0b1120';
      ctx.fillRect(0, 0, w, h);

      ctx.strokeStyle = '#1e293b';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(0, h / 2);
      ctx.lineTo(w, h / 2);
      ctx.stroke();

      if (!slot.buffer) {
        ctx.fillStyle = '#64748b';
        ctx.font = '13px system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(`Load an audio file above to edit ${slotDisplayName}`, w / 2, h / 2 + 5);
        return;
      }

      const data = slot.buffer.getChannelData(0);
      const vStart = viewRange.start;
      const vSpan = Math.max(0.01, viewRange.end - viewRange.start);
      const sampleStart = Math.floor(vStart * data.length);
      const sampleEnd = Math.ceil(viewRange.end * data.length);
      const visibleSamples = Math.max(1, sampleEnd - sampleStart);
      const step = Math.max(1, Math.floor(visibleSamples / w));
      const gain = slot.gainPct / 100;

      ctx.fillStyle = '#38bdf8';
      for (let x = 0; x < w; x++) {
        let min = 1;
        let max = -1;
        const offset = sampleStart + Math.floor((x / w) * visibleSamples);
        for (let j = 0; j < step && offset + j < sampleEnd && offset + j < data.length; j++) {
          const v = data[offset + j] * gain;
          if (v < min) min = v;
          if (v > max) max = v;
        }
        min = Math.max(-1, Math.min(1, min));
        max = Math.max(-1, Math.min(1, max));
        const y1 = (1 - max) * 0.5 * h;
        const y2 = (1 - min) * 0.5 * h;
        ctx.fillRect(x, y1, 1, Math.max(1, y2 - y1));
      }

      const normToX = (norm: number) => ((norm - vStart) / vSpan) * w;
      const xStart = normToX(slot.trimStart);
      const xEnd = normToX(slot.trimEnd);
      ctx.fillStyle = 'rgba(15, 23, 42, 0.72)';
      if (xStart > 0) ctx.fillRect(0, 0, Math.min(w, xStart), h);
      if (xEnd < w) ctx.fillRect(Math.max(0, xEnd), 0, w - Math.max(0, xEnd), h);

      // Fade-in & fade-out slightly transparent curve overlays
      const durMs = Math.max(1, slot.buffer.duration * 1000);
      const fadeNorm = slot.fadeMs / durMs;
      const fadeInPx = Math.min(xEnd - xStart, (fadeNorm / vSpan) * w);
      const fadeOutPx = Math.min(xEnd - xStart, (fadeNorm / vSpan) * w);
      const xFadeIn = xStart + fadeInPx;
      const xFadeOut = xEnd - fadeOutPx;
      const curveTop = 14;

      if (fadeInPx > 1) {
        ctx.fillStyle = 'rgba(124, 58, 237, 0.22)';
        ctx.beginPath();
        ctx.moveTo(xStart, h);
        ctx.quadraticCurveTo(xStart + fadeInPx * 0.35, curveTop, xFadeIn, curveTop);
        ctx.lineTo(xFadeIn, h);
        ctx.closePath();
        ctx.fill();

        ctx.strokeStyle = 'rgba(167, 139, 250, 0.85)';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(xStart, h);
        ctx.quadraticCurveTo(xStart + fadeInPx * 0.35, curveTop, xFadeIn, curveTop);
        ctx.stroke();
      }

      if (fadeOutPx > 1) {
        ctx.fillStyle = 'rgba(124, 58, 237, 0.22)';
        ctx.beginPath();
        ctx.moveTo(xFadeOut, curveTop);
        ctx.quadraticCurveTo(xEnd - fadeOutPx * 0.35, curveTop, xEnd, h);
        ctx.lineTo(xFadeOut, h);
        ctx.closePath();
        ctx.fill();

        ctx.strokeStyle = 'rgba(167, 139, 250, 0.85)';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(xFadeOut, curveTop);
        ctx.quadraticCurveTo(xEnd - fadeOutPx * 0.35, curveTop, xEnd, h);
        ctx.stroke();
      }

      // Trim lines
      ctx.strokeStyle = '#22c55e';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(xStart, 0);
      ctx.lineTo(xStart, h);
      ctx.moveTo(xEnd, 0);
      ctx.lineTo(xEnd, h);
      ctx.stroke();

      // Movable trim handles (top pills)
      ctx.fillStyle = '#22c55e';
      ctx.fillRect(Math.max(0, xStart - 5), 0, 10, 18);
      ctx.fillRect(Math.min(w - 10, xEnd - 5), 0, 10, 18);

      // Movable fade curve handles (semi-transparent circles)
      ctx.fillStyle = 'rgba(167, 139, 250, 0.88)';
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(xFadeIn, curveTop, 6, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(xFadeOut, curveTop, 6, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      // Playhead sweeping from trimStart to trimEnd
      if (playheadNorm !== null) {
        const xPlay = normToX(playheadNorm);
        ctx.strokeStyle = '#fbbf24';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(xPlay, 0);
        ctx.lineTo(xPlay, h);
        ctx.stroke();
      }
    };

    draw();
    const ro = new ResizeObserver(draw);
    ro.observe(canvas);
    return () => ro.disconnect();
  }, [slot, viewRange, playheadNorm, TARGET_RATE]);

  const handleCanvasPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!slot.buffer) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const w = rect.width;
    const durMs = Math.max(1, slot.buffer.duration * 1000);
    const vStart = viewRange.start;
    const vSpan = Math.max(0.01, viewRange.end - viewRange.start);
    const normToX = (norm: number) => ((norm - vStart) / vSpan) * w;

    const xStart = normToX(slot.trimStart);
    const xEnd = normToX(slot.trimEnd);
    const fadePx = Math.min(xEnd - xStart, ((slot.fadeMs / durMs) / vSpan) * w);
    const xFadeIn = xStart + fadePx;
    const xFadeOut = xEnd - fadePx;

    const candidates: Array<{ key: 'trimStart' | 'trimEnd' | 'fadeIn' | 'fadeOut'; dist: number }> = [
      { key: 'fadeIn', dist: Math.hypot(x - xFadeIn, y - 14) },
      { key: 'fadeOut', dist: Math.hypot(x - xFadeOut, y - 14) },
      { key: 'trimStart', dist: Math.abs(x - xStart) },
      { key: 'trimEnd', dist: Math.abs(x - xEnd) }
    ];
    candidates.sort((a, b) => a.dist - b.dist);
    if (candidates[0].dist <= 22) {
      activeHandleRef.current = candidates[0].key;
      canvas.setPointerCapture(e.pointerId);
    }
  };

  const handleCanvasPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!activeHandleRef.current || !slot.buffer) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const w = Math.max(1, rect.width);
    const vStart = viewRange.start;
    const vSpan = Math.max(0.01, viewRange.end - viewRange.start);
    const normX = Math.max(0, Math.min(1, vStart + ((e.clientX - rect.left) / w) * vSpan));
    const durMs = Math.max(1, slot.buffer.duration * 1000);

    if (activeHandleRef.current === 'trimStart') {
      onUpdateSlot({ trimStart: Math.min(normX, slot.trimEnd - 0.02) });
    } else if (activeHandleRef.current === 'trimEnd') {
      onUpdateSlot({ trimEnd: Math.max(normX, slot.trimStart + 0.02) });
    } else if (activeHandleRef.current === 'fadeIn') {
      const ms = Math.max(0, Math.min(500, Math.round((normX - slot.trimStart) * durMs)));
      onUpdateSlot({ fadeMs: ms });
    } else if (activeHandleRef.current === 'fadeOut') {
      const ms = Math.max(0, Math.min(500, Math.round((slot.trimEnd - normX) * durMs)));
      onUpdateSlot({ fadeMs: ms });
    }
  };

  const handleCanvasPointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (activeHandleRef.current) {
      activeHandleRef.current = null;
      canvasRef.current?.releasePointerCapture(e.pointerId);
      const span = Math.max(0.02, slot.trimEnd - slot.trimStart);
      if (span < 0.98) {
        const pad = span * 0.12;
        setViewRange({
          start: Math.max(0, slot.trimStart - pad),
          end: Math.min(1, slot.trimEnd + pad)
        });
      } else {
        setViewRange({ start: 0, end: 1 });
      }
    }
  };

  return (
    <section className="card">
      <h2>
        <span>
          Edit Active Slot: <strong>{slotDisplayName}</strong>
        </span>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button type="button" onClick={onTogglePreview} disabled={!hasBuf}>
            <span>{isPlaying ? '❚❚' : '▶'}</span>
            <span>{isPlaying ? 'Stop' : 'Preview'}</span>
          </button>
          <button type="button" onClick={onResetTrim} disabled={!hasBuf}>
            Reset Trim
          </button>
          <button
            type="button"
            className="primary"
            disabled={!hasBuf}
            onClick={() => downloadBlob(new Uint8Array(encodeSlotToPcm16(slot)), slot.filename)}
          >
            Download .raw
          </button>
          <button
            type="button"
            className="success"
            disabled={!hasBuf || !bleConnected || bleBusy}
            onClick={() => void onUploadSlot()}
          >
            Upload .raw via BLE
          </button>
        </div>
      </h2>

      <div
        className={`dropzone${dragOver ? ' dragover' : ''}`}
        onDragOver={(e) => {
          e.preventDefault();
          setDragOver(true);
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragOver(false);
          const f = e.dataTransfer.files?.[0];
          if (f) void onLoadFile(f);
        }}
      >
        <p style={{ margin: '0 0 8px', fontWeight: 600 }}>
          Drop an audio file here for <strong>{slotDisplayName}</strong>
        </p>
        <label className="btn-label" htmlFor="slotAudioFileInput">
          Choose Audio File (WAV, MP3, OGG, M4A, FLAC)
        </label>
        <input
          id="slotAudioFileInput"
          type="file"
          accept="audio/*"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) {
              void onLoadFile(f);
              e.target.value = '';
            }
          }}
        />
      </div>

      <canvas
        ref={canvasRef}
        style={{ touchAction: 'none', cursor: hasBuf ? 'ew-resize' : 'default' }}
        onPointerDown={handleCanvasPointerDown}
        onPointerMove={handleCanvasPointerMove}
        onPointerUp={handleCanvasPointerUp}
        onPointerCancel={handleCanvasPointerUp}
      />

      <div className="controls-grid">
        <div className="control-box">
          <label>
            Start Trim <span className="val">{(slot.trimStart * dur).toFixed(2)} s</span>
          </label>
          <input
            type="range"
            min={0}
            max={1000}
            value={Math.round(slot.trimStart * 1000)}
            disabled={!hasBuf}
            onChange={(e) => {
              const next = Math.min(Number(e.target.value) / 1000, slot.trimEnd - 0.005);
              onUpdateSlot({ trimStart: next });
            }}
          />
        </div>
        <div className="control-box">
          <label>
            End Trim <span className="val">{(slot.trimEnd * dur).toFixed(2)} s</span>
          </label>
          <input
            type="range"
            min={0}
            max={1000}
            value={Math.round(slot.trimEnd * 1000)}
            disabled={!hasBuf}
            onChange={(e) => {
              const next = Math.max(Number(e.target.value) / 1000, slot.trimStart + 0.005);
              onUpdateSlot({ trimEnd: next });
            }}
          />
        </div>
        <div className="control-box">
          <label>
            Edge Fade-In / Out <span className="val">{slot.fadeMs} ms</span>
          </label>
          <input
            type="range"
            min={0}
            max={150}
            value={slot.fadeMs}
            onChange={(e) => onUpdateSlot({ fadeMs: Number(e.target.value) })}
          />
        </div>
        <div className="control-box">
          <label>
            DAC Gain Scale{' '}
            <span className="val">
              {slot.gainPct}% ({Number(db) >= 0 ? '+' : ''}
              {db} dB)
            </span>
          </label>
          <input
            type="range"
            min={10}
            max={200}
            value={slot.gainPct}
            onChange={(e) => onUpdateSlot({ gainPct: Number(e.target.value) })}
          />
        </div>
      </div>
    </section>
  );
};
