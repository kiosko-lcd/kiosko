/**
 * The npm ranges the `kiosko` package asks for its bundled plugins (its
 * optionalDependencies, written by scripts/build-dist.mjs), read from the
 * store catalogue that comes with Kiosko (assets/store-index.json, refreshed
 * from the site with scripts/store/snapshot.ts in each release commit).
 *
 * Each plugin gets a caret on its newest release that fits this Kiosko's
 * SDK: `^0.3.1` takes 0.3.2 when it comes out, and leaves 0.4.0, which this
 * Kiosko wasn't released with, to the Plugins page's updates. One range for
 * all (`^0.2.0`, from Kiosko's own version) kept a fresh install on the last
 * 0.2.x of every plugin already at 0.3 or 0.4.
 *
 * Imports only the dependency-free semver, so the build script runs it as is.
 */
import { compareVersions, parseVersion, satisfies } from '../../sdk/src/semver.ts';

/** What this needs of a plugin in the store catalogue (StoreIndex['plugins'][number]). */
export interface CataloguePlugin {
  id: string;
  releases?: { version: string; sdk?: string }[];
}

/**
 * `^<newest release>` among those whose `sdk` range `sdkVersion` satisfies,
 * pre-releases left out; null when none fits.
 */
export function bundledPluginRange(p: CataloguePlugin | undefined, sdkVersion: string): string | null {
  const fit = (p?.releases ?? []).filter((r) => {
    const v = parseVersion(r.version);
    return !!v && !v[3] && !!r.sdk && satisfies(sdkVersion, r.sdk);
  });
  const newest = fit.sort((a, b) => compareVersions(b.version, a.version))[0];
  return newest ? `^${newest.version}` : null;
}

/**
 * Every bundled plugin's range, by package name (`kiosko-plugin-<id>`).
 * Throws naming the ones the catalogue has no fitting release for: a release
 * built that way would install whatever npm has, or nothing.
 */
export function bundledPluginRanges(ids: readonly string[], plugins: readonly CataloguePlugin[], sdkVersion: string): Record<string, string> {
  const byId = new Map(plugins.map((p) => [p.id, p]));
  const out: Record<string, string> = {};
  const missing: string[] = [];
  for (const id of ids) {
    const range = bundledPluginRange(byId.get(id), sdkVersion);
    if (range) out[`kiosko-plugin-${id}`] = range;
    else missing.push(id);
  }
  if (missing.length) {
    throw new Error(`no release for Kiosko ${sdkVersion} in packages/server/assets/store-index.json: ${missing.join(', ')}. Refresh it from the site with scripts/store/snapshot.ts (after the site has picked up the new releases).`);
  }
  return out;
}
