/**
 * What the tray shows, whatever the desktop: it finds the Kiosko of this
 * config (the port it wrote, running-address.ts, else the config's), listens
 * to its events as the editor does, and says which face to show and which
 * alerts are new. The desktop's part (tray-linux.ts) only draws and notifies.
 *
 * An alert is told once: again only after it has gone away and come back. A
 * restart of Kiosko doesn't tell them all again, and a snoozed one waits.
 */
import { loadConfig, type ActiveAlert } from '@kiosko/core';
import { pickLocale, type AlertLevel } from '@kiosko/sdk';
import { runningPort, servesConfig } from '../running-address.ts';
import { signedFetch } from '../signed-fetch.ts';
import type { TrayFace } from './tray-icon.ts';

export interface TrayView {
  face: TrayFace;
  /** The tooltip's title and line. */
  title: string;
  text: string;
  /** The editor's address, or null while no Kiosko answers. */
  url: string | null;
  /** The alerts showing, highest level first, for the menu. */
  alerts: { id: string; level: AlertLevel; title: string }[];
}

const RANK: Record<AlertLevel, number> = { info: 0, warn: 1, critical: 2 };

/** The alerts that are showing: not snoozed (Kiosko lists those too, with `snoozedUntil`). */
export const showing = (alerts: readonly ActiveAlert[], now = Date.now()): ActiveAlert[] => alerts.filter((a) => !(a.snoozedUntil && a.snoozedUntil > now));

/** The face for these alerts, or asleep while no Kiosko answers (null). */
export function faceFor(alerts: readonly ActiveAlert[] | null, now = Date.now()): TrayFace {
  if (!alerts) return { kind: 'off' };
  const top = showing(alerts, now).reduce<ActiveAlert | null>((t, a) => (!t || RANK[a.level] > RANK[t.level] ? a : t), null);
  return top ? { kind: 'alert', level: top.level } : { kind: 'ok' };
}

/** Remembers which alerts were told: `fresh` gives the ones to tell now, and forgets those that are gone. */
export class AlertMemory {
  private told = new Set<string>();
  fresh(alerts: readonly ActiveAlert[], now = Date.now()): ActiveAlert[] {
    const out = showing(alerts, now).filter((a) => !this.told.has(a.id));
    for (const a of out) this.told.add(a.id);
    // Gone from the list (taken away, expired): a later one with that id is news again. Snoozed ones stay told.
    const listed = new Set(alerts.map((a) => a.id));
    for (const id of this.told) if (!listed.has(id)) this.told.delete(id);
    return out;
  }
}

type Lang = 'en' | 'es' | 'de' | 'zh-Hans' | 'zh-Hant';
const TEXTS: Record<Lang, { running: string; noAlerts: string; alerts: (n: number) => string; off: string; offHow: string; open: string; snooze: string; seen: string; quit: string; quitTaskbar: string; quitMenuBar: string; none: string }> = {
  en: { running: 'Kiosko', noAlerts: 'No alerts. Click to open the editor.', alerts: (n) => (n === 1 ? '1 alert. Click to open the editor.' : `${n} alerts. Click to open the editor.`), off: 'Kiosko is not running', offHow: 'Start it with: kiosko start', open: 'Open the editor', snooze: 'Snooze', seen: 'Seen', quit: 'Remove from the top bar', quitTaskbar: 'Remove from the taskbar', quitMenuBar: 'Remove from the menu bar', none: 'No alerts' },
  es: { running: 'Kiosko', noAlerts: 'Sin avisos. Pulsa para abrir el editor.', alerts: (n) => (n === 1 ? '1 aviso. Pulsa para abrir el editor.' : `${n} avisos. Pulsa para abrir el editor.`), off: 'Kiosko no está en marcha', offHow: 'Arráncalo con: kiosko start', open: 'Abrir el editor', snooze: 'Posponer', seen: 'Visto', quit: 'Quitar de la barra', quitTaskbar: 'Quitar de la barra de tareas', quitMenuBar: 'Quitar de la barra de menús', none: 'Sin avisos' },
  de: { running: 'Kiosko', noAlerts: 'Keine Warnungen. Klicken, um den Editor zu öffnen.', alerts: (n) => (n === 1 ? '1 Warnung. Klicken, um den Editor zu öffnen.' : `${n} Warnungen. Klicken, um den Editor zu öffnen.`), off: 'Kiosko läuft nicht', offHow: 'Starte es mit: kiosko start', open: 'Editor öffnen', snooze: 'Später', seen: 'Gesehen', quit: 'Aus der Leiste entfernen', quitTaskbar: 'Aus der Taskleiste entfernen', quitMenuBar: 'Aus der Menüleiste entfernen', none: 'Keine Warnungen' },
  'zh-Hans': { running: 'Kiosko', noAlerts: '没有警报。点击打开编辑器。', alerts: (n) => `${n} 条警报。点击打开编辑器。`, off: 'Kiosko 没有运行', offHow: '用以下命令启动：kiosko start', open: '打开编辑器', snooze: '稍后提醒', seen: '已读', quit: '从顶栏移除', quitTaskbar: '从任务栏移除', quitMenuBar: '从菜单栏移除', none: '没有警报' },
  'zh-Hant': { running: 'Kiosko', noAlerts: '沒有警報。點一下開啟編輯器。', alerts: (n) => `${n} 則警報。點一下開啟編輯器。`, off: 'Kiosko 沒有在執行', offHow: '用以下指令啟動：kiosko start', open: '開啟編輯器', snooze: '稍後提醒', seen: '已讀', quit: '從頂列移除', quitTaskbar: '從工作列移除', quitMenuBar: '從選單列移除', none: '沒有警報' },
};

/** The tray's words in the language closest to `locale` (English if none). */
export function trayTexts(locale: string | undefined) {
  return TEXTS[(pickLocale(Object.keys(TEXTS), locale) ?? 'en') as Lang];
}

/** The view for a moment: where the editor is (null: nowhere) and the alerts it has. */
export function viewFor(url: string | null, alerts: readonly ActiveAlert[] | null, locale: string | undefined, now = Date.now()): TrayView {
  const t = trayTexts(locale);
  if (!url || !alerts) return { face: { kind: 'off' }, title: t.off, text: t.offHow, url: null, alerts: [] };
  const on = showing(alerts, now).sort((a, b) => RANK[b.level] - RANK[a.level] || a.since - b.since);
  return { face: faceFor(alerts, now), title: t.running, text: on.length ? t.alerts(on.length) : t.noAlerts, url, alerts: on.map((a) => ({ id: a.id, level: a.level, title: a.title })) };
}

/** One line of the tray's menu. */
export interface MenuEntry {
  label?: string;
  enabled?: boolean;
  separator?: boolean;
  /** Run when it is clicked. */
  run?: () => void;
}

const MARK: Record<AlertLevel, string> = { critical: '⛔', warn: '⚠', info: 'ℹ' };

/**
 * The menu for a view, the same on every desktop: open the editor, the alerts
 * showing (each opens the editor), and remove the icon. While no Kiosko
 * answers: that it is off, and how to start it.
 */
export function trayEntries(v: TrayView, t: { open: string; none: string; off: string; offHow: string; quit: string }, act: { open: (url: string) => void; quit: () => void }): MenuEntry[] {
  const quit: MenuEntry[] = [{ separator: true }, { label: t.quit, run: act.quit }];
  if (!v.url) return [{ label: t.off, enabled: false }, { label: t.offHow, enabled: false }, ...quit];
  const at = v.url;
  const alerts: MenuEntry[] = v.alerts.length ? v.alerts.slice(0, 8).map((a) => ({ label: `${MARK[a.level]} ${a.title}`, run: () => act.open(at) })) : [{ label: t.none, enabled: false }];
  return [{ label: t.open, run: () => act.open(at) }, { separator: true }, ...alerts, ...quit];
}

/** Reads a server-sent event stream: each event's name and its parsed data. */
export async function* sseEvents(body: ReadableStream<Uint8Array>): AsyncGenerator<{ event: string; data: unknown }> {
  const dec = new TextDecoder();
  let buf = '';
  for await (const chunk of body) {
    buf += dec.decode(chunk, { stream: true });
    let end: number;
    while ((end = buf.indexOf('\n\n')) >= 0) {
      const block = buf.slice(0, end);
      buf = buf.slice(end + 2);
      let event = 'message';
      const data: string[] = [];
      for (const line of block.split('\n')) {
        if (line.startsWith('event:')) event = line.slice(6).trim();
        else if (line.startsWith('data:')) data.push(line.slice(5).replace(/^ /, ''));
      }
      if (!data.length) continue;
      try {
        yield { event, data: JSON.parse(data.join('\n')) };
      } catch {
        /* not JSON: nothing the tray reads */
      }
    }
  }
}

export interface TrayCoreOptions {
  configPath: string;
  locale: string | undefined;
  /** Every change of what to show. */
  onView: (view: TrayView) => void;
  /** Each alert to tell, once. */
  onAlert: (alert: ActiveAlert, url: string) => void;
  log?: (line: string) => void;
  /** Where to look (tests): the editor's address for this config, or null. Default: the port Kiosko wrote, else the config's. */
  locate?: () => string | null;
  retryMs?: number;
}

/** The editor's address for this config: the port the running Kiosko wrote, else the config's, on this machine. */
export function locateEditor(configPath: string): string {
  const port = runningPort(configPath) ?? loadConfig(configPath).config.server.port;
  return `http://127.0.0.1:${port}/`;
}

/** Follows the Kiosko of a config until `stop()`: connects, listens, and when it goes away waits and looks again. */
export function followKiosko(o: TrayCoreOptions): { stop: () => void } {
  const memory = new AlertMemory();
  const locate = o.locate ?? (() => locateEditor(o.configPath));
  const retryMs = o.retryMs ?? 3000;
  let stopped = false;
  let abort: AbortController | null = null;
  let last = '';
  let lastWhy = '';
  const show = (v: TrayView) => {
    const sig = JSON.stringify(v);
    if (sig !== last) {
      last = sig;
      o.onView(v);
    }
  };
  const seen = (url: string, alerts: ActiveAlert[]) => {
    show(viewFor(url, alerts, o.locale));
    for (const a of memory.fresh(alerts)) o.onAlert(a, url);
  };

  (async () => {
    while (!stopped) {
      const url = locate();
      try {
        // Only the Kiosko of this config: whatever else answers on the port is not it.
        if (!url || !(await servesConfig(url, o.configPath))) throw new Error('no Kiosko of this config answers');
        abort = new AbortController();
        const base = new URL(url).origin;
        const res = await signedFetch(o.configPath, base, '/api/events', { signal: abort.signal, headers: { accept: 'text/event-stream' } });
        if (!res.ok || !res.body) throw new Error(`events: HTTP ${res.status}`);
        const first = (await (await signedFetch(o.configPath, base, '/api/alerts', { signal: abort.signal })).json()) as { alerts?: ActiveAlert[] };
        seen(url, first.alerts ?? []);
        o.log?.(`tray: following the Kiosko at ${url}`);
        lastWhy = '';
        for await (const e of sseEvents(res.body)) {
          if (e.event === 'alerts' && Array.isArray(e.data)) seen(url, e.data as ActiveAlert[]);
        }
        throw new Error('the event stream ended');
      } catch (err) {
        if (stopped) return;
        const why = err instanceof Error ? err.message : String(err);
        // Said once per change, not every few seconds while Kiosko is stopped.
        if (why !== lastWhy) o.log?.(`tray: ${why}; looking again every ${retryMs / 1000} s`);
        lastWhy = why;
        show(viewFor(null, null, o.locale));
        await new Promise((r) => setTimeout(r, retryMs));
      }
    }
  })();

  return {
    stop() {
      stopped = true;
      abort?.abort();
    },
  };
}
