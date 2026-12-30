"""Reusable processor boards and accelerator packages. One scene unit is 100 mm."""

from __future__ import annotations

from typing import Sequence
import numpy as np

from glb_core import (
    M_BRASS,
    M_CHAMPAGNE,
    M_CHARCOAL,
    M_COOLANT,
    M_COPPER,
    M_CREAM,
    M_IVORY,
    M_MOSS,
    M_PCB,
    M_RECESS,
    M_SAGE,
    M_SILICON,
    M_SILVER,
    M_SUBSTRATE,
    M_VERMILION,
    NodeBuilder,
)


def build_dimm_stick(
    mem_bank: NodeBuilder,
    tx: float,
    ty: float,
    tz: float,
    ddr5: bool = False,
    populated: bool = True,
) -> None:
    """Appends one detailed RDIMM slot + stick into the shared host memory-bank node (batches all 32 DIMMs into 6 primitives)."""
    # Slot base + central key bridge
    mem_bank.add_box(M_CHARCOAL, tx, ty + 0.020, tz, 0.048, 0.040, 0.88)
    # Dual ejector latches at Z ends (0.007 wider per side than slot so zero ±X coplanarity)
    for sz in (-0.438, 0.438):
        mem_bank.add_chamfer_box(M_IVORY, tx, ty + 0.072, tz + sz, 0.062, 0.112, 0.042, bevel=0.006)
        mem_bank.add_box(M_IVORY, tx, ty + 0.136, tz + sz + (0.014 if sz > 0 else -0.014), 0.062, 0.016, 0.032)
    if not populated:
        return
    # Gold contact strip
    mem_bank.add_box(M_BRASS, tx, ty + 0.046, tz, 0.032, 0.012, 0.78)
    # Module PCB
    mem_bank.add_box(M_PCB, tx, ty + 0.180, tz, 0.020, 0.256, 0.80)
    # Central RCD + PMIC chips (cleanly proud of PCB ±0.010 faces by 0.008)
    mem_bank.add_box(M_SILICON, tx, ty + 0.182, tz, 0.036, 0.076, 0.070)
    if ddr5:
        mem_bank.add_box(M_COPPER, tx, ty + 0.256, tz, 0.036, 0.032, 0.058)
    # 8 DRAM packages on both faces (4 below center, 4 above center)
    ic_centers = [[tx, ty + 0.182, tz + z_off] for z_off in (-0.31, -0.225, -0.14, -0.068, 0.068, 0.14, 0.225, 0.31)]
    mem_bank.add_boxes_grid(M_RECESS, np.asarray(ic_centers, dtype=np.float32), 0.035, 0.135, 0.056)
    # Top subtle metallic trim line on DDR5 (seated cleanly above PCB top 0.308)
    if ddr5:
        mem_bank.add_box(M_SILVER, tx, ty + 0.314, tz, 0.020, 0.012, 0.79)


def build_cpu_socket(
    host: NodeBuilder,
    prefix: str,
    idx_1based: int,
    tx: float,
    ty: float,
    tz: float,
    chip_tag: str,
    desc: str,
    source: str,
    cooler_h: float = 0.30,
) -> NodeBuilder:
    """Builds a detailed server CPU socket (ILM frame, substrate, IHS, heatpipe finned cooler)."""
    c = host.child(
        f"{prefix}_cpu{idx_1based - 1}",
        translation=[tx, ty, tz],
        extras={
            "kind": "cpu",
            "label": f"CPU {idx_1based}",
            "travel": [0, 0.35, 0],
            "description": desc,
            "source": source,
        },
    )
    # Socket bolster plate & retention frame (cleanly stacked Y intervals, clear of VRM chokes)
    c.add_chamfer_box(M_CHARCOAL, 0.0, 0.028, 0.0, 0.70, 0.056, 0.70, bevel=0.012)
    c.add_chamfer_box(M_SILVER, 0.0, 0.068, 0.0, 0.64, 0.024, 0.66, bevel=0.010)
    # 4 corner torx studs + retention lever wire beside bolster
    for sx in (-0.28, 0.28):
        for sz in (-0.29, 0.29):
            c.add_cylinder(M_BRASS, sx, 0.090, sz, 0.022, 0.022, 0.020, axis="y", segs=8)
    c.add_box(M_SILVER, 0.368, 0.058, 0.0, 0.016, 0.016, 0.64)
    # Organic substrate + multi-step IHS (cleanly inside corner torx studs)
    c.add_box(M_SUBSTRATE, 0.0, 0.090, 0.0, 0.48, 0.020, 0.50)
    c.add_chamfer_box(M_SILVER, 0.0, 0.121, 0.0, 0.44, 0.042, 0.46, bevel=0.012)
    c.add_chamfer_box(M_SILVER, 0.0, 0.150, 0.0, 0.36, 0.016, 0.38, bevel=0.008)
    c.add_text(M_CHARCOAL, chip_tag, 0.0, 0.158, 0.0, height=0.052, thickness=0.008, plane="xz")

    # CPU Heatsink child (kind='cooler', stays mounted on CPU in Level 2 and lifts in Level 3)
    cl = c.child(
        f"{prefix}_cpu{idx_1based - 1}_cooler",
        translation=[0.0, 0.185, 0.0],
        extras={
            "kind": "cooler",
            "label": "CPU 散热器",
            "travel": [0, 0, 0],
            "description": "铜底热管鳍片式服务器 CPU 散热器。",
            "source": source,
        },
    )
    cl.add_chamfer_box(M_COPPER, 0.0, 0.016, 0.0, 0.52, 0.032, 0.56, bevel=0.008)
    # 2 embedded copper heatpipes curving from base into fin stack
    for hx in (-0.16, 0.16):
        cl.add_tube(
            M_COPPER,
            [
                (hx, 0.022, -0.31),
                (hx, 0.055, -0.34),
                (hx, cooler_h * 0.62, -0.28),
                (hx, cooler_h * 0.62, 0.28),
                (hx, 0.055, 0.34),
                (hx, 0.022, 0.31),
            ],
            radius=0.018,
            segs=8,
        )
    # Fin array (18 fins)
    fin_count = 18
    xs = np.linspace(-0.32, 0.32, fin_count)
    centers = np.array([[x, 0.032 + (cooler_h - 0.04) * 0.5, 0.0] for x in xs], dtype=np.float32)
    cl.add_boxes_grid(M_SILVER, centers, 0.011, cooler_h - 0.04, 0.68)
    # Top stamped tie-straps + captive spring screws
    for sz in (-0.22, 0.22):
        cl.add_chamfer_box(M_SILVER, 0.0, cooler_h, sz, 0.67, 0.018, 0.085, bevel=0.005)
    for sx, sz in ((-0.29, -0.29), (0.29, -0.29), (-0.29, 0.29), (0.29, 0.29)):
        cl.add_cylinder(M_SILVER, sx, 0.045, sz, 0.020, 0.020, 0.075, axis="y", segs=8)
    return c


def build_host_board(
    root: NodeBuilder,
    prefix: str,
    translation: Sequence[float],
    cpu_count: int,
    source: str,
    cpu_tag: str = "KUNPENG",
    cpu_desc: str = "华为鲲鹏 920 处理器：承担主机侧调度、分词、算子下发与系统控制。",
    ddr5: bool = False,
    travel: Sequence[float] = (0, 3.5, -1),
    half_populated: bool = False,
    cpu_offset: int = 0,
    cpu_order: Sequence[int] = (),
    board_z: float = 2.70,
    cooler_h: float = 0.30,
) -> NodeBuilder:
    """32 sockets on each board. The A3 example populates one socket per channel."""
    ram = "DDR5" if ddr5 else "DDR4"
    installed = 16 if half_populated else 32
    host = root.child(
        f"{prefix}_host",
        translation=translation,
        extras={
            "kind": "host",
            "label": "CPU 主板与内存",
            "travel": travel,
            "description": f"本板有 {cpu_count} 颗处理器、32 个 {ram} 内存插槽。图中安装 {installed} 根 RDIMM，供电和管理器件为示意。",
            "source": source,
        },
    )
    # Main multi-layer jade PCB + perimeter ground trim + mounting standoffs
    host.add_chamfer_box(M_PCB, 0.0, 0.020, 0.0, 4.12, 0.060, board_z, bevel=0.012)
    host.add_box(M_BRASS, 0.0, 0.054, board_z * 0.5 - 0.045, 3.96, 0.008, 0.025)
    host.add_box(M_BRASS, 0.0, 0.054, -board_z * 0.5 + 0.045, 3.96, 0.008, 0.025)
    for sx in (-1.96, 0.0, 1.96):
        for sz in (-board_z * 0.45, board_z * 0.45):
            host.add_cylinder(M_BRASS, sx, 0.032, sz, 0.032, 0.032, 0.072, axis="y", segs=10)

    mem_bank = host.child(
        f"{prefix}_memory",
        extras={
            "kind": "memory",
            "label": f"{ram} 内存 ×{installed}（32 槽）",
            "travel": [0, .18, 0],
            "description": f"本板安装 {installed} 根 RDIMM。可见插槽、锁扣和内存条上的颗粒示意。",
            "source": source,
        },
    )
    # Keep board locations independent of physical designators. Different
    # products number the same two-column layout in different directions.
    order = cpu_order or range(1, cpu_count + 1)
    assert sorted(order) == list(range(1, cpu_count + 1))
    if cpu_count == 4:
        # Atlas 800T A2, fig. 2-21. The two CPU rows are staggered.
        socket_coords = [(1.10, -0.81), (-0.74, -0.81), (0.78, 0.81), (-1.06, 0.81)]
        for ci, (cx, cz) in enumerate(socket_coords):
            build_cpu_socket(host, prefix, cpu_offset + order[ci], cx, 0.050, cz, cpu_tag, cpu_desc, source, cooler_h=cooler_h)
            # 6-phase VRM choke + capacitor bank north/south of each CPU (clear of rear connectors)
            vrm_z = cz + (0.44 if cz > 0 else -0.40)
            chokes = np.array([[cx + (k - 2.5) * 0.095, 0.072, vrm_z] for k in range(6)], dtype=np.float32)
            host.add_boxes_grid(M_CHARCOAL, chokes, 0.068, 0.044, 0.068)
            for k in range(6):
                host.add_cylinder(
                    M_SILVER,
                    cx + (k - 2.5) * 0.095,
                    0.078,
                    vrm_z + (0.064 if cz > 0 else -0.064),
                    0.022,
                    0.022,
                    0.056,
                    axis="y",
                    segs=8,
                )
            left_xs = [cx - 0.47 - k * 0.088 for k in range(4)]
            right_xs = [cx + 0.47 + k * 0.088 for k in range(4)]
            for dx in left_xs + right_xs:
                build_dimm_stick(mem_bank, dx, 0.050, cz, ddr5=ddr5)
    else:
        # Two CPUs between banks of 8, 16 and 8 sockets (fig. 2-30 on A3).
        socket_coords = [(-0.98, 0.08), (0.98, 0.08)]
        for ci, (cx, cz) in enumerate(socket_coords):
            build_cpu_socket(host, prefix, cpu_offset + order[ci], cx, 0.050, cz, cpu_tag, cpu_desc, source, cooler_h=cooler_h)
            chokes = np.array([[cx + (k - 3.5) * 0.088, 0.072, cz + 0.56] for k in range(8)], dtype=np.float32)
            host.add_boxes_grid(M_CHARCOAL, chokes, 0.065, 0.044, 0.065)
            for sign in (-1, 1):
                for k in range(8):
                    dx = cx + sign * (0.435 + k * 0.066)
                    build_dimm_stick(mem_bank, dx, 0.050, cz, ddr5, not half_populated or k % 2 == 0)

    # Service controller and passives. Boot media are model-specific.
    bmc_z = 0 if cpu_count == 4 else -.68
    host.add_chamfer_box(M_CHARCOAL, 0.0, 0.074, bmc_z, 0.24, 0.048, 0.24, bevel=0.008)
    bmc_fins = np.array([[x, 0.120, bmc_z] for x in np.linspace(-0.10, 0.10, 7)], dtype=np.float32)
    host.add_boxes_grid(M_COPPER, bmc_fins, 0.012, 0.044, 0.22)
    # Rear high-speed PCIe / power connectors along -Z edge
    for px in (-1.55, -0.75, 0.75, 1.55):
        host.add_chamfer_box(M_CHARCOAL, px, 0.080, -board_z * 0.5 + 0.11, 0.52, 0.060, 0.070, bevel=0.006)
        host.add_box(M_BRASS, px, 0.114, -board_z * 0.5 + 0.11, 0.46, 0.008, 0.026)
    # Dual 24-pin / 12V power headers on left/right edges
    for sx in (-1.99, 1.99):
        host.add_chamfer_box(M_IVORY, sx, 0.088, 0.0, 0.085, 0.076, 0.42, bevel=0.006)
    return host


def add_qsfp_bank(
    node: NodeBuilder,
    xs: Sequence[float],
    ys: Sequence[float],
    z_face: float,
    port_w: float = 0.21,
    port_h: float = 0.105,
    depth: float = 0.30,
    tab_mat: str = M_VERMILION,
    facing_front: bool = False,
) -> None:
    """QSFP optical cages. A3 and GB200 attach their network at the front."""
    s = 1.0 if facing_front else -1.0
    for y in ys:
        for idx, x in enumerate(xs):
            node.add_chamfer_box(M_SILVER, x, y, z_face - s * depth * 0.5, port_w, port_h, depth, bevel=0.006)
            node.add_box(M_RECESS, x, y, z_face + s * 0.008, port_w * 0.78, port_h * 0.62, 0.016)
            node.add_box(M_BRASS, x, y - port_h * 0.06, z_face + s * 0.021, port_w * 0.56, 0.012, 0.010)
            node.add_box(tab_mat, x + port_w * 0.34, y, z_face + s * 0.039, 0.022, port_h * 0.52, 0.026)
            # Link LED pip mounted above Recess bore on cage upper lip
            node.add_box(M_MOSS if idx % 2 == 0 else M_CHAMPAGNE, x - port_w * 0.34, y + port_h * 0.39, z_face + s * 0.008, 0.018, 0.014, 0.016)


def add_osfp_bank(
    node: NodeBuilder,
    xs: Sequence[float],
    ys: Sequence[float],
    z_face: float,
    port_w: float = 0.28,
    port_h: float = 0.13,
    depth: float = 0.38,
    tab_mat: str = M_CHAMPAGNE,
    facing_front: bool = False,
    dual: bool = True,
) -> None:
    """Adds sculpted NVIDIA finned OSFP 400G/800G optical cages with top heatsink fins & dual-MPO ferrules."""
    s = 1.0 if facing_front else -1.0
    cage_zc = z_face - s * depth * 0.5
    for y in ys:
        for idx, x in enumerate(xs):
            # Satin EMI cage shell
            node.add_chamfer_box(M_SILVER, x, y, cage_zc, port_w, port_h, depth, bevel=0.006)
            # Integrated OSFP top longitudinal micro-fins (recessed from ±Z cage faces so zero coplanarity)
            fin_pts = np.array(
                [[x + (k - 2) * (port_w * 0.17), y + port_h * 0.5 + 0.014, cage_zc] for k in range(5)],
                dtype=np.float32,
            )
            node.add_boxes_grid(M_SILVER, fin_pts, 0.012, 0.028, depth * 0.84)
            # Dark optical Dual-MPO bore
            node.add_box(M_RECESS, x, y, z_face + s * 0.008, port_w * 0.80, port_h * 0.58, 0.016)
            # Dual brass MPO optical ferrules
            for fx_off in ((-port_w * 0.18, port_w * 0.18) if dual else (0.0,)):
                node.add_box(M_BRASS, x + fx_off, y - port_h * 0.05, z_face + s * 0.021, port_w * 0.22, 0.014, 0.010)
            # Sculpted pull-latch bail
            node.add_box(tab_mat, x + port_w * 0.35, y, z_face + s * 0.040, 0.024, port_h * 0.54, 0.028)
            # Activity/Link LED pip on upper cage lip (disjoint in Y from Recess bore)
            node.add_box(
                M_MOSS if idx % 2 == 0 else M_CHAMPAGNE,
                x - port_w * 0.34,
                y + port_h * 0.38,
                z_face + s * 0.008,
                0.020,
                0.014,
                0.016,
            )


def _add_module_base_pcb(
    mod: NodeBuilder,
    hx: float = 0.455,
    hz: float = 0.725,
    vrm_phases: int = 6,
    connector_count: int = 3,
) -> None:
    """Builds high-detail OAM/SXM mezzanine PCB base within exact [-hx, hx] x [-hz, hz], y in [0.003, 0.180]."""
    # Multi-layer jade PCB: y in [0.003, 0.057]
    mod.add_chamfer_box(M_PCB, 0.0, 0.030, 0.0, hx * 2.0, 0.054, hz * 2.0, bevel=0.010)
    # 4 corner brass grounding rings + spring-loaded captive mounting standoffs (stacked Y layers)
    for sx in (-hx + 0.068, hx - 0.068):
        for sz in (-hz + 0.075, hz - 0.075):
            mod.add_cylinder(M_BRASS, sx, 0.061, sz, 0.042, 0.042, 0.008, axis="y", segs=12)
            mod.add_cylinder(M_SILVER, sx, 0.110, sz, 0.024, 0.024, 0.090, axis="y", segs=10)
            mod.add_cylinder(M_CHARCOAL, sx, 0.160, sz, 0.012, 0.012, 0.010, axis="y", segs=8)
    # Dual multi-phase VRM rows flanking the central package
    z_lo, z_hi = (-0.42, 0.36) if vrm_phases >= 8 else (-0.34, 0.28)
    zs = np.linspace(z_lo, z_hi, vrm_phases)
    choke_centers = []
    drmos_centers = []
    for sx in (-hx + 0.082, hx - 0.082):
        inner_x = sx + (0.062 if sx < 0 else -0.062)
        for z in zs:
            choke_centers.append([sx, 0.083, z])
            drmos_centers.append([inner_x, 0.068, z])
            mod.add_cylinder(
                M_SILVER,
                sx,
                0.081,
                z + 0.048,
                0.016,
                0.016,
                0.048,
                axis="y",
                segs=8,
            )
    mod.add_boxes_grid(M_CHARCOAL, np.asarray(choke_centers, dtype=np.float32), 0.066, 0.052, 0.056)
    mod.add_boxes_grid(M_RECESS, np.asarray(drmos_centers, dtype=np.float32), 0.038, 0.022, 0.038)

    # High-density front & rear mezzanine/power/signal connectors (strictly stacked Y intervals)
    if connector_count > 0:
        c_xs = np.linspace(-hx * 0.56, hx * 0.56, connector_count)
        for cx in c_xs:
            mod.add_chamfer_box(M_IVORY, cx, 0.087, hz - 0.105, 0.19, 0.060, 0.11, bevel=0.006)
            mod.add_box(M_RECESS, cx, 0.121, hz - 0.105, 0.145, 0.008, 0.052)
            mod.add_box(M_BRASS, cx, 0.129, hz - 0.105, 0.130, 0.008, 0.022)
        # Rear low-profile power/sense header + golden differential trace lanes
        for cx in (-0.22, 0.22):
            mod.add_chamfer_box(M_CHARCOAL, cx, 0.079, -hz + 0.105, 0.24, 0.044, 0.085, bevel=0.005)
            mod.add_box(M_BRASS, cx, 0.105, -hz + 0.105, 0.20, 0.008, 0.032)
    # Leave a gap around the printed module number.
    for tx in (-.24, -.21, -.18, .18, .21, .24):
        for end in (-1, 1):
            mod.add_box(M_BRASS, tx, .061, end * hz * .66, .008, .008, .14)


def _add_mlcc_ring(mod: NodeBuilder, cx: float, cz: float, rx: float, rz: float, y: float = 0.094) -> None:
    """Adds a ring of ivory SMD decoupling micro-capacitors around the silicon die(s) on the substrate."""
    pts = []
    for x in np.linspace(-rx, rx, 8):
        pts.append([cx + x, y, cz - rz])
        pts.append([cx + x, y, cz + rz])
    for z in np.linspace(-rz + 0.05, rz - 0.05, 6):
        pts.append([cx - rx, y, cz + z])
        pts.append([cx + rx, y, cz + z])
    mod.add_boxes_grid(M_IVORY, np.asarray(pts, dtype=np.float32), 0.020, 0.014, 0.014)


def _add_die_core_grid(
    mod: NodeBuilder,
    cx: float,
    y_top: float,
    cz: float,
    sx: float,
    sz: float,
    rows: int = 4,
    cols: int = 4,
    spine: bool = True,
) -> None:
    """Etches subtle architectural AI Core (Cube/Vector) + L2 Cache relief blocks onto a silicon die."""
    if spine:
        # Central L2 / NoC spine in subtle antique brass ([y_top, y_top + 0.007])
        mod.add_box(M_BRASS, cx, y_top + 0.0035, cz, sx * 0.86, 0.007, sz * 0.10)
    cell_x = (sx * 0.82) / cols
    cell_z = (sz * 0.72) / rows
    pts = []
    for r in range(rows):
        z_off = (r - (rows - 1) * 0.5) * cell_z
        if spine and abs(z_off) < sz * 0.08 + cell_z * 0.34:
            z_off += 0.018 if z_off >= 0 else -0.018
        for c in range(cols):
            x_off = (c - (cols - 1) * 0.5) * cell_x
            pts.append([cx + x_off, y_top + 0.0035, cz + z_off])
    mod.add_boxes_grid(M_SILVER, np.asarray(pts, dtype=np.float32), cell_x * 0.72, 0.007, cell_z * 0.62)


def build_oam_module(
    board: NodeBuilder,
    name: str,
    kind: str,
    label: str,
    tx: float,
    ty: float,
    tz: float,
    variant: str,
    desc: str,
    source: str,
    idx_1based: int = 1,
) -> NodeBuilder:
    """
    Builds an accelerator module ('910b', 'a3_dual', '950dt', '950pr', 'h100_sxm5', 'b200_sxm', or 'b200_coldplate').
    Preserves exact 910b footprint [-0.455, 0.455] x [-0.725, 0.725] when variant == '910b'.
    """
    hz = 0.90 if variant in ("h100_sxm5", "b200_sxm") else 0.725
    hx = 0.455
    mod = board.child(
        name,
        translation=[tx, ty, tz],
        extras={
            "kind": kind,
            "label": label,
            "travel": [0, 0.85, 0],
            "variant": variant,
            "description": desc,
            "source": source,
        },
    )
    is_950 = variant in ("950dt", "950pr")
    vrm_n = 8 if variant in ("b200_sxm", "b200_coldplate") else (7 if is_950 or variant in ("a3_dual", "h100_sxm5") else 6)
    # The A3 reference uses two rows of six board-to-board connectors.
    _add_module_base_pcb(mod, hx=hx, hz=hz, vrm_phases=vrm_n, connector_count=0 if variant == "a3_dual" else 3)
    if variant == "a3_dual":
        # Fig. 2-17: the stiffener and BTB connectors are on the outside,
        # away from the shared cold plate. Leave the PCB visible in the cutout.
        for sign in (-1, 1):
            mod.add_box(M_SILVER, 0, -.012, sign * .451, .716, .030, .48)
            mod.add_box(M_SILVER, sign * .279, -.012, 0, .158, .030, .422)
            for z in (-.372, .372):
                x = sign * .277
                mod.add_cylinder(M_CHARCOAL, x, -.034, z, .047, .047, .014, segs=12)
                mod.add_cylinder(M_SILVER, x, -.054, z, .035, .035, .026, segs=12)
                mod.add_box(M_CHARCOAL, x, -.071, z, .045, .008, .009)
            for z in np.linspace(-.48, .48, 6):
                mod.add_chamfer_box(M_SILVER, sign * .426, -.019, z, .119, .044, .147, .004)
                mod.add_box(M_BRASS, sign * .446, -.048, z, .074, .014, .121)
            mod.add_cylinder(M_BRASS, sign * .045, -.046, -.617, .029, .029, .038, segs=10)

    # Organic package substrate + stiffener ring centered at z = -0.02 (y in [0.057, 0.087])
    pz = -0.02
    if variant in ("b200_sxm", "b200_coldplate"):
        sub_w, sub_d = (0.60, 0.68)
    elif is_950 or variant in ("a3_dual", "h100_sxm5"):
        sub_w, sub_d = (0.58, 0.66)
    else:
        sub_w, sub_d = (0.54, 0.58)
    mod.add_chamfer_box(M_SUBSTRATE, 0.0, 0.072, pz, sub_w, 0.030, sub_d, bevel=0.008)
    # Satin stiffener border around substrate (y in [0.087, 0.103])
    ring_t = 0.026
    mod.add_box(M_SILVER, 0.0, 0.095, pz + sub_d * 0.5 - ring_t * 0.5, sub_w, 0.016, ring_t)
    mod.add_box(M_SILVER, 0.0, 0.095, pz - sub_d * 0.5 + ring_t * 0.5, sub_w, 0.016, ring_t)
    mod.add_box(M_SILVER, -sub_w * 0.5 + ring_t * 0.5, 0.095, pz, ring_t, 0.016, sub_d - ring_t * 2)
    mod.add_box(M_SILVER, sub_w * 0.5 - ring_t * 0.5, 0.095, pz, ring_t, 0.016, sub_d - ring_t * 2)
    _add_mlcc_ring(mod, 0.0, pz, sub_w * 0.40, sub_d * 0.40, y=0.094)

    # Silicon interposer pad (y in [0.087, 0.097])
    mod.add_box(M_CHARCOAL, 0.0, 0.092, pz, sub_w * 0.72, 0.010, sub_d * 0.74)

    if variant == "910b":
        # Central Ascend SoC Die (y in [0.097, 0.119]) + illustrative HBM regions (HW-A01)
        mod.add_chamfer_box(M_SILICON, 0.0, 0.108, pz, 0.22, 0.022, 0.30, bevel=0.005)
        _add_die_core_grid(mod, 0.0, 0.119, pz, 0.20, 0.28, rows=4, cols=4, spine=True)
        for sx in (-0.155, 0.155):
            for sz in (pz - 0.082, pz + 0.082):
                mod.add_chamfer_box(M_SILICON, sx, 0.107, sz, 0.068, 0.020, 0.115, bevel=0.004)
                mod.add_box(M_COPPER, sx, 0.1205, sz, 0.052, 0.007, 0.095)
        ihs_text = f"ASCEND {idx_1based}"
    elif variant == "a3_dual":
        # Two logical devices and memory regions. Stack count and die positions are illustrative.
        for sz in (pz - 0.105, pz + 0.105):
            mod.add_chamfer_box(M_SILICON, 0.0, 0.108, sz, 0.23, 0.022, 0.172, bevel=0.005)
            _add_die_core_grid(mod, 0.0, 0.119, sz, 0.21, 0.152, rows=3, cols=4, spine=False)
        mod.add_box(M_BRASS, 0.0, 0.109, pz, 0.18, 0.024, 0.024)
        for sx in (-0.168, 0.168):
            for k in range(4):
                sz = pz + (k - 1.5) * 0.102
                mod.add_chamfer_box(M_SILICON, sx, 0.107, sz, 0.062, 0.020, 0.084, bevel=0.004)
                mod.add_box(M_COOLANT, sx, 0.1205, sz, 0.046, 0.007, 0.068)
        ihs_text = f"A3-128G {idx_1based}"
    elif is_950:
        # 950 NPU architecture paper, fig. 3-1 rotated 90°. Its text specifies
        # four memory modules for DT and eight for PR.
        for sz in (pz - 0.082, pz + 0.082):
            mod.add_chamfer_box(M_SILICON, 0.0, 0.108, sz, 0.235, 0.022, 0.145, bevel=0.005)
            _add_die_core_grid(mod, 0.0, 0.119, sz, 0.215, 0.125, rows=2, cols=6, spine=True)
        for sz in (pz - 0.205, pz + 0.205):
            mod.add_chamfer_box(M_SILICON, 0.0, 0.107, sz, 0.34, 0.020, 0.068, bevel=0.004)
            mod.add_box(M_COPPER, 0.0, 0.1205, sz, 0.30, 0.007, 0.042)
        rows, depth = (4, .066) if variant == "950pr" else (2, .125)
        for sx in (-.168, .168):
            for k in range(rows):
                sz = pz + (k - (rows - 1) / 2) * .328 / rows
                mod.add_chamfer_box(M_SILICON, sx, .107, sz, .068, .020, depth, bevel=.004)
                mod.add_box(M_BRASS, sx, .1205, sz, .050, .007, depth - .023)
        ihs_text = f"{variant.upper()} {idx_1based}"
    elif variant in ("b200_sxm", "b200_coldplate"):
        # Blackwell B200 CoWoS-L: Dual reticle-limit dies + central 10 TB/s NV-HBI bridge + 8x HBM3e stacks
        for sz in (pz - 0.108, pz + 0.108):
            mod.add_chamfer_box(M_SILICON, 0.0, 0.108, sz, 0.24, 0.022, 0.174, bevel=0.005)
            _add_die_core_grid(mod, 0.0, 0.119, sz, 0.215, 0.150, rows=2, cols=4, spine=False)
        mod.add_box(M_BRASS, 0.0, 0.109, pz, 0.21, 0.024, 0.024)
        for sx in (-0.172, 0.172):
            for k in range(4):
                sz = pz + (k - 1.5) * 0.104
                mod.add_chamfer_box(M_SILICON, sx, 0.107, sz, 0.062, 0.020, 0.084, bevel=0.004)
                mod.add_box(M_CHAMPAGNE, sx, 0.1205, sz, 0.048, 0.007, 0.068)
        ihs_text = f"GPU {idx_1based}" if variant == "b200_coldplate" else f"B200 {idx_1based}"
    elif variant == "h100_sxm5":
        # H100 SXM5 80 GB uses five active stacks. Aggregate into two
        # regions so the schematic cannot identify a fictitious spare.
        mod.add_chamfer_box(M_SILICON, 0.0, 0.108, pz, 0.235, 0.022, 0.34, bevel=0.005)
        _add_die_core_grid(mod, 0.0, 0.119, pz, 0.21, 0.31, rows=4, cols=2, spine=True)
        for sx in (-0.165, 0.165):
            mod.add_chamfer_box(M_SILICON, sx, .107, pz, .064, .020, .322, bevel=.004)
            mod.add_box(M_CHAMPAGNE, sx, .1205, pz, .048, .007, .304)
        ihs_text = f"GH100 {idx_1based}"
    else:
        raise ValueError(f"Unknown module variant: {variant}")

    # Removable / liftable IHS heatspreader lid (kind='ihs') — y in [0.137, 0.171] <= 0.180 when closed!
    ihs = mod.child(
        f"{name}_ihs",
        translation=[0.0, 0.150, pz],
        extras={
            "kind": "ihs",
            "label": "封装顶盖 (IHS)",
            "travel": [0, 0, 0],
            "description": "镍铜合金封装均热顶盖，抬起后可见基板上的计算晶粒与高带宽内存堆栈示意。",
            "source": source,
        },
    )
    ihs.add_chamfer_box(M_SILVER, 0.0, 0.0, 0.0, sub_w * 0.86, 0.026, sub_d * 0.86, bevel=0.008)
    ihs.add_text(M_CHARCOAL, ihs_text, 0.0, 0.013, 0.0, height=0.046, thickness=0.007, plane="xz")
    # Front silkscreen badge on module frame (kept named Lettering so scene-parallel-hardware isolated check still works!)
    mod.add_text(M_CREAM, f"M{idx_1based}", 0.0, 0.057, hz - 0.279, height=0.048, thickness=0.007, plane="xz")

    # The two opposed modules in an A3 slot share one plate in their drawer.
    if variant == "a3_dual":
        return mod
    is_coldplate = variant == "b200_coldplate"
    cl = mod.child(
        f"{name}_cooler",
        translation=[0.0, 0.171 if is_coldplate else 0.180, -0.02 if is_coldplate else -0.06],
        extras={
            "kind": "cooler",
            "label": "液冷板模组" if is_coldplate else "散热器",
            "travel": [0, 0, 0],
            "description": (
                "托盘内的微通道冷板带走 Blackwell GPU 和 HBM3e 的热量，液冷管路接至托盘后部。"
                if variant == "b200_coldplate"
                else "均热板铜底、烧结铜热管与高密铝鳍片组成的服务器模组散热器。"
            ),
            "source": source,
        },
    )
    if is_coldplate:
        # Low-profile 1U Direct-to-Chip Copper Micro-Channel Coldplate (y_local in [0.002, 0.118] -> fits 1U tray!)
        cl.add_chamfer_box(M_COPPER, 0.0, 0.022, 0.0, 0.68, 0.040, 0.80, bevel=0.008)
        cl.add_chamfer_box(M_SILVER, 0.0, 0.062, 0.0, 0.74, 0.040, 0.86, bevel=0.008)
        cl.add_chamfer_box(M_CHAMPAGNE, 0.0, 0.092, 0.0, 0.54, 0.018, 0.62, bevel=0.006)
        cl.add_text(M_CHARCOAL, "DLC GPU", 0.0, 0.101, 0.0, height=0.042, thickness=0.007, plane="xz")
        for sx, accent in ((-0.18, M_VERMILION), (0.18, M_COOLANT)):
            cl.add_cylinder(accent, sx, 0.062, 0.46, 0.028, 0.028, 0.064, axis="z", segs=10)
            cl.add_cylinder(M_BRASS, sx, 0.062, 0.51, 0.020, 0.020, 0.036, axis="z", segs=10)
    else:
        fin_h = .44 if is_950 else {"b200_sxm": 1.40, "h100_sxm5": 1.06}.get(variant, .50)
        fin_d = 1.57 if variant in ("h100_sxm5", "b200_sxm") else 1.02
        cl.add_chamfer_box(M_COPPER, 0.0, 0.020, 0.02, 0.78, 0.038, fin_d * 0.92, bevel=0.008)
        hp_xs = (-0.30, -0.18, -0.06, 0.06, 0.18, 0.30) if variant in ("h100_sxm5", "b200_sxm") else (-0.26, -0.09, 0.09, 0.26)
        for hx_p in hp_xs:
            cl.add_tube(
                M_COPPER,
                [
                    (hx_p, 0.026, -fin_d * 0.44),
                    (hx_p, 0.08, -fin_d * 0.50),
                    (hx_p, fin_h * 0.58, -fin_d * 0.46),
                    (hx_p, fin_h * 0.58, fin_d * 0.48),
                    (hx_p, 0.08, fin_d * 0.52),
                    (hx_p, 0.026, fin_d * 0.46),
                ],
                radius=0.015 if len(hp_xs) == 6 else 0.017,
                segs=8,
            )
        xs = np.linspace(-0.395, 0.395, 26 if variant == "b200_sxm" else 24)
        centers = np.array([[x, 0.039 + fin_h * 0.5, 0.02] for x in xs], dtype=np.float32)
        cl.add_boxes_grid(M_CHARCOAL if variant == "b200_sxm" else M_SILVER, centers, 0.011, fin_h, fin_d)

        if variant == "h100_sxm5":
            cl.add_chamfer_box(M_CHARCOAL, 0.0, fin_h + 0.056, 0.02, 0.78, 0.030, fin_d * 0.90, bevel=0.008)
            cl.add_chamfer_box(M_CHAMPAGNE, 0.0, fin_h + 0.080, 0.02, 0.62, 0.018, fin_d * 0.72, bevel=0.006)
            cl.add_text(M_CHARCOAL, "H100 SXM5", 0.0, fin_h + 0.089, 0.02, height=0.058, thickness=0.008, plane="xz")
        elif variant == "b200_sxm":
            cl.add_chamfer_box(M_SILVER, 0.0, fin_h + 0.056, 0.02, 0.80, 0.030, fin_d * 0.92, bevel=0.008)
            cl.add_chamfer_box(M_CHAMPAGNE, 0.0, fin_h + 0.081, 0.02, 0.66, 0.020, fin_d * 0.76, bevel=0.006)
            cl.add_text(M_CHARCOAL, "B200 SXM", 0.0, fin_h + 0.091, 0.02, height=0.055, thickness=0.008, plane="xz")
        elif is_950:
            cl.add_chamfer_box(M_SAGE, 0.0, fin_h + 0.053, 0.02, 0.80, 0.028, fin_d * 0.94, bevel=0.008)
            cl.add_text(M_CREAM, variant.upper(), 0.0, fin_h + 0.067, 0.22, height=0.062, thickness=0.008, plane="xz")
        else:
            # Atlas 800T A2 fig. 2-18: four transverse openings in the shroud.
            for sz in (-.45, -.215, .02, .255, .49):
                cl.add_chamfer_box(M_SILVER, 0, fin_h + .050, sz, .82, .022, .075, .006)
            for sx in (-.365, .365):
                cl.add_box(M_SILVER, sx, fin_h + .050, .02, .09, .022, fin_d * .99)
                cl.add_box(M_SILVER, sx * 1.105, fin_h * .56, .02, .017, fin_h * .90, fin_d * .98)
    return mod


# H100 NVL PB-11773-001, fig. 5. The key is 209.55 mm from the tail.
# The same full-height envelope fits Duo WP v12 table 3-1, but only the
# NVL drawing specifies the split between cover and insertion edge.
PCIE_LENGTH = 2.667
PCIE_BODY = .979
PCIE_EDGE = .1325
PCIE_KEY_Z = PCIE_LENGTH / 2 - 2.0955
PCIE_SLOT_Z = PCIE_KEY_Z + .30
PCIE_TIP_X = -PCIE_BODY / 2 - PCIE_EDGE


def _add_pcie_edge(card: NodeBuilder) -> None:
    # 11 short-side contacts and 71 long-side contacts on each face.
    x = PCIE_TIP_X + .045
    for side, count in ((-1, 11), (1, 71)):
        z = PCIE_KEY_Z + side * (.010 + count * .005)
        card.add_box(M_PCB, PCIE_TIP_X + PCIE_EDGE/2, .026, z, PCIE_EDGE, .030, count * .010)
        pts = [[x, y, PCIE_KEY_Z + side * (.015 + i * .010)] for i in range(count) for y in (.0075, .0445)]
        card.add_boxes_grid(M_BRASS, np.array(pts, np.float32), .066, .007, .006)


def build_pcie_300i_duo_card(
    board: NodeBuilder,
    name: str,
    idx_1based: int,
    tx: float,
    ty: float,
    tz: float,
    source: str,
) -> NodeBuilder:
    """
    Builds a full-height single-slot Huawei Atlas 300I Duo PCIe Gen4x16 inference card!
    Features PCIe x16 gold fingers, stainless rear bracket, dual Ascend 310-series SoC dies, LPDDR4X regions,
    and liftable passive flow-through shroud heatsink.
    """
    card = board.child(
        name,
        translation=[tx, ty, tz],
        extras={
            "kind": "npu",
            "label": f"Atlas 300I Duo 推理卡 {idx_1based}",
            "travel": [0, 0.65, 0],
            "variant": "300i_duo",
            "description": "单槽全高 PCIe 推理卡。每卡有 2 颗昇腾处理器，对应两个逻辑设备。板上 LPDDR4X 区域仅示意内存位置。",
            "source": source,
        },
    )
    # Duo WP v12 table 3-1. Exclude the retention tab and rear bracket.
    card_w, card_l = PCIE_BODY, PCIE_LENGTH
    # Jade PCIe PCB: y in [0.005, 0.047]
    card.add_chamfer_box(M_PCB, 0.0, 0.026, 0.0, card_w, 0.042, card_l, bevel=0.008)
    _add_pcie_edge(card)

    # Stainless Rear PCIe Full-Height I/O Bracket at -Z end
    bz = -card_l * 0.5 - 0.02
    card.add_chamfer_box(M_SILVER, 0.02, 0.095, bz, card_w + 0.09, 0.179, 0.028, bevel=0.006)
    card.add_box(M_SILVER, card_w * 0.5 + 0.07, 0.16, bz + 0.04, 0.08, 0.035, 0.11)  # PCIe retention tab
    # Exhaust vent cutouts on PCIe bracket (proud of bz - 0.014 by 0.010)
    vents = np.array([[x, y, bz - 0.019] for x in np.linspace(-0.30, 0.34, 7) for y in (0.06, 0.13)], dtype=np.float32)
    card.add_boxes_grid(M_RECESS, vents, 0.062, 0.042, 0.010)

    # PCIe Bridge / Switch IC placed cleanly between the two SoCs + VRM stages at front (+Z) end
    card.add_chamfer_box(M_SUBSTRATE, -0.22, 0.057, -0.06, 0.18, 0.020, 0.18, bevel=0.004)
    card.add_chamfer_box(M_SILICON, -0.22, 0.076, -0.06, 0.11, 0.018, 0.11, bevel=0.003)
    vrms = np.array([[x, 0.071, 0.86] for x in np.linspace(-0.30, 0.30, 6)], dtype=np.float32)
    card.add_boxes_grid(M_CHARCOAL, vrms, 0.065, 0.048, 0.065)
    for x in np.linspace(-0.28, 0.28, 5):
        card.add_cylinder(M_SILVER, x, 0.073, 0.96, 0.022, 0.022, 0.052, axis="y", segs=8)

    # TWO Ascend 310-series SoC Packages (Die 0 at z=-0.48, Die 1 at z=+0.36) + board memory regions.
    for d_idx, dz in enumerate((-0.48, 0.36)):
        card.add_chamfer_box(M_SUBSTRATE, 0.06, 0.057, dz, 0.34, 0.020, 0.34, bevel=0.006)
        _add_mlcc_ring(card, 0.06, dz, 0.14, 0.14, y=0.074)
        card.add_chamfer_box(M_SILICON, 0.06, 0.076, dz, 0.185, 0.018, 0.185, bevel=0.004)
        _add_die_core_grid(card, 0.06, 0.085, dz, 0.16, 0.16, rows=2, cols=4, spine=True)
        # Memory placement is illustrative, not a chip count.
        lp_coords = [
            [0.06 - 0.24, 0.059, dz - 0.09],
            [0.06 - 0.24, 0.059, dz + 0.09],
            [0.06 + 0.24, 0.059, dz - 0.09],
            [0.06 + 0.24, 0.059, dz + 0.09],
        ]
        card.add_boxes_grid(M_RECESS, np.asarray(lp_coords, dtype=np.float32), 0.072, 0.024, 0.115)

    # Dual IHS heatspreader plate (kind='ihs', y in [0.099, 0.126])
    ihs = card.child(
        f"{name}_ihs",
        translation=[0.06, 0.109, -0.06],
        extras={
            "kind": "ihs",
            "label": "双芯均热底座盖",
            "travel": [0, 0, 0],
            "description": "覆盖两颗昇腾推理芯片与 LPDDR4X 颗粒的铜铝均热盖。",
            "source": source,
        },
    )
    for dz, tag in ((-0.42, "ASCEND-0"), (0.42, "ASCEND-1")):
        ihs.add_chamfer_box(M_SILVER, 0.0, 0.0, dz, 0.29, 0.020, 0.29, bevel=0.006)
        ihs.add_text(M_CHARCOAL, tag, 0.0, 0.010, dz, height=0.036, thickness=0.007, plane="xz")

    # Single-slot flow-through PCIe Shroud Heatsink (kind='cooler', stays mounted in Level 2 and lifts in Level 3)
    cl = card.child(
        f"{name}_cooler",
        translation=[0.0, 0.126, -0.02],
        extras={
            "kind": "cooler",
            "label": "被动导流散热外罩",
            "travel": [0, 0, 0],
            "description": "全高全长单槽直通风道散热鳍片与铝合金导流罩，依赖服务器机箱风扇前后贯通散热。",
            "source": source,
        },
    )
    cl.add_chamfer_box(M_COPPER, 0.04, 0.006, -0.04, 0.56, 0.010, 1.56, bevel=0.006)
    # Allow for the raised lettering inside the 18.46 mm envelope.
    # Longitudinal flow-through fins (14 fins running front-to-back along Z!)
    fin_xs = np.linspace(-0.34, 0.36, 14)
    cl.add_boxes_grid(
        M_SILVER,
        np.array([[x, 0.0233, 0.0] for x in fin_xs], dtype=np.float32),
        0.012,
        0.0246,
        2.54,
    )
    # Anodized charcoal & satin-silver top shroud cover + Atlas vermilion accent bar
    cl.add_chamfer_box(M_CHARCOAL, 0.0, 0.0416, 0.0, card_w * 0.96, 0.012, 2.58, bevel=0.008)
    cl.add_chamfer_box(M_SILVER, -0.16, 0.0516, 0.0, 0.42, 0.008, 2.46, bevel=0.004)
    cl.add_box(M_VERMILION, 0.28, 0.0516, 0.0, 0.055, 0.008, 2.48)
    cl.add_text(M_CREAM, "ATLAS 300I DUO", -0.16, 0.0556, 0.0, height=0.048, thickness=0.007, plane="xz")
    return card


def build_grace_superchip_cpu(
    host: NodeBuilder,
    prefix: str,
    idx_1based: int,
    tx: float,
    ty: float,
    tz: float,
    source: str,
) -> NodeBuilder:
    """Builds 1U liquid-cooled NVIDIA Grace 72-core Arm CPU + 16 soldered LPDDR5X packages for GB200 NVL72."""
    c = host.child(
        f"{prefix}_cpu{idx_1based - 1}",
        translation=[tx, ty, tz],
        extras={
            "kind": "cpu",
            "label": f"Grace CPU {idx_1based}",
            "travel": [0, 0.32, 0],
            "description": "NVIDIA Grace 72 核 Arm Neoverse V2 处理器，搭配板载焊装 LPDDR5X 内存颗粒，经 900 GB/s NVLink-C2C 直连本组 2 颗 Blackwell GPU。",
            "source": source,
        },
    )
    c.add_chamfer_box(M_SUBSTRATE, 0.0, 0.016, 0.0, 0.50, 0.024, 0.56, bevel=0.006)
    c.add_chamfer_box(M_SILICON, 0.0, 0.039, 0.0, 0.30, 0.020, 0.34, bevel=0.004)
    _add_die_core_grid(c, 0.0, 0.049, 0.0, 0.27, 0.30, rows=4, cols=4, spine=True)
    c.add_chamfer_box(M_SILVER, 0.0, 0.072, 0.0, 0.44, 0.020, 0.48, bevel=0.006)
    # 16 soldered LPDDR5X ECC memory packages flanking left & right of Grace substrate (disjoint in X)
    lp_pts = []
    for sx in (-0.36, 0.36):
        for r in range(4):
            for col in (-0.045, 0.045):
                lp_pts.append([sx + col, 0.018, (r - 1.5) * 0.145])
    c.add_boxes_grid(M_RECESS, np.asarray(lp_pts, dtype=np.float32), 0.068, 0.026, 0.105)

    cl = c.child(
        f"{prefix}_cpu{idx_1based - 1}_cooler",
        translation=[0.0, 0.082, 0.0],
        extras={
            "kind": "cooler",
            "label": "Grace 液冷板",
            "travel": [0, 0, 0],
            "description": "覆盖 Grace CPU 与板载 LPDDR5X 的 1U 微通道紫铜液冷板。",
            "source": source,
        },
    )
    cl.add_chamfer_box(M_COPPER, 0.0, 0.018, 0.0, 0.62, 0.032, 0.64, bevel=0.006)
    cl.add_chamfer_box(M_SILVER, 0.0, 0.052, 0.0, 0.68, 0.034, 0.68, bevel=0.006)
    cl.add_text(M_CHARCOAL, f"GRACE {idx_1based}", 0.0, 0.069, 0.0, height=0.042, thickness=0.007, plane="xz")
    for dx in (-.135, .135):
        cl.add_cylinder(M_BRASS, dx, .087, .234, .040, .040, .036, axis="y")
    return c


# PB-11773-001 fig. 4. Both sides of a joint use these same coordinates.
# The three edge tabs are part of the full-height envelope, not an
# extra strip added above it (PB-11773-001 figs. 4–5).
NVL_TAB_HEIGHT = .078
NVL_TAB_BASE = PCIE_BODY / 2 - NVL_TAB_HEIGHT
NVL_TABS = (-0.96, -0.40, 0.16)
NVL_PITCH = 2 * 0.2032


def build_pcie_h100_nvl_card(
    board: NodeBuilder,
    name: str,
    idx_1based: int,
    tx: float,
    ty: float,
    tz: float,
    source: str,
) -> NodeBuilder:
    """Builds a dual-slot full-height NVIDIA H100 NVL PCIe Gen5x16 card (94 GB HBM3 + 3x NVLink tabs)."""
    card = board.child(
        name,
        translation=[tx, ty, tz],
        extras={
            "kind": "gpu",
            "label": f"H100 NVL PCIe 卡 {idx_1based}",
            "travel": [0, 0.72, 0],
            "variant": "h100_nvl",
            "description": "双槽全高 H100 NVL PCIe 5.0×16 推理卡：每张卡提供 94 GB 显存与 3.9 TB/s 带宽，顶部经 3 只各跨两槽的 NVLink 桥接器与邻卡组成 188 GB 显存对（600 GB/s 双向互联）。",
            "source": source,
        },
    )
    card_w, card_l = PCIE_BODY, PCIE_LENGTH
    card.add_chamfer_box(M_PCB, -NVL_TAB_HEIGHT/2, .026, 0, card_w - NVL_TAB_HEIGHT, .042, card_l, bevel=.008)

    _add_pcie_edge(card)

    # Top (+X) 3x NVLink 4 edge bridge finger tabs (paired cards link across these 3 tabs!)
    for tz_tab in NVL_TABS:
        card.add_box(M_PCB, NVL_TAB_BASE + NVL_TAB_HEIGHT/2, .026, tz_tab, NVL_TAB_HEIGHT, 0.030, 0.42)
        nv_pts = np.array([[NVL_TAB_BASE + .040, .026, z] for z in np.linspace(tz_tab - 0.17, tz_tab + 0.17, 7)], dtype=np.float32)
        card.add_boxes_grid(M_BRASS, nv_pts, 0.056, 0.044, 0.016)

    # Dual-slot stainless rear I/O bracket (-Z) with honeycomb exhaust vents
    bz = -card_l * 0.5 - 0.02
    card.add_chamfer_box(M_SILVER, 0.02, 0.180, bz, card_w + 0.12, 0.36, 0.028, bevel=0.006)
    card.add_box(M_SILVER, card_w * 0.5 + 0.07, 0.32, bz + 0.04, 0.08, 0.035, 0.11)
    vents = np.array([[x, y, bz - 0.019] for x in np.linspace(-0.30, 0.34, 8) for y in (0.07, 0.15, 0.23, 0.30)], dtype=np.float32)
    card.add_boxes_grid(M_RECESS, vents, 0.058, 0.044, 0.010)

    # 12V-2x6 receptacle on the east edge, figs. 6–7. Two rows of six
    # and four sense contacts. Pad shapes and the VRM bank are schematic.
    card.add_chamfer_box(M_CHARCOAL, .309, .088, 1.26, .206, .082, .12, bevel=.004)
    card.add_box(M_RECESS, .309, .088, 1.3235, .186, .073, .007)
    pins = [[.309 + (i-2.5)*.029, y, 1.330] for y in (.081, .109) for i in range(6)]
    sense = [[.309 + (i-1.5)*.022, .060, 1.330] for i in range(4)]
    card.add_boxes_grid(M_BRASS, np.array(pins, np.float32), .016, .016, .006)
    card.add_boxes_grid(M_BRASS, np.array(sense, np.float32), .011, .006, .006)
    vrms = np.array([[x, 0.072, 0.64] for x in np.linspace(-0.32, 0.32, 8)], dtype=np.float32)
    card.add_boxes_grid(M_CHARCOAL, vrms, 0.058, 0.050, 0.058)

    # Central CoWoS GH100 package + HBM3 regions (94 GB @ 3.9 TB/s) at z = -0.10
    pz = -0.10
    card.add_chamfer_box(M_SUBSTRATE, 0.0, 0.061, pz, 0.54, 0.028, 0.60, bevel=0.006)
    _add_mlcc_ring(card, 0.0, pz, 0.22, 0.25, y=0.082)
    card.add_box(M_CHARCOAL, 0.0, 0.080, pz, 0.40, 0.010, 0.46)
    card.add_chamfer_box(M_SILICON, 0.0, 0.096, pz, 0.22, 0.022, 0.32, bevel=0.004)
    _add_die_core_grid(card, 0.0, 0.107, pz, 0.195, 0.29, rows=4, cols=2, spine=True)
    for sx in (-0.155, 0.155):
        for sz in (pz - 0.11, pz, pz + 0.11):
            card.add_chamfer_box(M_SILICON, sx, 0.095, sz, 0.060, 0.020, 0.086, bevel=0.004)
            card.add_box(M_CHAMPAGNE, sx, 0.1085, sz, 0.046, 0.007, 0.068)

    ihs = card.child(
        f"{name}_ihs",
        translation=[0.0, 0.128, pz],
        extras={"kind": "ihs", "label": "GH100 封装顶盖", "travel": [0, 0, 0], "description": "覆盖 GH100 计算晶粒与 HBM3 区域的均热金属盖。", "source": source},
    )
    ihs.add_chamfer_box(M_SILVER, 0.0, 0.0, 0.0, 0.46, 0.022, 0.52, bevel=0.006)
    ihs.add_text(M_CHARCOAL, f"GH100 NVL {idx_1based}", 0.0, 0.011, 0.0, height=0.036, thickness=0.007, plane="xz")

    cl = card.child(
        f"{name}_cooler",
        translation=[0.0, 0.148, -0.06],
        extras={"kind": "cooler", "label": "双槽直通被动散热器", "travel": [0, 0, 0], "description": "双槽全高被动导流鳍片与银色/香槟金阳极氧化导流外罩，露空顶部 3 组 NVLink 桥接金手指与尾部 16-pin 供电口。", "source": source},
    )
    cl.add_chamfer_box(M_COPPER, 0.0, 0.012, -0.04, 0.58, 0.022, 1.52, bevel=0.006)
    fin_xs = np.linspace(-0.36, 0.36, 16)
    cl.add_boxes_grid(M_SILVER, np.array([[x, 0.105, 0.0] for x in fin_xs], dtype=np.float32), 0.012, 0.164, 2.44)
    cl.add_chamfer_box(M_SILVER, 0.0, 0.200, 0.0, card_w * 0.94, 0.024, 2.49, bevel=0.008)
    cl.add_chamfer_box(M_CHAMPAGNE, -0.14, 0.218, 0.0, 0.46, 0.012, 2.34, bevel=0.005)
    cl.add_text(M_CHARCOAL, "NVIDIA H100 NVL", -0.14, 0.224, 0.0, height=0.048, thickness=0.007, plane="xz")
    return card
