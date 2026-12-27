# Lenlu BM 1.0.5 verification, 27 December 2026

The [desktop checks](https://github.com/lenluarun/saas1/actions/runs/52081534931) and [native inspection](https://github.com/lenluarun/saas1/actions/runs/52081534946) built [9987e1d](https://github.com/lenluarun/saas1/commit/9987e1df9abc10a666becd0ce51f2f60c2ff9af0). Preview signing and release jobs were skipped. The follow-up Sheets fix changes the server, tests and this record. The native source tree remains `891fb684846947aebb725e0fb8babfa7dce92cb5`.

## Installer checks

- [x] Windows x64 rejected missing or incorrect terms, installed in a clean profile, verified shortcuts and executable identity, started with TLS, restored a missing Qt plugin, refused a simulated downgrade and uninstalled.
- [x] Intel and Apple silicon macOS runners extracted the respective app bundles, checked architecture, version, identity, camera disclosure and ad hoc signature integrity, and tested startup, replacement, rollback and removal.
- [x] All four desktop targets passed signed test receipt checks for device binding, grace, revocation, update metadata and downloads.
- [x] Windows, Android and iOS inspection builds contained the expected service address. The checks rejected the simulator and test launcher. The Android APK included 21 ARM64 libraries with 16 KB alignment. The unsigned iOS bundle declared iPhone and iPad support.
- [x] Matched the seven uploaded archives to the build commit, artifact IDs and SHA-256 values in the runner logs.

These hashes cover the GitHub Actions archives. They do not identify individual files inside the archives.

| CI job and artifact | Archive bytes | Archive SHA-256 |
| --- | ---: | --- |
| [bm-desktop-win](https://github.com/lenluarun/saas1/actions/runs/52081534931/job/161039245480) | 24103306 | `23d6d8cd58b415eac99adfc95df6e2f42bf5d59688cc2a35c466ccef64ac76f4` |
| [bm-desktop-macarm](https://github.com/lenluarun/saas1/actions/runs/52081534931/job/161039245363) | 41801711 | `be76e2208f23490c2e5a9fd96be2178291b5bd5c8e99fd0533bc9d8593108886` |
| [bm-desktop-macintel](https://github.com/lenluarun/saas1/actions/runs/52081534931/job/161039245539) | 41920415 | `626de48ecc2a1cb0b0b46823a5e023c3e2258a26823c4969881063741c8f94c0` |
| [bm-desktop-linux](https://github.com/lenluarun/saas1/actions/runs/52081534931/job/161039245146) | 44476644 | `e09c30f832fd0d1b59d0002dfcf9dc30ecd7eb052deb9b46339e784b6b5c5fdc` |
| [native-windows](https://github.com/lenluarun/saas1/actions/runs/52081534946/job/161039316735) | 26710835 | `702c145f15ab0a8cb4bb100287026d014ecc97609fd6db163c5e9863429f8a07` |
| [native-android](https://github.com/lenluarun/saas1/actions/runs/52081534946/job/161039316766) | 16504555 | `c2b372216129b1a2ed653533af76d5fd51f1d3d515952b8c4a745ebe5b3f0a43` |
| [native-ios](https://github.com/lenluarun/saas1/actions/runs/52081534946/job/161039316730) | 8899672 | `b90abe2e9b358092cd62f9ff602a503b0653649f5ab9cbe09616e61474f61db6` |

## Receipts and reconciliation

- [x] After the adapter fix, all 53 backend tests, the Qt harness, the resource check and compiled Worker tests passed locally. The website browser and responsive checks passed on the desktop candidate.
- [x] Simulated an interrupted write, lost acknowledgement and corrupted read. Retrying produced a single receipt. A 7 MiB multilingual test field survived chunked storage. Adding 2 MiB exceeded the 8 MiB request limit and preserved the prior revision. JSON encoding and other business records count towards the limit.
- [x] Owner reports page through older receipts in batches of 50. The Qt test loaded 51 receipts from the same instant. A credit on an old sale reduced the current register total to ₹9.60. Counting ₹10.00 produced a ₹0.40 variance.
- [x] Reproduced a Sheets join that put two sales' items on both receipts. The regression tests cover separate payment splits and items, a retried partial refund, competing sales for the last available units, expired stock, and event ticket totals.
- [x] Simulated two staff sessions after a restart. Only one sale consumed the remaining units. Retrying a partial return produced one credit and restored three units. The current report matched the synced receipt list.
- [x] Verified private receipt access for the seller, owner and retail manager. A different cashier, a manager in another department and an anonymous client could not read it.

## Native sign-in

- [x] Tested protected CSV cells containing formula prefixes, whitespace, invisible Unicode characters and quotes. Numeric negative amounts remain usable. The cached report date respects midnight in India and the last server business day. Older snapshots display the actual dates in the period picker.
- [x] The compiled Worker rejects website-only, empty, disabled and orphaned directory records. A configured business login returns HTTP 200 with Sheets storage and schema 1. Missing and malformed bindings return a retryable 503 without consuming a login attempt or echoing connection information.
- [x] Exercised the first business setup from OGD in Chromium with an isolated database. The readiness probe moved from 503 to 200. The owner and a newly added cashier signed in with separate BM credentials, received the expected roles and lost access after logout. The OGD passcode could not sign in to BM.
- [x] Passed 54 backend tests, the compiled Worker suite, the production configuration check and a deployment dry run. The Qt test rejected HTTP 503, a different schema and the wrong storage type before sending a login. Invalid role, account and package metadata blocked workspace loading.

For an authorized deployment, configure a dedicated directory credential in the BM Worker secret store. Both services must name the same isolated directory. Never substitute the website connection or seed a production directory with a test account. If the directory is new, the platform owner can set up the first Free business under **Owner tools → Desktop licenses → Lenlu BM** in OGD. Recheck with `node native/release-ready.mjs` and verify actual owner and staff sign-in before distribution.

## Open release checks

- [ ] The service readiness probe returned HTTP 503 on 27 December. Verify owner and staff sign-in after the service is available.
- [ ] Confirm Windows publisher signing, Apple notarization, live distribution and a real prior-version upgrade with encrypted pending work. Inspection artifacts are unsuitable for distribution.
- [ ] Validate live private spreadsheet reconciliation, mobile hardware, scanners and physical receipt printers separately. All business data used here was synthetic.
