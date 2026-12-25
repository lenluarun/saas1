#!/usr/bin/env bash
# Run on a clean signing runner. Never use this credential for the store app.
set -euo pipefail
: "${BM_PREVIEW_KEYSTORE:?}" "${BM_PREVIEW_PASSWORD:?}" "${VERSION:?}"
umask 077
tools="$ANDROID_HOME/build-tools/35.0.0"
apk=Lenlu-BM-Android-arm64-Preview.apk
tmp=$(mktemp -d "$RUNNER_TEMP/bm-preview.XXXXXXXX")
trap 'rm -f "$tmp/preview.p12" "$tmp/aligned.apk" "$tmp/badging"; rmdir "$tmp"' EXIT
printf '%s' "$BM_PREVIEW_KEYSTORE" | tr -d '\r\n' | base64 --decode > "$tmp/preview.p12"
export BM_PREVIEW_PASSWORD="${BM_PREVIEW_PASSWORD%$'\r'}"
unset BM_PREVIEW_KEYSTORE
"$tools/zipalign" -P 16 -f 4 preview-unsigned.apk "$tmp/aligned.apk"
"$tools/aapt2" dump badging "$tmp/aligned.apk" > "$tmp/badging"
grep -F "package: name='me.lenlu.bm.preview' versionCode='${VERSION//./}' versionName='$VERSION'" "$tmp/badging"
grep -F "native-code: 'arm64-v8a'" "$tmp/badging"
grep -F 'android.permission.CAMERA' "$tmp/badging"
"$tools/apksigner" sign --ks "$tmp/preview.p12" --ks-key-alias bm-preview \
  --ks-pass env:BM_PREVIEW_PASSWORD --key-pass env:BM_PREVIEW_PASSWORD \
  --v4-signing-enabled false --out "$apk" "$tmp/aligned.apk"
unset BM_PREVIEW_PASSWORD
"$tools/zipalign" -c -P 16 4 "$apk"
"$tools/apksigner" verify --verbose --print-certs "$apk" |
  grep -Fx 'Signer #1 certificate SHA-256 digest: 100014f2a2229826fa2ccb34971c19b9750d44d13a8445b0205aa525dbd0a403'
python3 native/check-android.py "$apk"
