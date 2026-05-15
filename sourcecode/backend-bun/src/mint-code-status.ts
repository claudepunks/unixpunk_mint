import { config } from './config';

// selector for mintCodeHashUsed(bytes32)
const SELECTOR = '0x7ed83268';
const CACHE_MS = 5_000;
const RPC_TIMEOUT_MS = 8_000;

const cache = new Map<string, { at: number; used: boolean }>();

export async function isMintCodeHashUsed(mintCodeHash: string): Promise<boolean> {
  const cached = cache.get(mintCodeHash);
  const now = Date.now();
  if (cached) {
    if (now - cached.at < CACHE_MS) return cached.used;
    cache.delete(mintCodeHash);
  }

  const data = SELECTOR + mintCodeHash.replace(/^0x/, '').padStart(64, '0');
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), RPC_TIMEOUT_MS);
  try {
    const res = await fetch(config.publicRpcUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        method: 'eth_call',
        params: [{ to: config.contractAddress, data }, 'latest'],
        id: 1,
      }),
      signal: ctrl.signal,
    });
    const json = (await res.json()) as { result?: string; error?: { message?: string } };
    if (!json.result) throw new Error(json.error?.message ?? 'rpc_error');
    const used = BigInt(json.result) !== 0n;
    cache.set(mintCodeHash, { at: now, used });
    return used;
  } finally {
    clearTimeout(timer);
  }
}
