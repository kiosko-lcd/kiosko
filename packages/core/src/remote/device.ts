/**
 * The `remote` panel driver: a Kiosko remote screen on the network
 * (firmware/esp32-screen, docs/remote-screen.md).
 *
 * One persistent session per screen. Frames go out one at a time: the next
 * leaves when the screen has ACKed the last, and it is always the newest
 * (frames painted meanwhile replace each other, nothing queues up on a slow
 * link). An unchanged picture is not resent; a ping every few seconds keeps
 * the session. When the screen goes away the driver says "offline" (not an
 * error) and comes back with a growing pause, or at once when the screen
 * announces itself again; on every (re)connection it pushes the screen's
 * settings (Kiosko's rotation is the truth) and the current frame.
 *
 * A screen that says `input` in its INFO sends taps (INPUT, as a browser
 * screen does; no firmware does yet): handed on with the number the runner
 * knows the frame by (`seq`), the ACKs saying when each reached the glass
 * (`shownAt`). Kiosko tells it whether to send them and to mark them (SET
 * `input`, `ring`).
 */
import type { DeviceInputs, DeviceOwner, DeviceStatus } from '../devices.ts';
import { isFull, type FrameUpdate } from '../frame-parts.ts';
import { PartsChannel } from './parts-channel.ts';
import { FrameSeqs, InputListeners, readTap } from './screen-input.ts';
import type { PresenceInfo } from '../presence.ts';
import { PORT, PROTO_V1, PROTO_V1_END, type Proto } from './crypto.ts';
import { ScreenError, T, nextSealed, openSession, sendSealed, type ScreenInfo, type Wire } from './link.ts';
import { browser, type FoundScreen } from './mdns.ts';
import type { Session } from './crypto.ts';
import { firmwareOffer } from './firmware.ts';

export interface RemoteConfig {
  driver: 'remote';
  /** The screen's stable id (from its MAC), as its announcement and its INFO say. */
  uid: string;
  /** Its name when it was added (shown until it says another). */
  id?: string;
  /** The pairing key, 64 hex digits (secret). */
  key?: string;
  /** The key came from a protocol 2 (post-quantum) pairing: protocol 1 is refused from then on. */
  pq?: boolean;
  /** Address to use instead of looking it up by mDNS. */
  host?: string;
  port?: number;
  /** Backlight 0-100, pushed on every connection (firmware 0.1.2 on; older ones ignore it). */
  brightness?: number;
  /** Night mode (see backlight.ts); the runtime works it out and calls `setDim`. */
  night?: { start: string; end: string; brightness: number };
  jpegQuality?: number;
}

export interface RemoteStatus {
  online: boolean;
  id: string;
  host: string | null;
  fw: string;
  model: string;
  /** Native size, and the angle it shows at now. */
  w: number;
  h: number;
  rot: number;
  fps: number;
  /** Round trip of the last frame: sent → ACKed, ms. */
  rttMs: number | null;
  decodeMs: number | null;
  lastFrameAt: number | null;
  /** Frames painted here but replaced by a newer one before they could go. */
  dropped: number;
  since: number | null;
  /** The chip's temperature, °C, as the screen last said (firmware 0.1.2 on; null: it doesn't say). */
  tempC: number | null;
  /** Its backlight, 0-100 (firmware 0.1.2 on; null: an older one, without brightness). */
  bright: number | null;
  /** The dimming Kiosko asks for now (night, a black screen), 0-100; null: none. */
  dim: number | null;
  /** Whether its firmware dims (0.1.4 on: it says `dim` in its state); null until it says its state. */
  dimmable: boolean | null;
  /** A newer firmware this Kiosko brings for it (see firmware.ts); null: none. */
  firmwareOffer: string | null;
  /** It takes frames in parts (PATCH: its firmware says `patch`). */
  parts: boolean;
  /** How well its clock is known (half the best round trip), ms; null: not yet. */
  clockMs: number | null;
  /**
   * How quantum-safe the link is (docs/remote-screen.md): `pq`, protocol 2 and a key from a protocol 2
   * pairing; `oldKey`, protocol 2 sessions on a key from before it (pair again); `oldFirmware`, the
   * screen speaks protocol 1 only (update it, then pair again). Null until it was online.
   */
  pq: 'pq' | 'oldKey' | 'oldFirmware' | null;
}

/** What the driver needs of the mDNS browser (tests: a fake). */
export interface ScreenFinder {
  get(uid: string): FoundScreen | undefined;
  retain(): void;
  release(): void;
  query(): void;
  on(event: 'found', f: (s: FoundScreen) => void): unknown;
  off(event: 'found', f: (s: FoundScreen) => void): unknown;
}

export interface RemoteDeps {
  /** Screens heard on the LAN. Default: the process's ScreenBrowser. */
  browser?: ScreenFinder;
  open?: typeof openSession;
  /** First pause after a failure, ms (doubles up to `maxRetryMs`). */
  retryMs?: number;
  maxRetryMs?: number;
  pingMs?: number;
  /** What to push on connect besides the rotation. */
  settings?: () => { lang?: string; tz?: string };
  now?: () => number;
}

const ROTATIONS = [0, 90, 180, 270];

/** A brightness to push: 0-100, whole; null when none is set (the screen keeps its own). */
export function brightnessOf(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? Math.min(100, Math.max(0, Math.round(v))) : null;
}

export class RemoteDevice {
  readonly status: DeviceStatus & { remote: RemoteStatus };
  private readonly cfg: RemoteConfig;
  private readonly log: (m: string) => void;
  private rotate: number;
  private rotDirty = false;
  private readonly deps: Required<Pick<RemoteDeps, 'retryMs' | 'maxRetryMs' | 'pingMs'>> & RemoteDeps;
  private readonly key: Buffer | null;
  private readonly mdns: NonNullable<RemoteDeps['browser']>;
  private latest: Buffer | null = null;
  private latestNum = 0;
  private fresh = false;
  private readonly channel = new PartsChannel();
  owner: DeviceOwner | null = null;
  /** What the screen said of itself in this session (its message size, whether it takes parts). */
  private info: ScreenInfo | null = null;
  private wasTimeline = false;
  /** What the runner was last told of `parts()`. */
  private toldParts = false;
  /** The screen refused parts for their size: whole frames until then (Date.now()). */
  private partsRefusedUntil = 0;
  private led: { rgb: string; blink: number } | null = null;
  private ledDirty = false;
  private dim: number | null = null;
  private dimDirty = false;
  /** The runner's numbers for the frames (`seq`), what each message sent showed, and when it was ACKed. */
  private readonly seqs = new FrameSeqs();
  /** The number of the frame `latest` is. */
  private latestSeq = 0;
  private readonly taps = new InputListeners();
  /** Whether Kiosko wants its taps and its mark where it was touched (`touch.mode`, `touch.feedback`). */
  private touch = { on: true, ring: true };
  private touchDirty = false;
  readonly input: DeviceInputs;
  private closed = false;
  private paused = 0;
  private wire: Wire | null = null;
  private failures = 0;
  private lastSay = '';
  private frameTimes: number[] = [];
  private running: Promise<void> | null = null;
  private idle: (() => void)[] = [];
  private connected = false;
  private readonly waiters = new Set<(why: Why) => void>();
  private readonly onFound = (s: FoundScreen) => {
    if (s.uid === this.cfg.uid) this.notify('found');
  };

  constructor(cfg: RemoteConfig, log: (m: string) => void, rotate = 0, deps: RemoteDeps = {}) {
    const self = this;
    this.input = {
      get kinds() {
        return self.connected ? (self.info?.input ?? []) : [];
      },
      on: (l) => this.taps.on(l),
      configure: (o) => {
        if (o.on === this.touch.on && o.ring === this.touch.ring) return;
        this.touch = { on: o.on, ring: o.ring };
        this.touchDirty = true;
        this.notify('frame');
      },
    };
    this.cfg = cfg;
    this.log = log;
    this.rotate = ROTATIONS.includes(rotate) ? rotate : 0;
    this.deps = { retryMs: 1000, maxRetryMs: 30_000, pingMs: 5000, ...deps };
    this.key = /^[0-9a-f]{64}$/i.test(cfg.key ?? '') ? Buffer.from(cfg.key!, 'hex') : null;
    this.mdns = deps.browser ?? browser();
    this.status = {
      driver: 'remote',
      ok: false,
      message: 'connecting…',
      code: 'connecting',
      framesSent: 0,
      lastSentAt: null,
      remote: { online: false, id: cfg.id ?? cfg.uid, host: cfg.host ?? null, fw: '', model: '', w: 0, h: 0, rot: this.rotate, fps: 0, rttMs: null, decodeMs: null, lastFrameAt: null, dropped: 0, since: null, tempC: null, bright: null, dim: null, dimmable: null, firmwareOffer: null, parts: false, clockMs: null, pq: null },
    };
    this.mdns.retain();
    this.mdns.on('found', this.onFound);
    if (!this.key) this.say(`${this.name()}: not paired yet (pair it in the editor: Screens → Detect panels)`, false, 'remoteNotPaired', { id: this.name() });
    else this.running = this.run();
  }

  private name(): string {
    return this.status?.remote.id || this.cfg.id || this.cfg.uid;
  }

  private say(message: string, ok: boolean, code: string, params?: Record<string, string | number>): void {
    Object.assign(this.status, { ok, message, code, params });
    // Transitions only: a screen that stays away is not a log line every few seconds.
    if (code !== this.lastSay) {
      this.lastSay = code;
      this.log(message);
    }
  }

  private notify(why: Why): void {
    for (const w of [...this.waiters]) w(why);
  }

  /** Waits up to `ms` for one of `on` (or close). */
  private wait(ms: number, on: Why[]): Promise<Why | 'time'> {
    return new Promise((resolve) => {
      const done = (why: Why | 'time') => {
        clearTimeout(t);
        this.waiters.delete(hook);
        resolve(why);
      };
      const hook = (why: Why) => {
        if (why === 'close' || on.includes(why)) done(why);
      };
      const t = setTimeout(() => done('time'), Math.max(0, ms));
      this.waiters.add(hook);
      if (this.closed) done('close');
    });
  }

  /** JPEG of the logical (unrotated) picture: the screen turns it. Returns at once. */
  async send(frame: Buffer): Promise<void> {
    if (this.latest && this.fresh) this.status.remote.dropped++;
    this.latest = frame;
    this.latestNum = (this.latestNum + 1) >>> 0;
    this.latestSeq = this.seqs.hand();
    this.fresh = true;
    // The base for parts, should the screen take them.
    this.channel.keepWhole(frame, this.latestSeq);
    this.modeCheck();
    this.notify('frame');
  }

  /**
   * It takes frames in parts: online, with a firmware that says `patch`,
   * and pictures the size of its glass as it is turned now. Parts are drawn
   * where they go, so a picture of another size (a custom resolution, a turn
   * on its way) goes in whole frames, which the screen fits.
   */
  parts(): boolean {
    return this.connected && (this.info?.patch ?? 0) >= 1 && Date.now() >= this.partsRefusedUntil && this.fitsGlass();
  }

  /** Whether the pictures kept are the size of the glass as it is turned now (unknown yet: yes). */
  private fitsGlass(): boolean {
    const info = this.info;
    const w = this.channel.log.width;
    const h = this.channel.log.height;
    if (!info || !w || !info.w || !info.h) return true;
    const turned = this.rotate === 90 || this.rotate === 270;
    return w === (turned ? info.h : info.w) && h === (turned ? info.w : info.h);
  }

  /** Tells the runner when `parts()` changes (it then paints a whole frame for the new way). */
  private modeCheck(): void {
    const p = this.parts();
    this.status.remote.parts = p;
    if (p === this.toldParts) return;
    this.toldParts = p;
    this.owner?.modeChanged();
  }

  /** It takes parts and its clock is known (TIME). */
  timeline(): boolean {
    return this.parts() && this.channel.clock.offset !== null;
  }

  /** The runner's parts (or a whole frame as parts): kept and sent, newest first, as the screen takes them. Returns at once. */
  async update(u: FrameUpdate): Promise<void> {
    const seq = this.seqs.hand();
    if (!this.channel.push(u, Date.now(), seq)) {
      this.owner?.fullWanted();
      return;
    }
    if (isFull(u)) {
      const d = u.parts[0]!.data;
      this.latest = Buffer.from(d.buffer, d.byteOffset, d.byteLength);
      this.latestNum = (this.latestNum + 1) >>> 0;
      this.latestSeq = seq;
      this.fresh = true;
    } else if (this.connected && !this.parts()) this.owner?.fullWanted();
    if (this.channel.tooBig()) this.owner?.fullWanted();
    this.modeCheck();
    this.notify('frame');
  }

  /** The screen's rotation changed in Kiosko's config: the screen turns at once (and on every reconnection). */
  setRotation(rotate: number): void {
    const r = ROTATIONS.includes(rotate) ? rotate : 0;
    if (r === this.rotate) return;
    this.rotate = r;
    this.rotDirty = true;
    this.notify('frame');
  }

  /** Lights the screen's LED (`rgb` "rrggbb", "000000" off), e.g. for a full-screen alert. */
  setLed(rgb: string, blinkMs = 0): void {
    const next = { rgb: /^[0-9a-f]{6}$/i.test(rgb) ? rgb.toLowerCase() : '000000', blink: Math.max(0, Math.round(blinkMs)) };
    if (this.led && this.led.rgb === next.rgb && this.led.blink === next.blink) return;
    this.led = next;
    this.ledDirty = true;
    this.notify('frame');
  }

  /**
   * Dims the backlight for now (0-100, 0 = off), or back to the screen's own
   * brightness (null): night mode and black screens (backlight.ts). Never
   * saved on the screen; it ends with the session, and is sent again on every
   * connection. Firmware older than 0.1.4 ignores it.
   */
  setDim(level: number | null): void {
    const next = level === null ? null : brightnessOf(level);
    if (next === this.dim) return;
    this.dim = next;
    this.status.remote.dim = next;
    this.dimDirty = true;
    this.notify('frame');
  }

  /** The number of the last frame handed to it (see `Device.seq`). */
  get seq(): number {
    return this.seqs.seq;
  }

  /** When the frame `seq` reached the glass: the screen's ACK of it, or of a later one. */
  shownAt(seq: number): number | null {
    return this.seqs.shownAt(seq);
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.taps.clear();
    this.mdns.off('found', this.onFound);
    this.mdns.release();
    this.wire?.close();
    this.notify('close');
  }

  /** Resolves when the loop is done (tests). */
  async closed_(): Promise<void> {
    await this.running;
  }

  private where(): { host: string; port: number } | null {
    if (this.cfg.host) return { host: this.cfg.host, port: this.cfg.port ?? PORT };
    const f = this.mdns.get(this.cfg.uid);
    return f ? { host: f.address, port: f.port || PORT } : null;
  }

  private async run(): Promise<void> {
    while (!this.closed) {
      if (this.paused) {
        for (const f of this.idle.splice(0)) f();
        await this.wait(60_000, ['resume']);
        continue;
      }
      const at = this.where();
      if (!at) {
        this.offline(`${this.name()} is not on the network (no mDNS announcement yet)`, 'remoteOffline');
        this.mdns.query();
        await this.backoff();
        continue;
      }
      let conn: { wire: Wire; info: ScreenInfo; session: Session; proto: Proto };
      try {
        conn = await (this.deps.open ?? openSession)(at.host, at.port, this.key!, { expectUid: this.cfg.uid, pq: this.cfg.pq === true });
      } catch (err) {
        this.failed(err, at.host);
        await this.backoff(err);
        continue;
      }
      this.failures = 0;
      this.connected = true;
      try {
        await this.serve(conn, at.host);
      } catch (err) {
        if (!this.closed && !this.paused) this.failed(err, at.host);
      } finally {
        conn.wire.close();
        this.wire = null;
        this.connected = false;
        this.status.remote.online = false;
        this.status.remote.parts = false;
        this.status.remote.clockMs = null;
        this.looked = true;
        this.status.remote.fps = 0;
      }
      if (!this.closed && !this.paused) await this.backoff();
    }
    for (const f of this.idle.splice(0)) f();
  }

  private failed(err: unknown, host: string): void {
    const e = err as { code?: string; message?: string };
    const why = e?.message ?? String(err);
    if (err instanceof ScreenError && (e.code === 'badKey' || e.code === 'notPaired')) this.offline(`${this.name()} refuses this Kiosko's key: pair it again`, 'remoteBadKey');
    else if (err instanceof ScreenError && e.code === 'otherScreen') this.offline(`${host}: ${why}`, 'remoteOtherScreen', { host });
    else if (err instanceof ScreenError && e.code === 'busy') this.offline(`${this.name()} is busy (updating?)`, 'remoteBusy');
    else if (err instanceof ScreenError && e.code === 'proto') this.offline(why, 'remoteProto', { why });
    else this.offline(`${this.name()} is offline (${why})`, 'remoteOffline');
  }

  /** It was looked for at least once (and found offline). */
  private looked = false;

  private offline(message: string, code: string, params: Record<string, string | number> = {}): void {
    this.looked = true;
    this.status.remote.online = false;
    this.status.remote.since = null;
    this.say(message, false, code, { id: this.name(), ...params });
  }

  /** A growing pause (with a little jitter); the screen announcing itself cuts it short. */
  private async backoff(err?: unknown): Promise<void> {
    this.failures++;
    const hopeless = err instanceof ScreenError && ['badKey', 'notPaired', 'proto'].includes(err.code);
    const base = hopeless ? 60_000 : Math.min(this.deps.maxRetryMs, this.deps.retryMs * 2 ** Math.min(this.failures - 1, 8));
    await this.wait(Math.round(base * (0.85 + Math.random() * 0.3)), ['found', 'resume', 'pause']);
  }

  private async serve(conn: { wire: Wire; info: ScreenInfo; session: Session; proto: Proto }, host: string): Promise<void> {
    const { wire, info, session } = conn;
    this.wire = wire;
    this.info = info;
    const r = this.status.remote;
    const pq = conn.proto === PROTO_V1 ? 'oldFirmware' : this.cfg.pq ? 'pq' : 'oldKey';
    if (pq !== r.pq) {
      if (pq === 'oldFirmware') this.log(`${info.id || r.id}: its firmware (${info.fw}) speaks protocol 1 only, whose pairing and sessions a future quantum computer could open. Protocol 1 is deprecated and its support ends on ${PROTO_V1_END}: after that this screen won't connect until it is updated. Update its firmware (0.1.6 or later), then pair it again`);
      else if (pq === 'oldKey') this.log(`${info.id || r.id}: sessions are post-quantum (protocol 2), but its pairing key is from before it: pair it again to make that quantum-safe too`);
    }
    Object.assign(r, { id: info.id || r.id, fw: info.fw, model: info.model, w: info.w, h: info.h, rot: info.rot, host, since: Date.now(), pq });
    const st = await nextSealed(wire, session);
    if (st.type !== T.STATE) throw new Error('the screen did not say its state');
    this.applyState(st.json());
    // Kiosko's screen config is the truth: its rotation (and language, clock) go to the screen.
    const extra = this.deps.settings?.() ?? {};
    const bright = brightnessOf(this.cfg.brightness);
    const touch = info.input?.length ? { input: this.touch.on, ring: this.touch.ring } : {};
    sendSealed(wire, session, T.SET, { rot: this.rotate, ...extra, ...(bright !== null ? { bright } : {}), ...(this.dim !== null ? { dim: this.dim } : {}), ...touch });
    this.rotDirty = false;
    this.dimDirty = false;
    this.touchDirty = false;
    this.ledDirty = !!this.led;
    // Whatever it shows now is not ours (or may not be): the current frame at once (or, in parts, the picture rebuilt from what was kept).
    this.fresh = !!this.latest;
    this.channel.restart();
    this.wasTimeline = false;
    this.partsRefusedUntil = 0;
    r.clockMs = null;
    r.online = true;
    this.say(`${r.id}: online at ${host} (${info.model} ${info.fw})`, true, 'remoteOnline', { id: r.id, host });

    // Intervals (round trip, ping, silence, fps) on the monotonic clock: a wall-clock jump
    // (NTP setting the time at boot) would make them negative or huge.
    let inflight: { num: number; at: number; patch?: boolean } | null = null;
    // PATCHes have their own numbers (a FRAME's is the picture's, `latestNum`); one message is in flight at a time.
    let num = 0;
    // `parts()` reads `connected`, set by the caller already: the runner learns it may send parts.
    this.toldParts = this.parts();
    r.parts = this.toldParts;
    this.owner?.modeChanged();
    let lastTx = performance.now();
    let lastRx = performance.now();
    let reply: Promise<Awaited<ReturnType<typeof nextSealed>>> | null = null;
    while (!this.closed && !wire.closed && !this.paused) {
      // Send what is due: the LED, the newest frame (one at a time), a ping.
      if (this.rotDirty) {
        this.rotDirty = false;
        sendSealed(wire, session, T.SET, { rot: this.rotate });
        lastTx = performance.now();
      }
      if (this.dimDirty) {
        this.dimDirty = false;
        sendSealed(wire, session, T.SET, { dim: this.dim ?? -1 });
        lastTx = performance.now();
      }
      if (this.touchDirty) {
        this.touchDirty = false;
        if (info.input?.length) {
          sendSealed(wire, session, T.SET, { input: this.touch.on, ring: this.touch.ring });
          lastTx = performance.now();
        }
      }
      if (this.ledDirty && this.led) {
        this.ledDirty = false;
        sendSealed(wire, session, T.LED, this.led);
        lastTx = performance.now();
      }
      // Parts or not, as of now (the screen turned, a refusal by size ran out).
      this.modeCheck();
      const parts = this.parts();
      if (parts && this.channel.clock.due()) {
        sendSealed(wire, session, T.TIME, this.channel.clock.ask());
        lastTx = performance.now();
      }
      if (!inflight && parts) {
        const n = (num + 1) >>> 0;
        // Room for the framing, the type and the tag.
        const payload = this.channel.next(n, { maxBytes: info.max - 256 });
        if (payload && payload.length + 64 > info.max) {
          // A whole frame over what the screen takes: it can't show it; parts after it would be drawn over the wrong picture.
          this.channel.acked(n, true);
          this.say(`${r.id}: a ${Math.round(payload.length / 1024)} KB frame is over the screen's ${Math.round(info.max / 1024)} KB: lower the JPEG quality`, true, 'remoteTooBig', { id: r.id, kb: Math.round(payload.length / 1024), max: Math.round(info.max / 1024) });
        } else if (payload) {
          num = n;
          this.seqs.went(num, this.channel.flyingSeq);
          sendSealed(wire, session, T.PATCH, Buffer.from(payload.buffer, payload.byteOffset, payload.byteLength));
          inflight = { num, at: performance.now(), patch: true };
          lastTx = inflight.at;
        }
      } else if (!inflight && this.fresh && this.latest) {
        const frame = this.latest;
        if (frame.length + 64 > info.max) {
          this.fresh = false;
          this.say(`${r.id}: a ${Math.round(frame.length / 1024)} KB frame is over the screen's ${Math.round(info.max / 1024)} KB: lower the JPEG quality`, true, 'remoteTooBig', { id: r.id, kb: Math.round(frame.length / 1024), max: Math.round(info.max / 1024) });
        } else {
          this.fresh = false;
          const num = this.latestNum;
          const head = Buffer.alloc(4);
          head.writeUInt32BE(num);
          this.seqs.went(num, this.latestSeq);
          sendSealed(wire, session, T.FRAME, Buffer.concat([head, frame]));
          inflight = { num, at: performance.now() };
          lastTx = inflight.at;
        }
      }
      if (performance.now() - lastTx >= this.deps.pingMs) {
        sendSealed(wire, session, T.PING, {});
        lastTx = performance.now();
      }
      if (performance.now() - lastRx > 3 * this.deps.pingMs + 1000) throw Object.assign(new Error('the screen stopped answering'), { code: 'ETIMEDOUT' });
      // Wait for the screen, a new frame, or the next ping (in parts: its clock, and steps waiting for their time).
      reply ??= nextSealed(wire, session, 3 * this.deps.pingMs + 1000);
      let waitMs = Math.max(10, this.deps.pingMs - (performance.now() - lastTx));
      if (parts) waitMs = Math.min(waitMs, 300, Math.max(10, this.channel.dueIn() ?? Infinity));
      // A refusal by size runs out: looked at again then.
      else if (this.partsRefusedUntil) waitMs = Math.min(waitMs, Math.max(10, this.partsRefusedUntil - Date.now()));
      const got = await Promise.race([reply.then((m) => ({ m })), this.wait(waitMs, inflight ? ['pause'] : ['frame', 'pause']).then(() => null)]);
      if (this.paused) return;
      if (!got) continue;
      reply = null;
      lastRx = performance.now();
      const { m } = got;
      if (m.type === T.ACK) {
        const a = m.json() as { n?: number; ok?: boolean; dec?: number; rx?: number; err?: string };
        if (inflight && a.n === inflight.num) {
          if (inflight.patch) {
            // Refused for its size: the picture is not the glass's (a turn on its way, a resolution of
            // its own). Whole frames for a minute, which the screen fits, instead of the same refusal again.
            if (a.ok === false && a.err === 'size') {
              this.partsRefusedUntil = Date.now() + 60_000;
              this.log(`${r.id}: the screen refused parts of a ${this.channel.log.width}x${this.channel.log.height} picture; whole frames for now`);
            }
            this.channel.acked(a.n, a.ok !== false);
            this.modeCheck();
          }
          if (a.ok !== false) this.seqs.acked(a.n);
          const now = performance.now();
          r.rttMs = Math.round(now - inflight.at);
          r.decodeMs = typeof a.dec === 'number' ? a.dec : null;
          if (a.ok !== false) {
            this.status.framesSent++;
            this.status.lastSentAt = Date.now();
            r.lastFrameAt = this.status.lastSentAt;
            this.frameTimes.push(now);
            while (this.frameTimes.length && now - this.frameTimes[0]! > 5000) this.frameTimes.shift();
            r.fps = this.frameTimes.length > 1 ? Math.round(((this.frameTimes.length - 1) * 10000) / (now - this.frameTimes[0]!)) / 10 : 0;
          } else this.log(`${r.id}: the screen could not show frame ${a.n}`);
          inflight = null;
        }
      } else if (m.type === T.STATE) {
        const j = m.json();
        this.applyState(j);
        // It drew a page of its own over the picture: the picture again (in parts, rebuilt from what was kept, after a RESET).
        if (j.resend === true && this.parts()) this.channel.replay();
        else if (j.resend === true && this.latest) this.fresh = true;
      } else if (m.type === T.INPUT) {
        // A tap, if Kiosko wants them: on the frame it names, by the number the runner knows it by.
        let j: unknown = null;
        try {
          j = m.json();
        } catch {
          /* not a tap */
        }
        const e = this.touch.on ? readTap(j, (wire) => this.seqs.seqOf(wire)) : null;
        if (e) this.taps.emit(e, this.log);
      } else if (m.type === T.PING) {
        sendSealed(wire, session, T.PONG, {});
      } else if (m.type === T.TIME) {
        if (this.channel.clock.answer(m.json())) {
          const u = this.channel.clock.uncertaintyMs;
          r.clockMs = u === null ? null : Math.round(u * 10) / 10;
          if (this.timeline() !== this.wasTimeline) {
            this.wasTimeline = this.timeline();
            this.owner?.modeChanged();
          }
        }
      }
      // PONG and the rest: being alive is enough.
    }
  }

  private applyState(j: Record<string, unknown>): void {
    const r = this.status.remote;
    if (typeof j.id === 'string' && j.id) r.id = j.id;
    if (typeof j.rot === 'number') r.rot = j.rot;
    if (typeof j.fw === 'string') r.fw = j.fw;
    if (typeof j.w === 'number') r.w = j.w;
    if (typeof j.h === 'number') r.h = j.h;
    if (typeof j.tempC === 'number' && Number.isFinite(j.tempC)) r.tempC = j.tempC;
    if (typeof j.bright === 'number' && Number.isFinite(j.bright)) r.bright = j.bright;
    r.dimmable = typeof j.dim === 'number';
    r.firmwareOffer = firmwareOffer(r.model, r.fw);
  }

  /**
   * Runs `fn` while this driver stands aside: its session is closed and it
   * doesn't reconnect until `fn` is done (an update, the logs, unpairing open
   * their own session; the screen takes one at a time).
   */
  async exclusive<R>(fn: (host: string, port: number) => Promise<R>): Promise<R> {
    const at = this.where();
    if (!at) throw new ScreenError('offline', `${this.name()} is not on the network`);
    this.paused++;
    try {
      if (this.running) {
        const idle = new Promise<void>((r) => this.idle.push(r));
        this.wire?.close();
        this.notify('pause');
        await idle;
      }
      return await fn(at.host, at.port);
    } finally {
      this.paused--;
      this.notify('resume');
    }
  }

  get isConnected(): boolean {
    return this.connected;
  }

  /**
   * Online: present. Not paired, or offline once it was looked for: absent,
   * and the runtime stops painting for it (presence.ts) until its session is
   * up again, which an mDNS announcement brings about at once. Before the
   * first try: unknown (painted as always).
   */
  get presence(): PresenceInfo {
    if (!this.key) return { state: 'absent', why: `${this.name()} is not paired` };
    if (this.status.remote.online) return { state: 'present', why: `${this.name()} online` };
    if (this.looked) return { state: 'absent', why: this.status.message };
    return { state: 'unknown', why: 'connecting' };
  }
}

type Why = 'frame' | 'found' | 'close' | 'pause' | 'resume';
