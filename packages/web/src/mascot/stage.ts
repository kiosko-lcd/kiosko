/**
 * A small stage for Kioskito: renderer, camera and lights on a transparent canvas.
 * The start-up animation plays on it, and the turnaround pictures are taken on it.
 */
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { buildKioskito, type Kioskito, type KioskitoColorway } from './model.ts';

export { HELLO_SECONDS, helloAt } from './model.ts';

export interface Stage {
  kioskito: Kioskito;
  renderer: THREE.WebGLRenderer;
  /** Turns Kioskito round (radians; 0 = facing the camera). */
  yaw(r: number): void;
  render(): void;
  /** Where `o`'s centre is on the canvas, as fractions of its width and height (call after render). */
  project(o: THREE.Object3D): [number, number];
  /** Compiles the shaders (without blocking where the browser can do it in parallel): the first frame would otherwise stall. */
  warm(): Promise<void>;
  resize(width: number, height: number): void;
  dispose(): void;
}

export function createStage(canvas: HTMLCanvasElement, { pixelRatio = 1, shadow = true, colorway = 'tangerine' as KioskitoColorway } = {}): Stage {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'low-power' });
  renderer.setPixelRatio(pixelRatio);
  renderer.toneMapping = THREE.NeutralToneMapping;
  renderer.toneMappingExposure = 1;
  renderer.shadowMap.enabled = shadow;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;

  const scene = new THREE.Scene();
  const pmrem = new THREE.PMREMGenerator(renderer);
  const env = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environment = env;
  scene.environmentIntensity = 0.55;

  const camera = new THREE.PerspectiveCamera(28, 1, 0.1, 20);
  camera.position.set(0, 0.72, 3.0);
  camera.lookAt(0, 0.5, 0);

  const key = new THREE.DirectionalLight(0xffffff, 2.2);
  key.position.set(1.4, 2.6, 2.2);
  key.castShadow = shadow;
  key.shadow.mapSize.set(1024, 1024);
  key.shadow.camera.left = key.shadow.camera.bottom = -1;
  key.shadow.camera.right = key.shadow.camera.top = 1;
  key.shadow.radius = 6;
  scene.add(key);
  // Coloured rims: warm from the left, cyan (the face's) from the right.
  const rimL = new THREE.DirectionalLight(0xffd2a8, 1.3);
  rimL.position.set(-2.2, 1.2, -1.2);
  const rimR = new THREE.DirectionalLight(0x67e8f9, 1.3);
  rimR.position.set(2.2, 0.8, -1.4);
  scene.add(rimL, rimR, new THREE.HemisphereLight(0xe0e7ff, 0x1e1b4b, 0.6));

  // Only a soft shadow on an invisible floor.
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(4, 4), new THREE.ShadowMaterial({ opacity: 0.28 }));
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  scene.add(floor);

  const kioskito = buildKioskito({ colorway });
  const turn = new THREE.Group();
  turn.add(kioskito.root);
  scene.add(turn);

  return {
    kioskito,
    renderer,
    yaw: (r) => (turn.rotation.y = r),
    render: () => renderer.render(scene, camera),
    project(o) {
      const v = o.getWorldPosition(new THREE.Vector3()).project(camera);
      return [(v.x + 1) / 2, (1 - v.y) / 2];
    },
    warm: () => renderer.compileAsync(scene, camera).then(() => undefined),
    resize(width, height) {
      renderer.setSize(width, height, false);
      camera.aspect = width / height;
      camera.updateProjectionMatrix();
    },
    dispose() {
      kioskito.dispose();
      floor.geometry.dispose();
      (floor.material as THREE.Material).dispose();
      env.dispose();
      pmrem.dispose();
      renderer.dispose();
    },
  };
}
