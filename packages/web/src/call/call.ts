/**
 * The reception page (docs/rest-webhook.md, "Reception page"): call the next
 * ticket of a queue to a destination, call it again, or cancel it. Each
 * button is a push to Kiosko (`POST /api/push/<name>`, push-api.ts) with the
 * waiting-room plugin's payload: `{ id, to, service, action }`.
 *
 * Served by the editor (http://127.0.0.1:7420/call/) and, only while the
 * network-screens server takes pushes from the network, by it too
 * (https://<kiosko>:7429/call/). The page itself holds no secret: the push
 * name's token is typed in it and kept in this browser (for the session, or
 * on this computer if asked), and sent with each push.
 *
 * Only tickets and destinations: the page has no field for a name.
 */
import { viewerLang } from '../viewer/texts.ts';
import { callTexts, fill, numberOf, ticket, type CallText } from './texts.ts';

const lang = viewerLang(navigator.languages?.length ? navigator.languages : [navigator.language || 'en']);
const tx = callTexts(lang);
const t = (k: CallText, params: Record<string, string> = {}) => fill(tx[k], params);
document.documentElement.lang = lang;
document.title = `${tx.title} · Kiosko`;

// ---- what is kept: the setup and the counter here, the token apart --------------------------

const STATE = 'kiosko.call';
const TOKEN = 'kiosko.call.token';

interface Kept {
  name: string;
  service: string;
  letter: string;
  to: string;
  next: number;
  current: { id: string; to: string } | null;
}

function storage(kind: 'local' | 'session'): Storage | null {
  try {
    return kind === 'local' ? window.localStorage : window.sessionStorage;
  } catch {
    return null;
  }
}

function load(): Kept {
  const base: Kept = { name: 'waiting-room', service: '', letter: 'A', to: '', next: 1, current: null };
  try {
    const raw = JSON.parse(storage('local')?.getItem(STATE) ?? 'null') as Partial<Kept> | null;
    if (!raw || typeof raw !== 'object') return base;
    const s = (v: unknown, d: string, n: number) => (typeof v === 'string' ? v.slice(0, n) : d);
    return {
      name: s(raw.name, base.name, 64) || base.name,
      service: s(raw.service, '', 40),
      letter: s(raw.letter, base.letter, 6),
      to: s(raw.to, '', 48),
      next: typeof raw.next === 'number' && Number.isInteger(raw.next) && raw.next > 0 ? raw.next : 1,
      current: raw.current && typeof raw.current.id === 'string' ? { id: raw.current.id.slice(0, 24), to: typeof raw.current.to === 'string' ? raw.current.to.slice(0, 48) : '' } : null,
    };
  } catch {
    return base;
  }
}

const kept = load();
const save = () => {
  try {
    storage('local')?.setItem(STATE, JSON.stringify(kept));
  } catch {
    /* kept for this page only */
  }
};
const rememberedToken = () => storage('local')?.getItem(TOKEN) ?? null;
function keepToken(token: string, remember: boolean): void {
  try {
    if (remember) {
      storage('local')?.setItem(TOKEN, token);
      storage('session')?.removeItem(TOKEN);
    } else {
      storage('local')?.removeItem(TOKEN);
      storage('session')?.setItem(TOKEN, token);
    }
  } catch {
    /* typed again next time */
  }
}

// ---- the page ----------------------------------------------------------------------------------

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<HTMLElementTagNameMap[K]> = {}, ...kids: (Node | string)[]): HTMLElementTagNameMap[K] => {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...kids);
  return e;
};

let ids = 0;
/** A labelled field, with its help under it (read by screen readers with the field). */
function field(label: string, input: HTMLInputElement, help?: string): HTMLElement {
  input.id = `f${++ids}`;
  const wrap = el('div', {}, el('label', { htmlFor: input.id }, label), input);
  if (help) {
    const h = el('span', { className: 'help', id: `${input.id}-help` }, help);
    input.setAttribute('aria-describedby', h.id);
    wrap.append(h);
  }
  return wrap;
}

const nameIn = el('input', { type: 'text', value: kept.name, autocomplete: 'off', spellcheck: false });
const tokenIn = el('input', { type: 'password', autocomplete: 'off', spellcheck: false, value: rememberedToken() ?? storage('session')?.getItem(TOKEN) ?? '' });
const rememberIn = el('input', { type: 'checkbox', checked: rememberedToken() !== null });
const serviceIn = el('input', { type: 'text', value: kept.service, maxLength: 40 });
const letterIn = el('input', { type: 'text', value: kept.letter, maxLength: 6, autocomplete: 'off' });
const toIn = el('input', { type: 'text', value: kept.to, maxLength: 48 });
const nextIn = el('input', { type: 'text', value: ticket(kept.letter, kept.next), maxLength: 24, autocomplete: 'off' });

rememberIn.id = 'remember';
const setup = el(
  'details',
  { className: 'card', open: !tokenIn.value },
  el('summary', {}, tx.setup),
  field(tx.name, nameIn),
  field(tx.token, tokenIn, tx.tokenHelp),
  el('label', { className: 'check', htmlFor: rememberIn.id }, rememberIn, tx.remember),
  field(tx.queue, serviceIn, tx.queueHelp),
  field(tx.letter, letterIn),
  field(tx.to, toIn, tx.toHelp),
);

const callBtn = el('button', { type: 'button', className: 'primary' }, tx.callNext);
const nowTicket = el('p', { className: 'ticket' });
const repeatBtn = el('button', { type: 'button' }, tx.repeat);
const cancelBtn = el('button', { type: 'button' }, tx.cancel);
const status = el('p', { className: 'status' });
status.setAttribute('role', 'status');
status.setAttribute('aria-live', 'polite');

const app = document.getElementById('app')!;
app.append(
  el('h1', {}, tx.title),
  setup,
  el('section', { className: 'card' }, field(tx.next, nextIn), callBtn),
  el('section', { className: 'card' }, el('p', { className: 'now' }, tx.current), nowTicket, el('div', { className: 'row' }, repeatBtn, cancelBtn), status),
  el('p', { className: 'privacy' }, tx.privacy),
);
app.removeAttribute('aria-busy');

function showCurrent(): void {
  const c = kept.current;
  nowTicket.textContent = c ? (c.to ? `${c.id} → ${c.to}` : c.id) : tx.none;
  repeatBtn.disabled = cancelBtn.disabled = !c || busy;
  callBtn.disabled = busy;
}

function say(text: string, kind: 'ok' | 'error' | '' = ''): void {
  status.className = `status ${kind}`.trim();
  status.setAttribute('aria-live', kind === 'error' ? 'assertive' : 'polite');
  status.textContent = text;
}

// The setup is kept as it is typed (the token only where asked).
for (const i of [nameIn, serviceIn, letterIn, toIn]) {
  i.addEventListener('change', () => {
    kept.name = nameIn.value.trim() || 'waiting-room';
    kept.service = serviceIn.value.trim();
    kept.to = toIn.value.trim();
    if (i === letterIn) {
      kept.letter = letterIn.value.trim();
      nextIn.value = ticket(kept.letter, kept.next);
    }
    save();
  });
}
const tokenChanged = () => keepToken(tokenIn.value.trim(), rememberIn.checked);
tokenIn.addEventListener('change', tokenChanged);
rememberIn.addEventListener('change', tokenChanged);

// ---- the pushes ----------------------------------------------------------------------------------

let busy = false;

/** Sends one push; the error to show, or null when Kiosko took it. */
async function push(body: Record<string, unknown>): Promise<string | null> {
  const token = tokenIn.value.trim();
  if (!token) {
    setup.open = true;
    tokenIn.focus();
    return tx.needToken;
  }
  try {
    const r = await fetch(`/api/push/${encodeURIComponent(kept.name)}`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify(body),
      cache: 'no-store',
      credentials: 'omit',
    });
    if (r.ok) return null;
    if (r.status === 401) return tx.unauthorized;
    if (r.status === 429) return tx.tooMany;
    if (r.status === 404 || r.status === 405) return tx.notOn;
    return t('failed', { why: `HTTP ${r.status}` });
  } catch (err) {
    return t('failed', { why: err instanceof Error ? err.message : String(err) });
  }
}

async function act(kind: 'call' | 'recall' | 'cancel'): Promise<void> {
  if (busy) return;
  const c = kept.current;
  const id = kind === 'call' ? nextIn.value.trim() : c?.id;
  if (!id) return say(tx.needTicket, 'error');
  const to = kind === 'call' ? kept.to : (c?.to ?? '');
  busy = true;
  showCurrent();
  say(tx.sending);
  const body = { id, action: kind, ...(to && kind !== 'cancel' ? { to } : {}), ...(kept.service ? { service: kept.service } : {}) };
  const error = await push(body);
  busy = false;
  if (error) {
    showCurrent();
    return say(error, 'error');
  }
  if (kind === 'call') {
    kept.current = { id, to };
    const n = numberOf(id);
    kept.next = n !== null ? n + 1 : kept.next + 1;
    nextIn.value = ticket(kept.letter, kept.next);
    say(to ? t('called', { id, to }) : t('calledNoTo', { id }), 'ok');
  } else if (kind === 'recall') say(t('recalled', { id }), 'ok');
  else {
    kept.current = null;
    say(t('cancelled', { id }), 'ok');
  }
  save();
  showCurrent();
}

callBtn.addEventListener('click', () => void act('call'));
repeatBtn.addEventListener('click', () => void act('recall'));
cancelBtn.addEventListener('click', () => void act('cancel'));
showCurrent();
