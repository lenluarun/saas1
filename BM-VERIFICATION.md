# Lenlu BM 1.0.5 verification, 29 December 2026

See [the current checklist](native/TODO.md) for exact jobs and archive hashes from the [native](https://github.com/lenluarun/saas1/actions/runs/52476518122) and [desktop](https://github.com/lenluarun/saas1/actions/runs/52476518125) inspections of `3d3fe842dfe01be4b3d7d60ac01b8b3a395e6a53`. The controlled full-frame comparison matched 20 views with a separate Quotations recheck. Default browser painting differed on three badge pixels in two previous runs. The candidate is unsigned and distribution remains blocked.

The public staff page is reachable. A fresh live login on a licensed Windows machine is still required. Private Sheets returned HTTP 409 with `BM_SETUP_REQUIRED`. Preserve device keys, pending records and existing installations. No preview or release was published by these checks.

# Lenlu BM 1.0.5 verification, 28 December 2026

## Windows website workspace and Private Sheets

The [earlier desktop run](https://github.com/lenluarun/saas1/actions/runs/52250458162) used `bcfd4ae`. Its source tree matches [7e46b0b on main](https://github.com/lenluarun/saas1/commit/7e46b0bde18fadef609bc5d10733bced54047041). These inspection packages predate the private receipt changes on this review branch.

- [x] **Lenlu BM** opens [Staff sign-in](https://bm.lenlu.me/staff) on this Windows build. Checked the live staff page, health and mode endpoints. All returned 200. An anonymous data request returned 401. An empty login returned 400 without a session cookie.
- [x] **Lenlu BM (Private Sheets)** uses its own directory. Its empty login returned 409 with `BM_SETUP_REQUIRED`. OGD activation checks the installation license. Website sessions and private workspace sessions are separate.
- [x] The [Windows job](https://github.com/lenluarun/saas1/actions/runs/52250458162/job/161580298693) passed installation, repair, downgrade protection and removal. Its disposable business passed staff login, reload, sign-out, revocation, two-factor login and cash checkout. Independently compared the 16 Windows and Edge image pairs. All matched pixel for pixel.
- [x] Verified all five GitHub archive digests and checked each package against its manifest and checksum file. Both Mac app bundles contained version 1.0.5, ID `me.lenlu.bm`, the production hostname and the expected CPU architecture.
- [x] On 28 December an authorized business owner signed in through the live website staff form. The owner overview opened and survived a full reload. After sign-out, reopening the same protected route showed the staff sign-in form. The live browser check used the website. The packaged Windows login and checkout tests used an isolated business.
- [x] Browser checks on the review branch covered 64 routes at 10 widths from 320 to 1920 pixels. No horizontal overflow or page errors were reported. The private directory still required enrollment after website sign-out.

| Inspection package | Bytes | Package SHA-256 |
| --- | ---: | --- |
| Windows x64 | 26902177 | `bfb96591815156ad19ddc6268b530d3cc3be341b086d80d6a42ab337e36f377e` |
| macOS Intel | 42026943 | `29936d9b1723a6f25b87adf64ac74c5dad6a5d8b8c5e079ab696210265d75f46` |
| macOS Apple silicon | 41908124 | `e400ef80c5abfeeb95e15004ff999ab523f0e36a7b2690e349cf8542a8a673e3` |
| Linux x64 | 44778039 | `3b92d2f6cf7c34d56da7a4f987df9ef28c487142ae0dd84eb97ae794d80b66e8` |

## Production sign-in

- [x] The BM and OGD deployments succeeded. BM site and database health, OGD health and OGD licensing configuration passed. Anonymous access to OGD's owner endpoint returned 401.
- [x] Rechecked the live native readiness endpoint and an empty login without credentials. Both returned HTTP 409 with `BM_SETUP_REQUIRED`. The login response disabled caching and issued no session cookie. The initial HTTP 503 has cleared. The owner must finish enrollment before the first login.
- [x] The Qt harness now tests owner setup in addition to HTTP 503, incompatible schema and website storage. None of these conditions sends login credentials. The release check still requires HTTP 200, Sheets storage and schema 1.
- [ ] In [OGD Admin](https://ogd.lenlu.me/admin), open **Owner tools → Desktop licenses → Lenlu BM** and create the first workspace privately. Run `node native/release-ready.mjs` afterwards. Verify live owner and staff sessions and logout before distribution.

## Earlier installer checks

The [desktop checks](https://github.com/lenluarun/saas1/actions/runs/52134757402) and [native inspection](https://github.com/lenluarun/saas1/actions/runs/52134757327) passed on [243ce15](https://github.com/lenluarun/saas1/commit/243ce1506a076abdb28716a4ccf628b785d3ad36). The native source tree is `c877cc1b930f595f470f4cd870d3a371d5f0265d`. Signing and publication were skipped.

- [x] Windows x64 rejected missing or incorrect terms, installed in a clean profile, verified shortcuts and executable identity, started with TLS, restored a missing Qt plugin, refused a simulated downgrade and uninstalled.
- [x] Intel and Apple silicon macOS runners extracted the respective app bundles, checked architecture, version, identity, camera disclosure and ad hoc signature integrity, and tested startup, replacement, rollback and removal.
- [x] All four desktop targets passed signed test receipt checks for device binding, grace, revocation, update metadata and downloads.
- [x] Windows, Android and iOS inspection builds contained the expected service address. The checks rejected the simulator and test launcher. The Android APK included 21 ARM64 libraries with 16 KB alignment. The unsigned iOS bundle declared iPhone and iPad support.
- [x] Matched the seven uploaded archives to the build commit, artifact IDs and SHA-256 values in the runner logs.

These hashes cover the GitHub Actions archives. They do not identify individual files inside the archives.

| CI job and artifact | Archive bytes | Archive SHA-256 |
| --- | ---: | --- |
| [bm-desktop-macintel](https://github.com/lenluarun/saas1/actions/runs/52134757402/job/161209611360) | 41925543 | `95cbbd1ed33b467342ea90d3b5c66b34650e45851f58d57fc297e0695ed69d81` |
| [bm-desktop-macarm](https://github.com/lenluarun/saas1/actions/runs/52134757402/job/161209611389) | 41806990 | `b3be4e9d8a2453a5e0881fb3e8b526d0cd7fca13330d60ef84693edab6d83895` |
| [bm-desktop-win](https://github.com/lenluarun/saas1/actions/runs/52134757402/job/161209611409) | 24110636 | `99e2c361dd7919a8cb27607fc5ec61a84dfee2557b6768ade0f2cf81fe80d11e` |
| [bm-desktop-linux](https://github.com/lenluarun/saas1/actions/runs/52134757402/job/161209611010) | 44496268 | `a46197397821d581cf81cf5fa96ef8458ad8517e0cab74cef8e736e1f888bc48` |
| [native-android](https://github.com/lenluarun/saas1/actions/runs/52134757327/job/161209713384) | 16512832 | `40daaf998286fa920eb890f71c180f039291dedae488dab5ef90ec51282851a3` |
| [native-ios](https://github.com/lenluarun/saas1/actions/runs/52134757327/job/161209713516) | 8905759 | `6cc9f4df86ae9629f1058056e8d35fa174759b6535500a83674a9e4634404e60` |
| [native-windows](https://github.com/lenluarun/saas1/actions/runs/52134757327/job/161209713363) | 26719528 | `ef1c10903e787297f4a16ed6e765962b40da013d88348886d41f78e7e459b650` |

All seven downloaded archives matched the GitHub API and runner checksums. All four packages matched the manifests and checksum files inside the desktop archives. The actual Linux archive passed installation, activation and repair in a disposable profile with a local release service. The original update key and backup data survived.

| Inspection package | SHA-256 |
| --- | --- |
| Windows x64 setup | `f906b90a66dc503d11e2af459c200e13c5f2a08940c903a962450781cbed09a7` |
| macOS Apple silicon | `6adbd605fb7523a86729089d7917c2dd0249e6664600147d50c4f44cb6c3bf4a` |
| macOS Intel | `4a99ac3938ae9e869719934837dad97f728ec2ba39c095d529b27895fb4cdde9` |
| Linux x64 | `2dc8418c6f638e087a1aab90fa55094ebf8bce5e460295f19b03746d85798fe4` |

## Receipts and reconciliation

- [x] Two simulated gate operators reviewed the same pass and submitted offline admissions by QR token and short code. Replays retained a single admission and identified the winning gate. Simulated transfer and cancellation after review invalidated both prior credentials.
- [x] Rejected staff self-elevation, owner modification, mismatched roles and changes to a different business. A cashier reassigned to gate lost both active sessions. A new gate session could neither sell nor retrieve the old receipt. The owner still saw the original seller after removal.

- [x] A manual bill survived a lost response and a retry with the same operation ID. Repeated edits produced a single new version. Verified PDF access for the owner and issuing manager, with denial for a cashier, an anonymous reader, the wrong department and a token for another tenant.
- [x] Retried an order and interrupted packing after commit. After signing back in, the packer completed two scans with one dispatch and one remaining unit from three. The website and directory databases held no orders or manual bills.

- [x] All 59 backend tests and the TypeScript check passed locally. The compiled Worker, production configuration check and deployment dry run passed. The earlier native inspection covers the unchanged Qt application.
- [x] Simulated an interrupted write, lost acknowledgement and corrupted read. Retrying produced a single receipt. A 7 MiB multilingual test field survived chunked storage. Adding 2 MiB exceeded the 8 MiB request limit and preserved the prior revision. JSON encoding and other business records count towards the limit.
- [x] Owner reports page through older receipts in batches of 50. The Qt test loaded 51 receipts from the same instant. A credit on an old sale reduced the current register total to ₹9.60. Counting ₹10.00 produced a ₹0.40 variance.
- [x] Reproduced a Sheets join that put two sales' items on both receipts. The regression tests cover separate payment splits and items, a retried partial refund, competing sales for the last available units, expired stock, and event ticket totals.
- [x] Simulated two staff sessions after a restart. Only one sale consumed the remaining units. Retrying a partial return produced one credit and restored three units. The current report matched the synced receipt list.
- [x] Verified private receipt access for the seller, owner and retail manager. A different cashier, a manager in another department and an anonymous client could not read it.

## Printed receipt checks

- [x] Ran `node --import tsx tests/receipt-output.mjs` with Python 3 and PyMuPDF 1.26.6. A 96-item receipt spanned seven A4 pages, two 58 mm pages and two 80 mm pages. Verified the item order, wrapped accented Latin text, custom text, discounts, coupon, split tax, cash and card payments, credit note and ₹897.75 retained after the return.
- [x] All extracted words and QR images were within page bounds. Each receipt had one QR code clear of the text. Decoding a 203 dpi raster of the printed code returned the original synthetic URL in each format.
- [x] Verified Tamil and Hindi text in private native A4, 58 mm and 80 mm PDFs. Inspected the rendered mixed-script heading and items. Checked exact text extraction across a wrapped Tamil item and Hindi notes in manual bills. The local Worker test checks both font weights and keeps the additional fonts out of website PDFs.
- [x] Checked that the private manual bill and receipt endpoints returned PDFs containing both scripts. A receipt token issued for another business could not retrieve a PDF or a printer job. Verified the amount, QR data, module size and cut instruction in both raw receipt widths using a simulated workspace.
- [x] The server embeds subsets of Noto Sans Tamil and Devanagari only for native documents that use the script. Run `python3 deploy/indic-fonts.py` with Debian `fonts-noto-core` to regenerate the packaged sources. The font license is in `public/Noto-Sans-LICENSE.txt`.
- [ ] Check physical printer output. Use PDF for multilingual receipts. The raw ESC/POS text path remains ASCII only.

## Native sign-in

- [x] Tested protected CSV cells containing formula prefixes, whitespace, invisible Unicode characters and quotes. Numeric negative amounts remain usable. The cached report date respects midnight in India and the last server business day. Older snapshots display the actual dates in the period picker.
- [x] The compiled Worker rejects website-only, empty, disabled and orphaned directory records. A configured business login returns HTTP 200 with Sheets storage and schema 1. Missing and malformed bindings return a retryable 503 without consuming a login attempt or echoing connection information.
- [x] Exercised the first business setup from OGD in Chromium with an isolated database. The readiness probe moved from 409 to 200. The owner and a newly added cashier signed in with separate BM credentials, received the expected roles and lost access after logout. The OGD passcode could not sign in to BM.
- [x] Passed the compiled Worker suite, the production configuration check and a deployment dry run. Invalid role, account and package metadata blocked workspace loading.

## Open release checks

- [ ] Confirm Windows publisher signing, Apple notarization, live distribution and a real prior-version upgrade with encrypted pending work. Inspection artifacts are unsuitable for distribution.
- [ ] Validate live private spreadsheet reconciliation, mobile hardware, scanners and physical receipt printers separately. All business data used here was synthetic.
