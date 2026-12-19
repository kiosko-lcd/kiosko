import { render } from 'preact';
import { effect, useSignal } from '@preact/signals';
import { Editor } from './editor/Editor.tsx';
import { ScreenPills } from './editor/ScreenPills.tsx';
import { UndoRedo } from './forms/UndoRedo.tsx';
import { Icon } from './icons.tsx';
import { UI_LANGUAGES, docsUrl, t, tr, uiLanguage } from './i18n.ts';
import { alerts, app, boot, config, go, online, saveError, saving, toast, view, type View } from './store.ts';
import { Screens } from './views/Screens.tsx';
import { LanguageMenu, Logs, Plugins } from './views/Others.tsx';
import { Settings } from './views/Settings.tsx';
import { Play } from './views/Play.tsx';
import { AlertBand } from './views/AlertBand.tsx';
import { startTour, touring } from './demo/tour.ts';
import { DemoBanner, demoBootError } from './demo/ui.tsx';
import { KioskoNotice, kioskoCount, watchKioskoUpdates } from './views/KioskoUpdate.tsx';
import { Wizard, offerWizard, wizardOpen } from './wizard/Wizard.tsx';
import { playSplash, wantSplash } from './mascot/splash.ts';
import { Kioskito } from './kioskito.tsx';
import { installAuthFetch, locked, redeemCode, takeTicket } from './auth.ts';
import { ApiError } from './errors.ts';

const NAV: { id: View; icon: string }[] = [
  { id: 'editor', icon: 'layout-dashboard' },
  { id: 'screens', icon: 'monitor' },
  { id: 'plugins', icon: 'blocks' },
  { id: 'settings', icon: 'settings-2' },
  { id: 'logs', icon: 'activity' },
  // Last, and only when a plugin has an interlude to play.
  { id: 'play', icon: 'gamepad-2' },
];

function Logo() {
  return (
    <svg class="logo" viewBox="0 0 64 64" width="28" height="28" aria-hidden="true">
      <defs>
        <linearGradient id="lg" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stop-color="#FF7A1A" />
          <stop offset="1" stop-color="#FF4F6D" />
        </linearGradient>
      </defs>
      <rect x="6" y="6" width="30" height="22" rx="5" fill="url(#lg)" />
      <rect x="40" y="6" width="18" height="22" rx="5" fill="#FF4F6D" opacity=".55" />
      <rect x="6" y="32" width="18" height="26" rx="5" fill="#FF7A1A" opacity=".55" />
      <rect x="28" y="32" width="30" height="26" rx="5" fill="url(#lg)" opacity=".85" />
    </svg>
  );
}

function SaveState() {
  const s = saving.value;
  if (s === 'idle') return null;
  const icon = s === 'saved' ? 'cloud-check' : s === 'error' ? 'cloud-alert' : 'cloud-upload';
  return (
    <span class={`save-state ${s}`} title={saveError.value ?? ''}>
      <Icon name={icon} size={15} /> <span class="hide-sm">{tr(`save.${s}` as 'save.saved')}</span>
    </span>
  );
}

function TopBar() {
  const screens = config.value?.screens ?? [];
  return (
    <header class="topbar">
      <div class="brand" onClick={() => go('editor')}>
        <Logo />
        <span>Kiosko</span>
      </div>
      {view.value === 'editor' && screens.length > 0 && <ScreenPills />}
      {/* The Editor's are in its toolbar; the Screens view's here, where it has no toolbar of its own. */}
      {view.value === 'screens' && <UndoRedo />}
      <div class="tb-spacer" />
      {!KIOSKO_DEMO && app.value?.demo && <span class="demo-pill" title="kiosko start --demo">DEMO</span>}
      {app.value?.sandbox && <span class="demo-pill sandbox-pill" title={`kiosko start --sandbox: ${app.value.sandbox.dir}`}>SANDBOX</span>}
      <KioskoNotice />
      <SaveState />
      <LanguageMenu />
      <a class="icon-btn" href={docsUrl()} target="_blank" rel="noreferrer" title={tr('docs')}>
        <Icon name="book-open" size={17} />
      </a>
    </header>
  );
}

/** A plugin has an interlude that can be played: the Play page is offered. */
const canPlay = () => (app.value?.catalog ?? []).some((p) => p.enabled && p.interludes.some((i) => i.input));

/** Plugin updates that can be installed, and Kiosko's own. */
const updateCount = () => (KIOSKO_DEMO ? 0 : (app.value?.updates?.plugins.filter((u) => u.version).length ?? 0) + kioskoCount());

function Rail() {
  return (
    <nav class="rail" aria-label={tr('nav.main')}>
      {NAV.filter((n) => n.id !== 'play' || canPlay()).map((n) => (
        <button class={`rail-btn ${view.value === n.id ? 'on' : ''}`} data-view={n.id} onClick={() => go(n.id)} title={tr(`nav.${n.id}`)} aria-current={view.value === n.id}>
          <Icon name={n.icon} size={20} />
          {n.id === 'plugins' && updateCount() > 0 && (
            <b class="rail-badge" title={tr('updates.badge')}>{updateCount()}</b>
          )}
          <span>{tr(`nav.${n.id}`)}</span>
        </button>
      ))}
    </nav>
  );
}

function App() {
  if (!app.value || !config.value) {
    return (
      <div class="boot">
        <Logo />
      </div>
    );
  }
  const v = view.value;
  return (
    // With alerts, the band gets a row of its own under the top bar: it pushes the views down, never covers them.
    <div class={KIOSKO_DEMO ? 'shell demo' : alerts.value.some((a) => !a.snoozedUntil) ? 'shell has-alerts' : 'shell'}>
      {KIOSKO_DEMO ? (
        <>
          <DemoBanner />
          <TopBar />
        </>
      ) : (
        <>
          <TopBar />
          <AlertBand />
        </>
      )}
      <Rail />
      <div class="content">
        {v === 'editor' && <Editor />}
        {v === 'screens' && <Screens />}
        {v === 'plugins' && <Plugins />}
        {v === 'play' && <Play />}
        {v === 'settings' && <Settings />}
        {v === 'logs' && <Logs />}
      </div>
      {!online.value && (
        <div class="offline">
          <Icon name="wifi-off" size={15} /> {tr('offline')}
        </div>
      )}
      {wizardOpen.value && <Wizard />}
      {toast.value && (
        <div class={`toast ${toast.value.kind}${toast.value.mood ? ' with-kioskito' : ''}`} role="status">
          {toast.value.mood ? <Kioskito mood={toast.value.mood} size={44} class="toast-kioskito" /> : <Icon name={toast.value.kind === 'error' ? 'circle-alert' : toast.value.kind === 'ok' ? 'circle-check' : toast.value.kind === 'warn' ? 'triangle-alert' : 'info'} size={16} />} {toast.value.text}
        </div>
      )}
    </div>
  );
}

// The page's language picks the glyphs (the same Han character is drawn
// differently in Taiwan and mainland China) and what a screen reader speaks.
effect(() => {
  const lang = uiLanguage();
  document.documentElement.lang = lang;
  document.documentElement.dir = UI_LANGUAGES.find((l) => l.id === lang)?.dir ?? 'ltr';
});

// A sandboxed Kiosko says so in its tab too, so nobody takes it for the real one.
effect(() => {
  const sandboxed = !!app.value?.sandbox;
  const base = document.title.replace(/^SANDBOX · /, '');
  document.title = sandboxed ? `SANDBOX · ${base}` : base;
});

// The store's parts (store-kit) show what needs a script only on `html.js`, as on the site.
document.documentElement.classList.add('js');
/** No session (auth.ts): how to open the editor signed in, and a field for a code from `kiosko editor --code`. */
function Locked() {
  const wrong = useSignal(false);
  const submit = async (e: Event) => {
    e.preventDefault();
    const code = String(new FormData(e.currentTarget as HTMLFormElement).get('code') ?? '');
    if (await redeemCode(code)) location.reload();
    else wrong.value = true;
  };
  return (
    <div class="boot-error locked">
      <Kioskito mood="wow" size={120} />
      <h1>Kiosko</h1>
      <p>{t('auth.explain')}</p>
      <p><code>kiosko editor</code></p>
      <form onSubmit={(e) => void submit(e)}>
        <label for="auth-code">{t('auth.codeLabel')}</label>
        <input class="input" id="auth-code" name="code" autocomplete="off" spellcheck={false} placeholder="XXXX-XXXX" />
        <button class="btn primary" type="submit">{t('auth.codeButton')}</button>
      </form>
      {wrong.value && <p class="error">{t('auth.wrong')}</p>}
    </div>
  );
}

const showLocked = () => render(<Locked />, document.getElementById('app')!);
if (!KIOSKO_DEMO) {
  installAuthFetch();
  // A session that ends while the editor is open (signed out everywhere): the page that says how to open it again.
  effect(() => {
    if (locked.value) showLocked();
  });
}
render(<App />, document.getElementById('app')!);
const booting = (KIOSKO_DEMO ? Promise.resolve() : takeTicket()).then(() => boot());
// Kioskito says hello while the editor loads (mascot/splash.ts); dialogs wait for it.
const greeted = wantSplash() ? playSplash(booting) : Promise.resolve();
booting
  .then(async () => {
    await greeted;
    // The site's front page shows the editor driving itself (demo/tour.ts).
    if (KIOSKO_DEMO && touring()) startTour();
    else offerWizard();
    watchKioskoUpdates();
  })
  .catch((err) => {
    const root = document.getElementById('app')!;
    if (KIOSKO_DEMO) root.innerHTML = demoBootError(err);
    else if (err instanceof ApiError && err.code === 'unauthorized') showLocked();
    // The error is the server's words, which may quote a plugin or the config: text, never markup.
    else render(<div class="boot-error"><Kioskito mood="wow" size={120} /><h1>Kiosko</h1><p>{t('bootError', { error: String(err) })}</p></div>, root);
  });
