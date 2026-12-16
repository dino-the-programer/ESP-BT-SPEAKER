import React from 'react';
import { BYTES_PER_SEC } from '../constants/ble';
import type { AudioSlot, SlotKey } from '../types/studio';
import { downloadBlob, encodeSlotToPcm16, formatBytes, getSlotByteLength } from '../utils/audioPcm';

interface AudioSlotsCardProps {
  slots: Record<SlotKey, AudioSlot>;
  activeSlotKey: SlotKey;
  bleConnected: boolean;
  bleBusy: boolean;
  canFetch: boolean;
  onSelectSlot: (key: SlotKey) => void;
  onFetchSlot: (key: SlotKey) => Promise<boolean>;
  onFetchAllSlots: () => Promise<void>;
  onUploadSlot: (key: SlotKey) => Promise<void>;
  onClearSlot: (key: SlotKey) => void;
}

export const AudioSlotsCard: React.FC<AudioSlotsCardProps> = ({
  slots,
  activeSlotKey,
  bleConnected,
  bleBusy,
  canFetch,
  onSelectSlot,
  onFetchSlot,
  onFetchAllSlots,
  onUploadSlot,
  onClearSlot
}) => {
  const slotList = Object.values(slots);
  const anyLoaded = slotList.some((s) => getSlotByteLength(s) > 0);

  return (
    <section className="card">
      <h2>
        <span>Audio Event Slots</span>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button type="button" onClick={() => void onFetchAllSlots()} disabled={!canFetch}>
            Fetch All from ESP32
          </button>
          <button
            type="button"
            className="primary"
            disabled={!anyLoaded}
            onClick={() => {
              slotList.forEach((slot) => {
                if (slot.buffer) downloadBlob(new Uint8Array(encodeSlotToPcm16(slot)), slot.filename);
              });
            }}
          >
            Download All Loaded .raw Files
          </button>
        </div>
      </h2>

      <div className="slots-grid">
        {slotList.map((slot) => {
          const bytes = getSlotByteLength(slot);
          const dur = (bytes / BYTES_PER_SEC).toFixed(2);
          return (
            <div
              key={slot.key}
              className={`slot-card${slot.key === activeSlotKey ? ' active' : ''}`}
              onClick={() => onSelectSlot(slot.key)}
            >
              <div className="slot-header">
                <span className="slot-title">{slot.title}</span>
                <span className="slot-file">/{slot.filename}</span>
              </div>
              <div className="slot-meta">
                {slot.buffer ? (
                  <>
                    Duration: <b>{dur}s</b> &bull; Size: <b>{formatBytes(bytes)}</b>
                  </>
                ) : (
                  'No audio loaded yet'
                )}
              </div>
              <div className="slot-actions" onClick={(e) => e.stopPropagation()}>
                <button type="button" onClick={() => onSelectSlot(slot.key)}>
                  Select
                </button>
                <button type="button" disabled={!canFetch} onClick={() => void onFetchSlot(slot.key)}>
                  BLE Fetch
                </button>
                <button
                  type="button"
                  disabled={!slot.buffer}
                  onClick={() => downloadBlob(new Uint8Array(encodeSlotToPcm16(slot)), slot.filename)}
                >
                  Download .raw
                </button>
                <button
                  type="button"
                  className="success"
                  disabled={!slot.buffer || !bleConnected || bleBusy}
                  onClick={() => void onUploadSlot(slot.key)}
                >
                  BLE Upload
                </button>
                {slot.buffer && (
                  <button type="button" className="danger" onClick={() => onClearSlot(slot.key)}>
                    Clear
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
};
