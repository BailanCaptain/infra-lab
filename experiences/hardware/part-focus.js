import * as THREE from "three";
import { fabricCallouts, fabricSwitchCallouts } from "./pod-fabric.js";

const unitScale = new THREE.Vector3(1, 1, 1);
const separation = .96;

// Deployment can unfold an entire board and turn the upper ACUs face up.
// Recover the original transform in drawer coordinates, without changing
// anything in the deployment scene or the cached template.
function homeMatrix(part) {
  const { home, homeQuaternion } = part.userData;
  return new THREE.Matrix4().compose(home, new THREE.Quaternion().fromArray(homeQuaternion), unitScale);
}

export function isPairedCooling(part) {
  return part?.userData.kind === "cooling" && part.userData.plateCenters?.length === 2;
}

// LineSegments.computeLineDistances replaces a GPU buffer on every frame.
// Reuse it as the slider moves and start each dashed guide at its own origin.
export function updateGuideDistances(geometry, count) {
  const p = geometry.getAttribute("position");
  let distance = geometry.getAttribute("lineDistance");
  if (!distance) {
    distance = new THREE.BufferAttribute(new Float32Array(p.count), 1);
    geometry.setAttribute("lineDistance", distance);
  }
  for (let i = 0; i < count * 2; i += 2) {
    distance.setX(i + 1, Math.hypot(
      p.getX(i + 1) - p.getX(i), p.getY(i + 1) - p.getY(i), p.getZ(i + 1) - p.getZ(i)
    ));
  }
  distance.needsUpdate = true;
}

export function buildPlateFocus(part, focus, preferred, restore, guideMaterial) {
  const drawer = part.parent;
  const board = drawer.children.find((o) => o.userData.kind === "board");
  const toPlate = homeMatrix(part).invert().multiply(homeMatrix(board));
  const [width, thickness, depth] = part.userData.plateSize;
  const pairs = part.userData.plateCenters.map((xyz) => ({
    center: new THREE.Vector3(...xyz),
    members: [],
  }));
  for (const source of board.children.filter((o) => o.userData.variant === "a3_dual")) {
    const module = source.clone(true);
    module.traverse(restore);
    const transform = toPlate.clone().multiply(homeMatrix(source));
    transform.decompose(module.position, module.quaternion, module.scale);
    const pair = pairs.find(({center}) => Math.abs(center.x - module.position.x) < width/2);
    const sign = Math.sign(module.position.y - pair.center.y);
    const bounds = new THREE.Box3().setFromObject(module);
    const face = sign > 0 ? bounds.min.y : bounds.max.y;
    pair.members.push({ source, module, sign, face, home: module.position.clone() });
    focus.add(module);
  }
  for (const pair of pairs) {
    pair.members.sort((a,b) => b.sign - a.sign);
    const [upper, lower] = pair.members;
    pair.title = `ACU${upper.source.userData.acu} / ${lower.source.userData.acu}`;
  }

  const geometry = new THREE.BufferGeometry();
  const positions = new THREE.BufferAttribute(new Float32Array(4 * 6), 3);
  geometry.setAttribute("position", positions);
  const guides = new THREE.LineSegments(geometry, guideMaterial);
  guides.userData.ownGeo = true;
  guides.frustumCulled = false;
  focus.add(guides);

  const initial = pairs.find((p) => p.members.some((m) => m.source === preferred)) || pairs[0];
  const state = {
    pairs,
    selected: initial,
    source: initial.members.find((m) => m.source === preferred)?.source ?? initial.members[0].source,
    drawer: drawer.userData.drawer,
    onlyPlate: false,
    choose(index, source) {
      this.onlyPlate = index < 0;
      if (this.onlyPlate) return;
      const same = this.selected === pairs[index];
      this.selected = pairs[index];
      this.source = source ?? (same ? this.source : this.selected.members[0].source);
    },
    position(ratio, sampleAll = false) {
      let i = 0;
      for (const pair of pairs) {
        const active = pair === this.selected;
        const offset = active || sampleAll ? ratio * separation : 0;
        for (const {module, home, sign, face} of pair.members) {
          module.visible = sampleAll || !this.onlyPlate;
          module.position.copy(home);
          module.position.y += sign * offset;
          if (!active) continue;
          for (const side of [-1, 1]) {
            const x = pair.center.x + side * width * .24, z = pair.center.z + depth * .18;
            positions.setXYZ(i++, x, pair.center.y + sign * thickness/2, z);
            positions.setXYZ(i++, x, face + sign * offset, z);
          }
        }
      }
      positions.needsUpdate = true;
      guides.visible = !this.onlyPlate && ratio > .04;
      if (guides.visible && !sampleAll) updateGuideDistances(geometry, 4);
    },
    // Each pick is a hit on a real visible mesh. Avoid selecting the module
    // behind the radiator, or the wrong half after a camera rotation.
    pick(hit) {
      if (!hit?.object) return null;
      let node = hit.object;
      while (node && node !== focus && node.userData?.variant !== "a3_dual") node = node.parent;
      for (const [index, pair] of pairs.entries()) {
        const member = pair.members.find((m) => m.module === node);
        if (member) return { index, source: member.source };
        const matName = hit.object.material?.name;
        if (node !== focus || typeof matName !== "string" || !matName.includes("Copper")) continue;
        const p = focus.worldToLocal(hit.point.clone()).sub(pair.center);
        if (Math.abs(p.x) < width / 2 + .001 && Math.abs(p.z) < depth / 2 + .001) return {index};
      }
      return null;
    },
    annotations(ratio) {
      if (this.onlyPlate) return pairs.map(({center}, i) => ({
        anchor: focus, jump:{pair:i}, point: center.clone(), title: pairs[i].title, sub: "共用冷板", plate:true,
      }));
      const [upper, lower] = this.selected.members;
      const other = pairs.find((p) => p !== this.selected);
      const label = (member) => ({
        anchor: member.module, jump:{part:member.source}, point: new THREE.Vector3(0,.04,.35),
        title: "ACU" + member.source.userData.acu,
        sub: (member.sign > 0 ? "上层" : "下层") + " · 槽 " + member.source.userData.slot,
      });
      const compact = (pair) => ({
        anchor: pair.members[0].module, jump:{pair:pairs.indexOf(pair)}, point: new THREE.Vector3(0,.04,.35),
        title: pair.title, sub: "合拢",
      });
      if (ratio < .08) return [compact(this.selected),compact(other)];
      return [label(upper), {
        anchor: focus, point: this.selected.center.clone().add(new THREE.Vector3(0,thickness*.48,depth*.13)),
        title: "共用冷板", plate:true,
      },label(lower),compact(other)];
    },
  };
  return state;
}

// The path selector, the projected labels and the next-level picker
// reference the same physical objects, even while the trays move.
function computerLabels(ctx) {
  if(ctx.cpuBlade) {
    const processor=ctx.parts.filter(o=>o.userData.kind==="cpu");
    const pins=processor.map((o,i)=>({
      anchor:o,jump:{part:o},point:new THREE.Vector3(0,.16,0),side:i,title:"CPU"+i+" · 鲲鹏 950",
      sub:"12 条内存通道",active:ctx.activeAcu===o,
    }));
    for (const [kind,title,sub,side] of [["cooling","液冷散热器","处理器、内存与电源板",0],["fans","辅助散热","6 个 4056 风扇",1]]) {
      const anchor=ctx.parts.find(o=>o.userData.kind===kind);
      pins.push({anchor,jump:{part:anchor},
        point:kind==="cooling"?new THREE.Vector3(-1.22,.33,.25):new THREE.Vector3(.645,.20,0),title,sub,side});
    }
    return pins;
  }
  if (ctx.drill?.spec.key==="atlas-950") {
    return ctx.parts.filter(o=>o.userData.pair).map(pair=>{
      const modules=pair.children.filter(o=>o.userData.kind==="npu");
      const anchor=pair.children.find(o=>o.userData.kind==="cooler");
      const i=pair.userData.pair;
      return {
        anchor,jump:{part:pair},point:new THREE.Vector3(0,.11,.30),side:(i-1)%2,
        title:"2P 组 "+i,sub:modules.map(o=>"NPU"+o.userData.module).join(" / "),
        active:modules.includes(ctx.activeAcu),
      };
    });
  }
  return ctx.parts.filter(o=>o.userData.drawer).map(drawer=>{
    const id=drawer.userData.drawer;
    const board=drawer.children.find(o=>o.userData.kind==="board");
    const modules=board?.children.filter(o=>o.userData.kind==="npu")??[];
    const fan=drawer.children.find(o=>o.userData.kind==="fans");
    return {
      anchor:ctx.drill?fan:drawer,jump:{part:drawer},assembly:!ctx.drill,side:id==="A1"?1:0,
      point:ctx.drill?new THREE.Vector3(0,id==="K"?-.43:0,.14):new THREE.Vector3(id==="A1"?.988:-.988,1.1,.044),
      title:id+" · "+(id==="K"?"CPU":"NPU")+" 抽屉",
      sub:id==="K"?"2 块 CPU 基础板":"ACU "+modules.map(o=>o.userData.acu).join(" / "),
      active:modules.includes(ctx.activeAcu),
    };
  });
}

function moduleLabels(focus, source) {
  const {kind, variant} = focus.userData;
  if (kind === "switch") return fabricSwitchCallouts(focus);
  if (focus.userData.pair) {
    return focus.children.filter(n=>n.userData.kind).map((o,i)=>({
      anchor:o,point:new THREE.Vector3(0,.08,.33),
      jump:o.userData.kind==="npu"?{part:source.children.find(part=>part.name===o.name)}:null,
      title:o.userData.kind==="cooler"?"共用液冷板":"NPU"+o.userData.module,
      sub:o.userData.kind==="cooler"?"覆盖两颗 "+source.parent.userData.sku:"Slot ID "+o.userData.slot,
      side:i%2,
    }));
  }
  if (!["cpu","npu","gpu"].includes(kind)) return [];
  const cooler = focus.children.find((o) => o.userData.kind === "cooler");
  const ihs = focus.children.find((o) => o.userData.kind === "ihs");
  const card = variant === "300i_duo" || variant === "h100_nvl";
  const point = new THREE.Vector3(0, .04, card ? .85 : kind === "cpu" ? .25 : .45);
  const items = [{
    anchor:focus,
    point,
    title:kind === "cpu" ? "处理器" : card ? "PCIe 板卡" : "模组基板",
    ...(kind !== "cpu" ? { sub: "点击进入晶粒层", jump: { toDie: true, always: true } } : {}),
  }];
  if (ihs) items.push({anchor:ihs,point:new THREE.Vector3(0,0,variant === "300i_duo" ? .42 : .14), title:"封装盖"});
  if (cooler) items.push({
    anchor:cooler, point:new THREE.Vector3(0,.04,.14),
    title:cooler.userData.label.includes("液冷") ? "液冷板" : card ? "散热外罩" : "散热器",
  });
  return items;
}

// Project onto actual visible surfaces. A pin disappears when a higher
// layer covers the target, for instance in the top view of a closed pair.
export function createFocusLabels(ctx, follow) {
  const host = ctx.$("#local-pins");
  const svg = host.querySelector("svg");
  const ray = new THREE.Raycaster();
  const v = new THREE.Vector3();
  const meshes = [];
  const labels = [];
  let fixed = [];

  function reset() {
    host.hidden = true;
    for (const {tag,line,dot} of labels) {
      tag.remove();
      line.remove();
      dot.remove();
    }
    labels.length = 0;
    meshes.length = 0;
    fixed = [];
    if (ctx.pod) {
      meshes.push(...ctx.pod.targets);
    } else if(ctx.fabric && (ctx.level===1||ctx.level===2)) {
      fixed=fabricCallouts(ctx.parts);
      meshes.push(...ctx.pickables);
    } else if(ctx.level===2 && ctx.rootEl.dataset.pod && !ctx.isDeployOverlayActive()) {
      fixed=computerLabels(ctx);
      meshes.push(...ctx.pickables);
    } else {
      if (ctx.level !== 3 || ctx.opts.embedded || !ctx.focused) return;
      if (!ctx.plate) fixed = moduleLabels(ctx.focused,ctx.selection);
      if (!ctx.plate && !fixed.length) return;
      ctx.focused.traverseVisible((o) => { if (o.isMesh) meshes.push(o); });
    }
    const count = ctx.pod
      ? Math.max(ctx.pod.annotations(false).length, ctx.pod.annotations(true).length)
      : ctx.plate ? 4 : fixed.length;
    for (let i=0; i<count; i++) {
      const tag = document.createElement("div");
      const title = document.createElement("b");
      const sub = document.createElement("small");
      tag.append(title,sub);
      host.append(tag);
      const line = document.createElementNS(svg.namespaceURI,"path");
      const dot = document.createElementNS(svg.namespaceURI,"circle");
      dot.setAttribute("r","3");
      svg.append(line,dot);
      labels.push({tag,title,sub,line,dot});
    }
    host.hidden = false;
  }

  function project() {
    if (host.hidden) return;
    const {w,h,hud} = ctx.runtime.getStageLayoutMetrics();
    const {camera} = ctx.runtime;
    const top = hud + (ctx.plate ? 53 : 8);
    if (ctx.plate) ctx.$("#local-switch").style.top = (hud+9)+"px";
    const rows = ctx.pod ? ctx.pod.annotations(camera.position.z < 0)
      : ctx.fabric && ctx.level<=2 ? fabricCallouts(ctx.parts,camera.position.z<0,ctx.level===1)
      : ctx.plate ? ctx.plate.annotations(ctx.localSpread) : fixed;
    const gap = Math.min(48, (h-top)/3);
    const subject = ctx.pod?.root ?? (ctx.level<=2?ctx.server:ctx.focused);
    if (!subject) return;
    camera.updateMatrixWorld();
    subject.updateWorldMatrix(true,true);
    const projected = [[],[]];
    const placedCrowns = [];
    for (const [i,label] of labels.entries()) {
      const item = rows[i];
      let visible = false;
      if (item) {
        v.copy(item.point).applyMatrix4(item.anchor.matrixWorld).project(camera);
        const x = (v.x+1)*w/2, y = (1-v.y)*h/2;
        if (Math.abs(v.z)<1 && x>3 && x<w-3 && y>top && y<h-3) {
          ray.setFromCamera(v,camera);
          const hit = ray.intersectObjects(meshes, false).find(({object}) => {
            for (let o = object; o; o = o.parent) if (!o.visible) return false;
            return true;
          });
          let node = hit?.object;
          while (node && node !== item.anchor && node !== ctx.focused) {
            if (!ctx.plate && !item.assembly && node.userData.kind) break;
            node = node.parent;
          }
          visible = ctx.pod
            ? hit?.object === item.object && hit.instanceId === item.instanceId
            : node === item.anchor && (!item.plate || hit.object.material.name.includes("Copper"));
          if (item.crown) {
            const crownAction = item.jump && (ctx.drill || ctx.rootEl.dataset.pod || item.jump.always) ? item.jump : null;
            let textChanged = false;
            if (Boolean(crownAction) !== Boolean(label.jump)) {
              const tag = document.createElement(crownAction ? "button" : "div");
              if (crownAction) {
                tag.type = "button";
                tag.onclick = () => follow(label.jump);
              }
              tag.append(label.title, label.sub);
              label.tag.replaceWith(tag);
              label.tag = tag;
              textChanged = true;
            }
            label.jump = crownAction;
            const nextClass = "local-pin pod-crown " + item.crown;
            if (label.tag.className !== nextClass) {
              label.tag.className = nextClass;
              textChanged = true;
            }
            if (label.title.textContent !== item.title) {
              label.title.textContent = item.title;
              textChanged = true;
            }
            if (label.sub.textContent !== item.sub) {
              label.sub.textContent = item.sub;
              textChanged = true;
            }
            if (textChanged || !label.crownHalf) {
              const wasHidden = label.tag.hidden;
              if (wasHidden) label.tag.hidden = false;
              label.crownHalf = Math.max(56, (label.tag.offsetWidth || 124) / 2);
              if (wasHidden) label.tag.hidden = true;
            }
            const padX = label.crownHalf + 10;
            const tx = Math.min(Math.max(padX, w - padX), Math.max(padX, x));
            const overlaps = placedCrowns.some(c => Math.abs(tx - c.x) <= c.half + label.crownHalf + 10);
            visible = !overlaps && y > top + 46 && (!item.roof || camera.position.z > 0);
            if (visible) {
              placedCrowns.push({ x: tx, half: label.crownHalf });
              let ty = Math.max(top + 16, y - 79);
              if (item.roof) {
                v.copy(item.point).setY(item.roof).applyMatrix4(item.anchor.matrixWorld).project(camera);
                ty = Math.max(top + 26, (1 - v.y) * h / 2 - 72);
              }
              label.tag.style.left = tx + "px";
              label.tag.style.top = ty + "px";
              label.line.setAttribute("d", `M${x},${y} L${tx},${ty}`);
              label.dot.setAttribute("cx", x);
              label.dot.setAttribute("cy", y);
            }
          } else if (visible) {
            const side = item.side ?? (ctx.plate || ctx.pod || ctx.fabric ? Number(x>w/2) : i%2);
            projected[side].push({label,item,x,y});
          }
        }
      }
      label.tag.hidden = !visible;
      label.line.style.display = label.dot.style.display = visible ? "" : "none";
    }

    for (const [side,entries] of projected.entries()) {
      entries.sort((a,b)=>a.y-b.y);
      let next = top+gap/2;
      for (const [i,{label,item,x,y}] of entries.entries()) {
        // A label can change when the rack is rotated. Only real
        // destinations are buttons, and they follow the same selection
        // code as a click on the corresponding mesh.
        const action = item.jump && (ctx.drill || ctx.rootEl.dataset.pod || item.jump.always) ? item.jump : null;
        if (Boolean(action)!==Boolean(label.jump)) {
          const tag=document.createElement(action?"button":"div");
          if(action){
            tag.type="button";
            tag.onclick=()=>follow(label.jump);
          }
          tag.append(label.title,label.sub);
          label.tag.replaceWith(tag);
          label.tag=tag;
        }
        label.jump=action;
        const {tag,title,sub,line,dot} = label;
        const inset = ctx.pod?.selected ? Math.max(8,(w-814)/2) : 8;
        const edge = side ? w-inset : inset;
        // Keep the labels off the chip edges. Ease out the lift near the
        // horizontal centre, where a rotating package clears both text columns.
        const lift = (h-top)*.22;
        const desiredY = item.anchor.userData.switchPin
          ? y + THREE.MathUtils.clamp(x-w/2,-lift,lift) : y;
        const ty = Math.max(next,Math.min(h-gap*(entries.length-i-.5),desiredY));
        next = ty+gap;
        if (title.textContent!==item.title) title.textContent=item.title;
        if (sub.textContent!==(item.sub||"")) sub.textContent=item.sub||"";
        tag.className = "local-pin" + (item.plate || item.active ? " is-plate" : "") + (side ? " at-right" : "");
        if (ctx.pod?.selected) {
          tag.style.left = side ? "auto" : inset+"px";
          tag.style.right = side ? inset+"px" : "auto";
        }
        tag.style.top = ty+"px";
        line.setAttribute("d",`M${x},${y} L${edge},${ty}`);
        dot.setAttribute("cx",x);
        dot.setAttribute("cy",y);
        dot.setAttribute("class",item.plate ? "is-plate" : "");
      }
    }
  }

  return {reset, project};
}
