"""Validate the packaged production application before uploading an inspection build."""
import hashlib
import os
import plistlib
import sys
import zipfile
from pathlib import Path


def require(condition, message):
    if not condition:
        raise ValueError(message)


def contains(binary, value):
    return any(value.encode(encoding) in binary for encoding in ("utf-8", "utf-16le"))


def check(path, version):
    edition = os.environ.get("BM_EDITION", "cloud")
    require(edition in ("cloud", "local"), "Invalid edition")
    with zipfile.ZipFile(path) as archive:
        files = archive.namelist()
        require(not archive.testzip() and len(set(files)) == len(files), "Damaged or ambiguous archive")
        if path.suffix == ".apk":
            exe = "lib/arm64-v8a/libLenluBM_arm64-v8a.so"
            require(not any(name.upper().endswith((".RSA", ".DSA", ".EC")) for name in files),
                    "Unexpected APK signature")
        elif "iOS" in path.name:
            exe = "LenluBM.app/LenluBM"
            info = plistlib.loads(archive.read("LenluBM.app/Info.plist"))
            require(info["CFBundleIdentifier"] == "me.lenlu.bm." + edition, "Invalid bundle ID")
            require(info["CFBundleShortVersionString"] == version, "Invalid iOS version")
            require(info["CFBundleVersion"] == version.replace(".", ""), "Invalid iOS build number")
            require(info["NSCameraUsageDescription"].strip(), "Missing camera description")
            require(sorted(info["UIDeviceFamily"]) == [1, 2], "Expected iPhone and iPad")
            require(not any("_CodeSignature/" in name or name.endswith(".mobileprovision")
                            for name in files), "Unexpected iOS signing files")
        else:
            exe = "LenluBM.exe"
            require(archive.read("version.txt").decode("ascii").strip() == version, "Invalid version")
            require({"platforms/qwindows.dll", "Qt6Core.dll", "Qt6Widgets.dll",
                     "Qt6Network.dll", "Qt6Multimedia.dll", "terms.txt"}.issubset(files),
                    "Incomplete runtime")
        binary = archive.read(exe)
        require(contains(binary, "https://bm.lenlu.me"), "Missing production origin")
        require(contains(binary, "Lenlu BM " + edition.title()), "Unexpected edition")
        for value in ("WebView2", "--private-sheets", "BM_TEST_EDITION", "127.0.0.1:37127", "127.0.0.1:37128", "BM_TEST_RESUME"):
            require(not contains(binary, value), "Unexpected simulator or test harness")
    with path.open("rb") as source:
        digest = hashlib.file_digest(source, "sha256").hexdigest()
    print("Verified", path.name, version, os.environ.get("GITHUB_SHA", "local"), digest)


if __name__ == "__main__":
    check(Path(sys.argv[1]), sys.argv[2])
