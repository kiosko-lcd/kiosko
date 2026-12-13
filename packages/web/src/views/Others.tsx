/** The Plugins and Activity views, and the language menu (Settings is views/Settings.tsx). */
import { useState } from 'preact/hooks';
import { api, type AppState, type JobInfo, type JobStatusInfo, type PluginInfo } from '../api.ts';
import { Toggle } from '../forms/SchemaForm.tsx';
import { TabLinks, type TabLink } from '../forms/Tabs.tsx';
import { Icon } from '../icons.tsx';
import { localize, pickLocale } from '@kiosko/sdk/i18n';
import { UI_LANGUAGES, aside, clock, count, dateTime, errorText, fmtMs, labelled, listOf, sentences, t, tr, uiLanguage } from '../i18n.ts';
import { app, config, edit, logs, notify, serverChange, status } from '../store.ts';
import { DemoNote } from '../demo/ui.tsx';
import { StoreSheet, StoreView } from './Store.tsx';
import { route } from '../store.ts';
import { KioskoCard, kioskoCount } from './KioskoUpdate.tsx';
import { Resources } from '../resources.tsx';
import { safeUrl } from '../../store-kit/render.ts';
import { ReportButton } from './Report.tsx';
import type { Mood } from '../kioskito.tsx';

/** Runs a plugin action, shows how it went and takes the new state. */
async function pluginAction(run: () => Promise<AppState | { state: AppState; problem: string | null }>, done: string, mood?: Mood): Promise<void> {
  try {
    const r = await serverChange(run);
    const problem = 'problem' in r ? r.problem : null;
    notify(problem ?? done, problem ? 'error' : 'ok', problem ? undefined : mood);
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
  const state = !iso ? '' : iso.state === 'running' ? (iso.capMb ? t('iso.runningCap', { mb: Math.round(iso.rss / 1048576), cap: iso.capMb }) : t('iso.running', { mb: Math.round(iso.rss / 1048576) })) : iso.state === 'failed' ? t('iso.failed', { why: iso.lastError ?? '' }) : iso.state === 'restarting' ? tr('iso.restarting') : iso.state === 'asleep' ? tr('iso.asleep') : tr('iso.starting');
  return (
    <div class={`iso-line ${on ? 'on' : ''}`}>
      <div class="iso-head">
        <Icon name={on ? 'box' : 'square-dashed'} size={13} />
        <span title={tr('iso.help')}>{tr('iso.title')}</span>
        {on && <span class={`pill iso-state ${iso!.state}`} title={iso!.state === 'asleep' ? tr('iso.asleepHelp') : undefined}>{state}</span>}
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

/** Where a plugin's code lives, as a link: a web address only, since it is the plugin's own text (no `javascript:`). */
const sourceUrl = (p: PluginInfo): string | null => safeUrl((p.repository ?? p.homepage)?.replace(/^git\+/, '').replace(/\.git$/, ''));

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
    await pluginAction(() => api.install(spec), tr('toast.installed'), 'love');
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
              {sourceUrl(p) && (
                <a href={sourceUrl(p)!} target="_blank" rel="noopener noreferrer">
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

export function Logs() {
  const list = [...logs.value].reverse();
  return (
    <div class="page-view">
      <header class="view-head">
        <h1>{tr('logs.title')}</h1>
        <ReportButton />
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
