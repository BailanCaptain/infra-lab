/**
 * Render both Wiki cutaways from the same compressed GLBs as the hardware
 * viewer. No network requests, product photographs, or external services.
 * Run from the repo root with node tools/hardware-glb/render_plates.mjs.
 */
import { chromium } from "@playwright/test";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

const out = process.argv.includes("--preview") ? ".tmp/hardware-plates" : "public/wiki-illustrations";
const browser = await chromium.launch({ args: ["--enable-unsafe-swiftshader"] });
try {
  const page = await browser.newPage();
  page.on("pageerror", (error) => console.error(error.message));
  page.on("console", (m) => {
    if (m.type() === "error") console.error(m.text());
  });
  await page.route("**/*", (route) => {
    const { pathname, host } = new URL(route.request().url());
    if (host !== "plates.test") return route.abort();
    if (pathname === "/") {
      return route.fulfill({
        contentType: "text/html",
        body: '<!doctype html><script type="importmap">{"imports":{"three":"/three/build/three.module.js"}}</script>',
      });
    }
    const files = {
      "/three/": "node_modules/three",
      "/models/": "public/experiences/whole/assets",
      "/draco/": "public/draco",
      "/layout/": "experiences/hardware",
    };
    const prefix = Object.keys(files).find((base) => pathname.startsWith(base));
    if (!prefix) return route.abort();
    return route.fulfill({ path: path.join(files[prefix], pathname.slice(prefix.length)) });
  });
  await page.goto("http://plates.test/");
  const plates = await page.evaluate(async () => {
    const THREE = await import("three");
    const { GLTFLoader } = await import("/three/examples/jsm/loaders/GLTFLoader.js");
    const { DRACOLoader } = await import("/three/examples/jsm/loaders/DRACOLoader.js");
    const { populateRack, rackLeads } = await import("/layout/assembly-layout.js");
    const draco = new DRACOLoader().setDecoderPath("/draco/");
    const loader = new GLTFLoader().setDRACOLoader(draco);
    const load = async (key) => (await loader.loadAsync("/models/" + key + ".glb")).scene.children[0];
    const [a2, a3, duo, rack] = await Promise.all(
      ["atlas-800t-a2", "atlas-800i-a3", "atlas-800-3000", "cabinet-42u"].map(load),
    );
    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFShadowMap;
    const scene = new THREE.Scene();
    const light = new THREE.DirectionalLight(0xfff8e9, 1.77);
    light.castShadow = true;
    light.shadow.mapSize.set(2048, 2048);
    light.shadow.bias = -0.00032;
    light.shadow.radius = 3;
    scene.add(light, light.target, new THREE.HemisphereLight(0xfffdf4, 0xddd9d2, 1.86));
    const fill = new THREE.DirectionalLight(0xe4f0fb, 0.53);
    fill.position.set(1, 2, -2);
    scene.add(fill);
    // The Wiki palette uses warmer aluminium, a deep green board and thin
    // dark edges. Silhouettes are drawn from real geometry, including fins.
    const palette = {
      Atlas: 0xc25536,
      Charcoal: 0x515650,
      Recess: 0x202829,
      Silver: 0xdad3be,
      Lid: 0xc0bfae,
      PCB: 0x31796e,
      Contacts: 0xc09042,
      Copper: 0xb96943,
      Silicon: 0x284848,
      Substrate: 0x797e59,
      Porcelain: 0xfff9e8,
      Lettering: 0xfffaf2,
      Champagne: 0xc3a671,
      DGX: 0x8d9e58,
      Coolant: 0x487689,
    };
    const surfaces = new Map();
    const outline = new THREE.LineBasicMaterial({ color: 0x202622, transparent: true, opacity: 0.66 });
    const edges = new Map();
    const vector = (x, y, z) => new THREE.Vector3(x, y, z);
    const scale = 2;
    const compose = (width, height) => {
      const plate = document.createElement("canvas");
      plate.width = width * scale;
      plate.height = height * scale;
      const ctx = plate.getContext("2d");
      ctx.imageSmoothingQuality = "high";
      ctx.scale(scale, scale);
      return {
        draw(root, rect, direction) {
          const [x, y, w, h] = rect;
          const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.01, 160);
          const back = vector(...direction).normalize();
          camera.position.copy(back).multiplyScalar(50);
          camera.lookAt(0, 0, 0);
          camera.updateMatrixWorld();
          const bounds = new THREE.Box3();
          const matrix = new THREE.Matrix4();
          root.updateWorldMatrix(true, true);
          const meshes = [];
          root.traverseVisible((o) => {
            if (!o.isMesh) return;
            o.castShadow = o.receiveShadow = true;
            const key = o.material.name.split(" ")[0];
            if (!surfaces.has(key))
              surfaces.set(
                key,
                new THREE.MeshLambertMaterial({
                  color: palette[key] ?? o.material.color,
                  side: THREE.DoubleSide,
                  polygonOffset: true,
                  polygonOffsetFactor: 1,
                  polygonOffsetUnits: 1,
                }),
              );
            o.material = surfaces.get(key);
            const geom = o.isInstancedMesh ? o : o.geometry;
            if (!geom.boundingBox) geom.computeBoundingBox();
            bounds.union(
              geom.boundingBox
                .clone()
                .applyMatrix4(matrix.multiplyMatrices(camera.matrixWorldInverse, o.matrixWorld)),
            );
            if (!o.isInstancedMesh && key !== "Lettering" && key !== "Cable") meshes.push(o);
          });
          if (!meshes.length) throw Error("Missing geometry in " + root.name);
          for (const mesh of meshes) {
            let edge = edges.get(mesh.geometry);
            if (!edge) {
              edge = new THREE.EdgesGeometry(mesh.geometry, 30);
              edges.set(mesh.geometry, edge);
            }
            mesh.add(new THREE.LineSegments(edge, outline));
          }
          const size = bounds.getSize(vector());
          const center = bounds.getCenter(vector()).applyMatrix4(camera.matrixWorld);
          const height = Math.max((size.x * h) / w, size.y) * 1.015;
          camera.left = -(camera.right = (height * w) / h / 2);
          camera.bottom = -(camera.top = height / 2);
          camera.position.copy(center).addScaledVector(back, 50);
          camera.updateProjectionMatrix();
          const radius = size.length() * 0.6;
          Object.assign(light.shadow.camera, {
            left: -radius,
            right: radius,
            top: radius,
            bottom: -radius,
            near: 0.01,
            far: radius * 5,
          });
          light.shadow.camera.updateProjectionMatrix();
          light.shadow.normalBias = radius * 0.001;
          light.position.copy(center).addScaledVector(vector(-0.7, 1.75, 0.58), radius);
          light.target.position.copy(center);
          renderer.setSize(w * scale * 2, h * scale * 2, false);
          scene.add(root);
          renderer.render(scene, camera);
          ctx.drawImage(renderer.domElement, x, y, w, h);
          scene.remove(root);
        },
        url: () => plate.toDataURL("image/webp", 0.96),
      };
    };
    const open = (model, amount) => {
      const body = model.clone(true);
      body.traverse((o) => {
        if (o.userData.kind === "lid") o.visible = false;
        if (o.userData.travel) o.position.addScaledVector(vector(...o.userData.travel), amount);
      });
      return body;
    };
    const uncover = (o) => {
      if (["cooler", "ihs"].includes(o.userData.kind)) o.visible = false;
    };
    function chip(model) {
      let item;
      model.traverse((o) => {
        if (o.userData.kind === "npu" && o.name.endsWith("npu0")) item = o;
      });
      const module = item.clone(true);
      module.position.set(0, 0, 0);
      module.quaternion.identity();
      module.traverse(uncover);
      return module;
    }
    const a2cut = () => {
      const body = open(a2, 0.52);
      body.traverse((o) => {
        if (o.userData.kind === "host") o.position.add(vector(0, 0.69, -1.03));
        if (o.userData.kind === "npu" && o.position.z > 0) o.traverse(uncover);
      });
      return body;
    };
    const a3cut = () => {
      const body = open(a3, 0);
      body.traverse((o) => {
        if (o.userData.drawer) {
          const i = ["A1", "K", "A2"].indexOf(o.userData.drawer);
          o.position.add(vector(0, i * 2.31, i * 0.16));
          if (i === 1) o.children.find((p) => p.userData.kind === "host").position.y += 0.23;
        }
        if (o.userData.kind === "psu") o.position.add(vector(0, 5.52, 0.32));
        if ((o.userData.kind === "npu" && o.userData.slot % 2 === 1) || /^A3_A[12]_tray_1$/.test(o.name))
          o.position.y += 0.277;
      });
      return body;
    };
    const duocut = () => {
      const body = open(duo, 0.34);
      body.traverse((o) => {
        if (o.userData.kind === "npu" && /card[13]$/.test(o.name)) o.traverse(uncover);
      });
      return body;
    };
    const cabinet = () => {
      const body = rack.clone(true);
      const { group, positions } = populateRack(body, a2, 8);
      body.add(group);
      const cable = new THREE.MeshLambertMaterial({ name: "Cable", color: 0x456c87 });
      for (const { points, power } of rackLeads(body, a2, positions)) {
        const path = new THREE.CatmullRomCurve3(points);
        const mat = power ? new THREE.MeshLambertMaterial({ name: "Atlas", color: 0xba5437 }) : cable;
        body.add(new THREE.Mesh(new THREE.TubeGeometry(path, 18, power ? 0.042 : 0.036, 6), mat));
      }
      return body;
    };
    const first = compose(678, 369);
    first.draw(chip(a2), [1, 9, 187, 161], [0.92, 1.33, 1.08]);
    first.draw(chip(a3), [1, 194, 187, 167], [0.92, 1.33, 1.08]);
    first.draw(a2cut(), [195, 14, 282, 341], [-0.52, 1.02, 1]);
    first.draw(cabinet(), [483, 1, 194, 367], [-0.59, 0.34, -1]);
    const second = compose(680, 401);
    second.draw(a2cut(), [0, 23, 220, 375], [-0.17, 1.27, 1]);
    // Face the rear toward the reader to expose all three A3 fan rows.
    second.draw(a3cut(), [226, 1, 228, 397], [0.205, 0.62, -1]);
    second.draw(duocut(), [460, 20, 220, 378], [-0.17, 1.27, 1]);
    const result = {
      "ascend-four-hardware-cutaway": first.url(),
      "atlas-slot-die-cutaway": second.url(),
    };
    draco.dispose();
    renderer.dispose();
    return result;
  });
  await mkdir(out, { recursive: true });
  for (const [name, src] of Object.entries(plates)) {
    if (!src.startsWith("data:image/webp;base64,")) throw Error("WebP encoder unavailable");
    const data = Buffer.from(src.split(",")[1], "base64");
    await writeFile(path.join(out, name + ".webp"), data);
    console.log(name, data.length);
  }
} finally {
  await browser.close();
}
