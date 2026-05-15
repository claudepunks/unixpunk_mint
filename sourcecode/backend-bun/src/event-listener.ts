import { ethers } from 'ethers';
import { config } from './config';
import { markConsumed, metaGet, metaSet } from './db';

const MINTED_TOPIC = 'topic';
const META_KEY = 'last_processed_block';
const BASE_POLL_INTERVAL_MS = 4_000;
const MAX_POLL_INTERVAL_MS = 60_000;
const RPC_TIMEOUT_MS = 10_000;
const MAX_CATCHUP_BLOCKS = 7200;

let lastProcessedBlock = 0;
let currentInterval = BASE_POLL_INTERVAL_MS;
let consecutiveErrors = 0;
let timer: ReturnType<typeof setTimeout> | null = null;
let stopped = false;

export const eventListenerHealth = {
  healthy: true,
  lastError: null as string | null,
  lastSuccessAt: 0,
  lastBlock: 0,
};

async function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('rpc_timeout')), ms);
    p.then((v) => { clearTimeout(t); resolve(v); }, (e) => { clearTimeout(t); reject(e); });
  });
}

async function processLog(log: ethers.Log) {
  const minter = ethers.getAddress('0x' + log.topics[1]!.slice(26));
  // Minted(address indexed minter, uint256 indexed tokenId, bytes32 indexed mintCodeHash)
  // topics[3] is the hash already — must NOT keccak256 it again.
  const mintCodeHash = log.topics[3]!;
  const tokenId = BigInt(log.topics[2]!).toString();

  const ok = await markConsumed(mintCodeHash, minter, Date.now());
  if (ok) {
    console.log(`[event-listener] Minted tokenId=${tokenId} minter=${minter} → consumed`);
  } else {
    console.log(`[event-listener] Minted tokenId=${tokenId} (unknown mintCode, skipped)`);
  }
}

async function pollMintedEvents(provider: ethers.JsonRpcProvider) {
  const latest = await withTimeout(provider.getBlockNumber(), RPC_TIMEOUT_MS);

  if (lastProcessedBlock === 0) {
    const stored = await metaGet(META_KEY);
    if (stored) {
      lastProcessedBlock = Number(stored);
      const gap = latest - lastProcessedBlock;
      console.log(`[event-listener] resuming from block ${lastProcessedBlock} (gap: ${gap} blocks)`);
      if (gap > MAX_CATCHUP_BLOCKS) {
        console.warn(`[event-listener] gap too large, capping to last ${MAX_CATCHUP_BLOCKS} blocks`);
        lastProcessedBlock = latest - MAX_CATCHUP_BLOCKS;
      }
    } else {
      lastProcessedBlock = latest - 1;
      console.log(`[event-listener] no checkpoint, starting from block ${lastProcessedBlock}`);
    }
  }

  if (latest <= lastProcessedBlock) {
    eventListenerHealth.lastBlock = latest;
    return;
  }

  let from = lastProcessedBlock + 1;
  while (from <= latest) {
    const to = Math.min(from + 999, latest);
    const logs = await withTimeout(
      provider.getLogs({
        address: config.contractAddress,
        fromBlock: from,
        toBlock: to,
        topics: [MINTED_TOPIC],
      }),
      RPC_TIMEOUT_MS
    );
    for (const log of logs) {
      await processLog(log);
    }
    lastProcessedBlock = to;
    await metaSet(META_KEY, String(to));
    from = to + 1;
  }
  eventListenerHealth.lastBlock = latest;
}

function scheduleNext(provider: ethers.JsonRpcProvider) {
  if (stopped) return;
  timer = setTimeout(() => tick(provider), currentInterval);
}

async function tick(provider: ethers.JsonRpcProvider) {
  try {
    await pollMintedEvents(provider);
    consecutiveErrors = 0;
    currentInterval = BASE_POLL_INTERVAL_MS;
    eventListenerHealth.healthy = true;
    eventListenerHealth.lastError = null;
    eventListenerHealth.lastSuccessAt = Date.now();
  } catch (err) {
    consecutiveErrors++;
    const msg = (err as Error).message?.slice(0, 120) ?? 'unknown';
    eventListenerHealth.lastError = msg;
    eventListenerHealth.healthy = consecutiveErrors < 3;
    currentInterval = Math.min(MAX_POLL_INTERVAL_MS, BASE_POLL_INTERVAL_MS * 2 ** Math.min(consecutiveErrors - 1, 4));
    console.error(`[event-listener] poll error (#${consecutiveErrors}): ${msg}; next in ${currentInterval / 1000}s`);
  } finally {
    scheduleNext(provider);
  }
}

export function startEventListener() {
  const provider = new ethers.JsonRpcProvider(config.publicRpcUrl);
  stopped = false;
  tick(provider);
  console.log(`[event-listener] polling ${config.publicRpcUrl} every ${BASE_POLL_INTERVAL_MS / 1000}s (max backoff ${MAX_POLL_INTERVAL_MS / 1000}s)`);
  return () => {
    stopped = true;
    if (timer) clearTimeout(timer);
  };
}
