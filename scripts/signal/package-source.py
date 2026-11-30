"""Export the corresponding modified Signal Desktop source, using the pinned file list."""

import argparse
import hashlib
import json
from pathlib import Path
import subprocess
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo


ROOT = Path(__file__).resolve().parents[2]
INTEGRATION = ROOT / "integrations/signal"
WORK = ROOT / "output/signal-work-20261116"
UPSTREAM_TREES = {
    "8.35.0": ("6f46edae3521c5e6b6261705cb68a5828245f0ca", 5315),
    "8.36.0": ("e4c848b2a3e1d3ba2838ba1139e4014e3fe399bc", 5368),
}


def git_tree(source):
    def git(*args):
        return subprocess.check_output(["git", "-C", str(source), *args])

    commit, tree = git("rev-parse", "HEAD", "HEAD^{tree}").decode().splitlines()
    entries = []
    for line in git("ls-tree", "-rz", commit).split(b"\0"):
        if line:
            meta, path = line.split(b"\t", 1)
            mode, kind, sha = meta.decode("ascii").split()
            entries.append(dict(path=path.decode("utf-8"), mode=mode, type=kind, sha=sha))
    return dict(commit=commit, tree=tree, entries=entries)


def export_source(source, archive, tree_file=None):
    version = json.loads((source / "package.json").read_text(encoding="utf-8"))["version"]
    expected_tree, expected_count = UPSTREAM_TREES[version]
    patch = json.loads((INTEGRATION / f"patches/v{version}.json").read_text(encoding="utf-8"))
    if tree_file is None and not (source / ".git").exists() and version == "8.35.0":
        tree_file = WORK / "official-source-tree.json"
    tree = json.loads(tree_file.read_text(encoding="utf-8")) if tree_file else git_tree(source)
    if tree["commit"] != patch["commit"] or tree["tree"] != expected_tree:
        raise ValueError("Unexpected upstream Signal tree")
    tracked = {entry["path"]: entry for entry in tree["entries"] if entry["type"] == "blob"}
    if len(tracked) != expected_count or not patch["files"].keys() <= tracked.keys():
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
        for file in sorted(path for path in INTEGRATION.rglob("*") if path.is_file()):
            output.write(file, file.relative_to(ROOT).as_posix())
        build_files = [
            "scripts/signal/apply-integration.cjs", "scripts/signal/build-window-host.cjs",
            "scripts/signal/build-update-payload.cjs", "scripts/signal/cache-electron-runtime.cjs",
            "scripts/signal/package-client.cjs", "scripts/signal/package-source.py",
            "scripts/package-signal.cjs", "src/signal-runtime.cjs",
        ]
        for name in build_files:
            output.write(ROOT / name, name)
        output.writestr("upstream-tree.json", json.dumps(tree, indent=2) + "\n")
        output.writestr("README.txt",
            f"Flyme's modified Signal Desktop {version} source (AGPL-3.0-only).\n"
            f"Upstream commit {patch['commit']}, tree {expected_tree}.\n"
            "Signal-Desktop/ contains the patched source, lockfile and LICENSE.\n"
            "integrations/signal/ contains the patch, overlay, tests, Windows helper source and build notes.\n"
            "See integrations/signal/SOURCE.md for pinned build tools and dependency generation.\n"
            "To rebuild the Windows component, check out the pinned upstream commit, apply the\n"
            "included integration and run scripts/signal/build-update-payload.cjs as documented.\n")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path)
    parser.add_argument("archive", type=Path)
    parser.add_argument("--tree", type=Path, help="Pinned upstream file inventory for an archived source checkout")
    args = parser.parse_args()
    export_source(args.source, args.archive, args.tree)
