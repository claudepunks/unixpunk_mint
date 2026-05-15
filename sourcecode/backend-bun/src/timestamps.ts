import { ethers } from 'ethers';
import { sql, metaGet, metaSet } from './db';
import { config } from './config';

const TOTAL_BATCHES = 9;

export function getBatchEpochRange(batch: number): { start: number; end: number } {
  return batchRange(batch);
}

function batchRange(batch: number): { start: number; end: number } {
  const start = config.timestampsRangeStart + (batch - 1) * 10000;
  const end = batch < TOTAL_BATCHES ? start + 10000 : config.timestampsRangeEnd;
  return { start, end };
}

function deterministicSample(batch: number, windowStart: number, windowEnd: number, count: number): number[] {
  const seed = ethers.keccak256(
    ethers.toUtf8Bytes(`${config.timestampsSecretSeed}::CPUNKS-batch-${batch}`)
  );
  const candidates: number[] = [];
  for (let ts = windowStart; ts < windowEnd; ts++) candidates.push(ts);

  for (let i = candidates.length - 1; i > 0; i--) {
    const mix = ethers.keccak256(
      ethers.solidityPacked(['bytes32', 'uint256'], [seed, i])
    );
    const r = BigInt(mix) % BigInt(i + 1);
    const j = Number(r);
    const tmp = candidates[i]!;
    candidates[i] = candidates[j]!;
    candidates[j] = tmp;
  }

  return candidates.slice(0, count).sort((a, b) => a - b);
}

async function generateAndInsert() {
  for (let batch = 1; batch <= TOTAL_BATCHES; batch++) {
    const { start, end } = batchRange(batch);
    const sample = deterministicSample(batch, start, end, config.workingPerBatch);
    const values = sample.map(ts => ({ batch, ts }));
    await sql`
      INSERT INTO valid_timestamps ${sql(values, 'batch', 'ts')}
      ON CONFLICT DO NOTHING
    `;
  }
}

function currentSeedHash(): string {
  return ethers.keccak256(ethers.toUtf8Bytes(config.timestampsSecretSeed));
}

export async function ensureTimestamps() {
  const rows = await sql<{ n: string }[]>`SELECT count(*) AS n FROM valid_timestamps`;
  const total = Number(rows[0]?.n ?? 0);
  const storedHash = await metaGet('timestamps_seed_hash');
  const seedHash = currentSeedHash();

  if (total > 0 && storedHash === seedHash) {
    console.log(`[timestamps] already seeded with current secret: ${total} rows`);
    return;
  }

  if (total > 0 && storedHash !== seedHash) {
    console.warn('[timestamps] secret seed changed — wiping valid_timestamps and regenerating');
    await sql`DELETE FROM valid_timestamps`;
  }

  console.log('[timestamps] generating deterministic working timestamps (secret seed)...');
  await generateAndInsert();
  await metaSet('timestamps_seed_hash', seedHash);
  const rows2 = await sql<{ n: string }[]>`SELECT count(*) AS n FROM valid_timestamps`;
  const t = Number(rows2[0]?.n ?? 0);
  console.log(`[timestamps] generated: ${t} rows (expect ${TOTAL_BATCHES * config.workingPerBatch})`);
}

export async function getBatchSizes(): Promise<Record<number, number>> {
  const rows = await sql<{ batch: number; n: string }[]>`
    SELECT batch, count(*) AS n FROM valid_timestamps GROUP BY batch
  `;
  const out: Record<number, number> = {};
  for (const r of rows) out[r.batch] = Number(r.n);
  return out;
}
