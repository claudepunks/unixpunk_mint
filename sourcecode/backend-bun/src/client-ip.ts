import { config } from './config';

export function clientIp(
  req: Request,
  server: { requestIP?: (r: Request) => { address?: string } | null } | undefined
): string {
  if (config.trustProxy) {
    const xff = req.headers.get('x-forwarded-for');
    if (xff) {
      const first = xff.split(',')[0];
      if (first) return first.trim();
    }
    const real = req.headers.get('x-real-ip');
    if (real) return real.trim();
  }
  try {
    const sock = server?.requestIP?.(req);
    if (sock && sock.address) return sock.address;
  } catch {}
  return 'unknown';
}
