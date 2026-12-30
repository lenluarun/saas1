"""Record only unsigned inspection metadata. Never upload the binaries."""
from pathlib import Path
import hashlib
import json
import os
import re
import sys

def require(condition, message):
    if not condition:
        raise ValueError(message)

def targets(edition, version):
    prefix = f"Lenlu-BM-{edition}-{version}"
    return {
        "windows-x64": [f"Inspection-{prefix}-Windows-x64-Setup.exe", "Lenlu-BM-Windows-x64-unsigned.zip"],
        "linux-x64": [f"{prefix}-Linux-x64.tar.gz"],
        "macos-x64": [f"Inspection-{prefix}-macOS-x64.zip"],
        "macos-arm64": [f"Inspection-{prefix}-macOS-arm64.zip"],
        "android-arm64": ["Lenlu-BM-arm64-unsigned.apk"],
        "ios-arm64": ["Lenlu-BM-iOS-unsigned.zip"],
    }

def main(platform):
    version, source = os.environ["VERSION"], os.environ["GITHUB_SHA"]
    require(re.fullmatch(r"[1-9]\d{0,7}\.\d\.\d", version), "Invalid version")
    require(re.fullmatch(r"[a-f0-9]{40}", source), "Invalid source")
    if platform != "verify":
        edition = os.environ["BM_EDITION"]
        require(edition in ("cloud", "local"), "Unknown edition")
        files = []
        for name in targets(edition, version)[platform]:
            file = Path("out", name)
            require(file.is_file() and not file.is_symlink() and file.stat().st_size > 0, name)
            with file.open("rb") as stream:
                digest = hashlib.file_digest(stream, "sha256").hexdigest()
            files.append(dict(name=name, sha256=digest, size=file.stat().st_size))
        result = dict(version=version, source=source, edition=edition, platform=platform, files=files)
        Path("inspection.json").write_text(json.dumps(result) + "\n", encoding="ascii")
        return
    root = Path("candidates")
    checks = []
    expected = set()
    for edition in ("cloud", "local"):
        for system, names in targets(edition, version).items():
            key = f"bm-{edition}-{system}"
            expected.add(key)
            require({entry.name for entry in (root / key).iterdir()} == {"inspection.json"}, key)
            result = json.loads((root / key / "inspection.json").read_text(encoding="ascii"))
            files = result.pop("files")
            require(result == dict(version=version, source=source, edition=edition, platform=system), key)
            require([f["name"] for f in files] == names, key)
            for f in files:
                require(set(f) == {"name","size","sha256"} and type(f["size"]) is int and f["size"] > 0, key)
                require(re.fullmatch(r"[a-f0-9]{64}", f["sha256"]), key)
                checks.append(f"{f['sha256']}  {key}/{f['name']}\n")
    # A local retry can have an earlier output file. Revalidate every input before replacing it.
    require(len(expected) == 12 and {entry.name for entry in root.iterdir() if entry.name != "SHA256SUMS"} == expected,
            "Unexpected target set")
    (root / "SHA256SUMS").write_text("".join(checks), encoding="ascii")
    print(f"Verified 12 inspection records for {source}, version {version}. No packages published.")

if __name__ == "__main__":
    main(sys.argv[1])
