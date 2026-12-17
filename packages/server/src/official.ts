/**
 * The official plugins: kept with Kiosko, each in its own repository
 * (`kiosko-plugin-<id>`) and published to npm. Imports nothing, so the build
 * scripts read the same list.
 *
 * - **Bundled** ones are installed with Kiosko (the npm package's
 *   optionalDependencies, the Windows installer) and are part of the browser
 *   demo.
 * - **Optional** ones are only offered on the Plugins page, for whoever wants
 *   them: never installed by default. For plugins that are heavy, niche, or
 *   under another licence (`doom` is GPL and runs its engine in a process of
 *   its own; `video` needs ffmpeg; `fractals` spends CPU while it plays;
 *   `gaming`, `logs` and `hazards` are for some setups only). New official
 *   plugins start here (`electricity`, `network`, `clocks`, `art`, `runners`,
 *   `chess`, `world`, `ntfy`, `share`, `board`, `metrics`, `3d-printer`, `photos`, `streaming`, `transit`, `finance`, `waiting-room`, `uptime`, `events`, `prices`, `telegram`, `flights`, `kindle`, `azure`, `office`, `flow`, `kitchen`, `aquarium`, `comics`, `daily`, `sports`, `timer`, `sheet`, `ups`, `disks`, `shortcuts`): Kiosko ships a small set, and a plugin moves to the
 *   bundled list only when nearly everyone would want it.
 */
export const BUNDLED_PLUGIN_IDS = ['agents', 'cats', 'system', 'vitals', 'usage', 'weather', 'calendar', 'news', 'mirror', 'gitlab', 'github', 'calls', 'timesheet', 'llm', 'gpu', 'homeassistant'] as const;

export const OPTIONAL_PLUGIN_IDS = ['doom', 'video', 'fractals', 'gaming', 'logs', 'hazards', 'batteries', 'switchbot', 'electricity', 'network', 'clocks', 'art', 'runners', 'chess', 'world', 'ntfy', 'share', 'board', 'metrics', '3d-printer', 'photos', 'streaming', 'transit', 'finance', 'waiting-room', 'uptime', 'events', 'prices', 'telegram', 'flights', 'kindle', 'azure', 'office', 'flow', 'kitchen', 'aquarium', 'comics', 'daily', 'sports', 'timer', 'sheet', 'ups', 'disks', 'shortcuts'] as const;

export interface OfficialPlugin {
  id: string;
  npm: string;
  /** Installed with Kiosko; `false`: offered on the Plugins page only. */
  bundled: boolean;
  /**
   * Where it is useful, as its manifest's `markets` would say it (ISO 3166-1
   * alpha-2 codes): for an official plugin whose published package doesn't
   * say it yet. The store index takes it when the manifest has no `markets`
   * of its own (scripts/store/build-index.ts); the manifest wins once it does.
   */
  markets?: { only?: string[]; without?: string[] };
}

/**
 * Official plugins only useful in some regions (docs/es/tienda.md, the
 * store's "only useful in…" note and its "available in my region" filter;
 * never hidden). `electricity` reads Spain's regulated tariff (PVPC, from Red
 * Eléctrica) and no other country's yet.
 */
const MARKETS: Readonly<Record<string, NonNullable<OfficialPlugin['markets']>>> = {
  electricity: { only: ['ES'] },
};

/** Bundled first, in this order, then the optional ones. */
export const OFFICIAL_PLUGINS: OfficialPlugin[] = [
  ...BUNDLED_PLUGIN_IDS.map((id) => ({ id, npm: `kiosko-plugin-${id}`, bundled: true })),
  ...OPTIONAL_PLUGIN_IDS.map((id) => ({ id, npm: `kiosko-plugin-${id}`, bundled: false, ...(MARKETS[id] ? { markets: MARKETS[id] } : {}) })),
];

export const BUNDLED_PLUGINS = OFFICIAL_PLUGINS.filter((o) => o.bundled);
