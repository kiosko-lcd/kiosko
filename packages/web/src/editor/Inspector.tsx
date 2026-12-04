/** Right-hand panel: the selected tile, its widget stack and the widget's options; or the page settings. */
import { typed } from '../forms/ime.ts';
import { useState } from 'preact/hooks';
import { ZOOM, type Tile, type When } from '@kiosko/core/model';
import { api } from '../api.ts';
import { ChoicesProfile, DurationInput, SchemaForm, Toggle } from '../forms/SchemaForm.tsx';
import { Icon } from '../icons.tsx';
import { clock, t, tr } from '../i18n.ts';
import { app, config, draftPage, draftTile, edit, page, screen, selectedTile, selectedWidget, status, tile, widget, widgets, draftScreen } from '../store.ts';
import { ProfilePicker, keyFor, profileSourceOf } from './Profiles.tsx';
import { deleteTile, duplicateTile } from './Stage.tsx';
import { ContextRules } from './ContextRules.tsx';
import { warnIfTight } from '../resources.tsx';

export function Inspector() {
  const t = tile.value;
  return <aside class="inspector panel">{t ? <TileInspector t={t} /> : <PageInspector />}</aside>;
}

function Segmented<T extends string>({ value, options, onChange }: { value: T; options: { v: T; label: string; icon?: string }[]; onChange: (v: T) => void }) {
  return (
    <div class="segmented">
      {options.map((o) => (
        <button type="button" class={value === o.v ? 'on' : ''} onClick={() => onChange(o.v)} aria-pressed={value === o.v}>
          {o.icon && <Icon name={o.icon} size={13} />} {o.label}
        </button>
      ))}
    </div>
  );
}

type PassMode = 'auto' | 'hide' | 'never';
const passMode = (v: boolean | undefined | null): PassMode => (v === true ? 'hide' : v === false ? 'never' : 'auto');
const PASS_HINT = { auto: 'inspector.passTurnAutoHint', hide: 'inspector.passTurnHideHint', never: 'inspector.passTurnNeverHint' } as const;

/**
 * The instance's `hideWhenEmpty`, as three choices: pass its turn while it
 * has nothing to show (Kiosko's default), hide it even alone (only for
 * widgets that can tell they're empty), never skip it. Its default is the
 * widget's own (`own`); choosing it stores nothing.
 */
function PassTurn({ value, own, canBeEmpty, onChange }: { value: boolean | undefined; own: boolean | null; canBeEmpty: boolean; onChange: (v: boolean | undefined) => void }) {
  const mode = passMode(value ?? own);
  const modes: PassMode[] = ['auto', 'hide', 'never'].filter((m) => (m !== 'hide' || canBeEmpty || mode === 'hide') && (m !== 'auto' || own === null)) as PassMode[];
  const label = { auto: tr('inspector.passTurnAuto'), hide: tr('inspector.passTurnHide'), never: tr('inspector.passTurnNever') };
  return (
    <div class="field">
      <label class="field-label">{tr('inspector.passTurn')}</label>
      <Segmented value={mode} options={modes.map((m) => ({ v: m, label: label[m] }))} onChange={(m) => {
        const v = m === 'hide' ? true : m === 'never' ? false : undefined;
        onChange(passMode(own) === m ? undefined : v);
      }} />
      <div class="field-help">{tr(PASS_HINT[mode])}</div>
    </div>
  );
}

const whenOptions = () => [
  { v: 'always' as When, label: tr('when.always') },
  { v: 'work' as When, label: tr('when.work'), icon: 'briefcase' },
  { v: 'off' as When, label: tr('when.off'), icon: 'coffee' },
];

function PageInspector() {
  const p = page.value;
  const s = screen.value;
  if (!p || !s) return <div class="empty-note">{tr('inspector.nothing')}</div>;
  const set = (fn: (pg: NonNullable<ReturnType<typeof draftPage>>) => void, key?: string) => edit((d) => {
    const pg = draftPage(d);
    if (pg) fn(pg);
  }, key);
  return (
    <div class="insp">
      <div class="insp-head">
        <div class="insp-kicker">
          <Icon name="file" size={13} /> {tr('inspector.page')}
        </div>
        <input class="title-input" value={p.name} {...typed((text) => set((pg) => (pg.name = text), `page-name-${p.id}`))} aria-label={tr('inspector.name')} />
      </div>
      <p class="muted small">{tr('inspector.pageHint')}</p>
      <section>
        <h3>{tr('inspector.background')}</h3>
        <div class="color-row">
          <input type="color" value={p.background.color || '#05080d'} onInput={(e) => set((pg) => (pg.background.color = (e.target as HTMLInputElement).value), 'bg')} aria-label={tr('inspector.background')} />
          <input class="input mono" placeholder={tr('inspector.bgPh')} value={p.background.color ?? ''} onInput={(e) => set((pg) => (pg.background.color = (e.target as HTMLInputElement).value || undefined), 'bg')} />
        </div>
        <label class="field-label">{tr('inspector.bgImage')}</label>
        <input class="input" value={p.background.image ?? ''} placeholder="/home/me/wallpaper.jpg" onInput={(e) => set((pg) => (pg.background.image = (e.target as HTMLInputElement).value || undefined), 'bgimg')} />
      </section>
      <section>
        <h3>{tr('inspector.when')}</h3>
        <Segmented value={p.when ?? 'always'} options={whenOptions()} onChange={(v) => set((pg) => (pg.when = v))} />
        {s.pages.length > 1 && (
          <>
            <label class="field-label">{tr('inspector.duration')}</label>
            <DurationInput value={p.durationMs ?? 600_000} min={10_000} onChange={(v) => set((pg) => (pg.durationMs = v), 'dur')} />
          </>
        )}
      </section>
      <ContextRules page={p} screen={s} set={set} setScreen={(fn, key) => edit((d) => {
        const sc = draftScreen(d);
        if (sc) fn(sc);
      }, key)} />
    </div>
  );
}

function TileInspector({ t }: { t: Tile }) {
  const w = widget.value;
  const info = w ? widgets.value.get(w.type) : undefined;
  const [adding, setAdding] = useState(false);
  const setTile = (fn: (x: Tile) => void, key?: string) => edit((d) => {
    const x = draftTile(d, t.id);
    if (x) fn(x);
  }, key);
  const setWidget = (fn: (x: Tile['widgets'][number]) => void, key?: string) => setTile((x) => {
    const wi = x.widgets.find((y) => y.id === w?.id);
    if (wi) fn(wi);
  }, key);
  const p = page.value!;
  // The source whose profile it reads, when it reads one that has profiles.
  const profiled = w ? profileSourceOf(w.type) : undefined;

  return (
    <div class="insp">
      <div class="insp-head">
        <div class="insp-kicker">
          <Icon name="square" size={13} /> {tr('inspector.tile')} · {t.w}×{t.h}
        </div>
        <div class="insp-actions">
          <button class="icon-btn" title={tr('inspector.lock')} aria-pressed={!!t.locked} onClick={() => setTile((x) => (x.locked = !x.locked || undefined))}>
            <Icon name={t.locked ? 'lock' : 'lock-open'} size={15} />
          </button>
          <button class="icon-btn" title={`${tr('pages.duplicate')} (Ctrl+D)`} onClick={() => duplicateTile(t.id)}>
            <Icon name="copy" size={15} />
          </button>
          <button class="icon-btn danger" title={`${tr('inspector.deleteTile')} (Supr)`} onClick={() => deleteTile(t.id)}>
            <Icon name="trash-2" size={15} />
          </button>
          <button class="icon-btn" title={tr('common.close')} onClick={() => (selectedTile.value = null)}>
            <Icon name="x" size={15} />
          </button>
        </div>
      </div>

      <section>
        <h3>{tr('inspector.stack')}</h3>
        <div class="stack-list">
          {t.widgets.map((x, i) => {
            const wi = widgets.value.get(x.type);
            const on = x.id === w?.id;
            return (
              <div class={`stack-item ${on ? 'on' : ''} ${x.disabled ? 'off' : ''}`} onClick={() => (selectedWidget.value = x.id)} role="button" tabIndex={0}>
                <span class="stack-icon">
                  <Icon name={wi?.icon ?? 'puzzle'} size={15} />
                </span>
                <span class="stack-name">
                  {x.title || wi?.name || x.type}
                  {x.when && x.when !== 'always' && <em class="pill">{tr(`when.${x.when}` as 'when.work')}</em>}
                </span>
                <span class="stack-tools">
                  <button class="icon-btn" disabled={i === 0} onClick={(e) => {
                    e.stopPropagation();
                    setTile((tt) => {
                      const [a] = tt.widgets.splice(i, 1);
                      tt.widgets.splice(i - 1, 0, a!);
                    });
                  }} title="↑">
                    <Icon name="chevron-up" size={13} />
                  </button>
                  <button class="icon-btn danger" onClick={(e) => {
                    e.stopPropagation();
                    if (t.widgets.length === 1) deleteTile(t.id);
                    else setTile((tt) => (tt.widgets = tt.widgets.filter((y) => y.id !== x.id)));
                  }} title={tr('inspector.remove')}>
                    <Icon name="x" size={13} />
                  </button>
                </span>
              </div>
            );
          })}
        </div>
        {adding ? (
          <WidgetPicker onPick={(type) => {
            warnIfTight(type);
            const wi = widgets.value.get(type);
            setTile((tt) => tt.widgets.push({ id: `w-${Math.random().toString(36).slice(2, 9)}`, type, options: {}, ...(wi?.chrome === 'bare' ? {} : { title: wi?.name }) }));
            setAdding(false);
          }} onCancel={() => setAdding(false)} />
        ) : (
          <button class="btn ghost small" onClick={() => setAdding(true)}>
            <Icon name="layers" size={14} /> {tr('inspector.addToStack')}
          </button>
        )}
        {t.widgets.length > 1 && (
          <>
            <p class="muted small">{tr('inspector.stackHint')}</p>
            <label class="field-label">{tr('inspector.rotate')}</label>
            <DurationInput value={t.rotateMs} min={2000} onChange={(v) => setTile((x) => (x.rotateMs = v), 'rot')} />
          </>
        )}
        <label class="field-label">{tr('inspector.chrome')}</label>
        <Segmented value={t.chrome} options={[{ v: 'auto', label: tr('chrome.auto') }, { v: 'card', label: tr('chrome.card'), icon: 'square' }, { v: 'bare', label: tr('chrome.bare'), icon: 'maximize' }]} onChange={(v) => setTile((x) => (x.chrome = v))} />
      </section>

      {w && (
        <section class="widget-section">
          <div class="widget-head">
            <span class="widget-icon">
              <Icon name={info?.icon ?? 'puzzle'} size={20} />
            </span>
            <div>
              <div class="widget-name">{info?.name ?? w.type}</div>
              <div class="muted small">{info?.description ?? tr('inspector.unknown')}</div>
            </div>
          </div>
          <label class="field-label" for="w-title">
            {tr('inspector.title')}
          </label>
          <input id="w-title" class="input" placeholder={tr('inspector.titlePh')} value={w.title ?? ''} {...typed((text) => setWidget((x) => (x.title = text || undefined), `title-${w.id}`))} />
          {profiled && (
            <ProfilePicker
              s={profiled}
              widgetId={w.id}
              profile={w.profile}
              onPick={(id) =>
                setWidget((x) => {
                  if (id) x.profile = id;
                  else delete x.profile;
                })
              }
            />
          )}
          {info?.options && Object.keys(info.options.properties ?? {}).length > 0 && (
            <>
              <h3>{tr('inspector.options')}</h3>
              <ChoicesProfile.Provider value={w.profile}>
                <SchemaForm key={w.id} schema={info.options} value={w.options} onChange={(v, k) => setWidget((x) => (x.options = v), `opt-${w.id}-${k}`)} idPrefix={`o-${w.id}`} />
              </ChoicesProfile.Provider>
            </>
          )}
          <h3>{tr('inspector.when')}</h3>
          <Segmented value={w.when ?? 'always'} options={whenOptions()} onChange={(v) => setWidget((x) => (x.when = v === 'always' ? undefined : v))} />
          {info?.takeOver != null && (
            <div class="field field-row">
              <Toggle checked={w.takeOver ?? info.takeOver} onChange={(v) => setWidget((x) => (x.takeOver = v === info.takeOver ? undefined : v))} />
              <div>
                <span class="field-label inline">{tr('inspector.takeOver')}</span>
                <div class="field-help">{tr('inspector.takeOverHint')}</div>
              </div>
            </div>
          )}
          <PassTurn value={w.hideWhenEmpty} own={info?.hideWhenEmpty ?? null} canBeEmpty={!!info?.empty} onChange={(v) => setWidget((x) => (x.hideWhenEmpty = v))} />
          {/* Edge-to-edge scenes fill their tile whatever the zoom: offered only to reset one. */}
          {(info?.chrome !== 'bare' || (w.zoom ?? 1) !== 1) && <ZoomInput value={w.zoom ?? 1} onChange={(v) => setWidget((x) => (x.zoom = v === 1 ? undefined : v), `zoom-${w.id}`)} />}
          <DataStatus id={w.id} sources={info?.sources ?? []} profile={w.profile} hasFetch={!!info?.hasFetch} />
          {info?.hasFetch && (
            <>
              <label class="field-label">{tr('inspector.refreshEvery')}</label>
              <div class="row">
                <DurationInput value={w.intervalMs ?? info.intervalMs ?? 600_000} min={5000} onChange={(v) => setWidget((x) => (x.intervalMs = v), `int-${w.id}`)} />
                {!KIOSKO_DEMO && <button class="btn ghost small" onClick={() => api.refreshWidget(w.id)}>
                  <Icon name="refresh-cw" size={14} /> {tr('inspector.refreshNow')}
                </button>}
              </div>
            </>
          )}
          <div class="field field-row">
            <Toggle checked={!!w.disabled} onChange={(v) => setWidget((x) => (x.disabled = v || undefined))} />
            <span>{tr('inspector.disabled')}</span>
          </div>
        </section>
      )}
      <section>
        <h3>{tr('inspector.size')}</h3>
        <div class="xywh">
          {(['x', 'y', 'w', 'h'] as const).map((k) => (
            <label>
              <span>{k}</span>
              <input class="input" type="number" min={k === 'w' || k === 'h' ? 1 : 0} max={k === 'x' || k === 'w' ? p.grid.cols : p.grid.rows} value={t[k]} onChange={(e) => setTile((x) => (x[k] = Math.max(k === 'w' || k === 'h' ? 1 : 0, Number((e.target as HTMLInputElement).value) || 0)))} />
            </label>
          ))}
        </div>
      </section>
    </div>
  );
}

/** The widget's zoom: a slider from 0.5× to 2× in tenths, with a way back to 1×. */
function ZoomInput({ value, onChange }: { value: number; onChange: (v: number) => void }) {
  const set = (n: number) => onChange(Math.round(Math.min(ZOOM.max, Math.max(ZOOM.min, n)) * 10) / 10);
  return (
    <div class="field">
      <label class="field-label" for="w-zoom">{tr('inspector.zoom')}</label>
      <div class="slider-row">
        <input id="w-zoom" type="range" min={ZOOM.min} max={ZOOM.max} step={ZOOM.step} value={value} onInput={(e) => set(Number((e.target as HTMLInputElement).value))} />
        <span class="slider-value">{value.toFixed(1)}×</span>
        {value !== 1 && (
          <button type="button" class="icon-btn" title={tr('inspector.zoomReset')} onClick={() => onChange(1)}>
            <Icon name="rotate-ccw" size={14} />
          </button>
        )}
      </div>
      <div class="field-help">{tr('inspector.zoomHint')}</div>
    </div>
  );
}

export function WidgetPicker({ onPick, onCancel }: { onPick: (type: string) => void; onCancel: () => void }) {
  const [q, setQ] = useState('');
  const list = [...widgets.value.values()].filter((w) => !q || `${w.name} ${w.type}`.toLowerCase().includes(q.toLowerCase()));
  return (
    <div class="picker">
      <div class="search">
        <Icon name="search" size={14} />
        <input autoFocus placeholder={tr('library.search')} value={q} onInput={(e) => setQ((e.target as HTMLInputElement).value)} />
        <button class="icon-btn" onClick={onCancel}>
          <Icon name="x" size={14} />
        </button>
      </div>
      <div class="picker-list">
        {list.map((w) => (
          <button class="picker-item" onClick={() => onPick(w.type)}>
            <Icon name={w.icon ?? 'puzzle'} size={14} /> <span>{w.name}</span> <small>{w.plugin.name}</small>
          </button>
        ))}
      </div>
    </div>
  );
}

/** A widget's `render` slower than this delays every panel (the runtime's SLOW_PAINT_MS). */
const SLOW_PAINT_MS = 50;

/** Where the widget's data stands (own fetch and shared sources) and how long it takes to paint, live from the server. */
function DataStatus({ id, sources, profile, hasFetch }: { id: string; sources: string[]; profile: string | undefined; hasFetch: boolean }) {
  if (app.value?.demo) return hasFetch || sources.length ? <div class="data-status demo"><Icon name="flask-conical" size={13} /> {tr('data.demo')}</div> : null;
  const st = status.value;
  const paint = st?.paint?.find((p) => p.instance === id);
  if (!hasFetch && !sources.length && !paint) return null;
  const rows = [
    ...(hasFetch ? [st?.fetches.find((f) => f.id === id) ?? { type: tr('data.own'), ok: true, error: null, updatedAt: null }] : []),
    // Each source under the key the widget reads it (its profile's, see Profiles.tsx).
    ...sources.map((s) => {
      const key = keyFor(config.value!, s, profile);
      return st?.sources.find((x) => (x.key ?? x.type) === key) ?? { type: key, ok: true, error: null, updatedAt: null };
    }),
  ];
  const slow = !!paint && paint.avgMs > SLOW_PAINT_MS;
  return (
    <div class="data-status">
      {rows.map((r) => (
        <div class={`data-row ${r.ok ? (r.updatedAt ? 'ok' : 'wait') : 'bad'}`} title={r.error ?? ''}>
          <span class="dot" />
          <code>{'key' in r && r.key ? r.key : 'type' in r ? r.type : ''}</code>
          <span>{!r.ok ? r.error : r.updatedAt ? t('data.updated', { time: clock(r.updatedAt) }) : tr('data.waiting')}</span>
        </div>
      ))}
      {paint && (
        <div class={`data-row ${slow ? 'bad' : 'ok'}`} title={slow ? tr('data.slowHelp') : ''}>
          <span class="dot" />
          <code>{tr('data.paint')}</code>
          <span>{tr('data.paintMs').replace('{avg}', String(paint.avgMs)).replace('{max}', String(paint.maxMs))}</span>
        </div>
      )}
    </div>
  );
}
