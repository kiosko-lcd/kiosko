/**
 * The network-screens server (docs/browser-screens.md): a second, separate
 * HTTP server, off unless the config switches it on, for browsers showing a
 * Kiosko screen. It is a server object of its own, not the editor's with
 * fewer permissions: it has no route to the editor, its API, the config or
 * the plugins. What it serves, and nothing else (404):
 *
 *   GET /            the viewer page (packages/web/src/viewer, built to dist/viewer)
 *   GET /viewer.js   its code
 *   GET /viewer.css  its look
 *   GET /icon.svg    the icon (the home-screen shortcut)
 *   GET /ca.crt      with Kiosko's own certificate (HTTPS), its authority: what a
 *                    device installs to trust the page
 *   GET /ws          the WebSocket: pairing and, for a paired viewer, the frames
 *                    (BrowserHub in @kiosko/core does the talking)
 *
 * With HTTPS (`listen`'s `tls`, screens-tls.ts) it is all of that over TLS, on
 * the same port: a small TCP server in front looks at each connection's first
 * byte and hands a TLS handshake to the HTTPS server. Anything else is plain
 * http: it gets a redirect to https:// when the config asks for one, and is
 * closed otherwise, so nothing is ever served unencrypted.
 *
 * Limits: so many connections at once, so many WebSockets per address, small
 * messages from the viewers, and a wrong pairing code makes the next one wait
 * (the hub's).
 */
import { createHash } from 'node:crypto';
import { readFileSync, existsSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { createServer as createHttpsServer } from 'node:https';
import { createServer as createNetServer, isIP, type Server as NetServer, type Socket } from 'node:net';
import { join } from 'node:path';
import type { Duplex } from 'node:stream';
import type { SecureContextOptions } from 'node:tls';
import { MAX_VIEWER_MESSAGE, type BrowserHub } from '@kiosko/core';
import { acceptWebSocket } from './ws.ts';

export interface ScreensServerOptions {
  hub: BrowserHub;
  /** Folder with the built viewer (index.html, viewer.js, viewer.css). */
  viewerDir: string;
  log?: (m: string) => void;
  /** Connections at once (HTTP and WebSockets). */
  maxConnections?: number;
  /** WebSockets from one address at once. */
  maxPerAddress?: number;
  /** Kiosko's own certificate authority (DER), served at /ca.crt while there is one. */
  authority?: () => Buffer | null;
}

/** HTTPS for `listen` (screens-tls.ts prepares it). */
export interface ScreensTlsSetup {
  /** The certificate and key (or a PKCS#12 bundle), as node:tls takes them. */
  context: SecureContextOptions;
  /** Plain http on the same port: a redirect to https:// (true), or the connection closed (false). */
  redirect: boolean;
  /** Each connection's local address, before its handshake: new options when this computer's certificate must change for it. */
  onConnection?(localAddress: string): SecureContextOptions | null;
  /** A browser that broke off the handshake (most often: it doesn't trust the certificate). */
  onRefused?(address: string, reason: string): void;
}

/** The files it serves, by path: the whole list. */
const FILES: Record<string, { file: string; type: string }> = {
  '/': { file: 'index.html', type: 'text/html; charset=utf-8' },
  '/index.html': { file: 'index.html', type: 'text/html; charset=utf-8' },
  '/viewer.js': { file: 'viewer.js', type: 'text/javascript; charset=utf-8' },
  '/viewer.css': { file: 'viewer.css', type: 'text/css; charset=utf-8' },
  '/icon.svg': { file: 'icon.svg', type: 'image/svg+xml' },
};

const HEADERS = {
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'x-frame-options': 'DENY',
  'cross-origin-resource-policy': 'same-origin',
  // Its own script and style only; frames come as blobs; the WebSocket goes back where the page came from.
  'content-security-policy': "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' blob: data:; media-src blob: data:; connect-src 'self' ws: wss:; manifest-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
};

export class ScreensServer {
  private readonly o: Required<Omit<ScreensServerOptions, 'log' | 'authority'>> & Pick<ScreensServerOptions, 'log' | 'authority'>;
  /** What listens: the HTTP server, or with HTTPS the TCP server in front. */
  private server: NetServer | null = null;
  /** The servers it hands connections to (HTTPS and the redirect), closed with it. */
  private inner: Server[] = [];
  private https: ReturnType<typeof createHttpsServer> | null = null;
  private readonly perAddress = new Map<string, number>();
  private readonly sockets = new Set<Duplex>();
  /** With HTTPS, every connection the TCP server in front took, until it closes. */
  private readonly raw = new Set<Socket>();
  private readonly cache = new Map<string, Buffer>();
  private bound: { host: string; port: number; secure: boolean } | null = null;

  constructor(o: ScreensServerOptions) {
    this.o = { maxConnections: 32, maxPerAddress: 4, ...o };
  }

  /** Where it listens now, and whether over HTTPS (null: it doesn't). */
  get listening(): { host: string; port: number; secure: boolean } | null {
    return this.bound;
  }

  /** A new certificate for the connections from now on (the ones open keep theirs). */
  setContext(context: SecureContextOptions): void {
    this.https?.setSecureContext(context);
  }

  private file(path: string): Buffer | null {
    const f = FILES[path];
    if (!f) return null;
    let b = this.cache.get(f.file);
    if (!b) {
      const p = join(this.o.viewerDir, f.file);
      if (!existsSync(p)) return null;
      b = readFileSync(p);
      this.cache.set(f.file, b);
    }
    return b;
  }

  private request(req: IncomingMessage, res: ServerResponse): void {
    const path = new URL(req.url ?? '/', 'http://x').pathname;
    const ca = path === '/ca.crt' && (req.method === 'GET' || req.method === 'HEAD') ? (this.o.authority?.() ?? null) : null;
    if (ca) {
      res.writeHead(200, { 'content-type': 'application/x-x509-ca-cert', 'content-length': String(ca.length), 'content-disposition': 'attachment; filename="kiosko-ca.crt"', 'cache-control': 'no-cache', ...HEADERS });
      return void res.end(req.method === 'HEAD' ? undefined : ca);
    }
    const f = FILES[path];
    const body = (req.method === 'GET' || req.method === 'HEAD') && f ? this.file(path) : null;
    if (!f || !body) {
      res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store', ...HEADERS });
      return void res.end(f && (req.method === 'GET' || req.method === 'HEAD') ? 'The viewer is not built. Run `npm run web:build`.\n' : 'Not found\n');
    }
    res.writeHead(200, { 'content-type': f.type, 'content-length': String(body.length), 'cache-control': 'no-cache', ...HEADERS });
    res.end(req.method === 'HEAD' ? undefined : body);
  }

  private upgrade(req: IncomingMessage, sock: Duplex, head: Buffer): void {
    const path = new URL(req.url ?? '/', 'http://x').pathname;
    const address = (req.socket.remoteAddress ?? '').replace(/^::ffff:/, '');
    const refuse = (status: string): void => void sock.end(`HTTP/1.1 ${status}\r\nconnection: close\r\ncontent-length: 0\r\n\r\n`);
    if (path !== '/ws') return refuse('404 Not Found');
    // A page from somewhere else (a site the tablet visits) may not talk to Kiosko: only the viewer, served from here.
    const origin = req.headers.origin;
    if (origin !== undefined) {
      let host = '';
      try {
        host = new URL(origin).host;
      } catch {
        /* not a URL: refused below */
      }
      if (host !== req.headers.host) return refuse('403 Forbidden');
    }
    const n = this.perAddress.get(address) ?? 0;
    if (n >= this.o.maxPerAddress) return refuse('429 Too Many Requests');
    if (head.length) sock.unshift(head);
    const ws = acceptWebSocket(req, sock, { maxMessage: MAX_VIEWER_MESSAGE });
    if (!ws) return;
    this.perAddress.set(address, n + 1);
    this.sockets.add(sock);
    ws.onClose(() => {
      this.sockets.delete(sock);
      const left = (this.perAddress.get(address) ?? 1) - 1;
      if (left > 0) this.perAddress.set(address, left);
      else this.perAddress.delete(address);
    });
    this.o.hub.accept({ address, send: (m) => ws.send(m), close: () => ws.close(), onMessage: (f) => ws.onMessage(f), onClose: (f) => ws.onClose(f) });
  }

  /**
   * Plain http on an HTTPS port: a redirect to the same address over https (temporary and not
   * cached, so turning HTTPS off later doesn't leave browsers stuck on it), and nothing else.
   */
  private redirect(req: IncomingMessage, res: ServerResponse): void {
    const port = this.bound?.port ?? 0;
    const wanted = /^\[([0-9a-f:.]+)\](?::\d+)?$|^([a-z0-9.-]+)(?::\d+)?$/i.exec(req.headers.host ?? '');
    const asked = wanted?.[1] ?? wanted?.[2] ?? '';
    const local = (req.socket.localAddress ?? '').replace(/^::ffff:/, '');
    const host = asked && (isIP(asked) || /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*$/i.test(asked)) ? asked : local;
    const path = (req.url ?? '/').startsWith('/') ? req.url! : '/';
    res.writeHead(307, { location: `https://${isIP(host) === 6 ? `[${host}]` : host}:${port}${path}`, 'cache-control': 'no-store', 'content-length': '0', ...HEADERS });
    res.end();
  }

  /** With HTTPS: a TLS handshake goes to the HTTPS server; plain http to the redirect, or closed. */
  private sniff(sock: Socket, app: ReturnType<typeof createHttpsServer>, plain: Server | null, tls: ScreensTlsSetup): void {
    this.raw.add(sock);
    sock.once('close', () => this.raw.delete(sock));
    sock.on('error', () => sock.destroy());
    // Nothing said within 10 s: let the slot go.
    sock.setTimeout(10_000, () => sock.destroy());
    sock.once('readable', () => {
      const first = sock.read(1) as Buffer | null;
      if (!first) return void sock.destroy();
      sock.setTimeout(0);
      sock.unshift(first);
      // 0x16: a TLS record of the handshake (a ClientHello).
      if (first[0] === 0x16) {
        const next = tls.onConnection?.(sock.localAddress ?? '');
        if (next) app.setSecureContext(next);
        app.emit('connection', sock);
      } else if (plain) plain.emit('connection', sock);
      else sock.destroy();
    });
  }

  /**
   * Starts listening, over HTTPS with `tls`; rejects if the port is taken (or the address is not
   * this computer's, or the certificate doesn't load).
   */
  async listen(host: string, port: number, tls?: ScreensTlsSetup | null): Promise<void> {
    await this.close();
    this.cache.clear();
    const setup = (srv: Server) => {
      srv.headersTimeout = 10_000;
      srv.requestTimeout = 15_000;
      srv.on('clientError', (_e, sock) => sock.destroy());
      return srv;
    };
    let server: NetServer;
    if (!tls) {
      const http = setup(createServer((req, res) => this.request(req, res)));
      http.on('upgrade', (req, sock, head) => this.upgrade(req, sock, head));
      server = http;
    } else {
      const app = createHttpsServer({ ...tls.context, handshakeTimeout: 10_000, minVersion: 'TLSv1.2' }, (req, res) => this.request(req, res));
      setup(app);
      app.on('upgrade', (req, sock, head) => this.upgrade(req, sock, head));
      app.on('tlsClientError', (err, sock) => {
        tls.onRefused?.((sock.remoteAddress ?? '').replace(/^::ffff:/, ''), err.message);
        sock.destroy();
      });
      const plain = tls.redirect ? setup(createServer((req, res) => this.redirect(req, res))) : null;
      // An old page's WebSocket over plain http: no redirect for those, the page reloads itself (viewer.ts).
      plain?.on('upgrade', (_req, sock) => void sock.end('HTTP/1.1 400 Bad Request\r\nconnection: close\r\ncontent-length: 0\r\n\r\n'));
      server = createNetServer((sock) => this.sniff(sock, app, plain, tls));
      this.https = app;
      this.inner = [app, ...(plain ? [plain] : [])];
    }
    server.maxConnections = this.o.maxConnections;
    await new Promise<void>((ok, fail) => {
      server.once('error', fail);
      server.listen(port, host, () => {
        server.off('error', fail);
        ok();
      });
    });
    server.on('error', (e) => this.o.log?.(`network screens: ${e.message}`));
    this.server = server;
    // Which viewer it serves, for the pages left open from before (HELLO's `viewer`).
    const h = createHash('sha256');
    for (const f of ['/', '/viewer.js', '/viewer.css']) h.update(this.file(f) ?? '');
    this.o.hub.viewerTag = this.file('/viewer.js') ? h.digest('hex').slice(0, 12) : null;
    const a = server.address();
    this.bound = { host, port: typeof a === 'object' && a ? a.port : port, secure: !!tls };
    this.o.hub.setServer(true);
    this.o.log?.(`network screens: listening on ${host}:${this.bound.port}${tls ? ` (https${tls.redirect ? ', http redirected' : ''})` : ''}`);
  }

  async close(): Promise<void> {
    const s = this.server;
    if (!s) return;
    const inner = this.inner;
    this.server = null;
    this.inner = [];
    this.https = null;
    this.bound = null;
    this.o.hub.setServer(false);
    this.o.hub.closeAll();
    // Upgraded sockets are not the HTTP server's any more: closed by hand.
    for (const sock of this.sockets) sock.destroy();
    this.sockets.clear();
    for (const sock of this.raw) sock.destroy();
    this.raw.clear();
    await new Promise<void>((ok) => {
      s.close(() => ok());
      for (const srv of [s, ...inner]) if ('closeAllConnections' in srv) (srv as Server).closeAllConnections();
      setTimeout(ok, 2000).unref();
    });
    this.perAddress.clear();
  }
}
