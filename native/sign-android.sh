#!/usr/bin/env bash
set -euo pipefail
if [[ -z "${BM_ANDROID_KEYSTORE:-}${BM_ANDROID_ALIAS:-}${BM_STORE_PASSWORD:-}${BM_KEY_PASSWORD:-}" ]]; then
  echo 'Android signing is not configured. Only unsigned packages will be published.'
  exit 0
fi
: "${BM_ANDROID_KEYSTORE:?}" "${BM_ANDROID_ALIAS:?}" "${BM_STORE_PASSWORD:?}" "${BM_KEY_PASSWORD:?}"
umask 077
store=$(mktemp "$RUNNER_TEMP/lenlu.XXXXXXXX")
trap 'rm -f "$store"' EXIT
printf '%s' "$BM_ANDROID_KEYSTORE" | base64 --decode > "$store"
unset BM_ANDROID_KEYSTORE
tools="$ANDROID_HOME/build-tools/35.0.0"
base="out/Lenlu-BM-arm64"
"$tools/zipalign" -P 16 -f 4 "$base-unsigned.apk" "$RUNNER_TEMP/aligned.apk"
"$tools/apksigner" sign --ks "$store" --ks-key-alias "$BM_ANDROID_ALIAS" \
  --ks-pass env:BM_STORE_PASSWORD --key-pass env:BM_KEY_PASSWORD --out "$base.apk" "$RUNNER_TEMP/aligned.apk"
"$tools/apksigner" verify "$base.apk"
jarsigner -keystore "$store" -storepass:env BM_STORE_PASSWORD -keypass:env BM_KEY_PASSWORD \
  -signedjar "$base.aab" "$base-unsigned.aab" "$BM_ANDROID_ALIAS"
jarsigner -verify "$base.aab"
