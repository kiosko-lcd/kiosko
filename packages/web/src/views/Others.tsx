/** Plugins, Settings and Activity views. */
import { typed } from '../forms/ime.ts';
import { useState } from 'preact/hooks';
import { api, type AppState, type JobInfo, type JobStatusInfo, type JsonSchema, type PluginInfo } from '../api.ts';
import { SchemaForm, Toggle } from '../forms/SchemaForm.tsx';
import { ThemeSchedule } from '../forms/ThemeSchedule.tsx';
import { TabLinks, type TabLink } from '../forms/Tabs.tsx';
import { MenuButton } from '../forms/MenuButton.tsx';
import { ProfileTabs } from '../editor/Profiles.tsx';
import { Icon } from '../icons.tsx';
import { localize, pickLocale } from '@kiosko/sdk/i18n';
import { risesRed, themeById, withTrend } from '@kiosko/sdk/theme';
import { openWizard } from '../wizard/Wizard.tsx';
import { UI_LANGUAGES, aside, clock, count, dateTime, errorText, fmtMs, labelled, listOf, restGuideUrl, sentences, t, tr, uiLanguage, weekOrder } from '../i18n.ts';
import { app, config, edit, logs, notify, serverChange, setUiTheme, status, uiTheme } from '../store.ts';
import { DemoNote } from '../demo/ui.tsx';
import { StoreSheet, StoreView } from './Store.tsx';
import { route } from '../store.ts';
import { KioskoCard, kioskoCount } from './KioskoUpdate.tsx';
import { Resources } from '../resources.tsx';

/** Runs a plugin action, shows how it went and takes the new state. */
async function pluginAction(run: () => Promise<AppState | { state: AppState; problem: string | null }>, done: string): Promise<void> {
  try {
    const r = await serverChange(run);
    const problem = 'problem' in r ? r.problem : null;
    notify(problem ?? done, problem ? 'error' : 'ok');
  } catch (err) {
    notify(errorText(err), 'error');
  }
}

const PERMISSION_ICONS: Record<keyof PluginInfo['permissions'], string> = { network: 'globe', exec: 'square-terminal', files: 'folder-open', devices: 'usb', sources: 'git-merge', screens: 'monitor', env: 'variable' };

/** Why a plugin was not loaded, in the user's language when the server said which reason it was. */
export function refusedText(r: AppState['refused'][number]): string {
  const p = r.params ?? {};
  if (r.code === 'capabilities') return t(p.kiosko ? 'plugins.refused.capabilities' : 'plugins.refused.capabilitiesNewer', p);
  if (r.code === 'sdk' || r.code === 'os' || r.code === 'cycle') return t(`plugins.refused.${r.code}`, p);
  return r.reason;
}

/** How a job is scheduled: "Every 1 h · Every day at 03:30". */
const jobSchedule = (j: JobInfo) => [j.everyMs ? t('jobs.every', { d: fmtMs(j.everyMs) }) : '', j.at.length ? t('jobs.at', { times: listOf(j.at) }) : ''].filter(Boolean).join(' · ');

/** A time as short as it can be told: the clock today, the date and the clock otherwise. */
function when(at: number): string {
  return new Date(at).toDateString() === new Date().toDateString() ? clock(at) : dateTime(at);
}

/** How its last run went, in a few words. */
function jobLast(st: JobStatusInfo | undefined): { text: string; level: 'ok' | 'bad' | 'none' } {
  if (st?.running) return { text: tr('jobs.running'), level: 'none' };
  const r = st?.lastRun;
  if (!r) return { text: tr('jobs.never'), level: 'none' };
  const what = r.ok ? (r.summary ? localize(r.summary, uiLanguage()) : tr('jobs.ok')) : r.timedOut ? tr('jobs.timedOut') : t('jobs.failed', { error: r.error ?? '' });
  return { text: labelled(t('jobs.last', { when: when(r.at) }), what), level: r.ok ? 'ok' : 'bad' };
}

/** A plugin's background jobs, each with its switch (off until the user turns it on), its last run and its next. */
function PluginJobs({ p }: { p: PluginInfo }) {
  if (!p.jobs?.length) return null;
  return (
    <div class="plugin-jobs">
      <div class="plugin-jobs-head">
        <Icon name="calendar-clock" size={14} /> <b>{tr('jobs.title')}</b>
      </div>
      <p class="muted small">{tr('jobs.hint')}</p>
      {p.jobs.map((j) => {
        const st = status.value?.jobs?.find((x) => x.type === j.type);
        const on = config.value?.plugins.jobs?.[j.type] === true;
        const last = jobLast(st);
        return (
          <div class={`job-row ${on ? 'on' : ''}`}>
            <div class="job-head">
              <b>{j.name}</b>
              <span title={tr('jobs.toggleHelp')}>
                <Toggle checked={on} onChange={(v) => void pluginAction(() => api.setJobEnabled(j.type, v), labelled(j.name, tr(v ? 'jobs.on' : 'jobs.off')))} />
              </span>
            </div>
            <div class="muted small">{jobSchedule(j)}</div>
            {j.description && <div class="muted small">{j.description}</div>}
            <div class={`job-line small ${last.level}`} title={st?.lastRun?.error ?? ''}>
              <span class="dot" /> {last.text}
            </div>
            <div class="job-line small muted">{on ? (st?.nextAt ? t('jobs.next', { when: when(st.nextAt) }) : '') : tr('jobs.off')}</div>
            {(st?.failures ?? 0) > 1 && <div class="small warn-text">{t('jobs.failures', { n: st!.failures })}</div>}
            {st?.problem && <div class="small warn-text">{t('jobs.problem', { problem: st.problem })}</div>}
          </div>
        );
      })}
    </div>
  );
}

/**
 * A third-party plugin's audit: its code read without running it, against
 * what it declares. Green when nothing undeclared was found, amber with what
 * it uses without saying so; the details in the tooltip.
 */
function AuditBadge({ p }: { p: PluginInfo }) {
  const a = p.audit;
  if (!a) return null;
  const kinds = (list: string[]) => listOf(list.map((k) => tr(`audit.kind.${k}` as Parameters<typeof tr>[0])));
  const bad = a.undeclared.length > 0;
  const details = a.findings.filter((f) => f.level === 'warn').map((f) => `${tr(`audit.kind.${f.kind}` as Parameters<typeof tr>[0])}: ${f.items.slice(0, 4).join(', ')}`);
  const title = sentences(tr('audit.help'), ...(bad ? details : []));
  return (
    <div class={`audit-badge ${bad ? 'warn' : 'ok'}`} title={title}>
      <Icon name={bad ? 'shield-alert' : 'shield-check'} size={13} /> {bad ? t('audit.undeclared', { what: kinds(a.undeclared) }) : tr('audit.ok')}
    </div>
  );
}

/** What a plugin says it does on the machine, as chips: "Internet: api.github.com", "Runs: nvidia-smi". */
function Permissions({ p }: { p: PluginInfo }) {
  const entries = (Object.keys(PERMISSION_ICONS) as (keyof PluginInfo['permissions'])[]).filter((k) => p.permissions[k]?.length);
  if (!entries.length) return null;
  const what = (v: string) => (v === 'user' ? tr('perm.user') : v === 'lan' ? tr('perm.lan') : v);
  return (
    <div class="plugin-perms">
      {entries.map((k) => (
        <span class="perm-chip" title={sentences(tr(`perm.${k}Help`), listOf(p.permissions[k]!.map(what)))}>
          <Icon name={PERMISSION_ICONS[k]} size={12} /> {labelled(tr(`perm.${k}`), listOf(p.permissions[k]!.map(what)))}
        </span>
      ))}
    </div>
  );
}

/**
 * A third-party plugin's process of its own (core's isolation/): the switch,
 * what it is let do there, and how it is doing; or why this Node can't.
 */
function Isolation({ p }: { p: PluginInfo }) {
  const a = app.value!;
  const [busy, setBusy] = useState(false);
  const support = a.isolation;
  if (!support || KIOSKO_DEMO) return null;
  // It brings screens: those talk to hardware and the LAN themselves, so it runs here (and the sandbox still fences them).
  if (p.isolationNote === 'devices') {
    return (
      <p class="iso-line muted small" title={tr('iso.devicesHelp')}>
        <Icon name="monitor" size={13} /> {tr('iso.devices')}
      </p>
    );
  }
  if (!support.available) {
    return (
      <p class="iso-line muted small">
        <Icon name="box" size={13} /> {t('iso.unavailable', { why: support.reason ?? support.node })}
      </p>
    );
  }
  const iso = p.isolation;
  const on = !!iso && iso.state !== 'closed';
  const g = iso?.grant;
  const extra = g?.declared ?? [];
  const lines = g
    ? [
        g.network === 'fenced' ? tr('iso.netFenced') : g.network === 'open' ? tr('iso.netOpen') : t('iso.netUnfenced', { node: support.node }),
        g.exec ? tr('iso.execYes') : tr('iso.execNo'),
        extra.length ? t('iso.filesMore', { n: extra.length }) : tr('iso.filesOwn'),
      ]
    : [];
  const state = !iso ? '' : iso.state === 'running' ? (iso.capMb ? t('iso.runningCap', { mb: Math.round(iso.rss / 1048576), cap: iso.capMb }) : t('iso.running', { mb: Math.round(iso.rss / 1048576) })) : iso.state === 'failed' ? t('iso.failed', { why: iso.lastError ?? '' }) : iso.state === 'restarting' ? tr('iso.restarting') : tr('iso.starting');
  return (
    <div class={`iso-line ${on ? 'on' : ''}`}>
      <div class="iso-head">
        <Icon name={on ? 'box' : 'square-dashed'} size={13} />
        <span title={tr('iso.help')}>{tr('iso.title')}</span>
        {on && <span class={`pill iso-state ${iso!.state}`}>{state}</span>}
        <div class="tb-spacer" />
        <Toggle checked={on} onChange={async (v) => {
          if (busy) return;
          setBusy(true);
          await pluginAction(() => api.setPluginIsolated(p.id, v), tr(v ? 'iso.toastOn' : 'iso.toastOff'));
          setBusy(false);
        }} />
      </div>
      {on ? <p class="muted small" title={extra.join('\n')}>{sentences(...lines.map((l) => `${l}.`))}</p> : <p class="muted small">{tr('iso.off')}</p>}
    </div>
  );
}

/** What a permission list says, in one line ("Internet: b.dev · Runs: git"). */
const permissionsLine = (p: PluginInfo['permissions']) =>
  (Object.keys(PERMISSION_ICONS) as (keyof PluginInfo['permissions'])[])
    .filter((k) => p[k]?.length)
    .map((k) => labelled(tr(`perm.${k}`), listOf(p[k]!)))
    .join(' · ');

/** Newer versions on npm: Kiosko itself, and every plugin, with Update and Update all. */
function Updates() {
  const a = app.value!;
  const u = a.updates;
  const [busy, setBusy] = useState<string | null>(null);
  if (KIOSKO_DEMO || !u) return null;
  const ready = u.plugins.filter((p) => p.version);
  const blocked = u.plugins.filter((p) => !p.version && p.blocked);
  const nameOf = (id: string) => a.catalog.find((p) => p.id === id)?.name ?? id;
  const update = async (id: string): Promise<void> => {
    setBusy(id);
    try {
      const r = await serverChange(() => api.updatePlugin(id));
      if (r.problem) notify(tr(r.rolledBack ? 'updates.rolledBack' : 'updates.failed').replace('{name}', nameOf(id)).replace('{why}', r.problem), 'error');
      else if (r.addedPermissions && Object.keys(r.addedPermissions).length) notify(tr('updates.morePermissions').replace('{name}', nameOf(id)).replace('{v}', r.version).replace('{what}', permissionsLine(r.addedPermissions)), 'ok');
      else notify(tr('updates.done').replace('{name}', nameOf(id)).replace('{v}', r.version), 'ok');
    } catch (err) {
      notify(errorText(err), 'error');
    } finally {
      setBusy(null);
    }
  };
  return (
    <>
      <KioskoCard />
      {(ready.length > 0 || blocked.length > 0) && (
        <section class="card updates">
          <div class="card-head">
            <h3>
              <Icon name="circle-arrow-up" size={16} /> {tr('updates.title')}
            </h3>
            <div class="tb-spacer" />
            {ready.length > 1 && (
              <button class="btn small primary" disabled={!!busy} onClick={async () => {
                for (const p of ready) await update(p.id);
              }}>
                {tr('updates.all')}
              </button>
            )}
          </div>
          {ready.map((p) => (
            <div class="update-item">
              <b>{nameOf(p.id)}</b>
              <span class="mono muted">{p.current} → {p.version}</span>
              {p.blocked && <span class="muted small">{tr('updates.notLatest').replace('{latest}', p.latest)}</span>}
              <div class="tb-spacer" />
              <button class="btn small primary" disabled={!!busy} onClick={() => update(p.id)}>
                <Icon name={busy === p.id ? 'loader' : 'download'} size={13} /> {busy === p.id ? tr('updates.updating') : tr('updates.update')}
              </button>
            </div>
          ))}
          {blocked.map((p) => (
            <div class="update-item muted">
              <b>{nameOf(p.id)}</b>
              <span class="mono">{p.current} · {p.latest}</span>
              <span class="small">{p.unlockedBy ? t('updates.needsKiosko', { v: p.unlockedBy }) : p.blocked}</span>
            </div>
          ))}
          <p class="muted small">{t('updates.checked', { at: dateTime(u.checkedAt) })}</p>
        </section>
      )}
    </>
  );
}

/**
 * The Plugins page: what is installed, the store (the same catalogue as
 * kioskolcd.dev/store/), and updates. `#/plugins/store/<id>` opens a
 * plugin's page in the store.
 */
export function Plugins() {
  const a = app.value!;
  // `plugins/store/<id>`, `plugins/store?cat=time`: the address after the view, without its query.
  const parts = route.value.split('?')[0]!.split('/');
  const tab = parts[1] === 'store' ? 'store' : parts[1] === 'updates' ? 'updates' : 'installed';
  const updates = KIOSKO_DEMO ? 0 : (a.updates?.plugins.filter((p) => p.version).length ?? 0) + kioskoCount();
  // Links, not tabs: each is a page of its own (the store has a page per plugin), linked to from
  // elsewhere (the update notice, the setup, kioskolcd.dev's "Open in Kiosko"), with Back.
  const links: TabLink[] = [
    { href: '#/plugins', label: tr('plugins.tabInstalled'), current: tab === 'installed', badge: { text: String(a.catalog.length) } },
    { href: '#/plugins/store', label: tr('plugins.tabStore'), current: tab === 'store' },
    { href: '#/plugins/updates', label: tr('plugins.tabUpdates'), current: tab === 'updates', badge: updates ? { text: String(updates) } : null },
  ];
  return (
    <div class="page-view">
      <header class="view-head">
        <div>
          <h1>{tr('plugins.title')}</h1>
          <p class="muted">{tr('plugins.subtitle')}</p>
        </div>
      </header>
      {a.restartNeeded && (
        <div class="banner warn">
          <Icon name="rotate-ccw" size={16} /> {tr('plugins.restart')}
        </div>
      )}
      <TabLinks label={tr('plugins.title')} links={links} />
      {tab === 'store' ? parts[2] ? <StoreSheet id={decodeURIComponent(parts[2])} /> : <StoreView /> : tab === 'updates' ? <UpdatesTab /> : <InstalledPlugins />}
    </div>
  );
}

function UpdatesTab() {
  const u = app.value!.updates;
  const any = !!u && (u.kiosko || u.plugins.length > 0);
  return (
    <>
      <Updates />
      {!any && (
        <p class="muted">
          {tr('updates.none')} {u ? t('updates.checked', { at: dateTime(u.checkedAt) }) : ''}
        </p>
      )}
    </>
  );
}

function InstalledPlugins() {
  const a = app.value!;
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const isOfficial = (id: string) => (a.official ?? []).find((o) => o.id === id);
  // Installed in the plugins folder (npm or a link): the ones that can be reloaded and removed here.
  const ownFolder = (p: PluginInfo) => !p.builtin && !p.origin.startsWith('npm:');
  const install = async (spec: string) => {
    setBusy(true);
    await pluginAction(() => api.install(spec), tr('toast.installed'));
    setBusy(false);
  };
  const [copied, setCopied] = useState(false);
  const snippet = `// ${a.paths.plugins}/hello/index.js
import { definePlugin, defineWidget, t } from '@kiosko/sdk';

export default definePlugin({
  id: 'hello', name: 'Hello', version: '1.0.0',
  widgets: [defineWidget({
    id: 'greeting', name: 'Greeting', icon: 'hand',
    options: t.object({ who: t.string({ default: 'world' }) }),
    render(g, { box, options, theme, kit }) {
      kit.drawTracked(g, \`Hello, \${options.who}!\`, box.x, box.y + 40,
        { size: 36, family: theme.fonts.sans, color: theme.colors.ink });
    },
  })],
});`;
  return (
    <>
      {(status.value?.problems.length ?? 0) > 0 && (
        <div class="banner error">
          <b>{tr('plugins.problems')}</b>
          {status.value!.problems.map((p) => (
            <div class="mono small">
              {p.origin}: {p.message}
            </div>
          ))}
        </div>
      )}
      {(a.refused ?? []).length > 0 && (
        <section class="card refused">
          <h3>
            <Icon name="circle-slash" size={16} /> {tr('plugins.refused')}
          </h3>
          <p class="muted small">{tr('plugins.refusedHint')}</p>
          {a.refused.map((r) => (
            <div class="refused-item">
              <b class="mono">{r.id ?? r.origin}</b>
              {r.version && <span class="muted mono"> v{r.version}</span>}
              <span class="muted small" title={r.reason}> · {refusedText(r)}</span>
            </div>
          ))}
        </section>
      )}
      <div class="plugin-grid">
        {a.catalog.map((p) => (
          <article class={`card plugin-card ${p.enabled ? '' : 'disabled'}`}>
            <div class="card-head">
              <span class="plugin-icon">
                <Icon name={p.icon ?? 'puzzle'} size={20} />
              </span>
              {/* Its name gets the width (German ones are long); what it is goes under it. */}
              <div class="plugin-title">
                <b>{p.name}</b>
                <small class="muted">
                  <span class="mono">{p.id} · v{p.version}</span>
                  {p.builtin && <span class="pill">{tr('plugins.builtin')}</span>}
                  {!p.builtin && (a.official ?? []).some((o) => o.id === p.id) && <span class="pill official-pill">{tr('plugins.officialShort')}</span>}
                  {a.updates?.plugins.find((x) => x.id === p.id && x.version) && <span class="pill update-pill" title={tr('updates.title')}>v{a.updates.plugins.find((x) => x.id === p.id)!.version}</span>}
                </small>
              </div>
              <div class="tb-spacer" />
              <Toggle checked={p.enabled} onChange={(v) => void serverChange(() => api.setPluginEnabled(p.id, v))} />
            </div>
            <p class="muted small">{p.description}</p>
            <div class="plugin-meta muted small">
              {p.author && <span><Icon name="user" size={12} /> {p.author}</span>}
              {p.license && <span><Icon name="scale" size={12} /> {p.license}</span>}
              {p.sdk && <span title={tr('plugins.sdkHelp')}><Icon name="plug" size={12} /> API {p.sdk}</span>}
              {(p.repository ?? p.homepage) && (
                <a href={(p.repository ?? p.homepage)!.replace(/^git\+/, '').replace(/\.git$/, '')} target="_blank" rel="noopener noreferrer">
                  <Icon name="external-link" size={12} /> {tr('plugins.source')}
                </a>
              )}
            </div>
            <Permissions p={p} />
            <Resources r={p.resources} />
            <PluginJobs p={p} />
            <AuditBadge p={p} />
            {!p.builtin && !isOfficial(p.id) && <Isolation p={p} />}
            {p.requires.filter((r) => !r.ok).map((r) => (
              <div class="plugin-needs">
                <Icon name="triangle-alert" size={13} /> {tr('plugins.needs')} <span class="mono">{r.type}</span>
                {isOfficial(r.plugin) && !a.catalog.some((x) => x.id === r.plugin) && (
                  <button class="btn small ghost" disabled={busy || KIOSKO_DEMO} onClick={() => install(isOfficial(r.plugin)!.npm)}>
                    <Icon name="download" size={12} /> {tr('plugins.installIt').replace('{id}', r.plugin)}
                  </button>
                )}
              </div>
            ))}
            <div class="plugin-stats">
              {p.widgets.length > 0 && <span>{count('plugins.widgets', p.widgets.length)}</span>}
              {p.sources.length > 0 && <span>{count('plugins.sources', p.sources.length)}</span>}
              {p.interludes.length > 0 && <span>{count('plugins.interludes', p.interludes.length)}</span>}
            </div>
            {/* Its texts fall back to English for this user: say so before they wonder. */}
            {p.languages.length > 0 && !pickLocale(p.languages, uiLanguage()) && (
              <p class="muted small" title={p.languages.join(', ')}>
                <Icon name="languages" size={13} /> {t('plugins.notYourLanguage', { languages: listOf(p.languages) })}
              </p>
            )}
            <div class="plugin-widgets">
              {p.widgets.map((w) => (
                <span class="mini-chip" title={w.description}>
                  <Icon name={w.icon ?? 'puzzle'} size={12} /> {w.name}
                </span>
              ))}
              {p.interludes.map((w) => (
                <span class="mini-chip" title={w.description}>
                  <Icon name={w.icon ?? 'clapperboard'} size={12} /> {w.name}
                </span>
              ))}
            </div>
            {ownFolder(p) && !KIOSKO_DEMO && (
              <div class="plugin-actions">
                <button class="btn ghost small" title={tr('plugins.reloadHelp')} onClick={() => pluginAction(() => api.reloadPlugin(p.id), tr('toast.reloaded'))}>
                  <Icon name="refresh-cw" size={13} /> {tr('plugins.reload')}
                </button>
                <button class="btn ghost small danger" onClick={() => {
                  if (confirm(tr('plugins.removeConfirm').replace('{name}', p.name))) void pluginAction(() => api.removePlugin(p.id), tr('toast.removed'));
                }}>
                  <Icon name="trash-2" size={13} /> {tr('plugins.remove')}
                </button>
              </div>
            )}
          </article>
        ))}
      </div>
      <div class="grid-2 gap-lg">
        <section class="card">
          <h3>
            <Icon name="package-plus" size={16} /> {tr('plugins.install')}
          </h3>
          <p class="muted small">{tr('plugins.installWarn')}</p>
          {KIOSKO_DEMO ? (
            <>
              <DemoNote k="installHint" />
              <div class="row">
                <input class="input mono" placeholder={tr('plugins.installPh')} disabled />
                <button class="btn primary" disabled>{tr('common.add')}</button>
              </div>
            </>
          ) : <form class="row" onSubmit={async (e) => {
            e.preventDefault();
            if (!name.trim()) return;
            await install(name.trim());
            setName('');
          }}>
            <input class="input mono" placeholder={tr('plugins.installPh')} value={name} onInput={(e) => setName((e.target as HTMLInputElement).value)} />
            <button class="btn primary" disabled={busy}>
              {busy ? tr('plugins.installing') : tr('common.add')}
            </button>
          </form>}
        </section>
        <section class="card">
          <h3>
            <Icon name="code-xml" size={16} /> {tr('plugins.write')}
          </h3>
          <p class="muted small">{tr('plugins.writeHint')}</p>
          <div class="code-wrap">
            <pre class="code">{snippet}</pre>
            <button class="btn ghost small copy" onClick={() => {
              void navigator.clipboard?.writeText(snippet);
              setCopied(true);
              setTimeout(() => setCopied(false), 1500);
            }}>
              <Icon name={copied ? 'check' : 'copy'} size={13} /> {copied ? tr('common.copied') : tr('common.copy')}
            </button>
          </div>
        </section>
      </div>
    </>
  );
}

/** Settings → Rises in: the colour of a rise (a fall gets the other), with how it looks in the panels' theme. */
function RisesIn() {
  const cfg = config.value!;
  const a = app.value!;
  const current = cfg.risesIn ?? 'auto';
  // `auto` is decided by the panels' language: the server's, when the config says `auto` too.
  const colors = withTrend(themeById(cfg.theme), risesRed(current, cfg.locale && cfg.locale !== 'auto' ? cfg.locale : a.locale)).colors;
  const pct = new Intl.NumberFormat(uiLanguage(), { style: 'percent', signDisplay: 'always', minimumFractionDigits: 1, maximumFractionDigits: 1 });
  return (
    <>
      <h3>
        <Icon name="trending-up" size={16} /> {tr('settings.risesIn')}
      </h3>
      <p class="muted small">{tr('settings.risesInHint')}</p>
      <div class="segmented">
        {(
          [
            ['auto', tr('settings.auto')],
            ['green', tr('rises.green')],
            ['red', tr('rises.red')],
          ] as const
        ).map(([v, l]) => (
          <button class={current === v ? 'on' : ''} onClick={() => edit((d) => (d.risesIn = v))}>
            {l}
          </button>
        ))}
      </div>
      <p class="small rises-sample" aria-hidden="true">
        <span style={{ color: colors.up }}>▲ {pct.format(0.012)}</span> <span style={{ color: colors.down }}>▼ {pct.format(-0.008)}</span>
      </p>
    </>
  );
}

export function Settings() {
  const cfg = config.value!;
  const a = app.value!;
  const days = tr('days.short').split(',');
  const sources = a.catalog.flatMap((p) => (p.enabled ? p.sources : [])).filter((s) => s.options && Object.keys(s.options.properties ?? {}).length);
  const sourcesHint = sources.some((s) => s.background) ? sentences(tr('settings.sourcesHint'), tr('settings.sourcesBackgroundHint')) : tr('settings.sourcesHint');
  return (
    <div class="page-view">
      <header class="view-head">
        <h1>{tr('settings.title')}</h1>
      </header>
      <div class="grid-2 gap-lg">
        <section class="card">
          <h3>
            <Icon name="palette" size={16} /> {tr('settings.panelTheme')}
          </h3>
          <div class="theme-grid">
            {a.themes.map((t) => (
              <button class={`theme-swatch ${cfg.theme === t.id ? 'on' : ''}`} data-theme-id={t.id} onClick={() => edit((d) => (d.theme = t.id))} style={{ background: t.colors.bg, color: t.colors.ink, borderRadius: `${Math.min(14, t.radius)}px` }}>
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
          <h3>
            <Icon name="sun-moon" size={16} /> {tr('settings.editorTheme')}
          </h3>
          <div class="segmented">
            <button class={uiTheme.value === 'dark' ? 'on' : ''} onClick={() => setUiTheme('dark')}>
              <Icon name="moon" size={13} /> {tr('settings.dark')}
            </button>
            <button class={uiTheme.value === 'light' ? 'on' : ''} onClick={() => setUiTheme('light')}>
              <Icon name="sun" size={13} /> {tr('settings.light')}
            </button>
          </div>
          <h3>
            <Icon name="languages" size={16} /> {tr('settings.language')}
          </h3>
          <LanguagePicker />
          <h3>
            <Icon name="clock" size={16} /> {tr('settings.timeFormat')}
          </h3>
          <p class="muted small">{tr('settings.timeFormatHint')}</p>
          <div class="segmented">
            {(
              [
                ['auto', tr('settings.auto')],
                ['24h', tr('time.24h')],
                ['12h', tr('time.12h')],
              ] as const
            ).map(([v, l]) => (
              <button class={(cfg.timeFormat ?? 'auto') === v ? 'on' : ''} onClick={() => edit((d) => (d.timeFormat = v))}>
                {l}
              </button>
            ))}
          </div>
          <RisesIn />
        </section>
        <section class="card">
          <h3>
            <Icon name="map-pin" size={16} /> {tr('settings.location')}
          </h3>
          <p class="muted small">{tr('settings.locationHint')}</p>
          <div class="row">
            <input class="input" placeholder={tr('settings.cityPh')} value={cfg.location?.name ?? ''} {...typed((text) => edit((d) => (d.location = { latitude: d.location?.latitude ?? 0, longitude: d.location?.longitude ?? 0, name: text }), 'loc-name'))} />
          </div>
          <div class="row">
            <input class="input num" type="number" step="0.0001" placeholder={tr('settings.lat')} aria-label={tr('settings.lat')} value={cfg.location?.latitude ?? ''} onInput={(e) => edit((d) => (d.location = { ...(d.location ?? { longitude: 0 }), latitude: Number((e.target as HTMLInputElement).value) }), 'loc-lat')} />
            <input class="input num" type="number" step="0.0001" placeholder={tr('settings.lon')} aria-label={tr('settings.lon')} value={cfg.location?.longitude ?? ''} onInput={(e) => edit((d) => (d.location = { ...(d.location ?? { latitude: 0 }), longitude: Number((e.target as HTMLInputElement).value) }), 'loc-lon')} />
            <button class="btn ghost small" onClick={() => navigator.geolocation?.getCurrentPosition((p) => edit((d) => (d.location = { ...(d.location ?? {}), latitude: +p.coords.latitude.toFixed(4), longitude: +p.coords.longitude.toFixed(4) })), (err) => notify(err.message, 'error'))}>
              <Icon name="locate-fixed" size={14} /> {tr('settings.useMine')}
            </button>
          </div>
          <h3>
            <Icon name="briefcase" size={16} /> {tr('settings.workday')}
          </h3>
          <p class="muted small">{tr('settings.workdayHint')}</p>
          <div class="days">
            {weekOrder().map((d) => (
              <button class={`day ${cfg.workday.days.includes(d) ? 'on' : ''}`} onClick={() => edit((c) => (c.workday.days = c.workday.days.includes(d) ? c.workday.days.filter((x) => x !== d) : [...c.workday.days, d].sort()))}>
                {days[d]}
              </button>
            ))}
          </div>
          <div class="row">
            <span class="muted small">{tr('settings.from')}</span>
            <input class="input" type="time" value={cfg.workday.start} onInput={(e) => edit((d) => (d.workday.start = (e.target as HTMLInputElement).value), 'wd-s')} />
            <span class="muted small">{tr('settings.to')}</span>
            <input class="input" type="time" value={cfg.workday.end} onInput={(e) => edit((d) => (d.workday.end = (e.target as HTMLInputElement).value), 'wd-e')} />
          </div>
          <WorkdayMore days={days} />
        </section>
      </div>
      <section class="card setup-card">
        <h3>
          <Icon name="wand-sparkles" size={16} /> {tr('wiz.settingsTitle')}
        </h3>
        <p class="muted small">{tr('wiz.settingsHint')}</p>
        <div class="row">
          <button class="ks-button" onClick={() => openWizard()}>
            <Icon name="sparkles" size={15} /> {tr('wiz.run')}
          </button>
        </div>
        {!KIOSKO_DEMO && (
          <div class="field field-row">
            <Toggle checked={cfg.bootAnimation !== false} onChange={(v) => edit((d) => (v ? delete d.bootAnimation : (d.bootAnimation = false)))} />
            <span>{tr('wiz.bootAnimation')}</span>
          </div>
        )}
        {!KIOSKO_DEMO && <p class="muted small">{tr('wiz.bootAnimationHint')}</p>}
      </section>
      {sources.length > 0 && (
        <section class="card">
          <h3>
            <Icon name="database" size={16} /> {tr('settings.sources')}
          </h3>
          {KIOSKO_DEMO ? (
            <>
              <p class="muted small">{sourcesHint}</p>
              <DemoNote k="sources" />
            </>
          ) : <p class="muted small">{sourcesHint}</p>}
          <div class="sources">
            {sources.map((s) => (
              <SourceRow key={s.type} s={s} />
            ))}
          </div>
        </section>
      )}
      {!KIOSKO_DEMO && <HomeAssistantCard />}
      {!KIOSKO_DEMO && <PushCard />}
      <ThreadsCard />
      <div class="grid-2 gap-lg">
        <section class="card">
          <h3>
            <Icon name="folder" size={16} /> {tr('settings.files')}
          </h3>
          <dl class="paths">
            <dt>{tr('settings.configFile')}</dt>
            <dd class="mono">{a.paths.config}</dd>
            <dt>{tr('nav.plugins')}</dt>
            <dd class="mono">{a.paths.plugins}</dd>
          </dl>
          <p class="muted small">
            Kiosko {a.version} · {a.platform}
          </p>
        </section>
        <section class="card">
          <h3>
            <Icon name="arrow-right-left" size={16} /> {tr('settings.import')}
          </h3>
          <p class="muted small">{tr('settings.importHint')}</p>
          <pre class="code">kiosko import-aimonitor --write</pre>
        </section>
      </div>
    </div>
  );
}

/** Megabytes, the way the language writes numbers. */
export const megabytes = (bytes: number) => `${new Intl.NumberFormat(uiLanguage(), { maximumFractionDigits: 0 }).format(bytes / 1e6)} MB`;

/** Where a screen is painted, in words: its own thread (and its memory) or the main one, and why. */
export function threadText(th: NonNullable<NonNullable<AppState['status']['screens'][number]['thread']>>): string {
  if (th.on && th.parked) return tr('threads.parked');
  if (th.on) return t('threads.own', { mem: th.heapBytes ? megabytes(th.heapBytes) : '…' });
  if (th.why === 'never' || th.why === 'fewScreens' || th.why === 'fewCores' || th.why === 'off') return tr(`threads.why.${th.why}`);
  if (th.why === 'failed') return t('threads.why.failed', { error: th.error ?? '' });
  return tr('threads.main');
}

/** Painting each screen in its own thread: the setting, and what it costs now (memory, the main thread's load, real fps). */
function ThreadsCard() {
  const cfg = config.value!;
  const st = status.value;
  const mode = cfg.threads ?? 'auto';
  return (
    <section class="card">
      <h3>
        <Icon name="cpu" size={16} /> {tr('settings.threads')}
      </h3>
      <p class="muted small">{tr('settings.threadsHint')}</p>
      <div class="segmented">
        {(
          [
            ['auto', tr('settings.auto')],
            ['always', tr('threads.always')],
            ['never', tr('threads.never')],
          ] as const
        ).map(([v, l]) => (
          <button class={mode === v ? 'on' : ''} onClick={() => edit((d) => (v === 'auto' ? delete d.threads : (d.threads = v)))}>
            {l}
          </button>
        ))}
      </div>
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
    </section>
  );
}

/**
 * One data source: a line with its name, how often it's read and how it's doing, that opens to
 * its settings. Folded by default (there are a dozen); one that is failing opens by itself.
 */
function SourceRow({ s }: { s: PluginInfo['sources'][number] }) {
  const cfg = config.value!;
  // The default profile's status (older servers say no key).
  const st = status.value?.sources.find((x) => (x.key ?? x.type) === s.type) ?? status.value?.sources.find((x) => x.type === s.type);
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

function HomeAssistantCard() {
  const cfg = config.value!;
  const st = status.value?.homeassistant;
  const value = cfg.homeassistant ?? { enabled: false, broker: '', discoveryPrefix: 'homeassistant', nodeId: 'kiosko' };
  return (
    <section class="card">
      <h3>
        <Icon name="house" size={16} /> {tr('settings.ha')}
        {st?.enabled && (
          <span class={`status-pill ${st.state === 'connected' ? 'ok' : st.state === 'error' ? 'bad' : ''}`} title={st.error ?? ''} style="margin-left:auto">
            <span class="dot" /> {st.state === 'connected' ? tr('settings.haConnected') : st.state === 'error' ? st.error : tr('settings.haConnecting')}
          </span>
        )}
      </h3>
      <p class="muted small">{tr('settings.haHint')}</p>
      <div style="max-width:760px">
        <SchemaForm schema={HA_SCHEMA} value={value as unknown as Record<string, unknown>} onChange={(v, k) => edit((d) => (d.homeassistant = v as unknown as NonNullable<typeof d.homeassistant>), `ha-${k}`)} idPrefix="ha" />
      </div>
    </section>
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

/** Settings → Push: the names scripts push to, each with its URL, token and a curl to try it. */
function PushCard() {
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
    <section class="card push-card">
      <h3>
        <Icon name="webhook" size={16} /> {tr('settings.push')}
        <a class="btn ghost small" style="margin-left:auto;text-transform:none;letter-spacing:normal" href={restGuideUrl()} target="_blank" rel="noreferrer">
          <Icon name="book-open" size={13} /> {tr('settings.pushGuide')}
        </a>
      </h3>
      <p class="muted small">{tr('settings.pushHint')}</p>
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
          <div class="push-hook" key={h.name}>
            <div class="row push-head">
              <b class="mono">{h.name}</b>
              <span class={`status-pill ${at ? 'ok' : ''}`}>
                <span class="dot" /> {at ? t('settings.pushLast', { time: clock(at, { seconds: true }) }) : tr('settings.pushNever')}
              </span>
              <span style="margin-left:auto" />
              <button class="btn ghost small" onClick={() => setShown(open ? null : h.name)}>
                <Icon name={open ? 'eye-off' : 'eye'} size={13} /> {tr(open ? 'settings.pushHide' : 'settings.pushShow')}
              </button>
              <button class="btn ghost small" onClick={() => {
                edit((d) => {
                  const x = d.push?.hooks.find((y) => y.name === h.name);
                  if (x) x.token = newPushToken();
                });
                setShown(h.name);
                notify(tr('settings.pushRegenerated'), 'ok');
              }}>
                <Icon name="refresh-cw" size={13} /> {tr('settings.pushRegenerate')}
              </button>
              <button class="icon-btn danger" title={tr('common.delete')} aria-label={t('common.deleteItem', { name: h.name })} onClick={() => {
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
              <button class="icon-btn" title={tr('wiz.copy')} aria-label={tr('wiz.copy')} onClick={() => copy(url)}>
                <Icon name="copy" size={13} />
              </button>
            </div>
            <div class="row push-line">
              <span class="muted small">{tr('settings.pushToken')}</span>
              <code class="mono push-code">{open ? h.token : '•'.repeat(16)}</code>
              <button class="icon-btn" title={tr('wiz.copy')} aria-label={tr('wiz.copy')} onClick={() => copy(h.token)}>
                <Icon name="copy" size={13} />
              </button>
            </div>
            {open && (
              <div class="push-try">
                <span class="muted small">{tr('settings.pushTry')}</span>
                <div class="row push-line">
                  <pre class="code push-curl">{curl}</pre>
                  <button class="icon-btn" title={tr('wiz.copy')} aria-label={tr('wiz.copy')} onClick={() => copy(curl)}>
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
        <button class="ks-button" disabled={!clean || !!problem} onClick={add}>
          <Icon name="plus" size={14} /> {tr('settings.pushAdd')}
        </button>
      </div>
      {problem && <p class="small push-problem">{problem}</p>}
    </section>
  );
}

/** A day of the week by its whole name, in the editor's language (0 = Sunday). */
function weekday(d: number): string {
  // 4 January 2026 was a Sunday.
  return new Intl.DateTimeFormat(uiLanguage(), { weekday: 'long' }).format(new Date(2026, 0, 4 + d));
}

/**
 * A holiday is added with its button, not when the date changes: typing a date changes it at each
 * digit of the year (0002, 0020, 0202, 2026), and each change added a holiday.
 */
function HolidayAdd() {
  const [day, setDay] = useState('');
  const ok = /^\d{4}-\d{2}-\d{2}$/.test(day) && Number(day.slice(0, 4)) >= 1970;
  const add = () => {
    if (!ok) return;
    edit((d) => (d.workday.holidays = [...new Set([...(d.workday.holidays ?? []), day])].sort()));
    setDay('');
  };
  return (
    <div class="row">
      <input class="input" type="date" aria-label={tr('settings.holidays')} value={day} onInput={(e) => setDay((e.target as HTMLInputElement).value)} onKeyDown={(e) => e.key === 'Enter' && add()} />
      <button type="button" class="btn ghost small" disabled={!ok} onClick={add}>
        <Icon name="plus" size={14} /> {tr('settings.addHoliday')}
      </button>
    </div>
  );
}

/** The rest of the working week: hours due, days with other hours, holidays. */
function WorkdayMore({ days }: { days: string[] }) {
  const w = config.value!.workday;
  const byDay = w.byDay ?? {};
  const holidays = w.holidays ?? [];
  const num = (v: string) => (v.trim() === '' || !Number.isFinite(Number(v)) ? undefined : Math.max(0, Math.min(24, Number(v))));
  const setDay = (day: string, k: 'start' | 'end' | 'hours', v: string) =>
    edit((d) => {
      const o = { ...(d.workday.byDay?.[day] ?? {}) };
      if (k === 'hours') o.hours = num(v);
      else o[k] = v || undefined;
      d.workday.byDay = { ...(d.workday.byDay ?? {}), [day]: JSON.parse(JSON.stringify(o)) };
    }, `wd-${day}-${k}`);
  return (
    <>
      <div class="row">
        <span class="muted small">{tr('settings.hours')}</span>
        <input class="input num" type="number" min={0} max={24} step={0.25} value={w.hours ?? 8} onInput={(e) => {
          const n = num((e.target as HTMLInputElement).value);
          if (n !== undefined) edit((d) => (d.workday.hours = n), 'wd-h');
        }} />
        <span class="muted small">{tr('unit.hoursShort')}</span>
      </div>
      <p class="muted small">{tr('settings.hoursHint')}</p>
      <label class="field-label">{tr('settings.byDay')}</label>
      <p class="muted small">{tr('settings.byDayHint')}</p>
      {Object.keys(byDay)
        .sort((a, b) => weekOrder().indexOf(Number(a)) - weekOrder().indexOf(Number(b)))
        .map((day) => (
          <div class="row">
            <span class="day on">{days[Number(day)]}</span>
            <input class="input" type="time" value={byDay[day]?.start ?? ''} onInput={(e) => setDay(day, 'start', (e.target as HTMLInputElement).value)} aria-label={tr('settings.from')} />
            <span class="muted small">–</span>
            <input class="input" type="time" value={byDay[day]?.end ?? ''} onInput={(e) => setDay(day, 'end', (e.target as HTMLInputElement).value)} aria-label={tr('settings.to')} />
            <input class="input num" type="number" min={0} max={24} step={0.25} placeholder={String(w.hours ?? 8)} value={byDay[day]?.hours ?? ''} onInput={(e) => setDay(day, 'hours', (e.target as HTMLInputElement).value)} aria-label={tr('settings.hours')} />
            <span class="muted small">{tr('unit.hoursShort')}</span>
            <button class="icon-btn danger" title={tr('common.delete')} aria-label={t('common.deleteItem', { name: weekday(Number(day)) })} onClick={() => edit((d) => {
              const next = { ...(d.workday.byDay ?? {}) };
              delete next[day];
              d.workday.byDay = next;
            })}>
              <Icon name="x" size={14} />
            </button>
          </div>
        ))}
      {/* A menu, not a select that acts on change: arrows on a closed select change it (Chrome on Windows), and each change added a day. */}
      {weekOrder().some((d) => !(String(d) in byDay)) && (
        <MenuButton
          label={tr('settings.addDay')}
          icon="calendar-plus"
          items={weekOrder().filter((d) => !(String(d) in byDay)).map((d) => ({ id: String(d), label: weekday(d), icon: 'calendar' }))}
          onPick={(day) => edit((d) => (d.workday.byDay = { ...(d.workday.byDay ?? {}), [day]: {} }))}
        />
      )}
      <label class="field-label">{tr('settings.holidays')}</label>
      <p class="muted small">{tr('settings.holidaysHint')}</p>
      {holidays.length > 0 && (
        <div class="row">
          {holidays.map((h) => (
            <span class="mini-chip">
              {h}
              <button class="icon-btn" title={tr('common.delete')} aria-label={t('common.deleteItem', { name: h })} onClick={() => edit((d) => (d.workday.holidays = (d.workday.holidays ?? []).filter((x) => x !== h)))}>
                <Icon name="x" size={12} />
              </button>
            </span>
          ))}
        </div>
      )}
      <HolidayAdd />
    </>
  );
}

export function Logs() {
  const list = [...logs.value].reverse();
  return (
    <div class="page-view">
      <header class="view-head">
        <h1>{tr('logs.title')}</h1>
      </header>
      <section class="card logs">
        {!list.length && <div class="muted">{tr('logs.empty')}</div>}
        {list.map((l) => (
          <div class={`log-line ${/fail|error|cannot|not answering/i.test(l.message) ? 'bad' : ''}`}>
            <span class="log-time mono">{clock(l.at, { seconds: true })}</span>
            <span class="log-scope mono">{l.scope}</span>
            <span class="log-msg">{l.message}</span>
          </div>
        ))}
      </section>
    </div>
  );
}

/**
 * The editor's language. Choosing one keeps the system's region when it is
 * the same language (en-GB stays en-GB: its clock and first day of the
 * week), and the one in use is marked even if the config says fr-CA.
 */
export function languageChoice() {
  const cfg = config.value!;
  const system = app.value?.locale ?? navigator.language;
  const current = cfg.locale && cfg.locale !== 'auto' ? uiLanguage() : 'auto';
  const choose = (v: string) => edit((d) => (d.locale = v === 'auto' ? 'auto' : pickLocale([v], system) === v ? system : v));
  // Each language by its own name: whoever doesn't read the one on screen still finds theirs.
  const options: [string, string][] = [['auto', tr('settings.auto')], ...UI_LANGUAGES.map((l): [string, string] => [l.id, l.name])];
  return { current, choose, options };
}

/**
 * The language, in the top bar: there from the first moment, for whoever
 * arrives to an editor in a language they don't read.
 */
export function LanguageMenu() {
  const { current, choose, options } = languageChoice();
  // "Automatic" alone would be said in the very language that may not be the reader's: its name first.
  const here = UI_LANGUAGES.find((l) => l.id === uiLanguage())?.name ?? '';
  const named = options.map(([v, l]): [string, string] => [v, v === 'auto' && here ? aside(here, l) : l]);
  return (
    <label class="lang-menu" title={tr('settings.language')}>
      <Icon name="languages" size={16} />
      <select value={current} onChange={(e) => choose((e.target as HTMLSelectElement).value)} aria-label={tr('settings.language')}>
        {named.map(([v, l]) => (
          <option value={v} lang={v === 'auto' ? undefined : v}>{l}</option>
        ))}
      </select>
    </label>
  );
}

function LanguagePicker() {
  const { current, choose, options } = languageChoice();
  // A row of buttons holds a few languages; more go in a list.
  if (options.length > 5)
    return (
      <select class="input" value={current} onChange={(e) => choose((e.target as HTMLSelectElement).value)} aria-label={tr('settings.language')}>
        {options.map(([v, l]) => (
          <option value={v} lang={v === 'auto' ? undefined : v}>{l}</option>
        ))}
      </select>
    );
  return (
    <div class="segmented">
      {options.map(([v, l]) => (
        <button class={current === v ? 'on' : ''} lang={v === 'auto' ? undefined : v} onClick={() => choose(v)}>
          {l}
        </button>
      ))}
    </div>
  );
}
