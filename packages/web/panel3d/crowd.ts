/**
 * The other screens Kiosko shows on, around the panel in the front page's
 * first view: a TV, a tablet, an old phone, a liquid cooler's square screen
 * and an ESP32 board with its little LCD. Generic shapes with no maker's
 * marks, as the page's drawings of them.
 *
 * Each screen is a canvas the runtime's frames are drawn on, as on the panel
 * (panel.ts), but simpler: no light of its own and no fade between pages.
 * They light up as their first frame arrives, and dim as they leave.
 *
 * Where they stand is decided here; how present they are (`update`'s
 * `presence`, 0 to 1) is the directed scene's: at 1 they are in their places,
 * and as it goes down they step back into the dark, one after another.
 *
 * One unit is 10 cm, as for the panel, though the smallest ones are drawn
 * bigger than they are (an ESP32 board's screen is under 4 cm tall).
 */
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';

export type DeviceKind = 'tv' | 'tablet' | 'phone' | 'aio' | 'esp32';

/** The pixels of each screen: the front page paints a page of that size for it (landing/crowd.ts). */
export const DEVICE_PIXELS: Record<DeviceKind, { w: number; h: number }> = {
  tv: { w: 1280, h: 720 },
  tablet: { w: 1280, h: 800 },
  phone: { w: 450, h: 900 },
  aio: { w: 480, h: 480 },
  esp32: { w: 172, h: 320 },
};

/**
 * Where each stands, seen from above (the panel is at the origin, facing +z), how it is turned
 * towards the middle, and where it goes when it leaves: a little further out and back. `late`:
 * how much of the way down `presence` has to go before it starts leaving (the last to leave is
 * the first back).
 */
interface Place {
  x: number;
  z: number;
  turn: number;
  away: [number, number, number];
  late: number;
}
/**
 * Wide windows: in a row, the big ones behind. Narrow ones (a phone, a tablet upright): in rows
 * behind the panel, which stays in front of them all, seen from a little higher.
 */
const PLACES: Record<'wide' | 'narrow', Record<DeviceKind, Place>> = {
  wide: {
    tv: { x: -3.55, z: -1.55, turn: 0.4, away: [-2.5, 0, -6], late: 0.15 },
    tablet: { x: 3.5, z: -1.0, turn: -0.45, away: [3, 0, -5], late: 0.05 },
    aio: { x: -1.8, z: 0.45, turn: 0.28, away: [-3.5, 0, -3], late: 0.3 },
    esp32: { x: -2.75, z: 0.95, turn: 0.35, away: [-3, 0, -4], late: 0.4 },
    phone: { x: 1.9, z: 0.5, turn: -0.26, away: [3.5, 0, -4], late: 0.25 },
  },
  narrow: {
    tv: { x: -0.7, z: -3.0, turn: 0.12, away: [-1.5, 0, -6], late: 0.15 },
    tablet: { x: 1.75, z: -2.2, turn: -0.32, away: [2.5, 0, -5], late: 0.05 },
    aio: { x: -1.55, z: -0.95, turn: 0.3, away: [-2.5, 0, -4], late: 0.3 },
    esp32: { x: -0.35, z: -1.1, turn: 0.08, away: [-1, 0, -5], late: 0.4 },
    phone: { x: 0.85, z: -0.85, turn: -0.2, away: [2.5, 0, -4], late: 0.25 },
  },
};

/** What the camera has to take in to see them all, with the panel: the middle, and how wide and tall. */
export const CROWD_VIEW = {
  wide: { center: new THREE.Vector3(-0.05, 0.62, -0.3), w: 9.4, h: 2.8 },
  narrow: { center: new THREE.Vector3(0.1, 0.9, -1.4), w: 4.9, h: 3.4 },
};

/** From black to the picture, once the first frame arrives. */
const POWER_ON_MS = 1100;
/** How bright the screens are: a little less than the panel, which is the star. */
const BRIGHT = 0.92;

const clamp01 = (x: number) => Math.max(0, Math.min(1, x));
const smooth = (x: number) => {
  const t = clamp01(x);
  return t * t * (3 - 2 * t);
};
const ease = (x: number) => (x < 0.5 ? 4 * x * x * x : 1 - (-2 * x + 2) ** 3 / 2);

type Keep = <T extends { dispose(): void }>(x: T) => T;

/** A flat rectangle with rounded corners, its texture stretched over all of it. */
function roundedPlane(w: number, h: number, r: number, keep: Keep): THREE.BufferGeometry {
  if (r <= 0) return keep(new THREE.PlaneGeometry(w, h));
  const s = new THREE.Shape();
  const x = -w / 2;
  const y = -h / 2;
  s.moveTo(x + r, y);
  s.lineTo(x + w - r, y);
  s.quadraticCurveTo(x + w, y, x + w, y + r);
  s.lineTo(x + w, y + h - r);
  s.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  s.lineTo(x + r, y + h);
  s.quadraticCurveTo(x, y + h, x, y + h - r);
  s.lineTo(x, y + r);
  s.quadraticCurveTo(x, y, x + r, y);
  const geo = keep(new THREE.ShapeGeometry(s, 6));
  // A shape's UVs are its coordinates: from 0 to 1 instead, as a plane's.
  const pos = geo.attributes.position!;
  const uv = geo.attributes.uv!;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, (pos.getX(i) + w / 2) / w, (pos.getY(i) + h / 2) / h);
  return geo;
}

/** A device's screen: what the runtime paints for it, shining by itself. */
class Glass {
  readonly mesh: THREE.Mesh;
  private readonly canvas = document.createElement('canvas');
  private readonly g: CanvasRenderingContext2D;
  private readonly texture: THREE.CanvasTexture;
  private readonly material: THREE.MeshPhysicalMaterial;
  private on = false;
  private level = 0;

  constructor(kind: DeviceKind, w: number, h: number, r: number, keep: Keep, anisotropy: number) {
    const px = DEVICE_PIXELS[kind];
    this.canvas.width = px.w;
    this.canvas.height = px.h;
    this.g = this.canvas.getContext('2d', { alpha: false })!;
    this.g.fillStyle = '#000';
    this.g.fillRect(0, 0, px.w, px.h);
    this.texture = keep(new THREE.CanvasTexture(this.canvas));
    this.texture.colorSpace = THREE.SRGBColorSpace;
    this.texture.anisotropy = anisotropy;
    this.texture.minFilter = THREE.LinearMipmapLinearFilter;
    // As the panel's: an anti-glare finish, the room a soft sheen on it.
    this.material = keep(new THREE.MeshPhysicalMaterial({ color: 0x000000, emissive: 0xffffff, emissiveMap: this.texture, emissiveIntensity: 0, roughness: 0.4, metalness: 0, specularIntensity: 0.5, envMapIntensity: 0.6 }));
    this.mesh = new THREE.Mesh(roundedPlane(w, h, r, keep), this.material);
  }

  /** A frame, whole: one of another shape is centred with black around it. */
  show(b: ImageBitmap): void {
    const { width: W, height: H } = this.canvas;
    const s = Math.min(W / b.width, H / b.height);
    this.g.fillStyle = '#000';
    this.g.fillRect(0, 0, W, H);
    this.g.drawImage(b, (W - b.width * s) / 2, (H - b.height * s) / 2, b.width * s, b.height * s);
    b.close();
    this.texture.needsUpdate = true;
    this.on = true;
  }

  /** On once it has something to show, and as bright as the device is present. */
  update(dt: number, presence: number): void {
    const goal = this.on ? 1 : 0;
    const step = (dt * 1000) / POWER_ON_MS;
    this.level = goal > this.level ? Math.min(goal, this.level + step) : Math.max(goal, this.level - step);
    this.material.emissiveIntensity = BRIGHT * ease(this.level) * presence;
  }
}

/** One of them: its body, its screen, and where it stands. */
interface Device {
  kind: DeviceKind;
  group: THREE.Group;
  glass: Glass;
}

export class Crowd {
  readonly group = new THREE.Group();
  private readonly devices: Device[] = [];
  private readonly disposables: { dispose(): void }[] = [];
  private layout: 'wide' | 'narrow' = 'wide';

  constructor(anisotropy: number) {
    const keep: Keep = (x) => (this.disposables.push(x), x);
    const m = {
      black: keep(new THREE.MeshStandardMaterial({ color: 0x0b0c0f, roughness: 0.42, metalness: 0.15 })),
      graphite: keep(new THREE.MeshStandardMaterial({ color: 0x2a2e36, roughness: 0.34, metalness: 0.65 })),
      dark: keep(new THREE.MeshStandardMaterial({ color: 0x16191f, roughness: 0.55, metalness: 0.3 })),
      pcb: keep(new THREE.MeshStandardMaterial({ color: 0x101215, roughness: 0.7, metalness: 0.05 })),
      steel: keep(new THREE.MeshStandardMaterial({ color: 0x9aa0a8, roughness: 0.3, metalness: 0.9 })),
      tube: keep(new THREE.MeshStandardMaterial({ color: 0x101114, roughness: 0.8, metalness: 0 })),
      glass: keep(new THREE.MeshStandardMaterial({ color: 0x030304, roughness: 0.3, metalness: 0 })),
    };
    const add = (kind: DeviceKind, build: (g: THREE.Group, glass: (w: number, h: number, r: number) => Glass) => void) => {
      const group = new THREE.Group();
      const made: { glass?: Glass } = {};
      build(group, (w, h, r) => (made.glass = new Glass(kind, w, h, r, keep, anisotropy)));
      const glass = made.glass!;
      group.traverse((o) => {
        if (!(o instanceof THREE.Mesh) || o === glass.mesh) return;
        o.castShadow = true;
        o.receiveShadow = true;
      });
      this.group.add(group);
      this.devices.push({ kind, group, glass });
    };
    const box = (w: number, h: number, d: number, r: number, mat: THREE.Material) => new THREE.Mesh(keep(new RoundedBoxGeometry(w, h, d, 3, r)), mat);
    const put = <T extends THREE.Object3D>(o: T, x: number, y: number, z: number, parent: THREE.Object3D): T => {
      o.position.set(x, y, z);
      parent.add(o);
      return o;
    };

    // A TV (or a monitor) on a slim stand: thin black bezels, a foot of brushed metal.
    add('tv', (g, glass) => {
      const W = 2.9;
      const H = (W * 9) / 16;
      const lift = 0.52;
      const tilt = new THREE.Group();
      tilt.position.y = lift + H / 2 + 0.05;
      g.add(tilt);
      put(box(W + 0.09, H + 0.1, 0.07, 0.012, m.black), 0, 0, 0, tilt);
      put(box(0.6, 0.5, 0.1, 0.03, m.black), 0, -0.05, -0.07, tilt);
      put(new THREE.Mesh(keep(new THREE.PlaneGeometry(W + 0.02, H + 0.02)), m.glass), 0, 0.01, 0.0355, tilt);
      put(glass(W, H, 0).mesh, 0, 0.01, 0.0362, tilt);
      const neck = put(box(0.16, lift + 0.2, 0.05, 0.02, m.graphite), 0, (lift + 0.2) / 2, -0.12, g);
      neck.rotation.x = -0.12;
      put(box(1.0, 0.025, 0.5, 0.012, m.graphite), 0, 0.0125, -0.05, g);
    });

    // A tablet in landscape, leaning back on a folding stand.
    add('tablet', (g, glass) => {
      const W = 2.0;
      const H = (W * 10) / 16;
      const lean = new THREE.Group();
      lean.rotation.x = -0.26;
      lean.position.set(0, 0.07, 0.05);
      g.add(lean);
      put(box(W + 0.14, H + 0.14, 0.055, 0.07, m.graphite), 0, H / 2 + 0.07, 0, lean);
      put(new THREE.Mesh(roundedPlane(W + 0.12, H + 0.12, 0.06, keep), m.glass), 0, H / 2 + 0.07, 0.0279, lean);
      put(glass(W, H, 0.012).mesh, 0, H / 2 + 0.07, 0.0285, lean);
      // The stand: a lip in front, a leg behind.
      put(box(0.9, 0.07, 0.2, 0.02, m.dark), 0, 0.035, 0.06, g);
      const leg = put(box(0.5, 0.95, 0.04, 0.02, m.dark), 0, 0.42, -0.32, g);
      leg.rotation.x = 0.42;
    });

    // An old phone, upright on a little stand.
    add('phone', (g, glass) => {
      const W = 0.66;
      const H = W * 2;
      const lean = new THREE.Group();
      lean.rotation.x = -0.24;
      lean.position.set(0, 0.07, 0.04);
      g.add(lean);
      put(box(W + 0.07, H + 0.16, 0.06, 0.07, m.black), 0, H / 2 + 0.08, 0, lean);
      put(new THREE.Mesh(roundedPlane(W + 0.05, H + 0.14, 0.06, keep), m.glass), 0, H / 2 + 0.08, 0.0302, lean);
      put(glass(W, H, 0.03).mesh, 0, H / 2 + 0.08, 0.0308, lean);
      put(new THREE.Mesh(keep(new THREE.CircleGeometry(0.014, 16)), m.dark), 0, H + 0.12, 0.031, lean);
      put(box(0.5, 0.07, 0.18, 0.02, m.dark), 0, 0.035, 0.04, g);
      const leg = put(box(0.4, 0.62, 0.04, 0.02, m.dark), 0, 0.29, -0.2, g);
      leg.rotation.x = 0.38;
    });

    // A liquid cooler's pump head with its square screen, on its cold plate, the two tubes going away.
    add('aio', (g, glass) => {
      const S = 0.86;
      put(box(0.74, 0.1, 0.6, 0.03, m.steel), 0, 0.05, 0, g);
      const head = put(new THREE.Group(), 0, 0.1 + 0.51, 0, g);
      put(box(1.02, 1.02, 0.36, 0.17, m.dark), 0, 0, 0, head);
      put(new THREE.Mesh(roundedPlane(S + 0.06, S + 0.06, 0.12, keep), m.glass), 0, 0, 0.1801, head);
      put(glass(S, S, 0.09).mesh, 0, 0, 0.1808, head);
      for (const [y, far] of [
        [0.2, 0],
        [-0.15, 0.22],
      ] as const) {
        // Out of its left side and away behind, on the side away from the panel.
        const path = new THREE.CatmullRomCurve3([
          new THREE.Vector3(-0.5, y, -0.02),
          new THREE.Vector3(-0.75, y + 0.02, -0.12),
          new THREE.Vector3(-0.95 - far, 0.2, -0.55),
          new THREE.Vector3(-1.05 - far, -0.55, -1.3),
          new THREE.Vector3(-1.3 - far, -0.57, -3.4),
        ]);
        put(new THREE.Mesh(keep(new THREE.TubeGeometry(path, 60, 0.05, 10)), m.tube), 0, 0, 0, head);
      }
    });

    // An ESP32 board with its own little LCD (172×320) and Kiosko's firmware, on a small stand.
    add('esp32', (g, glass) => {
      const W = 0.42;
      const H = (W * 320) / 172;
      const lean = new THREE.Group();
      lean.rotation.x = -0.2;
      lean.position.set(0, 0.06, 0.03);
      g.add(lean);
      const board = { w: W + 0.12, h: H + 0.3 };
      put(box(board.w, board.h, 0.03, 0.025, m.pcb), 0, board.h / 2, 0, lean);
      put(new THREE.Mesh(keep(new THREE.PlaneGeometry(W + 0.04, H + 0.05)), m.glass), 0, board.h - 0.08 - H / 2, 0.0156, lean);
      put(glass(W, H, 0.012).mesh, 0, board.h - 0.08 - H / 2, 0.0162, lean);
      // Its USB-C socket at the bottom and two tiny buttons.
      put(box(0.16, 0.06, 0.05, 0.02, m.steel), 0, 0.02, 0.02, lean);
      for (const x of [-0.17, 0.17]) put(box(0.06, 0.04, 0.03, 0.008, m.steel), x, 0.1, 0.02, lean);
      put(box(0.42, 0.06, 0.16, 0.02, m.dark), 0, 0.03, 0.02, g);
      const leg = put(box(0.3, 0.6, 0.035, 0.015, m.dark), 0, 0.27, -0.17, g);
      leg.rotation.x = 0.35;
    });

    this.place(1);
  }

  /** The arrangement for a window of this shape (narrow ones get the closer one). */
  setLayout(layout: 'wide' | 'narrow'): void {
    this.layout = layout;
  }

  get view(): (typeof CROWD_VIEW)['wide'] {
    return CROWD_VIEW[this.layout];
  }

  /** A frame for one of them (the front page's channel `c-<kind>`); false if there is no such device. */
  show(kind: string, bitmap: ImageBitmap): boolean {
    const d = this.devices.find((x) => x.kind === kind);
    if (!d) return false;
    d.glass.show(bitmap);
    return true;
  }

  /** Once per rendered frame: where each one is for this `presence`, and how bright its screen. */
  update(dt: number, presence: number): void {
    this.place(presence);
    for (const d of this.devices) d.glass.update(dt, smooth((presence - PLACES[this.layout][d.kind].late) / (1 - PLACES[this.layout][d.kind].late)));
    this.group.visible = presence > 0.002;
  }

  dispose(): void {
    for (const d of this.disposables) d.dispose();
  }

  private place(presence: number): void {
    for (const d of this.devices) {
      const p = PLACES[this.layout][d.kind];
      const here = smooth((presence - p.late) / (1 - p.late));
      const gone = 1 - here;
      d.group.position.set(p.x + p.away[0] * gone, p.away[1] * gone, p.z + p.away[2] * gone);
      d.group.rotation.y = p.turn * (1 - 0.5 * gone);
      d.group.visible = here > 0.002;
    }
  }
}
