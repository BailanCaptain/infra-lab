import * as T from "three";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import { blockAt, fillPoolState, pageRefsFromPool, type Study } from "../../sim/town/demonstration";
import { sockets } from "../../sim/town/world";
import type { Kit } from "./scene";

const hues = {
  blue: [0x13b8cc, 0xaeffff],
  gold: [0xffb42e, 0xffdb76],
  jade: [0x09b38e, 0x60efce],
  amber: [0xff9d17, 0xffc347],
  coral: [0xef572a, 0xff9863],
} as const;

// The pool, boats and stamp share the same optical shell and core shader.
export function crystalMaker(k: Kit) {
  const shell = new T.MeshLambertMaterial({ transparent: true, depthWrite: false });
  shell.customProgramCacheKey = () => "crystal-shell-v1";
  // The bevel catches skylight, while the interior varies with optical
  // path length. Both are drawn before refraction into the scene target.
  shell.onBeforeCompile = (s) => {
    s.fragmentShader = s.fragmentShader.replace(
      "#include <opaque_fragment>",
      `
     float rim=pow(1.-clamp(normal.z,0.,1.),1.27);
     float gleam=pow(max(0.,dot(normal,normalize(vec3(-.46,.53,.97)))),14.);
     outgoingLight=diffuseColor.rgb*(.46+.67*normal.y+.45*rim)+vec3(.86,.967,.991)*(.78*rim+.87*gleam);
     diffuseColor.a=.142+.604*rim+.231*gleam;
     #include <opaque_fragment>`,
    );
  };
  const compileCore = (isExposed: number) => (s: T.WebGLProgramParametersWithUniforms) => {
    s.uniforms.uExposed = { value: isExposed };
    s.vertexShader =
      "varying vec3 local;\n" +
      s.vertexShader.replace("#include <begin_vertex>", "#include <begin_vertex>\nlocal=position;");
    s.fragmentShader =
      "varying vec3 local;uniform float uExposed;\n" +
      s.fragmentShader.replace(
        "#include <opaque_fragment>",
        `
    vec3 f=abs(local);
    float bevel=1.-smoothstep(.028,.123, .5-min(max(f.x,f.y),min(max(f.y,f.z),max(f.z,f.x))));
    float sheen=pow(max(0.,dot(normal,normalize(vec3(-.58,.45,.91)))),12.);
    float flash=pow(max(.0,1.-abs(local.y+local.x*.58-local.z*.43-.28)),14.);
    float path=dot(local,local);
    vec3 daylight=outgoingLight;
    outgoingLight=diffuseColor.rgb*(.493+.38*normal.y+.39*normal.z-.247*normal.x+.384*local.y+.137*bevel);
    outgoingLight+=vec3(1.,.991,.927)*(.027+.135*sheen+.123*flash+.407*bevel+.136*exp(-13.*(path-.25)));
    if(uExposed>.5){
      outgoingLight=mix(outgoingLight,daylight,.31)+.08*diffuseColor.rgb;
    }
    #include <opaque_fragment>`,
      );
  };
  const core = new T.MeshLambertMaterial();
  core.customProgramCacheKey = () => "crystal-core-v1";
  core.onBeforeCompile = compileCore(0);
  // On the dry trays the broad cut faces also pick up direct light and shade.
  const cut = new RoundedBoxGeometry(1, 1, 1, 1, 0.114);
  cut.computeVertexNormals();
  const exposed = new T.MeshLambertMaterial();
  exposed.customProgramCacheKey = () => "crystal-core-v1";
  exposed.onBeforeCompile = compileCore(1);
  // Depth-free (`k.effects` -> `k.air`, `depthWrite: false`) dual gold shared-prefix rings:
  // hidden at rest (0.0px Porcelain/Basalt FBO depth impact) and blooming whenever `pageRefs(study, id) >= 2`.
  const sharedRingMat = new T.MeshBasicMaterial({
    color: 0xffdf72,
    transparent: true,
    opacity: 0.92,
    depthWrite: false,
    depthTest: true,
  });
  k.effects.add(sharedRingMat);
  // Compute Act 5 poolState at most ONCE per frame across all 16 sockets (0 per-frame Uint8Array allocs).
  const poolScratch = new Uint8Array(16);
  let cachedStudy: Study | undefined;
  let cachedPhase = -1;
  let cachedProgress = -1;
  let cachedBranchSide = -1;
  let cachedBranchToken = -1;
  const getPool = (study: Study) => {
    const side = study.branch?.side ?? -1;
    const token = study.branch?.token ?? -1;
    if (
      study !== cachedStudy ||
      study.phase !== cachedPhase ||
      study.progress !== cachedProgress ||
      side !== cachedBranchSide ||
      token !== cachedBranchToken
    ) {
      fillPoolState(study, poolScratch);
      cachedStudy = study;
      cachedPhase = study.phase;
      cachedProgress = study.progress;
      cachedBranchSide = side;
      cachedBranchToken = token;
    }
    return poolScratch;
  };
  return (x: number, y: number, z: number, tone: keyof typeof hues, size: number, parent?: T.Object3D) => {
    const p = k.pivot(x, y, z, parent);
    p.rotation.y = 0.691;
    p.scale.setScalar(size);
    const [inside, outside] = hues[tone];
    const submerged = tone === "blue" || tone === "gold";
    const shape = submerged ? k.blocks : cut;
    k.add(shape, submerged ? core : exposed, inside, 0, 0, 0, 0.919, 0.919, 0.919, 0, 0, 0, p);
    k.add(shape, shell, outside, 0, 0, 0, 1, 1, 1, 0, 0, 0, p);

    if (!parent && submerged) {
      const socketIdx = sockets.findIndex((s) => Math.abs(s.x - x) < 0.02 && Math.abs(s.z - z) < 0.02);
      if (socketIdx >= 0) {
        const blockId = blockAt[socketIdx]!;
        const dualHalo = k.pivot(x, y + 0.25, z);
        dualHalo.scale.setScalar(0.0001);
        k.add(k.ring, sharedRingMat, 0xffd257, 0, 0, 0, 0.62, 0.62, 0.85, -Math.PI / 2, 0, 0, dualHalo);
        k.add(k.ring, sharedRingMat, 0xfff1a8, 0, 0.055, 0, 0.78, 0.78, 0.75, -Math.PI / 2, 0, 0, dualHalo);
        k.motion.push(({ state, study, reduced, propPatch, ambientTime }) => {
          const refs = study?.act === 5 ? pageRefsFromPool(study, blockId, getPool(study)) : 1;
          const patchLit =
            !study &&
            Boolean(
              propPatch &&
                (propPatch.act === undefined || propPatch.act === 5) &&
                propPatch.crystalsLit?.includes(blockId),
            );
          if (refs >= 2 || patchLit) {
            const animT = ambientTime ?? state.time;
            const pulse = reduced ? 1 : 1 + 0.055 * Math.sin(animT * 4.2 + socketIdx);
            dualHalo.position.set(x, p.position.y + 0.24, z);
            dualHalo.rotation.y = reduced ? 0 : animT * 1.35;
            dualHalo.scale.setScalar(pulse);
          } else {
            dualHalo.scale.setScalar(0.0001);
          }
        });
      }
    }
    return p;
  };
}
export type Crystal = ReturnType<typeof crystalMaker>;
