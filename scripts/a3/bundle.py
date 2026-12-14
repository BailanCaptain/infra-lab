"""Build a self-contained Python zipapp without copying benchmark data or project dependencies."""

import sys
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo


def build(path):
    with ZipFile(path, "x") as out:
        for name in ("campaign", "window", "validate_bench", "accuracy", "sweep"):
            data = Path(__file__).with_name(name+".py").read_bytes()
            out.writestr(ZipInfo(name+".py"), data, compress_type=ZIP_DEFLATED)
        out.writestr(ZipInfo("__main__.py"), "from campaign import main\nraise SystemExit(main())\n")


if __name__ == "__main__":
    build(sys.argv[1])
