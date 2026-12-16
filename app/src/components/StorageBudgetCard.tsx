import React from 'react';
import { MAX_LITTLEFS_BYTES } from '../constants/ble';
import type { AudioSlot, ButtonConfigRow, SlotKey } from '../types/studio';
import { formatBytes, getSlotByteLength } from '../utils/audioPcm';
import { buildButtonsCfgText } from '../utils/cfgParser';

interface StorageBudgetCardProps {
  slots: Record<SlotKey, AudioSlot>;
  cfgRows: ButtonConfigRow[];
}

const encoder = new TextEncoder();

export const StorageBudgetCard: React.FC<StorageBudgetCardProps> = ({ slots, cfgRows }) => {
  const bStart = getSlotByteLength(slots.bt_start);
  const bConn = getSlotByteLength(slots.connect);
  const bDisc = getSlotByteLength(slots.disconnect);
  const bCfg = encoder.encode(buildButtonsCfgText(cfgRows)).length;
  const total = bStart + bConn + bDisc + bCfg;
  const pct = Math.min(100, (total / MAX_LITTLEFS_BYTES) * 100);
  const barColor =
    total > MAX_LITTLEFS_BYTES ? 'var(--danger)' : pct > 80 ? 'var(--warning)' : 'var(--success)';

  return (
    <section className="card">
      <h2>
        <span>
          3. LittleFS Partition Budget (<code>huge_app.csv</code> = 896 KB)
        </span>
      </h2>
      <div className="budget-bar-wrap">
        <div className="budget-bar" style={{ width: `${pct.toFixed(1)}%`, background: barColor }} />
      </div>
      <div className="budget-stats">
        <span>
          Used: {formatBytes(total)} / {formatBytes(MAX_LITTLEFS_BYTES)} ({pct.toFixed(1)}%)
        </span>
        <span>
          bt_start: {formatBytes(bStart)} | connect: {formatBytes(bConn)} | disconnect:{' '}
          {formatBytes(bDisc)} | buttons.cfg: {formatBytes(bCfg)}
        </span>
      </div>
    </section>
  );
};
