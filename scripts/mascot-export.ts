#!/usr/bin/env node
// Writes Kioskito, Kiosko's mascot, as 3D files for making the figure: the model of
// packages/web/src/mascot/model.ts in its hero pose (waving), 100 mm tall.
//
//   node --conditions=source scripts/mascot-export.ts [--out brand/mascot/3d] [--pose wave|stand|hello] [--colorway tangerine|cloud|violet] [--height 100]
//
//   kioskito-<pose>.glb   with its colours, one material per paint (for the factory's
//                    sculptor, renders, AR); in metres, as glTF wants
//   kioskito-<pose>.stl   one solid for a 3D-printed prototype, in millimetres; its
//                    parts overlap, which slicers join (or run it through a
//                    mesh repair first)
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { STLExporter } from 'three/addons/exporters/STLExporter.js';
import { buildKioskito, KIOSKITO_PALETTES, type KioskitoColorway, type Pose } from '../packages/web/src/mascot/model.ts';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const opt = (name: string, fallback: string) => (args.includes(name) ? args[args.indexOf(name) + 1] : fallback);
const out = resolve(opt('--out', join(root, 'brand/mascot/3d')));
const pose = opt('--pose', 'wave') as Pose;
const colorway = opt('--colorway', 'tangerine') as KioskitoColorway;
const heightMm = Number(opt('--height', '100'));
if (!KIOSKITO_PALETTES[colorway]) throw new Error(`--colorway: one of ${Object.keys(KIOSKITO_PALETTES).join(', ')}`);

// GLTFExporter reads its binary through a FileReader, which Node lacks.
(globalThis as { FileReader?: unknown }).FileReader ??= class {
  result: ArrayBuffer | null = null;
  onloadend: (() => void) | null = null;
  readAsArrayBuffer(blob: Blob) {
    void blob.arrayBuffer().then((b) => {
      this.result = b;
      this.onloadend?.();
    });
  }
  readAsDataURL(blob: Blob) {
    void blob.arrayBuffer().then((b) => {
      (this as { result: unknown }).result = `data:${blob.type};base64,${Buffer.from(b).toString('base64')}`;
      this.onloadend?.();
    });
  }
};

const kioskito = buildKioskito({ look: 'file', colorway });
kioskito.setPose(pose);
kioskito.setExpression('smile');
kioskito.setScreen(1);
const scene = new THREE.Scene();
scene.add(kioskito.root);
kioskito.root.updateMatrixWorld(true);

mkdirSync(out, { recursive: true });

// glTF, in metres: 1 model unit = heightMm.
const toMetres = heightMm / 1000;
kioskito.root.scale.setScalar(toMetres);
kioskito.root.updateMatrixWorld(true);
const glb = (await new GLTFExporter().parseAsync(scene, { binary: true, onlyVisible: true })) as ArrayBuffer;
writeFileSync(join(out, `kioskito-${pose}.glb`), Buffer.from(glb));

// STL, in millimetres.
kioskito.root.scale.setScalar(heightMm);
kioskito.root.updateMatrixWorld(true);
const stl = new STLExporter().parse(scene, { binary: true }) as DataView;
writeFileSync(join(out, `kioskito-${pose}.stl`), Buffer.from(stl.buffer, stl.byteOffset, stl.byteLength));

const box = new THREE.Box3().setFromObject(kioskito.root);
const size = box.getSize(new THREE.Vector3());
console.log(`${join(out, `kioskito-${pose}.glb`)}\n${join(out, `kioskito-${pose}.stl`)}\nsize: ${size.x.toFixed(1)} × ${size.y.toFixed(1)} × ${size.z.toFixed(1)} mm (w × h × d)`);
kioskito.dispose();
