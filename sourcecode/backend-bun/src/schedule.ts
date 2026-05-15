import { config } from './config';
import { sql, metaGet, metaSet } from './db';

const GAP_MS = 10 * 60 * 1000;
const OTHER_BATCH_MS = 30 * 60 * 1000;
const BATCH1_SUPPLY = 1111;
const BATCH1_META_KEY = 'batch1_end_ms';
const BATCH1_CACHE_TTL_MS = 5_000;

export function getMintStartMs(): number {
  const ms = Date.parse(config.mintStartIso);
  if (!Number.isFinite(ms)) throw new Error('Set MINT_START_ISO in .env');
  return ms;
}

let batch1Cache: { at: number; value: number | null } | null = null;

export async function checkBatch1Closed(): Promise<number | null> {
  const now = Date.now();
  if (batch1Cache && now - batch1Cache.at < BATCH1_CACHE_TTL_MS) {
    return batch1Cache.value;
  }

  const stored = await metaGet(BATCH1_META_KEY);
  if (stored) {
    const parsed = Number(stored);
    if (Number.isFinite(parsed)) {
      batch1Cache = { at: now, value: parsed };
      return parsed;
    }
  }

  const rows = await sql<{ n: string }[]>`
    SELECT count(*) AS n FROM consumed_timestamps WHERE batch = 1
  `;
  const consumed = Number(rows[0]?.n ?? 0);
  if (consumed >= BATCH1_SUPPLY) {
    const lastRows = await sql<{ consumed_at: string }[]>`
      SELECT consumed_at FROM consumed_timestamps WHERE batch = 1 ORDER BY consumed_at DESC LIMIT 1
    `;
    const value = Number(lastRows[0]?.consumed_at ?? Date.now());
    await metaSet(BATCH1_META_KEY, String(value));
    batch1Cache = { at: now, value };
    return value;
  }

  batch1Cache = { at: now, value: null };
  return null;
}

// Returns window for batches 2-9, calculated from batch1End
export function getBatchWindow(batchNumber: number, batch1End?: number): { start: number; end: number } {
  if (batchNumber === 1) {
    const startMs = getMintStartMs();
    // end is dynamic — use batch1End if known, otherwise far future
    return { start: startMs, end: batch1End ?? Number.MAX_SAFE_INTEGER };
  }
  const base = batch1End ?? getMintStartMs();
  let windowStart = base;
  for (let b = 2; b < batchNumber; b++) {
    windowStart += OTHER_BATCH_MS + GAP_MS;
  }
  // First gap after batch 1 closes
  windowStart += GAP_MS;
  return { start: windowStart, end: windowStart + OTHER_BATCH_MS };
}

export function getActiveBatch(nowMs: number = Date.now(), batch1End?: number | null, batch9End?: number | null): number | null {
  // Batch 1: active from mintStart until sold out
  const startMs = getMintStartMs();
  if (nowMs >= startMs && batch1End === null) return 1;

  if (batch1End == null) return null;

  // Batches 2-9
  for (let batch = 2; batch <= 9; batch++) {
    const { start, end } = getBatchWindow(batch, batch1End);
    // Batch 9 can be closed early via batch9_end_ms
    const effectiveEnd = batch === 9 && batch9End != null ? Math.min(end, batch9End) : end;
    if (nowMs >= start && nowMs < effectiveEnd) return batch;
  }
  return null;
}
