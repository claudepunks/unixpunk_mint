import { sql } from './db';

export type AttemptResult =
  | 'ok'
  | 'invalid_wallet'
  | 'invalid_timestamp_for_active_batch'
  | 'no_active_batch'
  | 'timestamp_already_used'
  | 'timestamp_must_be_integer_seconds'
  | 'rate_limit_ip'
  | 'rate_limit_wallet'
  | 'wallet_mismatch'
  | 'batch_closed'
  | 'internal_error';

export function logAttempt(opts: {
  ip: string;
  wallet?: string | null;
  timestamp?: number | null;
  result: AttemptResult;
  ua?: string | null;
}) {
  sql`
    INSERT INTO attempts_log (at, ip, wallet, timestamp, result, ua)
    VALUES (${Date.now()}, ${opts.ip}, ${opts.wallet ?? null}, ${opts.timestamp ?? null}, ${opts.result}, ${opts.ua ?? null})
  `.catch((err: Error) => {
    console.error('[logAttempt] insert failed:', err.message?.slice(0, 200));
  });
}
