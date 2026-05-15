import { Elysia, t } from 'elysia';
import crypto from 'node:crypto';
import { ethers } from 'ethers';
import { config } from '../config';
import { stmts, issueCode } from '../db';
import { getActiveBatch } from '../schedule';
import { signMintAuth } from '../signer';
import { checkIpLimit, checkWalletLimit } from '../rate-limit';
import { logAttempt, type AttemptResult } from '../logger';
import { clientIp } from '../client-ip';

export const mintCodeRoute = new Elysia().post(
  '/mint-code',
  async ({ body, request, server, set }) => {
    const ip = clientIp(request, server as any);
    const ua = request.headers.get('user-agent');

    const reply = (status: number, result: AttemptResult, extra: Record<string, unknown> = {}, wallet?: string | null, ts?: number | null) => {
      logAttempt({ ip, wallet, timestamp: ts ?? null, result, ua });
      set.status = status;
      return { ok: false, error: result, ...extra };
    };

    const ipLimit = checkIpLimit(ip);
    if (!ipLimit.ok) {
      set.headers['retry-after'] = String(Math.ceil(ipLimit.retryInMs / 1000));
      return reply(429, 'rate_limit_ip', { retryInMs: ipLimit.retryInMs });
    }

    const { wallet, timestamp } = body as { wallet?: unknown; timestamp?: unknown };

    if (typeof wallet !== 'string' || !ethers.isAddress(wallet)) {
      return reply(400, 'invalid_wallet');
    }
    const normalizedWallet = ethers.getAddress(wallet);

    if (!Number.isInteger(timestamp)) {
      return reply(400, 'timestamp_must_be_integer_seconds', {}, normalizedWallet);
    }
    const ts = timestamp as number;

    const walletLimit = checkWalletLimit(normalizedWallet);
    if (!walletLimit.ok) {
      set.headers['retry-after'] = String(Math.ceil(walletLimit.retryInMs / 1000));
      return reply(429, 'rate_limit_wallet', { retryInMs: walletLimit.retryInMs }, normalizedWallet, ts);
    }

    const activeBatch = getActiveBatch();
    if (!activeBatch) {
      return reply(403, 'no_active_batch', {}, normalizedWallet, ts);
    }

    const validRow = stmts.isValidTimestamp.get(activeBatch, ts);
    if (!validRow) {
      return reply(403, 'invalid_timestamp_for_active_batch', { activeBatch }, normalizedWallet, ts);
    }

    // Timestamp is only marked consumed after on-chain mint (event listener).
    const consumed = stmts.isConsumed.get(ts);
    if (consumed) {
      return reply(409, 'timestamp_already_used', {}, normalizedWallet, ts);
    }

    try {
      const mintCode = '0x' + crypto.randomBytes(32).toString('hex');
      const mintCodeHash = ethers.keccak256(mintCode);
      const signature = await signMintAuth(normalizedWallet, mintCodeHash);

      const now = Date.now();
      issueCode(ts, normalizedWallet, activeBatch, mintCodeHash, now);

      logAttempt({ ip, wallet: normalizedWallet, timestamp: ts, result: 'ok', ua });

      return {
        ok: true,
        activeBatch,
        wallet: normalizedWallet,
        timestamp: ts,
        mintCode,
        mintCodeHash,
        signature,
        contract: config.contractAddress,
        chainId: config.chainId,
        priceWei: config.priceWei,
      };
    } catch (err) {
      console.error('[mint-code] internal_error', err);
      return reply(500, 'internal_error', {}, normalizedWallet, ts);
    }
  },
  {
    body: t.Object({
      wallet: t.String(),
      timestamp: t.Number(),
    }),
  }
);
