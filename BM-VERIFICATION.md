# Lenlu BM 1.0.5 verification, 27 December 2026

The [desktop checks](https://github.com/lenluarun/saas1/actions/runs/52130413263) and [native inspection](https://github.com/lenluarun/saas1/actions/runs/52130413137) passed on [5e49802](https://github.com/lenluarun/saas1/commit/5e49802865fa2b01074ada48052afecb151b96fe). Preview signing and publication were skipped. The follow-up commits add tests and this verification record. The native source tree remains `b8e0d34478057c82c47e4e02841ad38d3ad89e7b`.

## Installer checks

- [x] Windows x64 rejected missing or incorrect terms, installed in a clean profile, verified shortcuts and executable identity, started with TLS, restored a missing Qt plugin, refused a simulated downgrade and uninstalled.
- [x] Intel and Apple silicon macOS runners extracted the respective app bundles, checked architecture, version, identity, camera disclosure and ad hoc signature integrity, and tested startup, replacement, rollback and removal.
- [x] All four desktop targets passed signed test receipt checks for device binding, grace, revocation, update metadata and downloads.
- [x] Windows, Android and iOS inspection builds contained the expected service address. The checks rejected the simulator and test launcher. The Android APK included 21 ARM64 libraries with 16 KB alignment. The unsigned iOS bundle declared iPhone and iPad support.
- [x] Matched the seven uploaded archives to the build commit, artifact IDs and SHA-256 values in the runner logs.

These hashes cover the GitHub Actions archives. They do not identify individual files inside the archives.

| CI job and artifact | Archive bytes | Archive SHA-256 |
| --- | ---: | --- |
| [bm-desktop-macintel](https://github.com/lenluarun/saas1/actions/runs/52130413263/job/161195722360) | 41925044 | `083520c6f8d9d74299f0c331c0f2243b0bb7c7c5805c5638903ddc0286837f54` |
| [bm-desktop-macarm](https://github.com/lenluarun/saas1/actions/runs/52130413263/job/161195722561) | 41806152 | `509d74ef07143ee92cacab9d580b3bca852ba0b77ea2bc9f752d278b77c3826f` |
| [bm-desktop-win](https://github.com/lenluarun/saas1/actions/runs/52130413263/job/161195722676) | 24110355 | `49e47c52051d5ec6f00ac345028dede70a4469a2504ba46a591917042e25dade` |
| [bm-desktop-linux](https://github.com/lenluarun/saas1/actions/runs/52130413263/job/161195722552) | 44480008 | `c0350b6b5a03bfa72be1442bf4e80186cea46ef7f677134a848b405b7550915d` |
| [native-windows](https://github.com/lenluarun/saas1/actions/runs/52130413137/job/161195818541) | 26719347 | `4ed19094cfd2e53baa9b3aebce4fbc5535d62ccb5450f4d6e00fa3646c3d6d7b` |
| [native-android](https://github.com/lenluarun/saas1/actions/runs/52130413137/job/161195818577) | 16512927 | `fb3f2edf669ecb552e0b7de3ae75a61d3243863f9efaebf2b61ac72c16ade295` |
| [native-ios](https://github.com/lenluarun/saas1/actions/runs/52130413137/job/161195818646) | 8903323 | `7732052f7168989decdc88a7bc6d93ac933e60a0c8e525629d5276d27ffa5a62` |

All seven downloaded archives matched the checksums above. The three installer package digests below also matched the manifest and checksum files inside each desktop archive.

| Inspection package | SHA-256 |
| --- | --- |
| Windows x64 setup | `f2e0ac91063cdbdca264c2227001e3b9b02e902d57a7ac84b37f68f7cccae2a5` |
| macOS Apple silicon | `684ab8ed23d735c39b022291e747259c9c6f8b58a71f72a21e52c620d6cbcfbe` |
| macOS Intel | `b61742bd385342b9ab976ca31ff8539d9eb6ece8f09571953af32e2f64c0d962` |

## Receipts and reconciliation

- [x] A manual bill survived a lost response and a retry with the same operation ID. Repeated edits produced a single new version. Verified PDF access for the owner and issuing manager, with denial for a cashier, an anonymous reader, the wrong department and a token for another tenant.
- [x] Retried an order and interrupted packing after commit. After signing back in, the packer completed two scans with one dispatch and one remaining unit from three. The website and directory databases held no orders or manual bills.

- [x] All 56 backend tests, the Qt harness, the resource check and compiled Worker tests passed locally. The website browser and responsive checks passed on the desktop candidate.
- [x] Simulated an interrupted write, lost acknowledgement and corrupted read. Retrying produced a single receipt. A 7 MiB multilingual test field survived chunked storage. Adding 2 MiB exceeded the 8 MiB request limit and preserved the prior revision. JSON encoding and other business records count towards the limit.
- [x] Owner reports page through older receipts in batches of 50. The Qt test loaded 51 receipts from the same instant. A credit on an old sale reduced the current register total to ₹9.60. Counting ₹10.00 produced a ₹0.40 variance.
- [x] Reproduced a Sheets join that put two sales' items on both receipts. The regression tests cover separate payment splits and items, a retried partial refund, competing sales for the last available units, expired stock, and event ticket totals.
- [x] Simulated two staff sessions after a restart. Only one sale consumed the remaining units. Retrying a partial return produced one credit and restored three units. The current report matched the synced receipt list.
- [x] Verified private receipt access for the seller, owner and retail manager. A different cashier, a manager in another department and an anonymous client could not read it.

## Printed receipt checks

- [x] Ran `node --import tsx tests/receipt-output.mjs` with Python 3 and PyMuPDF 1.26.6. A 96-item receipt spanned seven A4 pages, two 58 mm pages and two 80 mm pages. Verified the item order, wrapped accented Latin text, custom text, discounts, coupon, split tax, cash and card payments, credit note and ₹897.75 retained after the return.
- [x] All extracted words and QR images were within page bounds. Each receipt had one QR code clear of the text. Decoding a 203 dpi raster of the printed code returned the original synthetic URL in each format.
- [ ] The embedded regular and bold fonts lack the glyphs for the Tamil and Hindi samples. The current renderer replaces those characters with question marks. Verify script coverage and shaping before relying on these PDFs for such orders. Physical printing remains untested.

## Native sign-in

- [x] Tested protected CSV cells containing formula prefixes, whitespace, invisible Unicode characters and quotes. Numeric negative amounts remain usable. The cached report date respects midnight in India and the last server business day. Older snapshots display the actual dates in the period picker.
- [x] The compiled Worker rejects website-only, empty, disabled and orphaned directory records. A configured business login returns HTTP 200 with Sheets storage and schema 1. Missing and malformed bindings return a retryable 503 without consuming a login attempt or echoing connection information.
- [x] Exercised the first business setup from OGD in Chromium with an isolated database. The readiness probe moved from 503 to 200. The owner and a newly added cashier signed in with separate BM credentials, received the expected roles and lost access after logout. The OGD passcode could not sign in to BM.
- [x] Passed the compiled Worker suite, the production configuration check and a deployment dry run. The Qt test rejected HTTP 503, a different schema and the wrong storage type before sending a login. Invalid role, account and package metadata blocked workspace loading.

For an authorized deployment, configure a dedicated directory credential in the BM Worker secret store. Both services must name the same isolated directory. Never substitute the website connection or seed a production directory with a test account. If the directory is new, the platform owner can set up the first Free business under **Owner tools → Desktop licenses → Lenlu BM** in OGD. Recheck with `node native/release-ready.mjs` and verify actual owner and staff sign-in before distribution.

## Open release checks

- [ ] The service readiness probe returned HTTP 503 on 27 December. Verify owner and staff sign-in after the service is available.
- [ ] Confirm Windows publisher signing, Apple notarization, live distribution and a real prior-version upgrade with encrypted pending work. Inspection artifacts are unsuitable for distribution.
- [ ] Validate live private spreadsheet reconciliation, mobile hardware, scanners and physical receipt printers separately. All business data used here was synthetic.
