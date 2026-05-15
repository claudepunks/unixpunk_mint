import { Elysia } from 'elysia';
import { cors } from '@elysiajs/cors';
import crypto from 'node:crypto';
import { config } from './config';
import { signerWallet } from './signer';
import { migrate, sql } from './db';
import { ensureTimestamps } from './timestamps';
import { startEventListener, eventListenerHealth } from './event-listener';
import { scheduleRoute } from './routes/schedule';
import { findMintCodeRoute } from './routes/find-mint-code';
import { signMintCodeRoute } from './routes/sign-mint-code';
import { statsRoute } from './routes/stats';
import { checkIpLimit } from './rate-limit';
import { clientIp } from './client-ip';

await migrate();
await ensureTimestamps();
const stopEventListener = startEventListener();

const app = new Elysia()
  .onRequest(({ request, set, server }) => {
    const reqId = crypto.randomUUID().slice(0, 8);
    (request as Request & { _reqId?: string })._reqId = reqId;
    set.headers['x-request-id'] = reqId;

    const url = new URL(request.url);
    const isPostRoute = request.method === 'POST' &&
      (url.pathname.endsWith('/find-mint-code') || url.pathname.endsWith('/sign-mint-code'));
    if (isPostRoute) {
      const ip = clientIp(request, server as any);
      const limit = checkIpLimit(ip);
      if (!limit.ok) {
        set.status = 429;
        set.headers['retry-after'] = String(Math.ceil(limit.retryInMs / 1000));
        return new Response(JSON.stringify({ ok: false, error: 'rate_limit', retryInMs: limit.retryInMs }), {
          status: 429,
          headers: { 'content-type': 'application/json' },
        });
      }
    }
  })
  .use(
    cors({
      origin: config.corsOrigins,
      methods: ['GET', 'POST', 'OPTIONS'],
      allowedHeaders: ['Content-Type'],
      exposeHeaders: ['x-request-id', 'retry-after'],
    })
  )
  .get('/', () => ({ ok: true, service: 'cpunks-backend-bun' }))
  .get('/health', async ({ set }) => {
    const now = Date.now();
    let dbOk = false;
    try {
      await sql`SELECT 1`;
      dbOk = true;
    } catch (err) {
      console.error('[health] db check failed:', (err as Error).message?.slice(0, 200));
    }
    const listenerHealthy = eventListenerHealth.healthy;
    const ok = dbOk && listenerHealthy;
    if (!ok) set.status = 503;
    return {
      ok,
      db: dbOk ? 'up' : 'down',
      eventListener: listenerHealthy ? 'healthy' : 'stale',
      lastBlock: eventListenerHealth.lastBlock,
      lastSuccessAgeMs: eventListenerHealth.lastSuccessAt ? now - eventListenerHealth.lastSuccessAt : null,
      lastError: eventListenerHealth.lastError,
    };
  })
  .use(scheduleRoute)
  .use(findMintCodeRoute)
  .use(signMintCodeRoute)
  .use(statsRoute)
  .listen(config.port);

console.log(`CPUNKS backend (Bun/Elysia) listening on :${config.port}`);
console.log(`Backend signer: ${signerWallet.address}`);
console.log(`Contract: ${config.contractAddress}  ChainID: ${config.chainId}`);
console.log(`Rate limits: 10s cooldown per IP and per wallet`);
console.log(`Trust proxy: ${config.trustProxy}`);

let shuttingDown = false;
async function shutdown(signal: string) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`[shutdown] received ${signal}, draining…`);
  try { stopEventListener(); } catch (err) { console.error('[shutdown] event-listener stop error:', err); }
  try { await app.stop?.(); } catch (err) { console.error('[shutdown] app stop error:', err); }
  try { await sql.end({ timeout: 5 }); } catch (err) { console.error('[shutdown] db close error:', err); }
  console.log('[shutdown] done');
  process.exit(0);
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
