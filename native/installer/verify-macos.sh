#!/usr/bin/env bash
set -euo pipefail
version=${1:?version}
arch=${2:?architecture}
case "$arch" in
  arm64) suffix=arm64;;
  x86_64) suffix=x64;;
  *) exit 1;;
esac
edition=${BM_EDITION:?edition}
zip="out/Inspection-Lenlu-BM-$edition-$version-macOS-$suffix.zip"
stage=$(mktemp -d)
trap 'rm -rf "$stage"' EXIT
export HOME="$stage/profile"
mkdir -p "$HOME/Applications" "$HOME/Desktop"
app="$HOME/Applications/LenluBM.app"
exe="$app/Contents/MacOS/LenluBM"
plist="$app/Contents/Info.plist"
unzip -tq "$zip"
ditto -x -k "$zip" "$stage/unpacked"
mv "$stage/unpacked/LenluBM.app" "$app"
ln -s "$app" "$HOME/Desktop/LenluBM.app"
test -x "$exe" && test ! -L "$exe"
test "$(lipo -archs "$exe")" = "$arch"
test "$(plutil -extract CFBundleIdentifier raw -o - "$plist")" = "me.lenlu.bm.$edition"
test "$(plutil -extract CFBundleShortVersionString raw -o - "$plist")" = "$version"
test -n "$(plutil -extract NSCameraUsageDescription raw -o - "$plist")"
codesign --verify --deep --strict --verbose=2 "$app"
test -d "$app/Contents/Frameworks/QtCore.framework"
test -f "$app/Contents/PlugIns/platforms/libqcocoa.dylib"
if otool -L "$exe" | grep -E '/(Users|opt|private/tmp)/'; then exit 1; fi
probe(){
  env -i PATH=/usr/bin:/bin HOME="$HOME" TMPDIR="$stage" "$exe" --verify-edition "$edition"
  test "$(env -i PATH=/usr/bin:/bin HOME="$HOME" TMPDIR="$stage" "$exe" --verify-ogd)" = "$version"
}
probe
echo "Passed $arch bundle identity, signature integrity and startup after extraction"
mv "$app" "$stage/previous.app"
ditto -x -k "$zip" "$HOME/Applications"
probe
test -x "$HOME/Desktop/LenluBM.app/Contents/MacOS/LenluBM"
mv "$app" "$stage/repaired.app"
mv "$stage/previous.app" "$app"
probe
rm "$HOME/Desktop/LenluBM.app"
mv "$app" "$stage/removed.app"
test ! -e "$app"
echo "Passed $arch replacement, rollback and removal in the temporary profile"
