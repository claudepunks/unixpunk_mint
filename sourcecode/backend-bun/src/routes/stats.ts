import { Elysia } from 'elysia';
import { config } from '../config';

type Stats = { totalMinted: string; maxSupply: string };

const STALE_MAX_MS = 60_000;
let cache: { at: number; data: Stats } | null = null;

async function rpcCall(data: string): Promise<string> {
  const body = JSON.stringify({
    jsonrpc: '2.0',
    method: 'eth_call',
    params: [{ to: config.contractAddress, data }, 'latest'],
    id: 1,
  });
  const res = await fetch(config.publicRpcUrl, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body,
  });
  const json = (await res.json()) as { result?: string; error?: { message?: string } };
  if (!json.result) throw new Error(json.error?.message ?? 'rpc_error');
  return json.result;
}

function hexToBigInt(hex: string): bigint {
  return BigInt(hex);
}

export async function loadStats(): Promise<Stats> {
  const [totalHex, maxHex] = await Promise.all([
    rpcCall('0xa2309ff8'), // totalMinted()
    rpcCall('0xd5abeb01'), // maxSupply()
  ]);
  return {
    totalMinted: hexToBigInt(totalHex).toString(),
    maxSupply: hexToBigInt(maxHex).toString(),
  };
}

export const statsRoute = new Elysia().get('/stats', async ({ set }) => {
  const now = Date.now();
  if (cache && now - cache.at < config.statsCacheMs) {
    return cache.data;
  }
  try {
    const data = await loadStats();
    cache = { at: now, data };
    return data;
  } catch (err) {
    console.error('[stats] rpc_error', err);
    if (cache && now - cache.at < STALE_MAX_MS) return cache.data;
    set.status = 502;
    return { error: 'rpc_unavailable' };
  }
});
