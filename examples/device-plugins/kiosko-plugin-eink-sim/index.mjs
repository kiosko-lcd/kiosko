/**
 * An example of a plugin that brings screens (docs/plugins.md, "Screens from
 * plugins"), with the two ways a screen can get its frames:
 *
 *   eink-sim/png-folder  push: an e-ink panel simulated by a folder. Kiosko
 *                        sends it a frame when the page changes, at most one
 *                        every 5 s (an e-ink refresh), already dithered to
 *                        1 bit, 4 grays or a Spectra 6 palette and encoded as
 *                        a PNG of that depth; it writes `frame.png` (and the
 *                        last few, numbered, to look at).
 *
 *   eink-sim/trmnl       pull: a battery screen that wakes, asks for its
 *                        picture and sleeps, the way a TRMNL does with its
 *                        "bring your own server" setting. It serves on
 *                        localhost (or the LAN) a fake of that API:
 *                          GET /api/display  → { image_url, refresh_rate, … }
 *                          GET /image/<n>.png → the latest frame
 *                        Kiosko paints this screen only just before the next
 *                        wake it was told about, not on every change.
 *
 * Copy the folder into Kiosko's plugins folder, then give a screen
 *   "device": { "driver": "eink-sim/png-folder", "dir": "~/eink", "colors": "gray4" }
 * or
 *   "device": { "driver": "eink-sim/trmnl", "port": 37480, "refreshMinutes": 15 }
 * and try it with `curl http://127.0.0.1:37480/api/display`.
 */
import { mkdirSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { defineDevice, definePlugin, t } from '@kiosko/sdk';

/** The colours each choice brings (the panels they stand for). */
const COLORS = {
  mono: { kind: 'mono' },
  gray4: { kind: 'gray', levels: 4 },
  // E Ink Spectra 6: what the panel really shows, a little duller than pure RGB.
  spectra6: { kind: 'palette', colors: ['#000000', '#FFFFFF', '#C8281E', '#E6C800', '#1E3C9B', '#28783C'] },
};
const COLOR_LABELS = {
  mono: { en: 'Black and white (1 bit)', es: 'Blanco y negro (1 bit)', de: 'Schwarz-Weiß (1 Bit)', 'zh-Hant': '黑白（1 位元）', 'zh-Hans': '黑白（1 位）' },
  gray4: { en: '4 grays', es: '4 grises', de: '4 Graustufen', 'zh-Hant': '4 階灰', 'zh-Hans': '4 级灰度' },
  spectra6: { en: '6 colours (Spectra 6)', es: '6 colores (Spectra 6)', de: '6 Farben (Spectra 6)', 'zh-Hant': '6 色（Spectra 6）', 'zh-Hans': '6 色（Spectra 6）' },
};
const colors = (def) => t.enum(['mono', 'gray4', 'spectra6'], { default: def, label: { en: 'Colours', es: 'Colores', de: 'Farben', 'zh-Hant': '色彩', 'zh-Hans': '颜色' }, labels: COLOR_LABELS });

const expand = (p) => (p === '~' ? homedir() : p.startsWith('~/') ? join(homedir(), p.slice(2)) : p);

const pngFolder = defineDevice({
  id: 'png-folder',
  name: { en: 'E-ink simulator (PNG folder)', es: 'Simulador de tinta electrónica (carpeta de PNG)', de: 'E-Ink-Simulator (PNG-Ordner)', 'zh-Hant': '電子紙模擬器（PNG 資料夾）', 'zh-Hans': '电子墨水屏模拟器（PNG 文件夹）' },
  description: {
    en: 'Writes each frame as a PNG of the panel\'s colours to a folder, as an e-ink panel would show it.',
    es: 'Escribe cada fotograma en una carpeta como un PNG con los colores del panel, tal y como lo mostraría una pantalla de tinta electrónica.',
    de: 'Schreibt jedes Bild als PNG in den Farben des Panels in einen Ordner, so wie ein E-Ink-Panel es zeigen würde.',
    'zh-Hant': '把每個畫面以面板的色彩寫成 PNG 存到資料夾，就像電子紙面板顯示的樣子。',
    'zh-Hans': '把每一帧以面板的颜色写成 PNG 存到文件夹，就像电子墨水屏显示的那样。',
  },
  icon: 'book-open',
  options: t.object({
    dir: t.string({ default: '~/kiosko-eink', label: { en: 'Folder', es: 'Carpeta', de: 'Ordner', 'zh-Hant': '資料夾', 'zh-Hans': '文件夹' }, risk: 'path' }),
    colors: colors('mono'),
    keep: t.integer({ min: 0, max: 50, default: 5, label: { en: 'Numbered copies kept', es: 'Copias numeradas que guarda', de: 'Aufbewahrte nummerierte Kopien', 'zh-Hant': '保留的編號副本', 'zh-Hans': '保留的编号副本' } }),
  }),
  capabilities: (o) => ({ formats: ['png'], color: COLORS[o.colors] ?? COLORS.mono, maxFps: 0.2, dither: 'ordered' }),
  open(ctx) {
    const dir = expand(ctx.options.dir);
    mkdirSync(dir, { recursive: true });
    ctx.setStatus({ ok: true, message: { en: `writing ${dir}`, es: `escribiendo en ${dir}`, de: `schreibt nach ${dir}`, 'zh-Hant': `寫入 ${dir}`, 'zh-Hans': `写入 ${dir}` } });
    return {
      send(frame) {
        const tmp = join(dir, '.frame.tmp');
        writeFileSync(tmp, frame.data);
        renameSync(tmp, join(dir, 'frame.png'));
        if (ctx.options.keep > 0) {
          writeFileSync(join(dir, `frame-${String(frame.seq).padStart(5, '0')}.png`), frame.data);
          const old = readdirSync(dir).filter((f) => /^frame-\d+\.png$/.test(f)).sort();
          for (const f of old.slice(0, Math.max(0, old.length - ctx.options.keep))) rmSync(join(dir, f), { force: true });
        }
      },
    };
  },
});

const trmnl = defineDevice({
  id: 'trmnl',
  name: { en: 'TRMNL-style screen (asks over HTTP)', es: 'Pantalla tipo TRMNL (pide por HTTP)', de: 'Bildschirm im TRMNL-Stil (fragt per HTTP)', 'zh-Hant': 'TRMNL 式螢幕（透過 HTTP 索取）', 'zh-Hans': 'TRMNL 式屏幕（通过 HTTP 获取）' },
  description: {
    en: 'A battery e-ink screen that wakes, asks for its picture and sleeps: served here at /api/display, like TRMNL\'s own server.',
    es: 'Una pantalla de tinta a batería que despierta, pide su imagen y vuelve a dormir: se le sirve aquí en /api/display, como el servidor de TRMNL.',
    de: 'Ein E-Ink-Bildschirm mit Akku, der aufwacht, sein Bild holt und wieder schläft: hier unter /api/display bereitgestellt, wie TRMNLs eigener Server.',
    'zh-Hant': '使用電池的電子紙螢幕：喚醒、索取畫面後再休眠；此處在 /api/display 提供，就像 TRMNL 自己的伺服器。',
    'zh-Hans': '使用电池的电子墨水屏：唤醒、获取画面后再休眠；这里在 /api/display 提供，就像 TRMNL 自己的服务器。',
  },
  icon: 'battery-medium',
  options: t.object({
    host: t.string({ default: '127.0.0.1', label: { en: 'Listen on', es: 'Escuchar en', de: 'Lauscht auf', 'zh-Hant': '監聽位址', 'zh-Hans': '监听地址' }, help: { en: '127.0.0.1: this computer only; 0.0.0.0: the local network (a real screen).', es: '127.0.0.1: solo este ordenador; 0.0.0.0: la red local (una pantalla de verdad).', de: '127.0.0.1: nur dieser Rechner; 0.0.0.0: das lokale Netz (ein echter Bildschirm).', 'zh-Hant': '127.0.0.1：僅限本機；0.0.0.0：區域網路（實體螢幕）。', 'zh-Hans': '127.0.0.1：仅本机；0.0.0.0：局域网（真实屏幕）。' }, risk: 'network' }),
    port: t.integer({ min: 0, max: 65535, default: 37480, label: { en: 'Port', es: 'Puerto', de: 'Port', 'zh-Hant': '連接埠', 'zh-Hans': '端口' }, help: { en: '0: any free port.', es: '0: cualquier puerto libre.', de: '0: ein beliebiger freier Port.', 'zh-Hant': '0：任一空閒連接埠。', 'zh-Hans': '0：任意空闲端口。' } }),
    token: t.string({ secret: true, label: { en: 'Access token', es: 'Token de acceso', de: 'Zugangstoken', 'zh-Hant': '存取權杖', 'zh-Hans': '访问令牌' }, help: { en: 'What the screen sends as Access-Token. Empty: any.', es: 'Lo que la pantalla manda como Access-Token. Vacío: cualquiera.', de: 'Was der Bildschirm als Access-Token schickt. Leer: beliebig.', 'zh-Hant': '螢幕以 Access-Token 傳送的值。留空：不限。', 'zh-Hans': '屏幕以 Access-Token 发送的值。留空：不限。' } }),
    refreshMinutes: t.integer({ min: 1, max: 1440, default: 15, label: { en: 'Wakes every (min)', es: 'Despierta cada (min)', de: 'Wacht auf alle (min)', 'zh-Hant': '喚醒間隔（分鐘）', 'zh-Hans': '唤醒间隔（分钟）' } }),
    colors: colors('mono'),
  }),
  capabilities: (o) => ({ formats: ['png'], color: COLORS[o.colors] ?? COLORS.mono, mode: 'pull', presence: true, dither: 'ordered', leadMs: 3000 }),
  open(ctx) {
    const o = ctx.options;
    const everyMs = o.refreshMinutes * 60_000;
    let lastAsk = 0;
    // Gone quiet for three wakes: absent (Kiosko stops painting it); the next request brings it back.
    const watch = setInterval(() => lastAsk && Date.now() - lastAsk > 3 * everyMs && ctx.setPresence('absent', `no request for ${Math.round((Date.now() - lastAsk) / 60_000)} min`), 60_000);
    watch.unref?.();
    const server = createServer(async (req, res) => {
      const url = new URL(req.url ?? '/', 'http://x');
      if (o.token && req.headers['access-token'] !== o.token) return void res.writeHead(401).end();
      if (req.method === 'GET' && url.pathname === '/api/display') {
        lastAsk = Date.now();
        ctx.setPresence('present', `asked at ${new Date(lastAsk).toISOString()}`);
        // The next wake: Kiosko paints just before it.
        ctx.wakeAt(lastAsk + everyMs);
        const frame = ctx.latest() ?? (await ctx.paintNow());
        const name = frame ? `${frame.seq}.png` : 'none.png';
        res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ status: 0, image_url: `http://${req.headers.host}/image/${name}`, filename: name, refresh_rate: everyMs / 1000, update_firmware: false, firmware_url: null, reset_firmware: false }));
        ctx.setStatus({ ok: true, message: { en: `asked ${frame ? `for frame ${frame.seq}` : 'before the first frame'}; wakes again in ${o.refreshMinutes} min`, es: `ha pedido ${frame ? `el fotograma ${frame.seq}` : 'antes del primer fotograma'}; vuelve en ${o.refreshMinutes} min` } });
        return;
      }
      if (req.method === 'GET' && url.pathname.startsWith('/image/')) {
        const frame = ctx.latest();
        if (!frame) return void res.writeHead(404).end();
        return void res.writeHead(200, { 'content-type': 'image/png', 'content-length': frame.data.length, 'cache-control': 'no-store' }).end(frame.data);
      }
      if (req.method === 'POST' && url.pathname === '/api/log') return void res.writeHead(204).end();
      res.writeHead(404).end();
    });
    return new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(o.port, o.host, () => {
        const port = server.address().port;
        ctx.setStatus({ ok: true, message: { en: `waiting for the screen at http://${o.host}:${port}/api/display`, es: `esperando a la pantalla en http://${o.host}:${port}/api/display` } });
        resolve({
          close() {
            clearInterval(watch);
            server.close();
            server.closeAllConnections?.();
          },
          /** For tests: where it listens. */
          port,
        });
      });
    });
  },
});

export default definePlugin({
  id: 'eink-sim',
  name: { en: 'E-ink screens (example)', es: 'Pantallas de tinta (ejemplo)', de: 'E-Ink-Bildschirme (Beispiel)', 'zh-Hant': '電子紙螢幕（範例）', 'zh-Hans': '电子墨水屏（示例）' },
  version: '0.1.0',
  sdk: '^0.2.16',
  // Screens from plugins came with Kiosko 0.2.17: an older one refuses it instead of loading it with none.
  requires: ['devices'],
  languages: ['en', 'es', 'de', 'zh-Hant', 'zh-Hans'],
  description: {
    en: 'An example of screens from a plugin: an e-ink simulator writing PNGs, and a TRMNL-style screen that asks for its picture.',
    es: 'Un ejemplo de pantallas aportadas por un plugin: un simulador de tinta electrónica que escribe PNG y una pantalla tipo TRMNL que pide su imagen.',
    de: 'Ein Beispiel für Bildschirme aus einem Plugin: ein E-Ink-Simulator, der PNGs schreibt, und ein Bildschirm im TRMNL-Stil, der sein Bild holt.',
    'zh-Hant': '外掛提供螢幕的範例：寫出 PNG 的電子紙模擬器，以及自行索取畫面的 TRMNL 式螢幕。',
    'zh-Hans': '插件提供屏幕的示例：写出 PNG 的电子墨水屏模拟器，以及自行获取画面的 TRMNL 式屏幕。',
  },
  license: 'MIT',
  category: 'scene',
  permissions: { screens: ['png-folder', 'trmnl'], files: ['user'], network: ['lan'] },
  devices: [pngFolder, trmnl],
});
