import { ethers } from 'ethers';

function need(name: string): string {
  const v = Bun.env[name];
  if (!v) throw new Error(`Missing env: ${name}`);
  return v;
}

export const config = {
  port: Number(Bun.env.PORT ?? 3000),
  chainId: Number(Bun.env.CHAIN_ID ?? 11155111),
  contractAddress: ethers.getAddress(need('CPUNKS_CONTRACT')),
  signerPrivateKey: need('BACKEND_SIGNER_PRIVATE_KEY'),
  mintStartIso: need('MINT_START_ISO'),
  priceWei: Bun.env.PRICE_WEI ?? '1111000000000000',

  dbPath: Bun.env.DB_PATH ?? './data/cpunks.db',
  databaseUrl: Bun.env.DATABASE_URL ?? 'postgres://localhost:5432/cpunks',
  publicRpcUrl: Bun.env.PUBLIC_RPC_URL ?? 'rpc',

  rateLimitIpPerMin: Number(Bun.env.RATE_LIMIT_IP_PER_MIN ?? 30),
  rateLimitWalletPerHour: Number(Bun.env.RATE_LIMIT_WALLET_PER_HOUR ?? 10),
  rateLimitWalletChecksPerHour: Number(Bun.env.RATE_LIMIT_WALLET_CHECKS_PER_HOUR ?? 30),
  statsCacheMs: Number(Bun.env.STATS_CACHE_MS ?? 5000),

  corsOrigins: (Bun.env.CORS_ORIGINS ?? 'http://localhost:5173,http://127.0.0.1:5173')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean),

  timestampsRangeStart: Number(Bun.env.TIMESTAMPS_RANGE_START ?? 1498176000),
  timestampsRangeEnd: Number(Bun.env.TIMESTAMPS_RANGE_END ?? 1498262400),
  workingPerBatch: Number(Bun.env.WORKING_PER_BATCH ?? 1111),
  timestampsSecretSeed: need('TIMESTAMPS_SECRET_SEED'),
  trustProxy: (Bun.env.TRUST_PROXY ?? 'false').toLowerCase() === 'true',
};

if (!config.timestampsSecretSeed || config.timestampsSecretSeed.length < 32) {
  throw new Error('TIMESTAMPS_SECRET_SEED must be at least 32 chars');
}
