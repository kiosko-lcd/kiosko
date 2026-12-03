/**
 * What the main thread and a screen's thread say to each other (see
 * thread-runner.ts for the main side, worker-main.ts for the thread).
 */
import type { MessagePort } from 'node:worker_threads';
import type { PadEvent } from '@kiosko/sdk';
import type { PluginDescriptor } from '../isolation/protocol.ts';
import type { ShownAlert } from '../alerts.ts';
import type { Config, Screen } from '../config/model.ts';
import type { ContextPick } from '../context.ts';
import type { ScreenFrameStats } from '../frame-stats.ts';
import type { FrameInfo } from '../screen-runner.ts';
import type { TileSize } from '../compositor.ts';
import type { FrameUpdate } from '../frame-parts.ts';
import type { TapInput, TapOutcome } from '../touch.ts';

/** What the screen's device takes now (`Device.parts`, `Device.timeline`), mirrored in the thread. */
export interface DeviceMode {
  parts: boolean;
  timeline: boolean;
  /** It sends taps (a touch screen, a browser): widgets may draw hints of what can be tapped (`ctx.touch`). */
  touch?: boolean;
}

/** What a thread starts with (its `workerData`). */
export interface ThreadInit {
  config: Config;
  screen: Screen;
  /**
   * The plugins to load, in order (see `Registry.threadPlugins`). An
   * isolated one comes as its description and a port to its process
   * (relayed by the main thread): its stand-in is made from them.
   */
  plugins: { id: string; origin: string; module: string | null; isolated?: PluginDescriptor; port?: MessagePort }[];
  demo: boolean;
  maxConcurrent: number;
  playIdleMs: number;
  /** The boot animation and the first run's card (welcome.ts), and when Kiosko started. */
  welcome: boolean;
  startedAt: number;
  /** The editor's real address (Runtime.editorUrl), if known. */
  editorUrl?: string;
  pinned: string | null;
  context: ContextPick | null;
  off: boolean;
  /** Its panel is missing (presence.ts): it paints nothing until told otherwise. */
  paused?: boolean;
  /** Where the measured text widths are kept (see text-widths.ts). */
  textWidths?: string;
  /** What its device takes now (frames in parts, a clock). Missing: whole frames. */
  device?: DeviceMode;
}

export type ToThread =
  | { t: 'apply'; config: Config; screen: Screen }
  /**
   * New data of a widget instance's fetch or of a source, packed (see
   * clone.ts); `undefined`: none any more. `failed`: its last fetch or read
   * failed. `ref`: an isolated plugin's process' number for it, so the
   * thread's stand-in can send it back by reference.
   */
  | { t: 'data'; instance?: string; source?: string; value: unknown; failed?: boolean; ref?: number }
  | { t: 'alert'; shown: ShownAlert | null }
  | { t: 'pin'; page: string | null }
  /** The context page it must show (see context.ts). */
  | { t: 'context'; pick: ContextPick | null }
  | { t: 'off'; off: boolean }
  | { t: 'paused'; paused: boolean }
  | { t: 'play'; slot: string; play: boolean }
  | { t: 'stop' }
  | { t: 'press'; e: PadEvent }
  /** What its device takes changed (a screen that speaks PATCH came or went, its clock is known). */
  | ({ t: 'device' } & DeviceMode)
  /** The device needs a whole frame now. */
  | { t: 'full' }
  /** The frame `seq` reached the panel. */
  | { t: 'sent'; seq: number }
  /**
   * A tap (touch.ts), its frame named by the thread's number for it (`seq`
   * of `send`, `update`); answered with `tapped`. `shown`: when each of the
   * frames sent lately reached the glass, by the thread's numbers (the
   * device's ACKs); null: the device has none.
   */
  | { t: 'tap'; id: number; input: TapInput; shown: [number, number | null][] | null }
  /** Paint now, not at the next tick (a tap's answer). */
  | { t: 'paint' }
  /** The editor wants the picture of the last frame. */
  | { t: 'image'; req: number }
  | { t: 'close' };

/** What the main thread mirrors of a screen painted elsewhere, for `status()`. */
export interface ThreadState {
  page: string | null;
  interlude: { type: string; play: boolean } | null;
  animating: string | null;
  stats: ScreenFrameStats;
  /** The thread's JavaScript heap plus what its objects hold outside it (pictures, buffers), in bytes. */
  heapBytes: number;
}

export type FromThread =
  /** Plugins loaded; `problems`: the ones that could not be. */
  | { t: 'ready'; problems: string[] }
  | { t: 'log'; scope: string; message: string; level?: 'debug' }
  | { t: 'paintTime'; instance: string; type: string; ms: number; now: number }
  | { t: 'tileSizes'; sizes: TileSize[] }
  /** A widget's `tap` asked for fresh data: the main thread fetches it. */
  | { t: 'refresh'; instance: string }
  | { t: 'frame'; info: Omit<FrameInfo, 'image'> }
  | { t: 'state'; state: ThreadState }
  /** A frame for the panel; answered with `sent`. */
  | { t: 'send'; seq: number; frame: Uint8Array }
  /** Parts of a frame for a panel that takes them (`Device.update`); answered with `sent`. */
  | { t: 'update'; seq: number; update: FrameUpdate }
  | { t: 'image'; req: number; image: Uint8Array | null }
  /** What a tap did. */
  | { t: 'tapped'; id: number; outcome: TapOutcome };
