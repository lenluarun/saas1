"""Check the ELF segments inside the final APK, including Qt and its plugins."""
import struct
import sys
import zipfile


def check_library(data, name):
    if data[:6] != b"\x7fELF\x02\x01" or struct.unpack_from("<H", data, 18)[0] != 183:
        raise ValueError(f"{name} is not an ARM64 library")
    start, = struct.unpack_from("<Q", data, 32)
    size, count = struct.unpack_from("<HH", data, 54)
    loads = 0
    for index in range(count):
        kind, _, offset, address, _, _, _, alignment = struct.unpack_from(
            "<IIQQQQQQ", data, start + size * index
        )
        if kind == 1:  # PT_LOAD
            loads += 1
            if alignment < 16384 or (offset - address) % 16384:
                raise ValueError(f"{name} segment {index} needs 16 KB alignment "
                                 f"(offset {offset:#x}, address {address:#x}, align {alignment:#x})")
    if not loads:
        raise ValueError(f"No loadable segments in {name}")


if __name__ == "__main__":
    with zipfile.ZipFile(sys.argv[1]) as package:
        libs = [name for name in package.namelist() if name.endswith(".so")]
        for required in ("LenluBM", "plugins_multimedia_androidmediaplugin",
                         "plugins_platforms_qtforandroid", "plugins_tls_qopensslbackend"):
            if f"lib/arm64-v8a/lib{required}_arm64-v8a.so" not in libs:
                raise ValueError(f"Missing required Android library {required}")
        for library in libs:
            check_library(package.read(library), library)
        print(f"Verified {len(libs)} ARM64 libraries for 16 KB pages")
