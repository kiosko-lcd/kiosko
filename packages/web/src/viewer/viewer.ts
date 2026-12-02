/**
 * The browser screen's page (docs/browser-screens.md), served by the
 * network-screens server at http://<kiosko>:7429/: a code to pair it, then the
 * screen full-bleed. Tap for full screen, hold (or the corner) for the menu.
 * The talking is client.ts; this draws, keeps the screen awake and follows
 * the window's size.
 */
import { MAX_SIDE, type Patch } from '@kiosko/core/viewer-kit';
import { ViewerClient, type ViewerState, type WsLike } from './client.ts';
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
  if (canvas.width !== s.w || canvas.height !== s.h) {
    canvas.width = s.w;
    canvas.height = s.h;
    redraw();
  }
}

/**
 * The picture as Kiosko painted it, at its own size: a whole frame replaces
 * it, parts are drawn over it. The screen canvas shows it scaled.
 */
const frame = el('canvas');
const fg = frame.getContext('2d', { alpha: false })!;
let last: HTMLCanvasElement | null = null;

function redraw(): void {
  g.fillStyle = '#000';
  g.fillRect(0, 0, canvas.width, canvas.height);
  if (!last) return;
  const iw = last.width;
  const ih = last.height;
  if (!iw || !ih) return;
  // The whole picture, as big as it fits, centred.
  const k = Math.min(canvas.width / iw, canvas.height / ih);
  const w = Math.round(iw * k), h = Math.round(ih * k);
  g.imageSmoothingQuality = 'high';
  g.drawImage(last, Math.round((canvas.width - w) / 2), Math.round((canvas.height - h) / 2), w, h);
}

/** Draws a decoded picture at (x, y) of the frame; one covering it all may change its size. */
function put(img: ImageBitmap | HTMLImageElement, x: number, y: number, width: number, height: number): boolean {
  const iw = 'naturalWidth' in img ? img.naturalWidth : img.width;
  const ih = 'naturalHeight' in img ? img.naturalHeight : img.height;
  if (x === 0 && y === 0 && iw === width && ih === height) {
    if (frame.width !== width || frame.height !== height) {
      frame.width = width;
      frame.height = height;
    }
  } else if (frame.width !== width || frame.height !== height || !last) return false;
  fg.drawImage(img, x, y);
  last = frame;
  return true;
}

function release(img: ImageBitmap | HTMLImageElement): void {
  if ('close' in img) img.close();
}

/** Steps of parts waiting for their time (PATCH), shown in order, each whole. */
interface Step {
  /** The PATCH it came in (a tap names the frame by it). */
  n: number;
  at: number;
  width: number;
  height: number;
  parts: { x: number; y: number; img: ImageBitmap | HTMLImageElement }[];
}
const queue: Step[] = [];
let queueTimer: ReturnType<typeof setTimeout> | null = null;

function clearQueue(): void {
  for (const s of queue.splice(0)) for (const p of s.parts) release(p.img);
  if (queueTimer) clearTimeout(queueTimer);
  queueTimer = null;
}

/** Shows the steps that are due; waits for the next one. */
function runQueue(): void {
  queueTimer = null;
  let drew = false;
  while (queue.length) {
    const s = queue[0]!;
    const wait = s.at ? s.at - performance.now() : 0;
    if (wait > 1) {
      queueTimer = setTimeout(runQueue, wait);
      break;
    }
    queue.shift();
    let ok = true;
    for (const p of s.parts) {
      ok = put(p.img, p.x, p.y, s.width, s.height) && ok;
      release(p.img);
    }
    drew = true;
    touchShown(s.n);
    if (!ok) {
      // Parts for a picture this viewer doesn't have (it was hidden, a step got lost): the whole picture again.
      clearQueue();
      client.wake();
      break;
    }
  }
  if (drew) {
    redraw();
    if (!hasFrame) {
      hasFrame = true;
      show(client.state);
    }
  }
}

async function onPatch(p: Patch, done: (ok: boolean, decodeMs?: number) => void): Promise<void> {
  // Hidden: taken, not drawn; it asks for the picture again when back.
  if (document.hidden) {
    clearQueue();
    return done(true);
  }
  const t0 = performance.now();
  try {
    const steps = await Promise.all(p.steps.map(async (s) => ({ n: p.n, at: s.at, width: p.width, height: p.height, parts: await Promise.all(s.parts.map(async (part) => ({ x: part.x, y: part.y, img: await decode(part.data) }))) })));
    if (p.reset) clearQueue();
    queue.push(...steps);
    done(true, performance.now() - t0);
    if (!queueTimer) runQueue();
  } catch {
    done(false);
  }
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
  input: true,
  onSet: touchSet,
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
        redraw();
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
document.addEventListener('visibilitychange', () => {
  if (document.hidden) return;
  client.wake();
  void keepAwake();
});
// Back from the bfcache, or a phone waking: a new connection if the old one went.
window.addEventListener('pageshow', () => client.wake());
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
  if (menu.contains(e.target as Node) || e.target === corner) return void (down = null);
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
