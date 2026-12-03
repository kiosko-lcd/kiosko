/**
 * What this Kiosko can do for a plugin, by name: its **capabilities**.
 *
 * A plugin that uses something new asks for it instead of guessing from the
 * version number, either at run time:
 *
 *   import * as sdk from '@kiosko/sdk';
 *   const jobs = sdk.hasCapability?.('jobs') ? [nightlySync] : [];
 *
 * (`hasCapability` itself is new: with `import * as`, an older Kiosko gives
 * `undefined` instead of failing to load the plugin), or by declaring it in
 * `PluginDefinition.requires` (and in package.json, `"kiosko": { "requires":
 * ["jobs"] }`): a Kiosko without one of them refuses the plugin before any
 * of it runs, says why, and the store and the update check say which Kiosko
 * it needs instead of offering it.
 *
 * Pure: no Node, so the editor and the store's client use it too.
 *
 * Only what a plugin uses is a capability. What Kiosko does *to* a plugin
 * is not: the audit of its code, running it isolated, giving an isolated
 * one only the environment variables it declares (`permissions.env`). A
 * plugin written for those runs the same on a Kiosko without them (an older
 * one ignores `env` and gives it every variable), so there is nothing for
 * it to require or check.
 */
import { compareVersions } from './semver.ts';

/**
 * Every capability, with the Kiosko version that brought it (what the store
 * and the update check show: "needs Kiosko 0.2.17 or later"). Only ever
 * grows: a name is never reused for something else.
 */
export const CAPABILITY_SINCE = {
  /** `requires` with capability names, `hasCapability` and `SDK_CAPABILITIES` themselves. */
  capabilities: '0.2.17',
  /** Widgets' `animation` / `animationEnded`: short animations inside a tile. */
  animation: '0.2.0',
  /** Options offering values from a source's data (`SourceDefinition.choices`, a field's `choices`). */
  choices: '0.2.6',
  /** `canvas.loadImageScaled`: images decoded and shrunk in another thread. */
  'image-scaled': '0.2.6',
  /** `alerts` of widgets and sources, painted full-screen, with `source` and `detail`. */
  alerts: '0.2.7',
  /** `SourceDefinition.background`: a source that runs with no widget, for its alerts. */
  background: '0.2.7',
  /** `InterludeDefinition.input`: interludes played from the Play page, with `ctx.input`. */
  'interlude-input': '0.2.7',
  /** `t.map({ keyChoices })`: a map whose keys are offered from a source. */
  'key-choices': '0.2.11',
  /** `SourceDefinition.profiles`: several named configurations of one source, `ctx.profile`. */
  profiles: '0.2.12',
  /** Screens whose panel is missing are paused: what only they show stops (sources, fetches, animations). */
  presence: '0.2.13',
  /** `empty` passes a tile's turn to its other widgets; `hideWhenEmpty` as the user's override. */
  empty: '0.2.15',
  /** `SourceDefinition.sources`: a source that reads other sources (`ctx.sources`), woken when they change. */
  'source-deps': '0.2.17',
  /** `PluginDefinition.jobs`: background jobs, off until the user turns each on. */
  jobs: '0.2.17',
  /** `PluginDefinition.devices`: screens a plugin brings (`defineDevice`, `permissions.screens`), frames adapted to them, the `ink` theme (device.ts `DEVICES_CAPABILITY`). */
  devices: '0.2.17',
  /** Widgets' `animationSync`: the same animation at the same moment on every screen that shows them. */
  'animation-sync': '0.2.22',
  /** Widgets' `tap`, `view` and `tapActs`: a tap on a touch screen reaches the widget under the finger (input.ts `TOUCH_CAPABILITY`). */
  touch: '0.2.24',
  /** `theme.colors.up` and `down`: rises and falls, already swapped where rises are red (the config's `risesIn`). */
  'trend-colors': '0.2.24',
  /** Sound on browser screens: alerts' `sound` and widgets' `cues` (sound.ts), played where a screen's sound is on. */
  sound: '0.2.26',
} as const satisfies Record<string, string>;

export type Capability = keyof typeof CAPABILITY_SINCE;

/** The capabilities this Kiosko has: the runtime publishes them (`/api/state`, the store). */
export const SDK_CAPABILITIES: readonly Capability[] = Object.keys(CAPABILITY_SINCE) as Capability[];

const HAVE = new Set<string>(SDK_CAPABILITIES);

/** Whether the Kiosko running the plugin has `cap`. Unknown names (from a newer SDK) are `false`. */
export function hasCapability(cap: string): boolean {
  return HAVE.has(cap);
}

/**
 * Whether an entry of `requires` names a capability (`jobs`) rather than a
 * source or widget of another plugin (`agents/sessions`, always with a slash).
 */
export const isCapabilityName = (entry: string): boolean => typeof entry === 'string' && !entry.includes('/');

/** The capabilities in a `requires` list (the entries without a slash). */
export function capabilitiesIn(requires: readonly string[] | undefined): string[] {
  return [...new Set((requires ?? []).filter(isCapabilityName))];
}

/** The plugin types in a `requires` list (the entries with a slash): what it needs from other plugins. */
export function typesIn(requires: readonly string[] | undefined): string[] {
  return (requires ?? []).filter((r) => typeof r === 'string' && r.includes('/'));
}

/** Of `wanted`, those `have` lacks (default: this Kiosko's). */
export function missingCapabilities(wanted: readonly string[] | undefined, have: readonly string[] = SDK_CAPABILITIES): string[] {
  const set = new Set(have);
  return capabilitiesIn(wanted).filter((c) => !set.has(c));
}

/**
 * The first Kiosko that has all of `caps`, as far as this SDK knows, or
 * null when one of them is newer than this SDK (it can't tell which Kiosko
 * brings it).
 */
export function kioskoFor(caps: readonly string[]): string | null {
  let out = '0.0.0';
  for (const c of caps) {
    const since = (CAPABILITY_SINCE as Record<string, string>)[c];
    if (!since) return null;
    if (compareVersions(since, out) > 0) out = since;
  }
  return out;
}
