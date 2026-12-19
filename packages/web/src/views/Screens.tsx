/**
 * Screens (physical panels): the list of them and, beside it (on a phone, after it), the chosen
 * one: its name, state and picture, a summary, and its settings in tabs (connection, picture,
 * alerts, touch, interludes, advanced). The chosen screen is the editor's too; where the view is, and on
 * which tab, is in the address (views/screens-route.ts). The list is put in order by dragging a row
 * or with Alt + ↑ ↓ on it, a screen is copied from its "More" menu (views/screens-edit.ts), and the
 * view has undo and redo (its buttons are in the top bar, forms/UndoRedo.tsx).
 */
import { withMedia } from '../auth.ts';
import { signal } from '@preact/signals';
import { typed } from '../forms/ime.ts';
import type { ComponentChildren } from 'preact';
import { useEffect, useId, useRef, useState } from 'preact/hooks';
import { ALERT_CLOSE_MS, ALERT_THRESHOLDS, TEXT_SCALE, TOUCH_MODES, detectedPicture, screenAlerts, screenTouch, type ScreenAlerts, isPortrait, newId, newScreen, panelSize, resizePages, setPanelSize, turnScreen, type DeviceConfig, type Screen, type TouchMode } from '@kiosko/core/model';
import { copyName, duplicateScreen, freshIds, moveScreen } from './screens-edit.ts';
import { burnInRisk, fixBurnIn } from '@kiosko/core/burn-in';
import { useUndoKeys } from '../forms/UndoRedo.tsx';
import { api } from '../api.ts';
import { DurationInput, SchemaForm, Toggle, humanize } from '../forms/SchemaForm.tsx';
import { Help } from '../forms/Help.tsx';
import { MenuButton } from '../forms/MenuButton.tsx';
import { usePopover } from '../forms/popover.ts';
import { Tabs, type TabItem } from '../forms/Tabs.tsx';
import { radioGroup } from '../forms/radio.ts';
import { ThemeSchedule } from '../forms/ThemeSchedule.tsx';
import { Icon } from '../icons.tsx';
import { clock, count, deviceText, errorText, fmtMs, labelled, listOf, loc, remoteGuideUrl, t, tr } from '../i18n.ts';
import { app, config, draftScreen, edit, go, lastFrame, notify, pageId, route, screen, screenId, selectedTile, status } from '../store.ts';
import { DemoFrame, dt, exportScreen } from '../demo/ui.tsx';
import { threadText } from './Others.tsx';
import { openWizard } from '../wizard/Wizard.tsx';
import { FirmwareOffer, RemoteBacklight, RemoteFoundItem, RemoteSettings } from './Remote.tsx';
import { AddBrowserItem, BrowserSettings, NetworkScreensCard, SoundSettings, useBrowserState } from './Browser.tsx';
import type { BrowserState, JsonSchema, PluginDeviceInfo, RemoteFound, Status, TapOutcome, UsbSeen } from '../api.ts';
import { FIRST_TAB, LIST_HASH, NETWORK_HASH, actingWidgets, connectionAttention, driverChange, optionDefaults, parseScreensRoute, pickTab, pluginOptionsSet, screenHash, tabParts, tabsFor, touchWith, type Attention, type ScreenTab } from './screens-route.ts';
import { Kioskito } from '../kioskito.tsx';

type ScreenStatus = Status['screens'][number];
type SetScreen = (fn: (x: Screen) => void, key?: string) => void;

/** The tab the view is on, the same for every screen: the address says it; this is the last one, for an address without it. */
const lastTab = signal<ScreenTab>(FIRST_TAB);
/** A screen just added: its name takes the focus once it shows. */
let focusNameOf: string | null = null;
/** On a phone, back from a screen to the list: that screen's row takes the focus. */
let backFrom: string | null = null;
/** Each copy's original (copy id → original id): undoing the copy shows the original again. */
const copiedFrom = new Map<string, string>();
/** What the view last did that a screen reader can't see (a screen moved in the list); a different text each time, so it is read again. */
const said = signal('');
function say(text: string): void {
  said.value = `${text}${said.value.endsWith('\u200b') ? '' : '\u200b'}`;
}
/** The ids the chosen screen's parts use (one screen shows at a time). */
const NAME_ID = 'screen-name';
const TABS_ID = 'screen';

/** One column (the list, then a screen) under this width, as styles.css has it. */
const NARROW = '(max-width: 1020px)';
function useNarrow(): boolean {
  const [narrow, setNarrow] = useState(() => matchMedia(NARROW).matches);
  useEffect(() => {
    const m = matchMedia(NARROW);
    const on = () => setNarrow(m.matches);
    on();
    m.addEventListener('change', on);
    return () => m.removeEventListener('change', on);
  }, []);
  return narrow;
}

/** Makes `id` the chosen screen, the editor's too (its first page, nothing selected). */
function choose(id: string): void {
  if (screenId.value === id) return;
  screenId.value = id;
  pageId.value = config.value?.screens.find((x) => x.id === id)?.pages[0]?.id ?? null;
  selectedTile.value = null;
}

/**
 * Shows screen `id` on `tab`. `replace`: in the same history entry (moving between tabs, so Back
 * leaves the screen instead of going through its tabs); `focusName`: its name takes the focus.
 */
export function openScreen(id: string, tab: ScreenTab, o: { replace?: boolean; focusName?: boolean } = {}): void {
  if (o.focusName) focusNameOf = id;
  lastTab.value = tab;
  choose(id);
  const hash = screenHash(id, tab);
  if (!o.replace) {
    location.hash = hash;
    return;
  }
  history.replaceState(history.state, '', hash);
  route.value = hash.replace(/^#\/?/, '');
}

export function Screens() {
  const cfg = config.value!;
  const narrow = useNarrow();
  // The network screens' state, for their row in the list and their settings (not in the demo: no server).
  const [netSt] = KIOSKO_DEMO ? [null] : useBrowserState(3000);
  const r = parseScreensRoute(route.value);
  const routed = r.kind === 'screen' ? cfg.screens.find((s) => s.id === r.id) : undefined;
  const network = r.kind === 'network' && !KIOSKO_DEMO;
  // The screen shown: the address's, else the one the editor has.
  const shown = network ? null : (routed ?? screen.value);
  // On a phone, the list alone, until a screen is chosen.
  const listOnly = narrow && !network && !routed;
  const tab = shown ? pickTab(r.kind === 'screen' && r.tab ? r.tab : lastTab.value, tabsFor(shown.device.driver)) : FIRST_TAB;
  useEffect(() => {
    if (routed) choose(routed.id);
    if (r.kind === 'screen' && r.tab) lastTab.value = r.tab;
  }, [route.value, routed?.id]);
  // The address's screen is gone (an undo took it away): the address follows what the view shows
  // instead, the original of a copy when there is one. Not while the address is already changing
  // (deleting a screen goes to the list).
  useEffect(() => {
    if (r.kind !== 'screen' || routed) return;
    const now = parseScreensRoute(location.hash.replace(/^#\/?/, ''));
    if (now.kind !== 'screen' || now.id !== r.id) return;
    const back = copiedFrom.get(r.id);
    const to = back && cfg.screens.some((s) => s.id === back) ? back : narrow ? null : shown?.id;
    if (to) openScreen(to, tab, { replace: true });
    else {
      history.replaceState(history.state, '', LIST_HASH);
      route.value = LIST_HASH.replace(/^#\/?/, '');
    }
  }, [route.value, routed?.id]);
  const add = (preset?: { width: number; height: number; name: string; device?: DeviceConfig; rotate?: number }) => {
    const s = newScreen(preset?.name ?? 'Panel', preset?.width ?? 1920, preset?.height ?? 462, preset?.device);
    // Its first page, named as the editor names a new one (newScreen's is English).
    s.pages[0]!.name = `${tr('inspector.page')} 1`;
    // The angle the panel's firmware asks for: at it, the panel is upright and the picture is the size it reports.
    if (preset?.rotate === 90 || preset?.rotate === 180 || preset?.rotate === 270) s.rotate = preset.rotate;
    edit((d) => d.screens.push(s));
    openScreen(s.id, FIRST_TAB, { focusName: true });
  };
  // Undo and redo. A step can take the focused part away (a new screen, a row moved): the focus goes
  // to the same screen's row if it is still there, else to the chosen screen's.
  useUndoKeys((was) => {
    const id = was?.closest?.('[data-id]')?.getAttribute('data-id');
    const list = document.querySelector('.screen-list');
    return (id ? list?.querySelector<HTMLElement>(`.screen-item[data-id="${CSS.escape(id)}"]`) : null) ?? list?.querySelector<HTMLElement>('.screen-item[aria-current="page"]') ?? list?.querySelector<HTMLElement>('.screen-item') ?? document.getElementById(`${NAME_ID}-h`);
  });
  return (
    <div class={`page-view screens-view ${narrow && !listOnly ? 'drilled' : ''}`}>
      <header class="view-head">
        <div>
          <h1>{tr('screens.title')}</h1>
          <p class="muted">{tr('screens.subtitle')}</p>
        </div>
        <div class="row">
          <ImportLayout />
          <AddScreen onAdd={add} />
        </div>
      </header>
      {cfg.screens.every((s) => s.device.driver === 'virtual') && (
        <div class="banner connect-banner">
          <Icon name="usb" size={16} />
          <span>{tr('wiz.connectBanner')}</span>
          <button class="ks-button small" onClick={() => openWizard('panel')}>
            <Icon name="radar" size={14} /> {tr('wiz.connectPanel')}
          </button>
        </div>
      )}
      <div class="screens-md">
        {(!narrow || listOnly) && <ScreenList screens={cfg.screens} current={listOnly ? null : network ? 'network' : (shown?.id ?? null)} tab={tab} netSt={netSt} />}
        {!listOnly && (network ? <NetworkDetail st={netSt} narrow={narrow} /> : shown ? <ScreenDetail key={shown.id} s={shown} tab={tab} narrow={narrow} /> : <NoScreens />)}
      </div>
      <p class="sr-only" role="status">
        {said.value}
      </p>
    </div>
  );
}

/**
 * Screen `id` to position `to` of the list (an edit: undone like any other), said for screen readers;
 * `focus`: its row takes the focus again (the row was moved in the page, which drops it).
 */
function moveTo(id: string, to: number, o: { focus?: boolean } = {}): void {
  const list = config.value?.screens ?? [];
  const next = moveScreen(list, id, to);
  if (!next) return;
  edit((d) => {
    const moved = moveScreen(d.screens, id, to);
    if (moved) d.screens = moved;
  });
  const at = next.findIndex((x) => x.id === id);
  say(t('screens.movedTo', { name: next[at]!.name, pos: String(at + 1), n: String(next.length) }));
  if (o.focus) requestAnimationFrame(() => document.querySelector<HTMLElement>(`.screen-list .screen-item[data-id="${CSS.escape(id)}"]`)?.focus());
}

/** A row being dragged by its grip: from where to where so far, and how far the pointer went. */
type Drag = { id: string; from: number; to: number; dy: number; step: number };

/**
 * The screens, one row each (its picture, its name, its state in words), and the network screens.
 * A row is put elsewhere by dragging its grip (mouse, finger or pen) or with Alt + ↑ ↓ on it; the
 * screen's "More" menu has the same without dragging.
 */
function ScreenList({ screens, current, tab, netSt }: { screens: Screen[]; current: string | null; tab: ScreenTab; netSt: BrowserState | null }) {
  const nav = useRef<HTMLElement>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  useEffect(() => {
    if (!backFrom) return;
    nav.current?.querySelector<HTMLElement>(`[data-id="${CSS.escape(backFrom)}"]`)?.focus();
    backFrom = null;
  }, []);
  const net = config.value?.networkScreens;
  const hint = useId();
  const grab = (e: PointerEvent, id: string) => {
    if (e.button !== 0 || !nav.current) return;
    const grip = e.currentTarget as HTMLElement;
    const rows = [...nav.current.querySelectorAll<HTMLElement>('.screen-row')];
    const from = rows.findIndex((r) => r.dataset.row === id);
    if (from < 0) return;
    e.preventDefault();
    const boxes = rows.map((r) => r.getBoundingClientRect());
    const own = boxes[from]!;
    // A row's height plus the gap to the next: how far the others step aside.
    const step = boxes.length > 1 ? Math.abs(boxes[1]!.top - boxes[0]!.top) : own.height;
    const y0 = e.clientY;
    let at: Drag = { id, from, to: from, dy: 0, step };
    grip.setPointerCapture(e.pointerId);
    // The row goes no higher than the first row and no lower than the last (the list clips what's outside it).
    const minDy = boxes[0]!.top - own.top;
    const maxDy = boxes[boxes.length - 1]!.top - own.top;
    const move = (ev: PointerEvent) => {
      const dy = Math.max(minDy, Math.min(maxDy, ev.clientY - y0));
      const mid = own.top + own.height / 2 + dy;
      // Where it lands: after every other row whose middle it has passed.
      const to = boxes.filter((b, i) => i !== from && b.top + b.height / 2 < mid).length;
      at = { id, from, to, dy, step };
      setDrag(at);
    };
    const end = (keep: boolean) => {
      grip.removeEventListener('pointermove', move);
      grip.removeEventListener('pointerup', up);
      grip.removeEventListener('pointercancel', cancel);
      removeEventListener('keydown', esc, true);
      if (grip.hasPointerCapture(e.pointerId)) grip.releasePointerCapture(e.pointerId);
      setDrag(null);
      if (keep && at.to !== at.from) moveTo(id, at.to);
    };
    const up = () => end(true);
    const cancel = () => end(false);
    // Esc while dragging: back where it was.
    const esc = (ev: KeyboardEvent) => {
      if (ev.key !== 'Escape') return;
      ev.preventDefault();
      ev.stopPropagation();
      end(false);
    };
    grip.addEventListener('pointermove', move);
    grip.addEventListener('pointerup', up);
    grip.addEventListener('pointercancel', cancel);
    addEventListener('keydown', esc, true);
    setDrag(at);
  };
  /** How far row `i` is moved while another is dragged (making room where it would land). */
  const shift = (i: number): number => {
    if (!drag || i === drag.from) return drag?.dy ?? 0;
    if (drag.from < drag.to && i > drag.from && i <= drag.to) return -drag.step;
    if (drag.to < drag.from && i >= drag.to && i < drag.from) return drag.step;
    return 0;
  };
  return (
    <nav ref={nav} class={`screen-list${screens.length > 1 ? ' sortable' : ''}${drag ? ' sorting' : ''}`} aria-label={tr('screens.title')}>
      {screens.map((s, i) => (
        <div key={s.id} class={`screen-row${drag?.id === s.id ? ' dragging' : ''}`} data-row={s.id} style={drag ? { transform: `translateY(${shift(i)}px)` } : undefined}>
          <ScreenItem s={s} on={current === s.id} tab={tab} describedby={screens.length > 1 ? hint : undefined} onKeyDown={(e) => {
            if (!e.altKey || e.ctrlKey || e.metaKey || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return;
            e.preventDefault();
            moveTo(s.id, i + (e.key === 'ArrowUp' ? -1 : 1), { focus: true });
          }} />
          {screens.length > 1 && (
            // The keys (Alt + ↑ ↓ on the row) and the screen's menu do the same: this is for pointers only.
            <button type="button" class="screen-grip" tabIndex={-1} aria-hidden="true" title={tr('screens.dragHint')} onPointerDown={(e) => grab(e, s.id)}>
              <Icon name="grip-vertical" size={14} />
            </button>
          )}
        </div>
      ))}
      {screens.length > 1 && (
        <span id={hint} hidden>
          {tr('screens.reorderHint')}
        </span>
      )}
      {!KIOSKO_DEMO && (
        <>
          {screens.length > 0 && <div class="popover-sep" />}
          <a class="screen-item" data-id="network" href={NETWORK_HASH} aria-current={current === 'network' ? 'page' : undefined}>
            <span class="screen-mini net">
              <Icon name="tablet-smartphone" size={20} />
            </span>
            <span class="screen-item-text">
              <b>{tr('browser.server')}</b>
              <small>
                <span class={`dot ${netSt?.listening ? 'ok' : net?.enabled ? 'bad' : 'off'}`} />
                <span class="ellipsis">{netSt?.listening ? t('browser.listening', { port: String(netSt.port) }) : netSt?.error ? t('browser.serverError', { error: netSt.error }) : tr(net?.enabled ? 'browser.starting' : 'browser.off')}</span>
              </small>
            </span>
          </a>
        </>
      )}
    </nav>
  );
}

/** A screen's state in a few words, with its colour (never the colour alone). */
function stateOf(s: Screen, st: ScreenStatus | undefined): { dot: string; text: string } {
  if (!s.enabled) return { dot: 'off', text: tr('screens.disabled') };
  if (st?.paused) return { dot: 'off', text: tr('screens.paused') };
  if (!st) return { dot: 'off', text: '—' };
  return { dot: st.device.ok ? 'ok' : 'bad', text: deviceText(st.device) };
}

function ScreenItem({ s, on, tab, describedby, onKeyDown }: { s: Screen; on: boolean; tab: ScreenTab; describedby?: string | undefined; onKeyDown?: (e: KeyboardEvent) => void }) {
  const st = status.value?.screens.find((x) => x.id === s.id);
  const state = stateOf(s, st);
  return (
    <a class={`screen-item ${s.enabled ? '' : 'disabled'}`} data-id={s.id} href={screenHash(s.id, pickTab(tab, tabsFor(s.device.driver)))} aria-current={on ? 'page' : undefined} aria-describedby={describedby} draggable={false} onKeyDown={onKeyDown}>
      <MiniThumb s={s} />
      <span class="screen-item-text">
        <b>{s.name}</b>
        <small title={state.text}>
          <span class={`dot ${state.dot}`} />
          <span class="ellipsis">{state.text}</span>
        </small>
      </span>
    </a>
  );
}

/** How often a row's picture follows the panel: a row needs no animation. */
const MINI_EVERY = 4000;

/** A screen's picture in its row: the live one, small, at most every few seconds. */
function MiniThumb({ s }: { s: Screen }) {
  const f = lastFrame.value[s.id];
  const at = f?.at ?? status.value?.screens.find((x) => x.id === s.id)?.lastFrameAt ?? null;
  const [shown, setShown] = useState<{ at: number | null; page: string | null | undefined }>({ at, page: f?.pageId });
  const since = useRef(0);
  useEffect(() => {
    if (at === shown.at) return;
    const timer = setTimeout(() => {
      since.current = Date.now();
      setShown({ at, page: f?.pageId });
    }, Math.max(0, since.current + MINI_EVERY - Date.now()));
    return () => clearTimeout(timer);
  }, [at, shown.at]);
  return (
    <span class="screen-mini">
      <span class="screen-mini-pic" style={{ '--ar': String(s.width / s.height) }}>
        {KIOSKO_DEMO ? <DemoFrame screen={s} pageId={shown.page} at={shown.at} /> : shown.at ? <img src={api.liveFrameUrl(s.id, shown.at)} alt="" /> : null}
      </span>
    </span>
  );
}

/** On a phone: back to the list. */
function BackToList() {
  return (
    <a class="btn ghost small screens-back" href={LIST_HASH}>
      <Icon name="chevron-left" size={15} /> {tr('screens.title')}
    </a>
  );
}

function NoScreens() {
  return (
    <section class="card screen-detail no-screens">
      <Icon name="monitor" size={28} />
      <h2>{tr('stage.noScreen')}</h2>
      <p class="muted">{tr('stage.noScreenHint')}</p>
    </section>
  );
}

function NetworkDetail({ st, narrow }: { st: BrowserState | null; narrow: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!narrow) return;
    box.current?.querySelector<HTMLElement>('.card-title')?.focus({ preventScroll: true });
    box.current?.closest('.page-view')?.scrollTo(0, 0);
    return () => void (matchMedia(NARROW).matches && (backFrom = 'network'));
  }, []);
  return (
    <div ref={box} class="screen-detail-wrap">
      {narrow && <BackToList />}
      <NetworkScreensCard st={st} />
    </div>
  );
}

const TAB_LABEL: Record<ScreenTab, () => string> = {
  connection: () => tr('screens.tabConnection'),
  picture: () => tr('screens.tabPicture'),
  alerts: () => tr('screens.tabAlerts'),
  touch: () => tr('screens.tabTouch'),
  interludes: () => tr('screens.interludes'),
  advanced: () => tr('inspector.advanced'),
};

/** The chosen screen: its head, its summary (with what asks for something), its tabs and, last, deleting it. */
function ScreenDetail({ s, tab, narrow }: { s: Screen; tab: ScreenTab; narrow: boolean }) {
  const st = status.value?.screens.find((x) => x.id === s.id);
  const set: SetScreen = (fn, key) => edit((d) => {
    const x = draftScreen(d, s.id);
    if (x) fn(x);
  }, key);
  const setDevice = (dev: DeviceConfig) => set((x) => (x.device = dev));
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (focusNameOf === s.id) {
      focusNameOf = null;
      const name = document.getElementById(NAME_ID) as HTMLInputElement | null;
      name?.focus();
      name?.select();
    } else if (narrow) {
      // The list it came from is gone: the screen's heading takes the focus, at the top.
      heading.current?.focus({ preventScroll: true });
      heading.current?.closest('.page-view')?.scrollTo(0, 0);
    }
    return () => void (matchMedia(NARROW).matches && (backFrom = s.id));
  }, []);
  const detected = st?.device.detected;
  const wanted = detected ? detectedPicture(detected, s.rotate) : null;
  const attention = connectionAttention(s, st, wanted);
  const parts = tabParts(s.device.driver);
  const on = s.interludes.filter((i) => i.enabled).length;
  const select = (to: ScreenTab) => openScreen(s.id, to, { replace: true });
  const panels: Record<ScreenTab, () => ComponentChildren> = {
    connection: () => <ConnectionTab s={s} st={st} set={set} setDevice={setDevice} />,
    picture: () => <PictureTab s={s} st={st} set={set} setDevice={setDevice} backlight={parts.picture.includes('backlight')} />,
    alerts: () => (
      <div class="tab-groups">
        <section class="tab-group">
          <h3>
            <Icon name="siren" size={15} /> {tr('screens.alerts')}
          </h3>
          <AlertSettings s={s} set={set} />
        </section>
        {parts.alerts.includes('sound') && s.device.driver === 'browser' && (
          <section class="tab-group">
            <h3>
              <Icon name="volume-2" size={15} /> {tr('screens.groupSound')}
            </h3>
            <SoundSettings s={s} link={st?.device.browser} set={set} />
          </section>
        )}
      </div>
    ),
    touch: () => <TouchTab s={s} st={st} set={set} />,
    interludes: () => <InterludesTab s={s} set={set} />,
    advanced: () => <AdvancedTab s={s} st={st} set={set} />,
  };
  const tabs: TabItem<ScreenTab>[] = tabsFor(s.device.driver).map((id) => ({
    id,
    label: TAB_LABEL[id](),
    badge:
      id === 'connection' && attention.length ? { text: '!', label: labelled(tr('screens.attention'), listOf(attention.map((a) => attentionText(a, s, st, wanted)))), warn: true }
      : id === 'interludes' && on > 0 ? { text: String(on), label: count('screens.interludesOn', on) }
      : null,
    panel: panels[id](),
  }));
  return (
    <section class="card screen-detail" aria-labelledby={`${NAME_ID}-h`}>
      {narrow && (
        // On a phone the way back and the screen's actions share a line, so the tabs show on entering.
        <div class="screen-topline">
          <BackToList />
          <ScreenActions s={s} compact />
        </div>
      )}
      <h2 ref={heading} id={`${NAME_ID}-h`} class="sr-only" tabIndex={-1}>
        {s.name}
      </h2>
      <ScreenHead s={s} st={st} set={set} narrow={narrow} />
      <ScreenSummary s={s} st={st} wanted={wanted} set={set} select={select} />
      <Tabs idPrefix={TABS_ID} label={t('screens.settingsOf', { name: s.name })} tabs={tabs} active={tab} onSelect={select} />
      <div class="card-foot">
        <button class="btn ghost small danger" onClick={() => {
          if (!confirm(count('screens.deleteConfirm', s.pages.length, { name: s.name }))) return;
          edit((d) => (d.screens = d.screens.filter((x) => x.id !== s.id)));
          if (screenId.value === s.id) screenId.value = null;
          location.hash = LIST_HASH;
        }}>
          <Icon name="trash-2" size={14} /> {tr('screens.delete')}…
        </button>
      </div>
    </section>
  );
}

/** What the Connection tab's badge says, in words. */
function attentionText(a: Attention, s: Screen, st: ScreenStatus | undefined, wanted: { width: number; height: number } | null): string {
  if (a === 'notPaired') return tr('screens.sumNotPaired');
  if (a === 'device') return st ? deviceText(st.device) : '';
  if (a === 'firmware') return t('remote.firmwareOffer', { v: st?.device.remote?.firmwareOffer ?? '' });
  if (a === 'networkOff') return tr('device.browserServerOff');
  return `${tr('screens.detected')}: ${wanted?.width}×${wanted?.height}`;
}

/**
 * Name, state, the editor, export, on/off. On a phone (`narrow`) the editor and export go up beside
 * the way back (ScreenDetail) and on/off beside the name: two lines fewer before the tabs.
 */
function ScreenHead({ s, st, set, narrow }: { s: Screen; st: ScreenStatus | undefined; set: SetScreen; narrow: boolean }) {
  const state = stateOf(s, st);
  const onOff = (
    <span class="switch-label">
      <Toggle id={`${NAME_ID}-on`} checked={s.enabled} onChange={(v) => set((x) => (x.enabled = v))} />
      <label for={`${NAME_ID}-on`}>{tr('screens.enabled')}</label>
    </span>
  );
  const pill = (
    <span class={`status-pill ${st?.paused || !s.enabled ? 'paused' : st?.device.ok ? 'ok' : 'bad'}`} title={st?.paused ? (st.presence?.why ?? state.text) : state.text}>
      <span class="dot" /> {state.text}
    </span>
  );
  return (
    <div class="card-head screen-head">
      <PanelGlyph w={s.width} h={s.height} />
      <input id={NAME_ID} class="title-input" value={s.name} {...typed((text) => set((x) => (x.name = text), `sname-${s.id}`))} aria-label={tr('screens.name')} />
      {narrow ? (
        <>
          {onOff}
          <div class="screen-head-status">{pill}</div>
        </>
      ) : (
        <>
          {pill}
          <div class="screen-head-actions">
            <ScreenActions s={s} />
            {onOff}
          </div>
        </>
      )}
    </div>
  );
}

/**
 * A copy of `s` right after it, chosen, with its name to type over. It is virtual (screens-edit.ts says
 * why): when `s` had a connection, the message says the copy has none yet and the panel stays with `s`.
 */
function duplicate(s: Screen): void {
  const names = (config.value?.screens ?? []).map((x) => x.name);
  const name = copyName(s.name, names, (base, n) => (n === 1 ? t('screens.copyName', { name: base }) : t('screens.copyNameN', { name: base, n: String(n) })));
  const { screen: copy, connection } = duplicateScreen(s, name, newId);
  edit((d) => {
    const at = d.screens.findIndex((x) => x.id === s.id);
    d.screens.splice(at < 0 ? d.screens.length : at + 1, 0, copy);
  });
  copiedFrom.set(copy.id, s.id);
  openScreen(copy.id, FIRST_TAB, { focusName: true });
  if (connection) notify(t('screens.duplicatedVirtual', { name, from: s.name }), 'warn');
  else notify(t('screens.duplicated', { name }), 'ok');
}

/**
 * To the editor with this screen, exporting its layout, and a menu with the rest: a copy of it, and a
 * place higher or lower in the list (what dragging its row does, without dragging). `compact`: export
 * and the menu as icons (their names still read out).
 */
function ScreenActions({ s, compact = false }: { s: Screen; compact?: boolean }) {
  const exportLabel = compact ? <span class="sr-only">{tr('screens.export')}</span> : tr('screens.export');
  const exportClass = `btn ghost small${compact ? ' icon-only' : ''}`;
  const list = config.value?.screens ?? [];
  const at = list.findIndex((x) => x.id === s.id);
  const more = [
    ...(at > 0 ? [{ id: 'up', label: tr('screens.moveUp'), icon: 'arrow-up' }] : []),
    ...(at >= 0 && at < list.length - 1 ? [{ id: 'down', label: tr('screens.moveDown'), icon: 'arrow-down' }] : []),
    { id: 'duplicate', label: tr('screens.duplicate'), icon: 'copy-plus' },
  ];
  return (
    <span class="screen-actions">
      <button class="btn ghost small" onClick={() => {
        choose(s.id);
        go('editor');
      }}>
        <Icon name="pencil-ruler" size={14} /> {tr('nav.editor')}
      </button>
      {KIOSKO_DEMO ? (
        <button class={exportClass} title={compact ? tr('screens.export') : undefined} onClick={() => exportScreen(s.id)}>
          <Icon name="download" size={14} /> {exportLabel}
        </button>
      ) : <a class={exportClass} title={compact ? tr('screens.export') : undefined} href={withMedia(`/api/screens/export?id=${encodeURIComponent(s.id)}`)} download>
        <Icon name="download" size={14} /> {exportLabel}
      </a>}
      <MenuButton label={tr('screens.moreActions')} icon="ellipsis" items={more} onPick={(what) => {
        if (what === 'duplicate') duplicate(s);
        else moveTo(s.id, at + (what === 'up' ? -1 : 1));
      }} />
    </span>
  );
}

/** A screen's connection, in a few words: its kind and what tells this one apart. */
function connectionText(s: Screen, st: ScreenStatus | undefined): string {
  const dev = s.device;
  const plugin = dev.driver.includes('/') ? (app.value?.catalog ?? []).flatMap((p) => p.devices ?? []).find((d) => d.type === dev.driver) : undefined;
  const kind = dev.driver.includes('/') ? (plugin?.name ?? dev.driver) : tr(`driver.${dev.driver as 'usb'}`);
  const more =
    dev.driver === 'usb' ? [dev.serial]
    : dev.driver === 'trcc' ? [dev.url]
    : dev.driver === 'file' ? [dev.dir]
    : dev.driver === 'remote' ? [st?.device.remote?.id || dev.id || dev.uid, tr(dev.key ? 'screens.sumPaired' : 'screens.sumNotPaired')]
    : dev.driver === 'browser' ? [dev.id || dev.uid, tr(dev.key ? 'screens.sumPaired' : 'screens.sumNotPaired')]
    : [];
  return [kind, ...more].filter(Boolean).join(' · ');
}

/** Size, orientation and, for a remote screen, its backlight. */
function pictureText(s: Screen, st: ScreenStatus | undefined): string {
  const out = [`${s.width}×${s.height}`, tr(isPortrait(s) ? 'screens.portrait' : 'screens.landscape')];
  if (s.rotate) out.push(`${s.rotate}°`);
  if (s.device.driver === 'remote') {
    const b = s.device.brightness ?? st?.device.remote?.bright;
    if (typeof b === 'number') out.push(labelled(tr('remote.brightness'), t('remote.brightnessValue', { v: b })));
    if (s.device.night) out.push(`${tr('remote.night')} ${s.device.night.start}–${s.device.night.end}`);
  }
  return out.join(' · ');
}

function themeText(s: Screen): string {
  const name = s.theme ? ((app.value?.themes ?? []).find((x) => x.id === s.theme)?.name ?? s.theme) : tr('screens.themeAuto');
  return s.themeSchedule?.length ? `${name} · ${tr('screens.sumSchedule')}` : name;
}

function alertsText(s: Screen): string {
  const a = screenAlerts(s);
  if (a.minLevel === 'off') return tr('level.off');
  const from = t('screens.sumFrom', { level: tr(`level.${a.minLevel}`) });
  return a.quiet ? `${from} · ${t('screens.sumQuiet', { from: a.quiet.start, to: a.quiet.end })}` : from;
}

/** Whether a screen sends taps of its own (a tablet, a touch panel); null when the server doesn't say. */
function hasTouch(st: ScreenStatus | undefined): boolean | null {
  return st?.touch ? st.touch.input.includes('tap') : null;
}

function touchText(s: Screen, st: ScreenStatus | undefined): string {
  const mode = tr(`touch.mode.${screenTouch(s).mode}`);
  return hasTouch(st) === false ? `${mode} · ${tr('screens.sumNoTouch')}` : mode;
}

/**
 * Always in sight, whatever the tab: the picture now, each tab's gist (a link to it), and what asks
 * for something (new firmware, a panel reporting another size, network screens off).
 */
function ScreenSummary({ s, st, wanted, set, select }: { s: Screen; st: ScreenStatus | undefined; wanted: { width: number; height: number } | null; set: SetScreen; select: (t: ScreenTab) => void }) {
  const on = s.interludes.filter((i) => i.enabled).length;
  const to = (tab: ScreenTab) => ({
    href: screenHash(s.id, tab),
    onClick: (e: MouseEvent) => {
      e.preventDefault();
      select(tab);
      document.getElementById(`${TABS_ID}-tab-${tab}`)?.focus();
    },
  });
  const facts: [string, ScreenTab, string][] = [
    [tr('screens.tabConnection'), 'connection', connectionText(s, st)],
    [tr('screens.tabPicture'), 'picture', pictureText(s, st)],
    [tr('screens.theme'), 'picture', themeText(s)],
    [tr('screens.tabAlerts'), 'alerts', alertsText(s)],
    [tr('screens.tabTouch'), 'touch', touchText(s, st)],
    [tr('screens.interludes'), 'interludes', on ? count('screens.interludesOn', on) : tr('screens.noInterludes')],
  ];
  const serverOff = s.device.driver === 'browser' && !!s.device.key && st?.device.browser && !st.device.browser.server;
  return (
    <div class="screen-summary">
      <LiveThumb s={s} />
      <div class="summary-side">
        <dl class="facts">
          {facts.map(([label, tab, text]) => (
            <>
              <dt>{label}</dt>
              <dd>
                <a {...to(tab)}>{text}</a>
              </dd>
            </>
          ))}
        </dl>
        {s.device.driver === 'remote' && <FirmwareOffer s={s} link={st?.device.remote} />}
        {wanted && (wanted.width !== s.width || wanted.height !== s.height) && (
          <button class="btn ghost small warn" onClick={() => set((x) => {
            resizePages(x, wanted.width, wanted.height);
            x.width = wanted.width;
            x.height = wanted.height;
          })}>
            <Icon name="triangle-alert" size={14} /> {tr('screens.detected')}: {wanted.width}×{wanted.height}
          </button>
        )}
        <BurnInNotice s={s} set={set} />
        {serverOff && (
          <p class="small wiz-warn">
            <Icon name="triangle-alert" size={13} />
            <span>
              {tr('device.browserServerOff')}: <a href={NETWORK_HASH}>{tr('browser.server')}</a>
            </span>
          </p>
        )}
      </div>
    </div>
  );
}

/**
 * Burn-in: tile edges that stay in the same place for long (one layout and a
 * small pixel shift). Says so, and offers what takes the risk away: a mirrored
 * page taking turns with this one, or a stronger pixel shift. Kiosko can't
 * tell an OLED from an LCD, so it says what each one risks.
 */
function BurnInNotice({ s, set }: { s: Screen; set: SetScreen }) {
  const risk = burnInRisk(s);
  if (!risk) return null;
  return (
    <div class="burn-in small" role="note">
      <p class="wiz-warn">
        <Icon name="triangle-alert" size={13} />
        <span>{risk.stillMs === null ? tr('burnIn.still') : t('burnIn.stillFor', { time: fmtMs(risk.stillMs) })}</span>
      </p>
      <p class="muted">{tr('burnIn.why')}</p>
      <div class="burn-in-fixes">
        {risk.fixes.includes('mirror') && (
          <button class="btn small" onClick={() => set((x) => fixBurnIn(x, 'mirror'), 'burn-in')}>
            <Icon name="flip-horizontal" size={14} /> {tr('burnIn.mirror')}
          </button>
        )}
        <button class="btn small ghost" onClick={() => set((x) => fixBurnIn(x, 'shift'), 'burn-in')}>
          {tr('burnIn.shift')}
        </button>
      </div>
    </div>
  );
}

/** The models to add a screen for, the panels found on the machine and the network, and pairing a browser; Esc or a click elsewhere closes it. */
function AddScreen({ onAdd }: { onAdd: (p?: { width: number; height: number; name: string; device?: DeviceConfig; rotate?: number }) => void }) {
  const { open, setOpen, toggle, box, button, onKeyDown, onFocusOut } = usePopover();
  const menu = useId();
  const [found, setFound] = useState<{ key: string; width: number; height: number }[] | null>(null);
  const [usbFound, setUsbFound] = useState<{ serial: string; key: string; width: number; height: number; rotate?: number; location: string; error?: string }[]>([]);
  const [remoteFound, setRemoteFound] = useState<RemoteFound[]>([]);
  const cfg = config.value!;
  // Paired from here: the server made the screen (or keyed an existing one): show it.
  const paired = (id: string) => {
    setOpen(false);
    openScreen(id, FIRST_TAB, { focusName: true });
  };
  return (
    <div ref={box} class="add-screen" onKeyDown={onKeyDown} onFocusOut={onFocusOut}>
      <button ref={button} class="btn primary" aria-expanded={open} aria-controls={open ? menu : undefined} onClick={toggle}>
        <Icon name="plus" size={16} /> {tr('screens.add')}
      </button>
      {open && (
        <div id={menu} class="popover">
          <div class="popover-title">{tr('screens.model')}</div>
          {app.value?.presets.map((p) => (
            <button class="menu-item" onClick={() => {
              onAdd(p);
              setOpen(false);
            }}>
              <PanelGlyph w={p.width} h={p.height} />
              <span>
                {p.name}
                {p.maker && !p.tested && (
                  <em class="pill" title={tr('screens.untestedHint')}>
                    {tr('screens.untested')}
                  </em>
                )}
              </span>
              <small>
                {p.width}×{p.height}
              </small>
            </button>
          ))}
          <div class="popover-sep" />
          {KIOSKO_DEMO ? (
            <>
              <button class="menu-item" disabled title={dt('discover')}>
                <Icon name="radar" size={16} /> <span>{tr('screens.detect')}</span> <small>trcc</small>
              </button>
              <div class="muted small pad">{dt('discover')}</div>
            </>
          ) : <button class="menu-item" onClick={async () => {
            const r = await api.discover();
            setFound(r.trcc);
            setUsbFound(r.usb ?? []);
            setRemoteFound(r.remote ?? []);
          }}>
            <Icon name="radar" size={16} /> <span>{tr('screens.detect')}</span> <small>USB · trcc · Wi-Fi</small>
          </button>}
          {!KIOSKO_DEMO && <AddBrowserItem onPaired={paired} />}
          {found && !found.length && !usbFound.length && !remoteFound.length && (
            <div class="muted small pad">
              {tr('screens.noneDetected')} <a href={remoteGuideUrl()} target="_blank" rel="noreferrer">{tr('remote.guide')}</a>
            </div>
          )}
          {remoteFound.map((f) => (
            <RemoteFoundItem f={f} used={cfg.screens.find((s) => s.device.driver === 'remote' && s.device.uid === f.uid)} onPaired={paired} />
          ))}
          {usbFound.map((f) => (
            <button class="menu-item" title={f.error ?? f.location} onClick={() => {
              onAdd({ width: f.width || 1920, height: f.height || 462, name: f.key, device: { driver: 'usb', ...(f.serial ? { serial: f.serial } : {}) }, ...(f.rotate !== undefined ? { rotate: f.rotate } : {}) });
              setOpen(false);
            }}>
              <Icon name="usb" size={16} /> <span>{f.key}</span>
              <small>{f.width ? `${f.width}×${f.height}` : f.error ? '⚠' : 'USB'}</small>
            </button>
          ))}
          {found?.map((f) => (
            <button class="menu-item" onClick={() => {
              onAdd({ width: f.width, height: f.height, name: f.key });
              setOpen(false);
            }}>
              <Icon name="usb" size={16} /> <span>{f.key}</span>
              <small>
                {f.width}×{f.height}
              </small>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function PanelGlyph({ w, h }: { w: number; h: number }) {
  const s = 26 / Math.max(w, h);
  return (
    <span class="panel-glyph" aria-hidden="true">
      <span style={{ width: Math.max(4, w * s), height: Math.max(4, h * s) }} />
    </span>
  );
}

/** Buttons where one is chosen (orientation, distance…): each says whether it is the one. */
function Choice<T>({ label, value, options, onPick }: { label: string; value: T; options: readonly { v: T; label: ComponentChildren }[]; onPick: (v: T) => void }) {
  const id = useId();
  return (
    <>
      <span class="field-label" id={id}>
        {label}
      </span>
      <div class="segmented" role="group" aria-labelledby={id}>
        {options.map((o) => (
          <button type="button" class={o.v === value ? 'on' : ''} aria-pressed={o.v === value} onClick={() => o.v !== value && onPick(o.v)}>
            {o.label}
          </button>
        ))}
      </div>
    </>
  );
}

/** A switch with its words beside it, which name it (and, clicked, switch it too). */
function SwitchRow({ checked, onChange, label, children }: { checked: boolean; onChange: (v: boolean) => void; label: string; children?: ComponentChildren }) {
  const id = useId();
  return (
    <div class="field field-row">
      <Toggle id={id} checked={checked} onChange={onChange} />
      <label for={id}>{label}</label>
      {children}
    </div>
  );
}

/** How the picture gets to the panel (its kind of connection and that kind's settings), and its size and orientation. */
function ConnectionTab({ s, st, set, setDevice }: { s: Screen; st: ScreenStatus | undefined; set: SetScreen; setDevice: (d: DeviceConfig) => void }) {
  const id = useId();
  // Sizes here are the panel's own (as presets list them and the panel reports them); the screen keeps its orientation.
  const native = panelSize(s);
  const resize = (width: number, height: number) => set((x) => setPanelSize(x, width, height));
  // Orientation is the picture's (portrait when taller than wide): some panels stand upright at 90°.
  const portrait = isPortrait(s);
  const dev = s.device;
  // Kinds of screen the plugins bring (`plugin/device`): offered when there is any, or this screen uses one.
  const pluginDevices = (app.value?.catalog ?? []).flatMap((p) => (p.enabled ? (p.devices ?? []) : []));
  const fromPlugin = dev.driver.includes('/');
  const pluginDev = fromPlugin ? pluginDevices.find((d) => d.type === dev.driver) : undefined;
  /**
   * To another kind of connection (a plugin's device too): asked first when it loses a pairing, how a
   * panel is known to be there, or what was set for a plugin's device. False: it stays as it was.
   */
  const change = (to: DeviceConfig): boolean => {
    const defaults = optionDefaults(pluginDev?.options);
    const c = driverChange(dev, to.driver, defaults);
    if (c === 'same') return false;
    const device = dev.driver === 'remote' || dev.driver === 'browser' ? dev.id || dev.uid : '';
    if (c === 'pairing' && !confirm(t('screens.changePairing', { screen: s.name, device }))) return false;
    if (c === 'presence' && !confirm(t('screens.changePresence', { screen: s.name }))) return false;
    if (c === 'options') {
      const fields = pluginOptionsSet(dev, defaults).map((k) => loc(pluginDev?.options?.properties?.[k]?.['x-ui']?.label) || humanize(k));
      if (!confirm(t('screens.changeOptions', { screen: s.name, device: pluginDev?.name ?? dev.driver, options: listOf(fields) }))) return false;
    }
    setDevice(to);
    return true;
  };
  const kinds = dev.driver === 'remote' || dev.driver === 'browser' ? (['virtual', 'usb', 'trcc', 'file', dev.driver] as const) : (['virtual', 'usb', 'trcc', 'file'] as const);
  return (
    <div class="tab-groups">
      <section class="tab-group" aria-labelledby={`${id}-link`}>
        <h3 id={`${id}-link`}>{tr('screens.groupLink')}</h3>
        <span class="field-label" id={`${id}-drv`}>
          {tr('screens.driver')}
        </span>
        <div class="segmented" role="group" aria-labelledby={`${id}-drv`}>
          {kinds.map((d) => d === 'remote' || d === 'browser' ? (
            // Remote and browser screens come from pairing (Add screen): shown, not chosen here.
            <button type="button" class="on" aria-pressed="true">
              <Icon name={d === 'remote' ? 'wifi' : 'tablet-smartphone'} size={13} /> {tr(`driver.${d}`)}
            </button>
          ) : (
            <button type="button" class={dev.driver === d ? 'on' : ''} aria-pressed={dev.driver === d} onClick={() => change(d === 'trcc' ? { driver: 'trcc', url: 'http://127.0.0.1:8099' } : d === 'usb' ? { driver: 'usb' } : d === 'file' ? { driver: 'file', dir: '~/.config/kiosko/frames/' + s.id } : { driver: 'virtual' })}>
              <Icon name={d === 'virtual' ? 'monitor' : d === 'trcc' ? 'usb' : 'file-image'} size={13} /> {tr(`driver.${d}`)}
            </button>
          ))}
          {(pluginDevices.length > 0 || fromPlugin) && (
            // Already one: which one is chosen below.
            <button type="button" class={fromPlugin ? 'on' : ''} aria-pressed={fromPlugin} onClick={() => !fromPlugin && pluginDevices[0] && change(pluginDeviceConfig(pluginDevices[0]))}>
              <Icon name="puzzle" size={13} /> {tr('screens.pluginDevice')}
            </button>
          )}
        </div>
        {fromPlugin && <PluginDeviceSettings dev={dev as Record<string, unknown> & { driver: string }} info={pluginDev} all={pluginDevices} setDevice={setDevice} change={change} />}
        {dev.driver === 'trcc' && (
          <div class="sub-form">
            <label class="field-label" for={`${id}-url`}>{tr('screens.trccUrl')}</label>
            <input id={`${id}-url`} class="input mono" value={dev.url} onInput={(e) => setDevice({ ...dev, url: (e.target as HTMLInputElement).value })} />
            <label class="field-label" for={`${id}-token`}>{tr('screens.tokenFile')}</label>
            <input id={`${id}-token`} class="input mono" value={dev.tokenFile ?? ''} placeholder="~/.aimonitor/trcc-token" onInput={(e) => setDevice({ ...dev, tokenFile: (e.target as HTMLInputElement).value || undefined })} />
            <label class="field-label" for={`${id}-serial`}>{tr('screens.serial')}</label>
            <input id={`${id}-serial`} class="input mono" value={dev.serial ?? ''} onInput={(e) => setDevice({ ...dev, serial: (e.target as HTMLInputElement).value || undefined })} />
          </div>
        )}
        {dev.driver === 'usb' && (
          <div class="sub-form">
            <label class="field-label" for={`${id}-serial`}>{tr('screens.serial')}</label>
            <input id={`${id}-serial`} class="input mono" value={dev.serial ?? ''} onInput={(e) => setDevice({ ...dev, serial: (e.target as HTMLInputElement).value || undefined })} />
            <Help text={tr('screens.usbHelp')} />
          </div>
        )}
        {dev.driver === 'remote' && <RemoteSettings s={s} link={st?.device.remote} setDevice={setDevice} />}
        {dev.driver === 'browser' && <BrowserSettings s={s} link={st?.device.browser} setDevice={setDevice} />}
        {dev.driver === 'file' && (
          <div class="sub-form">
            <label class="field-label" for={`${id}-dir`}>{tr('screens.dir')}</label>
            <input id={`${id}-dir`} class="input mono" value={dev.dir} onInput={(e) => setDevice({ ...dev, dir: (e.target as HTMLInputElement).value })} />
            <FilePresence s={s} dev={dev} setDevice={setDevice} />
          </div>
        )}
      </section>
      <section class="tab-group" aria-labelledby={`${id}-size`}>
        <h3 id={`${id}-size`}>{tr('screens.groupSize')}</h3>
        <label class="field-label" for={`${id}-model`}>{tr('screens.resolution')}</label>
        <div class="row">
          <select id={`${id}-model`} class="input" value={app.value?.presets.find((p) => p.width === native.width && p.height === native.height)?.id ?? ''} onChange={(e) => {
            const p = app.value?.presets.find((x) => x.id === (e.target as HTMLSelectElement).value);
            if (p) resize(p.width, p.height);
          }}>
            <option value="">—</option>
            {app.value?.presets.map((p) => (
              <option value={p.id}>{p.name}</option>
            ))}
          </select>
          <input class="input num" type="number" value={native.width} onChange={(e) => resize(Number((e.target as HTMLInputElement).value) || native.width, native.height)} aria-label={tr('screens.width')} />
          <span class="muted" aria-hidden="true">×</span>
          <input class="input num" type="number" value={native.height} onChange={(e) => resize(native.width, Number((e.target as HTMLInputElement).value) || native.height)} aria-label={tr('screens.height')} />
        </div>
        <Choice
          label={tr('screens.orientation')}
          value={portrait}
          onPick={() => set((x) => turnScreen(x, 90))}
          options={[
            { v: false, label: <><Icon name="rectangle-horizontal" size={14} /> {tr('screens.landscape')}</> },
            { v: true, label: <><Icon name="rectangle-vertical" size={14} /> {tr('screens.portrait')}</> },
          ]}
        />
        <div class="row">
          <button class="btn ghost small" onClick={() => set((x) => turnScreen(x, 180))}>
            <Icon name="refresh-cw" size={14} /> {tr('screens.flip')}
          </button>
          <span class="muted small">{labelled(tr('screens.angle'), `${s.rotate}°`)}</span>
        </div>
        <Help text={portrait ? tr('screens.portraitHelp').replace('{w}', String(s.width)).replace('{h}', String(s.height)) : tr('screens.flippedHelp')} />
        {!(app.value?.presets ?? []).some((p) => (p.width === s.width && p.height === s.height) || (p.width === s.height && p.height === s.width)) && (
          <>
            <label class="field-label" for={`${id}-diag`}>{tr('screens.diagonal')}</label>
            <input id={`${id}-diag`} class="input num" type="number" min={0.5} max={60} step={0.01} value={s.diagonalIn ?? ''} onInput={(e) => set((x) => {
              const v = Number((e.target as HTMLInputElement).value);
              if (v > 0) x.diagonalIn = v;
              else delete x.diagonalIn;
            }, 'diagonal')} />
            <Help text={tr('screens.diagonalHint')} />
          </>
        )}
      </section>
    </div>
  );
}

/** How it looks (theme, its schedule, dithering), how it reads, and the panel's care (backlight, burn-in, rest). */
function PictureTab({ s, st, set, setDevice, backlight }: { s: Screen; st: ScreenStatus | undefined; set: SetScreen; setDevice: (d: DeviceConfig) => void; backlight: boolean }) {
  const id = useId();
  const dev = s.device;
  const pluginDev = dev.driver.includes('/') ? (app.value?.catalog ?? []).flatMap((p) => (p.enabled ? (p.devices ?? []) : [])).find((d) => d.type === dev.driver) : undefined;
  const fewColours = !!pluginDev?.capabilities?.color && pluginDev.capabilities.color.kind !== 'rgb';
  return (
    <div class="tab-groups">
      <section class="tab-group" aria-labelledby={`${id}-look`}>
        <h3 id={`${id}-look`}>{tr('screens.groupLook')}</h3>
        <label class="field-label" for={`${id}-theme`}>{tr('screens.theme')}</label>
        <select id={`${id}-theme`} class="input" value={s.theme ?? ''} onChange={(e) => set((x) => {
          const v = (e.target as HTMLSelectElement).value;
          if (v) x.theme = v;
          else delete x.theme;
        })}>
          <option value="">{tr('screens.themeAuto')}</option>
          {(app.value?.themes ?? []).map((th) => <option value={th.id}>{th.name}</option>)}
        </select>
        <Help text={tr('screens.themeAutoHelp')} />
        <ThemeSchedule
          value={s.themeSchedule}
          set={(fn, key) => set((x) => {
            const v = fn(x.themeSchedule);
            if (v) x.themeSchedule = v;
            else delete x.themeSchedule;
          }, key)}
          cfg={config.value!}
          screen={s}
          limited={fewColours}
          themes={app.value?.themes ?? []}
          editKey={`ts-${s.id}`}
        />
        {fewColours && (
          <>
            <label class="field-label" for={`${id}-dither`}>{tr('screens.dither')}</label>
            <select id={`${id}-dither`} class="input" value={s.dither ?? ''} onChange={(e) => set((x) => {
              const v = (e.target as HTMLSelectElement).value as NonNullable<Screen['dither']> | '';
              if (v) x.dither = v;
              else delete x.dither;
            })}>
              {(['', 'ordered', 'floyd-steinberg', 'atkinson', 'none'] as const).map((d) => <option value={d}>{tr(`dither.${d || 'auto'}`)}</option>)}
            </select>
          </>
        )}
      </section>
      <section class="tab-group" aria-labelledby={`${id}-read`}>
        <h3 id={`${id}-read`}>{tr('screens.groupReading')}</h3>
        <Choice
          label={tr('screens.reading')}
          value={s.readingDistance ?? 'normal'}
          onPick={(d) => set((x) => (d === 'normal' ? delete x.readingDistance : (x.readingDistance = d)), 'reading')}
          options={(['near', 'normal', 'far'] as const).map((d) => ({ v: d, label: tr(`reading.${d}`) }))}
        />
        <Help text={tr('screens.readingHint')} />
        <label class="field-label" for={`${id}-scale`}>{tr('screens.textScale')}</label>
        <div class="slider-row">
          <input id={`${id}-scale`} type="range" min={TEXT_SCALE.min} max={TEXT_SCALE.max} step={TEXT_SCALE.step} value={s.textScale ?? 1} aria-valuetext={`${(s.textScale ?? 1).toFixed(2)}×`} onInput={(e) => set((x) => {
            const v = Number((e.target as HTMLInputElement).value);
            if (Math.abs(v - 1) < 0.001) delete x.textScale;
            else x.textScale = v;
          }, 'text-scale')} />
          <span class="slider-value">{(s.textScale ?? 1).toFixed(2)}×</span>
        </div>
        <Help text={tr('screens.textScaleHint')} />
      </section>
      {backlight && dev.driver === 'remote' && (
        <section class="tab-group" aria-labelledby={`${id}-light`}>
          <h3 id={`${id}-light`}>{tr('screens.groupBacklight')}</h3>
          <RemoteBacklight s={s} link={st?.device.remote} setDevice={setDevice} />
        </section>
      )}
      <section class="tab-group" aria-labelledby={`${id}-care`}>
        <h3 id={`${id}-care`}>{tr('screens.groupCare')}</h3>
        <SwitchRow checked={s.pixelShift.enabled} onChange={(v) => set((x) => (x.pixelShift.enabled = v))} label={tr('screens.pixelShift')} />
        <SwitchRow checked={s.sleepWhenIdle} onChange={(v) => set((x) => (x.sleepWhenIdle = v))} label={tr('screens.sleep')} />
        <BurnInNotice s={s} set={set} />
      </section>
    </div>
  );
}

/**
 * What a tap does on this screen (`touch`): the mode, each with what it lets a tap do, the widgets
 * here whose tap acts (they need "all"), and how long after a change by itself a tap waits
 * (`settleMs`). The rest of `touch` (holdMs, wakeMs, alerts, feedback) is the config file's, and
 * kept as it is.
 */
function TouchTab({ s, st, set }: { s: Screen; st: ScreenStatus | undefined; set: SetScreen }) {
  const id = useId();
  const touch = screenTouch(s);
  const put = (change: Parameters<typeof touchWith>[1], key?: string) => set((x) => {
    const next = touchWith(x.touch, change);
    if (next) x.touch = next;
    else delete x.touch;
  }, key);
  const radios = radioGroup(TOUCH_MODES.map((m) => m === touch.mode));
  const widgets = (app.value?.catalog ?? []).flatMap((p) => (p.enabled ? p.widgets : []));
  const acting = actingWidgets(s, (type) => !!widgets.find((w) => w.type === type)?.tapActs).map((type) => widgets.find((w) => w.type === type)?.name ?? type);
  const settle = touch.settleMs;
  return (
    <div class="tab-groups">
      <section class="tab-group" aria-labelledby={`${id}-mode`}>
        <h3 id={`${id}-mode`}>
          <Icon name="pointer" size={15} /> {tr('screens.touchMode')}
        </h3>
        {hasTouch(st) === false && <Help text={tr('screens.touchNone')} />}
        <div class="touch-modes" role="radiogroup" aria-labelledby={`${id}-mode`} onKeyDown={radios.onKeyDown}>
          {TOUCH_MODES.map((m: TouchMode, i) => (
            <button type="button" role="radio" aria-checked={m === touch.mode} aria-describedby={`${id}-${m}`} tabIndex={radios.tabIndex(i)} class={`menu-item ${m === touch.mode ? 'on' : ''}`} onClick={() => m !== touch.mode && put({ mode: m })}>
              <Icon name={m === touch.mode ? 'circle-dot' : 'circle'} size={16} />
              <span class="tm-text">
                <span>{tr(`touch.mode.${m}`)}</span>
                <small id={`${id}-${m}`}>{tr(`touch.mode.${m}Hint`)}</small>
              </span>
            </button>
          ))}
        </div>
        {acting.length > 0 && (
          <p class={`small touch-acts ${touch.mode === 'all' ? 'muted' : 'wiz-warn'}`}>
            {touch.mode !== 'all' && <Icon name="triangle-alert" size={13} />}
            <span>{t(touch.mode === 'all' ? 'screens.touchActs' : 'screens.touchActsOff', { names: listOf(acting) })}</span>
          </p>
        )}
      </section>
      <section class="tab-group" aria-labelledby={`${id}-settle`}>
        <h3 id={`${id}-settle`}>{tr('screens.groupSettle')}</h3>
        <label class="field-label" for={`${id}-settle-ms`}>{tr('screens.settle')}</label>
        <div class="slider-row">
          <input id={`${id}-settle-ms`} type="range" min={0} max={3000} step={100} value={settle} disabled={touch.mode === 'off'} aria-valuetext={settle ? t('screens.settleValue', { s: (settle / 1000).toFixed(1) }) : tr('screens.settleOff')} onInput={(e) => put({ settleMs: Number((e.target as HTMLInputElement).value) }, 'settle')} />
          <span class="slider-value">{settle ? t('screens.settleValue', { s: (settle / 1000).toFixed(1) }) : tr('screens.settleOff')}</span>
        </div>
        <Help text={tr('screens.settleHint')} />
      </section>
    </div>
  );
}

/** The interludes this screen plays, and adding one (a button and a menu: nothing is added until one is picked). */
function InterludesTab({ s, set }: { s: Screen; set: SetScreen }) {
  const interludes = (app.value?.catalog ?? []).flatMap((p) => (p.enabled ? p.interludes : []));
  const id = useId();
  return (
    <div class="interludes-tab">
      <p class="muted small">{tr('screens.interludesHint')}</p>
      {s.interludes.map((slot) => {
        const def = interludes.find((i) => i.type === slot.type);
        const name = def?.name ?? slot.type;
        const setSlot = (fn: (x: Screen['interludes'][number]) => void, key?: string) => set((x) => {
          const sl = x.interludes.find((y) => y.id === slot.id);
          if (sl) fn(sl);
        }, key);
        const sid = `${id}-${slot.id}`;
        return (
          <div class="interlude-row" role="group" aria-labelledby={`${sid}-name`}>
            <Toggle checked={slot.enabled} onChange={(v) => setSlot((x) => (x.enabled = v))} labelledby={`${sid}-name`} />
            <div class="interlude-name" id={`${sid}-name`}>
              <Icon name={def?.icon ?? 'film'} size={15} /> {name}
            </div>
            <label class="muted small" for={`${sid}-every`}>{tr('screens.every')}</label>
            <DurationInput id={`${sid}-every`} value={slot.everyMs} min={60_000} label={tr('screens.every')} onChange={(v) => setSlot((x) => (x.everyMs = v), `ev-${slot.id}`)} />
            <label class="muted small" for={`${sid}-max`}>{tr('screens.maxSeconds')}</label>
            <input id={`${sid}-max`} class="input num" type="number" min={1} max={600} value={slot.maxSeconds} onChange={(e) => setSlot((x) => (x.maxSeconds = Number((e.target as HTMLInputElement).value) || 30))} />
            {KIOSKO_DEMO ? (
              <button class="btn ghost small" disabled title={dt('interlude')}>
                <Icon name="play" size={14} /> {tr('screens.play')}
              </button>
            ) : <button class="btn ghost small" onClick={() => {
              void api.playInterlude(s.id, slot.id);
              notify(tr('stage.interlude'));
            }}>
              <Icon name="play" size={14} /> {tr('screens.play')}
            </button>}
            <button class="icon-btn danger" aria-label={labelled(tr('common.delete'), name)} title={labelled(tr('common.delete'), name)} onClick={() => set((x) => (x.interludes = x.interludes.filter((y) => y.id !== slot.id)))}>
              <Icon name="trash-2" size={14} />
            </button>
            {def?.options && Object.keys(def.options.properties ?? {}).length > 0 && (
              <div class="interlude-options">
                <SchemaForm schema={def.options} value={slot.options} idPrefix={sid} onChange={(v) => setSlot((x) => (x.options = v), `io-${slot.id}`)} />
              </div>
            )}
          </div>
        );
      })}
      {interludes.length > 0 && (
        <MenuButton
          label={tr('screens.addInterlude')}
          items={interludes.map((i) => ({ id: i.type, label: i.name, icon: i.icon ?? 'film' }))}
          onPick={(type) => set((x) => x.interludes.push({ id: newId('interlude'), type, enabled: true, everyMs: 15 * 60_000, maxSeconds: 30, options: {} }))}
        />
      )}
    </div>
  );
}

/** How frames are made and sent (quality, size, fps, thread), and how it is going now. */
function AdvancedTab({ s, st, set }: { s: Screen; st: ScreenStatus | undefined; set: SetScreen }) {
  const id = useId();
  return (
    <div class="tab-groups">
      <section class="tab-group" aria-labelledby={`${id}-frames`}>
        <h3 id={`${id}-frames`}>{tr('screens.groupFrames')}</h3>
        <label class="field-label" for={`${id}-q`}>{tr('screens.quality')}</label>
        <div class="slider-row">
          <input id={`${id}-q`} type="range" min={0} max={100} value={s.jpegQuality} aria-valuetext={s.jpegQuality ? String(s.jpegQuality) : 'PNG'} onInput={(e) => set((x) => (x.jpegQuality = Number((e.target as HTMLInputElement).value)), 'q')} />
          <span class="slider-value">{s.jpegQuality || 'PNG'}</span>
        </div>
        <label class="field-label" for={`${id}-kb`}>{tr('screens.maxKB')}</label>
        <input id={`${id}-kb`} class="input num" type="number" min={0} step={10} value={Math.round(s.maxBytes / 1000)} onChange={(e) => set((x) => (x.maxBytes = Math.max(0, Math.round(Number((e.target as HTMLInputElement).value) || 0)) * 1000))} />
        <Help text={tr('screens.maxKBHelp')} />
        <label class="field-label" for={`${id}-fps`}>{tr('screens.fps')}</label>
        <div class="slider-row">
          <input id={`${id}-fps`} type="range" min={1} max={30} value={s.maxFps} onInput={(e) => set((x) => (x.maxFps = Number((e.target as HTMLInputElement).value)), 'fps')} />
          <span class="slider-value">{s.maxFps}</span>
        </div>
        <Choice
          label={tr('screens.thread')}
          value={s.thread}
          onPick={(v) => set((x) => (v ? (x.thread = v) : delete x.thread), 'thread')}
          options={[
            { v: undefined, label: tr('screens.threadAuto') },
            { v: 'always' as const, label: tr('screens.threadAlways') },
            { v: 'never' as const, label: tr('screens.threadNever') },
          ]}
        />
        <Help text={tr('screens.threadHint')} />
      </section>
      <section class="tab-group" aria-labelledby={`${id}-live`}>
        <h3 id={`${id}-live`}>{tr('screens.groupLive')}</h3>
        <div class="live-status muted small">
          {st ? (
            <>
              <div>
                {count('screens.frames', st.device.framesSent)}
                {st.lastFrameAt ? ` · ${clock(st.lastFrameAt, { seconds: true })}` : ''}
              </div>
              {st.frames && st.frames.frames > 0 && <div>{t('screens.live', { fps: st.frames.fps, paint: Math.round(st.frames.paintMs), encode: Math.round(st.frames.encodeMs) })}</div>}
              {st.thread && !KIOSKO_DEMO && <div>{threadText(st.thread)}</div>}
            </>
          ) : '—'}
        </div>
      </section>
    </div>
  );
}

/** A screen's alerts: from which level they take it over, its quiet hours, and a test. */
function AlertSettings({ s, set }: { s: Screen; set: SetScreen }) {
  const a = screenAlerts(s);
  const [level, setLevel] = useState<'info' | 'warn' | 'critical'>('critical');
  // Only what differs from the defaults is kept (every level, no quiet hours, info and warn closing at 15 min).
  const put = (fn: (x: ScreenAlerts) => void, key?: string) => set((x) => {
    const next: ScreenAlerts = screenAlerts(x);
    fn(next);
    if (next.closeAfterMs === ALERT_CLOSE_MS) delete next.closeAfterMs;
    if (!next.criticalCloseAfterMs) delete next.criticalCloseAfterMs;
    if (next.minLevel === 'info' && Object.keys(next).length === 1) delete x.alerts;
    else x.alerts = next;
  }, key);
  const quiet = a.quiet ?? { start: '22:00', end: '07:00' };
  return (
    <div class="alert-settings">
      <Help text={tr('screens.alertsHint')} />
      <div class="segmented" role="group" aria-label={tr('screens.alerts')}>
        {ALERT_THRESHOLDS.map((l) => (
          <button type="button" class={`lvl-${l} ${a.minLevel === l ? 'on' : ''}`} aria-pressed={a.minLevel === l} onClick={() => put((x) => (x.minLevel = l))}>
            {tr(`level.${l}`)}
          </button>
        ))}
      </div>
      {a.minLevel === 'off' && <span class="muted small">{tr('screens.alertsOff')}</span>}
      <SwitchRow checked={!!a.quiet} onChange={(v) => put((x) => (v ? (x.quiet = quiet) : delete x.quiet))} label={tr('screens.quiet')}>
        {a.quiet && (
          <>
            <span class="muted small">{tr('screens.quietFrom')}</span>
            <input class="input" type="time" value={quiet.start} aria-label={`${tr('screens.quiet')} · ${tr('screens.quietFrom')}`} onChange={(e) => {
              const v = (e.target as HTMLInputElement).value;
              if (/^\d\d:\d\d$/.test(v) && v !== quiet.end) put((x) => (x.quiet = { ...quiet, start: v }));
            }} />
            <span class="muted small">{tr('screens.quietTo')}</span>
            <input class="input" type="time" value={quiet.end} aria-label={`${tr('screens.quiet')} · ${tr('screens.quietTo')}`} onChange={(e) => {
              const v = (e.target as HTMLInputElement).value;
              if (/^\d\d:\d\d$/.test(v) && v !== quiet.start) put((x) => (x.quiet = { ...quiet, end: v }));
            }} />
          </>
        )}
      </SwitchRow>
      <SwitchRow checked={a.closeAfterMs > 0} onChange={(v) => put((x) => (x.closeAfterMs = v ? ALERT_CLOSE_MS : 0))} label={tr('screens.closeAfter')}>
        {a.closeAfterMs > 0 && <DurationInput value={a.closeAfterMs} min={60_000} label={tr('screens.closeAfter')} onChange={(v) => put((x) => (x.closeAfterMs = v), 'alert-close')} />}
      </SwitchRow>
      <SwitchRow checked={a.criticalCloseAfterMs > 0} onChange={(v) => put((x) => (x.criticalCloseAfterMs = v ? 60 * 60_000 : 0))} label={tr('screens.criticalCloseAfter')}>
        {a.criticalCloseAfterMs > 0 && <DurationInput value={a.criticalCloseAfterMs} min={60_000} label={tr('screens.criticalCloseAfter')} onChange={(v) => put((x) => (x.criticalCloseAfterMs = v), 'alert-close-critical')} />}
      </SwitchRow>
      <Help text={tr('screens.closeAfterHint')} />
      <div class="row">
        <select class="input inline-select" value={level} onChange={(e) => setLevel((e.target as HTMLSelectElement).value as typeof level)} aria-label={tr('screens.testAlert')}>
          {(['info', 'warn', 'critical'] as const).map((l) => (
            <option value={l}>{tr(`level.${l}`)}</option>
          ))}
        </select>
        {KIOSKO_DEMO ? (
          <button class="btn ghost small" disabled title={dt('alert')}>
            <Icon name="siren" size={14} /> {tr('screens.testAlert')}
          </button>
        ) : <button class="btn ghost small test-alert" onClick={async () => {
          try {
            await api.testAlert(s.id, level);
            notify(tr('screens.testAlertSent'), 'ok');
          } catch (err) {
            notify(errorText(err), 'error');
          }
        }}>
          <Icon name="siren" size={14} /> {tr('screens.testAlert')}
        </button>}
      </div>
      <Help text={tr('screens.testAlertHint')} />
    </div>
  );
}

/**
 * What the panel is showing right now, refreshed with every new frame, at most 200 px tall (180 on
 * a phone) so the settings under it stay in view. With "Tap", a click taps the screen there. With
 * no frame (turned off, paused, not painted yet), a line that says so instead of a black box.
 */
function LiveThumb({ s }: { s: Screen }) {
  const f = lastFrame.value[s.id];
  const st = status.value?.screens.find((x) => x.id === s.id);
  const at = f?.at ?? st?.lastFrameAt ?? null;
  const [tapping, setTapping] = useState(false);
  const [mine, setMine] = useState<TapOutcome | null>(null);
  // The last tap, the editor's or a finger's on the screen, for a few seconds.
  const last = [mine, st?.touch?.last ?? null].filter((x): x is TapOutcome => !!x).sort((a, b) => b.at - a.at)[0];
  const shown = last && Date.now() - last.at < 8000 ? last : null;
  const tap = async (e: MouseEvent) => {
    const img = e.currentTarget as HTMLImageElement;
    const r = img.getBoundingClientRect();
    if (!tapping || !at || !r.width || !r.height) return;
    try {
      const o = await api.tap(s.id, ((e.clientX - r.left) / r.width) * (img.naturalWidth || s.width), ((e.clientY - r.top) / r.height) * (img.naturalHeight || s.height), at);
      setMine(o.outcome);
    } catch (err) {
      notify(errorText(err), 'error');
    }
  };
  if (!KIOSKO_DEMO && !at) {
    return (
      <div class="live-none">
        {s.enabled && st?.paused ? <Kioskito mood="sleep" size={40} /> : <Icon name={!s.enabled ? 'power-off' : 'image-off'} size={15} />} {!s.enabled ? tr('screens.disabled') : st?.paused ? tr('screens.paused') : tr('screens.noPicture')}
      </div>
    );
  }
  return (
    <div class={`live-thumb${tapping ? ' tapping' : ''}`} style={{ aspectRatio: `${s.width} / ${s.height}`, '--ar': String(s.width / s.height) }}>
      {KIOSKO_DEMO ? <DemoFrame screen={s} pageId={f?.pageId} at={at} /> : <img src={api.liveFrameUrl(s.id, at!)} alt="" onClick={(e) => void tap(e)} />}
      {!KIOSKO_DEMO && (
        <button class={`btn small live-tap${tapping ? ' on' : ''}`} aria-pressed={tapping} title={tr('tap.toggleHint')} onClick={() => setTapping(!tapping)}>
          <Icon name="pointer" size={13} /> {tr('tap.toggle')}
        </button>
      )}
      {shown && <span class="live-tapped">{tapText(shown, s)}</span>}
      {f?.alert && <span class="live-badge alert"><Icon name="siren" size={13} /> {tr('stage.alert')}</span>}
      {f?.interlude && <span class="live-badge"><Icon name="clapperboard" size={13} /> {tr('stage.interlude')}</span>}
      {f?.sleeping && <span class="live-badge"><Icon name="moon" size={13} /> {tr('stage.sleeping')}</span>}
      {st?.paused && <span class="live-badge"><Icon name="usb" size={13} /> {tr('screens.paused')}</span>}
    </div>
  );
}

/** What a tap did, in a few words: the page or widget it went to by name. */
function tapText(o: TapOutcome, s: Screen): string {
  const page = (id: string | undefined) => s.pages.find((p) => p.id === id)?.name || id || '';
  const widget = (id: string | undefined) => {
    const w = s.pages.flatMap((p) => p.tiles.flatMap((t) => t.widgets)).find((x) => x.id === id);
    return w?.title || w?.type.split('/').pop() || id || '';
  };
  const to = o.result === 'page' ? page(o.to) : widget(o.to);
  if (o.back && (o.result === 'page' || o.result === 'stack')) return t('tap.back', { to });
  if (o.result === 'page') return t('tap.page', { to });
  if (o.result === 'stack') return t('tap.stack', { to });
  // The widget answered: another view, back to its own, fresh data, or simply taken.
  if (o.result === 'widget') return t(o.view === 'set' ? 'tap.widgetView' : o.view === 'cleared' ? 'tap.widgetBack' : o.refresh ? 'tap.widgetRefresh' : 'tap.widget', { to });
  if (o.result === 'alert') return tr(o.confirm ? 'tap.confirm' : 'tap.alert');
  if (o.result === 'wake') return tr('tap.wake');
  if (o.result === 'interlude') return tr('tap.interlude');
  if (o.why === 'settle') return tr('tap.settle');
  if (o.why === 'onePage') return tr('tap.onePage');
  if (o.why === 'off') return tr('tap.off');
  if (o.why === 'failed') return tr('tap.failed');
  if (o.why === 'tapping') return tr('tap.tapping');
  return tr('tap.ignored');
}

type FileDevice = Extract<DeviceConfig, { driver: 'file' }>;

/**
 * A Frame file screen's `presence`: how Kiosko knows its sender's panel is
 * plugged in, so the screen is paused (no CPU) while it isn't. "Detect
 * serials" lists the USB devices with that VID:PID, read only, and fills the
 * serial; the ones other screens already use say so.
 */
function FilePresence({ s, dev, setDevice }: { s: Screen; dev: FileDevice; setDevice: (d: DeviceConfig) => void }) {
  const [found, setFound] = useState<UsbSeen[] | null>(null);
  const [busy, setBusy] = useState(false);
  const id = useId();
  const pr = dev.presence;
  type Presence = NonNullable<FileDevice['presence']>;
  const set = (next: Presence | undefined) => {
    const { presence: _, ...rest } = dev;
    setDevice(next && Object.keys(next).length ? { ...rest, presence: next } : rest);
  };
  /** The presence with one probe set, or taken out (not left as undefined). */
  const withProbe = <K extends keyof Presence>(k: K, v: Presence[K] | undefined): Presence => {
    const { [k]: _, ...rest } = pr ?? {};
    return v === undefined ? rest : { ...rest, [k]: v };
  };
  const usb = pr?.usb;
  const hb = pr?.heartbeat;
  const others = (config.value?.screens ?? []).filter((x) => x.id !== s.id);
  const usedBy = (serial: string) => others.find((x) => x.device.driver === 'file' && x.device.presence?.usb?.serial === serial)?.name;
  const detect = async () => {
    if (!usb) return;
    setBusy(true);
    try {
      const r = await api.usbDevices(usb.vendorId, usb.productId);
      setFound(r.devices);
    } catch (err) {
      notify(errorText(err), 'error');
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <SwitchRow checked={!!pr} onChange={(v) => set(v ? { usb: { vendorId: '0416', productId: '5408' } } : undefined)} label={tr('screens.presence')} />
      {pr && (
        <>
          <Help text={tr('screens.presenceHelp')} />
          <SwitchRow checked={!!usb} onChange={(v) => set(withProbe('usb', v ? { vendorId: '0416', productId: '5408' } : undefined))} label={tr('screens.presenceUsb')} />
          {usb && (
            <>
              <div class="row">
                <input class="input mono num" value={usb.vendorId} aria-label="VID" maxLength={6} onInput={(e) => set({ ...pr, usb: { ...usb, vendorId: (e.target as HTMLInputElement).value.trim() } })} />
                <span class="muted">:</span>
                <input class="input mono num" value={usb.productId} aria-label="PID" maxLength={6} onInput={(e) => set({ ...pr, usb: { ...usb, productId: (e.target as HTMLInputElement).value.trim() } })} />
              </div>
              <label class="field-label" for={`${id}-serial`}>{tr('screens.serial')}</label>
              <div class="row">
                <input id={`${id}-serial`} class="input mono" value={usb.serial ?? ''} onInput={(e) => {
                  const v = (e.target as HTMLInputElement).value.trim();
                  const { serial: _, ...rest } = usb;
                  set({ ...pr, usb: v ? { ...rest, serial: v } : rest });
                }} />
                {!KIOSKO_DEMO && (
                  <button class="btn ghost small" disabled={busy} onClick={() => void detect()}>
                    <Icon name="usb" size={14} /> {tr('screens.detectSerials')}
                  </button>
                )}
              </div>
              {found && !found.length && <p class="muted small">{t('screens.noUsbDevices', { id: `${usb.vendorId}:${usb.productId}` })}</p>}
              {found && found.length > 0 && (
                <div class="menu-list">
                  {found.map((d) => {
                    const by = d.serial ? usedBy(d.serial) : undefined;
                    return (
                      <button class={`menu-item ${d.serial && d.serial === usb.serial ? 'on' : ''}`} disabled={!d.serial} title={d.error ?? d.location} onClick={() => d.serial && set({ ...pr, usb: { ...usb, serial: d.serial } })}>
                        <Icon name="usb" size={14} /> <span class="mono">{d.serial ?? '?'}</span>
                        <small>{[d.location, by && t('screens.serialUsedBy', { screen: by })].filter(Boolean).join(' · ')}</small>
                      </button>
                    );
                  })}
                </div>
              )}
              <Help text={tr('screens.presenceUsbHelp')} />
            </>
          )}
          <SwitchRow checked={!!hb} onChange={(v) => set(withProbe('heartbeat', v ? { path: '.heartbeat' } : undefined))} label={tr('screens.presenceHeartbeat')} />
          {hb && (
            <>
              <div class="row">
                <input class="input mono" value={hb.path} aria-label={tr('screens.presenceHeartbeat')} onInput={(e) => set({ ...pr, heartbeat: { ...hb, path: (e.target as HTMLInputElement).value } })} />
                <label class="muted small" for={`${id}-age`}>{tr('screens.presenceMaxAge')}</label>
                <input id={`${id}-age`} class="input num" type="number" min={1} step={1} value={Math.round((hb.maxAgeMs ?? 5000) / 1000)} onChange={(e) => {
                  const v = Math.max(1, Math.round(Number((e.target as HTMLInputElement).value) || 5));
                  const { maxAgeMs: _, ...rest } = hb;
                  set({ ...pr, heartbeat: v === 5 ? rest : { ...rest, maxAgeMs: v * 1000 } });
                }} />
              </div>
              <Help text={tr('screens.presenceHeartbeatHelp')} />
            </>
          )}
          {pr.command && <p class="muted small mono">{t('screens.presenceCommand', { cmd: pr.command.argv.join(' ') })}</p>}
        </>
      )}
    </>
  );
}

function ImportLayout() {
  return (
    <label class="btn ghost" title={tr('screens.importHint')}>
      <Icon name="upload" size={16} /> {tr('screens.import')}
      <input type="file" accept="application/json,.json" hidden onChange={async (e) => {
        const file = (e.target as HTMLInputElement).files?.[0];
        (e.target as HTMLInputElement).value = '';
        if (!file) return;
        try {
          const j = JSON.parse(await file.text()) as { kiosko?: string; screen?: Screen };
          if (j.kiosko !== 'screen' || !j.screen?.pages) throw new Error(tr('screens.importBad'));
          // Ids of its own, so an imported layout never collides with what's there.
          const s = freshIds({ ...j.screen, device: { driver: 'virtual' }, enabled: true }, newId);
          edit((d) => d.screens.push(s));
          screenId.value = s.id;
          pageId.value = s.pages[0]?.id ?? null;
          const missing = [...new Set(s.pages.flatMap((p) => p.tiles.flatMap((t) => t.widgets.map((w) => w.type))))].filter((t) => !app.value?.catalog.some((c) => c.widgets.some((w) => w.type === t)));
          notify(missing.length ? t('screens.importMissing', { list: listOf(missing) }) : tr('screens.imported'), missing.length ? 'error' : 'ok');
        } catch (err) {
          notify(errorText(err), 'error');
        }
      }} />
    </label>
  );
}

/** A new screen config for a plugin's device: its driver and its options' defaults. */
function pluginDeviceConfig(d: PluginDeviceInfo): DeviceConfig {
  return { ...optionDefaults(d.options), driver: d.type as `${string}/${string}` };
}

/** What a plugin's device shows, in words. */
function colorsText(c: NonNullable<PluginDeviceInfo['capabilities']>['color']): string | null {
  if (!c || c.kind === 'rgb') return null;
  if (c.kind === 'mono') return tr('screens.colorsMono');
  if (c.kind === 'gray') return t('screens.colorsGray', { n: c.levels });
  return t('screens.colorsPalette', { n: c.colors.length });
}

/**
 * A screen from a plugin: which kind, what it shows, and its options (the plugin's schema). Another
 * kind starts from its own defaults, so the change goes through `change`: it asks first when what
 * was set for this one would be lost. That matters on a closed select too, whose arrow keys change
 * it (Chrome on Windows): a "no" puts the select back.
 */
function PluginDeviceSettings({ dev, info, all, setDevice, change }: { dev: Record<string, unknown> & { driver: string }; info: PluginDeviceInfo | undefined; all: PluginDeviceInfo[]; setDevice: (d: DeviceConfig) => void; change: (to: DeviceConfig) => boolean }) {
  const { driver, ...options } = dev;
  const colors = colorsText(info?.capabilities?.color);
  return (
    <div class="sub-form">
      <select class="input" value={driver} aria-label={tr('screens.pluginDevice')} onChange={(e) => {
        const select = e.target as HTMLSelectElement;
        const d = all.find((x) => x.type === select.value);
        if (!d || !change(pluginDeviceConfig(d))) select.value = driver;
      }}>
        {!info && <option value={driver}>{driver}</option>}
        {all.map((d) => <option value={d.type}>{d.name}</option>)}
      </select>
      {info ? (
        <>
          {info.description && <p class="muted small">{info.description}</p>}
          {colors && <p class="muted small">{labelled(tr('screens.colors'), colors)}</p>}
          {info.capabilities?.mode === 'pull' && <p class="muted small">{tr('screens.pull')}</p>}
          {info.options && <SchemaForm schema={info.options as JsonSchema} value={options} idPrefix={`dev-${driver}`} onChange={(v) => setDevice({ ...v, driver: driver as `${string}/${string}` })} />}
        </>
      ) : (
        <p class="muted small">{t('device.pluginMissing', { driver })}</p>
      )}
    </div>
  );
}
