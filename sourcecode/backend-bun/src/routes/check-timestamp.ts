import { Elysia, t } from 'elysia';
import { stmts } from '../db';
import { getActiveBatch } from '../schedule';
import { checkTimestampRate } from '../rate-limit';
import { clientIp } from '../client-ip';

export const checkTimestampRoute = new Elysia().post(
  '/check-timestamp',
  ({ body, request, server, set }) => {
    const ip = clientIp(request, server as any);

    const limit = checkTimestampRate(ip);
    if (!limit.ok) {
      set.status = 429;
      set.headers['retry-after'] = String(Math.ceil(limit.retryInMs / 1000));
      return { valid: false, error: 'rate_limit', retryInMs: limit.retryInMs };
    }

    const { timestamp } = body as { timestamp?: unknown };

    if (!Number.isInteger(timestamp)) {
      return { valid: false, error: 'timestamp_must_be_integer_seconds' };
    }
    const ts = timestamp as number;

    const activeBatch = getActiveBatch();
    if (!activeBatch) {
      return { valid: false, error: 'no_active_batch' };
    }

    const validRow = stmts.isValidTimestamp.get(activeBatch, ts);
    if (!validRow) {
      return { valid: false, error: 'invalid_timestamp' };
    }

    const consumed = stmts.isConsumed.get(ts);
    if (consumed) {
      return { valid: false, error: 'timestamp_already_used' };
    }

    return { valid: true, timestamp: ts, activeBatch };
  },
  {
    body: t.Object({
      timestamp: t.Number(),
    }),
  }
);
