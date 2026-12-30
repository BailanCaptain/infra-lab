"""Shared sheet metal, air intakes and I/O. Y up, +Z front. 1 unit = 100 mm."""
from __future__ import annotations

import numpy as np

from glb_core import (
    M_BRASS, M_CHAMPAGNE, M_CHARCOAL, M_CREAM, M_IVORY, M_MOSS, M_PCB,
    M_RECESS, M_SAGE, M_SILVER, M_VERMILION, NodeBuilder,
)

U = 0.4445
POST_X = 2.3256
SLOT_BASE = 0.55
MOUNT_Z = 4.44
WIDTH = 4.47
# Mechanical interfaces shared between the GB200 tray and its 48U rack.
GB_DEPTH = 8.84
GB_COUPLER_X = 2.04
GB_PORT_Y = .216
FRONT_HANDLE = .103
PSU_HANDLE = .136


def part(parent, kind, title, description, position, travel=(0, 0, 0), *, name=None, **extra):
    """Offsets are in local XYZ, so nested assemblies stay with their parent."""
    return parent.child(name or f"{parent.name}_{kind}", translation=position, extras={
        "kind": kind, "label": title, "description": description,
        "travel": travel, "source": parent.extras["source"], **extra,
    })


def chassis(name, title, source, platform, units, height, depth, *, illustrative=False, cutaway=False,
            handle_depth=FRONT_HANDLE, **counts):
    """Enclosure without a solid front or back. The field replaceable parts form both faces."""
    assert height <= units * U
    accent = M_CHAMPAGNE if platform == "nvidia" else M_VERMILION
    root = NodeBuilder(name, extras={
        "label": title, "source": source, "platform": platform,
        "scope": "illustrative carrier" if illustrative else "teaching model / service layout",
        "rackUnits": units, "height": height, "depth": depth, **counts,
    })
    half = depth / 2
    thin = units == 1
    floor = .016 if thin else .039
    roof = .027 if thin else .047
    root.add_chamfer_box(M_CHARCOAL, 0, floor / 2, 0, WIDTH - .10, floor, depth - .035, .006)
    # Stacked drawers need a side cutaway to show both levels as they separate.
    wall = part(root, "lid", "侧面剖切", "展开时隐去侧板，露出抽屉。", (0, 0, 0), name=f"{name}_sides") if cutaway else root
    for sign in (-1, 1):
        x = sign * (WIDTH / 2 - .024)
        wall.add_chamfer_box(M_SAGE, x, (height - roof) / 2, 0, .048, height - roof, depth, .007)
        wall.add_chamfer_box(M_SILVER, sign * 2.254, height * .45, -.24, .038, min(.19, height * .26), depth * .71, .006)
        wall.add_box(M_CHARCOAL, sign * 2.28, height * .45, .86, .014, .062, .35)
        # 19" flanges meet the front posts, centred on actual EIA holes.
        root.add_chamfer_box(M_SILVER, sign * POST_X, height / 2, half - .03, .17, height - .016, .06, .006)
        holes = [0] if thin else [0, units - 1]
        if units >= 8:
            holes = [0, 3, units - 1] if units == 8 else [0, 3, 6, 9]
        for hole in holes:
            y = (hole + .5) * U - (units * U - height) / 2
            root.add_cylinder(M_CHARCOAL, sign * POST_X, y, half + .018, .036, .036, .036, axis="z", segs=10)
            root.add_cylinder(M_SILVER, sign * POST_X, y, half + .044, .022, .022, .016, axis="z", segs=8)
        if not thin:
            root.add_chamfer_box(M_CHARCOAL, sign * 2.39, height / 2, half + (handle_depth - .007)/2,
                                 .036, height * .36, handle_depth + .007, .006)
        root.add_box(accent, sign * POST_X, height - .066, half + .007, .108, .022, .014)

    lid = part(root, "lid", "机箱上盖", "在展开内部视图中移除。", (0, height - roof, 0))
    lid.add_chamfer_box(M_SAGE, 0, (roof - .014) / 2, 0, WIDTH, roof - .014, depth, .006)
    for z in (-.34 * depth, .28 * depth):
        lid.add_box(M_SILVER, 0, roof - .009, z, WIDTH - .38, .010, .042)
    lid.add_box(M_RECESS, 0, roof - .011, .1 * depth, .64, .006, .22)
    lid.add_chamfer_box(M_SILVER, 0, roof - .004, .1 * depth, .50, .008, .105, .004)
    lid.add_text(M_CREAM, title, 0, roof - .014, .36 * depth, height=.11)
    lid.add_box(accent, 0, roof - .009, .40 * depth, .28, .010, .034)
    return root


def grille(node, x, y, z, width, height, *, front=False, pitch=.105, frame=M_SILVER):
    """Perforated filler panel between bays. z is the outer surface."""
    sign = 1 if front else -1
    node.add_chamfer_box(frame, x, y, z - sign * .018, width, height, .036, .004)
    nx, ny = max(1, int(width / pitch)), max(1, int(height / pitch))
    vents = [[x + ((i + .5) / nx - .5) * width, y + ((j + .5) / ny - .5) * height,
              z + sign * .005] for i in range(nx) for j in range(ny)]
    node.add_boxes_grid(M_RECESS, np.array(vents, dtype=np.float32), .61 * width / nx, .56 * height / ny, .010)


def console(node, x, y, z, *, front=False, jacks=2):
    """USB pair, video connector and management jacks."""
    sign = 1 if front else -1
    for dx, width in [(-.255, .13), (-.095, .13), (.116, .196)] + [
        (.37 + j * .17, .14) for j in range(jacks)
    ]:
        node.add_box(M_SILVER, x + dx, y, z - sign * .105, width + .02, .129, .21)
        node.add_box(M_RECESS, x + dx, y, z + sign * .006, width, .087, .012)
        if dx < .2:
            node.add_box(M_PCB if dx < 0 else M_BRASS, x + dx, y, z + sign * .017, width * .76, .022, .01)
        else:
            node.add_box(M_MOSS, x + dx + .05, y + .055, z + sign * .006, .02, .012, .012)


def fan_wall(parent, label, position, rows, size, depth, travel, *, rear=False, intake=True, dgx=False):
    """Rows specify y and actual x centres. The A2 upper tier has three bays, the lower five."""
    fans = part(parent, "fans", label, f"共 {sum(len(xs) for _, xs in rows)} 个风扇模组。扇叶与格栅为简化绘制。",
                position, travel, exterior=intake)
    side = -1 if rear else 1
    for y, xs in rows:
        for x in xs:
            fans.add_fan_rotor(x, y, -side * (depth / 2 + .025), size, depth, blades=7, latch_mat=None)
            # Stamped open guards leave the impellers visible. The gold DGX
            # handle divides a single field-replaceable module into two halves.
            if intake:
                count = 9 if dgx else 7
                guards = [[x, y + offset, side * .008] for offset in np.linspace(-.38 * size, .38 * size, count)]
                fans.add_boxes_grid(M_CHARCOAL, np.array(guards, np.float32), size * .91, .016, .016)
                guards = [[x + offset, y, side * .024] for offset in np.linspace(-.38 * size, .38 * size, 7)]
                fans.add_boxes_grid(M_CHARCOAL, np.array(guards, np.float32), .014, size * .92, .016)
                if dgx:
                    fans.add_chamfer_box(M_CHAMPAGNE, x, y, .049, .065, size * .79, .034, .006)
                    fans.add_box(M_MOSS, x - size * .28, y + size * .44, .013, .036, .022, .026)
                else:
                    fans.add_chamfer_box(M_SILVER, x, y + size * .42, side * .046, .245, .065, .028, .005)
                    fans.add_box(M_VERMILION, x, y + size * .42, side * .067, .18, .028, .014)
            else:
                fans.add_box(M_VERMILION, x, y + size * .45, .003, size * .37, .026, .028)
            for dy in (-1, 1):
                fans.add_box(M_SILVER, x, y + dy * (size / 2 + .007), -side * depth / 2, size, .014, depth * .82)
    return fans


def drives(parent, title, desc, position, rows, width, height, depth, travel, accent=M_VERMILION):
    """A drive is a recessed tray, perforated front, pull, latch and one status lamp."""
    bank = part(parent, "drives", title, desc, position, travel)
    upright = height > width
    for y, xs in rows:
        for x in xs:
            bank.add_chamfer_box(M_SILVER, x, y, -depth / 2, width, height, depth, .005)
            bank.add_box(M_CHARCOAL, x, y, .012, width - .012, height - .012, .024)
            if upright:
                bank.add_box(M_RECESS, x, y, .032, width * .52, height * .62, .016)
                bank.add_box(M_SILVER, x - .28 * width, y, .048, .022, height * .78, .026)
                bank.add_box(accent, x, y - .39 * height, .038, width * .51, .036, .028)
                lamp_x, lamp_y = x, y + .39 * height
                holes = [[x + .08 * width, y + d, .046] for d in np.linspace(-height * .25, height * .25, 5)]
                bank.add_boxes_grid(M_CHARCOAL, np.array(holes, np.float32), width * .25, height * .05, .012)
            else:
                bank.add_box(M_RECESS, x - .092 * width, y, .032, width * .68, height * .64, .016)
                bank.add_chamfer_box(M_SILVER, x - .092 * width, y - .155 * height, .051, width * .65, height * .18, .022, .003)
                bank.add_box(accent, x + width * .35, y, .04, width * .098, height * .65, .032)
                lamp_x, lamp_y = x + width * .444, y + height * .18
                holes = [[x + offset, y + .14 * height, .046] for offset in np.linspace(-.36 * width, .18 * width, 7)]
                bank.add_boxes_grid(M_CHARCOAL, np.array(holes, np.float32), .046, height * .18, .012)
            bank.add_box(M_MOSS, lamp_x, lamp_y, .030, .018, .014, .012)
    return bank


def power(parent, x, y, z, count, width, height, depth, travel, *, dual=False, label=None,
          handle_depth=PSU_HANDLE):
    """Rear bay. Store actual inlet coordinates for both rack and deployment views."""
    title = label or f"热插拔电源 ×{count}"
    psu = part(parent, "psu", title, f"背面有 {count} 个电源模组，" +
               ("各带 A、B 两个输入口。" if dual else "每个模组有独立的输入口和把手。"),
               (x, y, z), travel, inlets=[])
    pitch = width / count
    for i in range(count):
        px = (i - (count - 1) / 2) * pitch
        psu.add_chamfer_box(M_SILVER, px, 0, depth / 2, pitch * .958, height, depth, .009)
        psu.add_box(M_CHARCOAL, px, 0, -.010, pitch * .9, height * .9, .020)
        sy = height * .096 if dual or height < .50 else height * .22
        for off in ((-.23, .23) if dual else (0,)):
            sx = px + off * pitch
            sw = min(.256, pitch * (.39 if dual else .61))
            sh = min(.18, height * .49)
            psu.add_chamfer_box(M_RECESS, sx, sy, -.031, sw, sh, .022, .004)
            for dx in (-.26, 0, .26):
                psu.add_box(M_BRASS, sx + dx * sw, sy + (.02 if dx == 0 else -.01), -.050, .015, .033, .016)
            psu.extras["inlets"].append([sx, sy, -.058])
        hy = -height * .30
        grip = handle_depth - .032
        for sign in (-1, 1):
            psu.add_box(M_CHARCOAL, px + sign * .27 * pitch, hy, -(grip+.020)/2, .024, .031, grip-.020)
        psu.add_chamfer_box(M_SILVER, px, hy, -grip-.016, .54 * pitch + .025, .034, .032, .005)
        psu.add_box(M_VERMILION, px + .37 * pitch, hy, -.042, .036, .05, .044)
        psu.add_box(M_MOSS, px + .38 * pitch, height * .35, -.028, .028, .022, .016)
        if height > .5:
            vent = [[px + dx, -.065 + dy, -.026] for dx in (-.095, -.03, .035, .10) for dy in (-.038, .02)]
            psu.add_boxes_grid(M_RECESS, np.array(vent, np.float32), .042, .037, .012)
    return psu


def pcb(node, width, depth):
    """Carrier perimeter, ground edge and mounting holes."""
    node.add_chamfer_box(M_PCB, 0, .023, 0, width, .046, depth, .009)
    for sign in (-1, 1):
        node.add_box(M_BRASS, 0, .050, sign * (depth / 2 - .04), width - .25, .008, .02)
        for x in [-width / 2 + .075, width / 2 - .075]:
            node.add_cylinder(M_BRASS, x, .057, sign * (depth / 2 - .09), .029, .029, .022, segs=10)


def m2(parent, position, count):
    disk = part(parent, "boot", f"M.2 启动盘 ×{count}", "系统盘与前置数据盘分开。", position, (0, .38, 0))
    # Only the 2280 drives lift out. The sockets and screw posts remain
    # on their carrier, 2.6 mm below the bottom face of each drive.
    px, py, pz = position
    for i in range(count):
        x = (i - (count - 1) * .5) * .265
        parent.add_box(M_CHARCOAL, px + x, py + .005, pz - .431, .235, .062, .062)
        parent.add_cylinder(M_BRASS, px + x, py - .013, pz + .345, .027, .027, .026, segs=10)
        disk.add_box(M_PCB, x, .012, 0, .22, .024, .8)
        for z in (-.236, -.026, .184):
            disk.add_box(M_CHARCOAL, x, .046, z, .16, .044, .18)
        disk.add_cylinder(M_BRASS, x, .035, .345, .029, .029, .022, segs=10)
    return disk
