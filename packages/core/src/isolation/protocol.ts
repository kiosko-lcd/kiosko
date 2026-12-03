/**
 * What Kiosko and an isolated plugin's process say to each other (host.ts
 * for Kiosko's side, child.ts for the plugin's), over Node's IPC channel
 * with structured clone (`serialization: 'advanced'`: typed arrays, Maps,
 * Dates travel as they are). Data goes packed as for a screen's thread
 * (threads/clone.ts): pictures as bytes, made again on the other side.
 */
import type { Alert, Choice, FetchSize, Localized, Permissions, PluginDefinition, Redraw, TapEvent, TapResult, Theme, Workday, Location } from '@kiosko/sdk';

/** A value on the wire: the same object as one the process returned before (`ref`), or the value itself, packed. */
export type Wire = { ref: number } | { value: unknown };

/** The config a plugin's contexts are made from. */
export interface ContextConfig {
  locale: string;
  timeFormat?: string | undefined;
  workday: Workday;
  location?: Location | undefined;
}

export interface ProcessInit {
  id: string;
  /** The plugin's entry file (its built module). */
  entry: string;
  dataDir: string;
  cacheDir: string;
  cfg: ContextConfig;
  /** It may load native addons of its own (`devices: ["native"]`). */
  native: boolean;
  /** Where the numbers of what it returns start (see `Wire`): unique to this process. */
  refBase: number;
}

/** The parts of a widget the stand-in needs, and which hooks it has. */
export interface WidgetDescriptor {
  plain: Record<string, unknown>;
  /** `tap` missing (a process of an older Kiosko): false. */
  hooks: Record<'fetch' | 'intervalOf' | 'redraw' | 'visible' | 'urgent' | 'alerts' | 'empty' | 'idle' | 'demo' | 'animation', boolean> & { tap?: boolean };
  /** `redraw` when it is a value, not a function. */
  redraw?: Redraw;
  /** Its demo, with its default options, packed (for the gallery and the editor). */
  demo?: unknown;
}

export interface SourceDescriptor {
  plain: Record<string, unknown>;
  hooks: Record<'read' | 'watch' | 'alerts' | 'demo', boolean>;
  /** Names of its `choices` lists. */
  choices: string[];
  demo?: unknown;
}

/** A background job (see the SDK's `JobDefinition`): its schedule and texts; `run` is asked of the process. */
export interface JobDescriptor {
  plain: Record<string, unknown>;
}

export interface InterludeDescriptor {
  plain: Record<string, unknown>;
  hooks: Record<'skip', boolean>;
}

export interface PluginDescriptor {
  /** The definition without its widgets, sources, interludes and jobs, functions left out. */
  meta: Omit<PluginDefinition, 'widgets' | 'sources' | 'interludes' | 'jobs'>;
  widgets: WidgetDescriptor[];
  sources: SourceDescriptor[];
  interludes: InterludeDescriptor[];
  /** Its background jobs, run in its process (missing from an older process: none). */
  jobs?: JobDescriptor[];
}

/** What the widget hooks that decide from the state answer, all at once. */
export interface StateAnswer {
  visible?: boolean;
  empty?: boolean;
  urgent?: boolean;
  idle?: boolean;
  redraw?: Redraw;
  alerts?: Alert[];
  /** Hooks that threw, by name. */
  errors?: Record<string, string>;
}

export interface StateArgs {
  type: string;
  options: Record<string, unknown>;
  data: Wire;
  sources: Record<string, Wire>;
  now: number;
  working: boolean;
  workday: Workday;
  location?: Location;
  /** The view a tap chose (plain JSON), if any. */
  view?: unknown;
}

export interface PaintArgs extends Omit<StateArgs, 'type'> {
  type: string;
  /** The picture's size in pixels, and the scale from the widget's box to it (its zoom). */
  w: number;
  h: number;
  scale: number;
  box: { w: number; h: number };
  theme: Theme;
  preview: boolean;
  /** The screen takes taps (`ctx.touch`). */
  touch?: boolean;
  /** What it is painted with: the screen's language, the user's clock and place. */
  cfg: Partial<ContextConfig> & { locale: string };
}

export interface Picture {
  w: number;
  h: number;
  /** RGBA, `w × h × 4`. */
  pixels: Uint8Array;
  ms: number;
  error?: string;
}

/** The requests and their answers. */
export interface Calls {
  fetch: { args: { type: string; options: Record<string, unknown>; sources: Record<string, Wire>; timeoutMs: number; now: number; size?: FetchSize }; result: { ref: number; value: unknown; intervalMs?: number } };
  /** `sources`: what it reads of other sources (`SourceDefinition.sources`), when it reads any. */
  read: { args: { type: string; options: Record<string, unknown>; profile?: string; intervalMs: number; timeoutMs: number; now: number; sources?: Record<string, Wire> }; result: { ref: number; value: unknown } };
  watch: { args: { watch: number; type: string; options: Record<string, unknown>; profile?: string; intervalMs: number; timeoutMs: number; sources?: Record<string, Wire> }; result: true };
  /** New data of the sources a watch reads: its `ctx.sources` there is updated in place (read live, as here). */
  watchSources: { args: { watch: number; sources: Record<string, Wire> }; result: true };
  unwatch: { args: { watch: number }; result: true };
  state: { args: StateArgs; result: StateAnswer };
  sourceAlerts: { args: { type: string; options: Record<string, unknown>; data: Wire; now: number }; result: Alert[] };
  choices: { args: { type: string; list: string; data: Wire; locale: string }; result: Choice[] };
  skip: { args: { type: string; options: Record<string, unknown>; sources: Record<string, Wire>; now: number }; result: boolean };
  paint: { args: PaintArgs; result: Picture };
  /**
   * A widget's `tap` (touch.ts): the event in the coordinates of the box its
   * pictures are painted in (top left at 0,0, as in `paint`), aborted with
   * the call.
   */
  tap: { args: StateArgs & { event: TapEvent; box: { w: number; h: number }; timeoutMs: number; cfg: Partial<ContextConfig> & { locale: string } }; result: TapResult };
  prepare: { args: { type: string; options: Record<string, unknown>; width: number; height: number; seed: number; theme: Theme; sources: Record<string, Wire>; now: number; cfg: Partial<ContextConfig> & { locale: string } }; result: { player: number; frames: number } | null };
  draw: { args: { player: number; i: number }; result: Picture };
  release: { args: { player: number }; result: true };
  config: { args: { cfg: ContextConfig }; result: true };
  /** A background job's run (see jobs.ts): aborted with the call; the result is its summary line. */
  job: { args: { type: string; now: number; timeoutMs: number; lastSuccessAt?: number }; result: unknown };
}
export type Op = keyof Calls;

export type ToProcess =
  | { t: 'init'; init: ProcessInit }
  | { t: 'call'; id: number; op: Op; args: unknown }
  | { t: 'abort'; id: number };

export type FromProcess =
  | { t: 'ready'; descriptor: PluginDescriptor }
  | { t: 'failed'; error: string }
  | { t: 'reply'; id: number; ok: true; value: unknown }
  | { t: 'reply'; id: number; ok: false; error: string; code?: string }
  | { t: 'emit'; watch: number; ref: number; value: unknown }
  | { t: 'log'; message: string }
  | { t: 'mem'; rss: number; heap: number };

/** How a stand-in reaches its plugin's process: directly in the main thread, over a MessagePort in a screen's thread. */
export interface Caller {
  call<K extends Op>(op: K, args: Calls[K]['args'], o?: { signal?: AbortSignal; timeoutMs?: number }): Promise<Calls[K]['result']>;
  /** Data a `watch` emits. */
  onEmit?(watch: number, fn: (ref: number, value: unknown) => void): () => void;
}

/** The text of a `Localized`, for logs. */
export type { Localized, Permissions };
