"""Export the corresponding modified Signal Desktop source, using the pinned file list."""

import argparse
import hashlib
import json
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo


ROOT = Path(__file__).resolve().parents[2]
INTEGRATION = ROOT / "integrations/signal"
WORK = ROOT / "output/signal-work-20261116"


def export_source(source, archive, tree_file):
    tree = json.loads(tree_file.read_text(encoding="utf-8"))
    patch = json.loads((INTEGRATION / "patches/v8.35.0.json").read_text(encoding="utf-8"))
    if tree["commit"] != patch["commit"] or tree["tree"] != "6f46edae3521c5e6b6261705cb68a5828245f0ca":
        raise ValueError("Unexpected upstream Signal tree")
    tracked = {entry["path"]: entry for entry in tree["entries"] if entry["type"] == "blob"}
    if len(tracked) != 5315 or not patch["files"].keys() <= tracked.keys():
        raise ValueError("Incomplete upstream source inventory")
    with ZipFile(archive, "x", compression=ZIP_DEFLATED, compresslevel=6) as output:
        for name, entry in sorted(tracked.items()):
            content = (source / name).read_bytes()
            if name in patch["files"]:
                matches = hashlib.sha256(content).hexdigest() == patch["files"][name]["patchedSha256"]
            else:
                header = f"blob {len(content)}\0".encode()
                matches = hashlib.sha1(header + content).hexdigest() == entry["sha"]
            if not matches:
                raise ValueError(f"Unexpected source content: {name}")
            member = ZipInfo("Signal-Desktop/" + name)
            member.create_system = 3
            member.external_attr = int(entry["mode"], 8) << 16
            output.writestr(member, content, compress_type=ZIP_DEFLATED)
        overlay = INTEGRATION / "overlay"
        for file in sorted(path for path in overlay.rglob("*") if path.is_file()):
            name = file.relative_to(overlay).as_posix()
            if name in tracked or file.read_bytes() != (source / name).read_bytes():
                raise ValueError(f"Unexpected source overlay: {name}")
            output.write(file, "Signal-Desktop/" + name)
        for directory in [INTEGRATION, ROOT / "scripts/signal"]:
            for file in sorted(path for path in directory.rglob("*") if path.is_file()):
                if "__pycache__" not in file.parts:
                    output.write(file, file.relative_to(ROOT).as_posix())
        for file in [tree_file, WORK / "official-commit.json"]:
            output.write(file, "output/signal-work-20261116/" + file.name)
        output.writestr("README.txt",
            "Flyme's modified Signal Desktop 8.35.0 source (AGPL-3.0-only).\n"
            "Signal-Desktop/ contains the patched source, lockfile and LICENSE.\n"
            "integrations/signal/ contains the patch, overlay, tests, Windows helper source and build notes.\n"
            "See integrations/signal/SOURCE.md for pinned build tools and dependency generation.\n"
            "Use scripts/signal/package-client.cjs for the Windows client distribution.\n")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path)
    parser.add_argument("archive", type=Path)
    parser.add_argument("--tree", type=Path, default=WORK / "official-source-tree.json")
    args = parser.parse_args()
    export_source(args.source, args.archive, args.tree)
