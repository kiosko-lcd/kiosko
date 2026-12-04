/**
 * Browser screens in the editor (docs/browser-screens.md): the network-screens
 * server (on/off, port, where it listens, what it exposes), pairing a browser
 * with the code it shows, and a paired one's card. The pairing key never
 * reaches these controls: the server writes it into the config.
 */
import { useEffect, useId, useMemo, useRef, useState } from 'preact/hooks';
import { DEFAULT_NETWORK_SCREENS, type DeviceConfig, type NetworkScreens, type NetworkScreensTls, type Screen } from '@kiosko/core/model';
import { api, type BrowserLink, type BrowserState, type BrowserTls } from '../api.ts';
import { Toggle } from '../forms/SchemaForm.tsx';
import { Help } from '../forms/Help.tsx';
import { radioGroup } from '../forms/radio.ts';
import { Icon } from '../icons.tsx';
import { browserGuideUrl, clock, dateTime, errorText, listOf, t, tr } from '../i18n.ts';
import { en, type Key } from '../lang/index.ts';
import { config, edit, followServerConfig, notify } from '../store.ts';
import { qrcodegen } from '../vendor/qrcodegen.ts';

type BrowserDevice = Extract<DeviceConfig, { driver: 'browser' }>;

/** A QR code of `text`, as SVG (one path; a quiet zone of 4 modules). */
export function QrCode({ text, size = 148 }: { text: string; size?: number }) {
  const qr = useMemo(() => qrcodegen.QrCode.encodeText(text, qrcodegen.QrCode.Ecc.MEDIUM), [text]);
  const n = qr.size + 8;
  let d = '';
  for (let y = 0; y < qr.size; y++) for (let x = 0; x < qr.size; x++) if (qr.getModule(x, y)) d += `M${x + 4} ${y + 4}h1v1h-1z`;
  return (
    <svg class="qr" width={size} height={size} viewBox={`0 0 ${n} ${n}`} shape-rendering="crispEdges" role="img" aria-label={text}>
      <rect width={n} height={n} fill="#fff" />
      <path d={d} fill="#000" />
    </svg>
  );
}

/** The network-screens server's state, asked again every `ms` while shown. */
export function useBrowserState(ms = 1500): [BrowserState | null, () => void] {
  const [st, setSt] = useState<BrowserState | null>(null);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let live = true;
    const ask = () => api.browserState().then((x) => live && setSt(x)).catch(() => undefined);
    void ask();
    const id = setInterval(ask, ms);
    return () => {
      live = false;
      clearInterval(id);
    };
  }, [ms, tick]);
  return [st, () => setTick((x) => x + 1)];
}

/** Where a browser opens the viewer: the address(es), and a QR code of the first. */
function Addresses({ st, qr = true }: { st: BrowserState; qr?: boolean }) {
  if (!st.urls.length) return null;
  return (
    <div class="browser-urls">
      {qr && <QrCode text={st.urls[0]!} />}
      <div>
        <p class="muted small">{st.host === '127.0.0.1' || st.host === 'localhost' ? tr('browser.openCable') : tr('browser.open')}</p>
        {st.urls.map((u) => (
          <div class="mono browser-url">
            <a href={u} target="_blank" rel="noreferrer">
              {u}
            </a>
          </div>
        ))}
      </div>
    </div>
  );
}

const HOSTS = ['0.0.0.0', '127.0.0.1'];

/**
 * The network-screens server: on/off, where it listens, what that exposes. `st`: its state, asked
 * by the Screens view (its row in the list says it too).
 */
export function NetworkScreensCard({ st }: { st: BrowserState | null }) {
  const net = config.value?.networkScreens ?? DEFAULT_NETWORK_SCREENS;
  const id = useId();
  const set = (patch: Partial<typeof net>) => edit((d) => void (d.networkScreens = { ...DEFAULT_NETWORK_SCREENS, ...d.networkScreens, ...patch }));
  // "One address": typed below; picking it keeps the current one until something is typed.
  const [one, setOne] = useState(!HOSTS.includes(net.host));
  const custom = one || !HOSTS.includes(net.host);
  return (
    <section class="card net-screens">
      <div class="card-head">
        <Icon name="tablet-smartphone" size={18} />
        <h2 class="card-title" id={`${id}-title`} tabIndex={-1}>{tr('browser.server')}</h2>
        <div class="tb-spacer" />
        <span class={`status-pill ${st?.listening ? 'ok' : net.enabled ? 'bad' : ''}`}>
          <span class="dot" /> {st?.listening ? t('browser.listening', { port: String(st.port) }) : st?.error ? t('browser.serverError', { error: st.error }) : tr(net.enabled ? 'browser.starting' : 'browser.off')}
        </span>
        <Toggle checked={net.enabled} onChange={(v) => set({ enabled: v })} labelledby={`${id}-title`} />
      </div>
      <p class="muted small">{tr('browser.serverHelp')}</p>
      <div class="grid-2">
        <div>
          <label class="field-label" for={`${id}-host`}>{tr('browser.host')}</label>
          <select id={`${id}-host`} class="input" value={custom ? 'custom' : net.host} onChange={(e) => {
            const v = (e.target as HTMLSelectElement).value;
            setOne(v === 'custom');
            if (v !== 'custom') set({ host: v });
          }}>
            <option value="0.0.0.0">{tr('browser.hostAll')}</option>
            <option value="127.0.0.1">{tr('browser.hostLocal')}</option>
            <option value="custom">{tr('browser.hostOne')}</option>
          </select>
          {custom && <input class="input mono" value={HOSTS.includes(net.host) ? '' : net.host} placeholder="192.168.1.10" onChange={(e) => set({ host: (e.target as HTMLInputElement).value.trim() || DEFAULT_NETWORK_SCREENS.host })} aria-label={tr('browser.hostOne')} />}
          <label class="field-label" for={`${id}-port`}>{tr('browser.port')}</label>
          <input id={`${id}-port`} class="input num" type="number" min={1} max={65535} value={net.port} onChange={(e) => {
            const p = Math.round(Number((e.target as HTMLInputElement).value));
            if (p >= 1 && p <= 65535 && p !== config.value?.server.port) set({ port: p });
          }} aria-label={tr('browser.port')} />
        </div>
        <div>
          <p class="small exposure">
            <Icon name="shield-check" size={14} /> {tr('browser.exposes')}
          </p>
          <p class="muted small">{net.host === '127.0.0.1' ? t('browser.cableHelp', { port: String(net.port), url: `${net.tls && net.tls.mode !== 'off' ? 'https' : 'http'}://127.0.0.1:${net.port}` }) : tr('browser.lanHelp')}</p>
        </div>
      </div>
      <HttpsSettings net={net} st={st} set={set} />
      <PushesFromNetwork net={net} st={st} set={set} />
      {st?.listening && <Addresses st={st} />}
      <a class="btn ghost small" href={browserGuideUrl()} target="_blank" rel="noreferrer">
        <Icon name="book-open" size={13} /> {tr('browser.guide')}
      </a>
    </section>
  );
}

/**
 * Pushes from other computers (docs/rest-webhook.md, "From another computer"): the network-screens
 * server also takes `POST /api/push/<name>`, with the push name's token, and serves the reception
 * page. Off by default; HTTPS asked for, since the token travels with each push.
 */
function PushesFromNetwork({ net, st, set }: { net: NetworkScreens; st: BrowserState | null; set: (patch: Partial<NetworkScreens>) => void }) {
  const hooks = config.value?.push?.hooks ?? [];
  const name = hooks.find((h) => h.name === 'waiting-room')?.name ?? hooks[0]?.name ?? '<name>';
  const base = st?.listening ? st.urls[0] : null;
  const at = base ? new URL(`api/push/${encodeURIComponent(name)}`, base).href : null;
  const secure = !!net.tls && net.tls.mode !== 'off';
  const own = net.tls?.mode === 'self-signed';
  const id = useId();
  const curl = at ? `curl -X POST${own ? ' --cacert kiosko-ca.crt' : ''} -H 'Authorization: Bearer <token>' -H 'Content-Type: application/json' -d '{"id":"A-042","to":"Room 3"}' ${at}` : null;
  return (
    <div class="net-pushes">
      <div class="field field-row">
        <Toggle id={id} checked={net.pushes === true} onChange={(v) => set({ pushes: v || undefined })} />
        <label for={id}>{tr('browser.pushes')}</label>
      </div>
      <Help text={tr('browser.pushesHelp')} />
      {net.pushes && !secure && <p class="small wiz-warn">{tr('browser.pushesPlain')}</p>}
      {net.pushes && at && (
        <div class="small">
          <p class="muted small">{tr('browser.pushesAt')}</p>
          <div class="mono browser-url">{at}</div>
          <p class="muted small">{tr('browser.pushesCurl')}</p>
          <pre class="code push-curl">{curl}</pre>
          {own && <p class="muted small">{tr('browser.pushesCa')}</p>}
          <p class="muted small">{tr('browser.pushesCall')}</p>
          <div class="mono browser-url">
            <a href={new URL('call/', base!).href} target="_blank" rel="noreferrer">
              {new URL('call/', base!).href}
            </a>
          </div>
        </div>
      )}
    </div>
  );
}

/** A problem or warning of the HTTPS state, in the editor's language (dates as dates). */
function tlsText(x: { code: string; message?: string; params: Record<string, string | number> }): string {
  const key = `browser.tls.${x.code}`;
  const params: Record<string, string | number> = { ...x.params };
  if (typeof params.date === 'number') params.date = dateTime(params.date);
  return key in en ? t(key as Key, params) : (x.message ?? x.code);
}

/** What a certificate is for, without the names every one of them has (this computer to itself). */
const shownNames = (names: string[]) => names.filter((n) => !['localhost', '127.0.0.1', '::1', '0:0:0:0:0:0:0:1'].includes(n));

/**
 * HTTPS for the network screens (docs/browser-screens.md, "HTTPS"): off, Kiosko's own certificate
 * or the user's; what it serves now, what a browser would warn at, and Kiosko's authority to install.
 */
function HttpsSettings({ net, st, set }: { net: NetworkScreens; st: BrowserState | null; set: (patch: Partial<NetworkScreens>) => void }) {
  const cur: NetworkScreensTls = net.tls ?? { mode: 'off' };
  const setTls = (patch: Partial<NetworkScreensTls>) => set({ tls: { ...cur, ...patch } });
  const [showCaQr, setShowCaQr] = useState(false);
  const pickMode = (mode: NetworkScreensTls['mode']) => {
    const was = cur.mode !== 'off';
    setTls({ mode });
    // The page's address changes scheme: to the browser that is another site, with storage (and so a pairing) of its own.
    const paired = config.value?.screens.some((x) => x.device.driver === 'browser' && x.device.key);
    if (paired && was !== (mode !== 'off')) notify(t('browser.httpsRepair', { scheme: mode === 'off' ? 'http' : 'https' }), 'info');
  };
  const info: BrowserTls | null = st?.tls ?? null;
  const help = cur.mode === 'off' ? 'browser.httpsOffHelp' : cur.mode === 'self-signed' ? 'browser.httpsSelfHelp' : 'browser.httpsFilesHelp';
  const newAuthority = async () => {
    if (!confirm(tr('browser.httpsNewAuthorityConfirm'))) return;
    try {
      await api.browserNewAuthority();
      notify(tr('browser.httpsNewAuthorityDone'), 'ok');
    } catch (err) {
      notify(errorText(err), 'error');
    }
  };
  const caUrl = st?.listening && st.urls[0] ? new URL('ca.crt', st.urls[0]).href : null;
  const id = useId();
  return (
    <div class="net-https">
      <label class="field-label" for={`${id}-mode`}>
        <Icon name={cur.mode === 'off' ? 'lock-open' : 'lock'} size={13} /> {tr('browser.https')}
      </label>
      <select id={`${id}-mode`} class="input" value={cur.mode} onChange={(e) => pickMode((e.target as HTMLSelectElement).value as NetworkScreensTls['mode'])}>
        <option value="off">{tr('browser.httpsOff')}</option>
        <option value="self-signed">{tr('browser.httpsSelf')}</option>
        <option value="files">{tr('browser.httpsFiles')}</option>
      </select>
      <p class="muted small">{tr(help)}</p>
      {cur.mode === 'files' && (
        <div class="grid-2">
          <div>
            <label class="field-label">{tr('browser.httpsCert')}</label>
            <input class="input mono" value={cur.cert ?? ''} placeholder="/etc/ssl/kiosko/fullchain.pem" onChange={(e) => setTls({ cert: (e.target as HTMLInputElement).value.trim() || undefined })} aria-label={tr('browser.httpsCert')} />
            <label class="field-label">{tr('browser.httpsKey')}</label>
            <input class="input mono" value={cur.key ?? ''} placeholder={tr('browser.httpsKeyHint')} onChange={(e) => setTls({ key: (e.target as HTMLInputElement).value.trim() || undefined })} aria-label={tr('browser.httpsKey')} />
          </div>
          <div>
            <label class="field-label">{tr('browser.httpsPass')}</label>
            <input class="input" type="password" autocomplete="off" value={cur.passphrase ?? ''} onChange={(e) => setTls({ passphrase: (e.target as HTMLInputElement).value || undefined })} aria-label={tr('browser.httpsPass')} />
          </div>
        </div>
      )}
      {cur.mode === 'self-signed' && (
        <>
          <label class="field-label">{tr('browser.httpsNames')}</label>
          <input
            class="input mono"
            value={(cur.names ?? []).join(', ')}
            placeholder="screens.example.lan"
            onChange={(e) => {
              const names = (e.target as HTMLInputElement).value.split(/[\s,]+/).map((x) => x.trim().toLowerCase()).filter(Boolean);
              setTls({ names: names.length ? names : undefined });
            }}
            aria-label={tr('browser.httpsNames')}
          />
          <p class="muted small">{tr('browser.httpsNamesHelp')}</p>
        </>
      )}
      {cur.mode !== 'off' && (
        <>
          <div class="row">
            <Toggle id={`${id}-redirect`} checked={cur.redirect === true} onChange={(v) => setTls({ redirect: v || undefined })} />
            <label class="small" for={`${id}-redirect`}>{tr('browser.httpsRedirect')}</label>
          </div>
          <p class="muted small">{tr('browser.httpsRedirectHelp')}</p>
        </>
      )}
      {info && cur.mode === info.mode && (
        <div class="https-state">
          {info.problem && (
            <p class="small wiz-warn" role="alert">
              <Icon name="triangle-alert" size={13} /> {tlsText(info.problem)} {st?.listening ? tr('browser.tls.stillOld') : tr('browser.tls.noListen')}
            </p>
          )}
          {info.warnings.map((w) => (
            <p class="small wiz-warn" role="status">
              <Icon name="triangle-alert" size={13} /> {tlsText(w)}
            </p>
          ))}
          {info.cert && (
            <p class="small">
              <Icon name="shield-check" size={13} /> {t('browser.httpsFor', { names: listOf(shownNames(info.cert.names)) || info.cert.names.join(', ') })} · {t('browser.httpsUntil', { date: dateTime(info.cert.validTo) })}
              {info.mode === 'files' && <> · {t('browser.httpsIssuer', { issuer: info.cert.issuer })}</>}
              <br />
              <span class="mono muted fingerprint">SHA-256 {info.cert.fingerprint}</span>
            </p>
          )}
          {info.uncovered.length > 0 && (
            <p class="small wiz-warn">
              <Icon name="triangle-alert" size={13} /> {t(info.mode === 'self-signed' ? 'browser.httpsUncoveredSelf' : 'browser.httpsUncovered', { list: listOf(info.uncovered) })}
            </p>
          )}
          {info.refused && (
            <p class="muted small">
              <Icon name="shield-alert" size={13} /> {t('browser.httpsRefused', { address: info.refused.address, time: clock(info.refused.at), n: info.refused.count })}
            </p>
          )}
          {info.authority && (
            <div class="https-authority">
              <p class="small">
                <b>{tr('browser.httpsAuthority')}</b>
                <br />
                <span class="mono muted fingerprint">SHA-256 {info.authority.fingerprint}</span>
              </p>
              <p class="muted small">{t('browser.httpsInstall', { url: caUrl ?? 'https://…/ca.crt' })}</p>
              {showCaQr && caUrl && <QrCode text={caUrl} size={120} />}
              <div class="row wrap">
                <a class="btn small" href="/api/browser/ca.crt" download="kiosko-ca.crt">
                  <Icon name="download" size={13} /> {tr('browser.httpsDownload')}
                </a>
                {caUrl && (
                  <button class="btn ghost small" onClick={() => setShowCaQr(!showCaQr)} aria-pressed={showCaQr}>
                    <Icon name="qr-code" size={13} /> {tr('browser.httpsQr')}
                  </button>
                )}
                <button class="btn ghost small" onClick={() => void newAuthority()}>
                  <Icon name="refresh-cw" size={13} /> {tr('browser.httpsNewAuthority')}
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/**
 * Pairs a browser: it shows a 6-digit code; pick it in the list (it is usually the only one)
 * and type its code. `screenId`: the screen the key goes to; none: a new screen.
 */
export function BrowserPairBox({ screenId, onDone, onCancel }: { screenId?: string; onDone: (screenId: string) => void; onCancel: () => void }) {
  const [st] = useBrowserState(1200);
  const [pick, setPick] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const enabled = config.value?.networkScreens?.enabled === true;
  const waiting = st?.waiting ?? [];
  const chosen = waiting.find((w) => w.uid === pick) ?? (waiting.length === 1 ? waiting[0] : undefined);
  const radios = radioGroup(waiting.map((w) => chosen?.uid === w.uid));
  /** The last pick was a click (not the arrow keys, which go on along the list). */
  const clicked = useRef(false);
  // A browser chosen (the only one waiting, or a click on one): on to its code. Not while the arrow
  // keys go along the list choosing: the focus stays with them.
  useEffect(() => {
    if (chosen && (clicked.current || !document.activeElement?.closest('.browser-waiting'))) input.current?.focus();
    clicked.current = false;
  }, [chosen?.uid]);
  const finish = async () => {
    if (!chosen) return;
    setBusy(true);
    setError(null);
    try {
      const r = await api.browserPair(chosen.uid, code, screenId);
      notify(t('browser.pairedOk', { id: chosen.id }), 'ok');
      await followServerConfig().catch(() => undefined);
      onDone(r.screenId);
    } catch (err) {
      setError(errorText(err));
      setCode('');
    } finally {
      setBusy(false);
    }
  };
  return (
    <div class="pair-box browser-pair" role="group" aria-label={tr('browser.pairTitle')}>
      <div class="pair-title">
        <Icon name="tablet-smartphone" size={15} /> <b>{tr('browser.pairTitle')}</b>
      </div>
      {!enabled ? (
        <>
          <p class="muted small">{tr('browser.offHelp')}</p>
          <p class="small exposure">
            <Icon name="shield-check" size={14} /> {tr('browser.exposes')}
          </p>
          <button class="btn primary small" onClick={() => edit((d) => void (d.networkScreens = { ...DEFAULT_NETWORK_SCREENS, ...d.networkScreens, enabled: true }))}>
            <Icon name="power" size={13} /> {tr('browser.turnOn')}
          </button>
        </>
      ) : !st?.listening ? (
        <p class="muted small" role="status">
          {st?.error ? t('browser.serverError', { error: st.error }) : tr('browser.starting')}
        </p>
      ) : (
        <>
          <Addresses st={st} />
          {!waiting.length ? (
            <p class="muted small" role="status">
              <Icon name="loader" size={13} class="spin" /> {tr('browser.noneWaiting')}
            </p>
          ) : (
            <>
              <p class="muted small">{tr('browser.pairHint')}</p>
              <div class="browser-waiting" role="radiogroup" aria-label={tr('browser.waiting')} onKeyDown={radios.onKeyDown}>
                {waiting.map((w, i) => (
                  <button role="radio" aria-checked={chosen?.uid === w.uid} tabIndex={radios.tabIndex(i)} class={`menu-item ${chosen?.uid === w.uid ? 'on' : ''}`} onClick={(e) => {
                    // A click has a count (`detail`); the arrow keys' click (forms/radio.ts) and Space have none.
                    clicked.current = e.detail > 0;
                    setPick(w.uid);
                  }}>
                    <Icon name={w.h > w.w ? 'smartphone' : 'tablet'} size={18} />
                    <span class="bw-text">
                      <span>
                        {w.id} · <b class="mono">{w.uid.slice(-4).toUpperCase()}</b>
                      </span>
                      <small>
                        {w.w}×{w.h} · {w.address}
                      </small>
                    </span>
                  </button>
                ))}
              </div>
              <form class="row" onSubmit={(e) => (e.preventDefault(), void finish())}>
                <input ref={input} class="input mono pair-code" inputMode="numeric" autocomplete="one-time-code" maxLength={7} placeholder="000 000" value={code} onInput={(e) => (setError(null), setCode((e.target as HTMLInputElement).value.replace(/[^\d ]/g, '')))} aria-label={tr('browser.code')} />
                <button class="btn primary small" disabled={busy || !chosen || code.replace(/\D/g, '').length !== 6 || (st.waitSeconds ?? 0) > 0}>
                  {tr('remote.pair')}
                </button>
              </form>
              {st.waitSeconds > 0 && <p class="muted small">{t('err.browser.wait', { s: st.waitSeconds })}</p>}
            </>
          )}
        </>
      )}
      {error && (
        <p class="small wiz-warn" role="alert">
          <Icon name="triangle-alert" size={13} /> {error}
        </p>
      )}
      <div class="row">
        <button class="btn ghost small" onClick={onCancel}>
          {tr('remote.cancel')}
        </button>
        <a class="btn ghost small" href={browserGuideUrl()} target="_blank" rel="noreferrer">
          <Icon name="book-open" size={13} /> {tr('browser.guide')}
        </a>
      </div>
    </div>
  );
}

/** "Add screen → Browser": the pairing box in the menu. */
export function AddBrowserItem({ onPaired }: { onPaired: (screenId: string) => void }) {
  const [open, setOpen] = useState(false);
  return (
    <div class="remote-found">
      <button class="menu-item" onClick={() => setOpen(!open)}>
        <Icon name="tablet-smartphone" size={16} /> <span>{tr('browser.add')}</span>
        <small>{tr('browser.addHint')}</small>
      </button>
      {open && <BrowserPairBox onCancel={() => setOpen(false)} onDone={(id) => (setOpen(false), onPaired(id))} />}
    </div>
  );
}

/** A browser screen's part of its card: its viewer, following its size, pairing, revoking. */
/**
 * A browser screen's sound (docs/browser-screens.md, "Sound"), in its Alerts tab (the chimes and
 * spoken calls go with alerts and pushes): on or off, its volume, and a test. Only what differs
 * from the default (off) is kept.
 */
export function SoundSettings({ s, link, set }: { s: Screen; link?: BrowserLink; set: (fn: (x: Screen) => void, key?: string) => void }) {
  const on = s.sound?.on === true;
  const volume = s.sound?.volume ?? 70;
  const name = (s.device as BrowserDevice).id || (s.device as BrowserDevice).uid;
  const put = (next: { on: boolean; volume: number }, key?: string) => set((x) => {
    if (!next.on && next.volume === 70) delete x.sound;
    else x.sound = next;
  }, key);
  const test = async () => {
    try {
      const r = await api.testSound(s.id);
      if (r.ok) notify(t('browser.soundTestOk', { id: name }), 'ok');
      else notify(t('browser.soundNoViewer', { id: name }), 'error');
    } catch (err) {
      notify(errorText(err), 'error');
    }
  };
  const id = useId();
  return (
    <div class="sound-settings">
      <div class="field field-row">
        <Toggle id={id} checked={on} onChange={(v) => put({ on: v, volume })} />
        <label for={id}>{tr('browser.sound')}</label>
      </div>
      <Help text={tr('browser.soundHelp')} />
      {on && (
        <div class="field field-row">
          <label class="muted small" for={`vol-${s.id}`}>{tr('browser.volume')}</label>
          <input id={`vol-${s.id}`} type="range" min={0} max={100} step={5} value={volume} onChange={(e) => put({ on, volume: Math.round(Number((e.target as HTMLInputElement).value)) }, 'sound-volume')} aria-valuetext={`${volume} %`} />
          <span class="mono small">{volume} %</span>
          <button class="btn ghost small" onClick={() => void test()}>
            <Icon name="volume-2" size={13} /> {tr('browser.soundTest')}
          </button>
        </div>
      )}
      {on && link?.online && link.sound === false && <p class="small wiz-warn">{tr('browser.soundOld')}</p>}
    </div>
  );
}

/** A browser screen's part of its Connection tab: the link, following its size, pairing. */
export function BrowserSettings({ s, link, setDevice }: { s: Screen; link?: BrowserLink; setDevice: (d: DeviceConfig) => void }) {
  const dev = s.device as BrowserDevice;
  const [pairing, setPairing] = useState(false);
  const id = useId();
  const paired = !!dev.key;
  const name = dev.id || dev.uid;
  const revoke = async () => {
    if (!confirm(t('browser.revokeConfirm', { id: name }))) return;
    try {
      await api.unpairBrowser(s.id);
      notify(t('browser.revoked', { id: name }), 'ok');
    } catch (err) {
      notify(errorText(err), 'error');
    }
  };
  return (
    <div class="sub-form remote-form">
      <div class="muted small">
        <b>{name}</b> · id <span class="mono">{dev.uid.slice(-4).toUpperCase()}</span>
        {link?.online && link.address ? ` · ${link.address} · ${link.w}×${link.h}` : ''}
      </div>
      {link?.online && (
        <div class="muted small" role="status">
          {t('browser.status', { fps: link.fps, rtt: link.rttMs ?? '—', dec: link.decodeMs ?? '—' })}
          {link.lastFrameAt ? ` · ${clock(link.lastFrameAt, { seconds: true })}` : ''}
        </div>
      )}
      {link && !link.server && paired && <p class="small wiz-warn">{tr('device.browserServerOff')}</p>}
      <div class="field field-row">
        <Toggle id={id} checked={dev.follow !== false} onChange={(v) => setDevice(v ? (({ follow: _f, ...rest }) => rest)(dev) : { ...dev, follow: false })} />
        <label for={id}>{tr('browser.follow')}</label>
      </div>
      <Help text={tr('browser.followHelp')} />
      <div class="row wrap">
        <button class={`btn small ${paired ? 'ghost' : 'primary'}`} onClick={() => setPairing(true)} disabled={pairing}>
          <Icon name="link" size={13} /> {paired ? tr('remote.pairAgain') : tr('remote.pair')}
        </button>
        {paired && (
          <button class="btn ghost small" onClick={() => void revoke()}>
            <Icon name="unlink" size={13} /> {tr('browser.revoke')}
          </button>
        )}
        <a class="btn ghost small" href={browserGuideUrl()} target="_blank" rel="noreferrer">
          <Icon name="book-open" size={13} /> {tr('browser.guide')}
        </a>
      </div>
      {pairing && <BrowserPairBox screenId={s.id} onCancel={() => setPairing(false)} onDone={() => setPairing(false)} />}
    </div>
  );
}
