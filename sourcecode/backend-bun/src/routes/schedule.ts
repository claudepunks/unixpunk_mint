import { Elysia } from 'elysia';
import { getActiveBatch, getBatchWindow, checkBatch1Closed } from '../schedule';
import { getBatchSizes, getBatchEpochRange } from '../timestamps';
import { getConsumedCounts } from '../db';

export const scheduleRoute = new Elysia().get('/schedule', async () => {
  const [sizes, consumed, batch1End] = await Promise.all([
    getBatchSizes(),
    getConsumedCounts(),
    checkBatch1Closed(),
  ]);
  const now = Date.now();
  const activeBatch = getActiveBatch(now, batch1End);
  const windows = [];
  for (let batch = 1; batch <= 9; batch++) {
    const { start, end } = getBatchWindow(batch, batch1End ?? undefined);
    const { start: tsStart, end: tsEnd } = getBatchEpochRange(batch);
    const consumedCount = consumed[batch] ?? 0;
    const batchSize = sizes[batch] ?? 0;
    const soldOut = batch !== 1 && consumedCount >= batchSize && batchSize > 0;
    windows.push({
      batch,
      startIso: new Date(start).toISOString(),
      endIso: batch === 1 && batch1End === null ? null : new Date(end).toISOString(),
      tsRangeStart: tsStart,
      tsRangeEnd: tsEnd - 1,
      timestampsCount: batchSize,
      consumedCount,
      soldOut,
    });
  }
  return { activeBatch, windows };
});
