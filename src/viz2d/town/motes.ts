import * as T from "three";
import { inner, plots, terrace } from "../../sim/town/park";
import { incline, seeded } from "../../sim/town/world";
import { surface } from "./atlas";
import type { Kit } from "./scene";
export function motes(k: Kit, depthSpan: number) {
  // Fade in the last few centimetres in front of a solid surface. The
  // ordinary depth test alone cuts a hard line across arches and wheels
  // when the plane of a halo intersects them. The opaque pass and air
  // pass have the same physical viewport, also in either comparison pane.
  const opaqueDepth = new T.Uniform<T.DepthTexture | null>(null);
  function soften(shader: T.WebGLProgramParametersWithUniforms, distance: number) {
    shader.uniforms.solidDepth = opaqueDepth;
    shader.fragmentShader = `uniform highp sampler2D solidDepth;\n${shader.fragmentShader.replace(
      "#include <opaque_fragment>",
      `
      float gap=texelFetch(solidDepth,ivec2(gl_FragCoord.xy),0).r-gl_FragCoord.z;
      diffuseColor.a*=smoothstep(0.,${distance / depthSpan},gap);
      #include <opaque_fragment>`,
    )}`;
  }
  const g = surface(128);
  const grad = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  for (const [t, a] of [
    [0, 1],
    [0.064, 0.83],
    [0.124, 0.31],
    [0.35, 0.095],
    [0.56, 0.041],
    [1, 0],
  ] as const)
    grad.addColorStop(t, `rgba(255,235,149,${a})`);
  g.fillStyle = grad;
  g.fillRect(0, 0, 128, 128);
  const map = new T.CanvasTexture(g.canvas);
  k.textures.push(map);
  const dust = new T.MeshBasicMaterial({
    map,
    transparent: true,
    depthWrite: false,
    blending: T.AdditiveBlending,
  });
  const uLightweight = { value: 0 };
  dust.customProgramCacheKey = () => "mote-spark-v1";
  dust.onBeforeCompile = (shader) => {
    shader.uniforms.t = k.env.t;
    shader.uniforms.dusk = k.env.dusk;
    shader.uniforms.uMode = { value: 0 };
    shader.uniforms.uLightweight = uLightweight;
    shader.vertexShader = `uniform float t,dusk,uMode,uLightweight;\n${shader.vertexShader.replace(
      "#include <begin_vertex>",
      `
      vec3 loc3=instanceMatrix[3].xyz;
      float u=dot(loc3.xz,vec2(1.854,3.71)),v=dot(loc3.xz,vec2(5.13,2.937));
      vec3 transformed;
      if(uMode>.5){
        float flash=.65+.34*sin(2.83*t+u+.83*sin(v+t));
        transformed=position*mix(.209,.61,dusk)*flash;
        transformed.xy+=vec2(.33*sin(u+.76*t),.247*sin(v+.87*t));
      }else{
        float a=fract(sin(u)*43758.5453)*8.;
        float b=fract(sin(v)*19283.1731)*9.;
        float flash=.72+.25*sin(t*2.77+a*3.2);
        float thin=uLightweight>.5 && fract(loc3.x*13.7+loc3.z*7.3)<.25 ? 0. : 1.;
        float boost=step(-9.2,loc3.x)*step(loc3.x,-2.6)*step(-6.7,loc3.z)*step(loc3.z,-.6);
        float scale=flash*mix(mix(.362,.746,boost),.74,dusk)*thin;
        transformed=position*scale;
        transformed+=vec3(.294*sin(a+t*.68),.211*sin(b+t*.77),.104*cos(t+b));
      }`,
    )}`;
    shader.fragmentShader = `uniform float dusk,uMode;\n${shader.fragmentShader.replace(
      "#include <opaque_fragment>",
      `
      if(uMode>.5){ outgoingLight*=.72+.51*dusk; }
      #include <opaque_fragment>
    `,
    )}`;
  };
  const halo = new T.MeshBasicMaterial({
    map,
    transparent: true,
    depthWrite: false,
    blending: T.AdditiveBlending,
  });
  halo.customProgramCacheKey = () => "mote-halo-v1";
  halo.onBeforeCompile = (shader) => soften(shader, 0.21);
  // A light haze around every wick keeps the route visible at a distance.
  const aura = new T.MeshBasicMaterial({
    transparent: true,
    depthWrite: false,
    blending: T.AdditiveBlending,
  });
  aura.customProgramCacheKey = () => "mote-aura-v1";
  aura.onBeforeCompile = (shader) => {
    shader.vertexShader = `varying vec2 aperture;\n${shader.vertexShader.replace(
      "#include <begin_vertex>",
      "#include <begin_vertex>\n aperture=position.xy*2.;",
    )}`;
    shader.fragmentShader = `varying vec2 aperture;\n${shader.fragmentShader.replace(
      "#include <opaque_fragment>",
      `
   float r2=dot(aperture,aperture);
   diffuseColor.a*=(.21*exp(-r2*4.2)+.32*exp(-r2*21.)+.69*exp(-r2*145.))*(1.-smoothstep(.65,1.,r2));
   #include <opaque_fragment>
   `,
    )}`;
    soften(shader, 0.48);
  };
  k.effects.add(aura);
  k.effects.add(dust);
  k.effects.add(halo);
  k.motion.push(({ night, lightweight }) => {
    dust.opacity = night ? 0.917 : 0.842;
    halo.opacity = night ? 0.71 : 0.068;
    aura.opacity = night ? 0.679 : 0;
    aura.visible = night;
    uLightweight.value = lightweight ? 1 : 0;
  });
  for (const lamp of k.lamps) {
    if (lamp.userData.switched || lamp.userData.stationOwned) continue;
    const { x, y, z } = lamp.position;
    if (lamp.userData.carried) {
      k.add(k.plane, aura, lamp.color.getHex(), x, y - 0.132, z + 0.169, 1.352, 1.352, 1, -incline);
      continue;
    }
    k.add(k.plane, halo, 0xffa545, x, y - 0.19, z + 0.181, 2.22, 2.22, 1, -incline);
    k.add(k.plane, aura, 0xff9a3d, x, y + 0.291, z + 0.336, 3.92, 3.92, 1, -incline);
  }
  const rnd = seeded(4818);
  for (let i = 0; i < 212; i++) {
    rnd();
    rnd();
    const s = rnd(),
      x = i < 46 ? -8.966 + 6.18 * rnd() : rnd() * 46 - 23,
      y = 0.64 + rnd() * 2.577,
      z = i < 46 ? -6.541 + rnd() * 5.73 : rnd() * 26 - 10;
    const baseSize = 0.34 + s * 0.57;
    k.zone(i < 46 ? 20 : x < -12 ? "west" : x > 12 ? "east" : "middle", () => {
      k.add(k.plane, dust, 0xffed99, x, y, z, baseSize, baseSize, 1, -incline);
    });
  }

  // Bank fireflies share the same spark shader via uMode=1 (0 B/frame upload, -1 program).
  const flies = new T.MeshBasicMaterial({
    map,
    transparent: true,
    depthWrite: false,
    blending: T.AdditiveBlending,
  });
  flies.customProgramCacheKey = () => "mote-spark-v1";
  flies.onBeforeCompile = (shader) => {
    dust.onBeforeCompile(shader, {} as T.WebGLRenderer);
    shader.uniforms.uMode = { value: 1 };
  };
  k.effects.add(flies);
  for (const plot of plots)
    k.zone(plot.n, () => {
      for (let i = 0; i < 17; i++) {
        const x = plot.x + (rnd() - 0.5) * 11.3,
          z = plot.z + (rnd() - 0.5) * 9.17;
        if (inner(x, z) || Math.hypot(x - plot.x, z - plot.z) < (plot.n === 40 ? 4.68 : 2.28)) continue;
        const size = 0.48 + 0.51 * rnd();
        k.add(
          k.plane,
          flies,
          i % 3 ? 0xfff89a : 0xdbffba,
          x,
          terrace(x, z) + 0.548 + rnd() * 2.395,
          z,
          size,
          size,
          1,
          -incline,
        );
      }
    });
  return opaqueDepth;
}
