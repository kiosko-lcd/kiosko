/**
 * Kioskito, Kiosko's mascot: a little LCD panel that walks. The head is the panel
 * (an orange shell around a dark screen), the face is drawn on that screen, and
 * a USB-C cable is its tail.
 *
 * One model for everything: the editor's start-up animation (src/mascot/splash.ts),
 * the figure's 3D file (scripts/mascot-export.ts writes it as GLB and STL) and the
 * turnaround pictures in brand/mascot. It uses no DOM, so it builds in Node too.
 *
 * Units: Kioskito is 1 tall without its antenna (1.06 with it): 1 = 100 mm for the 10 cm
 * figure. The feet stand on y = 0, the face looks down +z.
 *
 * Shaped to be made: no part thinner than 3.6 mm at that size (the antenna's stem,
 * the cable), round edges everywhere (rotocast vinyl and children's hands), big flat
 * soles and the cable's plug on the floor behind, a third foot (see brand/mascot/README.md).
 */
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';

/** What each part is painted in. */
export interface KioskitoPalette {
  shell: number; // the head
  body: number; // torso, arms, legs, cable
  limb: number; // hands, feet, antenna ball
  screen: number; // the screen's glass
  face: number; // eyes and mouth, lit
  cheek: number; // blush
  port: number; // the USB-C port on the belly, the plug's mouth, the logo's dark tiles
  plug: number; // the cable's plug
}

/**
 * Colourways. «tangerine» is Kioskito's own: a warm orange that stands out on a shelf and
 * on a dark desk (and away from the violets and blues of tech brands), complementary
 * to the cyan of its face. The others are for limited editions.
 */
export const KIOSKITO_PALETTES = {
  tangerine: { shell: 0xff7a1a, body: 0xf4efe6, limb: 0x2b2f38, screen: 0x0b1020, face: 0xa5f3fc, cheek: 0xff8fab, port: 0x2b2f38, plug: 0x2b2f38 },
  cloud: { shell: 0xf4efe6, body: 0xf4efe6, limb: 0xff7a1a, screen: 0x0b1020, face: 0xa5f3fc, cheek: 0xff8fab, port: 0x2b2f38, plug: 0xff7a1a },
  violet: { shell: 0x8b5cf6, body: 0x6366f1, limb: 0x22d3ee, screen: 0x0b1020, face: 0xa5f3fc, cheek: 0xf472b6, port: 0x1e1b4b, plug: 0xe2e8f0 },
} as const satisfies Record<string, KioskitoPalette>;

export type KioskitoColorway = keyof typeof KIOSKITO_PALETTES;
export const KIOSKITO_COLORS: KioskitoPalette = KIOSKITO_PALETTES.tangerine;

/** The faces the screen can show. */
export type Expression = 'smile' | 'happy' | 'wink' | 'wow' | 'sleep';

/** Hero poses: the figure's (wave) and the stickers' others. */
export type Pose = 'stand' | 'wave' | 'hello';

export interface Kioskito {
  root: THREE.Group;
  /** Everything above the legs: bobs, squashes and leans. */
  body: THREE.Group;
  head: THREE.Group;
  armL: THREE.Group;
  armR: THREE.Group;
  legL: THREE.Group;
  legR: THREE.Group;
  /** The face's parts, on the screen. */
  face: { group: THREE.Group; eyeL: THREE.Object3D; eyeR: THREE.Object3D; mouth: THREE.Group; cheeks: THREE.Group };
  /** The screen's light: 0 off, 1 on (the start-up animation turns it on). */
  setScreen(on: number): void;
  /** Shows or hides its cable and plug (the panels' boot animation draws its own, plugged in). */
  setCable(on: boolean): void;
  /** Points to follow on pictures of it: its belly's port (where the cable starts) and its right hand. */
  anchors: { port: THREE.Object3D; handR: THREE.Object3D };
  setExpression(e: Expression): void;
  setPose(p: Pose): void;
  dispose(): void;
}

export interface KioskitoOptions {
  /** Shiny materials for the editor; flat ones are enough for the 3D file. */
  look?: 'render' | 'file';
  colorway?: KioskitoColorway;
}

const HIPS = 0.2;
const SHOULDER_Y = 0.36;
const SHOULDER_X = 0.18;
const HEAD_Y = 0.66;
const SCREEN_Z = 0.12;

export function buildKioskito({ look = 'render', colorway = 'tangerine' }: KioskitoOptions = {}): Kioskito {
  const KIOSKITO_COLORS = KIOSKITO_PALETTES[colorway];
  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];
  const geo = <G extends THREE.BufferGeometry>(g: G): G => (geometries.push(g), g);
  const vinyl = (color: number, name: string): THREE.MeshStandardMaterial => {
    const m =
      look === 'render'
        ? new THREE.MeshPhysicalMaterial({ color, roughness: 0.42, clearcoat: 0.6, clearcoatRoughness: 0.25, sheen: 0.3, sheenColor: new THREE.Color(0xffffff) })
        : new THREE.MeshStandardMaterial({ color, roughness: 0.6 });
    m.name = name;
    materials.push(m);
    return m;
  };
  const mesh = (g: THREE.BufferGeometry, m: THREE.Material, name: string, at?: [number, number, number]): THREE.Mesh => {
    const o = new THREE.Mesh(g, m);
    o.name = name;
    o.castShadow = true;
    if (at) o.position.set(...at);
    return o;
  };

  const shell = vinyl(KIOSKITO_COLORS.shell, 'shell');
  const body = vinyl(KIOSKITO_COLORS.body, 'body');
  const limb = vinyl(KIOSKITO_COLORS.limb, 'limb');
  const port = vinyl(KIOSKITO_COLORS.port, 'port');
  const plug = vinyl(KIOSKITO_COLORS.plug, 'plug');
  const screen = new THREE.MeshPhysicalMaterial({ color: KIOSKITO_COLORS.screen, roughness: 0.12, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.05, emissive: 0x1e3a8a, emissiveIntensity: 0 });
  screen.name = 'screen';
  const face = new THREE.MeshStandardMaterial({ color: KIOSKITO_COLORS.face, emissive: KIOSKITO_COLORS.face, emissiveIntensity: 1, roughness: 0.3 });
  face.name = 'face';
  const cheek = new THREE.MeshStandardMaterial({ color: KIOSKITO_COLORS.cheek, emissive: KIOSKITO_COLORS.cheek, emissiveIntensity: 0.6, roughness: 0.5, transparent: look === 'render', opacity: 0.85 });
  cheek.name = 'cheek';
  materials.push(screen, face, cheek);

  const root = new THREE.Group();
  root.name = 'Kioskito';

  // Legs and feet: a pivot at each hip.
  const legGeo = geo(new THREE.CapsuleGeometry(0.046, 0.09, 6, 16));
  const footGeo = geo(new RoundedBoxGeometry(0.15, 0.075, 0.2, 4, 0.034));
  const leg = (side: 1 | -1): THREE.Group => {
    const g = new THREE.Group();
    g.name = side < 0 ? 'legL' : 'legR';
    g.position.set(side * 0.085, HIPS, 0);
    g.add(mesh(legGeo, body, 'leg', [0, -0.085, 0]));
    // The soles sit on y = 0 (the pivot is at HIPS).
    g.add(mesh(footGeo, limb, 'foot', [side * 0.008, -HIPS + 0.0375, 0.025]));
    root.add(g);
    return g;
  };
  const legL = leg(-1);
  const legR = leg(1);

  // Everything above the hips.
  const bodyG = new THREE.Group();
  bodyG.name = 'body';
  bodyG.position.y = HIPS;
  root.add(bodyG);
  const up = (y: number) => y - HIPS;

  bodyG.add(mesh(geo(new RoundedBoxGeometry(0.34, 0.24, 0.24, 5, 0.1)), body, 'torso', [0, up(0.3), 0]));
  // Its USB-C port: the belly button.
  const portMesh = mesh(geo(new RoundedBoxGeometry(0.11, 0.04, 0.03, 3, 0.019)), port, 'port', [0, up(0.285), 0.112]);
  bodyG.add(portMesh);

  // The USB-C cable: a tail whose plug rests on the floor, behind.
  const cablePath = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, up(0.27), -0.1),
    new THREE.Vector3(0, up(0.22), -0.2),
    new THREE.Vector3(0.04, up(0.09), -0.27),
    new THREE.Vector3(0.1, up(0.035), -0.33),
    new THREE.Vector3(0.17, up(0.03), -0.36),
  ]);
  const cable = mesh(geo(new THREE.TubeGeometry(cablePath, 40, 0.019, 10, false)), body, 'cable');
  bodyG.add(cable);
  const plugG = new THREE.Group();
  plugG.name = 'plug';
  plugG.position.set(0.21, up(0.03), -0.37);
  plugG.rotation.y = -0.45;
  plugG.add(mesh(geo(new RoundedBoxGeometry(0.1, 0.05, 0.065, 3, 0.022)), plug, 'plugBody'));
  plugG.add(mesh(geo(new RoundedBoxGeometry(0.018, 0.026, 0.044, 2, 0.008)), port, 'plugMouth', [0.046, 0, 0]));
  bodyG.add(plugG);

  // Arms: a pivot at each shoulder, hanging a little outwards.
  const armGeo = geo(new THREE.CapsuleGeometry(0.038, 0.14, 6, 16));
  const handGeo = geo(new THREE.SphereGeometry(0.056, 24, 16));
  const arm = (side: 1 | -1): THREE.Group => {
    const g = new THREE.Group();
    g.name = side < 0 ? 'armL' : 'armR';
    g.position.set(side * SHOULDER_X, up(SHOULDER_Y), 0);
    g.add(mesh(armGeo, body, 'arm', [0, -0.1, 0]));
    g.add(mesh(handGeo, limb, 'hand', [0, -0.21, 0]));
    bodyG.add(g);
    return g;
  };
  const armL = arm(-1);
  const armR = arm(1);

  // The head: the panel.
  const head = new THREE.Group();
  head.name = 'head';
  head.position.y = up(0.43); // its pivot is the neck
  bodyG.add(head);
  const hy = (y: number) => y - 0.43;
  head.add(mesh(geo(new RoundedBoxGeometry(0.66, 0.5, 0.24, 6, 0.1)), shell, 'shell', [0, hy(HEAD_Y), 0]));
  head.add(mesh(geo(new RoundedBoxGeometry(0.54, 0.38, 0.03, 4, 0.06)), screen, 'screen', [0, hy(HEAD_Y), SCREEN_Z - 0.005]));
  // Kiosko's logo on the back of the head, in relief: its four tiles (public/icon.svg, a 64 grid).
  const tile = 0.3 / 52;
  for (const [x, y, w, h, m] of [[6, 6, 30, 22, limb], [40, 6, 18, 22, port], [6, 32, 18, 26, port], [28, 32, 30, 26, limb]] as const) {
    const t = mesh(geo(new RoundedBoxGeometry(w * tile, h * tile, 0.03, 2, 0.012)), m, 'logo', [(32 - x - w / 2) * tile, hy(HEAD_Y) + (32 - y - h / 2) * tile, -0.112]);
    head.add(t);
  }
  // The antenna: the panel's status light.
  const stem = mesh(geo(new THREE.CylinderGeometry(0.018, 0.022, 0.09, 12)), shell, 'antenna', [0.17, hy(0.94), 0]);
  stem.rotation.z = -0.25;
  head.add(stem);
  head.add(mesh(geo(new THREE.SphereGeometry(0.044, 20, 14)), limb, 'antennaBall', [0.185, hy(0.99), 0]));

  // The face, just in front of the glass.
  const faceG = new THREE.Group();
  faceG.name = 'face';
  faceG.position.set(0, hy(HEAD_Y), SCREEN_Z + 0.012);
  head.add(faceG);
  const eyeGeo = geo(new THREE.SphereGeometry(1, 20, 14));
  const sparkleGeo = geo(new THREE.SphereGeometry(1, 10, 8));
  const eye = (side: 1 | -1): THREE.Group => {
    const g = new THREE.Group();
    g.name = side < 0 ? 'eyeL' : 'eyeR';
    g.position.set(side * 0.12, 0.04, 0);
    const ball = mesh(eyeGeo, face, 'eye');
    ball.scale.set(0.046, 0.066, 0.012);
    g.add(ball);
    const s = mesh(sparkleGeo, screen, 'sparkle', [-0.014, 0.024, 0.008]);
    s.scale.set(0.013, 0.013, 0.006);
    g.add(s);
    faceG.add(g);
    return g;
  };
  const eyeL = eye(-1);
  const eyeR = eye(1);
  const mouth = new THREE.Group();
  mouth.name = 'mouth';
  mouth.position.set(0, -0.07, 0);
  faceG.add(mouth);
  const cheeks = new THREE.Group();
  cheeks.name = 'cheeks';
  const cheekGeo = geo(new THREE.CylinderGeometry(0.036, 0.036, 0.006, 20));
  for (const side of [-1, 1]) {
    const c = mesh(cheekGeo, cheek, 'cheek', [side * 0.2, -0.06, -0.002]);
    c.rotation.x = Math.PI / 2;
    cheeks.add(c);
  }
  faceG.add(cheeks);

  // Mouths and closed eyes: arcs of a tube, made once.
  const arc = (radius: number, tube: number, angle: number) => geo(new THREE.TorusGeometry(radius, tube, 8, 28, angle));
  const smileGeo = arc(0.075, 0.016, Math.PI);
  const grinGeo = arc(0.06, 0.016, Math.PI);
  const lidGeo = arc(0.042, 0.014, Math.PI);
  const wowGeo = arc(0.034, 0.014, Math.PI * 2);
  const flatGeo = geo(new THREE.CapsuleGeometry(0.013, 0.06, 4, 8));
  const zGeo = geo(new THREE.CapsuleGeometry(0.009, 0.03, 4, 8));
  const closed: THREE.Object3D[] = [];
  const eyesOpen = (l: boolean, r: boolean) => {
    for (const o of closed) o.removeFromParent();
    closed.length = 0;
    for (const [g, open] of [[eyeL, l], [eyeR, r]] as const) {
      for (const c of g.children) c.visible = open;
      if (!open) {
        // ^ : a happy closed eye.
        const lid = mesh(lidGeo, face, 'lid', [0, -0.02, 0]);
        g.add(lid);
        closed.push(lid);
      }
    }
  };

  let expression: Expression | null = null;
  const setExpression = (e: Expression): void => {
    if (e === expression) return;
    expression = e;
    mouth.clear();
    eyesOpen(e !== 'happy' && e !== 'sleep', e !== 'happy' && e !== 'wink' && e !== 'sleep');
    cheeks.visible = e !== 'sleep';
    if (e === 'sleep') {
      // Eyes as two dashes, a small round mouth and a z.
      for (const o of closed) o.visible = false;
      for (const g of [eyeL, eyeR]) {
        const d = mesh(flatGeo, face, 'dash');
        d.rotation.z = Math.PI / 2;
        g.add(d);
        closed.push(d);
      }
      const o = mesh(wowGeo, face, 'mouth');
      o.scale.setScalar(0.5);
      mouth.add(o);
      const z = new THREE.Group();
      z.name = 'zzz';
      z.position.set(0.2, 0.12, 0);
      for (const [x, y, r] of [[0, 0.02, Math.PI / 2], [0, -0.02, Math.PI / 2], [0, 0, Math.PI / 4]] as const) {
        const s = mesh(zGeo, face, 'z', [x, y, 0]);
        s.rotation.z = r;
        z.add(s);
      }
      mouth.add(z);
      z.position.sub(mouth.position);
    } else if (e === 'wow') {
      mouth.add(mesh(wowGeo, face, 'mouth', [0, -0.01, 0]));
    } else {
      const m = mesh(e === 'smile' ? smileGeo : grinGeo, face, 'mouth', [0, 0.03, 0]);
      m.rotation.z = Math.PI; // the lower half of the ring
      mouth.add(m);
    }
  };

  const setPose = (p: Pose): void => {
    for (const g of [armL, armR, legL, legR, head, bodyG]) g.rotation.set(0, 0, 0);
    bodyG.position.y = HIPS;
    bodyG.scale.set(1, 1, 1);
    armL.rotation.z = -0.38;
    armR.rotation.z = 0.38;
    if (p === 'wave') {
      armR.rotation.z = 2.3;
      armR.rotation.x = 0.55;
      head.rotation.z = -0.07;
    } else if (p === 'hello') {
      armL.rotation.z = -2.3;
      armR.rotation.z = 2.3;
      armL.rotation.x = armR.rotation.x = 0.55;
    }
  };

  const setScreen = (on: number): void => {
    const k = Math.max(0, Math.min(1, on));
    screen.emissiveIntensity = 0.35 * k;
    face.emissiveIntensity = 1.4 * k;
    face.opacity = k;
    face.transparent = k < 1;
    cheek.emissiveIntensity = 0.6 * k;
    faceG.visible = k > 0.01;
  };

  const setCable = (on: boolean): void => {
    cable.visible = plugG.visible = on;
  };

  setExpression('smile');
  setPose('stand');
  setScreen(1);

  return {
    root,
    body: bodyG,
    head,
    armL,
    armR,
    legL,
    legR,
    face: { group: faceG, eyeL, eyeR, mouth, cheeks },
    setScreen,
    setCable,
    anchors: { port: portMesh, handR: armR.getObjectByName('hand')! },
    setExpression,
    setPose,
    dispose() {
      for (const g of geometries) g.dispose();
      for (const m of materials) m.dispose();
    },
  };
}

const ease = {
  outBack: (x: number) => 1 + 2.4 * (x - 1) ** 3 + 1.4 * (x - 1) ** 2,
  inOut: (x: number) => (x < 0.5 ? 2 * x * x : 1 - (-2 * x + 2) ** 2 / 2),
};
const clamp01 = (x: number) => Math.max(0, Math.min(1, x));
const span = (t: number, from: number, to: number) => clamp01((t - from) / (to - from));

/** How long the start-up animation's story lasts, in seconds; after it Kioskito idles. */
export const HELLO_SECONDS = 2.1;

/**
 * Kioskito at `t` seconds into the start-up animation: drops in and lands with a squash,
 * its screen turns on, it blinks, waves, and then breathes and bobs (idle) for as
 * long as it is asked to.
 */
export function helloAt(k: Kioskito, t: number): void {
  k.setPose('stand');
  // Drop in, land at 0.42 s with a squash, settle.
  const fall = span(t, 0, 0.42);
  k.root.position.y = (1 - fall * fall) * 1.6;
  const land = span(t, 0.42, 0.85);
  const squash = t < 0.42 ? 0 : Math.sin(land * Math.PI * 2) * (1 - land) * 0.12;
  k.body.scale.set(1 + squash * 0.6, 1 - squash, 1 + squash * 0.6);
  k.legL.rotation.x = k.legR.rotation.x = t < 0.42 ? -0.25 * (1 - fall) : 0;
  k.armL.rotation.z = -0.38 - (t < 0.42 ? 0.9 * fall : 0.9 * (1 - ease.outBack(land)));
  k.armR.rotation.z = 0.38 + (t < 0.42 ? 0.9 * fall : 0.9 * (1 - ease.outBack(land)));

  // The screen turns on as it lands.
  k.setScreen(ease.inOut(span(t, 0.38, 0.7)));
  k.face.group.scale.set(1, 0.05 + 0.95 * ease.outBack(span(t, 0.38, 0.62)), 1);

  // A blink, and another later while idling.
  const blink = (at: number) => Math.max(0, 1 - Math.abs(t - at) / 0.07);
  const b = Math.max(blink(0.95), blink(3.6), blink(6.2), blink(9.4));
  k.face.eyeL.scale.y = k.face.eyeR.scale.y = 1 - 0.9 * b;

  // Wave with the right arm, the head tilting along.
  const wave = span(t, 0.95, HELLO_SECONDS);
  if (wave > 0 && wave < 1) {
    const raise = ease.inOut(Math.min(1, wave * 4, (1 - wave) * 5));
    k.armR.rotation.z = 0.38 + raise * (1.85 + 0.35 * Math.sin((t - 0.95) * 15));
    k.armR.rotation.x = 0.55 * raise;
    k.head.rotation.z = -0.08 * raise;
    k.setExpression(raise > 0.6 ? 'happy' : 'smile');
  } else {
    k.setExpression('smile');
  }

  // Idle: breathing, a gentle sway, a slow look around.
  if (t > HELLO_SECONDS) {
    const i = t - HELLO_SECONDS;
    k.body.position.y = 0.2 + Math.sin(i * 2.4) * 0.008;
    k.head.rotation.z = Math.sin(i * 1.2) * 0.04;
    k.head.rotation.y = Math.sin(i * 0.7) * 0.12;
    k.armL.rotation.z = -0.38 - Math.sin(i * 2.4) * 0.05;
    k.armR.rotation.z = 0.38 + Math.sin(i * 2.4) * 0.05;
  }
}

/** How long the panels' boot animation lasts (welcome.ts in core plays its pictures). */
export const BOOT_SECONDS = 3.8;
/** When, in it, Kioskito stops walking and reaches for the socket. */
export const BOOT_ARRIVE = 1.2;
/** When the plug goes in. */
export const BOOT_PLUG = 1.45;
/** When its own screen turns on: the spark has gone along the cable and the logo has lit up. */
export const BOOT_AWAKE = 2.05;

/**
 * Kioskito switching Kiosko on, `t` seconds in: it walks in (turned to its right,
 * the screen's), still asleep, its screen dim, the plug of its cable in its right
 * hand; reaches out and plugs it in; then (the logo lights up) its own screen turns
 * on, it lets go, turns to the camera and waves. It walks on the spot, and without
 * its cable: welcome.ts in core moves its pictures (rendered beforehand by
 * scripts/mascot-boot-frames.mjs) and draws the cable, the plug, the spark and the
 * logo, following its port and hand (`anchors`).
 */
export function bootAt(k: Kioskito, t: number): void {
  k.setPose('stand');
  k.setCable(false);
  k.root.position.y = 0;
  k.body.scale.set(1, 1, 1);
  k.face.group.scale.set(1, 1, 1);
  // Asleep until the power comes: dim, eyes shut. Then it lights up, surprised, then glad.
  const awake = span(t, BOOT_AWAKE, BOOT_AWAKE + 0.18);
  k.setScreen(0.5 + 0.5 * awake);
  const blink = (at: number) => Math.max(0, 1 - Math.abs(t - at) / 0.07);
  k.setExpression(t < BOOT_AWAKE ? 'sleep' : t < BOOT_AWAKE + 0.4 ? 'wow' : 'happy');
  // Its z, bigger than on a sticker (to be seen from across a room), rising and coming back as it snores.
  const z = k.face.mouth.getObjectByName('zzz');
  if (z) {
    const snore = (t * 1.6) % 1;
    z.scale.setScalar(1.7 + 0.5 * snore);
    z.position.set(0.15 + 0.03 * snore, 0.13 + 0.06 * snore - k.face.mouth.position.y, 0);
  }
  k.face.eyeL.scale.y = k.face.eyeR.scale.y = 1 - 0.9 * blink(BOOT_AWAKE + 0.32);
  // Turned to its right while it walks and plugs in; to the camera once awake.
  const turn = ease.inOut(span(t, BOOT_AWAKE + 0.25, BOOT_AWAKE + 0.7));
  k.root.rotation.y = 1.0 + (0.18 - 1.0) * turn;
  // Steps, slowing as it arrives.
  const walk = t < BOOT_ARRIVE ? 1 : Math.max(0, 1 - (t - BOOT_ARRIVE) / 0.15);
  const phase = t * Math.PI * 2 * 2.0;
  k.legL.rotation.x = Math.sin(phase) * 0.55 * walk;
  k.legR.rotation.x = -Math.sin(phase) * 0.55 * walk;
  k.body.position.y = 0.2 + Math.abs(Math.sin(phase)) * 0.012 * walk;
  // The left arm swings as it walks.
  k.armL.rotation.x = -Math.sin(phase) * 0.45 * walk;
  // The right holds the plug out in front, reaches to the socket, holds it there, and lets go.
  const reach = ease.inOut(span(t, BOOT_ARRIVE, BOOT_PLUG));
  const hold = 1 - ease.inOut(span(t, BOOT_AWAKE + 0.15, BOOT_AWAKE + 0.5));
  k.armR.rotation.x = (-0.95 - 0.5 * reach) * hold;
  k.armR.rotation.z = 0.38 - 0.28 * hold;
  k.body.rotation.x = 0.1 * reach * hold;
  // Awake: a hop of joy, then a wave with the left arm.
  const hop = span(t, BOOT_AWAKE + 0.1, BOOT_AWAKE + 0.4);
  k.root.position.y = Math.sin(hop * Math.PI) * 0.045;
  const wave = span(t, BOOT_AWAKE + 0.55, BOOT_SECONDS);
  if (wave > 0 && wave < 1) {
    const raise = ease.inOut(Math.min(1, wave * 4, (1 - wave) * 6));
    k.armL.rotation.z = -0.38 - raise * (1.85 + 0.35 * Math.sin((t - BOOT_AWAKE) * 15));
    k.armL.rotation.x = 0.55 * raise;
    k.head.rotation.z = 0.08 * raise;
  }
}

/** Kioskito on the panels' first-run card (welcome.ts in core), next to the editor's address. */
export type CardPose = 'point' | 'wave';

/**
 * Kioskito still, for the first-run card: `point`, turned a little and pointing,
 * its arm out to the screen's right, where the card says how to open the editor;
 * `wave`, facing the camera, glad, for a card that has its text underneath.
 * Its cable stays: here it is plugged in, and the card shows it.
 */
export function cardAt(k: Kioskito, pose: CardPose): void {
  k.setPose('stand');
  k.setCable(true);
  k.setScreen(1);
  k.root.position.y = 0;
  k.body.scale.set(1, 1, 1);
  k.face.group.scale.set(1, 1, 1);
  k.face.eyeL.scale.y = k.face.eyeR.scale.y = 1;
  k.setExpression('happy');
  if (pose === 'point') {
    k.root.rotation.y = 0.42;
    k.armR.rotation.z = 1.42;
    k.armR.rotation.x = -0.35;
    k.armL.rotation.z = -0.3;
    k.head.rotation.z = -0.06;
  } else {
    k.root.rotation.y = 0.12;
    k.armR.rotation.z = 2.25;
    k.armR.rotation.x = 0.55;
    k.head.rotation.z = -0.08;
  }
}
