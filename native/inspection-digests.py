"""Inspect a build or assemble verified, explicitly requested unsigned assets."""
from pathlib import Path
import hashlib
import json
import os
import re
import sys
import shutil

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

def digest_of(file):
    require(file.is_file() and not file.is_symlink() and file.stat().st_size > 0, file.name)
    with file.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()

def stage_allowed():
    return (os.getenv("GITHUB_EVENT_NAME") == "workflow_dispatch" and
            os.getenv("GITHUB_REF") == "refs/heads/main" and
            os.getenv("BM_STAGE_UNSIGNED", "").lower() == "true" and os.getenv("BM_LOCAL_STAGE") == "0")

def assemble(records, version, source):
    root = Path("packages")
    expected = {"unsigned-" + key for key, _, _ in records}
    require({d.name for d in root.iterdir()} == expected, "Unexpected download set")
    output = Path("release-files")
    assets = []
    for key, edition, files in records:
        folder = root / ("unsigned-" + key)
        require(not folder.is_symlink() and {p.name for p in folder.iterdir()} == {f["name"] for f in files}, key)
        for f in files:
            file = folder / f["name"]
            require(digest_of(file) == f["sha256"] and file.stat().st_size == f["size"], key)
            system = key.removeprefix("bm-" + edition + "-")
            suffix = {"windows-x64": "Windows-x64-Setup.exe" if file.suffix == ".exe" else "Windows-x64.zip",
                      "linux-x64": "Linux-x64.tar.gz", "macos-arm64": "macOS-arm64.zip",
                      "macos-x64": "macOS-x64.zip", "ios-arm64": "iOS-arm64.zip",
                      "android-arm64": "Android-arm64.apk"}[system]
            name = f"Lenlu-BM-{edition.title()}-{version}-UNSIGNED-{suffix}"
            assets.append((file, dict(name=name, edition=edition, platform=system,
                                      size=f["size"], sha256=f["sha256"])))
    require(len(assets) == len({a["name"] for _, a in assets}) == 14, "Expected 14 distinct packages")
    output.mkdir()
    checks = []
    for file, item in assets:
        dest = output / item["name"]
        shutil.copyfile(file, dest)
        require(digest_of(dest) == item["sha256"], dest.name)
        checks.append(f"{item['sha256']}  {dest.name}\n")
    manifest = output / "release-manifest.json"
    manifest.write_text(json.dumps(dict(version=version, source=source, signed=False,
                                        assets=[a for _, a in assets]), indent=2) + "\n", encoding="ascii", newline="\n")
    checks.append(f"{digest_of(manifest)}  {manifest.name}\n")
    (output / "SHA256SUMS").write_text("".join(checks), encoding="ascii", newline="\n")

def main(platform):
    version, source = os.environ["VERSION"], os.environ["GITHUB_SHA"]
    require(re.fullmatch(r"[1-9]\d{0,7}\.\d\.\d", version), "Invalid version")
    require(re.fullmatch(r"[a-f0-9]{40}", source), "Invalid source")
    if platform not in ("verify", "assemble"):
        edition = os.environ["BM_EDITION"]
        require(edition in ("cloud", "local"), "Unknown edition")
        files = []
        for name in targets(edition, version)[platform]:
            file = Path("out", name)
            files.append(dict(name=name, sha256=digest_of(file), size=file.stat().st_size))
        result = dict(version=version, source=source, edition=edition, platform=platform, files=files)
        Path("inspection.json").write_text(json.dumps(result) + "\n", encoding="ascii")
        if stage_allowed():
            Path("unsigned-upload").mkdir()
            for item in files:
                shutil.copyfile(Path("out", item["name"]), Path("unsigned-upload", item["name"]))
        return
    records = []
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
            records.append((key, edition, files))
            for f in files:
                require(set(f) == {"name","size","sha256"} and type(f["size"]) is int and f["size"] > 0, key)
                require(re.fullmatch(r"[a-f0-9]{64}", f["sha256"]), key)
                checks.append(f"{f['sha256']}  {key}/{f['name']}\n")
    # A local retry can have an earlier output file. Revalidate every input before replacing it.
    require(len(expected) == 12 and {entry.name for entry in root.iterdir() if entry.name != "SHA256SUMS"} == expected,
            "Unexpected target set")
    (root / "SHA256SUMS").write_text("".join(checks), encoding="ascii", newline="\n")
    if platform == "assemble":
        require(stage_allowed(), "Only an explicit main dispatch may stage unsigned packages")
        assemble(records, version, source)
    print(f"Verified 12 inspection records for {source}, version {version}. No packages published.")

if __name__ == "__main__":
    main(sys.argv[1])
