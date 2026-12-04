/**
 * The browser screen's page (docs/browser-screens.md), served by the
 * network-screens server at http://<kiosko>:7429/: a code to pair it, then the
 * screen full-bleed. Tap for full screen, hold (or the corner) for the menu.
 * The talking is client.ts; this draws, keeps the screen awake, follows
 * the window's size and plays sounds (sound.ts).
 */
import { MAX_SIDE, type Patch } from '@kiosko/core/viewer-kit';
import { ViewerClient, type ViewerState, type WsLike } from './client.ts';
import { SoundPlayer, type AudioLike, type SpeechLike, type UtteranceLike } from './sound.ts';
import { StepQueue } from './steps.ts';
import { textsFor, viewerLang } from './texts.ts';

const lang = viewerLang(navigator.languages?.length ? navigator.languages : [navigator.language || 'en']);
const tx = textsFor(lang);
document.documentElement.lang = lang;
document.title = tx.title;

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
};

// ---- the page ------------------------------------------------------------------

const canvas = el('canvas', 'screen');
const g = canvas.getContext('2d', { alpha: false })!;
const card = el('div', 'card');
const brand = el('div', 'brand', 'KIOSKO');
const message = el('div', 'message');
const code = el('div', 'code');
const steps = el('p', 'steps', tx.steps);
const who = el('p', 'who');
card.append(brand, message, code, steps, who);
const dot = el('div', 'offline-dot');
dot.title = tx.offline;
const corner = el('button', 'corner', '⋯');
corner.setAttribute('aria-label', tx.menu);
const menu = el('div', 'menu');
menu.hidden = true;
const fullBtn = el('button', '', tx.full);
const soundBtn = el('button', '', tx.sound);
const forgetBtn = el('button', '', tx.forget);
const closeBtn = el('button', '', tx.close);
const awake = el('p', 'awake');
const hint = el('p', 'hint', tx.hint);
menu.append(fullBtn, soundBtn, forgetBtn, closeBtn, awake, hint);
/** "Tap to turn the sound on": while a sound waits for a touch (the browser's autoplay rule). */
const soundHint = el('button', 'sound-hint', tx.soundTap);
soundHint.hidden = true;
soundHint.setAttribute('aria-live', 'polite');
document.body.append(canvas, card, dot, corner, menu, soundHint);

let hasFrame = false;

/** The picture to ask Kiosko for: the window in device pixels, the longer side at most MAX_SIDE. */
function size(): { w: number; h: number } {
  const cw = Math.max(1, window.innerWidth), ch = Math.max(1, window.innerHeight);
  const scale = Math.min(window.devicePixelRatio || 1, MAX_SIDE / Math.max(cw, ch));
  return { w: Math.round(cw * scale), h: Math.round(ch * scale) };
}

/** What it calls itself in the editor's list. */
function deviceName(): string {
  const ua = navigator.userAgent;
  if (/iPad|Macintosh.*Mobile|Macintosh(?=.*Safari)(?!.*Chrome)/.test(ua) && navigator.maxTouchPoints > 1) return 'iPad';
  if (/iPhone/.test(ua)) return 'iPhone';
  if (/Android/.test(ua)) {
    const model = /Android [\d.]+; ([^;)]+?)(?: Build|\))/.exec(ua)?.[1]?.trim();
    return (model && model !== 'K' ? model : /Mobile/.test(ua) ? 'Android phone' : 'Android tablet').slice(0, 32);
  }
  const browser = /Firefox\//.test(ua) ? 'Firefox' : /Edg\//.test(ua) ? 'Edge' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : 'Browser';
  const os = /Windows/.test(ua) ? 'Windows' : /Mac OS X/.test(ua) ? 'Mac' : /CrOS/.test(ua) ? 'ChromeOS' : /Linux/.test(ua) ? 'Linux' : '';
  return os ? `${browser} ${os}` : browser;
}

function fitCanvas(): void {
  const s = size();
  if (canvas.width === s.w && canvas.height === s.h) return;
  // Drawn straight on the screen: kept apart first, a new size clears the canvas.
  if (last === canvas) {
    frame.width = canvas.width;
    frame.height = canvas.height;
    fg.drawImage(canvas, 0, 0);
    last = frame;
  }
  canvas.width = s.w;
  canvas.height = s.h;
  redraw();
}

/**
 * The picture as Kiosko painted it, at its own size: a whole frame replaces
 * it, parts are drawn over it. When it has the screen canvas's size (the
 * browser follows its size: the usual case) it is drawn straight on the
 * screen, nothing copied. Otherwise it is kept here and shown scaled, only
 * the area that changed.
 */
const frame = el('canvas');
const fg = frame.getContext('2d', { alpha: false })!;
/** The picture (null: none yet): the screen canvas itself, or `frame`. */
let last: HTMLCanvasElement | null = null;
/** What changed in `frame` since it was last shown, in its pixels. */
let dirty: { x0: number; y0: number; x1: number; y1: number } | null = null;

/** Where the picture goes on the screen: as big as it fits, centred. */
function placement(iw: number, ih: number): { ox: number; oy: number; kx: number; ky: number; w: number; h: number } {
  const k = Math.min(canvas.width / iw, canvas.height / ih);
  const w = Math.round(iw * k), h = Math.round(ih * k);
  return { ox: Math.round((canvas.width - w) / 2), oy: Math.round((canvas.height - h) / 2), kx: w / iw, ky: h / ih, w, h };
}

/** The whole screen again: black, and the picture over it. */
function redraw(): void {
  dirty = null;
  if (last === canvas) return;
  g.fillStyle = '#000';
  g.fillRect(0, 0, canvas.width, canvas.height);
  if (!last || !last.width || !last.height) return;
  const p = placement(last.width, last.height);
  g.imageSmoothingQuality = 'high';
  g.drawImage(last, p.ox, p.oy, p.w, p.h);
}

/**
 * Shows what changed in `frame` since last time. Only that area, scaled as
 * the whole picture is (the same source points for the same screen pixels),
 * with a margin around it so the smoothing reads the right neighbours; the
 * whole picture when most of it changed.
 */
function showChanges(): void {
  const d = dirty;
  dirty = null;
  if (!d || last !== frame) return;
  const iw = frame.width, ih = frame.height;
  if ((d.x1 - d.x0) * (d.y1 - d.y0) > iw * ih * 0.5) return redraw();
  const p = placement(iw, ih);
  // Screen pixels that show the change, and the picture's pixels that feed them.
  const dx0 = Math.max(p.ox, Math.floor(p.ox + d.x0 * p.kx) - 1), dy0 = Math.max(p.oy, Math.floor(p.oy + d.y0 * p.ky) - 1);
  const dx1 = Math.min(p.ox + p.w, Math.ceil(p.ox + d.x1 * p.kx) + 1), dy1 = Math.min(p.oy + p.h, Math.ceil(p.oy + d.y1 * p.ky) + 1);
  const m = Math.ceil(2 / Math.min(1, p.kx, p.ky)) + 1;
  const sx0 = Math.max(0, d.x0 - m), sy0 = Math.max(0, d.y0 - m), sx1 = Math.min(iw, d.x1 + m), sy1 = Math.min(ih, d.y1 + m);
  g.save();
  g.beginPath();
  g.rect(dx0, dy0, dx1 - dx0, dy1 - dy0);
  g.clip();
  g.imageSmoothingQuality = 'high';
  g.drawImage(frame, sx0, sy0, sx1 - sx0, sy1 - sy0, p.ox + sx0 * p.kx, p.oy + sy0 * p.ky, (sx1 - sx0) * p.kx, (sy1 - sy0) * p.ky);
  g.restore();
}

/** Draws a decoded picture at (x, y) of the picture; one covering it all may change its size. */
function put(img: ImageBitmap | HTMLImageElement, x: number, y: number, width: number, height: number): boolean {
  const iw = 'naturalWidth' in img ? img.naturalWidth : img.width;
  const ih = 'naturalHeight' in img ? img.naturalHeight : img.height;
  if (x === 0 && y === 0 && iw === width && ih === height) {
    if (width === canvas.width && height === canvas.height) {
      last = canvas;
      dirty = null;
      // Not needed any more: its memory back.
      if (frame.width) frame.width = frame.height = 0;
    } else {
      if (frame.width !== width || frame.height !== height) {
        frame.width = width;
        frame.height = height;
      }
      last = frame;
    }
  } else if (!last || last.width !== width || last.height !== height) return false;
  if (last === canvas) {
    g.drawImage(img, x, y);
    return true;
  }
  fg.drawImage(img, x, y);
  dirty = dirty ? { x0: Math.min(dirty.x0, x), y0: Math.min(dirty.y0, y), x1: Math.max(dirty.x1, x + iw), y1: Math.max(dirty.y1, y + ih) } : { x0: x, y0: y, x1: x + iw, y1: y + ih };
  return true;
}

function release(img: ImageBitmap | HTMLImageElement): void {
  if ('close' in img) img.close();
}

/** Steps of parts waiting for their time (PATCH), decoded under a budget: steps.ts. */
const stepQueue = new StepQueue<ImageBitmap | HTMLImageElement>({
  decode,
  release,
  draw: (parts, width, height, n) => {
    let ok = true;
    for (const p of parts) ok = put(p.img, p.x, p.y, width, height) && ok;
    // The frame on the glass now, for the taps that land on it.
    if (ok) touchShown(n);
    return ok;
  },
  shown: (lost) => {
    showChanges();
    if (!hasFrame) {
      hasFrame = true;
      show(client.state);
    }
    // Parts for a picture this viewer doesn't have (it was hidden, a step got lost): the whole picture again.
    if (lost) client.wake();
  },
  now: () => performance.now(),
});

function clearQueue(): void {
  stepQueue.clear();
}

async function onPatch(p: Patch, done: (ok: boolean, decodeMs?: number) => void): Promise<void> {
  // Hidden: taken, not drawn; it asks for the picture again when back.
  if (document.hidden) {
    clearQueue();
    return done(true);
  }
  const r = await stepQueue.take(p);
  done(r.ok, r.ok ? r.decodeMs : undefined);
}

async function decode(bytes: Uint8Array): Promise<ImageBitmap | HTMLImageElement> {
  const type = bytes[0] === 0x89 ? 'image/png' : 'image/jpeg';
  const blob = new Blob([bytes as BlobPart], { type });
  if (typeof createImageBitmap === 'function') return createImageBitmap(blob);
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    return img;
  } finally {
    URL.revokeObjectURL(url);
  }
}

function show(s: ViewerState): void {
  document.body.dataset.state = s.kind;
  const offline = s.kind === 'offline';
  if (offline && s.tries >= 3) movedToHttps();
  dot.hidden = !(offline && hasFrame);
  card.hidden = (s.kind === 'live' || offline || s.kind === 'connecting') && hasFrame;
  code.hidden = steps.hidden = s.kind !== 'pairing';
  forgetBtn.hidden = !client.paired;
  if (s.kind === 'pairing') {
    message.textContent = tx.pair;
    code.textContent = `${s.code.slice(0, 3)} ${s.code.slice(3)}`;
    who.textContent = `${tx.thisOne}${lang.startsWith('zh') ? '：' : ': '}${deviceName()} · ${client.uid.slice(-4).toUpperCase()}`;
  } else {
    message.textContent = offline ? tx.offline : tx.connecting;
    who.textContent = location.host;
  }
}

// ---- sound: chimes and sentences from Kiosko (CUE) -----------------------------------------------

/** Someone turned the sound on here before: after a reload the page asks for a touch again at once. */
const SOUND_WISH = 'kiosko.sound';
const sound = new SoundPlayer({
  audio: () => {
    const A = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    return A ? (new A() as unknown as AudioLike) : null;
  },
  speech: 'speechSynthesis' in window ? (window.speechSynthesis as unknown as SpeechLike) : null,
  Utterance: typeof SpeechSynthesisUtterance === 'function' ? (SpeechSynthesisUtterance as unknown as new (text: string) => UtteranceLike) : null,
  onLocked: (locked) => (soundHint.hidden = !locked),
});
const wished = (): boolean => {
  try {
    return localStorage.getItem(SOUND_WISH) === '1';
  } catch {
    return false;
  }
};
const unlockSound = (wish: boolean) => {
  sound.unlock();
  soundHint.hidden = true;
  if (!wish) return;
  try {
    localStorage.setItem(SOUND_WISH, '1');
  } catch {
    /* private mode: asked again next time */
  }
};
// Any touch or key opens the sound (the browser counts these as the person's own).
for (const type of ['pointerup', 'keydown'] as const) document.addEventListener(type, () => unlockSound(false), { capture: true });
soundHint.addEventListener('click', () => unlockSound(true));
soundBtn.addEventListener('click', () => {
  unlockSound(true);
  openMenu(false);
  sound.play({ chime: 'soft', say: null, lang: 'en', volume: 60 });
});
if (wished() && sound.locked) soundHint.hidden = false;

const client = new ViewerClient({
  url: `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`,
  store: localStorage,
  WebSocket: WebSocket as unknown as new (url: string) => WsLike,
  id: deviceName(),
  size,
  onState: show,
  onPatch: (p, done) => void onPatch(p, done),
  now: () => performance.now(),
  input: true,
  onSet: touchSet,
  onCue: (c) => sound.play(c),
  onUpdate: () => reloadWhenIdle(),
  onFrame: (n, bytes, done) => {
    // Hidden (another tab, the tablet asleep): taken, not drawn; it asks for the picture again when back.
    if (document.hidden) return done(true);
    const t0 = performance.now();
    decode(bytes).then(
      (img) => {
        // A whole frame: what was queued in parts is older.
        clearQueue();
        const iw = 'naturalWidth' in img ? img.naturalWidth : img.width;
        const ih = 'naturalHeight' in img ? img.naturalHeight : img.height;
        put(img, 0, 0, iw, ih);
        release(img);
        touchShown(n);
        fitCanvas();
        showChanges();
        if (!hasFrame) {
          hasFrame = true;
          show(client.state);
        }
        done(true, performance.now() - t0);
      },
      () => done(false),
    );
  },
});

// ---- size, visibility ----------------------------------------------------------------

let resizeTimer: ReturnType<typeof setTimeout> | null = null;
const resized = () => {
  fitCanvas();
  // Turning a tablet goes through odd sizes: tell Kiosko once it has settled.
  if (resizeTimer) clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => client.sizeChanged(), 700);
};
window.addEventListener('resize', resized);
window.addEventListener('orientationchange', resized);

/**
 * Hidden this long (another tab, the screen off): the connection goes, so
 * Kiosko stops painting for it (as for a panel unplugged) and the phone
 * stops taking frames nobody sees. Back in front, it connects again and gets
 * the picture at once.
 */
const SLEEP_AFTER_MS = 10_000;
let sleepTimer: ReturnType<typeof setTimeout> | null = null;
function visibility(): void {
  if (document.hidden) {
    sleepTimer ??= setTimeout(() => {
      sleepTimer = null;
      if (document.hidden) client.stop();
    }, SLEEP_AFTER_MS);
    return;
  }
  if (sleepTimer) clearTimeout(sleepTimer);
  sleepTimer = null;
  client.start();
  client.wake();
  void keepAwake();
}
document.addEventListener('visibilitychange', visibility);
// Back from the bfcache, a frozen page resumed, a phone waking: a new connection if the old one went.
window.addEventListener('pageshow', () => client.wake());
document.addEventListener('resume', () => client.wake());
window.addEventListener('online', () => client.wake());

// ---- keeping the screen on -------------------------------------------------------------

type Sentinel = { released: boolean; addEventListener(t: 'release', f: () => void): void };
let lock: Sentinel | null = null;
let video: HTMLVideoElement | null = null;

/**
 * The Wake Lock API where there is one: only in a secure context (https, or
 * http://127.0.0.1 through `adb reverse`). Elsewhere a tiny muted video that
 * keeps playing (what NoSleep.js does), its frames drawn here: browsers keep the
 * screen on while a video plays. Some don't for a muted one: the guide says
 * what else to do (the tablet's own setting, a kiosk browser app).
 */
async function keepAwake(): Promise<void> {
  const wl = (navigator as Navigator & { wakeLock?: { request(t: 'screen'): Promise<Sentinel> } }).wakeLock;
  if (wl && window.isSecureContext) {
    if (lock && !lock.released) return;
    try {
      lock = await wl.request('screen');
      lock.addEventListener('release', () => (awake.textContent = tx.awakeNone));
      awake.textContent = tx.awakeLock;
      return;
    } catch {
      /* not allowed now (hidden, power saving): the video */
    }
  }
  if (video) {
    if (video.paused) void video.play().catch(() => undefined);
    return;
  }
  const c = el('canvas');
  c.width = c.height = 2;
  const cg = c.getContext('2d')!;
  const capture = (c as HTMLCanvasElement & { captureStream?: (fps: number) => MediaStream }).captureStream;
  if (!capture) {
    awake.textContent = tx.awakeNone;
    return;
  }
  let tick = 0;
  // A frame now and then: a stream that doesn't change may count as paused.
  setInterval(() => {
    cg.fillStyle = tick++ % 2 ? '#000' : '#010101';
    cg.fillRect(0, 0, 2, 2);
    // Paused behind its back (another app's sound, a call): playing again, or the screen may sleep days later.
    if (video?.paused && !document.hidden) void video.play().catch(() => undefined);
  }, 1000);
  video = el('video', 'awake-video');
  video.muted = true;
  video.setAttribute('muted', '');
  video.setAttribute('playsinline', '');
  video.setAttribute('aria-hidden', 'true');
  video.srcObject = capture.call(c, 1);
  document.body.append(video);
  try {
    await video.play();
    awake.textContent = tx.awakeVideo;
  } catch {
    awake.textContent = tx.awakeNone;
  }
}

// ---- a newer Kiosko -----------------------------------------------------------------

const RELOADED = 'kiosko.viewer.reloaded';

let askedHttps = 0;
/**
 * Kiosko may have switched this server to HTTPS, with plain http redirected, while this page
 * stayed open over http: its WebSocket then fails for good. A plain request tells (a redirect, not
 * a page): the page loads again, so it comes back over https, where it is paired again (a page
 * at https:// is another site to the browser, with storage of its own). Asked at most every 30 s.
 */
function movedToHttps(): void {
  if (location.protocol !== 'http:' || Date.now() - askedHttps < 30_000) return;
  askedHttps = Date.now();
  fetch(location.pathname, { redirect: 'manual', cache: 'no-store' }).then(
    (r) => void (r.type === 'opaqueredirect' && reloadWhenIdle()),
    () => undefined,
  );
}

/**
 * Kiosko was updated while this page stayed open (it serves another
 * viewer, or speaks another protocol): the page loads again to get the new
 * one, once nothing is moving on it (no steps waiting, the menu closed), or
 * after a minute anyway. Never twice in ten minutes, so a cache that keeps
 * serving the old page can't make it loop.
 */
function reloadWhenIdle(): void {
  let before = 0;
  try {
    before = Number(sessionStorage.getItem(RELOADED)) || 0;
  } catch {
    /* no storage: the tag alone, which a reload makes the same */
  }
  if (Math.abs(Date.now() - before) < 10 * 60_000) return;
  const since = Date.now();
  const attempt = (): void => {
    if ((stepQueue.length || !menu.hidden) && Date.now() - since < 60_000) return void setTimeout(attempt, 1000);
    try {
      sessionStorage.setItem(RELOADED, String(Date.now()));
    } catch {
      /* as above */
    }
    location.reload();
  };
  attempt();
}

// ---- touch: full screen, the menu ---------------------------------------------------------

function fullScreen(): void {
  const d = document.documentElement as HTMLElement & { webkitRequestFullscreen?: () => void };
  const doc = document as Document & { webkitFullscreenElement?: Element };
  if (document.fullscreenElement || doc.webkitFullscreenElement) return;
  if (d.requestFullscreen) d.requestFullscreen({ navigationUI: 'hide' }).catch(() => undefined);
  else d.webkitRequestFullscreen?.();
}

const openMenu = (open: boolean) => {
  menu.hidden = !open;
  document.body.classList.toggle('menu-open', open);
};

let pressTimer: ReturnType<typeof setTimeout> | null = null;
let longPress = false;
document.addEventListener('pointerdown', (e) => {
  if (menu.contains(e.target as Node) || e.target === corner || e.target === soundHint) return;
  longPress = false;
  pressTimer = setTimeout(() => {
    longPress = true;
    openMenu(true);
  }, 700);
});
const cancelPress = () => pressTimer && clearTimeout(pressTimer);
document.addEventListener('pointercancel', cancelPress);
document.addEventListener('pointerup', (e) => {
  cancelPress();
  if (longPress || menu.contains(e.target as Node) || e.target === corner || e.target === soundHint) return;
  if (!menu.hidden) return openMenu(false);
  fullScreen();
  void keepAwake();
});
document.addEventListener('contextmenu', (e) => e.preventDefault());
corner.addEventListener('click', () => openMenu(menu.hidden));
fullBtn.addEventListener('click', () => {
  openMenu(false);
  fullScreen();
});
closeBtn.addEventListener('click', () => openMenu(false));
forgetBtn.addEventListener('click', () => {
  if (!confirm(tx.forgetAsk)) return;
  openMenu(false);
  hasFrame = false;
  last = null;
  clearQueue();
  redraw();
  client.forget();
});

// ---- touch: taps for Kiosko (docs/es/estudio-tactil.md) ---------------------------------------

/** A tap: the finger down and up within this long (under the menu's 700 ms)… */
const TAP_MS = 500;
/** …moving less than this share of the window's short side, and at least `TAP_SLOP_PX`. */
const TAP_SLOP = 0.03;
const TAP_SLOP_PX = 12;

/** Kiosko wants taps, and the ring where it was touched (SET). */
let tapsOn = true;
let ringOn = true;
/** The number of the frame (or parts) drawn last: what is on the glass. */
let glassN: number | null = null;
/** The finger down, while it may still be a tap: where, when, on which frame, and what the page was then. */
let down: { id: number; x: number; y: number; t: number; n: number | null; at: { x: number; y: number } | null; full: boolean; menu: boolean } | null = null;
/** A tap asked for full screen: if it didn't come, taps go to Kiosko from then on (a browser that can't). */
let askedFull = false;
let fullFailed = false;

function touchSet(o: { input?: boolean; ring?: boolean }): void {
  if (o.input !== undefined) tapsOn = o.input;
  if (o.ring !== undefined) ringOn = o.ring;
}

/** A frame (or a step of parts) is on the glass now. */
function touchShown(n: number): void {
  glassN = n;
}

function isFull(): boolean {
  const doc = document as Document & { webkitFullscreenElement?: Element };
  return !!(document.fullscreenElement || doc.webkitFullscreenElement);
}

/** Whether a tap can make the page full screen: then the first one only does that, as before. */
function canFull(): boolean {
  const doc = document as Document & { webkitFullscreenEnabled?: boolean };
  return !fullFailed && !!(document.fullscreenEnabled || doc.webkitFullscreenEnabled);
}

/** A point of the window on the frame's own pixels (`redraw`'s fit undone); null on the black bars. */
function framePoint(clientX: number, clientY: number): { x: number; y: number } | null {
  if (!last || !last.width || !last.height) return null;
  const r = canvas.getBoundingClientRect();
  if (!r.width || !r.height) return null;
  const cx = ((clientX - r.left) * canvas.width) / r.width;
  const cy = ((clientY - r.top) * canvas.height) / r.height;
  const iw = last.width, ih = last.height;
  const k = Math.min(canvas.width / iw, canvas.height / ih);
  const w = Math.round(iw * k), h = Math.round(ih * k);
  const x = ((cx - Math.round((canvas.width - w) / 2)) * iw) / w;
  const y = ((cy - Math.round((canvas.height - h) / 2)) * ih) / h;
  return x >= 0 && y >= 0 && x < iw && y < ih ? { x, y } : null;
}

/** The mark where it was touched, at once: Kiosko's answer takes a moment. */
function ring(clientX: number, clientY: number): void {
  const r = el('div', 'tap-ring');
  r.style.left = `${clientX}px`;
  r.style.top = `${clientY}px`;
  document.body.append(r);
  setTimeout(() => r.remove(), 600);
}

document.addEventListener('pointerdown', (e) => {
  if (!e.isPrimary || (e.pointerType === 'mouse' && e.button !== 0)) return void (down = null);
  // Full screen was asked for and didn't come: this browser can't (or won't); taps go anyway.
  if (askedFull && !isFull()) fullFailed = true;
  askedFull = false;
  if (menu.contains(e.target as Node) || e.target === corner || e.target === soundHint) return void (down = null);
  down = { id: e.pointerId, x: e.clientX, y: e.clientY, t: performance.now(), n: glassN, at: framePoint(e.clientX, e.clientY), full: isFull(), menu: !menu.hidden };
});
const slop = () => Math.max(TAP_SLOP_PX, TAP_SLOP * Math.min(window.innerWidth, window.innerHeight));
document.addEventListener('pointermove', (e) => {
  if (down && e.pointerId === down.id && Math.hypot(e.clientX - down.x, e.clientY - down.y) > slop()) down = null;
});
document.addEventListener('pointercancel', () => (down = null));
document.addEventListener('pointerup', (e) => {
  const d = down;
  down = null;
  if (!d || e.pointerId !== d.id || d.menu) return;
  const age = performance.now() - d.t;
  if (age >= TAP_MS || Math.hypot(e.clientX - d.x, e.clientY - d.y) > slop()) return;
  // The first tap while not full screen only makes it so, as before.
  if (!d.full && canFull()) {
    askedFull = true;
    return;
  }
  // Only on the picture (not its black bars), with the number of the frame that was there when the finger went down.
  if (!tapsOn || !d.at || d.n === null || client.state.kind !== 'live' || !hasFrame) return;
  if (client.tap(d.at.x, d.at.y, d.n, age) && ringOn) ring(d.x, d.y);
});

fitCanvas();
show(client.state);
client.start();
void keepAwake();
