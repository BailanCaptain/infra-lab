import * as T from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { inner, streamDirection, waterLine } from "../../sim/town/park";
import { dinghies, quays } from "../../sim/town/wharf";
import {
  brookLevel,
  brookLip,
  eastBrook,
  headwater,
  lockStream,
  lotus,
  lotusStream,
  lowerLevel,
  lowerLip,
  oxbow,
  type Stream,
  tarn,
  upperLevel,
  upperLip,
  wheel,
} from "../../sim/town/world";
import { faceNormal, type Sun, waterSteps } from "./lighting";
import { stampCycle } from "./mechanisms";
import { pi } from "./scene";
import { sampleStreamRows } from "./terrain";
import { TEXELS_PER_METRE } from "./texels";
import { FLOW_X, FLOW_Z, waterField, waterGrid } from "./waterGrid";

// |n.x| <= 1.55 * 1.43 * .486. Even with the wave perturbation the .548/.557
// shadow cutoffs exceed the contact and wake radii. Enclose every heading of
// each hull by its long axis, plus 1 mm for float rounding at either boundary.
const harbour = new T.Box2();
for (const [x, z, r, s] of quays) {
  harbour.expandByPoint(new T.Vector2(x, z));
  harbour.expandByPoint(new T.Vector2(r, s));
}
harbour.expandByScalar(0.548);
for (const { x, z, scale } of dinghies) {
  const radius = ((0.441 + 0.557) * scale) / 0.275;
  harbour.expandByPoint(new T.Vector2(x - radius, z - radius));
  harbour.expandByPoint(new T.Vector2(x + radius, z + radius));
}
harbour.expandByScalar(0.001);

const ripples = `
varying vec3 p;
varying vec2 tex;
uniform sampler2D opaque;
uniform sampler2D depths;
uniform vec2 dims;
uniform highp sampler2D waveGrid;
uniform bool useGrid;
uniform vec2 hullAxes[${dinghies.length}];
uniform float lotusRefs;
uniform float stampT;
${waterField}
${faceNormal}
void main(){
 vec2 uv=gl_FragCoord.xy/dims;
 // Both flow samples need their original screen derivatives. Read them while
 // every lane is live, before the dry contact can diverge from its neighbours.
 vec2 dir=texture2D(flow,flowUV(p.xz)).rg*2.-1.;
 vec2 cell=cellCentre(p.xz);
 vec4 current=texture2D(flow,flowUV(cell));
 vec4 direct=texelFetch(opaque,ivec2(gl_FragCoord.xy),0);
 float thickness=max(0.,(texture2D(depths,uv).x-gl_FragCoord.z)*131.9);
 float depth=thickness*.798636;
 if(depth<=.002){
   gl_FragColor=vec4(direct.rgb,1.);
   return;
 }
 // Keep the optical ray continuous, even when a highlight changes level.
 vec2 phases;
 float blend;
 wavePhase(phases,blend);
 vec2 bend=driftWaves(p.xz,dir,phases,blend);
 vec2 shift=bend*vec2(.00109,.00153)*smoothstep(.0,.32,thickness);
 vec2 q=uv+shift;
 float d=(textureLod(depths,q,0.).x-gl_FragCoord.z)*131.9;
 if(d<.008||abs(d-thickness)>.84){q=uv;d=thickness;}
 vec3 bottom=textureLod(opaque,q,0.).rgb;
 bool outer=abs(p.x)>24.||p.z< -16.||p.z>20.;
 float pool=!outer&&p.x<7.5?1.-step(-.1,p.y):0.;
 vec3 extinction=mix(vec3(.78,.36,.38),vec3(1.25,.42,.34),pool);
 vec3 trans=exp(-extinction*d);
 vec2 drift=current.rg*2.-1.;
 vec2 a=cell+drift*.21*sin(.59*t);
 // Evaluate in the original straight-line flow. Computing this after the
 // grid branch changes D3D11 rounding at the edges of bright flecks.
 float breakUp=smoothstep(.58,1.26,wave(a*.52)+sin(6.*a.x+4.*a.y));
 // A foreshortened slope can select nearest minification instead of the
 // grid's linear magnification. Reuse only when the sampled drift agrees.
 vec3 data;
 if(useGrid && all(equal(current.rg,textureLod(flow,flowUV(cell),0.).rg))){
   ivec2 index=ivec2(floor(p.xz*${TEXELS_PER_METRE}.))-gridOrigin;
   data=texelFetch(waveGrid,index,0).rgb;
 }else{
   data=cellWaves(cell,drift,phases,blend,a);
 }
 vec2 n=data.xy;
 float waves=n.x/.486;
 float caustic=data.z;
 // Clear luminous warm-jade creek reflecting peach-gold sunset light (keeping #18 KV pool teal).
 vec3 streamTint=mix(vec3(.056,.235,.215),vec3(.065,.305,.310),pool);
 vec3 scatter=mix(streamTint,vec3(.009,.105,.155),dusk);
 // Contact at parapets fades inward over the first 32 cm. The clear
 // upstream shallows keep the hand painted riverbed visible.
 float bank=10.;
 if(outer)bank=tex.x;
 else if(pool>.5){
   bank=min(2.42-abs(p.x-4.385),2.2-abs(p.z-1.765));
   if(p.x<2.42 && abs(p.z-1.55)<1.)bank=1.;
 } else if(p.x>8.0 || p.z<.508) bank=min(tex.x,1.-tex.x)*1.84;
 else if(p.z<2.61)bank=1.004-abs(p.z-1.55);
 if(abs(p.x+5.61)<.95 && abs(p.z-.52)<.48)bank=1.;
 float ao=mix(.44,1.,smoothstep(-.022,.32,bank));
 float fresnel=.026+.072*pow(clamp(.42+bend.y*.25,0.,1.),3.);
 vec3 surf=(bottom*trans+scatter*(1.-trans))*mix(vec3(.48,.62,.58),vec3(1.),ao);
 float lake = float(!outer && ((p.z< -5.3 && p.x>8.) || (p.z>11.6 && p.x> -11. && p.x<1.)));
 float sun=smoothstep(.028,.22,dot(bottom,vec3(.213,.715,.072)));
 if(outer){
   // Over a shoal the cobbles read individually. In a channel their contrast
   // falls with both the bank distance and the actual depth along the ray.
   // Preserve the shadow of piers and bridges as well as submerged timber.
   float ledge=sin(.83*cell.x+.47*cell.y+.89*sin(cell.y*.81))+.56*sin(.68*cell.x-1.35*cell.y);
   float reach=smoothstep(0.,1.4,max(abs(p.x)-24.,max(-16.-p.z,p.z-20.)));
   float innerBend=bank*(1.+.139*ledge)+.061*n.y;
   float channel=smoothstep(.28,2.34,innerBend);
   float head=smoothstep(.85,5.,p.y);
   float deep=smoothstep(1.04,3.96,innerBend);
   vec3 jade=mix(vec3(.056,.248,.225),vec3(.076,.288,.252),head);
   vec3 blue=mix(vec3(.034,.168,.195),vec3(.048,.205,.225),head);
   vec3 pigment=mix(mix(jade,blue,deep),mix(vec3(.009,.086,.132),vec3(.005,.040,.082),deep),dusk);
   float filterDepth=reach*smoothstep(.19,.61,d)*(1.-smoothstep(-.47,1.38,tex.y));
   surf=mix(surf,pigment*(.68+.38*sun+.043*ledge),(.16+.714*channel)*filterDepth);
 }else if(lake>.5){
   float bowl=smoothstep(.05,.86,bank)*(.82+.14*sin(cell.x*1.5+cell.y));
   surf=mix(surf,mix(vec3(.054,.235,.218),vec3(.008,.098,.148),dusk),bowl*.75);
 }
 surf*=mix(.72,1.,ao);
 if(pool<.5)surf+=vec3(.006,.016,.014)*smoothstep(.09,.412,d)*ao*(1.-dusk*.69);
 // Warm peach-gold golden-hour sunset sparkles dancing across clear jade ripples.
 float glints=smoothstep(.66,1.01,n.y+n.x*.38)*smoothstep(.14,.68,caustic);
 surf+=vec3(1.08,.76,.38)*glints*(.42+.58*sun)*(1.-.82*dusk);
 surf+=vec3(.062,.068,.044)*caustic*sun*(1.-dusk*.83);
 surf=mix(surf,vec3(.52,.48,.42)*(1.-.72*dusk),fresnel);
 surf+=vec3(1.24,.88,.48)*pow(max(0.,n.y*.74),10.)*(1.-.78*dusk)*(.45+.55*sun);
 // Interrupted pinpoint sunset flecks catching warm golden HDR bloom.
 float fleck=sin(a.y*52.+4.*n.x+sin(38.*a.x))*.5+.5;
 surf+=vec3(1.18,.84,.46)*smoothstep(.91,.998,fleck)*breakUp*(.42+.58*sun)*(1.-pool*.75)*(1.-dusk*.8);
 surf+=crystalLight(p)*(.035+.068*dusk)*(.74+caustic*.35);
 // Unrefracted ray length projected onto world up. Reject dry and
 // vertical faces before adding any crest, spray or contact highlights.
 float up=direct.a>.89?1.:dot(unpackFace(direct.a),vec3(0.,.601815,.798636));
 float wet=smoothstep(.021,.089,depth);
 float foam=(1.-smoothstep(.065,.22+.03*n.x,depth))*smoothstep(.08,.82,waves)*.64;
 foam*=smoothstep(.34,.76,up);
 // Crisp cel-stepped shoreline foam hugging inner canal banks, rocks & bridge piers.
 float innerShore=(1.-smoothstep(.02,.27+.09*waves,bank))*smoothstep(.04,.74,waves*.45+.58)*(1.-pool*.65);
 foam=max(foam,innerShore*.68);
 if(outer) {
   // The grade is measured in the watershed, never in screen pixels.
   // Separate falling filaments from the broken foam apron below each lip.
   float run=smoothstep(.17,.74,current.b);
   float shore=1.-smoothstep(.035,.32+.13*waves,bank);
   float basinFoam=current.a*(.78+.42*waves+.14*sin(cell.y*38.+3.7*t));
   if(run>.001){
     vec2 face=cellCentre(p.xy);
     float stepPhase=fract(p.y*1.12+.1*sin(face.x*2.2));
     float lip=smoothstep(.72,.95,stepPhase);
     float ledgeShadow=smoothstep(0.,.28,stepPhase);
     float v=face.x+sin(face.x*3.4)*.035;
     float strands=.22*sin(v*28.+t*.6)+.18*cos(v*54.-.4*t);
     float trail=fract(face.y*1.15-cell.y*.22+1.85*t+.42*sin(v*9.5));
     float lipSpray=fourSteps(lip*(.76+.28*strands+.24*smoothstep(.45,.96,trail)));
     float sheen=fourSteps(smoothstep(.58,.96,trail)*(.32+.28*strands))*(1.-lip);
     vec3 white=mix(vec3(.95,.99,.97),vec3(.16,.34,.42),dusk);
     vec3 emerald=mix(vec3(.064,.355,.328),vec3(.010,.108,.158),dusk)*mix(.76,1.08,ledgeShadow);
     surf=mix(surf,mix(emerald,white,clamp(lipSpray*.88+sheen*.24,0.,1.)),run*.55);
     basinFoam=max(basinFoam,run*lip*(.42+.52*smoothstep(.52,.96,trail)));
   }
   foam=max(foam,max(basinFoam,shore*.78*smoothstep(.12,.88,fleck+.24)));
   if(tex.y>-.58){
     // Shore-normal distance comes from the physical shoreline. Breaks
     // fade out under the river mouths instead of crossing the channels.
     float tide=tex.y+cell.y-p.z;
     float inlet=1.-smoothstep(.34,1.15,bank-tide);
     float shoal=smoothstep(.025,1.95,tide);
     float basin=smoothstep(.89,8.25,tide+.36*n.x+.15*sin(.64*cell.x));
     vec3 lagoon=mix(vec3(.062,.275,.255),vec3(.032,.158,.195),basin);
     lagoon=mix(vec3(.28,.36,.28),lagoon,smoothstep(.1,1.6,tide+.132*n.x));
     vec3 openWater=mix(lagoon,mix(vec3(.019,.147,.181),vec3(.003,.025,.078),basin),dusk);
     openWater+=vec3(.05,.058,.048)*fourSteps(.53+.33*n.y+.24*sin(.96*cell.x+1.41*cell.y+sin(t*.39)))*(1.-.81*dusk);
     surf=mix(surf,openWater,shoal*.948);
     float crests=sin(cell.y*24.+sin(3.77*cell.x+t)+n.x*1.63+2.28*t);
     float glimmer=smoothstep(.85,.996,crests)*smoothstep(.22,1.,n.y+sin(.84*cell.x+cell.y*1.3+t*.9));
     surf+=vec3(1.08,.80,.46)*shoal*glimmer*(1.-.82*dusk)*smoothstep(-.7,.66,sin(.71*cell.x-.63*cell.y+sin(t*.42))+.51*n.y);
     float w=tide+.121*n.y+.135*sin(cell.x*3.66+.76*t)+.088*sin(cell.x*1.52+1.08*t);
     float front=.39+.149*cos(1.48*t+cell.x*.53);
     float edge=1.-smoothstep(.044,.111+.055*n.x,abs(w-front));
     float lace=(1.-smoothstep(.018,.074,abs(w-front-.831)))*smoothstep(-.32,.641,n.x+.56*n.y);
     float wash=(1.-smoothstep(.08,.39,abs(w-front)))*smoothstep(.637,.982,fleck);
     foam=max(foam,inlet*max(1.388*edge+wash*.91,.914*lace));
     // The tide hides the bed at depth. Keep the contact shadow and
     // reflected hull visible on top of that scattering layer.
     if(all(greaterThanEqual(cell,vec2(${harbour.min.x},${harbour.min.y}))) &&
        all(lessThanEqual(cell,vec2(${harbour.max.x},${harbour.max.y})))){
       float pier=99.;
       ${quays
         .map(
           ([a, b, c, d]) => `{
        vec2 side=abs(cell-vec2(${(a + c) / 2},${(b + d) / 2}))-vec2(${(c - a) / 2},${(d - b) / 2});
        pier=min(pier,max(side.x,side.y));
       }`,
         )
         .join("\n")}
       float hull=99.;
       ${dinghies
         .map(
           ({ x, z, scale }, i) => `{
         vec2 offset=cell-vec2(${x},${z});
         vec2 axis=hullAxes[${i}];
         vec2 boat=vec2(dot(offset,axis),dot(offset,vec2(-axis.y,axis.x)))/${scale.toFixed(2)};
         hull=min(hull,length(boat*vec2(.275,1.))-.441);
       }`,
         )
         .join("\n")}
       float edgeDistance=min(pier,hull)+.046*n.x;
       float contact=1.-smoothstep(-.22,.282,edgeDistance);
       float shadow=(1.-smoothstep(-.117,.548,pier))*.58+(1.-smoothstep(-.207,.557,hull))*.59;
       surf*=1.-min(.722,.389*contact+.641*shadow);
       float ripple=abs(hull-.163+.068*n.x+.043*sin(21.*hull+t*2.844));
       foam=max(foam,.65*(1.-smoothstep(.014,.073,ripple))*smoothstep(.36,.92,fleck));
     }
   }
 }else if(p.y>.5 || (p.x>8.&&p.y>-.18)){
   float crest=round((tex.y+p.z-cell.y)*${TEXELS_PER_METRE}.)/${TEXELS_PER_METRE}.;
   float pulse=.5+.5*sin(15.*cell.x+sin(31.*cell.x)+t*3.9);
   foam=max(foam,(1.-smoothstep(.0,.07+.17*pulse,crest))*(.51+.31*pulse+.14*n.x));
 }
 vec2 impact=p.x>8.?vec2(${eastBrook.section(brookLip).x},${brookLip + 0.202}):
   p.y>.5?vec2(${headwater.section(upperLip).x},${upperLip + 0.205}):vec2(${headwater.section(lowerLip).x},${lowerLip + 0.205});
 float falling=length((cell-impact)*vec2(.423,1.));
 float weir=length((cell-vec2(1.826,1.54))*vec2(1.,.19));
 float mist=0.;
 if(p.x>8.?p.y<-.15:p.y<1.3){
   float fallPool=1.-smoothstep(.09,.62+.09*n.y,falling);
   foam=max(foam,fallPool*(.92+.18*cos(38.*cell.x+3.*t)));
   mist=max(mist,exp(-falling*falling*1.6)*(.68+.24*sin(cell.x*5.2-t*1.4)));
 }
 float weirMist=exp(-weir*weir*3.2);
 foam=max(foam,(1.-smoothstep(.05,.4+.081*n.y,weir))*(.95+.16*cos(cell.y*47.+t)));
 mist=max(mist,weirMist*.55);
 vec2 wake=cell-vec2(${wheel.x + 0.229},${wheel.z + 0.663});
 float curl=length(wake*vec2(.92,1.36))+.063*sin(22.*wake.x+4.*t)+.042*n.y;
 foam=max(foam,(1.-smoothstep(.218,.74,curl))*(.92+.22*cos(37.*curl+3.2*t)+.29*n.x));
 mist=max(mist,exp(-curl*curl*1.9)*.58);
 if(outer)mist=max(mist,current.a*.62*(.7+.3*sin(cell.x*4.+cell.y*4.-t*1.6)));
 surf=mix(surf,mix(vec3(.92,.95,.90),vec3(.158,.304,.38),dusk),fourSteps(foam*(.72+.2*n.x+.16*caustic)*wet));
 // Soft backlit golden-hour peach-ivory waterfall spray mist cloud.
 surf=mix(surf,mix(vec3(.98,.91,.82),vec3(.26,.38,.48),dusk),clamp(mist*.58*wet,0.,.62));
 // The two users share one stamp event. Sample both rings on the same
 // texel grid and phase (driven by mechanism stampT so Act 5 stays synced).
 if(p.x< -14. && p.z>3.){
   float radius=length(cell-vec2(${lotus.x},${lotus.z}));
   float phase=fract(stampT/${stampCycle.period.toFixed(1)}+${stampCycle.offset});
   float r=(radius-(.86+phase*2.84))*${TEXELS_PER_METRE}.;
   float edge=lotusRefs>1.5?min(abs(r),abs(r+8.)):abs(r);
   float ring=fourSteps(1.-smoothstep(.62,1.66,edge));
   float weight=(1.-smoothstep(.29,.59,phase))*smoothstep(.0,.054,phase);
   surf+=vec3(.069,.36,.283)*exp(-radius*1.57)*(1.+dusk+1.16*(1.-smoothstep(0.,.19,phase)));
   surf=mix(surf,mix(vec3(.78,1.,.84),vec3(.35,.94,.85),dusk),weight*ring*.72);
 }
 surf=mix(direct.rgb,surf,smoothstep(.002,.048,depth));
 gl_FragColor=vec4(surf,1.);
}`;
// Project onto the physical curtain, not its non-linear strip UVs. The
// short side spill goes east along X, the other three sheets fall along Y.
function profile(course: Stream, lip: number, top: number, bottom: number) {
  const { x, r } = course.section(lip);
  return `vec4(${x},${2 * (r + 0.019)},${top.toFixed(4)},${(top - bottom + 0.065).toFixed(4)})`;
}
const falls = `
varying vec3 p;
uniform float dusk,t;
${waterSteps}
void main(){
 bool side=p.x>0.&&p.x<4.;
 vec4 drop=p.x>8.?${profile(eastBrook, brookLip, 0, brookLevel)}:
   p.z<-4.11?${profile(headwater, upperLip, upperLevel, lowerLevel)}:${profile(headwater, lowerLip, lowerLevel, 0)};
 vec2 cell=cellCentre(side?p.zx:p.xy);
 vec2 tex=side?vec2(.5+(1.558-cell.x)/2.061,1.-(cell.y-1.643)/.367):
   vec2(.5+(cell.x-drop.x)/drop.y,1.-clamp((drop.z-cell.y)/drop.w,0.,1.));
 tex.y=clamp(tex.y,0.,1.);
 float u=tex.x+.012*sin(tex.x*18.+tex.y*4.+t*.3);
 if(side){
   float stream=u*72.+1.1*sin(27.*u)+.42*sin(5.*tex.y+t*1.31);
   float lipFoam=.62*pow(tex.y,5.)+.56*pow(1.-tex.y,3.2);
   float streak=.08+.11*sin(stream)+.08*cos(stream*1.5-tex.y*2.3)+.05*sin(tex.y*13.+t*7.+stream);
   float foamStep=fourSteps(lipFoam+max(0.,streak));
   vec3 c=mix(vec3(.068,.415,.385),vec3(.95,.995,.975),foamStep);
   gl_FragColor=vec4(c*mix(vec3(1.),vec3(.171,.339,.415),dusk),mix(.72,.86,foamStep));
   return;
 }
 float runnel=sin(u*33.)*.5+.5;
 // Composite over the plunge pool, fading out each stream at a different height.
 float coverage=smoothstep(.057+.036*runnel,.17+.062*sin(u*141.+t*2.13),tex.y);
 float a=u*132.+2.6*sin(u*34.)+1.6*sin(u*7.)+.5*sin(tex.y*6.+t*3.);
 float x=tex.y*14.+t*11.;
 float bands=.08+.09*sin(a*.53)+.07*sin(a*2.05+sin(x))+.04*cos(x+sin(a))+.06*sin(19.*u);
 float lipTop=.68*pow(tex.y,5.);
 float plungeBot=.66*pow(1.-tex.y,3.2);
 // Break the solid bottom of the curtain up into foamy tongues.
 float spindrift=.5+.5*cos(a+sin(24.*tex.y+8.*t));
 float f=lipTop+plungeBot+.07*runnel+.22*spindrift*(1.-smoothstep(.04,.30,tex.y));
 float foamStep=fourSteps(max(0.,bands)+f);
 gl_FragColor=vec4(mix(vec3(.068,.415,.385),vec3(.95,.995,.975),foamStep)*mix(vec3(1.),vec3(.237,.411,.477),dusk),fourSteps(coverage)*.72);
}`;
export function waters(
  env: Sun,
  target: T.WebGLRenderTarget,
  dims: T.Vector2,
  channels: T.BufferGeometry[],
  floatTargets = false,
) {
  const scene = new T.Scene(),
    plane = new T.PlaneGeometry(1, 1, 48, 30);
  plane.deleteAttribute("normal");
  const flowWidth = FLOW_X * 2,
    flowHeight = FLOW_Z * 2;
  const data = new Uint8Array(flowWidth * flowHeight * 4);
  const tangent = { x: 0, z: 0 };
  for (let i = 0; i < flowWidth * flowHeight; i++) {
    const x = ((i % flowWidth) + 0.5 - flowWidth / 2) / 2,
      z = (Math.floor(i / flowWidth) + 0.5 - flowHeight / 2) / 2;
    if (inner(x, z)) {
      const course =
        x > 7
          ? z < -3
            ? tarn
            : eastBrook
          : x < -13
            ? z > 1.5
              ? lotusStream
              : lockStream
            : z > 10
              ? oxbow
              : headwater;
      const down = course.contains(x, z, 0.57);
      const slope = (course.section(z + 0.1).x - course.section(z - 0.1).x) * 5;
      const norm = 1 / Math.hypot(slope, 1);
      tangent.x = down ? slope * norm : 1;
      tangent.z = down ? norm : 0;
    } else {
      streamDirection(x, z, tangent);
      const grade = Math.hypot(
        waterLine(x + 0.39, z) - waterLine(x - 0.39, z),
        waterLine(x, z + 0.39) - waterLine(x, z - 0.39),
      );
      const fall = waterLine(x - tangent.x * 1.12, z - tangent.z * 1.12) - waterLine(x, z);
      data[4 * i + 2] = Math.round(255 * T.MathUtils.smoothstep(grade, 0.33, 1.03));
      data[4 * i + 3] = Math.round(
        255 * T.MathUtils.smoothstep(fall, 0.44, 1.4) * (1 - T.MathUtils.smoothstep(grade, 0.24, 0.87)),
      );
    }
    data[4 * i] = Math.round(127.5 - tangent.x * 119);
    data[4 * i + 1] = Math.round(127.5 - tangent.z * 119);
  }
  const flow = new T.DataTexture(data, flowWidth, flowHeight, T.RGBAFormat);
  flow.magFilter = T.LinearFilter;
  flow.needsUpdate = true;
  const vertexShader = `varying vec3 p;varying vec2 tex; uniform float t;
 void main(){
   tex=uv;
   p=(modelMatrix*vec4(position,1.)).xyz;
   if(abs(modelMatrix[0].z)>.5){
     float slope=sin(uv.x*28.7+2.*sin(uv.x*9.))+.49*cos(uv.x*53.+t*1.4);
     float spill=1.-uv.y;
     p.x=1.643+.367*spill+.017*slope;
     p.y=.032-.241*spill*spill+.008*slope;
   }else{
     p.y+=.009*sin(p.x*11.+t)*sin(p.z*8.+t*1.25);
   }
   gl_Position=projectionMatrix*viewMatrix*vec4(p,1.);}`;
  let lastHeadingTime = Number.NaN;
  const hullAxes = new Float32Array(dinghies.length * 2);
  const uniforms = {
    ...env,
    hullAxes: { value: hullAxes },
    dims: { value: dims },
    flow: { value: flow },
    depths: { value: target.depthTexture },
    opaque: { value: target.texture },
  };
  const water = new T.ShaderMaterial({ vertexShader, fragmentShader: ripples, uniforms });
  water.customProgramCacheKey = () => "town-water-v2";
  const drop = new T.ShaderMaterial({
    vertexShader,
    fragmentShader: falls,
    uniforms,
    transparent: true,
    forceSinglePass: true,
    side: T.DoubleSide,
  });
  drop.customProgramCacheKey = () => "town-falls-v1";
  const flatGeos: T.BufferGeometry[] = [];
  const fallGeos: T.BufferGeometry[] = [];
  const sheetMat = new T.Matrix4();
  const sheetPos = new T.Vector3();
  const sheetQuat = new T.Quaternion().setFromEuler(new T.Euler(-pi / 2, 0, 0));
  const sheetScale = new T.Vector3();
  function sheet(l: number, n: number, r: number, s: number, y: number) {
    const g = plane.clone();
    g.deleteAttribute("normal");
    sheetPos.set((l + r) / 2, y, (n + s) / 2);
    sheetScale.set(r - l, s - n, 1);
    sheetMat.compose(sheetPos, sheetQuat, sheetScale);
    g.applyMatrix4(sheetMat);
    flatGeos.push(g);
  }
  for (const bed of channels) scene.add(new T.Mesh(bed, water));
  sheet(-24, 0.51, 1.695, 2.6, 0);
  sheet(1.689, 0.527, 1.884, 2.59, -0.19);
  sheet(1.86, -0.55, 6.94, 4.09, -0.19);
  // Both surfaces use the same sampled edge. UV.y on the approach
  // measures metres to the lip, so the crown follows the uneven rock sill.
  const sheets: T.BufferGeometry[] = [];
  function reach(course: Stream, north: number, south: number, level: number, base?: number) {
    // The outlying sloped channels meet the original fitted channels here.
    // The extra knot on each river is just a tangent for its spline.
    north = Math.max(-16, north);
    south = Math.min(20, south);
    const cols = 32;
    const flatSamples = sampleStreamRows(course, north, south, 8);
    const span = Math.max(1e-6, south - north);
    const flatFractions = flatSamples.map((z) => (z - north) / span);
    for (const falling of [false, true]) {
      if (falling && base === undefined) break;
      const rows = falling ? 12 : flatSamples.length - 1;
      const surface = new T.PlaneGeometry(1, 1, cols, rows);
      const vertices = surface.getAttribute("position"),
        uv = surface.getAttribute("uv");
      for (let j = 0; j <= cols; j++) {
        const u = j / cols;
        const lip =
          south +
          (base === undefined
            ? 0
            : 0.049 * Math.sin(u * 12.3) + 0.036 * Math.sin(u * 27.3 + 0.6) + 0.021 * Math.cos(u * 38));
        for (let row = 0; row <= rows; row++) {
          const f = falling ? row / rows : flatFractions[row]!,
            i = row * (cols + 1) + j;
          const z = falling ? lip + 0.228 * f + 0.032 * Math.sin(pi * f) : north + (lip - north) * f;
          const line = course.section(z);
          const x = line.x + (2 * u - 1) * (line.r + 0.019);
          const y = falling ? level - (level - base! + 0.065) * f ** 1.63 : level;
          vertices.setXYZ(i, x, y, z);
          if (!falling) uv.setXY(i, u, base === undefined ? 12 : lip - z);
        }
      }
      surface.deleteAttribute("normal");
      if (falling) fallGeos.push(surface);
      else flatGeos.push(surface);
    }
  }
  reach(lockStream, lockStream.north, lockStream.south, 0);
  reach(lotusStream, lotusStream.north, lotusStream.south, 0);
  reach(tarn, tarn.north, tarn.south, 0);
  reach(oxbow, oxbow.north, oxbow.south, 0);
  reach(headwater, headwater.north, upperLip, upperLevel, lowerLevel);
  reach(headwater, upperLip - 0.16, lowerLip, lowerLevel, 0);
  reach(headwater, lowerLip - 0.17, headwater.south, 0);
  reach(eastBrook, eastBrook.north, brookLip, 0, brookLevel);
  reach(eastBrook, brookLip - 0.17, eastBrook.south, brookLevel);
  const mergedFlat = mergeGeometries(flatGeos, false);
  for (const g of flatGeos) g.dispose();
  if (mergedFlat) {
    sheets.push(mergedFlat);
    scene.add(new T.Mesh(mergedFlat, water));
  }
  const mergedFall = mergeGeometries(fallGeos, false);
  for (const g of fallGeos) g.dispose();
  if (mergedFall) {
    sheets.push(mergedFall);
    scene.add(new T.Mesh(mergedFall, drop));
  }
  const w = new T.Mesh(plane, drop);
  w.rotation.y = pi / 2;
  w.rotateX(-0.954);
  w.scale.set(2.061, 0.447, 1);
  w.position.set(1.831, -0.097, 1.558);
  scene.add(w);
  // Keep first visibility of a distant river reach out of the camera loop.
  for (const geometry of [plane, ...channels, ...sheets]) geometry.computeBoundingSphere();
  const cells = waterGrid(env, flow, dims, mergedFlat ? [...channels, mergedFlat] : channels, floatTargets);
  Object.assign(water.uniforms, cells.uniforms);
  return {
    scene,
    grid: cells.grid,
    reserve: cells.reserve,
    prepare(
      x: number,
      z: number,
      width: number,
      height: number,
      pass: (rt: T.WebGLRenderTarget, material: T.ShaderMaterial) => void,
      maxTextureSize: number,
    ) {
      // Match float shader time even in a long-running session. Twin panels
      // at the same instant can share the two axes but not their grid windows.
      const f = Math.fround;
      const t = f(env.t.value);
      if (t !== lastHeadingTime) {
        lastHeadingTime = t;
        const phase = f(f(1.368) * t);
        for (let i = 0; i < dinghies.length; i++) {
          const boat = dinghies[i]!;
          const sway = f(Math.cos(f(f(0.56) * f(phase + f(boat.z)))));
          const theta = f(f(boat.yaw) + f(f(0.024) * sway));
          hullAxes[2 * i] = Math.cos(theta);
          hullAxes[2 * i + 1] = -Math.sin(theta);
        }
      }
      cells.prepare(x, z, width, height, pass, maxTextureSize);
    },
    bind(source: T.WebGLRenderTarget) {
      uniforms.depths.value = source.depthTexture;
      uniforms.opaque.value = source.texture;
    },
    dispose() {
      cells.dispose();
      water.dispose();
      drop.dispose();
      flow.dispose();
      plane.dispose();
      for (const surface of sheets) surface.dispose();
      for (const bed of channels) bed.dispose();
      scene.clear();
    },
  };
}
