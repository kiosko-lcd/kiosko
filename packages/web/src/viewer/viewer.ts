/**
 * The browser screen's page (docs/browser-screens.md), served by the
 * network-screens server at http://<kiosko>:7429/: a code to pair it, then the
 * screen full-bleed. Tap for full screen, hold (or the corner) for the menu.
 * The talking is client.ts; this draws, keeps the screen awake and follows
 * the window's size.
 */
import { MAX_SIDE, type Patch } from '@kiosko/core/viewer-kit';
import { ViewerClient, type ViewerState, type WsLike } from './client.ts';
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
const forgetBtn = el('button', '', tx.forget);
const closeBtn = el('button', '', tx.close);
const awake = el('p', 'awake');
const hint = el('p', 'hint', tx.hint);
menu.append(fullBtn, forgetBtn, closeBtn, awake, hint);
document.body.append(canvas, card, dot, corner, menu);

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
  draw: (parts, width, height) => {
    let ok = true;
    for (const p of parts) ok = put(p.img, p.x, p.y, width, height) && ok;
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

const client = new ViewerClient({
  url: `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`,
  store: localStorage,
  WebSocket: WebSocket as unknown as new (url: string) => WsLike,
  id: deviceName(),
  size,
  onState: show,
  onPatch: (p, done) => void onPatch(p, done),
  now: () => performance.now(),
  onUpdate: () => reloadWhenIdle(),
  onFrame: (_n, bytes, done) => {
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
  if (menu.contains(e.target as Node) || e.target === corner) return;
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
  if (longPress || menu.contains(e.target as Node) || e.target === corner) return;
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

fitCanvas();
show(client.state);
client.start();
void keepAwake();
