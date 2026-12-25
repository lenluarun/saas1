#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
: "${QT_IOS:?Set QT_IOS to the Qt 6.8.3 ios kit directory}"
version=${1:-1.0.0}
"$QT_IOS/bin/qt-cmake" -S native -B build-ios -G Xcode \
  -DQT_HOST_PATH="${QT_HOST_PATH:-$QT_IOS/../macos}" -DBM_RELEASE_VERSION="$version" -DCMAKE_OSX_ARCHITECTURES=arm64 \
  -DCMAKE_XCODE_ATTRIBUTE_CODE_SIGNING_ALLOWED=NO
cmake --build build-ios --config Release --target LenluBM --parallel 3
