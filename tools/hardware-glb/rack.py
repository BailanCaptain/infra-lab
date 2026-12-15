"""Common cabinet shell. GB200 uses the DGX Mission Control 48U example."""
import numpy as np

from assembly import GB_COUPLER_X, GB_DEPTH, MOUNT_Z, POST_X, SLOT_BASE, U
from glb_core import (
    M_BRASS, M_CHAMPAGNE, M_CHARCOAL, M_COOLANT, M_COPPER, M_CREAM, M_IVORY,
    M_MOSS, M_RECESS, M_SAGE, M_SILVER, M_VERMILION, NodeBuilder,
)


def _slot(u):
    """Centre of a 1-based U, not a hole at a U boundary."""
    return SLOT_BASE + (u - .5) * U


def _posts(rack, units):
    height = units * U
    center = SLOT_BASE + height / 2
    for x in (-POST_X, POST_X):
        for z in (-3.977, MOUNT_Z - .148):
            sign = 1 if z > 0 else -1
            rack.add_box(M_SILVER, x, center, z, .156, height, .148)
            # EIA-310: centres at 6.35, 22.225 and 38.1 mm per U.
            holes = [[x, _slot(u) + dy, z + sign * .08] for u in range(1, units+1)
                     for dy in (-.15875, 0, .15875)]
            rack.add_boxes_grid(M_RECESS, np.array(holes, np.float32), .095, .095, .012)
            for u in range(1, units+1):
                rack.add_box(M_CHAMPAGNE if u%6 == 0 else M_CHARCOAL, x, SLOT_BASE + u*U - .005,
                             z + sign * .08, .126 if u%6 == 0 else .075, .01, .012)


def _door(rack, height):
    door = rack.child("Cabinet_door", translation=[-3, SLOT_BASE, 5.487],
                      extras={"kind":"door", "label":"机柜前门"})
    mid = height / 2
    for x in (.18, 5.82):
        door.add_chamfer_box(M_CHARCOAL, x, mid, 0, .28, height, .16, .012)
    for y in (.16, height - .16):
        door.add_chamfer_box(M_CHARCOAL, 3, y, 0, 5.4, .30, .16, .012)
    for x in (.34, 5.66):
        door.add_box(M_CHAMPAGNE, x, mid, .02, .038, height-.66, .08)
    for y in (2.2, mid, height-2.2):
        door.add_cylinder(M_SILVER, .03, y, .02, .068, .068, .48)
        door.add_cylinder(M_BRASS, .03, y, .02, .076, .076, .06)
    door.add_chamfer_box(M_RECESS, 5.82, mid, .12, .20, 1.38, .08, .008)
    door.add_chamfer_box(M_CHAMPAGNE, 5.82, mid+.06, .19, .12, 1.06, .075, .008)
    door.add_cylinder(M_VERMILION, 5.82, mid-.56, .17, .042, .042, .05, axis="z", segs=10)
    ribs = [[3, _slot(u)-SLOT_BASE + U/2, 0] for u in range(1, round(height/U))]
    strips = [[x, mid, 0] for x in np.linspace(.58,5.42,15)]
    door.add_boxes_grid(M_CHARCOAL, np.array(ribs,np.float32), 5.26, .026, .038)
    door.add_boxes_grid(M_SAGE, np.array(strips,np.float32), .024, height-.68, .022)


def _tor(rack, unit):
    tor = rack.child(f"ToR_U{unit}", [0, _slot(unit), 0], {"kind":"tor","unit":unit})
    tor.add_chamfer_box(M_SAGE, 0, 0, 1.42, 4.432, .418, 6.0, .008)
    tor.add_box(M_SILVER, 0, 0, 4.446, 4.788, .417, .052)
    for row in (-.086,.086):
        for i in range(24):
            x = (i-11.5)*.157 - .242
            tor.add_box(M_RECESS, x, row, 4.484, .133, .119, .024)
            tor.add_box(M_BRASS, x, row, 4.502, .081, .026, .012)
    for x in (1.779,2.012):
        tor.add_box(M_CHARCOAL,x,0,4.494,.206,.122,.044)
        tor.add_box(M_MOSS,x,.11,4.484,.067,.028,.024)


def _pdu(rack, height):
    mid = SLOT_BASE + height/2
    ys = np.linspace(SLOT_BASE+.33,SLOT_BASE+height-.33,24).tolist()
    rack.extras.update(outletY=ys, outletX=2.695, outletZ=-4.995, trunkX=2.505, trunkZ=-4.94)
    for sign, mat in ((-1,M_COPPER),(1,M_COOLANT)):
        x = sign * rack.extras["outletX"]
        rack.add_chamfer_box(M_CHARCOAL, x, mid,-4.851,.238,height-.141,.20,.008)
        for y in ys:
            rack.add_box(M_IVORY,x,y,-4.964,.155,.221,.026)
            rack.add_box(M_RECESS,x,y,-4.986,.101,.132,.018)
        for delta in (-.049,0,.049):
            rack.add_cylinder(mat, sign * rack.extras["trunkX"]+delta, mid,-4.94,.022,.022,height-.55,segs=8)
        ties = [[sign*rack.extras["trunkX"],y,-4.94] for y in np.linspace(1.34,height-.155,14)]
        rack.add_boxes_grid(M_CHARCOAL,np.array(ties,np.float32),.16,.06,.10)


def _gb_power(rack, unit):
    shelf = rack.child(f"PowerShelf_U{unit}", [0,_slot(unit),0], {"kind":"powerShelf","unit":unit})
    shelf.add_chamfer_box(M_SAGE,0,0,.29,4.40,.417,8.18,.005)
    shelf.add_box(M_CHARCOAL,0,0,4.411,4.78,.413,.062)
    shelf.add_box(M_COOLANT,-2.074,0,4.456,.087,.204,.028)
    for i in range(6):
        x = (i-2.5)*.684+.094
        shelf.add_chamfer_box(M_RECESS,x,0,4.475,.622,.364,.066,.006)
        for j in range(5):
            shelf.add_box(M_SAGE,x,j*.051-.103,4.514,.473,.015,.012)
        shelf.add_box(M_MOSS,x-.255,.126,4.522,.033,.031,.028)
        shelf.add_box(M_CHAMPAGNE,x+.282,0,4.53,.024,.288,.044)
    shelf.add_box(M_COPPER,0,0,-4.331,.201,.16,1.062)
    for x in (-1.608,1.608):
        shelf.add_cylinder(M_CHARCOAL,x,0,-3.871,.114,.114,.142,axis="z")


def _gb_switch(rack, unit, rear):
    tray = rack.child(f"NVLinkSwitch_U{unit}", [0,_slot(unit),0], {"kind":"switchTray","unit":unit})
    tray.add_chamfer_box(M_SAGE,0,0,(rear+MOUNT_Z)/2,4.41,.425,GB_DEPTH,.005)
    tray.add_box(M_CHAMPAGNE,0,0,MOUNT_Z+.014,4.796,.413,.028)
    for y in (.072,.152):
        row = [[x,y,MOUNT_Z+.037] for x in np.linspace(-2.076,2.076,37)]
        tray.add_boxes_grid(M_RECESS,np.array(row,np.float32),.079,.041,.018)
    for i in range(4):
        tray.add_box(M_CHARCOAL,-1.842+i*.164,-.095,MOUNT_Z+.04,.134,.116,.024)
    tray.add_box(M_MOSS,1.743,-.095,MOUNT_Z+.039,.08,.04,.022)
    for x in (-GB_COUPLER_X,GB_COUPLER_X):
        tray.add_cylinder(M_SILVER,x,0,rear-.128,.083,.083,.256,axis="z")
    tray.add_box(M_COPPER,0,0,rear-.146,.215,.19,.292)


def _gb200(rack):
    # NVIDIA Mission Control table 4, not a generic rule for OEM racks.
    compute = [*range(11,19), *range(28,38)]
    switches = range(19,28)
    rack.extras.update(computeUnits=compute)
    rear = MOUNT_Z - GB_DEPTH
    for unit in [*range(6,10),*range(39,43)]:
        _gb_power(rack,unit)
    for unit in switches:
        _gb_switch(rack,unit,rear)
    for unit in (44,45):
        _tor(rack,unit)
    for unit in (1,2,3,4,5,10,38,43,46,47,48):
        rack.add_box(M_CHARCOAL,0,_slot(unit),4.413,4.776,.411,.054)

    # Rear liquid manifolds flank the cable cartridges, DC bus at the centre.
    mid = _slot(24)
    rack.add_chamfer_box(M_CHARCOAL,0,mid,-4.908,.435,17.598,.188,.01)
    for sign, mat in ((-1,M_COOLANT),(1,M_VERMILION)):
        x = sign * GB_COUPLER_X
        rack.add_cylinder(mat,x,mid+2.091,-4.912,.114,.114,19.282,segs=14)
        rack.add_cylinder(M_BRASS,x,mid+11.892,-4.912,.135,.135,.32)
        rack.add_box(M_COPPER,sign*.084,mid,-5.033,.08,17.284,.062)
        for lane in (.48,.838,1.196,1.554):
            rack.add_chamfer_box(M_CHARCOAL,sign*lane,mid,-4.653,.309,12.04,.34,.007)
            rack.add_box(M_BRASS,sign*lane,mid,-4.835,.041,11.918,.024)
        for u in range(11,38):
            y = _slot(u)
            rack.add_cylinder(M_SILVER,x,y,rear-.328,.078,.078,.145,axis="z",segs=10)
            rack.add_cylinder(mat,x,y,rear-.417,.085,.085,.034,axis="z",segs=10)
            rack.add_box(M_SILVER,sign*.105,y,rear-.353,.167,.244,.122)
            rack.add_box(M_CHARCOAL,sign*1.038,y,rear-.261,1.406,.323,.405)
            rack.add_box(M_CHAMPAGNE if u in switches else M_SILVER,
                         sign*1.029,y,-4.888,1.37,.241,.08)
            for k in range(5):
                rack.add_box(M_RECESS,sign*(.517+.257*k),y,-4.94,.156,.132,.024)


def cabinet(units=42):
    """U1 starts above the plinth. Extra roof, feet and door are outside the U field."""
    assert units in (42, 48)
    rack = NodeBuilder(f"Cabinet_{units}U", extras={
        "kind":"rack", "label":f"{units}U 展示机柜", "units":units, "pitch":U,
        "slotBase":SLOT_BASE, "mountZ":MOUNT_Z,
    })
    height = units * U
    mid = height / 2 + SLOT_BASE
    top = height + SLOT_BASE + .24
    rack.add_chamfer_box(M_CHARCOAL,0,.268,0,6.24,.522,10.8,.025)
    rack.add_box(M_RECESS,0,-.071,0,5.72,.156,9.60)
    rack.add_chamfer_box(M_CHARCOAL,0,top,0,6.26,.48,10.82,.025)
    rack.add_text(M_CREAM,f"AI INFRA RACK {units}U",0,top,5.41,.16,plane="xy")
    for x in (-1.35,1.35):
        rack.add_cylinder(M_RECESS,x,top+.247,.4,.85,.85,.014,segs=16)
        rack.add_box(M_SILVER,x,top+.26,.4,1.62,.012,.04)
        rack.add_box(M_SILVER,x,top+.272,.4,.04,.012,1.62)
    rack.add_box(M_RECESS,0,top+.247,-3.95,4.2,.014,.75)
    for sign in (-1,1):
        x = sign * 3.04
        for z in (-5.22,5.22):
            rack.add_chamfer_box(M_CHARCOAL,sign*2.875,mid,z,.32,height,.34,.015)
            rack.add_cylinder(M_SILVER,sign*2.75,-.099,z*.934,.14,.18,.20)
        for y in (mid-height*.25,mid+height*.25):
            rack.add_chamfer_box(M_SAGE,x,y,0,.09,height*.5-.12,10.02,.015)
            for z in (-2.6,2.6):
                rack.add_chamfer_box(M_CHARCOAL,x+sign*.053,y+height*.165,z,.016,.28,.48,.005)
                rack.add_box(M_SILVER,x+sign*.066,y+height*.165,z,.01,.12,.24)
            vents = [[x+sign*.051,y-1.92,z] for z in np.linspace(-3.9,-1.6,12)]
            rack.add_boxes_grid(M_RECESS,np.array(vents,np.float32),.012,.72,.085)
        rack.add_box(M_RECESS,x,mid,0,.07,.12,10.)
    _posts(rack,units)
    _door(rack,height)
    if units == 48:
        _gb200(rack)
    else:
        _pdu(rack,height)
        for unit in (40,41):
            _tor(rack, unit)
    return rack
