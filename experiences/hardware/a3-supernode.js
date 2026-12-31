import * as THREE from "three";
import { instanceShells, mountPosition, populateRack, pruneShell, removeInstances } from "./assembly-layout.js";
import { addInstancedBoxes, buildRackAccessories, disposeGroup, rackFillers } from "./level-builders.js";
import { buildBank, faceDepth, lingQuFace } from "./cabinet-bank.js";
import { A3_EXAMPLE, cabinetRow, slotCenter } from "./superpod-catalog.js";
import { buildSuperpod } from "./superpod.js";

function mountedSpec(rack) {
  const {pitch, slotBase, mountZ} = rack.userData;
  return {...A3_EXAMPLE, pitch:pitch*100, slotBase:slotBase*100, mountZ:mountZ*100};
}

// Atlas 800I A3 WP 07, figs. 2-1 and 5-2. Cabinet positions are illustrative.
// The example shares a physical 42U row across all seven logical planes.
export const A3_FABRIC = { servers: 48, modules: 8, planes: 7, devicesPerPlane: 8, ports: 48 };

export function a3FabricLayout(server, rack) {
  const network = server.children.find(o=>o.userData.kind==="network");
  const face = (p) => new THREE.Vector3(...p).add(network.position);
  const fabric = network.userData.fabricPorts.map(face);
  const roce = network.userData.ports.map(face);
  const {servers,planes,devicesPerPlane} = A3_FABRIC;
  const {height,depth} = server.userData;
  const spec = mountedSpec(rack);
  const row = cabinetRow(spec);
  const cabinets = row.filter(r => r.type === "compute");
  const interconnect = row.filter(r => r.type === "fabric");
  const serverSlots = spec.compute.filter(s => s.part === "server");
  const busSlots = spec.fabric.filter(s => s.part === "lingqu");
  // The GLB uses decimetres. Keep the mount plane and true port positions.
  const front = faceDepth(spec) / 100;
  const nodes = Array.from({length:servers},(_,i)=>{
    const cabinet = cabinets[Math.floor(i / serverSlots.length)];
    const at = mountPosition(rack, server, i % serverSlots.length);
    at.x += cabinet.x / 100;
    return at;
  });
  // Two switches per plane per cabinet. The switch index is a logical ID,
  // never the x coordinate of a fictitious "plane rack".
  const switches = Array.from({length:planes*devicesPerPlane},(_,i)=>{
    const cabinet = interconnect[Math.floor((i % devicesPerPlane) / 2)];
    const slot = busSlots[Math.floor(i / devicesPerPlane) * 2 + i % 2];
    return new THREE.Vector3(cabinet.x / 100, slotCenter(spec,slot) / 100, front - 3);
  });
  const ports = lingQuFace();
  const sockets = ports.sockets.map(([x,y]) => new THREE.Vector3(x/100,y/100,3.04));
  const switchRear = {
    fans:ports.fans.map(x=>new THREE.Vector3(x/100,0,-3.15)),
    power:ports.power.map(y=>new THREE.Vector3(-1.875,y/100,-3.08)),
    management:new THREE.Vector3(1.875,0,-3.08),
  };

  function links(node,plane) {
    return Array.from({length:devicesPerPlane},(_,i)=>{
      const index = plane*devicesPerPlane+i;
      return {
        // A one-to-one example, not a field cabling schedule. Never take
        // these endpoints from the separate parameter-network port array.
        start: nodes[node].clone().add(fabric[index]),
        end: switches[index].clone().add(sockets[node]),
      };
    });
  }
  return {spec,row,height,depth,nodes,switches,sockets,switchRear,fabric,roce,links};
}

// The upper switches belong only in compute racks. Omit doors across the
// row to expose the very same ports that are picked in the single server.
export function populateA3Row(rack, server, layout) {
  const root = new THREE.Group();
  const { row, nodes } = layout;
  const frames = rack.clone(true);
  const tor = new THREE.Group();
  for (const child of [...frames.children]) {
    if (child.userData.kind === "door") frames.remove(child);
    if (child.userData.kind === "tor") tor.add(child);
  }
  const origin = r => new THREE.Vector3(r.x / 100, 0, 0);
  const cabinets = instanceShells(frames, row.map(origin));
  const switches = instanceShells(tor, row.filter(r => r.type === "compute").map(origin));
  const servers = instanceShells(pruneShell(server.clone(true)), nodes);
  cabinets.name = "42U cabinets";
  servers.name = "10U servers";
  root.add(cabinets, switches, servers);
  return root;
}

export function buildA3Supernode(server, rack, resources, previous) {
  const layout = a3FabricLayout(server, rack);
  const {spec,height,depth,nodes,switches} = layout;
  const root = new THREE.Group();
  root.name = "Atlas_800I_A3_384";
  root.scale.setScalar(.2);
  const bank = buildBank(spec, resources);
  bank.root.scale.setScalar(.01);
  const rowGroup = populateA3Row(rack,server,layout);
  root.add(rowGroup, bank.root);
  const a3CabinetMeshes = (rowGroup.getObjectByName("42U cabinets")?.children ?? []).filter(o => o.isMesh);
  const rowSlotBase = rack.userData.slotBase ?? 0.55;
  const rowSlotTop = rowSlotBase + (rack.userData.units ?? 42) * (rack.userData.pitch ?? 0.4445);
  const fillers = rackFillers(rack, server, spec.compute.length);
  const blanks = layout.row.filter(r => r.type === "compute").flatMap(r =>
    fillers.map(([x,...rest]) => [r.x / 100 + x, ...rest]));
  addInstancedBoxes(root, resources.rackMats.dark, blanks, resources.unitBox);
  const {unitBox,deployPortGeo,deployMats} = resources;
  const {weight,fabricArc,fabricPort} = deployMats;
  const front = depth/2;
  const pickMat = new THREE.MeshBasicMaterial({colorWrite:false,depthWrite:false});
  const nodeMesh = addInstancedBoxes(root,pickMat,
    nodes.map(p=>[p.x,p.y+height/2,p.z,4.79,height,depth+.2]),unitBox);
  const switchMesh = addInstancedBoxes(root,pickMat,
    switches.map(p=>[p.x,p.y,p.z,4.42,.881,6]),unitBox);
  // Gap-free 3U plane bands eliminate 2px switch dead zones while keeping
  // servers & switches at top picking priority; compute-cabinet frames act
  // solely as fallback targets when no server or switch is hit.
  const switchPickMesh = addInstancedBoxes(root,pickMat,
    switches.map(p=>[p.x,p.y+.22,p.z,4.82,1.32,6.3]),unitBox);
  const cabinetPickMesh = addInstancedBoxes(root,pickMat,
    layout.row.map(r=>[r.x/100,10,0,spec.width/100,20,spec.depth/100]),unitBox);
  nodeMesh.userData.ownMat=true;
  const highlights = new THREE.Group();
  root.add(highlights);
  const serial = n => String(n + 1).padStart(2, "0");
  const state = {
    key:A3_EXAMPLE.key,
    root,
    targets:[nodeMesh,switchMesh],
    pickTargets:[nodeMesh,switchPickMesh],
    fallbackPickTargets:[cabinetPickMesh],
    opaqueTargets:a3CabinetMeshes,
    allowFallbackBehindOpaque:true,
    pickOpaquePoint(worldPoint){
      if (!worldPoint) return null;
      const lp = root.worldToLocal(worldPoint.clone());
      let minDx = Infinity;
      for (const r of layout.row) {
        const dx = Math.abs(lp.x - r.x / 100);
        if (dx < minDx) minDx = dx;
      }
      if (minDx >= 2.68 || lp.y <= rowSlotBase || lp.y >= rowSlotTop) return { blocked: true };
      return null;
    },
    node:previous?.node ?? 19,
    plane:previous?.plane ?? 3,
    pick(hit){
      if (hit?.object===nodeMesh) {
        const p=nodes[hit.instanceId];
        return {
          node:hit.instanceId,
          hoverText:"计算柜 "+serial(Math.floor(hit.instanceId/3))+" · 服务器 "+(hit.instanceId+1)+
            (hit.instanceId===this.node?" · 单击进入整机拆解 →":" · 单击查看光纤连线（再点进整机）"),
          hoverBox:{anchor:root,center:[p.x,p.y+height/2,p.z],size:[4.9,height+.14,depth+.28]},
        };
      }
      if (hit?.object===switchPickMesh || hit?.object===switchMesh) {
        const pl=Math.floor(hit.instanceId/A3_FABRIC.devicesPerPlane);
        const p=switches[hit.instanceId];
        const index=Math.floor((hit.instanceId%A3_FABRIC.devicesPerPlane)/2);
        return {
          plane:pl, rack:{type:"fabric",index}, device:pl*2+hit.instanceId%2,
          hoverText:"总线设备柜 "+serial(index)+" · 平面 "+(pl+1)+" · 单击进入单柜 →",
          hoverBox:{anchor:root,center:[p.x,p.y,p.z],size:[4.86,1.26,6.25]},
        };
      }
      if (hit?.object===cabinetPickMesh) {
        const r=layout.row[hit.instanceId];
        if (r) {
          return {
            rack:r, cabinetIndex:r.index,
            hoverText:(r.type==="fabric"?spec.fabricName:"计算柜")+" "+serial(r.index)+" · 单击放大查看 42U 单柜 →",
            hoverBox:{anchor:root,center:[r.x/100,10,0],size:[spec.width/100+.14,20.14,spec.depth/100+.14]},
          };
        }
      }
      return null;
    },
    annotations(){
      const which=this.plane*A3_FABRIC.devicesPerPlane+(this.node<24?6:0);
      return [
        {
          anchor:root, point:switches[which].clone().add(new THREE.Vector3(0,0,3)), object:switchMesh, instanceId:which,
          title:"互联平面 "+(this.plane+1), sub:"跨 4 柜 · 8 台设备", crown:"fabric", roof:20,
        },
        {
          anchor:root, point:nodes[this.node].clone().add(new THREE.Vector3(0,height/2,front)),
          object:nodeMesh, instanceId:this.node, jump:{extractServer:true},
          title:"服务器 "+(this.node+1), sub:"8 个 NPU 模组 · 点击拆解", crown:"compute", roof:20,
        },
      ];
    },
    select(node,plane){
      this.node=node;
      this.plane=plane;
      disposeGroup(highlights);
      const n=nodes[node];
      const frames=[];
      const outline=(x,y,z,w,h)=>{
        for(const side of [-1,1]){
          frames.push([x+side*w/2,y,z,.068,h+.068,.052]);
          frames.push([x,y+side*h/2,z,w,.068,.052]);
        }
      };
      outline(n.x,n.y+height/2,n.z+front+.12,4.78,height);
      for(const sw of switches.slice(plane*8,plane*8+8))outline(sw.x,sw.y,sw.z+3.08,4.56,.90);
      addInstancedBoxes(highlights,weight,frames,unitBox);
      const sign=node<24?1:-1;
      const portPositions=[];
      for(const [i,{start,end}] of layout.links(node,plane).entries()){
        const lane=i-3.5;
        const z=n.z+front+1.15+i*.09;
        const y=n.y+height+.18+i*.30;
        const nearX=n.x+sign*(2.53+lane*.075);
        const farX=switches[plane*8+i].x-sign*(2.42+i%2*.17);
        const curve = new THREE.CatmullRomCurve3([
          start, start.clone().add(new THREE.Vector3(0,0,.6)),
          new THREE.Vector3(nearX,start.y,z), new THREE.Vector3(nearX,y,z),
          new THREE.Vector3(farX,y,z), new THREE.Vector3(farX,end.y,z),
          end.clone().add(new THREE.Vector3(0,0,.6)), end,
        ]);
        const wire=new THREE.Mesh(new THREE.TubeGeometry(curve,64,.036,8,false),fabricArc);
        wire.userData.ownGeo=true;
        highlights.add(wire);
        portPositions.push(start,end);
      }
      if(portPositions.length){
        const portDots=new THREE.InstancedMesh(deployPortGeo,fabricPort,portPositions.length);
        const m=new THREE.Matrix4();
        const s=new THREE.Vector3(2.35,2.35,2.35);
        const q=new THREE.Quaternion();
        portPositions.forEach((pt,idx)=>{
          m.compose(pt,q,s);
          portDots.setMatrixAt(idx,m);
        });
        portDots.instanceMatrix.needsUpdate=true;
        highlights.add(portDots);
      }
    },
  };
  state.select(state.node,state.plane);
  return state;
}

// Exactly the same 42U assembly as the independent hardware viewer,
// with the front door removed for service and a pick target at each tray.
export function buildA3Cabinet(server, rack, resources, previous, selected) {
  if (selected.type === "fabric") {
    const shell = rack.clone(true);
    shell.remove(...shell.children.filter(o=>["door","tor"].includes(o.userData.kind)));
    shell.scale.setScalar(100);
    const pod = buildSuperpod(mountedSpec(rack),resources,selected);
    pod.root.add(shell);
    shell.traverse(o=>{ if(o.isMesh) pod.opaqueTargets.push(o); });
    pod.node=previous?.node??19;
    pod.plane=previous?.plane??3;
    return pod;
  }
  const count = A3_EXAMPLE.compute.length;
  const { height, depth } = server.userData;
  const { group, positions } = populateRack(rack,server,count);
  const root = new THREE.Group();
  root.name = "800I-42U-"+selected.index;
  root.scale.setScalar(.8);
  const shell = rack.clone(true);
  shell.remove(shell.children.find(o => o.userData.kind === "door"));
  const accessories=buildRackAccessories(rack,server,positions,resources);
  root.add(shell,group,accessories);
  const pick = addInstancedBoxes(root,new THREE.MeshBasicMaterial({colorWrite:false,depthWrite:false}),
    positions.map(p=>[p.x,p.y+height/2,p.z,4.79,height,depth+.2]), resources.unitBox);
  pick.userData.ownMat = true;
  const first = selected.index*count;
  const marker = new THREE.Group();
  root.add(marker);
  const shellMeshes = [];
  shell.traverse(o => { if (o.isMesh) shellMeshes.push(o); });
  const slotBase = rack.userData.slotBase ?? 0.55;
  const slotTop = slotBase + (rack.userData.units ?? 42) * (rack.userData.pitch ?? 0.4445);
  const state = {
    key:A3_EXAMPLE.key, root, selected, targets:[pick], plane:previous.plane,
    opaqueTargets: shellMeshes,
    pickOpaquePoint(worldPoint) {
      if (!worldPoint) return null;
      const lp = shell.worldToLocal(worldPoint.clone());
      if (Math.abs(lp.x) >= 2.68 || lp.y <= slotBase || lp.y >= slotTop) return { blocked: true };
      return null;
    },
    unmount(index) {
      for(const mesh of group.children) removeInstances(mesh,index,1);
      // The removed tray's data and power leads must be disconnected.
      for(const o of accessories.children) if(o.userData.rackDevice===index)o.visible=false;
      marker.visible=false;
      return {origin:positions[index].clone(),scale:root.scale.x};
    },
    devices:positions.map((_,i)=>({label:"服务器 "+(first+i+1), slots:[A3_EXAMPLE.compute[i]]})),
    selectDevice(index) {
      this.device = this.devices[index];
      this.node = first+index;
      const p = positions[index];
      const z = rack.userData.mountZ+.14;
      const edges=[];
      for (const sign of [-1,1]) {
        edges.push([sign*2.395,p.y+height/2,z,.048,height,.032]);
        edges.push([0,p.y+(sign+1)*height/2,z,4.82,.044,.032]);
      }
      disposeGroup(marker);
      addInstancedBoxes(marker,resources.deployMats.weight,edges,resources.unitBox);
    },
    pick(hit) {
      if (!hit) return null;
      const device = hit.instanceId;
      const p = positions[device];
      return {
        device,
        extract: true,
        hoverText: this.devices[device].label + " · 单击抽出整机拆解 →",
        hoverBox: p ? { anchor: root, center: [p.x, p.y + height / 2, p.z], size: [4.88, height + .08, depth + .24] } : null,
      };
    },
    annotations(rear) {
      return positions.map((p,i)=>({
        anchor:root, object:pick, instanceId:i,
        point:p.clone().add(new THREE.Vector3(0,height/2,(rear?-1:1)*(depth/2+.1))),
        jump:{device:i}, title:this.devices[i].label, sub:(i*10+1)+"–"+(i*10+10)+" U"+(this.node===first+i?" · 已选":""),
        side:i%2,
      }));
    },
  };
  state.selectDevice(previous.node % count);
  return state;
}
