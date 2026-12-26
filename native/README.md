# Lenlu BM native workspace

See the [workspace and simulation guide](WORKSPACE.md) and [pending work with a continuation prompt](TODO.md).

The [licensed Windows app](WINDOWS.md) opens the site's staff sign-in in WebView2 after activation. Its Private Sheets shortcut, the other desktop builds and the mobile apps use Qt 6.8.3 Widgets with a separate private directory. Release binaries use https://bm.lenlu.me. Deploy the matching Worker and client together before rollout. A production deployment is separate from a native preview release.

## Development and verification

Use Node 24, the project's isolated MongoDB replica set, CMake 3.22+, Qt Widgets, Network, SVG and Multimedia, and a C++17 compiler with C support. CMake verifies source archives for ZXing and Monocypher. From the repository root run the following with the Qt desktop kit on the CMake search path.

```sh
npm ci
docker compose up -d --wait mongo-dev
npm run build
npm test
CHROME_PATH=/usr/bin/chromium npm run test:browser
BM_SCREENS=.data/screens CHROME_PATH=/usr/bin/chromium node_modules/.bin/tsx tests/responsive.ts
RCC="$QT_ROOT/libexec/rcc" node native/pack-resources.mjs --check
cmake -S native -B .data/harness -DCMAKE_PREFIX_PATH="$QT_ROOT" -DBM_INTEGRATION_TEST=ON
cmake --build .data/harness --parallel 3
node_modules/.bin/tsx tests/native-browserless.ts .data/harness/LenluBM
npm run edge:build
node deploy/check-worker.mjs
npm run test:worker
npm run edge:check
```

The Qt harness uses a test-only localhost origin and temporary profile. It exits and restarts between storing a cash sale and replaying it. It also checks tamper detection, gate entry, exports, package approval, setup and compact layouts. Never ship a harness build. The responsive tests check bounds and capture screens. Manual visual comparison and physical device checks are still required.

## Rollout and data protection

* Start online. The manifest and each authenticated package are checked for the current tenant, operator, role, assigned event and subscription. Qt RCC packages contain resources and the authenticated JSON defines available screens and forms. Code is compiled into each platform binary. No executable code is downloaded at runtime.
* The matching server must provide the journal key to authenticated native clients. It derives a separate key per operator and tenant using the existing server secret. Keep that secret stable. A missing key blocks new cash and gate journals. A secret change can make pending records unreadable. Reconcile all devices before rotation or disabling an operator.
* New records use XChaCha20-Poly1305, random nonces and atomic file replacement. The key is not written to disk. Existing plaintext sale files are migrated when opened. Use managed devices with encrypted storage. Exported receipts, downloaded reports and print jobs contain business data.
* While connected, select an event and sync the pass list. It stays in memory for this session. Offline review covers only the last synced passes and does not show custom answers. Confirm admission once. Reconnect before the event ends. On restart, authenticate as the same operator to sync the journal. A different disconnected gate can still admit the same person. Review conflicts with the organizer. Refresh retries the original operation IDs. Never repeat a charge on a lost acknowledgement.
* Setup saves individual fields with progress on the operator account. Skipping a field preserves its existing value. License warnings are shown in the workspace within 48 hours and on the final day. They are not background email notifications.

## Release and signing

Pushes to `feature/native-workspace` normally queue local verification builds. A push with `[production check]` in the head commit message instead builds an unsigned Windows runtime, Android ARM64 APK and iOS archive for inspection using the production origin. It does not use release credentials or publish. Run `node --test native/release-ready.test.mjs` for the isolated handshake tests and `node native/release-ready.mjs` to check the live endpoint without credentials. The latter must succeed before a future release build and again before uploading. A successful handshake still requires a separate operator login test. Manual runs also default to verification. Signing and prerelease publication require an explicitly authorized manual run with `publish` enabled on this branch. Publication is on hold. Failed builds consume no version. If a different release took the version, rebuild all binaries before a future release. Never retag an existing release. Verify the downloaded assets with `sha256sum -c SHA256SUMS` and `gh attestation verify FILE --repo lenluarun/saas1 --source-digest COMMIT_SHA`.

### Installing previews

- On Android 9 or newer with ARM64, open `Lenlu-BM-Android-arm64-Preview.apk`. The signed preview uses `me.lenlu.bm.preview`. Install newer previews over the existing copy to retain local data. Never uninstall to resolve a signature conflict while offline transactions are pending. The production build remains `me.lenlu.bm`. Unsigned APK and AAB files are build artifacts only.
- On Windows x64, run `Lenlu-BM-Windows-x64-Setup.exe` and review the license. Open **Lenlu BM (Preview)** from Start and sign in. Rerun setup for repair, or remove the preview from Installed apps. The per-user preview keeps a separate program folder and shortcut from the signed channel. It leaves workspace data in place. No PowerShell policy change is needed. This preview has no Authenticode signature. Check its GitHub attestation before running it.
- For publisher-signed Windows builds, extract the Windows ZIP and use `Install.cmd`. These builds retain the terminal installer, catalog checks, updates and rollback.
- The iOS archive requires Apple signing. Regenerate the Xcode project from the included source using the versioned Qt kits and `bash native/ios-build.sh VERSION` on macOS. Generated build paths are machine specific. Choose your development team, provisioning profile and signing identity in Xcode for a physical device.

### Packaging

The Android job uses Qt 6.10.3 and NDK r27c with flexible page sizes. The preview signing job uses the `bm-android-preview` GitHub environment restricted to `feature/native-workspace`. It requires `BM_PREVIEW_KEYSTORE` (base64 PKCS12, alias `bm-preview`) and `BM_PREVIEW_PASSWORD`. Keep this identity stable and separate from the store key. The job checks the signed APK against the public certificate fingerprint in `native/sign-preview.sh` and tests every bundled ARM64 library for 16 KB alignment. Missing or mismatched credentials stop the release.

Windows previews use Inno Setup 6.7.3. Run `native/installer/check-preview.ps1 -Runtime <runtime-directory>` on Windows to build an isolated installer and test license handling, failed startup, installation, repair, downgrade rejection and uninstall.

Configure signing material only as protected GitHub Actions secrets on a trusted branch. Use `BM_WINDOWS_PFX` (base64 PFX) and `BM_WINDOWS_PASSWORD` for a trusted Authenticode signing certificate. Use `BM_ANDROID_KEYSTORE` (base64 keystore), `BM_ANDROID_ALIAS`, `BM_STORE_PASSWORD` and `BM_KEY_PASSWORD` for Android. For Apple distribution, use `BM_IOS_P12` (base64 certificate and private key), `BM_IOS_PASSWORD` and `BM_IOS_PROFILE` (base64 App Store profile for `me.lenlu.bm`). The workflow rejects ad-hoc and development profiles because they can expose device identifiers. Partial configurations fail packaging. Never commit credentials.

The production Worker serves `/native/releases.json` from published GitHub assets. Only a separately packaged signed Windows runtime qualifies. Preview installers and mobile archives are excluded. The updater requires the installed publisher, the same valid Authenticode signature on the incoming executable and catalog, file catalog validation, SHA-256, version and a startup check. Downloads are temporary and a failed install leaves the current shortcut intact. Unsigned previews do not self-update. A publisher change needs a separately verified installer. Keep mobile updates under platform control.
