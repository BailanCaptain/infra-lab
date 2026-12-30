"""Ascend teaching models. See docs/hardware-models.md for figures and scope."""
import numpy as np

from assembly import chassis, drives, fan_wall, grille, part, pcb, power
from glb_core import (
    M_BRASS, M_CHARCOAL, M_COOLANT, M_COPPER, M_CREAM, M_IVORY, M_MOSS,
    M_PCB, M_RECESS, M_SAGE, M_SILVER, M_VERMILION,
)
from parts_lib import PCIE_SLOT_Z, PCIE_TIP_X, add_qsfp_bank, build_host_board, build_oam_module, build_pcie_300i_duo_card


def _busbar(root, length, z):
    bus = part(root, "bus", "供电铜排", "铜排和绝缘支撑为供电路径示意。", (0, .063, z), (0, .28, 0))
    for x in (-.42, .42):
        bus.add_box(M_COPPER, x, .023, 0, .14, .046, length)
        for end in (-1, 1):
            bus.add_box(M_CHARCOAL, x, .055, end * (length / 2 - .12), .19, .018, .21)
            bus.add_cylinder(M_BRASS, x, .073, end * (length / 2 - .12), .038, .038, .018)


def _atlas_a2_front(root, front):
    # Atlas 800T A2, figs. 2-1, 2-6, 2-9. The two disk packs replace fan bays
    # at the *ends of the top row*. Move the whole cassette before the disks.
    frame = part(root, "intake", "前部风扇与硬盘框", "上排两侧为盘笼，中间三组风扇。下排五组风扇。",
                 (0, 0, front), (0, .54, 1.88), exterior=True)
    for y in (.065, .874, 1.683):
        frame.add_box(M_SILVER, 0, y, -.33, 4.19, .025, .64)
    for x in (-2.137, 2.137):
        frame.add_chamfer_box(M_CHARCOAL, x, .865, -.06, .093, 1.626, .12, .006)
    for i, mat in enumerate((M_MOSS, M_IVORY, M_VERMILION, M_VERMILION)):
        frame.add_cylinder(mat, -2.137, 1.58 - i * .122, .01, .034, .034, .02, axis="z", segs=10)
    for x in (2.116, 2.16):
        frame.add_box(M_PCB, x, 1.57, .016, .032, .106, .032)
    frame.add_chamfer_box(M_SILVER, 2.137, 1.29, .012, .085, .19, .024, .005)
    frame.add_box(M_RECESS, 2.137, 1.29, .03, .053, .144, .012)
    fan_wall(frame, "前置风扇 ×8", (0, 0, 0),
             [(.466, [-1.66, -.83, 0, .83, 1.66]), (1.279, [-.83, 0, .83])],
             .748, .77, (0, 0, 0))
    xs = [sign * 1.66 + i * .162 for sign in (-1, 1) for i in range(-2, 3)]
    drives(frame, "2.5 英寸盘位 ×10", "从正面看，左侧为 0–4，右侧为 5–9。本图选用 4 SATA + 6 NVMe 方案。",
           (0, 0, 0), [(1.279, xs)], .153, .739, 1.07, (0, 0, 1.22))


def _a2_riser(node, cx, width, half_height):
    # User guide figs. 2-10 to 2-12, seen from -Z. Each assembly has
    # two card edge sockets, then three Slimline connectors in the lowest row.
    grille(node, cx, .081, 0, width, .588)
    for y in (-.084, .085, .254):
        node.add_box(M_CHARCOAL, cx, y, -.031, width * .85, .132, .036)
        node.add_box(M_SILVER, cx, y, -.057, width * .82, .099, .016)
    x = cx - .42 * width
    node.add_box(M_PCB, x, .08, .608, .026, .52, 1.144)
    node.add_chamfer_box(M_SILVER, x, .358, .624, .11, .036, 1.176, .006)
    node.add_chamfer_box(M_SILVER, cx + width * .02, .358, .156, width * .78, .036, .24, .006)
    for y in (.254, .085):
        node.add_box(M_IVORY, x + .070, y, .575, .114, .092, .892)
        for z, length in ((.202, .107), (.642, .706)):
            node.add_box(M_RECESS, x + .133, y, z, .012, .028, length)
    for z in (.353, .622, .891):
        node.add_box(M_IVORY, x + .073, -.084, z, .12, .088, .209)
        node.add_box(M_RECESS, x + .139, -.084, z, .012, .036, .158)
    if half_height:
        node.add_box(M_IVORY, x + .074, .107, 1.096, .122, .158, .124)
        for y in (.056, .107, .158):
            for dx in (.048, .101):
                node.add_box(M_RECESS, x + dx, y, 1.164, .039, .039, .012)


def _a2_service_panel(node):
    # Fig. 2-4 and table 2-3. No optional SFP28 card in this example.
    y = -.294
    grille(node, .766, y, -.015, .846, .144, pitch=.074)
    node.add_box(M_SILVER, -.454, y, .033, 1.53, .146, .114)
    for x in (.196, .036, -.670, -.824, -.978, -1.132):
        node.add_box(M_CHARCOAL, x, y, -.042, .142, .127, .036)
        node.add_box(M_RECESS, x, y, -.066, .115, .098, .012)
        node.add_box(M_BRASS, x, y - .033, -.078, .091, .015, .012)
        if x != .036:  # RJ45 serial has no Ethernet link indicator.
            node.add_box(M_MOSS, x + .053, y + .059, -.066, .022, .012, .012)
    node.add_chamfer_box(M_COOLANT, -.244, y, -.046, .221, .122, .044, .009)
    node.add_box(M_RECESS, -.244, y, -.074, .154, .077, .012)
    for dy in (-.036, .036):
        node.add_box(M_RECESS, -.490, y + dy, -.041, .133, .047, .034)
        node.add_box(M_COOLANT, -.490, y + dy, -.064, .104, .014, .012)


def _atlas_a2_rear(root, rear):
    # Looking at -Z, chassis -X appears on the right (fig. 2-3).
    power(root, -1.276, 1.312, rear, 4, 1.764, .713, 1.643, (0, 2.54, -3.03))
    # Fig. 2-3 shows the six blanks. Tables 2-5 and 2-9 give the usable slots by disk option.
    risers = part(root, "io", "PCIe Riser 与管理口",
                  "上方两组各有三片挡板。本例采用 4 SATA + 6 NVMe，只有 Slot 1 和 Slot 2 可装 PCIe 标卡。"
                  "翻到内侧，每组最下方是三个 Slimline 连接器。下方管理区从左到右为选配卡空位、管理口与串口、VGA、两个 USB 和四个板载网口。",
                  (.91, 1.29, rear), (0, 2.54, -3.03), exterior=True)
    _a2_riser(risers, .548, 1.285, half_height=False)
    _a2_riser(risers, -.73, .978, half_height=True)
    _a2_service_panel(risers)
    root.add_box(M_SILVER, 0, .885, rear + .21, 4.32, .059, .41)
    grille(root, 0, .656, rear + .026, 4.31, .383, pitch=.083)
    nic = part(root, "network", "参数面接口卡 ×4", "后视从左到右为 FLEX IO B1 至 B4，每张有两个 200GE 参数面接口。",
               (0, .250, rear), (0, 0, -2.18), ports=[])
    for cx in (1.604, .535, -.535, -1.604):
        nic.add_chamfer_box(M_SILVER, cx, 0, .043, 1.028, .351, .086, .005)
        nic.add_box(M_PCB, cx, -.073, .574, .925, .025, .962)
        nic.add_chamfer_box(M_CHARCOAL, cx, .016, .648, .32, .152, .342, .008)
        xs = [cx + .163, cx - .163]
        add_qsfp_bank(nic, xs, [0], -.026, .27, .124)
        nic.extras["ports"].extend([[x, 0, -.052] for x in xs])
        nic.add_box(M_COOLANT, cx + .397, 0, -.012, .081, .134, .024)


def atlas_a2():
    source = "https://e.huawei.com/cn/products/computing/ascend/atlas-800t-a2"
    root = chassis("Atlas_800T_A2", "ATLAS 800T A2", source, "ascend", 4, 1.75, 7.9,
                   cpuCount=4, dimmCount=32, acceleratorCount=8, fanCount=8, psuCount=4, driveCount=10)
    board = part(root, "board", "NPU 载板", "从机箱正面向内俯视，近排从左到右为 NPU4 至 1，靠网卡一排为 NPU8 至 5。编号采用 iBMC 物理位置。",
                 (0, .179, .10), (0, 1.38, .32), name="Atlas_800T_A2_accelerator_board")
    pcb(board, 4.17, 5.04)
    for x in (-1.53, -.51, .51, 1.53):
        board.add_box(M_BRASS, x, .051, 0, .028, .010, 4.14)
        for z in (-1.15, 1.02):
            board.add_box(M_IVORY, x, .075, z, .64, .042, .12)
        board.add_box(M_CHARCOAL, x, .084, -2.29, .68, .076, .16)
        board.add_box(M_BRASS, x, .128, -2.29, .61, .012, .065)
    # WP v16 figs. 4-19/20: rotate the silkscreen 180° so J2001–4
    # face the rear (-Z). Keep logical IDs and deployment anchors intact.
    for i in range(8):
        npu = build_oam_module(
            board, f"{board.name}_npu{i}", "npu", f"NPU 模组 {i+1}",
            (1.5 - i % 4) * 1.02, .095, 1.02 if i < 4 else -1.15, "910b",
            f"iBMC NPU{i+1}，对应 npu-smi ID {i}。昇腾 910B 系列。提起散热器和顶盖可观察计算与 HBM 区域，色块数不代表物理堆叠数。",
            source, i+1,
        )
        npu.extras.update(slot=i+1, logicalId=i)
    _busbar(root, 5.24, -.25)
    # CPU board sits above the accelerator carrier (figs. 1-2, 2-21).
    build_host_board(root, root.name, [0, 1.081, -.354], 4, source, board_z=3.76, cooler_h=.297,
                     cpu_order=(1, 2, 4, 3),  # WP v16 figs. 4-17 and 4-21
                     travel=(0, 3.68, -1.15))
    _atlas_a2_front(root, 3.95)
    _atlas_a2_rear(root, -3.95)
    return root


def _a3_risers(io):
    # Atlas 800I A3 WP v07, figs. 6-44 to 6-47 and §6.7.2.
    # Riser 3 has two visible positions but supports only slot 5.
    layouts = (
        (-1.278, 1.149, [1, 2], "全高半长。槽 1 接 CPU3，支持 ×16。槽 2 接 CPU4，支持 ×8。"),
        (-.158, .634, [3, 4], "半高半长。槽 3、4 分别接 CPU3、CPU4，均为 ×8。"),
        (1.009, 1.149, [5], "全高全长双槽卡。仅槽 5 可用，接 CPU1，支持 ×16。槽 6 不支持另装一张卡。"),
    )
    for number, (y, height, slots, desc) in enumerate(layouts, 1):
        title = "Riser " + str(number) + " · 槽 " + " / ".join(map(str, slots))
        riser = part(io, "riser", title, desc, (.534, y, 0), (0, 0, 1.18 + .19 * number),
                     name=f"A3_Riser_{number}", activeSlots=slots, exterior=True)
        grille(riser, 0, 0, .006, .49, height, front=True, pitch=.078, frame=M_CHARCOAL)
        riser.add_box(M_PCB, 0, -height/2+.058, -.8195, .474, .034, 1.579)
        riser.add_box(M_SILVER, .246, 0, -.795, .018, height-.036, 1.53)
        for x in (-.103, .103):
            riser.add_box(M_IVORY, x, -height/2+.118, -.654, .084, .086, .892)
            for z, length in ((-.295, .107), (-.748, .706)):
                riser.add_box(M_RECESS, x, -height/2+.167, z, .026, .012, length)
            riser.add_box(M_CHARCOAL, x, 0, .038, .163, height-.064, .04)
            holes = [[x, yy, .066] for yy in np.arange(-height/2+.096, height/2-.075, .092)]
            riser.add_boxes_grid(M_SILVER, np.array(holes, np.float32), .104, .041, .016)
        riser.add_box(M_CHARCOAL, 0, height/2+.069, .015, .49, .138, .096)
        riser.add_box(M_SILVER, 0, height/2+.069, .072, .206, .036, .018)


def _a3_face(root):
    """Fig. 2-3. Network and I/O are inserted from +Z. Drawers slide in from -Z."""
    nic = part(root, "network", "灵衢总线板 ×3 与混合板 ×1",
               "前三块板各有两颗总线交换芯片，各引出 16 个光口。第四块是混合板，上半部 4 颗 CDR 接 8 个 RoCE 口，下半部一颗总线交换芯片接 8 个灵衢口。",
               (-.864, 2.193, 4.50), (0, .57, 1.86), ports=[], fabricPorts=[])
    for index in range(4):
        cx = (index - 1.5) * .647
        # Four vertical boards, two switches each except for the hybrid board.
        nic.add_box(M_PCB, cx - .263, 0, -1.315, .037, 4.07, 2.52)
        for side in (-1, 1):
            cy = side * 1.035
            if index != 3 or side == -1:
                nic.add_chamfer_box(M_COPPER, cx - .141, cy, -1.49, .207, .91, .87, .01)
                fins = [[cx + .078, cy + d, -1.49] for d in np.linspace(-.43, .43, 13)]
                nic.add_boxes_grid(M_SILVER, np.array(fins, np.float32), .23, .022, .86)
            else:
                # WP v07 §6.6.2, fig. 6-39. Four CDR devices, separate
                # from the seventh fabric switch on the lower half.
                for yy in (.67, 1.40):
                    for zz in (-1.23, -1.77):
                        nic.add_box(M_CHARCOAL, cx - .152, yy, zz, .185, .51, .42)
                        fins = [[cx + .013, yy + d, zz] for d in np.linspace(-.229, .229, 8)]
                        nic.add_boxes_grid(M_SILVER, np.array(fins, np.float32), .145, .019, .407)
            grille(nic, cx - .139, cy, 0, .316, 2.02, front=True, pitch=.078, frame=M_CHARCOAL)
            nic.add_box(M_CHARCOAL, cx + .16, cy, -.035, .278, 2.02, .07)
            nic.add_box(M_SILVER, cx + .283, cy, .026, .027, 1.79, .052)
            is_roce = index == 3 and side == 1
            ys = [cy + (j - 3.5) * .217 for j in range(8)]
            add_qsfp_bank(nic, [cx + .139], ys, .028, .207, .143,
                          tab_mat=M_VERMILION if is_roce else M_COOLANT, facing_front=True)
            group = "ports" if is_roce else "fabricPorts"
            nic.extras[group].extend([[cx + .139, y, .054] for y in ys])
            nic.add_chamfer_box(M_IVORY, cx + .27, cy + .906, .056, .041, .18, .06, .005)
    io = part(root, "io", "前置 IO 框", "右侧 IO 框含 10 个盘位、三个转接模组和管理接口。上部有 VGA、2 个 USB、2 个管理网口和 2 个调试串口。下部灵活 IO 为假面板。",
              (1.326, 2.192, 4.50), (0, .57, 1.86), exterior=True)
    io.add_box(M_PCB, -.030, 0, -1.255, .049, 4.13, 2.42)
    grille(io, -.15, 0, .006, .337, 4.13, front=True, pitch=.084, frame=M_CHARCOAL)
    _a3_risers(io)
    # Fig. 6-3 and table 6-2. The lower Flex IO blank is not a bank
    # of live connectors. The upper two RJ45 pairs serve distinct roles.
    for j in range(4):
        y = .511 + j * .158
        io.add_box(M_SILVER, .169, y, -.013, .149, .143, .15)
        io.add_box(M_RECESS, .169, y, .071, .115, .099, .018)
        io.add_box(M_BRASS, .169, y-.034, .087, .086, .014, .014)
        if j >= 2:
            io.add_box(M_MOSS, .229, y+.058, .07, .016, .013, .016)
    for y in (1.113, 1.228):
        io.add_box(M_SILVER, .169, y, -.019, .163, .081, .144)
        io.add_box(M_RECESS, .169, y, .061, .135, .051, .016)
    io.add_chamfer_box(M_SILVER, .169, 1.465, 0, .13, .285, .123, .012)
    io.add_box(M_COOLANT, .169, 1.465, .069, .083, .204, .015)
    io.add_box(M_CHARCOAL, .169, -1.287, -.015, .165, .817, .088)
    for y in np.linspace(-1.6, -.979, 6):
        io.add_box(M_SAGE, .169, y, .036, .123, .036, .014)
    for x, mat in ((.22, M_MOSS), (.31, M_VERMILION), (.40, M_IVORY)):
        io.add_box(mat, x, 1.966, .049, .048, .054, .098)
    drives(io, "2.5 英寸盘位 ×10", "最下方 0、1 为 SATA 盘位。上方 2–9 为 NVMe 盘位。",
           (-.59, -.18, 0), [(i * .744, [-.104, .104]) for i in range(-2, 3)],
           .185, .699, 1.10, (0, 0, 1.10))


def _laac(drawer, number):
    # Fig. 2-18. Two cold plates, two pumps, a radiator and a reservoir
    # belong to *one* NPU drawer. Tubes are illustrative closed loops.
    plate_size = [.825, .142, 1.05]
    cooling = part(drawer, "cooling", f"A{number} 抽屉 · LAAC",
                   "两块冷板各夹在一对模组之间。泵驱动冷却液循环，热量经散热排和后部风扇排出。",
                   (0, .631, .044), (0, .275, 0), plateSize=plate_size, plateCenters=[])
    for side in (-1, 1):
        x = side * .988
        cooling.extras["plateCenters"].append([x, 0, 0])
        cooling.add_chamfer_box(M_COPPER, x, 0, 0, *plate_size, .014)
        cooling.add_box(M_SILVER, x, 0, -.612, .744, .124, .174)
        cooling.add_cylinder(M_CHARCOAL, x, 0, -1.168, .251, .25, .357, segs=18)
        cooling.add_cylinder(M_BRASS, x, .209, -1.168, .205, .205, .061, segs=18)
        for dx, mat in [(-.21, M_COOLANT), (.21, M_VERMILION)]:
            cooling.add_tube(mat, [(x + dx, 0, -.69), (x + dx, 0, -.85),
                                  (x + dx * 1.16, 0, -1.374), (x + dx * 1.25, 0, -1.653)], .04)
    cooling.add_chamfer_box(M_CHARCOAL, 0, 0, -1.95, 3.96, .788, .644, .01)
    fins = [[x, 0, -1.952] for x in np.linspace(-1.91, 1.91, 61)]
    cooling.add_boxes_grid(M_SILVER, np.array(fins, np.float32), .022, .858, .695)
    cooling.add_chamfer_box(M_SAGE, 0, 0, -2.502, 3.96, .625, .382, .02)
    cooling.add_box(M_COOLANT, 0, .328, -2.502, 3.26, .031, .082)


def _a3_cabletray(drawer, top, is_cpu):
    # Figs. 2-15 and 2-27. The boards at the front mate with separate
    # upper/lower cable trays. Frames leave both centre cutouts open.
    y = (.88 if top else .265) if is_cpu else (.976 if top else .287)
    face = "上" if top else "下"
    # Separate the upper BTB comb far enough to see it leave the module.
    travel = (.48 if top else .06) if is_cpu else (.70 if top else 0)
    tray = part(drawer, "bus", f"{drawer.extras['drawer']} · {face}层线缆托架",
                "抽屉通过上下两层线缆托架接入前置总线板和 IO 框，连接位置与线缆走向为示意。",
                (0, y, .044), (0, travel, 0), name=f"{drawer.name}_tray_{int(top)}")
    tray.add_chamfer_box(M_SILVER, 0, 0, 2.358, 4.08, .138, .617, .012)
    for i in range(4):
        x = -.864 + (i - 1.5) * .647
        tray.add_chamfer_box(M_CHARCOAL, x, 0, 2.754, .539, .234, .187, .012)
        for row in (-.044, .044):
            tray.add_box(M_SILVER, x, row, 2.861, .41, .044, .027)
    for cx in (.79, 1.62):
        tray.add_box(M_CHARCOAL, cx, 0, 2.767, .57, .214, .204)
    if is_cpu:
        for cx in (-1.45, -.55, .55, 1.45):
            tray.add_box(M_CHARCOAL, cx, 0, 1.929, .606, .148, .29)
        return
    for x in (-.988, .988):
        for side in (-1, 1):
            cx = x + side * .521
            tray.add_box(M_SILVER, cx, 0, .661, .132, .097, 2.78)
            tray.add_box(M_CHARCOAL, cx, 0, 1.418, .113, .126, 1.292)
            for dz in (1.07, 1.75):
                tray.add_box(M_SILVER, cx, 0, dz, .144, .159, .066)
            # Contact comb on the side that faces the BTB connector bank.
            for z in np.linspace(-.48, .48, 6):
                tray.add_box(M_CHARCOAL, cx - side * .076, -.036 if top else .036, z, .094, .040, .133)
        # Clear the module's end fasteners. Only the contact comb mates with it.
        tray.add_box(M_SILVER, x, .016 if top else -.016, -.665, .91, .094, .126)
        tray.add_box(M_SILVER, x, 0, .774, .91, .094, .082)


def _a3_drawer(root, tier):
    tag = ("A1", "K", "A2")[tier]
    is_cpu = tag == "K"
    label = "K · CPU 抽屉" if is_cpu else f"{tag} · NPU 抽屉"
    desc = ("上下两块 CPU 基础板，每板两颗处理器、32 个内存插槽。" if is_cpu else
            "四个 NPU 模组两两相对。每对共用一块中间冷板，后侧风扇为本抽屉散热。")
    drawer = part(root, "drawer", label, desc, (0, .064 + tier * 1.303, -.991),
                  [(2.48, 1.04, -.14), (-2.54, 2.24, -.79), (.83, 3.5, -1.72)][tier],
                  name=f"A3_{tag}", drawer=tag)
    drawer.add_chamfer_box(M_SILVER, 0, .024, .041, 4.274, .048, 5.352, .009)
    for x in (-2.123, 2.123):
        drawer.add_box(M_SILVER, x, .294, .052, .029, .49, 5.30)
    # Fan release bar and drawer handles at the rear.
    grille(drawer, 0, 1.081, -3.503, 4.246, .257)
    drawer.add_box(M_CHARCOAL, 0, .099, -3.477, 4.25, .068, .077)
    for x in (-1, 1):
        drawer.add_box(M_IVORY, x, .099, -3.551, 1.47, .057, .071)
        drawer.add_box(M_VERMILION, x, .099, -3.5975, .195, .035, .023)
    fan_wall(drawer, f"{tag} 抽屉 · 后置风扇 ×5", (0, 0, -3.509),
             [(.545, [-1.694, -.847, 0, .847, 1.694])], .766, .697, (0, 0, -1.085), rear=True)
    # Fan backplane and stiffening cross-member.
    drawer.add_box(M_PCB, 0, .98, -2.762, 4.061, .152, .025)
    drawer.add_box(M_SILVER, 0, 1.139, -2.734, 4.19, .068, .151)
    for top in (True, False):
        _a3_cabletray(drawer, top, is_cpu)
    if is_cpu:
        for i in (0, 1):
            host = build_host_board(drawer, f"K_{i+1}", (0, .699 - i * .614, .025), 2, root.extras["source"],
                                    ddr5=True, board_z=3.71, cooler_h=.204, half_populated=True,
                                    cpu_offset=i*2, cpu_order=(2, 1), travel=(0, .48 if not i else .06, 0))
            host.extras.update(label=f"K · CPU 基础板 {i+1}（{'下' if i else '上'}层）")
            for cpu in host.children:
                if cpu.extras["kind"] == "cpu":
                    cpu.extras["travel"] = [0, .17, 0]
        return
    number = 1 if tier == 0 else 2
    board = part(drawer, "board", f"{tag} · NPU 模组 ×4",
                 "从后侧观察，左右各有一对上下相对的模组。两侧通过线缆托架连接前置总线板。",
                 (0, 0, .044))
    # Fig. 2-16 / table 2-3. From the rear +X is left (slots 3 and 4).
    for slot, acu in enumerate(([3,4,7,8] if number == 1 else [1,2,5,6]), 1):
        top = slot % 2 == 1
        x = .988 if slot > 2 else -.988
        npu = build_oam_module(
            board, f"Atlas_800I_A3_npu{acu-1}", "npu", f"{tag} · ACU{acu}（{'上' if top else '下'}）",
            x, .873 if top else .389, 0, "a3_dual",
            f"{tag} 抽屉 Slot {slot}，iBMC 编号 ACU{acu}，对应逻辑 ID {acu*2-2}、{acu*2-1}。每模组最多 128 GB，带宽上限为 2 × 1600 GB/s。",
            root.extras["source"], acu)
        if top:
            npu.rotation = [0, 0, 1, 0]
        npu.extras.update(travel=[0, .55 if top else 0, 0], slot=slot, acu=acu)
    # Two low-speed transfer boards and their shielded connectors.
    for x in (-.976, .976):
        board.add_box(M_PCB, x, .58, 1.467, 1.667, .038, .632)
        for dx in (-.625, -.386, .386, .625):
            board.add_box(M_SILVER, x + dx, .672, 1.464, .158, .146, .264)
        board.add_chamfer_box(M_CHARCOAL, x, .637, 1.453, .43, .076, .316, .008)
    _laac(drawer, number)


def atlas_a3():
    source = "https://e.huawei.com/cn/products/computing/ascend/atlas-800i-a3"
    # WP v07 table 7-3 gives both panel depth and overall depth. The
    # distribution of the extra 20 mm between front/rear grips is illustrative.
    root = chassis("Atlas_800I_A3", "ATLAS 800I A3", source, "ascend", 10, 4.42, 9.0, cutaway=True,
                   handle_depth=.10, overallDepth=9.20,
                   cpuCount=4, dimmCount=32, dimmSlots=64, acceleratorCount=8, fanCount=15, psuCount=6,
                   driveCount=10, visibleDevices=16)
    for tier in (2, 1, 0):
        _a3_drawer(root, tier)
    power(root, 0, 4.168, -4.50, 6, 4.29, .388, 2.326, (0, 5.16, -2.08), dual=True, handle_depth=.10)
    _a3_face(root)
    return root


def _3000_rear(root, rear):
    # WP v17 figs. 5-10, 5-11 and 5-24. From behind, +X is left.
    # Slots 7/8 are covers above the two power supplies, not two more Duos.
    power(root, -1.484, .226, rear, 2, 1.315, .348, 1.967, (0, 0, -3.33))
    for y in (.488, .691):
        grille(root, -1.484, y, rear, 1.301, .167, pitch=.064)
    network = part(root, "network", "灵活 IO 卡与管理接口",
                   "从后面板看，下沿左侧为四个 GE 电口，中间是管理口、调试串口、VGA 和两个 USB，右侧为四个光口。网卡为选配示例。",
                   (.609, .119, rear), (0, .62, -2.71), ports=[], exterior=True)
    network.add_box(M_SILVER, 0, 0, .028, 2.79, .146, .056)
    for x in (-.972, .972):
        network.add_box(M_PCB, x, -.036, .536, .758, .027, .96)
    for x in (1.216, 1.06, .904, .748, .426, .264):
        network.add_box(M_CHARCOAL, x, 0, -.019, .143, .124, .038)
        network.add_box(M_RECESS, x, 0, -.044, .115, .096, .012)
        network.add_box(M_BRASS, x, -.035, -.056, .088, .013, .012)
        if x > .5:
            network.extras["ports"].append([x, 0, -.062])
    network.add_chamfer_box(M_COOLANT, 0, 0, -.02, .217, .105, .04, .009)
    network.add_box(M_RECESS, 0, 0, -.046, .16, .064, .012)
    for y in (-.033, .033):
        network.add_box(M_RECESS, -.266, y, -.027, .135, .049, .054)
        network.add_box(M_COOLANT, -.266, y, -.060, .109, .013, .012)
    for x in (-.748, -.904, -1.06, -1.216):
        network.add_box(M_CHARCOAL, x, 0, -.02, .151, .113, .04)
        network.add_box(M_RECESS, x, 0, -.048, .129, .081, .016)
        network.add_box(M_MOSS, x, -.04, -.062, .073, .017, .012)
        network.extras["ports"].append([x, 0, -.056])


def atlas_3000():
    source = "https://e.huawei.com/cn/products/computing/ascend/atlas-800-inference-3000"
    root = chassis("Atlas_800_3000", "ATLAS 800 3000", source, "ascend", 2, .861, 7.9,
                   cpuCount=2, dimmCount=32, acceleratorCount=4, visibleDevices=8,
                   fanCount=4, psuCount=2, driveCount=12)
    drives(root, "3.5 英寸盘位 ×12", "选择 12 个 3.5 英寸 SAS/SATA 盘位的背板方案。盘托按三排四列示意。",
           (0, .425, 3.95), [(y, [-1.542, -.514, .514, 1.542]) for y in (-.251, 0, .251)],
           1.016, .231, 1.478, (0, .65, 2.67))
    # Front side panels, fig. 5-1. USB and VGA sit outside the drive cage.
    for x in (-2.12, 2.12):
        root.add_box(M_CHARCOAL, x, .427, 3.897, .124, .762, .106)
    for x in (2.091, 2.149):
        root.add_box(M_RECESS, x, .676, 3.962, .048, .134, .024)
        root.add_box(M_COOLANT, x, .676, 3.98, .014, .108, .012)
    root.add_chamfer_box(M_SILVER, 2.12, .409, 3.966, .101, .193, .032, .006)
    root.add_box(M_RECESS, 2.12, .409, 3.989, .079, .157, .014)
    for i, mat in enumerate((M_MOSS, M_IVORY, M_COOLANT, M_VERMILION)):
        root.add_cylinder(mat, -2.12, .68-i*.103, 3.96, .031, .031, .02, axis="z", segs=10)
    fan_wall(root, "热插拔风扇 ×4", (0, 0, 2.286), [(.414, [-1.557, -.519, .519, 1.557])],
             .671, .598, (0, 1.56, .63), intake=False)
    build_host_board(root, root.name, (0, .106, .161), 2, source, board_z=2.56, cooler_h=.281,
                     cpu_order=(2, 1), travel=(0, 2.48, .25))
    riser = part(root, "board", "PCIe 转接框",
                 "本例参考 02580179 转接卡的四卡配置，Slot 1、2、4、5 各装一张 Duo。其余挡板不代表可继续加装。",
                 (.609, .395, -2.59), (0, 1.385, -.32), name="Atlas_800_3000_riser_board")
    for bank, cx in enumerate((.709, -.709)):
        riser.add_box(M_PCB, cx + PCIE_TIP_X - .030, .11, 0, .028, .575, 2.35)
        riser.add_box(M_SILVER, cx, -.059, .219, 1.19, .052, 2.212)
        grille(riser, cx, -.112, -1.36, 1.175, .152, pitch=.071)
        for row, y in enumerate((.2032, 0)):
            index = 2 * bank + row
            slot = 3 * bank + row + 1
            riser.add_box(M_CHARCOAL, cx + PCIE_TIP_X + .0085, y + .026, PCIE_SLOT_Z, .049, .081, .892)
            card = build_pcie_300i_duo_card(riser, f"Atlas_800_3000_card{index}", index+1, cx, y, 0, source)
            card.extras.update(slot=slot, travel=[.106, .99 if not row else .31, 0], releaseFirst=True, exterior=True,
                               label=f"Atlas 300I Duo 推理卡 {index+1} · Slot {slot}")
    _3000_rear(root, -3.95)
    return root


def ascend_950(variant):
    assert variant in ("950dt", "950pr")
    sku = variant.upper()
    memory_count = 8 if variant == "950pr" else 4
    source = "https://public-download.obs.cn-east-2.myhuaweicloud.com/ascend/%E6%98%87%E8%85%BE950%20NPU%E6%9E%B6%E6%9E%84%E7%99%BD%E7%9A%AE%E4%B9%A6.pdf"
    root = chassis(f"Ascend_{sku}_Node", f"{sku} CONCEPT", source, "ascend", 4, 1.75, 8.24,
                   illustrative=True, cpuCount=4, dimmCount=32, acceleratorCount=8, fanCount=8,
                   psuCount=4, driveCount=8)
    board = part(root, "board", "八芯片教学载体",
                 "为比较八个设备的负载而作的展开示意。白皮书给出单芯片的封装与接口能力，未指定这块载板。",
                 (0, .175, -.467), (0, 1.38, .27), name=f"Ascend_{sku}_accelerator_board")
    for z in (-1.142, 1.142):
        board.add_chamfer_box(M_PCB, 0, .025, z, 4.148, .05, 1.976, .01)
        for side in (-1, 1):
            board.add_box(M_BRASS, 0, .055, z + side * .926, 3.768, .01, .024)
        for x in (-1.52, -.506, .506, 1.52):
            board.add_box(M_SILVER, x, .074, z, .685, .048, .75)
    for i in range(8):
        build_oam_module(board, f"Ascend_{sku}_npu{i}", "npu", f"{sku} 示意模组 {i+1}",
                         (i % 4 - 1.5) * 1.012, .095, 1.142 if i < 4 else -1.142, variant,
                         f"UMA 封装由 2 个 AI Die、2 个 IO Die 和 {memory_count} 个高速内存模块组成。外部模组与散热器为示意。",
                         source, i+1)
    _busbar(root, 4.64, -.416)
    build_host_board(root, root.name, (0, 1.115, -.343), 4, source, board_z=3.79, cooler_h=.245,
                     travel=(0, 3.68, -1.13))
    drives(root, "示意存储区", "教学机箱的可替换盘托，数量不对应特定机型。", (0, .298, 4.12),
           [(0, [(i-3.5)*.52 for i in range(8)])], .49, .414, 1.064, (0, 0, 1.98))
    fan_wall(root, "示意风扇墙", (0, 0, 3.012),
             [(y, [-1.522, -.507, .507, 1.522]) for y in (.436, 1.248)],
             .731, .676, (0, 1.49, .53), intake=False)
    grille(root, 0, 1.117, 4.12, 4.267, 1.087, front=True, pitch=.134)
    root.add_box(M_COPPER, 0, 1.606, 4.14, 4.099, .033, .02)
    root.add_box(M_CHARCOAL, 0, 1.113, 4.172, 2.85, .316, .071)
    root.add_text(M_CREAM, f"{sku}  CONCEPT", 0, 1.113, 4.208, .135, plane="xy")
    power(root, 0, .409, -4.12, 4, 4.253, .657, 1.281, (0, .606, -2.54), label="示意电源区")
    # No physical port count follows from 18 logical ports per chip.
    io = part(root, "network", "UB 互联示意区",
              "白皮书的 18 个端口是单芯片能力。此处仅表示整机对外通信，不指定物理光口数量和位置。",
              (0, 1.237, -4.12), (0, 2.387, -2.534), schematicExit=[0, 0, -.032])
    grille(io, 0, 0, 0, 4.25, .818)
    io.add_chamfer_box(M_CHARCOAL, 0, 0, -.037, 3.588, .386, .053, .006)
    for j, mat in enumerate([M_COOLANT, M_COPPER]):
        io.add_box(mat, 0, (j-.5)*.12, -.074, 3.35, .042, .021)
    return root
