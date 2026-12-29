#!/usr/bin/env bash
# Package a fresh production desktop build. Never tag or publish a release.
set -euo pipefail
build=$(cd "${1:?build directory}" && pwd -P)
mkdir -p "${2:?output directory}"
out=$(cd "$2" && pwd -P)
native=$(cd "$(dirname "$0")/.." && pwd -P)
version=$(cat "$build/ogd-version.txt")
[[ $version =~ ^[1-9][0-9]{0,7}\.[0-9]\.[0-9]$ && ${version//./} -ge 105 ]]
stage=$(mktemp -d)
trap 'rm -rf "$stage"' EXIT
edition=$(cat "$build/bm-edition.txt")
[[ $edition == cloud || $edition == local ]]
base=Lenlu-BM-$edition-$version
case "$(uname -s)" in
  Linux)
    [[ $(uname -m) == x86_64 ]]
    file=$base-Linux-x64.tar.gz
    app=$stage/app
    cmake --install "$build" --prefix "$app" --component desktop
    # Qt's deployment script may omit dynamic plugin targets with a distro SDK.
    # Resolve the selected plugins and their linked Qt/FFmpeg libraries together.
    plugins=${QT_PLUGIN_DIR:-$(qtpaths --query QT_INSTALL_PLUGINS)}
    libs=${QT_LIBRARY_DIR:-$(qtpaths --query QT_INSTALL_LIBS)}
    mkdir -p "$app/lib" "$app/plugins/platforms"
    for group in tls imageformats multimedia xcbglintegrations; do
      if [[ -d "$plugins/$group" ]]; then cp -R "$plugins/$group" "$app/plugins/"; fi
    done
    cp "$plugins/platforms/libqxcb.so" "$plugins/platforms/libqoffscreen.so" "$app/plugins/platforms/"
    test -f "$app/plugins/tls/libqopensslbackend.so"
    test -d "$app/plugins/multimedia"
    printf '[Paths]\nPrefix=..\nPlugins=plugins\nLibraries=lib\n' > "$app/bin/qt.conf"
    LD_LIBRARY_PATH="$libs${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}" ldd "$app/bin/LenluBM" "$app"/plugins/*/*.so > "$stage/linked"
    if grep 'not found' "$stage/linked"; then exit 1; fi
    awk '/lib(Qt6|icu|avcodec|avformat|avutil|swresample|swscale).* => \//{print $3}' "$stage/linked" | sort -u |
      while IFS= read -r lib; do cp -L "$lib" "$app/lib/"; done
    [[ $(env -u QT_PLUGIN_PATH -u LD_LIBRARY_PATH QT_QPA_PLATFORM=offscreen "$app/LenluBM" --verify-ogd) == "$version" ]]
    env -u QT_PLUGIN_PATH -u LD_LIBRARY_PATH QT_QPA_PLATFORM=offscreen "$app/LenluBM" --verify-edition "$edition"
    tar -C "$app" -czf "$stage/$file" .
    ;;
  Darwin)
    app=$stage/LenluBM.app
    ditto "$build/LenluBM.app" "$app"
    exe="$app/Contents/MacOS/LenluBM"
    plutil -replace NSCameraUsageDescription -string 'Scan product barcodes and admission codes in Lenlu BM.' "$app/Contents/Info.plist"
    case "$(lipo -archs "$exe")" in
      x86_64) arch=x64;;
      arm64) arch=arm64;;
      *) echo 'Expected a single target architecture.' >&2; exit 1;;
    esac
    file=$base-macOS-$arch.zip
    notices=$app/Contents/Resources/Notices
    mkdir -p "$notices"
    cp "$native"/Notices/* "$native/terms.txt" "$native/../public/DM-Sans-LICENSE.txt" "$notices/"
    if [[ -n ${BM_MAC_IDENTITY:-} ]]; then
      : "${BM_NOTARY_PROFILE:?Notary keychain profile required}"
      macdeployqt "$app" "-sign-for-notarization=$BM_MAC_IDENTITY"
      ditto -c -k --keepParent "$app" "$stage/notary.zip"
      xcrun notarytool submit "$stage/notary.zip" --keychain-profile "$BM_NOTARY_PROFILE" --wait
      xcrun stapler staple "$app"
      codesign --verify --deep --strict -R 'anchor apple generic and identifier "me.lenlu.bm.'"$edition"'"' "$app"
      spctl --assess --type execute "$app"
    else
      file=Inspection-$file
      macdeployqt "$app" -codesign=-
    fi
    [[ $("$exe" --verify-ogd) == "$version" ]]
    "$exe" --verify-edition "$edition"
    ditto -c -k --keepParent "$app" "$stage/$file"
    ;;
  *) exit 1;;
esac
mv "$stage/$file" "$out/$file"
printf '%s\n' "$out/$file"
