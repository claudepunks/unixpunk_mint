import { Elysia, t } from 'elysia';
import crypto from 'node:crypto';
import { ethers } from 'ethers';
import { sql, issueCode } from '../db';
import { getActiveBatch, checkBatch1Closed } from '../schedule';
import { checkWalletLimit } from '../rate-limit';

export const findMintCodeRoute = new Elysia().post(
  '/find-mint-code',
  async ({ body, set }) => {
    const { timestamp, wallet } = body as { timestamp?: unknown; wallet?: unknown };

    if (typeof wallet !== 'string' || !ethers.isAddress(wallet)) {
      set.status = 400;
      return { ok: false, error: 'invalid_wallet' };
    }
    const normalizedWallet = ethers.getAddress(wallet);

    const walletLimit = checkWalletLimit(normalizedWallet);
    if (!walletLimit.ok) {
      set.status = 429;
      set.headers['retry-after'] = String(Math.ceil(walletLimit.retryInMs / 1000));
      return { ok: false, error: 'rate_limit_wallet', retryInMs: walletLimit.retryInMs };
    }

    if (!Number.isInteger(timestamp)) {
      return { ok: false, error: 'timestamp_must_be_integer_seconds' };
    }
    const ts = timestamp as number;

    const batch1End = await checkBatch1Closed();
    const activeBatch = getActiveBatch(Date.now(), batch1End);
    if (!activeBatch) {
      return { ok: false, error: 'no_active_batch' };
    }

    const validRows = await sql`
      SELECT batch FROM valid_timestamps WHERE batch = ${activeBatch} AND ts = ${ts}
    `;
    if (!validRows[0]) {
      return { ok: false, error: 'invalid_timestamp' };
    }

    const consumedRows = await sql`
      SELECT ts FROM consumed_timestamps WHERE ts = ${ts}
    `;
    if (consumedRows[0]) {
      return { ok: false, error: 'timestamp_already_used' };
    }

    const mintCode = '0x' + crypto.randomBytes(32).toString('hex');
    const mintCodeHash = ethers.keccak256(mintCode);

    const issueResult = await issueCode(ts, normalizedWallet, activeBatch, mintCodeHash, Date.now());
    if (issueResult === 'timestamp_already_issued') {
      return { ok: false, error: 'timestamp_already_issued' };
    }

    return { ok: true, mintCode, activeBatch };
  },
  {
    body: t.Object({
      timestamp: t.Number(),
      wallet: t.String(),
    }),
  }
);
