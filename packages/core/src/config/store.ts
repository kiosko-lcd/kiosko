/**
 * Reading and writing the config file. The file holds secrets (calendar
 * URLs, tokens), so it's written atomically and readable by its owner only (0600; an ACL
 * on Windows). Everything that changes the config commits it with
 * `commitConfig`, so whoever needs to know hears of every commit.
 */
import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { restrictToOwner } from '../fsperm.ts';
import { paths } from '../paths.ts';
import { CONFIG_SCHEMA_ID, type Config } from './model.ts';
import { normalize } from './normalize.ts';

export { normalize };

export function loadConfig(path = paths.config): { config: Config; exists: boolean; error?: string } {
  if (!existsSync(path)) return { config: normalize({}), exists: false };
  try {
    // A BOM, as Windows PowerShell 5.1 (`Set-Content -Encoding utf8`) and some editors write
    // UTF-8, is no reason to refuse the file: JSON.parse would choke on it and Kiosko not start.
    const text = readFileSync(path, 'utf8');
    return { config: normalize(JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text)), exists: true };
  } catch (err) {
    return { config: normalize({}), exists: true, error: err instanceof Error ? err.message : String(err) };
  }
}

export function saveConfig(config: Config, path = paths.config): void {
  mkdirSync(dirname(path), { recursive: true });
  // One step back, always: a mistaken save is one `mv` away from undone.
  if (existsSync(path)) {
    try {
      copyFileSync(path, `${path}.bak`);
      restrictToOwner(`${path}.bak`);
    } catch {
      /* best effort */
    }
  }
  const tmp = `${path}.tmp`;
  // `$schema` first, so editors pick the schema up and validate the file.
  const { $schema, ...rest } = config;
  const out = { $schema: $schema || CONFIG_SCHEMA_ID, ...rest };
  writeFileSync(tmp, `${JSON.stringify(out, null, 2)}\n`, { mode: 0o600 });
  renameSync(tmp, path);
  restrictToOwner(path);
}

/**
 * Who or what committed a config. `by` of the editors' `config` event is
 * still the tab's id (or null): see the server.
 */
export type ConfigCommitter =
  /** Saved through the editor's API (PUT /api/config): `tab` is the client id the editor tab sends, null when none. */
  | { kind: 'editor'; tab: string | null }
  /**
   * A command of the `kiosko` CLI: `start` (the first run's config), `config
   * import`, `remote pair`, `remote unpair`, `import-aimonitor`. `client`: the
   * id it sent when it saved through a running Kiosko's API.
   */
  | { kind: 'cli'; command: string; client?: string }
  /** A remote (ESP32) or browser screen paired or unpaired from the editor. */
  | { kind: 'pairing'; driver: 'remote' | 'browser'; change: 'pair' | 'unpair'; screen: string }
  /** A browser screen that took its browser's new size or orientation. */
  | { kind: 'follow'; screen: string }
  /** A plugin switched on or off, moved into or out of a process of its own, or one of its jobs switched. */
  | { kind: 'plugin'; id: string; change: 'enabled' | 'isolate' | 'job'; job?: string };

export interface ConfigCommit {
  config: Config;
  /** The file it was written to. */
  path: string;
  by: ConfigCommitter;
}

const commitListeners = new Set<(commit: ConfigCommit) => void>();

/**
 * Hears every config committed in this process, after it is written; returns
 * the way to stop. Listeners run in order, synchronously; one that throws
 * stops the commit's caller (the file is written by then).
 */
export function onConfigCommit(listener: (commit: ConfigCommit) => void): () => void {
  commitListeners.add(listener);
  return () => {
    commitListeners.delete(listener);
  };
}

/**
 * The one way a config is committed: written as `saveConfig` writes it
 * (atomically, owner only, the previous one kept as .bak), then told to the
 * listeners (`onConfigCommit`) with who committed it. Without listeners (a CLI
 * command with no server in its process) it is just the write.
 */
export function commitConfig(config: Config, o: { by: ConfigCommitter; path?: string }): ConfigCommit {
  const path = o.path ?? paths.config;
  saveConfig(config, path);
  const commit: ConfigCommit = { config, path, by: o.by };
  for (const l of [...commitListeners]) l(commit);
  return commit;
}
