/**
 * The `browser` panel driver: a Kiosko screen shown full-screen by a browser
 * (an old tablet, a phone) that connected to the network-screens server and
 * proved it has this screen's key (hub.ts, docs/browser-screens.md).
 *
 * Like a remote screen's driver (remote/device.ts): frames go one at a time,
 * the next when the viewer has ACKed the last, and always the newest (frames
 * painted meanwhile replace each other); whenever the viewer (re)connects it
 * gets the current frame at once. It never connects anywhere: it waits for
 * its viewer. The viewer's size follows the device (STATE); the server turns
 * the screen when it changes (`onResize`).
 *
 * A viewer that says `patch: 1` in its INFO takes frames in parts (PATCH,
 * remote/patch.ts): only what changed, and with its clock known (TIME),
 * each step at the moment it is meant to be shown (remote/parts-channel.ts).
 * It also gets, when it comes back, the picture rebuilt from what was kept,
 * at once. Older viewers (a page left open across an update) get whole
 * frames, as before.
 *
 * A viewer that says `input` in its INFO sends taps (INPUT, touch.ts): where,
 * in pixels of the frame it showed when the finger went down, and which
 * frame that was, by the number of the FRAME or PATCH it came in. They are
 * handed on with the number the runner knows that frame by (`seq`), and
 * when each reached the glass is its ACK (`shownAt`). Kiosko tells it
 * whether to send them and to mark them (SET).
 *
 * Presence (presence.ts): absent while no paired browser is connected, so
 * nothing is composed, painted or encoded for nobody; present while a
 * session is live. A viewer that comes back within a tick gets the frame
 * kept here at once (an unchanged picture is not painted again, so it must
 * not wait for a new one); after a pause the kept frame is dropped and the
 * runtime's resume brings a full, fresh one.
 */
import type { DeviceConfig } from '../config/model.ts';
import type { DeviceCue, DeviceInputs, DeviceOwner, DeviceStatus } from '../devices.ts';
import { isFull, type FrameUpdate } from '../frame-parts.ts';
import { PartsChannel } from '../remote/parts-channel.ts';
import { FrameSeqs, InputListeners, readTap } from '../remote/screen-input.ts';
import type { PresenceInfo } from '../presence.ts';
import type { BrowserHub, ViewerSession, ViewerSink } from './hub.ts';
import { BT } from './protocol.ts';

export type BrowserConfig = Extract<DeviceConfig, { driver: 'browser' }>;

export interface BrowserStatus {
  online: boolean;
  id: string;
  /** The viewer's address (IP) while connected. */
  address: string | null;
  /** Its picture, device pixels. */
  w: number;
  h: number;
  fps: number;
  /** Sent → ACKed (the viewer decoded and drew it), ms. */
  rttMs: number | null;
  decodeMs: number | null;
  lastFrameAt: number | null;
  /** Frames painted here but replaced by a newer one before they could go. */
  dropped: number;
  since: number | null;
  /** Whether the network-screens server is on (otherwise no browser can come). */
  server: boolean;
  /** It takes frames in parts (PATCH). */
  parts: boolean;
  /** How well its clock is known (half the best round trip), ms; null: not yet, or whole frames. */
  clockMs: number | null;
  /** It plays sounds (CUE): a viewer new enough to. */
  sound: boolean;
}

/** A frame not ACKed in this long: the viewer is stuck (a tab in the background); its session is dropped. */
const STUCK_MS = 20_000;
/** While a viewer that takes parts is connected: how often its clock and the steps waiting for their time are looked at. */
const TICK_MS = 300;

export class BrowserDevice implements ViewerSink {
  readonly status: DeviceStatus & { browser: BrowserStatus };
  readonly uid: string;
  private readonly cfg: BrowserConfig;
  private readonly log: (m: string) => void;
  private readonly hub: BrowserHub | null;
  private readonly paired: boolean;
  private session: ViewerSession | null = null;
  private latest: Buffer | null = null;
  private latestNum = 0;
  /** The last PATCH number used (a FRAME's is the picture's, `latestNum`). */
  private num = 0;
  private fresh = false;
  private inflight: { num: number; at: number; patch?: boolean } | null = null;
  private readonly channel = new PartsChannel();
  owner: DeviceOwner | null = null;
  private ticker: ReturnType<typeof setInterval> | null = null;
  private dueTimer: ReturnType<typeof setTimeout> | null = null;
  private wasTimeline = false;
  private frameTimes: number[] = [];
  private lastSay = '';
  private closed = false;
  /** The runner's numbers for the frames (`seq`), what each message sent showed, and when it was ACKed. */
  private readonly seqs = new FrameSeqs();
  /** The number of the frame `latest` is. */
  private latestSeq = 0;
  private readonly taps = new InputListeners();
  /** Whether Kiosko wants its taps (`touch.mode`), and its mark where it was touched (`touch.feedback`). */
  private touch = { on: true, ring: true };
  readonly input: DeviceInputs;

  constructor(cfg: BrowserConfig, log: (m: string) => void, hub: BrowserHub | null) {
    const self = this;
    this.input = {
      get kinds() {
        return self.session?.info.input ?? [];
      },
      on: (l) => this.taps.on(l),
      configure: (o) => this.configureTouch(o),
    };
    this.cfg = cfg;
    this.uid = cfg.uid;
    this.log = log;
    this.hub = hub;
    this.paired = /^[0-9a-f]{64}$/i.test(cfg.key ?? '');
    this.status = {
      driver: 'browser',
      ok: false,
      message: 'waiting for its browser',
      code: 'browserWaiting',
      framesSent: 0,
      lastSentAt: null,
      browser: { online: false, id: cfg.id ?? cfg.uid, address: null, w: 0, h: 0, fps: 0, rttMs: null, decodeMs: null, lastFrameAt: null, dropped: 0, since: null, server: hub?.serverOn ?? false, parts: false, clockMs: null, sound: false },
    };
    if (!this.paired) this.say(`${this.name()}: not paired yet (Screens → Add screen → Browser)`, false, 'browserNotPaired');
    else if (hub) hub.register(this);
    else this.say(`${this.name()}: browser screens need Kiosko's server`, false, 'browserServerOff');
  }

  private name(): string {
    return this.cfg.id || this.cfg.uid;
  }

  private say(message: string, ok: boolean, code: string, params: Record<string, string | number> = {}): void {
    Object.assign(this.status, { ok, message, code, params: { id: this.name(), ...params } });
    if (code !== this.lastSay) {
      this.lastSay = code;
      this.log(message);
    }
  }

  private idle(): void {
    if (!this.paired) return;
    if (!this.status.browser.server) this.say(`${this.name()}: network screens are off (turn them on in Screens)`, false, 'browserServerOff');
    else this.say(`${this.name()}: waiting for its browser`, false, 'browserWaiting');
  }

  serverChanged(on: boolean): void {
    this.status.browser.server = on;
    if (!this.session) this.idle();
  }

  attach(s: ViewerSession): void {
    if (this.closed) return;
    this.session = s;
    this.inflight = null;
    // Whatever it shows is not ours, or old: the current frame at once (or the picture rebuilt from what was kept).
    this.fresh = !!this.latest;
    this.channel.restart();
    this.wasTimeline = false;
    const b = this.status.browser;
    Object.assign(b, { online: true, address: s.info.address, w: s.info.w, h: s.info.h, since: Date.now(), id: this.cfg.id || s.info.id, parts: this.parts(), clockMs: null, sound: !!s.info.sound });
    this.say(`${this.name()}: showing in a browser at ${s.info.address}`, true, 'browserOnline', { host: s.info.address });
    this.resized();
    if (s.info.input?.length) s.send(BT.SET, { input: this.touch.on, ring: this.touch.ring });
    if (this.parts()) {
      this.ticker = setInterval(() => this.tick(), TICK_MS);
      this.ticker.unref?.();
    }
    this.owner?.modeChanged();
    this.pump();
  }

  /** It takes frames in parts (its viewer said `patch` in its INFO). */
  parts(): boolean {
    return (this.session?.info.patch ?? 0) >= 1;
  }

  /** It takes parts and its clock is known: steps can carry their moment. */
  timeline(): boolean {
    return this.parts() && this.channel.clock.offset !== null;
  }

  /** Its clock now and then, and the steps that were waiting for their time. */
  private tick(): void {
    const s = this.session;
    if (!s || !this.parts()) return;
    if (this.channel.clock.due()) s.send(BT.TIME, this.channel.clock.ask());
    this.pump();
  }

  /** The runner's parts (or a whole frame as parts): kept, and sent when the viewer takes the last batch. Returns at once. */
  async update(u: FrameUpdate): Promise<void> {
    const seq = this.seqs.hand();
    if (!this.channel.push(u, Date.now(), seq)) {
      // Nothing whole to draw them over: a whole frame is needed.
      this.owner?.fullWanted();
      return;
    }
    if (isFull(u)) {
      const d = u.parts[0]!.data;
      if (this.latest && this.fresh && !this.parts()) this.status.browser.dropped++;
      this.latest = Buffer.from(d.buffer, d.byteOffset, d.byteLength);
      this.latestNum = (this.latestNum + 1) >>> 0;
      this.latestSeq = seq;
      this.fresh = true;
    } else if (this.session && !this.parts()) this.owner?.fullWanted();
    if (this.channel.tooBig()) this.owner?.fullWanted();
    this.pump();
  }

  detach(s: ViewerSession): void {
    if (this.session !== s) return;
    this.session = null;
    this.inflight = null;
    this.stopTimers();
    this.status.browser.parts = false;
    this.status.browser.clockMs = null;
    Object.assign(this.status.browser, { online: false, fps: 0, address: null, since: null, sound: false });
    this.frameTimes = [];
    if (!this.closed) this.idle();
  }

  message(s: ViewerSession, type: number, j: Record<string, unknown>): void {
    if (s !== this.session) return;
    if (type === BT.ACK) {
      const f = this.inflight;
      if (!f || j.n !== f.num) return;
      const now = Date.now();
      const b = this.status.browser;
      if (f.patch) this.channel.acked(f.num, j.ok !== false);
      if (j.ok !== false) this.seqs.acked(f.num);
      b.rttMs = now - f.at;
      b.decodeMs = typeof j.dec === 'number' && Number.isFinite(j.dec) ? Math.round(j.dec) : null;
      if (j.ok !== false) {
        this.status.framesSent++;
        this.status.lastSentAt = now;
        b.lastFrameAt = now;
        this.frameTimes.push(now);
        while (this.frameTimes.length && now - this.frameTimes[0]! > 5000) this.frameTimes.shift();
        b.fps = this.frameTimes.length > 1 ? Math.round(((this.frameTimes.length - 1) * 10000) / (now - this.frameTimes[0]!)) / 10 : 0;
      } else this.log(`${this.name()}: the browser could not show frame ${f.num}`);
      this.inflight = null;
      this.pump();
    } else if (type === BT.TIME) {
      if (!this.channel.clock.answer(j)) return;
      this.status.browser.clockMs = this.channel.clock.uncertaintyMs === null ? null : Math.round(this.channel.clock.uncertaintyMs * 10) / 10;
      if (this.timeline() !== this.wasTimeline) {
        this.wasTimeline = this.timeline();
        this.owner?.modeChanged();
      }
    } else if (type === BT.INPUT) {
      // A tap, if Kiosko wants them: on the frame it names, by the number the runner knows it by.
      if (!this.touch.on) return;
      const e = readTap(j, (wire) => this.seqs.seqOf(wire));
      if (e) this.taps.emit(e, this.log);
    } else if (type === BT.STATE) {
      const b = this.status.browser;
      if (s.info.w !== b.w || s.info.h !== b.h) {
        b.w = s.info.w;
        b.h = s.info.h;
        this.resized();
      }
      // Back from the background (or a new tab): it needs the picture again.
      if (j.resend === true && this.parts()) {
        this.inflight = null;
        this.channel.replay();
        this.pump();
      } else if (j.resend === true && this.latest) {
        this.inflight = null;
        this.fresh = true;
        this.pump();
      }
    }
  }

  /** The viewer's size: the server turns or resizes the screen to it (hub event `resize`). */
  private resized(): void {
    const b = this.status.browser;
    if (this.cfg.follow !== false && b.w && b.h) this.hub?.emit('resize', { uid: this.uid, w: b.w, h: b.h });
  }

  private pump(): void {
    const s = this.session;
    if (!s || this.closed) return;
    if (this.inflight) {
      if (Date.now() - this.inflight.at > STUCK_MS) {
        this.log(`${this.name()}: the browser stopped taking frames; waiting for it to come back`);
        s.close();
      }
      return;
    }
    if (this.parts()) {
      const num = (this.num + 1) >>> 0;
      const payload = this.channel.next(num);
      if (!payload) return this.armDue();
      this.num = num;
      this.seqs.went(num, this.channel.flyingSeq);
      s.send(BT.PATCH, Buffer.from(payload.buffer, payload.byteOffset, payload.byteLength));
      this.inflight = { num, at: Date.now(), patch: true };
      return;
    }
    if (!this.fresh || !this.latest) return;
    this.fresh = false;
    const num = this.latestNum;
    const head = Buffer.alloc(4);
    head.writeUInt32BE(num);
    this.seqs.went(num, this.latestSeq);
    s.send(BT.FRAME, Buffer.concat([head, this.latest]));
    this.inflight = { num, at: Date.now() };
  }

  /** Steps waiting for their time: look again when the first one may go. */
  private armDue(): void {
    if (this.dueTimer) return;
    const ms = this.channel.dueIn();
    if (ms === null) return;
    this.dueTimer = setTimeout(() => {
      this.dueTimer = null;
      this.pump();
    }, ms + 5);
    this.dueTimer.unref?.();
  }

  private stopTimers(): void {
    if (this.ticker) clearInterval(this.ticker);
    if (this.dueTimer) clearTimeout(this.dueTimer);
    this.ticker = this.dueTimer = null;
  }

  /** The newest frame (JPEG or PNG, upright): sent when the viewer has taken the last one. Returns at once. */
  async send(frame: Buffer): Promise<void> {
    if (this.latest && this.fresh) this.status.browser.dropped++;
    this.latest = frame;
    this.latestNum = (this.latestNum + 1) >>> 0;
    this.latestSeq = this.seqs.hand();
    this.fresh = true;
    // The base for parts, if a viewer that takes them comes.
    this.channel.keepWhole(frame, this.latestSeq);
    this.pump();
  }

  /** The number of the last frame handed to it (see `Device.seq`). */
  get seq(): number {
    return this.seqs.seq;
  }

  /** When the frame `seq` reached the glass: the viewer's ACK of it, or of a later one. */
  shownAt(seq: number): number | null {
    return this.seqs.shownAt(seq);
  }

  /** Whether Kiosko wants taps and the viewer's mark: the viewer hears it at once, if it sends any. */
  private configureTouch(o: { on: boolean; ring: boolean }): void {
    if (o.on === this.touch.on && o.ring === this.touch.ring) return;
    this.touch = { on: o.on, ring: o.ring };
    if (this.session?.info.input?.length) this.session.send(BT.SET, { input: o.on, ring: o.ring });
  }

  /**
   * A sound for the viewer to play (see `Device.cue`): only to one that said
   * it plays them; the viewer itself keeps it quiet until someone has touched
   * it (the browser's autoplay rule) and says so on the screen.
   */
  cue(c: DeviceCue): boolean {
    const s = this.session;
    if (!s || !s.info.sound) return false;
    s.send(BT.CUE, { chime: c.chime, say: c.say, lang: c.lang, vol: Math.min(100, Math.max(0, Math.round(c.volume))) });
    return true;
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.taps.clear();
    this.stopTimers();
    // The session stays (it is the hub's): a new driver for the same screen takes it over.
    if (this.session) this.detach(this.session);
    this.hub?.unregister(this);
  }

  get isConnected(): boolean {
    return !!this.session;
  }

  get presence(): PresenceInfo {
    if (!this.paired) return { state: 'absent', why: `${this.name()} is not paired` };
    if (this.session) return { state: 'present', why: `${this.name()} showing in a browser at ${this.status.browser.address}` };
    if (!this.hub || !this.status.browser.server) return { state: 'absent', why: 'network screens are off' };
    return { state: 'absent', why: `no browser showing ${this.name()}` };
  }

  pausedChanged(paused: boolean): void {
    // Nothing is painted from now on: what is kept would be old when a viewer comes.
    if (paused && !this.session) {
      this.latest = null;
      this.fresh = false;
      this.channel.log.clear();
    }
  }
}
