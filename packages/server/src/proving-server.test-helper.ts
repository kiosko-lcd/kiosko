/**
 * For tests of the terminal and the tray against a fake Kiosko: the answer to
 * `POST /api/running/proof` that the Kiosko holding `key` would give
 * (running-proof.ts), for the address the request arrived at.
 */
import type { IncomingMessage, ServerResponse } from 'node:http';
import { runningProof } from './running-proof.ts';

export async function answerProof(req: IncomingMessage, res: ServerResponse, key: string): Promise<void> {
  let raw = '';
  for await (const c of req) raw += String(c);
  const nonce = (JSON.parse(raw) as { nonce: string }).nonce;
  res.setHeader('content-type', 'application/json');
  res.end(JSON.stringify({ proof: runningProof(key, nonce, { address: req.socket.localAddress ?? '', port: req.socket.localPort ?? 0 }) }));
}
