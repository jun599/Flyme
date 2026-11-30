"""Compare each entry of a published component ZIP to the verified installer payload."""
import hashlib
import json
from pathlib import Path
import sys
import zipfile

archive, manifest = map(Path, sys.argv[1:])
prefix = "resources/signal/"
entries = {
    item["path"][len(prefix):]: item
    for item in json.loads(manifest.read_bytes())["files"]
    if item["path"].startswith(prefix)
}
with zipfile.ZipFile(archive) as package:
    files = package.infolist()
    if not entries or len(files) != len(entries) or set(package.namelist()) != set(entries):
        raise ValueError("Signal ZIP entries differ from the installer manifest")
    for file in files:
        item = entries[file.filename]
        if file.file_size != item["size"]:
            raise ValueError(f"Different size for {file.filename}")
        with package.open(file) as contents:
            if hashlib.file_digest(contents, "sha256").hexdigest() != item["sha256"]:
                raise ValueError(f"Different contents for {file.filename}")
print(f"PASS: {len(entries)} Signal component files match the installer")
