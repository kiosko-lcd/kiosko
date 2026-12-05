/** The editor view: library | stage + pages | inspector. */
import { autoPack, compact, rescale, suggestGrid, type Gravity } from '@kiosko/core/layout';
import { newPage, pageHasRules, type Page, type Screen } from '@kiosko/core/model';
import { useEffect, useState } from 'preact/hooks';
import { api } from '../api.ts';
import { MenuButton } from '../forms/MenuButton.tsx';
import { usePopover } from '../forms/popover.ts';
import { Icon } from '../icons.tsx';
import { t, tr } from '../i18n.ts';
import { app, canRedo, canUndo, widgets, draftPage, draftScreen, edit, go, lastFrame, liveMode, page, pageId, redo, screen, selectedTile, showGrid, status, trueSize, undo } from '../store.ts';
import { Inspector } from './Inspector.tsx';
import { contextWhy } from './ContextRules.tsx';
import { Library } from './Library.tsx';
import { Stage } from './Stage.tsx';
import { allTemplates, pageFromTemplate } from './templates.ts';
import { DemoLiveOff } from '../demo/ui.tsx';
import { Kioskito } from '../kioskito.tsx';

export function Editor() {
  const s = screen.value;
  if (!s) {
    return (
      <div class="empty-state">
        <Kioskito mood="sleep" size={150} class="empty-kioskito" />
        <h2>{tr('stage.noScreen')}</h2>
        <p class="muted">{tr('stage.noScreenHint')}</p>
        <button class="btn primary" onClick={() => go('screens')}>
          <Icon name="plus" size={16} /> {tr('stage.addScreen')}
        </button>
      </div>
    );
  }
  return (
    <div class="editor">
      <Library />
      <main class="center">
        <Toolbar />
        <Stage />
        <PagesBar />
      </main>
      <Inspector />
    </div>
  );
}

function Toolbar() {
  const p = page.value;
  if (!p) return null;
  const s = screen.value!;
  const setPage = (fn: (pg: Page) => void) => edit((d) => {
    const pg = draftPage(d);
    if (pg) fn(pg);
  });
  const density = (delta: number) => setPage((pg) => {
    const target = Math.max(2, Math.round(s.height / pg.grid.rows) - delta * 10);
    const g = suggestGrid(s.width, s.height, target);
    pg.tiles = rescale(pg.tiles, pg.grid, g);
    pg.grid = g;
  });
  return (
    <div class="toolbar">
      <div class="tb-group">
        <button class="icon-btn" disabled={!canUndo.value} onClick={undo} title={`${tr('undo')} (Ctrl+Z)`}>
          <Icon name="undo-2" size={16} />
        </button>
        <button class="icon-btn" disabled={!canRedo.value} onClick={redo} title={`${tr('redo')} (Ctrl+Shift+Z)`}>
          <Icon name="redo-2" size={16} />
        </button>
      </div>
      <div class="tb-group">
        <span class="tb-label hide-md">{tr('stage.gravity')}</span>
        <div class="segmented small" title={tr('stage.gravity')}>
          {(['none', 'up', 'left'] as Gravity[]).map((g) => (
            <button class={p.gravity === g ? 'on' : ''} title={tr(`gravity.${g}`)} onClick={() => setPage((pg) => {
              pg.gravity = g;
              pg.tiles = compact(pg.tiles, g);
            })}>
              <Icon name={g === 'none' ? 'move' : g === 'up' ? 'arrow-up-to-line' : 'arrow-left-to-line'} size={14} />
              <span class="hide-sm hide-md">{tr(`gravity.${g}`)}</span>
            </button>
          ))}
        </div>
      </div>
      <div class="tb-group">
        <span class="tb-label hide-md">{tr('stage.density')}</span>
        <button class="icon-btn" onClick={() => density(-1)} title="−">
          <Icon name="minus" size={14} />
        </button>
        <span class="tb-value">
          {p.grid.cols}×{p.grid.rows}
        </span>
        <button class="icon-btn" onClick={() => density(1)} title="+">
          <Icon name="plus" size={14} />
        </button>
      </div>
      <button class="btn ghost small" onClick={() => setPage((pg) => {
        const r = autoPack(pg.tiles, pg.grid, pg.gravity === 'none' ? 'up' : pg.gravity);
        pg.tiles = r.items;
      })} title={tr('stage.autoArrange')}>
        <Icon name="layout-grid" size={14} /> <span class="hide-sm hide-md">{tr('stage.autoArrange')}</span>
      </button>
      <div class="tb-spacer" />
      <Shortcuts />
      <button class={`btn ghost small ${showGrid.value ? 'active' : ''}`} onClick={() => (showGrid.value = !showGrid.value)} aria-pressed={showGrid.value}>
        <Icon name="grid-3x3" size={14} /> <span class="hide-sm hide-md">{tr('stage.grid')}</span>
      </button>
      <button class={`btn ghost small ${trueSize.value ? 'active' : ''}`} onClick={() => (trueSize.value = !trueSize.value)} aria-pressed={trueSize.value} title={tr('stage.trueSizeHint')}>
        <Icon name="ruler" size={14} /> <span class="hide-sm hide-md">{tr('stage.trueSize')}</span>
      </button>
      {KIOSKO_DEMO ? <DemoLiveOff label={tr('stage.live')} /> : <button class={`btn small ${liveMode.value ? 'live-on' : 'ghost'}`} onClick={() => {
        liveMode.value = !liveMode.value;
        if (liveMode.value) selectedTile.value = null;
      }} aria-pressed={liveMode.value}>
        <span class={`dot ${liveMode.value ? 'pulse' : ''}`} /> {liveMode.value ? tr('stage.live') : tr('stage.editing')}
      </button>}
    </div>
  );
}

function PagesBar() {
  const s = screen.value!;
  const current = page.value;
  const st = status.value?.screens.find((x) => x.id === s.id);
  const onPanel = lastFrame.value[s.id]?.pageId ?? st?.page;
  const pinned = st?.pinned ?? s.pinnedPage ?? null;
  const ctx = st?.context ?? null;
  const setScreen = (fn: (sc: typeof s) => void) => edit((d) => {
    const sc = draftScreen(d);
    if (sc) fn(sc);
  });
  return (
    <div class="pages-bar">
      <span class="tb-label">{tr('pages.title')}</span>
      {/*
        A card per page. Its name is the button that shows the page on the stage (one Tab stop each, like
        the screens' pills; Enter or Space); a click anywhere on the card does the same. The pin is a
        button of its own, beside it. They are not tabs: nothing here is a tab list, and the pin can't
        sit inside one.
      */}
      <div class="pages">
        {s.pages.map((p) => (
          <div class={`page-card ${current?.id === p.id ? 'on' : ''} ${p.enabled === false ? 'off' : ''}`} onClick={() => {
            pageId.value = p.id;
            selectedTile.value = null;
          }}>
            <PageThumb screen={s} pageId={p.id} />
            <div class="page-card-meta">
              {onPanel === p.id && <span class="dot live" title={tr('pages.onPanel')} />}
              <button type="button" class="page-name page-pick" aria-current={current?.id === p.id ? 'true' : undefined}>
                {p.name}
              </button>
              {pageHasRules(p) && <span class={`ctx-badge ${ctx?.page === p.id ? 'on' : ''}`} title={ctx?.page === p.id ? t('ctx.fixedBy', { why: contextWhy(ctx) }) : tr('ctx.badge')}><Icon name="zap" size={11} /></span>}
              <span class="page-count">{p.tiles.length}</span>
              <button class={`icon-btn tiny ${pinned === p.id ? 'pinned' : ''}`} title={pinned === p.id ? tr('pages.unpin') : tr('pages.pin')} onClick={(e) => {
                e.stopPropagation();
                const next = pinned === p.id ? null : p.id;
                setScreen((sc) => {
                  if (next) sc.pinnedPage = next;
                  else delete sc.pinnedPage;
                });
                void api.pin(s.id, next);
              }}>
                <Icon name={pinned === p.id ? 'pin' : 'pin-off'} size={12} />
              </button>
            </div>
          </div>
        ))}
      </div>
      <AddPage onAdd={(np) => {
        setScreen((sc) => sc.pages.push(np));
        pageId.value = np.id;
        selectedTile.value = null;
      }} />
      <div class="tb-spacer" />
      {current && (
        <>
          <button class="icon-btn" title={tr('pages.duplicate')} onClick={() => {
            const copy = JSON.parse(JSON.stringify(current)) as Page;
            copy.id = newPage('x', s.width, s.height).id;
            copy.name = `${current.name} (2)`;
            setScreen((sc) => sc.pages.push(copy));
            pageId.value = copy.id;
          }}>
            <Icon name="copy" size={15} />
          </button>
          <button class="icon-btn danger" disabled={s.pages.length < 2} title={tr('pages.delete')} onClick={() => {
            if (!confirm(tr('confirm.deletePage'))) return;
            setScreen((sc) => (sc.pages = sc.pages.filter((p) => p.id !== current.id)));
            pageId.value = null;
          }}>
            <Icon name="trash-2" size={15} />
          </button>
        </>
      )}
      {ctx && !pinned ? (
        <span class={`ctx-status small ${ctx.leaving ? 'leaving' : ''}`} title={ctx.leaving ? tr('ctx.leaving') : undefined}>
          <Icon name="zap" size={12} /> <b>{s.pages.find((p) => p.id === ctx.page)?.name ?? ctx.page}</b> · {t('ctx.fixedBy', { why: contextWhy(ctx) })}
          {ctx.leaving && <em class="pill">{tr('ctx.leaving')}</em>}
        </span>
      ) : (
        s.pages.length > 1 && (
          <span class="muted small">
            <Icon name={pinned ? 'pin' : 'repeat'} size={12} /> {pinned ? s.pages.find((p) => p.id === pinned)?.name : tr('pages.rotation')}
          </span>
        )
      )}
    </div>
  );
}

/** A small live picture of a page, refreshed shortly after it changes. */
function PageThumb({ screen: s, pageId: id }: { screen: Screen; pageId: string }) {
  const [url, setUrl] = useState<string | null>(null);
  const key = JSON.stringify([s.width, s.height, s.pages.find((p) => p.id === id)]);
  useEffect(() => {
    let alive = true;
    const t = setTimeout(async () => {
      try {
        const r = await api.preview(s, id);
        if (!alive) return URL.revokeObjectURL(r.url);
        setUrl((old) => {
          if (old) setTimeout(() => URL.revokeObjectURL(old), 1000);
          return r.url;
        });
      } catch {
        /* retried on the next change */
      }
    }, 700);
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [key]);
  return (
    <div class="page-thumb" style={{ aspectRatio: `${s.width} / ${s.height}` }}>
      {url && <img src={url} alt="" draggable={false} />}
    </div>
  );
}

/** "New page": a menu of what to start it from (forms/MenuButton.tsx): nothing is added until one is picked. */
function AddPage({ onAdd }: { onAdd: (p: Page) => void }) {
  const s = screen.value!;
  const has = (t: string) => widgets.value.has(t);
  const titleOf = (t: string) => widgets.value.get(t)?.name;
  const templates = allTemplates((app.value?.catalog ?? []).filter((p) => p.enabled), has);
  const labelOf = (t: (typeof templates)[number]) => t.name ?? tr(`tpl.${t.id}` as Parameters<typeof tr>[0]);
  return (
    <MenuButton
      class="add-page"
      iconOnly
      up
      label={tr('pages.add')}
      heading={tr('pages.template')}
      items={templates.map((t) => ({ id: t.id, label: labelOf(t), icon: t.icon }))}
      onPick={(id) => {
        const t = templates.find((x) => x.id === id);
        if (!t) return;
        const name = t.id === 'blank' ? `${tr('inspector.page')} ${s.pages.length + 1}` : labelOf(t);
        onAdd(t.id === 'blank' ? newPage(name, s.width, s.height) : pageFromTemplate(t, name, s.width, s.height, has, titleOf));
      }}
    />
  );
}

const KEYS: [string, Parameters<typeof tr>[0]][] = [
  ['←↑→↓', 'keys.move'],
  ['⇧ + ←↑→↓', 'keys.resize'],
  ['Supr / ⌫', 'keys.delete'],
  ['Ctrl/⌘ + D', 'keys.duplicate'],
  ['Ctrl/⌘ + Z', 'keys.undo'],
  ['Ctrl/⌘ + ⇧ + Z', 'keys.redo'],
  ['Esc', 'keys.deselect'],
];

/** The stage's keys, in a popover: Esc or a click elsewhere closes it (forms/popover.ts). */
function Shortcuts() {
  const { open, toggle, box, button, onKeyDown, onFocusOut } = usePopover();
  return (
    <div ref={box} class="add-page" onKeyDown={onKeyDown} onFocusOut={onFocusOut}>
      <button ref={button} class="icon-btn" title={tr('keys.title')} aria-expanded={open} onClick={toggle}>
        <Icon name="keyboard" size={16} />
      </button>
      {open && (
        <div class="popover keys">
          <div class="popover-title">{tr('keys.title')}</div>
          {KEYS.map(([k, label]) => (
            <div class="key-row">
              <kbd>{k}</kbd>
              <span>{tr(label)}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
