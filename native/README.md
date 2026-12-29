# Lenlu BM native workspace

See the [workspace and simulation guide](WORKSPACE.md) and [pending work with a continuation prompt](TODO.md).

Build with `-DBM_EDITION=cloud` or `-DBM_EDITION=local` in separate build directories. Both applications open the C++ Qt workspace after the appropriate license check. The old Windows website host is excluded. These are inspection builds. Live enrollment and release remain on hold. See the [two-edition checklist](WORKSPACE-TODO.md) and [handoff](CONTINUE.md).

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
* New records use XChaCha20-Poly1305, random nonces and atomic file replacement. The app protects remembered access with the platform vault. Existing plaintext sale files are migrated when opened. Use managed devices with encrypted storage. Exported receipts, downloaded reports and print jobs contain business data.
* While connected, select an event and sync the pass list. It stays in memory for this session. Offline review covers only the last synced passes and does not show custom answers. Confirm admission once. Reconnect before the event ends. On restart, authenticate as the same operator to sync the journal. A different disconnected gate can still admit the same person. Review conflicts with the organizer. Refresh retries the original operation IDs. Never repeat a charge on a lost acknowledgement.
* Setup saves individual fields with progress on the operator account. Skipping a field preserves its existing value. License warnings are shown in the workspace within 48 hours and on the final day. They are not background email notifications.

## Release and signing

The current workflow verifies two editions on six targets. See [the release gates](WORKSPACE-TODO.md#5-builds-and-publication). Publication and signing are disabled in this candidate workflow.

### Inspection only

The Windows job checks a runtime ZIP and an Inno Setup installer for each edition. The Linux and macOS jobs use the native Qt runtime. The Android job uses Qt 6.10.3 and NDK r27c with flexible page sizes. Android and iOS builds are unsigned. Use `native/inspect-app.py` with the intended `BM_EDITION` to check Windows, Android and iOS archives. Never install an unsigned APK or ship an integration harness.

Run `node --test native/release-ready.test.mjs native/release-batch.test.mjs tests/sheet-export.mjs` for local checks. The readiness tests simulate both editions. The separate command `node native/release-ready.mjs` contacts the live service and requires matching storage and schema for both. A successful readiness check alone cannot establish authorization, database permissions or real sign-in.

The old preview publisher and its signing scripts do not implement the complete release policy. Keep them out of the edition workflows. Follow [the checklist](WORKSPACE-TODO.md) for future release approval, platform signing, installer verification and the five-commit rule. Never replace an existing tag or use an incomplete set of packages.
