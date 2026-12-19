/**
 * Editor state, as Preact signals. The config is edited as a whole object:
 * every change goes through `edit`, which records undo history and saves to
 * the server shortly after (debounced), so there's no "Save" button to forget.
 */
import { batch, computed, signal } from '@preact/signals';
import { localize, pickLocale } from '@kiosko/sdk/i18n';
import { STARTER_NAMES, type Config, type Page, type Screen, type Tile, type WidgetInstance } from '@kiosko/core/model';
import { History } from './history.ts';
import type { Mood } from './kioskito-moods.ts';
import { CLIENT_ID, api, connectEvents, type AlertInfo, type AppState, type FrameEvent, type KioskoUpdateStatus, type PluginInfo, type Status, type WidgetInfo } from './api.ts';

export type View = 'editor' | 'screens' | 'plugins' | 'play' | 'settings' | 'logs';

export const app = signal<AppState | null>(null);
export const config = signal<Config | null>(null);
export const status = signal<Status | null>(null);
/** Full-screen alerts active now, highest first (the band at the top). */
export const alerts = signal<AlertInfo[]>([]);
export const online = signal(true);
export const view = signal<View>(readView());
/** The address after `#/` (`plugins/store/weather`), for views with pages of their own. */
export const route = signal(location.hash.replace(/^#\/?/, ''));
export const screenId = signal<string | null>(null);
export const pageId = signal<string | null>(null);
export const selectedTile = signal<string | null>(null);
/** Widget instance selected inside the selected tile's stack. */
export const selectedWidget = signal<string | null>(null);
export const saving = signal<'idle' | 'pending' | 'saving' | 'saved' | 'error'>('idle');
export const saveError = signal<string | null>(null);
export const lastFrame = signal<Record<string, FrameEvent>>({});
export const logs = signal<{ at: number; scope: string; message: string }[]>([]);
export const toast = signal<{ text: string; kind: 'info' | 'error' | 'ok' | 'warn'; at: number; mood?: Mood } | null>(null);
/** UI theme of the editor itself (not the panel's). */
export const uiTheme = signal<'dark' | 'light'>(readUiTheme());
export const showGrid = signal(true);
/** The panel drawn at its real size on the stage (in the monitor's CSS millimetres). */
export const trueSize = signal(false);
export const liveMode = signal(false);
/** "Update Kiosko"'s progress, as the server streams it (null until it says). */
export const kioskoStatus = signal<KioskoUpdateStatus | null>(null);
/** The version of the Kiosko the editor is connected to, from each (re)connection's hello. */
export const serverVersion = signal<string | null>(null);

function readView(): View {
  const h = location.hash.replace('#/', '').split('/')[0];
  return (['editor', 'screens', 'plugins', 'play', 'settings', 'logs'] as View[]).includes(h as View) ? (h as View) : 'editor';
}
function readUiTheme(): 'dark' | 'light' {
  try {
    const v = localStorage.getItem('kiosko.ui');
    if (v === 'dark' || v === 'light') return v;
  } catch {
    /* private mode */
  }
  return matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
}
export function setUiTheme(t: 'dark' | 'light'): void {
  uiTheme.value = t;
  document.documentElement.dataset.theme = t;
  try {
    localStorage.setItem('kiosko.ui', t);
  } catch {
    /* ignore */
  }
}
export function go(v: View): void {
  view.value = v;
  location.hash = `#/${v}`;
}

/**
 * The editor's language: the config's, or with "auto" the browser's (the
 * person in front of it), then the system's. The panel goes by the system.
 */
export const locale = computed(() => {
  const l = config.value?.locale;
  return !l || l === 'auto' ? (navigator.language || app.value?.locale || 'en') : l;
});

export const widgets = computed(() => {
  const m = new Map<string, WidgetInfo & { plugin: PluginInfo }>();
  for (const p of app.value?.catalog ?? []) if (p.enabled) for (const w of p.widgets) m.set(w.type, { ...w, plugin: p });
  return m;
});

export const screen = computed<Screen | null>(() => config.value?.screens.find((s) => s.id === screenId.value) ?? config.value?.screens[0] ?? null);
export const page = computed<Page | null>(() => screen.value?.pages.find((p) => p.id === pageId.value) ?? screen.value?.pages[0] ?? null);
export const tile = computed<Tile | null>(() => page.value?.tiles.find((t) => t.id === selectedTile.value) ?? null);
export const widget = computed<WidgetInstance | null>(() => {
  const t = tile.value;
  if (!t) return null;
  return t.widgets.find((w) => w.id === selectedWidget.value) ?? t.widgets[0] ?? null;
});

/**
 * A message at the bottom for a while: 4 s, or 10 for a warning, which has more to say.
 * A mood puts Kioskito beside it, for the few moments worth celebrating.
 */
export function notify(text: string, kind: 'info' | 'error' | 'ok' | 'warn' = 'info', mood?: Mood): void {
  const ms = kind === 'warn' ? 10_000 : 4000;
  toast.value = { text, kind, at: Date.now(), ...(mood ? { mood } : {}) };
  setTimeout(() => {
    if (toast.value && Date.now() - toast.value.at >= ms - 100) toast.value = null;
  }, ms);
}

// ---------- History and saving ----------

// Named so as not to hide the browser's `history`.
const configHistory = new History();
export const canUndo = signal(false);
export const canRedo = signal(false);
/** The buttons follow the history. */
function historyChanged(): void {
  canUndo.value = configHistory.canUndo;
  canRedo.value = configHistory.canRedo;
}
let saveTimer: ReturnType<typeof setTimeout> | null = null;
/** The saves sent, one after another: each goes with the revision the one before it got. */
let saves: Promise<void> = Promise.resolve();
/** Server revision of the config this tab is editing. */
let rev = 0;

function scheduleSave(): void {
  saving.value = 'pending';
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => void saveNow(), 500);
}

/**
 * Saves the edit waiting to be saved now rather than in a moment, after any
 * save under way; resolves when none is left. Two saves sent at once would
 * carry the same revision, and the server would take the second for another
 * tab's.
 */
export function saveNow(): Promise<void> {
  if (saveTimer) {
    clearTimeout(saveTimer);
    saveTimer = null;
    saves = saves.then(saveOnce);
  }
  return saves;
}

async function saveOnce(): Promise<void> {
  const c = config.value;
  if (!c) return;
  saving.value = 'saving';
  try {
    const r = await api.saveConfig(c, rev);
    if ('conflict' in r) {
      // Someone else (another tab, a hand edit) saved first: take theirs.
      rev = r.rev;
      config.value = r.config;
      configHistory.clear();
      historyChanged();
      saving.value = 'idle';
      notify(localize({ en: 'The configuration changed in another tab: reloaded.', es: 'La configuración cambió en otra pestaña: recargada.', de: 'Die Konfiguration wurde in einem anderen Tab geändert: neu geladen.', 'zh-Hant': '設定已在其他分頁中變更：已重新載入。', 'zh-Hans': '配置已在其他标签页中更改：已重新加载。' }, locale.value), 'error');
      return;
    }
    rev = r.rev;
    // An edit made meanwhile is still to be saved.
    saving.value = saveTimer ? 'pending' : 'saved';
    // Plugin texts come translated in the catalogue: fetch it again in the new language.
    if (c.locale !== app.value?.config.locale) await reloadState();
    saveError.value = null;
  } catch (err) {
    saving.value = 'error';
    saveError.value = err instanceof Error ? err.message : String(err);
  }
}

/**
 * Something that changes the config on the server's side (a plugin switched
 * on or off, a job, an install or an update): the edit still waiting here is
 * saved first, so the change builds on it, then this tab takes the state the
 * server answers with, revision included. Taking only its config dropped
 * that edit, and its save, a revision behind, came back as "changed in
 * another tab".
 */
export async function serverChange<T extends AppState | { state: AppState }>(run: () => Promise<T>): Promise<T> {
  await saveNow();
  const r = await run();
  const st = 'state' in r ? (r as { state: AppState }).state : (r as AppState);
  rev = st.rev;
  batch(() => {
    app.value = st;
    config.value = st.config;
    status.value = st.status;
  });
  return r;
}

/**
 * Applies a change to a deep copy of the config. `mutate` may change the
 * draft in place. `coalesce` merges quick successive edits (typing in a
 * field) into one undo step.
 */
export function edit(mutate: (draft: Config) => void, coalesce?: string): void {
  const cur = config.value;
  if (!cur) return;
  const before = JSON.stringify(cur);
  const draft = JSON.parse(before) as Config;
  mutate(draft);
  // The first run's config, changed by hand: that is setting it up oneself (the panels' welcome card goes).
  if (cur.setup === 'pending' && draft.setup === 'pending') draft.setup = 'skipped';
  const after = JSON.stringify(draft);
  if (after === before) return;
  configHistory.record(before, coalesce, Date.now());
  historyChanged();
  config.value = draft;
  scheduleSave();
}

/**
 * A change that isn't one of the person's edits (the setup wizard marking itself skipped): saved
 * like any other, with nothing to undo.
 */
export function commit(mutate: (draft: Config) => void): void {
  const cur = config.value;
  if (!cur) return;
  const before = JSON.stringify(cur);
  const draft = JSON.parse(before) as Config;
  mutate(draft);
  if (JSON.stringify(draft) === before) return;
  config.value = draft;
  scheduleSave();
}

/** One step back in the config's history; false when there is none. */
export function undo(): boolean {
  const prev = config.value ? configHistory.undo(JSON.stringify(config.value)) : null;
  if (prev === null) return false;
  config.value = JSON.parse(prev);
  historyChanged();
  scheduleSave();
  return true;
}
/** The step undo took back, again; false when there is none. */
export function redo(): boolean {
  const next = config.value ? configHistory.redo(JSON.stringify(config.value)) : null;
  if (next === null) return false;
  config.value = JSON.parse(next);
  historyChanged();
  scheduleSave();
  return true;
}

/** Helpers to find things inside a draft by id. */
export function draftScreen(d: Config, id = screen.value?.id): Screen | undefined {
  return d.screens.find((s) => s.id === id);
}
export function draftPage(d: Config, sid = screen.value?.id, pid = page.value?.id): Page | undefined {
  return draftScreen(d, sid)?.pages.find((p) => p.id === pid);
}
export function draftTile(d: Config, tid = selectedTile.value): Tile | undefined {
  return draftPage(d)?.tiles.find((t) => t.id === tid);
}

// ---------- Boot ----------

/**
 * The first run names its screen and page in the system's language (server/src/starter.ts), before
 * anyone opens the editor; they are the editor's labels (the panel never paints them), so they are
 * put in the editor's language, as long as nobody renamed them. Only a name that is exactly the
 * starter's in the system's language changes: another browser in another language leaves it be.
 */
function starterNamesInUiLanguage(): void {
  const cfg = config.value;
  const langs = Object.keys(STARTER_NAMES.page);
  const from = pickLocale(langs, app.value?.locale ?? 'en');
  const to = pickLocale(langs, locale.value) ?? 'en';
  if (!cfg || !from || from === to) return;
  const renamed = (name: string, names: Record<string, string>) => (name === names[from] ? (names[to] ?? name) : name);
  const draft = JSON.parse(JSON.stringify(cfg)) as Config;
  for (const sc of draft.screens) {
    sc.name = renamed(sc.name, STARTER_NAMES.screen);
    for (const pg of sc.pages) pg.name = renamed(pg.name, STARTER_NAMES.page);
  }
  if (JSON.stringify(draft) === JSON.stringify(cfg)) return;
  // Not an edit of theirs: nothing to undo.
  config.value = draft;
  scheduleSave();
}

export async function boot(): Promise<void> {
  document.documentElement.dataset.theme = uiTheme.value;
  const follow = () => {
    view.value = readView();
    route.value = location.hash.replace(/^#\/?/, '');
  };
  addEventListener('hashchange', follow);
  // The address may have changed since this module read it: a ticket taken out of it (auth.ts).
  follow();
  const s = await api.state();
  rev = s.rev;
  batch(() => {
    app.value = s;
    config.value = s.config;
    status.value = s.status;
    alerts.value = s.alerts ?? [];
    kioskoStatus.value = s.kioskoUpdate?.status ?? null;
    serverVersion.value = s.version;
    screenId.value = s.config.screens[0]?.id ?? null;
    pageId.value = s.config.screens[0]?.pages[0]?.id ?? null;
  });
  starterNamesInUiLanguage();
  connectEvents({
    config: (e) => {
      if (e.by === CLIENT_ID || e.rev <= rev) return;
      // Changed elsewhere. With nothing pending here, follow it quietly.
      if (saving.value === 'pending' || saving.value === 'saving') return;
      void api.state().then((st) => {
        rev = st.rev;
        app.value = st;
        config.value = st.config;
      });
    },
    frame: (f) => (lastFrame.value = { ...lastFrame.value, [f.screenId]: f }),
    log: (e) => (logs.value = [...logs.value.slice(-299), e]),
    status: (st) => (status.value = st),
    alerts: (a) => (alerts.value = a),
    online: (on) => (online.value = on),
    hello: (e) => (serverVersion.value = e.version),
    kioskoUpdate: (st) => (kioskoStatus.value = st),
  });
  api.logs().then((l) => (logs.value = l)).catch(() => undefined);
}

/** Takes the config the server has now (it changed it itself: a remote screen paired), when nothing is pending here. */
export async function followServerConfig(): Promise<void> {
  if (saving.value === 'pending' || saving.value === 'saving') return;
  const st = await api.state();
  rev = st.rev;
  app.value = st;
  config.value = st.config;
}

/** Reloads the catalogue (after enabling a plugin), keeping local edits. */
export async function reloadState(): Promise<void> {
  const s = await api.state();
  app.value = s;
  status.value = s.status;
}
