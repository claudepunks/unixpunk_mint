import postgres from 'postgres';
import { config } from './config';

export const sql = postgres(config.databaseUrl, {
  max: 20,
  idle_timeout: 30,
  connect_timeout: 10,
  max_lifetime: 60 * 30,
  onnotice: () => {},
});

export async function migrate() {
  await sql`
    CREATE TABLE IF NOT EXISTS valid_timestamps (
      batch INTEGER NOT NULL,
      ts    INTEGER NOT NULL,
      PRIMARY KEY (batch, ts)
    )
  `;
  await sql`
    CREATE TABLE IF NOT EXISTS consumed_timestamps (
      ts             INTEGER PRIMARY KEY,
      wallet         TEXT NOT NULL,
      batch          INTEGER NOT NULL,
      mint_code_hash TEXT NOT NULL,
      consumed_at    BIGINT NOT NULL
    )
  `;
  await sql`
    CREATE TABLE IF NOT EXISTS issued_codes (
      mint_code_hash TEXT PRIMARY KEY,
      wallet         TEXT NOT NULL,
      timestamp      INTEGER NOT NULL,
      batch          INTEGER NOT NULL,
      issued_at      BIGINT NOT NULL
    )
  `;
  await sql`
    DO $$
    BEGIN
      IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'issued_codes_timestamp_unique'
      ) THEN
        ALTER TABLE issued_codes
          ADD CONSTRAINT issued_codes_timestamp_unique UNIQUE (timestamp);
      END IF;
    END$$
  `;
  console.log('[migrations] ensured UNIQUE constraint on issued_codes.timestamp');
  await sql`
    CREATE TABLE IF NOT EXISTS attempts_log (
      id        SERIAL PRIMARY KEY,
      at        BIGINT NOT NULL,
      ip        TEXT NOT NULL,
      wallet    TEXT,
      timestamp INTEGER,
      result    TEXT NOT NULL,
      ua        TEXT
    )
  `;
  await sql`CREATE INDEX IF NOT EXISTS idx_attempts_ip_at     ON attempts_log(ip, at)`;
  await sql`CREATE INDEX IF NOT EXISTS idx_attempts_wallet_at ON attempts_log(wallet, at)`;
  await sql`
    CREATE TABLE IF NOT EXISTS check_rate (
      ip      TEXT PRIMARY KEY,
      last_at BIGINT NOT NULL
    )
  `;
  await sql`
    CREATE TABLE IF NOT EXISTS check_rate_wallet (
      wallet  TEXT PRIMARY KEY,
      last_at BIGINT NOT NULL
    )
  `;
  await sql`
    CREATE TABLE IF NOT EXISTS meta (
      k TEXT PRIMARY KEY,
      v TEXT NOT NULL
    )
  `;
}

export async function metaGet(key: string): Promise<string | undefined> {
  const rows = await sql<{ v: string }[]>`SELECT v FROM meta WHERE k = ${key}`;
  return rows[0]?.v;
}

export async function metaSet(key: string, value: string): Promise<void> {
  await sql`
    INSERT INTO meta (k, v) VALUES (${key}, ${value})
    ON CONFLICT (k) DO UPDATE SET v = EXCLUDED.v
  `;
}

export type IssueCodeResult = 'ok' | 'timestamp_already_issued';

const ISSUED_TTL_MS = 2 * 60 * 1000;

export async function issueCode(
  ts: number, wallet: string, batch: number, mintCodeHash: string, now: number
): Promise<IssueCodeResult> {
  // Try fast path first
  const rows = await sql<{ mint_code_hash: string }[]>`
    INSERT INTO issued_codes (mint_code_hash, wallet, timestamp, batch, issued_at)
    VALUES (${mintCodeHash}, ${wallet}, ${ts}, ${batch}, ${now})
    ON CONFLICT (timestamp) DO NOTHING
    RETURNING mint_code_hash
  `;
  if (rows[0]) return 'ok';

  // Conflict — check if existing code is expired and not consumed
  const expired = await sql<{ mint_code_hash: string }[]>`
    SELECT ic.mint_code_hash FROM issued_codes ic
    WHERE ic.timestamp = ${ts}
      AND ic.issued_at < ${now - ISSUED_TTL_MS}
      AND NOT EXISTS (
        SELECT 1 FROM consumed_timestamps ct WHERE ct.mint_code_hash = ic.mint_code_hash
      )
  `;
  if (!expired[0]) return 'timestamp_already_issued';

  // Delete expired and insert new
  await sql`DELETE FROM issued_codes WHERE mint_code_hash = ${expired[0].mint_code_hash}`;
  const rows2 = await sql<{ mint_code_hash: string }[]>`
    INSERT INTO issued_codes (mint_code_hash, wallet, timestamp, batch, issued_at)
    VALUES (${mintCodeHash}, ${wallet}, ${ts}, ${batch}, ${now})
    ON CONFLICT (timestamp) DO NOTHING
    RETURNING mint_code_hash
  `;
  return rows2[0] ? 'ok' : 'timestamp_already_issued';
}

export async function markConsumed(mintCodeHash: string, wallet: string, now: number): Promise<boolean> {
  const rows = await sql<{ timestamp: number; batch: number }[]>`
    SELECT timestamp, batch FROM issued_codes WHERE mint_code_hash = ${mintCodeHash}
  `;
  if (!rows[0]) return false;
  const { timestamp, batch } = rows[0];
  await sql`
    INSERT INTO consumed_timestamps (ts, wallet, batch, mint_code_hash, consumed_at)
    VALUES (${timestamp}, ${wallet}, ${batch}, ${mintCodeHash}, ${now})
    ON CONFLICT (ts) DO NOTHING
  `;
  return true;
}


export async function getConsumedCounts(): Promise<Record<number, number>> {
  const rows = await sql<{ batch: number; n: string }[]>`
    SELECT batch, count(*) AS n FROM consumed_timestamps GROUP BY batch
  `;
  const result: Record<number, number> = {};
  for (const row of rows) result[row.batch] = Number(row.n);
  return result;
}
