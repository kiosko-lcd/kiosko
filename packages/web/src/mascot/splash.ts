/**
 * The start-up animation: Kioskito drops in, its screen turns on, it waves, and the
 * editor shows. It plays while the editor loads, so it costs no waiting when
 * loading is slower than the animation; when loading is faster, it adds about
 * two seconds that a click or a key skips.
 *
 * Once per tab, and not at all for robots (tests, screenshots), with reduced
 * motion, inside a frame (the site's tour) or without WebGL. `?splash=1` plays it
 * anyway, `?splash=0` never. Three.js comes in its own chunk, loaded only when it
 * plays, and everything is freed when it ends.
 */

const SEEN = 'kiosko.splash';
/** Not worth showing if three.js takes longer than this to arrive. */
const LOAD_BUDGET_MS = 1500;
/** Played after the story (HELLO_SECONDS) even when loading is done sooner. */
const AFTER_HELLO = 0.3;
/** It is a loading screen while loading lasts, but not forever. */
const MAX_SECONDS = 12;

export function wantSplash(): boolean {
  const asked = new URLSearchParams(location.search).get('splash');
  if (asked === '1') return true;
  if (asked === '0') return false;
  if (navigator.webdriver || window.top !== window) return false;
  if (matchMedia('(prefers-reduced-motion: reduce)').matches || document.visibilityState !== 'visible') return false;
  try {
    if (sessionStorage.getItem(SEEN)) return false;
    sessionStorage.setItem(SEEN, '1');
  } catch {
    /* storage refused: play it */
  }
  return true;
}

/**
 * Plays it over the page until `loading` settles (and the story has been told).
 * Resolves when it is gone: dialogs (the wizard) open in the top layer, over it, so
 * they wait for it.
 */
export function playSplash(loading: Promise<unknown>): Promise<void> {
  let finished!: () => void;
  const over = new Promise<void>((r) => (finished = r));
  let loaded = false;
  void loading.finally(() => (loaded = true)).catch(() => undefined);

  const el = document.createElement('div');
  el.className = 'splash';
  el.setAttribute('aria-hidden', 'true');
  const canvas = document.createElement('canvas');
  const word = document.createElement('div');
  word.className = 'splash-word';
  word.textContent = 'Kiosko';
  el.append(canvas, word);
  document.body.append(el);

  let ended = false;
  let raf = 0;
  let stage: import('./stage.ts').Stage | null = null;
  const end = () => {
    if (ended) return;
    ended = true;
    removeEventListener('keydown', end);
    document.removeEventListener('visibilitychange', onHidden);
    const gone = () => {
      if (!el.isConnected) return;
      cancelAnimationFrame(raf);
      stage?.dispose();
      el.remove();
      finished();
    };
    // The cover is opaque from the start: it always fades, even when Kioskito never came (no WebGL, too slow).
    el.classList.add('out');
    el.addEventListener('transitionend', gone, { once: true });
    setTimeout(gone, 600); // in case the transition never ends
  };
  // Nothing is drawn for a page no one sees.
  const onHidden = () => document.visibilityState === 'hidden' && end();
  el.addEventListener('pointerdown', end);
  addEventListener('keydown', end);
  document.addEventListener('visibilitychange', onHidden);

  const late = setTimeout(end, LOAD_BUDGET_MS);
  import('./stage.ts')
    .then(({ createStage, helloAt, HELLO_SECONDS }) => {
      clearTimeout(late);
      if (ended) return;
      const size = Math.round(canvas.getBoundingClientRect().width) || 320;
      stage = createStage(canvas, { pixelRatio: Math.min(devicePixelRatio || 1, 2) });
      stage.resize(size, size);
      const s = stage;
      return s.warm().then(() => {
        if (ended) return;
        // The story's own clock: a slow frame (the machine busy loading the editor) slows it
        // down instead of skipping it.
        let t = 0;
        let last = 0;
        const frame = (now: number) => {
          if (ended && !el.isConnected) return;
          t += last ? Math.min((now - last) / 1000, 1 / 20) : 0;
          last = now;
          helloAt(s.kioskito, t);
          // Turns from three quarters to facing us as it lands.
          s.yaw(-0.55 + 0.45 * Math.min(1, t / 1.2) ** 0.5);
          s.render();
          if (t === 0) el.classList.add('on');
          if (!ended && ((loaded && t >= HELLO_SECONDS + AFTER_HELLO) || t >= MAX_SECONDS)) end();
          raf = requestAnimationFrame(frame);
        };
        raf = requestAnimationFrame(frame);
      });
    })
    .catch(() => {
      // No WebGL, or the chunk did not come: the editor shows as it always did.
      clearTimeout(late);
      end();
    });
  return over;
}
