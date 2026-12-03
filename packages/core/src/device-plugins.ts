/**
 * Screens whose driver is a `DeviceDefinition` (the SDK's device.ts): the
 * ones plugins bring (`device.driver: '<plugin>/<id>'`) and the built-in
 * `file`, which goes the same way to prove the road (its config is as it
 * always was).
 *
 *   outputFor     what a screen's frames must be for its device: format,
 *                 colours, dithering, rotation, fps, push or pull. Pure, so
 *                 a screen's runner works it out in its own thread too.
 *   DefinedDevice the `Device` the runner sends to: opens the definition,
 *                 turns the runner's frames into `DeviceFrame`s, leaves out
 *                 equal ones, keeps to `maxFps`, holds the latest for pull
 *                 screens and says when they are due.
 */
import { themeChoice, type ThemeClock, type ThemeSettings } from './config/theme-schedule.ts';
import { capabilitiesOf, createBaseContext, inkTheme, isLimitedColor, localize, themeById, validate, type BaseContext, type Theme, type ColorMode, type DeviceCapabilities, type DeviceDefinition, type DeviceFormat, type DeviceFrame, type DeviceHandle, type DevicePresence, type DeviceStatusReport, type Dither } from '@kiosko/sdk';
import type { DeviceConfig, Screen } from './config/model.ts';
import type { Device, DeviceStatus } from './devices.ts';
import { trendTheme } from './env.ts';
import { changedRect, colorProblem, formatFits, imageSize, unwrapFrame } from './frame-adapt.ts';
import { realClock, type Clock, type PresenceInfo } from './presence.ts';

/** A driver a plugin brings: `plugin/device`. */
export const isPluginDriver = (driver: string): boolean => /^[a-z0-9][a-z0-9-]*\/[a-z0-9][a-z0-9-]*$/.test(driver);

/** A device config's options: all but `driver`. */
export function deviceOptions(cfg: DeviceConfig): Record<string, unknown> {
  const { driver: _driver, ...rest } = cfg as { driver: string } & Record<string, unknown>;
  return rest;
}

/** What a screen's frames must be for its device (see `outputFor`). */
export interface OutputSpec {
  /** A `DefinedDevice`: frames go wrapped (frame-adapt.ts's `wrapFrame`). False: the built-in drivers, a plain JPEG or PNG. */
  wrap: boolean;
  format: DeviceFormat;
  color: ColorMode;
  dither: Dither;
  /** Compute the changed part of each frame (raw formats). */
  partial: boolean;
  /** The device turns the picture: painted upright. */
  rotates: boolean;
  pull: boolean;
  /** The device's own ceiling, when it has one under the screen's. */
  maxFps: number | null;
  /** The device's own limit (the smaller of it and the screen's applies). */
  maxBytes: number | null;
}

export const RGB: ColorMode = { kind: 'rgb' };
export const BUILTIN_OUTPUT: OutputSpec = { wrap: false, format: 'jpeg', color: RGB, dither: 'ordered', partial: false, rotates: false, pull: false, maxFps: null, maxBytes: null };

/** Validated options and capabilities of a definition for a device config; `problems` for the log. */
export function resolveDevice(def: DeviceDefinition<any>, cfg: DeviceConfig): { options: Record<string, unknown>; caps: DeviceCapabilities; problems: string[] } {
  const problems: string[] = [];
  let options: Record<string, unknown> = deviceOptions(cfg);
  if (def.options) {
    const v = validate(def.options, options);
    options = v.value as Record<string, unknown>;
    for (const i of v.issues) problems.push(`${i.path || 'options'}: ${i.message}`);
  }
  let caps: DeviceCapabilities;
  try {
    caps = capabilitiesOf(def, options as never);
  } catch (err) {
    problems.push(`capabilities: ${err instanceof Error ? err.message : String(err)}`);
    caps = { formats: ['png'] };
  }
  return { options, caps, problems };
}

/**
 * The output of a screen whose driver is a definition (`lookup` finds it:
 * the registry for plugins, the built-in `file`), or the built-in road.
 * The first of the device's formats that can carry its colours wins; a
 * screen's `dither` overrides the device's.
 */
export function outputFor(screen: Pick<Screen, 'device'> & { dither?: Dither }, lookup: (driver: string) => DeviceDefinition<any> | undefined): OutputSpec {
  const def = lookup(screen.device.driver);
  if (!def) return BUILTIN_OUTPUT;
  const { caps } = resolveDevice(def, screen.device);
  const color = caps.color && !colorProblem(caps.color) ? caps.color : RGB;
  const format = (caps.formats ?? []).find((f) => formatFits(f, color)) ?? (color.kind === 'rgb' ? 'png' : 'png');
  const fps = typeof caps.maxFps === 'number' && caps.maxFps > 0 ? caps.maxFps : null;
  return {
    wrap: true,
    format,
    color,
    dither: screen.dither ?? caps.dither ?? 'ordered',
    partial: !!caps.partial,
    rotates: !!caps.rotates,
    pull: caps.mode === 'pull',
    maxFps: fps,
    maxBytes: typeof caps.maxBytes === 'number' && caps.maxBytes > 0 ? caps.maxBytes : null,
  };
}

/**
 * A screen's theme at `now`: its own `themeSchedule`; else its own `theme`;
 * else, on a screen of few colours, the ink theme with its grays or palette
 * (`inkTheme`); else the config's `themeSchedule`, else its `theme` (see
 * config/theme-schedule.ts); with rises and falls coloured as the config says
 * (`trendTheme`). `until`: when it may change by the clock (the
 * next switch point; null: only with the config).
 */
export function screenThemeAt(cfg: ThemeSettings, screen: Pick<Screen, 'theme' | 'themeSchedule'>, spec: Pick<OutputSpec, 'color'>, now: number, clock?: ThemeClock): { theme: Theme; until: number | null } {
  const c = themeChoice(cfg, screen, isLimitedColor(spec.color), now, clock);
  return { theme: trendTheme(c.from === 'ink' ? inkTheme(spec.color) : themeById(c.id), cfg), until: c.until };
}

/** `screenThemeAt`'s theme alone. */
export function screenTheme(cfg: ThemeSettings, screen: Pick<Screen, 'theme' | 'themeSchedule'>, spec: Pick<OutputSpec, 'color'>, now: number = Date.now(), clock?: ThemeClock): Theme {
  return screenThemeAt(cfg, screen, spec, now, clock).theme;
}

export interface DefinedDeviceOptions {
  /** The config's `driver` (`plugin/id`, or `file`). */
  driver: string;
  def: DeviceDefinition<any>;
  cfg: DeviceConfig;
  screen: { id: string; name: string; width: number; height: number; rotate: number };
  log: (m: string) => void;
  /** The plugin's context (its folders, language); a plain English one when missing. */
  base?: () => BaseContext;
  clock?: Clock;
}

/** Paint this long before a pull screen wakes, by default. */
export const DEFAULT_LEAD_MS = 3000;

/** A `Device` made from a definition (see the top of this file). */
export class DefinedDevice implements Device {
  readonly status: DeviceStatus;
  readonly caps: DeviceCapabilities;
  private readonly o: DefinedDeviceOptions;
  private readonly clock: Clock;
  private readonly abort = new AbortController();
  private readonly color: ColorMode;
  private handle: DeviceHandle | null = null;
  private opening: Promise<void> | null = null;
  private closed = false;
  private latestFrame: DeviceFrame | null = null;
  /** The `seq` of the last frame given to it (`Device.seq`; a frame equal to the last one gets none). */
  seq = 0;
  private presenceInfo: PresenceInfo | undefined;
  /** Push: when the last frame went out, and the one waiting for its turn (`maxFps`). */
  private lastOut = -Infinity;
  private waiting: DeviceFrame | null = null;
  private timer: unknown = null;
  private sending: Promise<void> = Promise.resolve();
  /** Pull: when to paint next (null: not until told), the wake it was painted for, and who waits for a frame. */
  private nextPaint: number | null = -Infinity;
  private paintedFor: number | null = null;
  private asked = false;
  private waiters: ((f: DeviceFrame | null) => void)[] = [];
  /** Pull screens: whether the runtime should paint now, and to say it did (see the runner). */
  readonly pull?: { due(now: number): boolean; painted(now: number): void };

  constructor(o: DefinedDeviceOptions) {
    this.o = o;
    this.clock = o.clock ?? realClock;
    const r = resolveDevice(o.def, o.cfg);
    this.caps = r.caps;
    this.color = r.caps.color && !colorProblem(r.caps.color) ? r.caps.color : RGB;
    for (const p of r.problems) o.log(`${o.driver}: ${p}`);
    if (r.caps.color && colorProblem(r.caps.color)) o.log(`${o.driver}: ${colorProblem(r.caps.color)}; painting in full colour`);
    this.status = { driver: o.driver as DeviceConfig['driver'], ok: true, message: `${localize(o.def.name, 'en')}: opening…`, framesSent: 0, lastSentAt: null };
    if (r.caps.mode === 'pull') this.pull = { due: (now) => this.due(now), painted: () => this.painted() };
    const base = o.base?.() ?? createBaseContext({ now: this.clock.now(), log: (m) => o.log(`${o.driver}: ${m}`) });
    const ctx = {
      ...base,
      options: r.options,
      screen: { ...o.screen },
      capabilities: r.caps,
      latest: () => this.latestFrame,
      wakeAt: (at: number | null) => this.wakeAt(at),
      paintNow: (timeoutMs?: number) => this.paintNow(timeoutMs),
      setPresence: (state: DevicePresence, why?: string) => this.setPresence(state, why),
      setStatus: (s: DeviceStatusReport) => this.setStatus(s),
      signal: this.abort.signal,
    };
    // Opened at once when it can be (a presence known from the start pauses the screen before its first frame).
    try {
      const h = o.def.open(ctx as never);
      if (h && typeof (h as Promise<DeviceHandle>).then === 'function') {
        this.opening = (h as Promise<DeviceHandle>).then(
          (x) => this.opened(x),
          (err) => this.failed(err),
        );
      } else this.opened(h as DeviceHandle);
    } catch (err) {
      this.failed(err);
    }
  }

  private opened(h: DeviceHandle): void {
    this.opening = null;
    if (this.closed) {
      void Promise.resolve(h?.close?.()).catch(() => undefined);
      return;
    }
    this.handle = h ?? {};
    if (this.status.message.endsWith('opening…')) Object.assign(this.status, { ok: true, message: `${localize(this.o.def.name, 'en')}: ready` });
    if (this.handle.setRotation && this.caps.rotates) this.safely(() => this.handle!.setRotation!(this.o.screen.rotate));
  }

  private failed(err: unknown): void {
    this.opening = null;
    const error = err instanceof Error ? err.message : String(err);
    this.o.log(`${this.o.driver}: cannot open: ${error}`);
    Object.assign(this.status, { ok: false, message: `cannot open ${this.o.driver}: ${error}`, code: 'error', params: { error } });
  }

  private safely(fn: () => unknown): void {
    try {
      const r = fn();
      if (r && typeof (r as Promise<unknown>).catch === 'function') (r as Promise<unknown>).catch((err) => this.o.log(`${this.o.driver}: ${err instanceof Error ? err.message : String(err)}`));
    } catch (err) {
      this.o.log(`${this.o.driver}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  get presence(): PresenceInfo | undefined {
    return this.presenceInfo;
  }

  private setPresence(state: DevicePresence, why?: string): void {
    if (state !== 'present' && state !== 'absent' && state !== 'unknown') return;
    this.presenceInfo = { state, why: why ?? `${this.o.driver}: ${state}` };
  }

  /** Counts `setStatus` calls: a failing `send` that said why keeps its words. */
  private said = 0;

  private setStatus(s: DeviceStatusReport): void {
    if (!s || typeof s !== 'object') return;
    this.said++;
    this.status.ok = !!s.ok;
    this.status.message = localize(s.message ?? '', this.o.base ? this.o.base().locale : 'en');
    if (s.code) this.status.code = s.code;
    else delete this.status.code;
    if (s.params) this.status.params = s.params;
    else delete this.status.params;
    if (s.detected) this.status.detected = s.detected;
  }

  /** The latest frame (pull screens serve it). */
  latest(): DeviceFrame | null {
    return this.latestFrame;
  }

  /** A frame from the runner: wrapped (a definition's screen), or a plain JPEG/PNG. */
  private toFrame(buf: Buffer, at: number): DeviceFrame {
    const w = unwrapFrame(buf);
    if (w) return { format: w.format, width: w.width, height: w.height, stride: w.stride, data: w.data, color: this.color, seq: this.seq + 1, at };
    // A plain encoded picture (the built-in drivers' road): its size from its header, as the device's first format.
    const size = imageSize(buf);
    const format = buf[0] === 0x89 ? 'png' : buf[0] === 0xff ? 'jpeg' : (this.caps.formats?.[0] ?? 'jpeg');
    return { format, width: size?.width ?? this.o.screen.width, height: size?.height ?? this.o.screen.height, stride: 0, data: buf, color: this.color, seq: this.seq + 1, at };
  }

  async send(buf: Buffer): Promise<void> {
    if (this.closed) return;
    const at = this.clock.now();
    const frame = this.toFrame(buf, at);
    // Equal to the last one: nothing new for the screen.
    if (this.latestFrame && this.latestFrame.format === frame.format && this.latestFrame.width === frame.width && this.latestFrame.data.equals(frame.data)) return;
    this.seq = frame.seq;
    this.latestFrame = frame;
    if (this.pull) {
      this.status.framesSent++;
      this.status.lastSentAt = at;
      return;
    }
    const gap = this.caps.maxFps && this.caps.maxFps > 0 ? 1000 / this.caps.maxFps : 0;
    if (at - this.lastOut >= gap && !this.waiting && !this.timer) return this.deliver(frame);
    // Too soon: this one waits, and a newer one takes its place (the last one wins).
    this.waiting = frame;
    if (!this.timer) this.timer = this.clock.setTimeout(() => this.flush(), Math.max(0, this.lastOut + gap - at));
  }

  private flush(): void {
    this.timer = null;
    const f = this.waiting;
    this.waiting = null;
    if (f && !this.closed) void this.deliver(f);
  }

  /** The last frame handed to the plugin: what `changed` is measured against. */
  private delivered: DeviceFrame | null = null;

  private deliver(frame: DeviceFrame): Promise<void> {
    this.lastOut = this.clock.now();
    if (this.caps.partial && frame.format !== 'jpeg' && frame.format !== 'png') {
      const d = this.delivered;
      // Against what the screen really has (frames merged by maxFps never reached it): null, draw it all.
      frame.changed = d && d.format === frame.format && d.width === frame.width && d.height === frame.height ? changedRect(d.data, frame.data, frame.format, frame.width, frame.height) : null;
    }
    this.delivered = frame;
    const run = async () => {
      if (this.opening) await this.opening;
      if (this.closed || !this.handle?.send) return;
      const said = this.said;
      try {
        await this.handle.send(frame);
        this.status.framesSent++;
        this.status.lastSentAt = this.clock.now();
        if (!this.status.ok && this.status.code === 'error') Object.assign(this.status, { ok: true, message: `${localize(this.o.def.name, 'en')}: ready` });
      } catch (err) {
        if (this.said !== said) return;
        const error = err instanceof Error ? err.message : String(err);
        Object.assign(this.status, { ok: false, message: `${this.o.driver}: ${error}`, code: 'error', params: { error } });
      }
    };
    // In order, one at a time: a slow screen never gets two frames at once.
    this.sending = this.sending.then(run);
    return this.sending;
  }

  /* ---------- pull ---------- */

  private wakeAt(at: number | null): void {
    if (at !== null && !Number.isFinite(at)) return;
    this.nextPaint = at === null ? null : at - Math.max(0, this.caps.leadMs ?? DEFAULT_LEAD_MS);
    this.paintedFor = null;
  }

  private due(now: number): boolean {
    if (this.asked) return true;
    return this.nextPaint !== null && now >= this.nextPaint && this.paintedFor !== this.nextPaint;
  }

  private painted(): void {
    this.paintedFor = this.nextPaint;
    this.asked = false;
    const w = this.waiters;
    this.waiters = [];
    for (const f of w) f(this.latestFrame);
  }

  private paintNow(timeoutMs = 5000): Promise<DeviceFrame | null> {
    if (!this.pull) return Promise.resolve(this.latestFrame);
    this.asked = true;
    return new Promise((resolve) => {
      let done = false;
      const finish = (f: DeviceFrame | null) => {
        if (done) return;
        done = true;
        resolve(f);
      };
      this.waiters.push(finish);
      this.clock.setTimeout(() => finish(this.latestFrame), timeoutMs);
    });
  }

  /* ---------- the rest of Device ---------- */

  setRotation(rotate: number): void {
    this.o.screen.rotate = rotate;
    if (this.caps.rotates && this.handle?.setRotation) this.safely(() => this.handle!.setRotation!(rotate));
  }

  setDim(level: number | null): void {
    if (this.handle?.setDim) this.safely(() => this.handle!.setDim!(level));
  }

  pausedChanged(paused: boolean): void {
    if (this.handle?.pausedChanged) this.safely(() => this.handle!.pausedChanged!(paused));
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.abort.abort();
    if (this.timer) this.clock.clearTimeout(this.timer);
    this.timer = null;
    this.waiting = null;
    for (const f of this.waiters) f(this.latestFrame);
    this.waiters = [];
    const h = this.handle;
    this.handle = null;
    if (h?.close) this.safely(() => h.close!());
  }
}
