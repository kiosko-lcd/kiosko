/**
 * The Settings view: six sections in tabs, as the Screens view has them (views/settings-route.ts
 * holds the address and the sections). It used to be one page of every card, 6.7 screenfuls at
 * 1440×900, more than half of it the data sources.
 *
 * - Panels: their theme (and by time of day), how they write the time, the colour of a rise.
 * - Location and hours: where (weather, sunrise) and when (work hours, holidays).
 * - Data sources: the sources' settings, with a filter; the tab says how many are failing.
 * - Integrations: Home Assistant and push names (not in the browser demo: no server there).
 * - General: the language, the editor's own look, the setup.
 * - Advanced: threads, the files, coming from aimonitor.
 */
import type { ComponentChildren } from 'preact';
import { signal } from '@preact/signals';
import { useEffect, useId, useState } from 'preact/hooks';
import { risesRed, themeById, withTrend } from '@kiosko/sdk/theme';
import type { JsonSchema, PluginInfo } from '../api.ts';
import { Help } from '../forms/Help.tsx';
import { MenuButton } from '../forms/MenuButton.tsx';
import { SchemaForm, Toggle } from '../forms/SchemaForm.tsx';
import { Tabs, type TabItem } from '../forms/Tabs.tsx';
import { ThemeSchedule } from '../forms/ThemeSchedule.tsx';
import { typed } from '../forms/ime.ts';
import { ProfileTabs } from '../editor/Profiles.tsx';
import { DemoNote } from '../demo/ui.tsx';
import { Icon } from '../icons.tsx';
import { clock, count, fmtMs, labelled, listOf, restGuideUrl, sentences, t, tr, uiLanguage, weekOrder } from '../i18n.ts';
import { app, config, edit, go, notify, route, setUiTheme, status, uiTheme } from '../store.ts';
import { openWizard } from '../wizard/Wizard.tsx';
import { languageChoice, megabytes, threadText } from './Others.tsx';
import { FIRST_SECTION, failingFirst, failingSources, parseSettingsRoute, pickSection, sectionsFor, settingsHash, sourceMatches, sourceState, type SettingsSection } from './settings-route.ts';
import { ReportButton } from './Report.tsx';

/** The section shown last: `#/settings` (the rail's button) comes back to it. */
const lastSection = signal<SettingsSection>(FIRST_SECTION);

const SECTION: Record<SettingsSection, { label: () => string; icon: string }> = {
  panels: { label: () => tr('settings.section.panels'), icon: 'palette' },
  place: { label: () => tr('settings.section.place'), icon: 'map-pin' },
  sources: { label: () => tr('settings.sources'), icon: 'database' },
  integrations: { label: () => tr('settings.section.integrations'), icon: 'webhook' },
  general: { label: () => tr('settings.section.general'), icon: 'sliders-horizontal' },
  advanced: { label: () => tr('inspector.advanced'), icon: 'cpu' },
};

/** Goes to Settings, on `section` (the tour shows the panels' themes, whichever section was last). */
export function openSettings(section: SettingsSection): void {
  lastSection.value = section;
  go('settings');
}

/** The sources of the enabled plugins that have settings, as Data sources lists them. */
const settableSources = () => (app.value?.catalog ?? []).flatMap((p) => (p.enabled ? p.sources : [])).filter((s) => s.options && Object.keys(s.options.properties ?? {}).length);

export function Settings() {
  const available = sectionsFor({ demo: KIOSKO_DEMO });
  const want = parseSettingsRoute(route.value);
  const section = pickSection(want ?? lastSection.value, available);
  useEffect(() => {
    if (want) lastSection.value = section;
  }, [route.value]);
  // In the same history entry, as the Screens view's tabs: Back leaves Settings.
  const select = (to: SettingsSection) => {
    lastSection.value = to;
    const hash = settingsHash(to);
    history.replaceState(history.state, '', hash);
    route.value = hash.replace(/^#\/?/, '');
  };
  const sources = settableSources();
  const failing = failingSources(sources.map((s) => s.type), status.value?.sources);
  const ha = status.value?.homeassistant;
  const panels: Record<SettingsSection, () => ComponentChildren> = {
    panels: () => <PanelsSection />,
    place: () => <PlaceSection />,
    sources: () => <SourcesSection sources={sources} />,
    integrations: () => <IntegrationsSection />,
    general: () => <GeneralSection />,
    advanced: () => <AdvancedSection />,
  };
  const tabs: TabItem<SettingsSection>[] = available.map((id) => ({
    id,
    label: SECTION[id].label(),
    badge:
      id === 'sources' && failing ? { text: '!', label: count('settings.sourcesFailing', failing), warn: true }
      : id === 'integrations' && ha?.enabled && ha.state === 'error' ? { text: '!', label: labelled(tr('settings.ha'), ha.error ?? ''), warn: true }
      : null,
    panel: panels[id](),
  }));
  return (
    <div class="page-view settings-view">
      <header class="view-head">
        <h1>{tr('settings.title')}</h1>
      </header>
      <Tabs idPrefix="settings" label={tr('settings.title')} tabs={tabs} active={section} onSelect={select} />
    </div>
  );
}

/** A section's card: its groups in two columns where there is room, each group whole. */
function Groups({ children, wide }: { children: ComponentChildren; wide?: boolean }) {
  return (
    <div class="card settings-card">
      <div class={`tab-groups ${wide ? 'one' : ''}`}>{children}</div>
    </div>
  );
}

/** A group: its title (an h3 with an icon, as before) names it, and what is in it can point at that title. */
function Group({ id, icon, title, children, after }: { id: string; icon: string; title: string; children: ComponentChildren; after?: ComponentChildren }) {
  return (
    <section class="tab-group" aria-labelledby={id}>
      <h3 id={id}>
        <Icon name={icon} size={16} /> {title}
        {after}
      </h3>
      {children}
    </section>
  );
}

/** Buttons where one is chosen, named by the group's title: each says whether it is the one. */
function Segmented<T extends string>({ labelledby, value, options, onPick }: { labelledby: string; value: T; options: readonly { v: T; label: ComponentChildren; lang?: string }[]; onPick: (v: T) => void }) {
  return (
    <div class="segmented" role="group" aria-labelledby={labelledby}>
      {options.map((o) => (
        <button type="button" class={value === o.v ? 'on' : ''} aria-pressed={value === o.v} lang={o.lang} onClick={() => value !== o.v && onPick(o.v)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

// ---------- Panels ----------

function PanelsSection() {
  const cfg = config.value!;
  const a = app.value!;
  const id = useId();
  return (
    <Groups>
      <Group id={`${id}-theme`} icon="palette" title={tr('settings.panelTheme')}>
        <div class="theme-grid" role="group" aria-labelledby={`${id}-theme`}>
          {a.themes.map((t) => (
            <button type="button" class={`theme-swatch ${cfg.theme === t.id ? 'on' : ''}`} data-theme-id={t.id} aria-pressed={cfg.theme === t.id} onClick={() => edit((d) => (d.theme = t.id))} style={{ background: t.colors.bg, color: t.colors.ink, borderRadius: `${Math.min(14, t.radius)}px` }}>
              <span class="sw-card" style={{ background: t.colors.surface, borderColor: t.colors.surfaceEdge, borderRadius: `${Math.min(10, t.radius / 1.5)}px` }}>
                <span class="sw-line" style={{ background: t.colors.ink }} />
                <span class="sw-line short" style={{ background: t.colors.inkDim }} />
                <span class="sw-dots">
                  {['alert', 'warn', 'info', 'ok'].map((k) => (
                    <i style={{ background: t.colors[k] }} />
                  ))}
                </span>
              </span>
              <span class="sw-name">{t.name}</span>
            </button>
          ))}
        </div>
        <ThemeSchedule
          value={cfg.themeSchedule}
          set={(fn, key) => edit((d) => {
            const v = fn(d.themeSchedule);
            if (v) d.themeSchedule = v;
            else delete d.themeSchedule;
          }, key)}
          cfg={cfg}
          themes={a.themes}
          editKey="ts-config"
        />
      </Group>
      <Group id={`${id}-time`} icon="clock" title={tr('settings.timeFormat')}>
        <Help text={tr('settings.timeFormatHint')} />
        <Segmented
          labelledby={`${id}-time`}
          value={cfg.timeFormat ?? 'auto'}
          options={[
            { v: 'auto', label: tr('settings.auto') },
            { v: '24h', label: tr('time.24h') },
            { v: '12h', label: tr('time.12h') },
          ]}
          onPick={(v) => edit((d) => (d.timeFormat = v))}
        />
      </Group>
      <RisesIn id={`${id}-rises`} />
    </Groups>
  );
}

/** Panels → Rises in: the colour of a rise (a fall gets the other), with how it looks in the panels' theme. */
function RisesIn({ id }: { id: string }) {
  const cfg = config.value!;
  const a = app.value!;
  const current = cfg.risesIn ?? 'auto';
  // `auto` is decided by the panels' language: the server's, when the config says `auto` too.
  const colors = withTrend(themeById(cfg.theme), risesRed(current, cfg.locale && cfg.locale !== 'auto' ? cfg.locale : a.locale)).colors;
  const pct = new Intl.NumberFormat(uiLanguage(), { style: 'percent', signDisplay: 'always', minimumFractionDigits: 1, maximumFractionDigits: 1 });
  return (
    <Group id={id} icon="trending-up" title={tr('settings.risesIn')}>
      <Help text={tr('settings.risesInHint')} />
      <Segmented
        labelledby={id}
        value={current}
        options={[
          { v: 'auto', label: tr('settings.auto') },
          { v: 'green', label: tr('rises.green') },
          { v: 'red', label: tr('rises.red') },
        ]}
        onPick={(v) => edit((d) => (d.risesIn = v))}
      />
      <p class="small rises-sample" aria-hidden="true">
        <span style={{ color: colors.up }}>▲ {pct.format(0.012)}</span> <span style={{ color: colors.down }}>▼ {pct.format(-0.008)}</span>
      </p>
    </Group>
  );
}

// ---------- Location and hours ----------

function PlaceSection() {
  const cfg = config.value!;
  const id = useId();
  return (
    <Groups>
      <Group id={`${id}-loc`} icon="map-pin" title={tr('settings.location')}>
        <Help text={tr('settings.locationHint')} />
        <div class="row">
          <input class="input" placeholder={tr('settings.cityPh')} aria-labelledby={`${id}-loc`} value={cfg.location?.name ?? ''} {...typed((text) => edit((d) => (d.location = { latitude: d.location?.latitude ?? 0, longitude: d.location?.longitude ?? 0, name: text }), 'loc-name'))} />
        </div>
        <div class="row">
          <input class="input num" type="number" step="0.0001" placeholder={tr('settings.lat')} aria-label={tr('settings.lat')} value={cfg.location?.latitude ?? ''} onInput={(e) => edit((d) => (d.location = { ...(d.location ?? { longitude: 0 }), latitude: Number((e.target as HTMLInputElement).value) }), 'loc-lat')} />
          <input class="input num" type="number" step="0.0001" placeholder={tr('settings.lon')} aria-label={tr('settings.lon')} value={cfg.location?.longitude ?? ''} onInput={(e) => edit((d) => (d.location = { ...(d.location ?? { latitude: 0 }), longitude: Number((e.target as HTMLInputElement).value) }), 'loc-lon')} />
          <button type="button" class="btn ghost small" onClick={() => navigator.geolocation?.getCurrentPosition((p) => edit((d) => (d.location = { ...(d.location ?? {}), latitude: +p.coords.latitude.toFixed(4), longitude: +p.coords.longitude.toFixed(4) })), (err) => notify(err.message, 'error'))}>
            <Icon name="locate-fixed" size={14} /> {tr('settings.useMine')}
          </button>
        </div>
      </Group>
      <Holidays id={`${id}-hol`} />
      <Workday id={`${id}-wd`} />
    </Groups>
  );
}

/** A day of the week by its whole name, in the editor's language (0 = Sunday). */
function weekday(d: number): string {
  // 4 January 2026 was a Sunday.
  return new Intl.DateTimeFormat(uiLanguage(), { weekday: 'long' }).format(new Date(2026, 0, 4 + d));
}

/** Work hours: the days, from and to, the hours due, and the days with other hours. */
function Workday({ id }: { id: string }) {
  const w = config.value!.workday;
  const days = tr('days.short').split(',');
  const byDay = w.byDay ?? {};
  const num = (v: string) => (v.trim() === '' || !Number.isFinite(Number(v)) ? undefined : Math.max(0, Math.min(24, Number(v))));
  const setDay = (day: string, k: 'start' | 'end' | 'hours', v: string) =>
    edit((d) => {
      const o = { ...(d.workday.byDay?.[day] ?? {}) };
      if (k === 'hours') o.hours = num(v);
      else o[k] = v || undefined;
      d.workday.byDay = { ...(d.workday.byDay ?? {}), [day]: JSON.parse(JSON.stringify(o)) };
    }, `wd-${day}-${k}`);
  return (
    <Group id={id} icon="briefcase" title={tr('settings.workday')}>
      <Help text={tr('settings.workdayHint')} />
      <div class="days" role="group" aria-labelledby={id}>
        {weekOrder().map((d) => (
          <button type="button" class={`day ${w.days.includes(d) ? 'on' : ''}`} aria-pressed={w.days.includes(d)} aria-label={weekday(d)} title={weekday(d)} onClick={() => edit((c) => (c.workday.days = c.workday.days.includes(d) ? c.workday.days.filter((x) => x !== d) : [...c.workday.days, d].sort()))}>
            {days[d]}
          </button>
        ))}
      </div>
      <div class="row">
        <label class="muted small" for={`${id}-from`}>{tr('settings.from')}</label>
        <input id={`${id}-from`} class="input" type="time" value={w.start} onInput={(e) => edit((d) => (d.workday.start = (e.target as HTMLInputElement).value), 'wd-s')} />
        <label class="muted small" for={`${id}-to`}>{tr('settings.to')}</label>
        <input id={`${id}-to`} class="input" type="time" value={w.end} onInput={(e) => edit((d) => (d.workday.end = (e.target as HTMLInputElement).value), 'wd-e')} />
      </div>
      <div class="row">
        <label class="muted small" for={`${id}-hours`}>{tr('settings.hours')}</label>
        <input id={`${id}-hours`} class="input num" type="number" min={0} max={24} step={0.25} value={w.hours ?? 8} onInput={(e) => {
          const n = num((e.target as HTMLInputElement).value);
          if (n !== undefined) edit((d) => (d.workday.hours = n), 'wd-h');
        }} />
        <span class="muted small">{tr('unit.hoursShort')}</span>
      </div>
      <Help text={tr('settings.hoursHint')} />
      <h4 class="field-label" id={`${id}-byday`}>{tr('settings.byDay')}</h4>
      <Help text={tr('settings.byDayHint')} />
      {Object.keys(byDay)
        .sort((a, b) => weekOrder().indexOf(Number(a)) - weekOrder().indexOf(Number(b)))
        .map((day) => {
          const name = weekday(Number(day));
          return (
            <div class="row" role="group" aria-label={name}>
              <span class="day on" aria-hidden="true">{days[Number(day)]}</span>
              <input class="input" type="time" value={byDay[day]?.start ?? ''} onInput={(e) => setDay(day, 'start', (e.target as HTMLInputElement).value)} aria-label={labelled(name, tr('settings.from'))} />
              <span class="muted small">–</span>
              <input class="input" type="time" value={byDay[day]?.end ?? ''} onInput={(e) => setDay(day, 'end', (e.target as HTMLInputElement).value)} aria-label={labelled(name, tr('settings.to'))} />
              <input class="input num" type="number" min={0} max={24} step={0.25} placeholder={String(w.hours ?? 8)} value={byDay[day]?.hours ?? ''} onInput={(e) => setDay(day, 'hours', (e.target as HTMLInputElement).value)} aria-label={labelled(name, tr('settings.hours'))} />
              <span class="muted small">{tr('unit.hoursShort')}</span>
              <button type="button" class="icon-btn danger" title={tr('common.delete')} aria-label={t('common.deleteItem', { name })} onClick={() => edit((d) => {
                const next = { ...(d.workday.byDay ?? {}) };
                delete next[day];
                d.workday.byDay = next;
              })}>
                <Icon name="x" size={14} />
              </button>
            </div>
          );
        })}
      {/* A menu, not a select that acts on change: arrows on a closed select change it (Chrome on Windows), and each change added a day. */}
      {weekOrder().some((d) => !(String(d) in byDay)) && (
        <MenuButton
          label={tr('settings.addDay')}
          icon="calendar-plus"
          items={weekOrder().filter((d) => !(String(d) in byDay)).map((d) => ({ id: String(d), label: weekday(d), icon: 'calendar' }))}
          onPick={(day) => edit((d) => (d.workday.byDay = { ...(d.workday.byDay ?? {}), [day]: {} }))}
        />
      )}
    </Group>
  );
}

/**
 * Holidays: the days off, and one more. A holiday is added with its button, not when the date
 * changes: typing a date changes it at each digit of the year (0002, 0020, 0202, 2026), and each
 * change added a holiday.
 */
function Holidays({ id }: { id: string }) {
  const holidays = config.value!.workday.holidays ?? [];
  const [day, setDay] = useState('');
  const ok = /^\d{4}-\d{2}-\d{2}$/.test(day) && Number(day.slice(0, 4)) >= 1970;
  const add = () => {
    if (!ok) return;
    edit((d) => (d.workday.holidays = [...new Set([...(d.workday.holidays ?? []), day])].sort()));
    setDay('');
  };
  return (
    <Group id={id} icon="calendar-x" title={tr('settings.holidays')}>
      <Help text={tr('settings.holidaysHint')} />
      {holidays.length > 0 && (
        <div class="row">
          {holidays.map((h) => (
            <span class="mini-chip">
              {h}
              <button type="button" class="icon-btn" title={tr('common.delete')} aria-label={t('common.deleteItem', { name: h })} onClick={() => edit((d) => (d.workday.holidays = (d.workday.holidays ?? []).filter((x) => x !== h)))}>
                <Icon name="x" size={12} />
              </button>
            </span>
          ))}
        </div>
      )}
      <div class="row">
        <input class="input" type="date" aria-labelledby={id} value={day} onInput={(e) => setDay((e.target as HTMLInputElement).value)} onKeyDown={(e) => e.key === 'Enter' && add()} />
        <button type="button" class="btn ghost small" disabled={!ok} onClick={add}>
          <Icon name="plus" size={14} /> {tr('settings.addHoliday')}
        </button>
      </div>
    </Group>
  );
}

// ---------- Data sources ----------

function SourcesSection({ sources }: { sources: PluginInfo['sources'] }) {
  const [query, setQuery] = useState('');
  const id = useId();
  const hint = sources.some((s) => s.background) ? sentences(tr('settings.sourcesHint'), tr('settings.sourcesBackgroundHint')) : tr('settings.sourcesHint');
  // The failing ones first, as they were on coming here: one that recovers while you fix it stays put.
  const [order] = useState(() => failingFirst(sources, status.value?.sources).map((s) => s.type));
  const at = (type: string) => (order.includes(type) ? order.indexOf(type) : order.length);
  const shown = [...sources].sort((a, b) => at(a.type) - at(b.type)).filter((s) => sourceMatches(s, query));
  return (
    <Groups wide>
      <Group id={`${id}-h`} icon="database" title={tr('settings.sources')}>
        <Help text={hint} />
        {KIOSKO_DEMO && <DemoNote k="sources" />}
        {sources.length === 0 ? (
          <p class="muted small">{tr('settings.sourcesEmpty')}</p>
        ) : (
          <>
            <div class="row sources-filter">
              <Icon name="search" size={15} />
              <input class="input" type="search" placeholder={tr('settings.sourcesFilter')} aria-label={tr('settings.sourcesFilter')} aria-controls={`${id}-list`} value={query} spellcheck={false} onInput={(e) => setQuery((e.target as HTMLInputElement).value)} />
            </div>
            <div id={`${id}-list`} class="sources">
              {shown.map((s) => (
                <SourceRow key={s.type} s={s} />
              ))}
            </div>
            {/* Always in the page, so a screen reader hears it when the filter leaves nothing. */}
            <div class="muted small sources-none" role="status">
              {shown.length ? '' : t('settings.sourcesNoMatch', { q: query.trim() })}
            </div>
          </>
        )}
      </Group>
    </Groups>
  );
}

/**
 * One data source: a line with its name, how often it's read and how it's doing, that opens to
 * its settings. Folded by default (there are a dozen); one that is failing opens by itself.
 */
function SourceRow({ s }: { s: PluginInfo['sources'][number] }) {
  const cfg = config.value!;
  // The default profile's status (older servers say no key).
  const st = sourceState(s.type, status.value?.sources);
  const nProfiles = s.profiles ? Object.keys(cfg.sourceProfiles?.[s.type] ?? {}).length : 0;
  const [open, setOpen] = useState(!!st && !st.ok);
  // Switched on to run with no widget, for its alerts (see SourceDefinition.background).
  const background = !!s.background && cfg.sources[s.type]?.background === true;
  const every = s.intervalMs && fmtMs(st?.intervalMs ?? (cfg.sources[s.type]?.intervalMs as number | undefined) ?? s.intervalMs);
  return (
    <div class={`source-block ${open ? 'open' : ''}`}>
      <button type="button" class="source-head" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Icon name={open ? 'chevron-down' : 'chevron-right'} size={16} />
        <b>{s.name}</b>
        <code class="muted">{s.type}</code>
        {every && <span class="muted small">· {every}</span>}
        {nProfiles > 0 && (
          <span class="source-profiles small" title={tr('profiles.title')}>
            <Icon name="layers" size={13} /> {count('profiles.count', nProfiles + 1)}
          </span>
        )}
        {background && (
          <span class="source-bg small">
            <Icon name="bell-ring" size={13} /> {tr('settings.sourceBackgroundOn')}
          </span>
        )}
        {!open && <span class="source-desc muted small">{s.description}</span>}
        {st && <span class={`status-pill ${st.ok ? 'ok' : 'bad'}`} title={st.error ?? ''}><span class="dot" /> {st.ok ? (st.updatedAt ? clock(st.updatedAt, { seconds: true }) : '…') : st.code === 'sourceCycle' ? t('sources.cycle', st.params ?? {}) : st.error}</span>}
      </button>
      {open && (
        <div class="source-body">
          <p class="muted small">{s.description}</p>
          {(s.reads?.length ?? 0) > 0 && (
            <p class="muted small">
              <Icon name="git-merge" size={13} /> {t('sources.reads', { list: listOf(s.reads!) })}
            </p>
          )}
          {st?.code === 'sourceCycle' && <p class="small warn-text">{t('sources.cycle', st.params ?? {})}</p>}
          {(st?.denied?.length ?? 0) > 0 && <p class="small warn-text">{t('sources.denied', { list: listOf(st!.denied!) })}</p>}
          {s.profiles ? <ProfileTabs s={s} /> : <SchemaForm schema={s.options!} value={cfg.sources[s.type] ?? {}} onChange={(v, k) => edit((d) => (d.sources[s.type] = v), `src-${s.type}-${k}`)} idPrefix={`src-${s.type}`} />}
        </div>
      )}
    </div>
  );
}

// ---------- Integrations ----------

function IntegrationsSection() {
  const id = useId();
  return (
    <Groups>
      <HomeAssistant id={`${id}-ha`} />
      <Push id={`${id}-push`} />
    </Groups>
  );
}

/** The settings of Kiosko as a device in Home Assistant, as a form, and how the link is doing. */
const HA_SCHEMA: JsonSchema = {
  type: 'object',
  properties: {
    enabled: { type: 'boolean', default: false, 'x-ui': { label: { en: 'Show Kiosko in Home Assistant', es: 'Mostrar Kiosko en Home Assistant', de: 'Kiosko in Home Assistant anzeigen', 'zh-Hant': '在 Home Assistant 中顯示 Kiosko', 'zh-Hans': '在 Home Assistant 中显示 Kiosko' } } },
    broker: { type: 'string', default: '', 'x-ui': { label: { en: 'MQTT broker', es: 'Bróker MQTT', de: 'MQTT-Broker', 'zh-Hant': 'MQTT 代理伺服器', 'zh-Hans': 'MQTT 代理服务器' }, placeholder: 'mqtt://homeassistant.local:1883', help: { en: "The one Home Assistant uses (its Mosquitto add-on, usually): mqtt://host:1883, or mqtts:// for TLS.", es: 'El que usa Home Assistant (normalmente su complemento Mosquitto): mqtt://host:1883, o mqtts:// con TLS.', de: 'Der, den Home Assistant verwendet (meist sein Mosquitto-Add-on): mqtt://host:1883 oder mqtts:// für TLS.', 'zh-Hant': "Home Assistant 使用的那一個（通常是它的 Mosquitto 附加元件）：mqtt://host:1883，TLS 則用 mqtts://。", 'zh-Hans': "即 Home Assistant 所用的那个（通常是其 Mosquitto 加载项）：mqtt://host:1883，使用 TLS 时为 mqtts://。" } } },
    username: { type: 'string', default: '', 'x-ui': { label: { en: 'User', es: 'Usuario', de: 'Benutzer', 'zh-Hant': '使用者名稱', 'zh-Hans': '用户名' }, help: { en: 'A Home Assistant user works with the Mosquitto add-on; a dedicated one is better.', es: 'Con el complemento Mosquitto vale un usuario de Home Assistant; mejor uno solo para esto.', de: 'Mit dem Mosquitto-Add-on funktioniert ein Home-Assistant-Benutzer; ein eigener ist besser.', 'zh-Hant': '搭配 Mosquitto 附加元件時，可以使用 Home Assistant 的使用者；最好另建一個專用的。', 'zh-Hans': '配合 Mosquitto 加载项时可以使用 Home Assistant 用户；最好单独建一个专用用户。' } } },
    password: { type: 'string', default: '', 'x-ui': { label: { en: 'Password', es: 'Contraseña', de: 'Passwort', 'zh-Hant': '密碼', 'zh-Hans': '密码' }, secret: true } },
    nodeId: { type: 'string', default: 'kiosko', 'x-ui': { advanced: true, label: { en: 'Id in the topics', es: 'Id en los temas', de: 'ID in den Topics', 'zh-Hant': '主題中的 ID', 'zh-Hans': '主题中的 ID' }, help: { en: 'kiosko/<id>/…: change it if two machines run Kiosko.', es: 'kiosko/<id>/…: cámbialo si dos máquinas tienen Kiosko.', de: 'kiosko/<id>/…: ändern, wenn Kiosko auf zwei Rechnern läuft.', 'zh-Hant': 'kiosko/<id>/…：如果有兩台電腦都在執行 Kiosko，請更改此值。', 'zh-Hans': 'kiosko/<id>/…：如果有两台机器都在运行 Kiosko，请修改此值。' } } },
    discoveryPrefix: { type: 'string', default: 'homeassistant', 'x-ui': { advanced: true, label: { en: 'Discovery prefix', es: 'Prefijo de descubrimiento', de: 'Discovery-Präfix', 'zh-Hant': '探索前綴', 'zh-Hans': '发现前缀' }, help: { en: "Home Assistant's, unless you changed it.", es: 'El de Home Assistant, salvo que lo cambiaras.', de: 'Der von Home Assistant, sofern du ihn nicht geändert hast.', 'zh-Hant': "沿用 Home Assistant 的設定，除非你改過。", 'zh-Hans': "沿用 Home Assistant 的设置，除非你改过。" } } },
  },
};

function HomeAssistant({ id }: { id: string }) {
  const cfg = config.value!;
  const st = status.value?.homeassistant;
  const value = cfg.homeassistant ?? { enabled: false, broker: '', discoveryPrefix: 'homeassistant', nodeId: 'kiosko' };
  return (
    <Group
      id={id}
      icon="house"
      title={tr('settings.ha')}
      after={
        st?.enabled && (
          <span class={`status-pill ${st.state === 'connected' ? 'ok' : st.state === 'error' ? 'bad' : ''}`} title={st.error ?? ''} style="margin-left:auto">
            <span class="dot" /> {st.state === 'connected' ? tr('settings.haConnected') : st.state === 'error' ? st.error : tr('settings.haConnecting')}
          </span>
        )
      }
    >
      <Help text={tr('settings.haHint')} />
      <SchemaForm schema={HA_SCHEMA} value={value as unknown as Record<string, unknown>} onChange={(v, k) => edit((d) => (d.homeassistant = v as unknown as NonNullable<typeof d.homeassistant>), `ha-${k}`)} idPrefix="ha" />
    </Group>
  );
}

/** A push name: what goes in its URL (the server and the config check the same). */
const PUSH_NAME = /^[a-z0-9][a-z0-9_-]{0,39}$/;

/** A random token for a push name: 24 bytes, base64url (32 characters). */
export function newPushToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(24));
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** The command that pushes to `name` from this computer. */
export function pushCurl(origin: string, name: string, token: string): string {
  return `curl -X POST -H 'Authorization: Bearer ${token}' -H 'Content-Type: application/json' -d '{"value": 42, "text": "Hello"}' ${origin}/api/push/${name}`;
}

/** Integrations → Push: the names scripts push to, each with its URL, token and a curl to try it. */
function Push({ id }: { id: string }) {
  const hooks = config.value!.push?.hooks ?? [];
  const seen = status.value?.push ?? [];
  const [name, setName] = useState('');
  const [shown, setShown] = useState<string | null>(null);
  const origin = location.origin;
  const clean = name.trim().toLowerCase();
  const problem = !clean ? null : !PUSH_NAME.test(clean) ? tr('settings.pushBadName') : hooks.some((h) => h.name === clean) ? tr('settings.pushTaken') : null;
  const add = () => {
    if (!clean || problem) return;
    edit((d) => (d.push = { hooks: [...(d.push?.hooks ?? []), { name: clean, token: newPushToken() }] }));
    setName('');
    setShown(clean);
  };
  const copy = (text: string) => void navigator.clipboard?.writeText(text).then(() => notify(tr('wiz.copied'), 'ok'), () => undefined);
  return (
    <Group
      id={id}
      icon="webhook"
      title={tr('settings.push')}
      after={
        <a class="btn ghost small" style="margin-left:auto;text-transform:none;letter-spacing:normal" href={restGuideUrl()} target="_blank" rel="noreferrer">
          <Icon name="book-open" size={13} /> {tr('settings.pushGuide')}
        </a>
      }
    >
      <div>
        <Help text={tr('settings.pushHint')} />
        {/* Not folded: it says why a script on another machine is refused. */}
        <p class="muted small">{t('settings.pushLocal', { host: location.host })}</p>
        <p class="muted small">
          {tr('settings.pushCall')}{' '}
          <a class="mono" href={`${origin}/call/`} target="_blank" rel="noreferrer">
            {`${origin}/call/`}
          </a>
        </p>
        {!hooks.length && <p class="muted small">{tr('settings.pushNone')}</p>}
        {hooks.map((h) => {
          const at = seen.find((x) => x.name === h.name)?.at ?? null;
          const open = shown === h.name;
          const url = `${origin}/api/push/${h.name}`;
          const curl = pushCurl(origin, h.name, h.token);
          return (
            <div class="push-hook" key={h.name} role="group" aria-label={h.name}>
              <div class="row push-head">
                <b class="mono">{h.name}</b>
                <span class={`status-pill ${at ? 'ok' : ''}`}>
                  <span class="dot" /> {at ? t('settings.pushLast', { time: clock(at, { seconds: true }) }) : tr('settings.pushNever')}
                </span>
                <span style="margin-left:auto" />
                <button type="button" class="btn ghost small" onClick={() => setShown(open ? null : h.name)}>
                  <Icon name={open ? 'eye-off' : 'eye'} size={13} /> {tr(open ? 'settings.pushHide' : 'settings.pushShow')}
                </button>
                <button type="button" class="btn ghost small" onClick={() => {
                  edit((d) => {
                    const x = d.push?.hooks.find((y) => y.name === h.name);
                    if (x) x.token = newPushToken();
                  });
                  setShown(h.name);
                  notify(tr('settings.pushRegenerated'), 'ok');
                }}>
                  <Icon name="refresh-cw" size={13} /> {tr('settings.pushRegenerate')}
                </button>
                <button type="button" class="icon-btn danger" title={tr('common.delete')} aria-label={t('common.deleteItem', { name: h.name })} onClick={() => {
                  if (!confirm(t('settings.pushDeleteConfirm', { name: h.name }))) return;
                  edit((d) => {
                    if (d.push) d.push.hooks = d.push.hooks.filter((y) => y.name !== h.name);
                  });
                }}>
                  <Icon name="trash-2" size={14} />
                </button>
              </div>
              <div class="row push-line">
                <span class="muted small">URL</span>
                <code class="mono push-code">{url}</code>
                <button type="button" class="icon-btn" title={tr('wiz.copy')} aria-label={labelled(tr('wiz.copy'), 'URL')} onClick={() => copy(url)}>
                  <Icon name="copy" size={13} />
                </button>
              </div>
              <div class="row push-line">
                <span class="muted small">{tr('settings.pushToken')}</span>
                <code class="mono push-code">{open ? h.token : '•'.repeat(16)}</code>
                <button type="button" class="icon-btn" title={tr('wiz.copy')} aria-label={labelled(tr('wiz.copy'), tr('settings.pushToken'))} onClick={() => copy(h.token)}>
                  <Icon name="copy" size={13} />
                </button>
              </div>
              <label class="check small">
                <input type="checkbox" checked={!!h.alerts} onChange={(e) => {
                  const on = (e.target as HTMLInputElement).checked;
                  edit((d) => {
                    const x = d.push?.hooks.find((y) => y.name === h.name);
                    if (!x) return;
                    if (on) x.alerts = true;
                    else delete x.alerts;
                  });
                }} /> {tr('settings.pushAlerts')}
              </label>
              {open && (
                <div class="push-try">
                  <span class="muted small">{tr('settings.pushTry')}</span>
                  <div class="row push-line">
                    <pre class="code push-curl">{curl}</pre>
                    <button type="button" class="icon-btn" title={tr('wiz.copy')} aria-label={labelled(tr('wiz.copy'), 'curl')} onClick={() => copy(curl)}>
                      <Icon name="copy" size={13} />
                    </button>
                  </div>
                </div>
              )}
            </div>
          );
        })}
        <div class="row">
          <input class="input" placeholder={tr('settings.pushNamePh')} aria-label={tr('settings.pushNamePh')} value={name} spellcheck={false} onInput={(e) => setName((e.target as HTMLInputElement).value)} onKeyDown={(e) => e.key === 'Enter' && add()} />
          <button type="button" class="ks-button" disabled={!clean || !!problem} onClick={add}>
            <Icon name="plus" size={14} /> {tr('settings.pushAdd')}
          </button>
        </div>
        {problem && <p class="small push-problem">{problem}</p>}
      </div>
    </Group>
  );
}

// ---------- General ----------

function GeneralSection() {
  const cfg = config.value!;
  const id = useId();
  return (
    <Groups>
      <Group id={`${id}-lang`} icon="languages" title={tr('settings.language')}>
        <LanguagePicker labelledby={`${id}-lang`} />
      </Group>
      <Group id={`${id}-look`} icon="sun-moon" title={tr('settings.editorTheme')}>
        <Segmented
          labelledby={`${id}-look`}
          value={uiTheme.value}
          options={[
            { v: 'dark', label: (<><Icon name="moon" size={13} /> {tr('settings.dark')}</>) },
            { v: 'light', label: (<><Icon name="sun" size={13} /> {tr('settings.light')}</>) },
          ]}
          onPick={setUiTheme}
        />
      </Group>
      <Group id={`${id}-setup`} icon="wand-sparkles" title={tr('wiz.settingsTitle')}>
        <Help text={tr('wiz.settingsHint')} />
        <div class="row">
          <button type="button" class="ks-button" onClick={() => openWizard()}>
            <Icon name="sparkles" size={15} /> {tr('wiz.run')}
          </button>
        </div>
        {!KIOSKO_DEMO && (
          <>
            <div class="field field-row">
              <Toggle id={`${id}-boot`} checked={cfg.bootAnimation !== false} onChange={(v) => edit((d) => (v ? delete d.bootAnimation : (d.bootAnimation = false)))} />
              <label for={`${id}-boot`}>{tr('wiz.bootAnimation')}</label>
            </div>
            <Help text={tr('wiz.bootAnimationHint')} />
          </>
        )}
      </Group>
      {!KIOSKO_DEMO && (
        <Group id={`${id}-report`} icon="bug" title={tr('report.title')}>
          <Help text={tr('report.hint')} />
          <div class="row">
            <ReportButton class="ks-button" />
          </div>
        </Group>
      )}
    </Groups>
  );
}

function LanguagePicker({ labelledby }: { labelledby: string }) {
  const { current, choose, options } = languageChoice();
  // A row of buttons holds a few languages; more go in a list.
  if (options.length > 5)
    return (
      <select class="input" value={current} onChange={(e) => choose((e.target as HTMLSelectElement).value)} aria-labelledby={labelledby}>
        {options.map(([v, l]) => (
          <option value={v} lang={v === 'auto' ? undefined : v}>{l}</option>
        ))}
      </select>
    );
  return <Segmented labelledby={labelledby} value={current} options={options.map(([v, l]) => ({ v, label: l, ...(v === 'auto' ? {} : { lang: v }) }))} onPick={choose} />;
}

// ---------- Advanced ----------

function AdvancedSection() {
  const a = app.value!;
  const id = useId();
  return (
    <Groups>
      <Threads id={`${id}-threads`} />
      <Group id={`${id}-files`} icon="folder" title={tr('settings.files')}>
        <dl class="paths">
          <dt>{tr('settings.configFile')}</dt>
          <dd class="mono">{a.paths.config}</dd>
          <dt>{tr('nav.plugins')}</dt>
          <dd class="mono">{a.paths.plugins}</dd>
        </dl>
        <p class="muted small">
          Kiosko {a.version} · {a.platform}
        </p>
      </Group>
      <Group id={`${id}-import`} icon="arrow-right-left" title={tr('settings.import')}>
        <Help text={tr('settings.importHint')} />
        <pre class="code">kiosko import-aimonitor --write</pre>
      </Group>
    </Groups>
  );
}

/** Painting each screen in its own thread: the setting, and what it costs now (memory, the main thread's load, real fps). */
function Threads({ id }: { id: string }) {
  const cfg = config.value!;
  const st = status.value;
  return (
    <Group id={id} icon="cpu" title={tr('settings.threads')}>
      <Help text={tr('settings.threadsHint')} />
      <Segmented
        labelledby={id}
        value={cfg.threads ?? 'auto'}
        options={[
          { v: 'auto', label: tr('settings.auto') },
          { v: 'always', label: tr('threads.always') },
          { v: 'never', label: tr('threads.never') },
        ]}
        onPick={(v) => edit((d) => (v === 'auto' ? delete d.threads : (d.threads = v)))}
      />
      {/* Not in the browser demo: nothing runs there to measure. */}
      {st?.threads && st.threads.rssBytes > 0 && (
        <>
          <p class="muted small">{t('settings.threadsNow', { cores: st.threads.cores, load: Math.round((st.mainLoad ?? 0) * 100), mem: megabytes(st.threads.rssBytes) })}</p>
          <ul class="thread-list small">
            {st.screens.map((x) => (
              <li>
                <b>{x.name}</b>: {x.thread ? threadText(x.thread) : tr('threads.main')}
                {x.frames && x.thread?.why !== 'off' ? ` · ${new Intl.NumberFormat(uiLanguage()).format(x.frames.fps)} fps` : ''}
              </li>
            ))}
          </ul>
        </>
      )}
    </Group>
  );
}
