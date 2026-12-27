/**
 * The Stream Deck Mini (6 keys of 80×80) over Linux's hidraw, with nothing
 * but file reads and writes: no native addon.
 *
 * A key's picture is a 24-bit BMP, transposed, in 1024-byte reports with a
 * 16-byte header; the keys come as a byte each after the report's id. As in
 * python-elgato-streamdeck (MIT), StreamDeckMini.py.
 */
import { closeSync, constants, openSync, readFileSync, readSync, readdirSync, writeSync } from 'node:fs';
import { join } from 'node:path';

export const KEYS = 6;
export const COLS = 3;
export const KEY_PX = 80;
const VENDOR = 0x0fd9;
/** Mini, and its second revision (the same protocol; not tried). */
const PRODUCTS = [0x0063, 0x0090];
const REPORT = 1024;
const HEADER = 16;
/** How often the keys are looked at. */
const READ_MS = 25;

/** The hidraw device of the first Stream Deck Mini plugged in; null: none. */
export function findDeck(sys = '/sys/class/hidraw', dev = '/dev'): string | null {
  let names: string[];
  try {
    names = readdirSync(sys).sort();
  } catch {
    return null;
  }
  for (const n of names) {
    try {
      const id = /^HID_ID=[0-9A-F]+:([0-9A-F]+):([0-9A-F]+)$/im.exec(readFileSync(join(sys, n, 'device', 'uevent'), 'utf8'));
      if (id && parseInt(id[1]!, 16) === VENDOR && PRODUCTS.includes(parseInt(id[2]!, 16))) return join(dev, n);
    } catch {
      /* gone meanwhile */
    }
  }
  return null;
}

/** An upright 80×80 RGBA picture as the BMP the deck takes. */
export function keyBmp(rgba: Uint8Array | Uint8ClampedArray): Buffer {
  const size = KEY_PX * KEY_PX * 3;
  const b = Buffer.alloc(54 + size);
  b.write('BM', 0, 'latin1');
  b.writeUInt32LE(b.length, 2);
  b.writeUInt32LE(54, 10);
  b.writeUInt32LE(40, 14);
  b.writeInt32LE(KEY_PX, 18);
  b.writeInt32LE(KEY_PX, 22);
  b.writeUInt16LE(1, 26);
  b.writeUInt16LE(24, 28);
  b.writeUInt32LE(size, 34);
  b.writeInt32LE(3780, 38);
  b.writeInt32LE(3780, 42);
  let o = 54;
  // Rows bottom to top, and the picture turned a quarter and flipped: pixel (x, y) is the upright (y, x).
  for (let y = KEY_PX - 1; y >= 0; y--) {
    for (let x = 0; x < KEY_PX; x++) {
      const i = (x * KEY_PX + y) * 4;
      b[o++] = rgba[i + 2]!;
      b[o++] = rgba[i + 1]!;
      b[o++] = rgba[i]!;
    }
  }
  return b;
}

/** The reports that put `bmp` on a key. */
export function keyReports(key: number, bmp: Buffer): Buffer[] {
  const out: Buffer[] = [];
  const room = REPORT - HEADER;
  for (let page = 0; page * room < bmp.length; page++) {
    const r = Buffer.alloc(REPORT);
    r[0] = 0x02;
    r[1] = 0x01;
    r[2] = page;
    r[4] = (page + 1) * room >= bmp.length ? 1 : 0;
    r[5] = key + 1;
    bmp.copy(r, HEADER, page * room, (page + 1) * room);
    out.push(r);
  }
  return out;
}

export interface KeyChange {
  key: number;
  down: boolean;
}

/** The keys that went down or up between two states; `held` is updated. */
export function keyChanges(report: Uint8Array, held: boolean[]): KeyChange[] {
  const changes: KeyChange[] = [];
  if (report[0] !== 0x01) return changes;
  for (let key = 0; key < KEYS; key++) {
    const down = !!report[key + 1];
    if (down !== !!held[key]) changes.push({ key, down });
    held[key] = down;
  }
  return changes;
}

export interface Deck {
  setKey(key: number, rgba: Uint8Array | Uint8ClampedArray): void;
  close(): void;
}

/** Opens it. `onGone`: unplugged. */
export function openDeck(path: string, onKey: (change: KeyChange) => void, onGone: () => void): Deck {
  // Without waiting: a read that waits, in one of Node's threads, keeps the process from ending until a key is pressed.
  const fd = openSync(path, constants.O_RDWR | constants.O_NONBLOCK);
  const held: boolean[] = [];
  const report = Buffer.alloc(64);
  let open = true;
  const close = () => {
    if (!open) return;
    open = false;
    clearInterval(timer);
    closeSync(fd);
  };
  const gone = () => {
    if (!open) return;
    close();
    onGone();
  };
  // The kernel queues the reports: a quick press between two looks is not lost.
  const timer = setInterval(() => {
    try {
      while (open) {
        const n = readSync(fd, report, 0, report.length, null);
        if (!n) return gone();
        for (const c of keyChanges(report.subarray(0, n), held)) onKey(c);
      }
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EAGAIN') gone();
    }
  }, READ_MS);
  return {
    setKey(key, rgba) {
      if (!open) return;
      try {
        for (const r of keyReports(key, keyBmp(rgba))) writeSync(fd, r);
      } catch {
        gone();
      }
    },
    close,
  };
}
