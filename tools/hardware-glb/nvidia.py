"""DGX tray and PCIe teaching assemblies. See docs/hardware-models.md."""
import numpy as np

from assembly import (
    FRONT_HANDLE, GB_COUPLER_X, GB_DEPTH, GB_PORT_Y, PSU_HANDLE, chassis, console, drives, fan_wall,
    grille, m2, part, pcb, power,
)
from glb_core import (
    M_BRASS, M_CHAMPAGNE, M_CHARCOAL, M_COOLANT, M_COPPER, M_CREAM, M_MOSS,
    M_PCB, M_RECESS, M_SAGE, M_SILVER, M_VERMILION,
)
from parts_lib import (
    NVL_TAB_BASE, NVL_PITCH, NVL_TABS, PCIE_SLOT_Z, PCIE_TIP_X, add_osfp_bank, add_qsfp_bank,
    build_grace_superchip_cpu, build_host_board, build_oam_module,
    build_pcie_h100_nvl_card,
)


def _dgx_front(root, b200, front):
    # Service view with cosmetic bezel removed. 4 x 3 on H100 and 5 x 4
    # on B200. Neither the U.2 trays nor the console obscure the fan wall.
    rows = [1.039, 2.018, 2.997] if not b200 else [1.363, 2.214, 3.065, 3.916]
    cols = [-1.566, -.522, .522, 1.566] if not b200 else [-1.692, -.846, 0, .846, 1.692]
    fan_wall(root, f"前置风扇模组 ×{len(rows) * len(cols)}", (0, 0, front),
             [(y, cols) for y in rows], .81 if b200 else .943, .78, (0, 1.16, 1.95), dgx=True)
    # A rim around the service region, not a solid plate in front of the fans.
    for side in (-1, 1):
        root.add_box(M_CHAMPAGNE, side * 2.151, rows[0] + (rows[-1]-rows[0]) / 2,
                     front - .079, .041, 3.38 if b200 else 2.913, .155)
    root.add_box(M_CHARCOAL, 0, .287, front - .092, .741, .448, .183)
    console(root, .063, .241, front + .044, front=True, jacks=0)
    for j, mat in enumerate((M_MOSS, M_CHAMPAGNE, M_VERMILION)):
        root.add_box(mat, -.112 + j * .108, .418, front + .014, .049, .028, .029)
    if b200:
        root.add_chamfer_box(M_CHARCOAL, 0, .731, front - .079, 4.272, .396, .158, .012)
        root.add_text(M_CHAMPAGNE, "DGX B200", -1.474, .731, front, .114, plane="xy")
        root.add_box(M_CHAMPAGNE, 1.297, .727, front + .01, 1.314, .033, .02)
    drives(root, "U.2 数据盘 ×8", "前部两侧各四个 U.2 NVMe 盘位，中间为控制台。系统从独立的 M.2 启动。",
           (0, 0, front), [(y, [-1.675, -.816, .816, 1.675]) for y in (.173, .394)],
           .811, .198, 1.216, (0, 0, 2.265), M_CHAMPAGNE)


def _dgx_host(root, b200, rear):
    storage = "BlueField-3 DPU" if b200 else "双口 ConnectX-7"
    host = build_host_board(root, root.name, (0, .562, -.477), 2, root.extras["source"],
                            cpu_tag="XEON", cpu_desc="双路 Intel Xeon 主机处理器，连接 DDR5 内存与 PCIe 设备。",
                            ddr5=True, travel=(0, 1.24, .67), board_z=2.73, cooler_h=.436)
    host.extras.update(label="主板托盘 · 双路 Xeon", description="位于 GPU 托盘和电源之间。两颗 Xeon、32 根 DDR5 内存条，前部为计算网卡模组，后部为存储与管理卡。")
    host.add_chamfer_box(M_SILVER, 0, -.05, -.067, 4.261, .064, 6.05, .008)
    pos_z = rear + .477
    # Two interposer modules each group four single-port ConnectX-7 cards.
    cx = part(host, "nic", "两组 ConnectX-7 ×4", "两组各四张单口网卡。每两路连接到一个双路 OSFP 物理接口。",
              (0, .075, 2.404), (0, .446, 0))
    pcb(cx, 4.071, 1.672)
    for side in (-1, 1):
        cx.add_box(M_PCB, side * 1.041, .117, 0, 1.823, .027, 1.26)
        for i in range(4):
            x = side * (.369 + .442 * i)
            cx.add_chamfer_box(M_CHARCOAL, x, .209, 0, .381, .15, .81, .006)
            fins = [[x + off, .38, 0] for off in np.linspace(-.162, .162, 7)]
            cx.add_boxes_grid(M_SILVER, np.array(fins, np.float32), .02, .191, .75)
        # Leave the CX7 interposer at its rear edge, not through the area
        # swept by the card when lifted. Terminate below the OSFP PCB.
        for i, x in enumerate((.143, .429)):
            lane = side * (1.97 + i * .062)
            host.add_tube(M_COOLANT, [(side*x, .098, 1.568), (side*x, .098, 1.505),
                                     (lane, .152, 1.12+i*.095),
                                     (lane, .152, -1.18-i*.095), (side*x, .256, -2.285-i*.095),
                                     (side*x, .355, pos_z+1.307)], .019)
    # Keep the central cluster OSFP cages distinct from the storage risers.
    network = part(host, "network", "计算网络 · 4 个双路 OSFP",
                   "主板托盘后部中央的四个 OSFP 插口各承载两路 400 Gb/s，接入八张单口 ConnectX-7。",
                   (0, .498, pos_z), (0, .517, -1.48), ports=[])
    xs = [-.429, -.143, .143, .429]
    network.add_box(M_PCB, 0, -.11, .729, 1.224, .027, 1.342)
    grille(network, 0, .168, .009, 1.207, .164, pitch=.081)
    add_osfp_bank(network, xs, [0], -.023, .262, .126)
    network.extras["ports"] = [[x, 0, -.049] for x in xs]
    # Rear view: Slot 3 (100G NIC) at left, Slot 4 (M.2) at right.
    for i, x in enumerate((1.381, -1.381)):
        riser = part(host, "io", f"Riser {i+1} · {storage}",
                     f"下层是{storage}。上层安装" + ("100G 以太网卡。" if i == 0 else "两块 M.2 启动盘。"),
                     (x, .478, pos_z), (0, .514, -1.48), name=f"{root.name}_io{i}", exterior=True)
        riser.add_box(M_PCB, 0, -.111, .7725, 1.348, .034, 1.397)
        riser.add_chamfer_box(M_SILVER, 0, -.004, .037, 1.392, .232, .074, .005)
        add_qsfp_bank(riser, [-.155, .155], [0], -.024, .243, .119, tab_mat=M_COOLANT)
        riser.add_box(M_CHARCOAL, 0, -.023, .946, .51, .14, .358)
        grille(riser, 0, .238, .004, 1.394, .207)
        grille(riser, 0, -.152, .025, 1.393, .040, pitch=.08)
        if b200:
            # BlueField-3 remote management LAN beside its storage ports.
            riser.add_box(M_SILVER, -.486, 0, -.016, .182, .143, .049)
            riser.add_box(M_RECESS, -.486, 0, -.052, .142, .102, .023)
        # The upper card is a network adapter on the left and an M.2
        # carrier on the right, both attached to the vented bracket.
        riser.add_box(M_PCB, 0, .151, .692, 1.241, .026, 1.304)
        if i == 0:
            add_qsfp_bank(riser, [-.155, .155], [.238], -.033)
            riser.add_box(M_CHARCOAL, 0, .221, .822, .474, .114, .339)
        else:
            m2(riser, (0, .190, .796), 2)
    io = part(host, "io", "管理与控制台", "带外管理、主机网络、显示与维护接口示意。",
              (0, .155, pos_z), (0, .217, -1.48), exterior=True)
    io.add_box(M_SILVER, 0, 0, .028, 4.261, .29, .056)
    # USB and VGA on the left, BMC / LAN and controls in the middle,
    # serial on the right, viewed from the rear (-Z).
    for x, w, h in ((1.63, .153, .071), (1.408, .153, .071), (1.10, .228, .107),
                    (.504, .169, .142), (.282, .169, .142), (-1.333, .223, .106)):
        io.add_chamfer_box(M_RECESS, x, 0, -.018, w, h, .036, .007)
        io.add_box(M_PCB if x > 1.25 else M_BRASS, x, -.012, -.042, w * .729, .018, .012)
    for x, mat in ((.073, M_SAGE), (-.128, M_MOSS), (-.235, M_VERMILION)):
        io.add_cylinder(mat, x, 0, -.019, .032, .032, .038, axis="z", segs=10)
    io.add_box(M_CHARCOAL, -.478, 0, -.019, .369, .176, .038)
    for x, w in ((1.948, .314), (.798, .293), (-.941, .466), (-1.793, .566)):
        grille(io, x, 0, -.018, w, .158, pitch=.068)
    return host


def _dgx_gpu(root, b200):
    # H100 switches sit behind the two GPU rows. B200 switches separate them.
    model = "B200" if b200 else "H100"
    board = part(root, "board", f"{model} GPU 托盘",
                 "八个 SXM 模组分为两排，" + ("两颗 NVSwitch 位于两排之间。" if b200 else "四颗 NVSwitch 位于后方。"),
                 (0, 1.609, -.256), (0, 3.18, -.511), name=f"{root.name}_accelerator_board")
    pcb(board, 4.24, 6.498)
    for x in (-1.54, -.516, .516, 1.54):
        board.add_box(M_BRASS, x, .052, 0, .042, .012, 5.924)
    for i in range(8):
        z = (1.664 if i < 4 else -1.62) if b200 else (1.814 if i < 4 else -.342)
        x = (i % 4 - 1.5) * 1.046
        board.add_chamfer_box(M_CHARCOAL, x, .082, z, .816, .046, 1.278, .009)
        build_oam_module(board, f"{board.name}_gpu{i}", "gpu", f"{model} SXM 模组 {i+1}",
                         x, .103, z, "b200_sxm" if b200 else "h100_sxm5",
                         ("Blackwell 双计算晶粒，单 GPU 180 GB HBM3e。" if b200 else "Hopper GH100，单 GPU 80 GB HBM3。") +
                         "拆开散热器和顶盖，观察封装内的计算区和显存区。", root.extras["source"], i+1)
    switches = part(board, "nvswitch", f"NVSwitch ×{2 if b200 else 4}",
                    "托盘内互联交换芯片，连接八个 GPU 的 NVLink 链路。",
                    (0, .059, .019 if b200 else -2.141), (0, .76, 0))
    for x in ([-.905, .905] if b200 else [-1.501, -.503, .503, 1.501]):
        switches.add_chamfer_box(M_PCB, x, .026, 0, .796, .051, .756, .007)
        switches.add_chamfer_box(M_CHARCOAL, x, .115, 0, .691, .126, .672, .009)
        fins = [[x + offset, .407, 0] for offset in np.linspace(-.334,.334,13)]
        switches.add_boxes_grid(M_SILVER, np.array(fins, np.float32), .022, .451, .641)
        switches.add_box(M_CHAMPAGNE, x, .646, 0, .726, .027, .35)
        switches.add_text(M_CHARCOAL, "NVSW", x, .66, 0, .068)
    board.add_box(M_CHARCOAL, 0, .241, 3.091, 3.766, .379, .204)
    for x in np.linspace(-1.67, 1.67, 8):
        board.add_box(M_BRASS, x, .23, 3.21, .242, .229, .034)


def dgx(b200=False):
    model = "B200" if b200 else "H100"
    src = f"https://docs.nvidia.com/dgx/dgx{model.lower()}-user-guide/introduction-to-dgx{model.lower()}.html"
    # H100: use 14 inches (8U = 355.6 mm), reported as 356 mm rounded.
    height = 4.44 if b200 else 3.556
    # Both DGX user guides specify the *maximum*, including protrusions.
    depth = 8.971 - FRONT_HANDLE - PSU_HANDLE
    root = chassis(f"DGX_{model}", f"NVIDIA DGX {model}", src, "nvidia", 10 if b200 else 8, height, depth,
                   overallDepth=8.971,
                   cpuCount=2, dimmCount=32, acceleratorCount=8, nvswitchCount=2 if b200 else 4,
                   fanCount=20 if b200 else 12, psuCount=6, driveCount=8)
    rear = -depth / 2
    _dgx_gpu(root, b200)
    _dgx_host(root, b200, rear)
    _dgx_front(root, b200, -rear)
    power(root, 0, .264, rear, 6, 4.31, .413, 2.70, (0, .267, -2.18), label="3.3 kW 电源 ×6")
    # Upper exhaust face of the GPU tray, above the motherboard and PSU levels.
    panel = part(root, "lid", "GPU 托盘后盖", "展开时隐去后盖。", (0, 0, rear), name=f"{root.name}_vent")
    grille(panel, 0, (height + 1.44) / 2, .015, 4.302, height - 1.57, pitch=.083, frame=M_CHARCOAL)
    grille(panel, 0, height - .358, -.032, 3.255, .367, pitch=.072, frame=M_SAGE)
    panel.add_chamfer_box(M_SILVER, 0, 1.595, -.017, .511, .173, .041, .01)
    for x in (-.18, .18):
        panel.add_cylinder(M_CHAMPAGNE, x, 1.595, -.069, .062, .062, .084, axis="z", segs=10)
    return root


def _gb200_front(root, front):
    storage = part(root, "io", "存储与管理 · BlueField-3 ×2",
                   "上排为两侧的存储和管理网络。中间数据盘右边为带外管理和维护接口。",
                   (0, .304, front), (0, .88, .636), exterior=True)
    for sign in (-1, 1):
        x = sign * 1.498
        storage.add_box(M_PCB, x, -.066, -.7455, 1.04, .024, 1.399)
        for dx, width in ((-.513, .143), (.409, .36)):
            grille(storage, x + dx, 0, -.018, width, .165, front=True, pitch=.048, frame=M_CHAMPAGNE)
        storage.add_box(M_SILVER, x - .347, .008, -.012, .179, .132, .039)
        add_qsfp_bank(storage, [x-.117, x+.117], [0], .025, .195, .097, tab_mat=M_CHAMPAGNE, facing_front=True)
        storage.add_box(M_CHARCOAL, x, .002, -.93, .505, .112, .482)
        storage.add_box(M_RECESS, x - .347, .008, .019, .139, .104, .023)
        storage.add_box(M_PCB, x, -.066, -1.829, .792, .024, .768)
        for side in (-1, 1):
            storage.add_box(M_SILVER, x + side*.541, -.091, -1.726, .042, .293, 2.242)
        for offset in (-.182, .182):
            storage.add_box(M_CHARCOAL, x + offset, -.019, -1.777, .241, .070, .303)
        fins = [[x + dx, .067, -.947] for dx in np.linspace(-.205, .205, 9)]
        storage.add_boxes_grid(M_CHAMPAGNE, np.array(fins, np.float32), .018, .022, .428)
    storage.add_box(M_SILVER, .635, -.09, -.061, .35, .327, .122)
    storage.add_box(M_RECESS, .606, -.061, .012, .148, .117, .024)
    storage.add_box(M_MOSS, .696, .037, .024, .035, .028, .048)
    for y in (-.212, -.167):
        storage.add_box(M_CHARCOAL, .613, y, .019, .144, .031, .038)
    # Two ports on each *lower* outer bank, separate from the BlueField-3 ports.
    nic = part(root, "network", "计算网络 · 4 × 400G",
               "正面两侧下排为四个 ConnectX-7 计算网络接口，每张卡一路 400 Gb/s。",
               (0, .114, front), (0, .31, .636), ports=[])
    for sign in (-1, 1):
        xs = [sign*1.263, sign*1.786]
        add_osfp_bank(nic, xs, [0], .026, .289, .118, facing_front=True, dual=False)
        nic.extras["ports"].extend([[x, 0, .052] for x in xs])
        for x in xs:
            # Stop the PCB at the connector face so it cannot catch the fixed
            # cable when the front bank rises over the handles.
            nic.add_box(M_PCB, x, -.067, -.973, .445, .027, 1.785)
            nic.add_box(M_CHARCOAL, x, 0, -.437, .215, .088, .176)
            nic.add_box(M_CHARCOAL, x, -.018, -1.81, .331, .061, .119)
        if sign < 0:
            nic.add_box(M_RECESS, -1.029, 0, .004, .126, .113, .028)
        else:
            grille(nic, 1.005, 0, -.018, .19, .151, front=True, pitch=.049, frame=M_CHAMPAGNE)
        for dx, width in ((1.524, .208), (2.015, .144)):
            grille(nic, sign*dx, 0, -.018, width, .151, front=True, pitch=.049, frame=M_CHAMPAGNE)
    drives(root, "E1.S 缓存盘 ×4", "四个 E1.S NVMe 盘托在前面板中部。M.2 系统盘位于托盘内部。",
           (-.192, .222, front), [(0, [-.464, -.155, .155, .464])],
           .281, .34, 1.164, (0, .433, 2.761), M_CHAMPAGNE)
    for sign in (-1, 1):
        x = sign * 1.024
        root.add_tube(M_CHAMPAGNE, [(x + sign*.947, .028, front), (x + sign*.927, .028, front+.296),
                                    (x + sign*.807, .028, front+.391), (x - sign*.796, .028, front+.391),
                                    (x - sign*.931, .028, front+.269), (x - sign*.948, .028, front)], .016)


def _gb200_nics(root):
    # Fig. 9: four controllers behind the fans, distinct from front cages.
    cards = part(root, "nic", "ConnectX-7 网卡 ×4",
                 "每组两张网卡，位于风扇和超级芯片之间。线缆沿风扇间隙接到前面板，图中简化了走线。",
                 (0, .057, -.687), (0, .978, 0))
    for sign in (-1, 1):
        cards.add_box(M_PCB, sign * 1.032, 0, 0, 1.593, .028, .718)
        for i, offset in enumerate((.626, 1.411)):
            x = sign * offset
            cards.add_chamfer_box(M_CHARCOAL, x, .074, 0, .652, .118, .591, .007)
            fins = [[x + dx, .176, 0] for dx in np.linspace(-.287, .287, 13)]
            cards.add_boxes_grid(M_SILVER, np.array(fins, np.float32), .021, .085, .562)
            cards.add_box(M_CHAMPAGNE, x, .243, -.065, .499, .048, .25)
            lane = sign * (.833 + .086 * i)
            # Jog sideways in the gap between the fans and DPU supports, then
            # run straight into the connector face. The harness stays on the tray.
            port_x = sign * (1.263 + .523 * i)
            # The plug travels with the card; the harness begins beyond the PCB.
            cards.add_box(M_RECESS, x, .085, .336, .107, .076, .081)
            root.add_tube(M_CHARCOAL, [(x, .142, -.3105), (x, .142, -.255), (lane, .17, -.228),
                                      (lane, .17, .813-i*.085), (port_x, .149, 1.437-i*.115),
                                      (port_x, .105, 2.465), (port_x, .105, 2.5505)], .032)
    # The boot device fits in the strip next to the NICs, between
    # the rear compute board and the front fan wall.
    root.add_box(M_PCB, 1.981, .022, -.623, .264, .012, .878)
    m2(root, (1.981, .054, -.594), 1).extras.update(travel=[0, .978, 0])
    service = part(root, "io", "托盘管理板", "BMC 负责托盘管理，管理网络与计算网络分开。", (.616, .067, 2.051),
                   (0, .588, 0), name="GB200_bmc")
    service.add_box(M_PCB, 0, 0, 0, .366, .027, 2.352)
    service.add_box(M_CHARCOAL, 0, .072, -.681, .281, .118, .297)
    for z in (-.211, .035, .281):
        service.add_box(M_CHARCOAL, 0, .047, z, .264, .067, .147)


def _gb200_compute(root, rear):
    board = part(root, "board", "两个 Grace Blackwell 超级芯片",
                 "每组包含一颗 Grace CPU 和两颗 Blackwell GPU。计算区靠近托盘背面，前部留给存储和网络。",
                 (0, .028, rear + 1.892), (0, 1.12, -.724), name="GB200_NVL72_accelerator_board")
    for sign in (-1, 1):
        board.add_chamfer_box(M_PCB, sign * 1.034, .02, 0, 1.91, .04, 2.886, .007)
        board.add_box(M_BRASS, sign * 1.034, .044, .29, 1.049, .008, .042)
        board.add_box(M_BRASS, sign * 1.034, .044, .495, .042, .008, .382)
        build_grace_superchip_cpu(board, "GB200", 1 if sign < 0 else 2, sign * 1.034, .049, .814, root.extras["source"])
    for i, x in enumerate([-1.507, -.555, .555, 1.507]):
        gpu = build_oam_module(board, f"GB200_NVL72_gpu{i}", "gpu", f"液冷 Blackwell GPU {i+1}",
                               x, .047, -.582, "b200_coldplate",
                               "同组两颗 Blackwell GPU 与一颗 Grace CPU 高速互联。位于背部的连接器接入机柜 NVLink 互联域。",
                               root.extras["source"], i+1)
        gpu.extras.update(travel=[0, .52, 0])
    # Rear cartridge edge. The two cooling branches stay with the tray.
    fabric = part(board, "nvswitch", "NVLink 背部盲插接口",
                  "连接机柜背部铜缆组件。九个 NVLink 交换托盘在机柜中间，计算托盘上没有机柜交换芯片。",
                  (0, .187, -1.892), (0, .075, -.836), exterior=True)
    for sign in (-1,1):
        for i in range(6):
            x = sign * (.383 + i * .257)
            fabric.add_box(M_CHARCOAL, x, 0, .18, .221, .273, .377)
            for dy in (-.062, .062):
                fabric.add_box(M_BRASS, x, dy, -.023, .182, .082, .029)
                fabric.add_box(M_RECESS, x, dy, -.048, .161, .046, .021)
    cooling = part(board, "cooling", "液冷支路与后置快接",
                   "从后部进出水接头通向 CPU 和 GPU 冷板。软管走向简化，网卡和盘位由风扇散热。",
                   (0, GB_PORT_Y - .028, -1.892), (0, 1.066, 0), exterior=True)
    # DGX GB200 guide fig. 9: inlet on -X, return on +X. Keep the
    # supply behind the CX7 fins and the return above their top plates.
    # Relative to the rear quick-connects; opposite circuits never share a tee.
    headers = ((-1, M_COOLANT, .070, 3.284), (1, M_VERMILION, .141, 3.452))
    for side, mat, y, z in headers:
        x = side * GB_COUPLER_X
        cooling.add_cylinder(M_SILVER, x, 0, -.021, .094, .094, .224, axis="z")
        cooling.add_cylinder(mat, x, 0, -.163, .103, .103, .06, axis="z")
        cooling.add_cylinder(M_BRASS, x, 0, -.224, .068, .068, .062, axis="z")
        cooling.add_tube(mat, [(x, 0, .091), (x, .034, .36), (x, y, z-.24),
                               (x*.856, y, z), (-x*.867, y, z)], .034)
        for gpu_x in (-1.507, -.555, .555, 1.507):
            dx = -side * .18
            end_x = gpu_x+dx*.794
            cooling.add_tube(mat, [(gpu_x+dx, .092, 1.818), (gpu_x+dx, .138, 2.066),
                                   (gpu_x+dx*.814, .138, 2.807), (end_x, y, 3.192), (end_x, y, z)], .023)
        for cpu_x in (-1.034, 1.034):
            port_x = cpu_x-side*.135
            cooling.add_tube(mat, [(port_x, .048, 2.94), (port_x, .070, 2.94),
                                   (port_x, y, 3.152), (port_x, y, z)], .031)


def gb200():
    source = "https://docs.nvidia.com/dgx/dgxgb200-user-guide/hardware.html"
    root = chassis("GB200_NVL72", "GB200 NVL72 TRAY", source, "nvidia", 1, .432, GB_DEPTH,
                   cpuCount=2, dimmCount=0, acceleratorCount=4, fanCount=8, psuCount=0, driveCount=4)
    front = GB_DEPTH / 2
    _gb200_compute(root, -front)
    _gb200_front(root, front)
    fan_wall(root, "1U 外围辅助风冷风扇排", (0, 0, .391),
             [(.211, [-1.867,-1.509,-1.151,-.511,.511,1.151,1.509,1.867])],
             .331, .555, (0, 1.089, .223), intake=False)
    _gb200_nics(root)
    dc = part(root, "bus", "后置直流母排接口", "机柜电源架集中供电。计算托盘经后部中央的盲插接头取电。",
              (0, GB_PORT_Y, -front), (0, .39, -.52), exterior=True)
    dc.add_box(M_CHARCOAL, 0, 0, -.027, .392, .318, .342)
    for x in (-.086, .086):
        dc.add_box(M_COPPER, x, 0, -.245, .054, .208, .094)
    dc.add_box(M_COPPER, 0, -.046, 3.17, .114, .082, 6.201)
    dc.add_box(M_PCB, 0, -.136, 6.432, .613, .045, .705)
    dc.add_box(M_CHARCOAL, 0, -.036, 6.432, .482, .155, .433)
    return root


def _nvl_pair(board, pair, x, source):
    """Three separate U-shaped bridges across the two stacked dual-slot boards."""
    y = .064
    board.add_box(M_PCB, x + PCIE_TIP_X - .030, .356, 0, .026, .812, 2.31)
    for index in (0, 1):
        i = pair * 2 + index
        offset = y + index * NVL_PITCH
        board.add_box(M_CHARCOAL, x + PCIE_TIP_X + .0085, offset + .026, PCIE_SLOT_Z, .051, .084, .892)
        gpu = build_pcie_h100_nvl_card(board, f"H100_NVL_card{i}", i+1, x, offset, 0, source)
        gpu.extras.update(travel=[.05, .42 + index * .485, 0], releaseFirst=True, exterior=True)
    # The shoes grip the brass pads, not just the outer tip of the PCB.
    bridges = part(board, "bridge", f"第 {pair+1} 对 · NVLink 桥 ×3",
                   "三只独立桥接器连接同一对相邻双槽卡。每只桥跨两个 PCIe 槽位。",
                   (x + NVL_TAB_BASE, y + .026, 0), (.346, .658, 0),
                   name=f"NVL_pair{pair+1}", releaseFirst=True)
    for z in NVL_TABS:
        for dy in (0, NVL_PITCH):
            bridges.add_box(M_BRASS, .071, dy, z, .046, .057, .391)
            bridges.add_chamfer_box(M_CHARCOAL, .119, dy, z, .05, .118, .457, .006)
        bridges.add_chamfer_box(M_CHARCOAL, .169, NVL_PITCH / 2, z, .05, NVL_PITCH + .118, .457, .006)
        bridges.add_chamfer_box(M_CHAMPAGNE, .211, NVL_PITCH / 2, z, .034, NVL_PITCH + .027, .384, .005)
        bridges.add_box(M_MOSS, .235, NVL_PITCH / 2, z, .014, NVL_PITCH * .77, .036)


def h100_nvl():
    source = "https://www.nvidia.com/content/dam/en-zz/Solutions/Data-Center/h100/PB-11773-001_v01.pdf"
    root = chassis("H100_NVL", "H100 NVL PCIE", source, "nvidia", 4, 1.75, 8.24,
                   illustrative=True, cpuCount=2, dimmCount=32, acceleratorCount=4, bridgeCount=6,
                   fanCount=8, psuCount=4, driveCount=10)
    board = part(root, "board", "PCIe 转接框 · 两组双卡",
                 "示例机箱装入四张 H100 NVL。每对两张双槽卡通过三只独立的 NVLink 桥连接。",
                 (0, .789, -2.755), (0, 2.05, 0), name="H100_NVL_riser_board")
    board.add_chamfer_box(M_SILVER, 0, -.078, .022, 4.217, .054, 2.625, .007)
    for i,x in enumerate((-1.169, .722)):
        _nvl_pair(board, i, x, source)
    build_host_board(root, root.name, (0, .078, .103), 2, source, cpu_tag="XEON", ddr5=True,
                     cpu_desc="双路主机示例。实际 NUMA 归属和 PCIe 拓扑由所用服务器决定。",
                     board_z=2.654, cooler_h=.307, travel=(0, 1.52, .172))
    drives(root, "前置盘位示意", "通用载体的盘托排列，具体选件以整机为准。", (0, .282, 4.12),
           [(0, [(i-4.5)*.419 for i in range(10)])], .393, .388, 1.173, (0, 0, 2.121), M_CHAMPAGNE)
    fan_wall(root, "机箱风扇示意", (0, 0, 2.711),
             [(y, [-1.523, -.507, .507, 1.523]) for y in (.429, 1.254)],
             .752, .749, (0, 1.304, .609), intake=False)
    grille(root, 0, 1.096, 4.12, 4.29, 1.113, front=True, pitch=.125)
    root.add_chamfer_box(M_CHARCOAL, 0, 1.14, 4.164, 2.426, .354, .056, .009)
    root.add_text(M_CHAMPAGNE, "H100 NVL PCIE", 0, 1.14, 4.192, .123, plane="xy")
    power(root, .711, .354, -4.12, 4, 2.77, .552, 2.078, (0, 0, -3.553), label="示意电源组")
    network = part(root, "network", "网络接口示意", "示例主机的网络接口。NVLink 桥位于机箱内部。",
                   (-1.465, .352, -4.12), (0, .595, -1.74), ports=[])
    xs = [-.46,-.154,.154,.46]
    grille(network, 0, -.006, .045, 1.315, .495)
    add_qsfp_bank(network, xs, [0], -.024, .235, .114, tab_mat=M_CHAMPAGNE)
    network.extras["ports"] = [[x, 0, -.05] for x in xs]
    for x, w in [(-2.002,.292),(-.223,.55),(1.783,.69)]:
        grille(root, x, 1.232, -4.084, w, .856)
    return root
