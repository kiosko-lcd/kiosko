/**
 * The port a server of a test listens on. Tests start servers on port 0, so the system picks one
 * no other test (in this file or a parallel one) has: a random port of our own could be taken.
 */
import { once } from 'node:events';
import type { Server } from 'node:net';

export async function portOf(server: Server): Promise<number> {
  if (!server.listening) await once(server, 'listening');
  const a = server.address();
  if (!a || typeof a !== 'object') throw new Error('not listening on a port');
  return a.port;
}

/**
 * A port nothing listens on now, picked by the system (bound and let go), for a server a test can't
 * start on port 0 itself (one whose port is in the config it is given).
 */
export async function freePort(host = '127.0.0.1'): Promise<number> {
  const { createServer } = await import('node:net');
  const s = createServer();
  s.listen(0, host);
  const port = await portOf(s);
  await new Promise<void>((ok) => s.close(() => ok()));
  return port;
}
