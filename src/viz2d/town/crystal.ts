import * as T from "three";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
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
  const core = new T.MeshLambertMaterial();
  core.onBeforeCompile = (s) => {
    s.vertexShader =
      "varying vec3 local;\n" +
      s.vertexShader.replace("#include <begin_vertex>", "#include <begin_vertex>\nlocal=position;");
    s.fragmentShader =
      "varying vec3 local;\n" +
      s.fragmentShader.replace(
        "#include <opaque_fragment>",
        `
    vec3 f=abs(local);
    float bevel=1.-smoothstep(.028,.123, .5-min(max(f.x,f.y),min(max(f.y,f.z),max(f.z,f.x))));
    float sheen=pow(max(0.,dot(normal,normalize(vec3(-.58,.45,.91)))),12.);
    float flash=pow(max(.0,1.-abs(local.y+local.x*.58-local.z*.43-.28)),14.);
    float path=dot(local,local);
    #ifdef EXPOSED
    vec3 daylight=outgoingLight;
    #endif
    outgoingLight=diffuseColor.rgb*(.493+.38*normal.y+.39*normal.z-.247*normal.x+.384*local.y+.137*bevel);
    outgoingLight+=vec3(1.,.991,.927)*(.027+.135*sheen+.123*flash+.407*bevel+.136*exp(-13.*(path-.25)));
    #ifdef EXPOSED
    outgoingLight=mix(outgoingLight,daylight,.31)+.08*diffuseColor.rgb;
    #endif
    #include <opaque_fragment>`,
      );
  };
  // On the dry trays the broad cut faces also pick up direct light and shade.
  const cut = new RoundedBoxGeometry(1, 1, 1, 1, 0.114);
  cut.computeVertexNormals();
  const exposed = new T.MeshLambertMaterial();
  exposed.onBeforeCompile = (s, renderer) => {
    core.onBeforeCompile(s, renderer);
    s.fragmentShader = `#define EXPOSED\n${s.fragmentShader}`;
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
    return p;
  };
}
export type Crystal = ReturnType<typeof crystalMaker>;
