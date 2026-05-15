const WINDOW_MS = 10_000;

const ipBuckets     = new Map<string, number>();
const walletBuckets = new Map<string, number>();

function check(map: Map<string, number>, key: string, now: number): { ok: true } | { ok: false; retryInMs: number } {
  const last = map.get(key);
  if (last !== undefined) {
    const elapsed = now - last;
    if (elapsed < WINDOW_MS) return { ok: false, retryInMs: WINDOW_MS - elapsed };
  }
  map.set(key, now);
  return { ok: true };
}

export function checkIpLimit(ip: string, now: number = Date.now()) {
  return check(ipBuckets, ip, now);
}

export function checkWalletLimit(wallet: string, now: number = Date.now()) {
  return check(walletBuckets, wallet, now);
}

// Cleanup stale entries every 5 minutes
setInterval(() => {
  const cutoff = Date.now() - WINDOW_MS;
  for (const [k, v] of ipBuckets)     if (v < cutoff) ipBuckets.delete(k);
  for (const [k, v] of walletBuckets) if (v < cutoff) walletBuckets.delete(k);
}, 5 * 60_000).unref();
