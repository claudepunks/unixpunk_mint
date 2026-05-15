import { Elysia, t } from 'elysia';
import { ethers } from 'ethers';
import { config } from '../config';
import { sql } from '../db';
import { signMintAuth } from '../signer';
import { checkWalletLimit } from '../rate-limit';
import { logAttempt } from '../logger';
import { clientIp } from '../client-ip';
import { isMintCodeHashUsed } from '../mint-code-status';
import { getActiveBatch, checkBatch1Closed } from '../schedule';

export const signMintCodeRoute = new Elysia().post(
  '/sign-mint-code',
  async ({ body, request, server, set }) => {
    const ip = clientIp(request, server as any);
    const ua = request.headers.get('user-agent');

    const { mintCode, wallet } = body as { mintCode?: unknown; wallet?: unknown };

    if (typeof wallet !== 'string' || !ethers.isAddress(wallet)) {
      set.status = 400;
      return { ok: false, error: 'invalid_wallet' };
    }
    const normalizedWallet = ethers.getAddress(wallet);

    if (typeof mintCode !== 'string' || !/^0x[0-9a-fA-F]{64}$/.test(mintCode)) {
      set.status = 400;
      return { ok: false, error: 'invalid_mint_code' };
    }

    const walletLimit = checkWalletLimit(normalizedWallet);
    if (!walletLimit.ok) {
      set.headers['retry-after'] = String(Math.ceil(walletLimit.retryInMs / 1000));
      set.status = 429;
      logAttempt({ ip, wallet: normalizedWallet, timestamp: null, result: 'rate_limit_wallet', ua });
      return { ok: false, error: 'rate_limit_wallet', retryInMs: walletLimit.retryInMs };
    }

    const mintCodeHash = ethers.keccak256(mintCode);

    const issuedRows = await sql<{ timestamp: number; batch: number; wallet: string }[]>`
      SELECT timestamp, batch, wallet FROM issued_codes WHERE mint_code_hash = ${mintCodeHash}
    `;
    const issued = issuedRows[0];
    if (!issued) {
      set.status = 404;
      return { ok: false, error: 'mint_code_not_found' };
    }

    if (!ethers.isAddress(issued.wallet) || ethers.getAddress(issued.wallet) !== normalizedWallet) {
      set.status = 403;
      logAttempt({ ip, wallet: normalizedWallet, timestamp: issued.timestamp, result: 'wallet_mismatch', ua });
      return { ok: false, error: 'wallet_mismatch' };
    }

    const consumedRows = await sql`
      SELECT ts FROM consumed_timestamps WHERE mint_code_hash = ${mintCodeHash}
    `;
    if (consumedRows[0]) {
      set.status = 409;
      return { ok: false, error: 'mint_code_already_used' };
    }

    const batch1End = await checkBatch1Closed();
    const activeBatch = getActiveBatch(Date.now(), batch1End);
    if (activeBatch !== issued.batch) {
      set.status = 409;
      logAttempt({ ip, wallet: normalizedWallet, timestamp: issued.timestamp, result: 'batch_closed', ua });
      return { ok: false, error: 'batch_closed' };
    }

    try {
      const onChainUsed = await isMintCodeHashUsed(mintCodeHash);
      if (onChainUsed) {
        set.status = 409;
        return { ok: false, error: 'mint_code_already_used' };
      }
    } catch (err) {
      console.warn('[sign-mint-code] on-chain check failed, proceeding:', (err as Error).message?.slice(0, 120));
    }

    try {
      const signature = await signMintAuth(normalizedWallet, mintCodeHash);
      logAttempt({ ip, wallet: normalizedWallet, timestamp: issued.timestamp, result: 'ok', ua });
      return {
        ok: true,
        mintCode,
        mintCodeHash,
        signature,
        contract: config.contractAddress,
        chainId: config.chainId,
        priceWei: config.priceWei,
      };
    } catch (err) {
      console.error('[sign-mint-code] error', err);
      set.status = 500;
      logAttempt({ ip, wallet: normalizedWallet, timestamp: null, result: 'internal_error', ua });
      return { ok: false, error: 'internal_error' };
    }
  },
  {
    body: t.Object({
      mintCode: t.String(),
      wallet: t.String(),
    }),
  }
);
