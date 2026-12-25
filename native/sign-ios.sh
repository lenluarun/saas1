#!/usr/bin/env bash
# Optional App Store signing. Never upload a development or ad-hoc profile
# containing registered device identifiers to a public release.
set -euo pipefail
if [[ -z "${BM_IOS_P12:-}${BM_IOS_PASSWORD:-}${BM_IOS_PROFILE:-}" ]]; then
  echo "Apple signing is not configured. Publishing the unsigned device build and Xcode project."
  exit 0
fi
: "${BM_IOS_P12:?}" "${BM_IOS_PASSWORD:?}" "${BM_IOS_PROFILE:?}"
umask 077
temp=$(mktemp -d "$RUNNER_TEMP/ios-sign.XXXXXXXX")
chain="$temp/signing.keychain-db"
cleanup() {
  security delete-keychain "$chain" >/dev/null 2>&1 || true
  rm -rf "$temp"
}
trap cleanup EXIT
app=$(find build-ios -type d -name LenluBM.app -print -quit)
test -x "$app/LenluBM"
signed="$temp/Payload/LenluBM.app"
mkdir "$temp/Payload"
ditto "$app" "$signed"
printf '%s' "$BM_IOS_PROFILE" | base64 -D > "$signed/embedded.mobileprovision"
printf '%s' "$BM_IOS_P12" | base64 -D > "$temp/signing.p12"
unset BM_IOS_PROFILE BM_IOS_P12
security cms -D -i "$signed/embedded.mobileprovision" -o "$temp/profile.plist"
password=$(openssl rand -hex 32)
security create-keychain -p "$password" "$chain"
security unlock-keychain -p "$password" "$chain"
security import "$temp/signing.p12" -P "$BM_IOS_PASSWORD" -k "$chain" -T /usr/bin/codesign >/dev/null
unset BM_IOS_PASSWORD
security set-key-partition-list -S apple-tool:,apple:,codesign: -s -k "$password" "$chain" >/dev/null
security find-identity -v -p codesigning "$chain" > "$temp/identities"
identity=$(python3 - "$temp" <<'PY'
from datetime import datetime
import hashlib, pathlib, plistlib, sys
root = pathlib.Path(sys.argv[1])
profile = plistlib.loads((root / "profile.plist").read_bytes())
rights = profile["Entitlements"]
if ("ProvisionedDevices" in profile or profile.get("ProvisionsAllDevices")
    or rights.get("get-task-allow") or not rights.get("beta-reports-active")
    or profile["ExpirationDate"] <= datetime.utcnow()):
    sys.exit("A current App Store provisioning profile is required")
app_id = profile["ApplicationIdentifierPrefix"][0] + ".me.lenlu.bm"
if rights["application-identifier"] != app_id:
    sys.exit("Provisioning profile does not match Lenlu BM")
allowed = {key: rights[key] for key in ("application-identifier",
    "com.apple.developer.team-identifier", "get-task-allow", "beta-reports-active") if key in rights}
(root / "rights.plist").write_bytes(plistlib.dumps(allowed))
identities = (root / "identities").read_text()
for certificate in profile["DeveloperCertificates"]:
    fingerprint = hashlib.sha1(certificate).hexdigest().upper()
    if fingerprint in identities:
        print(fingerprint)
        break
else:
    sys.exit("No valid matching Apple distribution certificate")
PY
)
codesign --force --sign "$identity" --keychain "$chain" --entitlements "$temp/rights.plist" \
  --generate-entitlement-der "$signed"
codesign --verify --deep --strict "$signed"
ditto -c -k --keepParent "$temp/Payload" out/Lenlu-BM-iOS.ipa
