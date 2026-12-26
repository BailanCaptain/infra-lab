import * as T from "three";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";

export function environment(renderer: T.WebGLRenderer) {
  const room = new RoomEnvironment();
  // Three caches the DFG lookup outside the scene tree. Its dispose listener
  // retains this renderer even after forceContextLoss. Pair the PMREM lifetime
  // with that of the lookup uploaded while baking the room.
  let lookup: T.IUniform<T.Texture> | undefined;
  room.traverse((object) => {
    if (object instanceof T.Mesh && object.material instanceof T.MeshStandardMaterial) {
      object.material.onBeforeCompile = ({ uniforms }) => {
        lookup = uniforms.dfgLUT;
      };
    }
  });
  const pmrem = new T.PMREMGenerator(renderer);
  try {
    const target = pmrem.fromScene(room, 0.025);
    const lut = lookup?.value;
    target.addEventListener("dispose", () => lut?.dispose());
    return target;
  } finally {
    room.dispose();
    pmrem.dispose();
  }
}
export function lightStage(scene: T.Scene, night: boolean) {
  scene.environmentIntensity = night ? 0.68 : 0.53;
  scene.add(
    new T.HemisphereLight(night ? 0xeef3ff : 0xfffefa, night ? 0xbacbe7 : 0xe4ddd3, night ? 0.2 : 0.32),
  );
  for (const [x, y, z, color, power] of [
    [-4.5, 8, 5.5, night ? 0xeef3ff : 0xfff9f0, night ? 1.18 : 1.12],
    [5.5, 3.5, 4, night ? 0xbacbe7 : 0xf0f5ff, night ? 0.52 : 0.42],
    [2.5, 5.5, -6.5, night ? 0xd5e3ff : 0xf7faff, night ? 1.05 : 0.78],
  ] as const) {
    const light = new T.DirectionalLight(color, power);
    light.position.set(x, y, z);
    scene.add(light);
  }
}

export function contactShadow(night: boolean) {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 256;
  const ctx = canvas.getContext("2d")!;
  const gradient = ctx.createRadialGradient(128, 128, 5, 128, 128, 128);
  gradient.addColorStop(0, "rgba(0,0,0,.58)");
  gradient.addColorStop(0.48, "rgba(0,0,0,.28)");
  gradient.addColorStop(1, "rgba(0,0,0,0)");
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, 256, 256);
  const map = new T.CanvasTexture(canvas);
  const group = new T.Group();
  for (const [width, depth, opacity, y] of [
    [14.8, 9.8, night ? 0.53 : 0.29, -0.015],
    [11.2, 6.9, night ? 0.23 : 0.13, -0.01],
  ] as const) {
    const shadow = new T.Mesh(
      new T.PlaneGeometry(width, depth),
      new T.MeshBasicMaterial({ map, transparent: true, opacity, depthWrite: false }),
    );
    shadow.rotation.x = -Math.PI / 2;
    shadow.position.set(-0.12, y, 0.12);
    group.add(shadow);
  }
  return group;
}
