import * as T from "three";
import { acquireMonographEnvironment, resolveMonographLighting } from "@/app/three/createMonographStage";

export function environment(renderer: T.WebGLRenderer) {
  const handle = acquireMonographEnvironment(renderer, 0.025);
  return {
    texture: handle.target.texture,
    dispose: () => handle.release(),
  };
}

export function lightStage(scene: T.Scene, night: boolean) {
  const cfg = resolveMonographLighting("workbench", night ? "basalt" : "porcelain");
  scene.environmentIntensity = cfg.envIntensity;
  scene.add(new T.HemisphereLight(cfg.hemiSky, cfg.hemiGround, cfg.hemiIntensity));
  for (const [pos, color, power] of [
    [cfg.keyPos, cfg.keyColor, cfg.keyIntensity],
    [cfg.fillPos, cfg.fillColor, cfg.fillIntensity],
    [cfg.rimPos, cfg.rimColor, cfg.rimIntensity],
  ] as const) {
    const light = new T.DirectionalLight(color, power);
    light.position.set(...pos);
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
