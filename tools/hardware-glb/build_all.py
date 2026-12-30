"""Generate the hardware teaching assets, then run pnpm glb:compress."""
from __future__ import annotations

import argparse
import json
import math
import pathlib
import struct
import tempfile
from typing import Dict, Optional

from atlas import ascend_950, atlas_3000, atlas_a2, atlas_a3
from glb_core import export_glb
from nvidia import dgx, gb200, h100_nvl
from rack import cabinet

ASSETS_DIR = pathlib.Path(__file__).resolve().parents[2] / "public" / "experiences" / "whole" / "assets"

MODELS = {
    "cabinet-42u": (cabinet, "rack", 1),
    "cabinet-48u": (lambda: cabinet(48), "rack", 1),
    "atlas-800t-a2": (atlas_a2, "npu", 8),
    "atlas-800i-a3": (atlas_a3, "npu", 8),
    "atlas-800-3000": (atlas_3000, "npu", 4),
    "ascend-950dt": (lambda: ascend_950("950dt"), "npu", 8),
    "ascend-950pr": (lambda: ascend_950("950pr"), "npu", 8),
    "dgx-h100": (dgx, "gpu", 8),
    "dgx-b200": (lambda: dgx(b200=True), "gpu", 8),
    "gb200-nvl72": (gb200, "gpu", 4),
    "h100-nvl-pcie": (h100_nvl, "gpu", 4),
}


def verify_glb(path: pathlib.Path, expected_accel_kind: Optional[str], expected_accel_count: int) -> Dict:
    """Verifies GLB binary header, finite accessor min/max bounds, and expected semantic nodes."""
    data = path.read_bytes()
    magic, ver, length = struct.unpack_from("<III", data, 0)
    assert magic == 0x46546C67 and ver == 2 and length == len(data), f"Invalid GLB header in {path}"
    clen, ctype = struct.unpack_from("<II", data, 12)
    assert ctype == 0x4E4F534A
    gltf = json.loads(data[20 : 20 + clen].decode("utf-8"))
    for acc in gltf["accessors"]:
        for key in ("min", "max"):
            if key in acc:
                assert all(math.isfinite(x) for x in acc[key]), f"Non-finite bounds in {path}"
    kinds: Dict[str, int] = {}
    for n in gltf["nodes"]:
        ex = n.get("extras") or {}
        k = ex.get("kind")
        if k:
            kinds[k] = kinds.get(k, 0) + 1
    if expected_accel_kind:
        assert kinds.get(expected_accel_kind, 0) == expected_accel_count, (
            f"{path.name}: expected {expected_accel_count} '{expected_accel_kind}', got {kinds}"
        )
    return {"file": path.name, "bytes": len(data), "kinds": kinds}


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--out-dir", type=pathlib.Path, default=ASSETS_DIR)
    cli.add_argument("models", nargs="*", help="model keys without .glb (default: all)")
    args = cli.parse_args()
    for key in args.models:
        if key not in MODELS:
            cli.error(f"Unknown model {key}. Choose from {', '.join(MODELS)}.")
    keys = dict.fromkeys(args.models or MODELS)
    args.out_dir.mkdir(parents=True, exist_ok=True)
    # Validate the whole selection before replacing any published model.
    with tempfile.TemporaryDirectory(dir=args.out_dir) as tmp:
        for key in keys:
            build, kind, count = MODELS[key]
            path = pathlib.Path(tmp) / f"{key}.glb"
            stats = export_glb(build(), path)
            verify_glb(path, kind, count)
            print(f"{key:20s} {stats['meshes']:3d} meshes  {stats['triangles']:6d} triangles")
        for key in keys:
            path = pathlib.Path(tmp) / f"{key}.glb"
            path.replace(args.out_dir / path.name)


if __name__ == "__main__":
    main()
