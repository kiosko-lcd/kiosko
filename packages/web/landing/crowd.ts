/**
 * What the other screens around the panel show in the front page's first view
 * (panel3d/crowd.ts): a screen each in the config the page's runtime paints,
 * of that device's size, with a page that suits it. The TV in the living room
 * has the weather and the news, the tablet is a Home Assistant panel, the old
 * phone a clock with what comes next, the liquid cooler's screen how the PC
 * is doing and the ESP32 the time and the weather, small.
 *
 * All with the runtime's sample data, as everything on the page.
 */
import type { StageChannel } from '../demo/protocol.ts';
import { DEVICE_PIXELS, type DeviceKind } from '../panel3d/crowd.ts';

interface Tile {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
  chrome?: 'auto' | 'card' | 'bare';
  widgets: { id: string; type: string; options: Record<string, unknown> }[];
}

/** A tile with one widget; the ids are the device's, so that none is shared with the sample's. */
const tile = (kind: DeviceKind, n: number, [x, y, w, h]: [number, number, number, number], type: string, options: Record<string, unknown> = {}, chrome?: Tile['chrome']): Tile => ({
  id: `crowd-${kind}-t${n}`,
  x,
  y,
  w,
  h,
  ...(chrome ? { chrome } : {}),
  widgets: [{ id: `crowd-${kind}-w${n}`, type, options }],
});

/** Each device's pages, on a grid of so many columns and rows (gap and padding in pixels). */
const PAGES: Record<DeviceKind, { grid: [number, number, number, number]; tiles: Tile[] }[]> = {
  tv: [
    {
      grid: [12, 6, 10, 12],
      tiles: [
        tile('tv', 1, [0, 0, 8, 3], 'weather/forecast'),
        tile('tv', 2, [8, 0, 4, 3], 'core/clock', { showDate: true }, 'bare'),
        tile('tv', 3, [0, 3, 4, 3], 'mirror/rainmap'),
        tile('tv', 4, [4, 3, 8, 3], 'news/headline'),
      ],
    },
  ],
  tablet: [
    {
      grid: [12, 6, 10, 12],
      tiles: [
        tile('tablet', 1, [0, 0, 4, 6], 'homeassistant/entities', { entities: ['light.*', 'lock.*', 'binary_sensor.*door*', 'climate.*', 'sensor.outdoor_temperature'] }),
        tile('tablet', 2, [4, 0, 8, 3], 'homeassistant/camera'),
        tile('tablet', 3, [4, 3, 4, 3], 'homeassistant/energy', { grid: 'sensor.grid_power', solar: 'sensor.solar_power', battery: 'sensor.battery_power', batteryLevel: 'sensor.battery_level' }),
        tile('tablet', 4, [8, 3, 4, 3], 'homeassistant/entity', { entity: 'sensor.living_room_temperature' }),
      ],
    },
  ],
  phone: [
    {
      grid: [6, 12, 8, 10],
      tiles: [
        tile('phone', 1, [0, 0, 6, 3], 'core/clock', { showDate: true }, 'bare'),
        tile('phone', 2, [0, 3, 6, 3], 'weather/forecast'),
        tile('phone', 3, [0, 6, 6, 3], 'calendar/next'),
        tile('phone', 4, [0, 9, 6, 3], 'mirror/nowplaying'),
      ],
    },
  ],
  aio: [
    { grid: [6, 6, 6, 8], tiles: [tile('aio', 1, [0, 0, 6, 6], 'system/health')] },
    { grid: [6, 6, 6, 8], tiles: [tile('aio', 2, [0, 0, 6, 6], 'vitals/vitals')] },
  ],
  esp32: [
    {
      grid: [2, 4, 4, 4],
      tiles: [tile('esp32', 1, [0, 0, 2, 2], 'core/clock', { showDate: false }, 'bare'), tile('esp32', 2, [0, 2, 2, 2], 'weather/forecast', { hours: 0, days: 0 })],
    },
  ],
};

export const CROWD_KINDS = Object.keys(PAGES) as DeviceKind[];

/** The screen in the config for a device. */
export const crowdScreenId = (kind: DeviceKind) => `crowd-${kind}`;

/** The devices' screens, as a config has them. */
export function crowdScreens() {
  return CROWD_KINDS.map((kind) => ({
    id: crowdScreenId(kind),
    name: kind,
    enabled: true,
    width: DEVICE_PIXELS[kind].w,
    height: DEVICE_PIXELS[kind].h,
    device: { driver: 'virtual' },
    pages: PAGES[kind].map((p, i) => ({
      id: `crowd-${kind}-p${i + 1}`,
      name: `${kind} ${i + 1}`,
      grid: { cols: p.grid[0], rows: p.grid[1], gap: p.grid[2], padding: p.grid[3] },
      tiles: p.tiles,
    })),
  }));
}

/** A config with the devices' screens after its own. */
export function withCrowd<T extends { screens: unknown[] }>(config: T): T {
  return { ...config, screens: [...config.screens, ...crowdScreens()] };
}

/** What each device is painted with while it is on the page: its pages taking turns, its widgets coming alive one after another. */
export function crowdChannels(): StageChannel[] {
  return CROWD_KINDS.map((kind, i) => ({
    id: `c-${kind}`,
    screenId: crowdScreenId(kind),
    pageMs: 7000,
    firstAnimationMs: 2200 + i * 900,
    animateMs: [6000, 12_000],
  }));
}
