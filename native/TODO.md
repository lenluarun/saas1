# Lenlu BM pending work

**29 December 2026 · Start with the [two-edition checklist](WORKSPACE-TODO.md) and [continuation prompt](CONTINUE.md).** The following detailed tasks are retained for regression testing. The new checklist supersedes old branches, site-wrapper instructions, mandatory spreadsheet pairing and preview release instructions.

**28 December 2026 · Local login and reset candidate · Live enrollment pending approval**

- [x] Rechecked the native handshake without credentials. HTTP 409 with BM_SETUP_REQUIRED supersedes the earlier HTTP 503. The first private business is missing.
- [x] Tested separate app login, OGD-only recovery, expiry, single use, revoked sessions, retained two-factor verification and independent site credentials. Rehearsed first-owner enrollment and logout using a disposable directory. See [the app guide](WORKSPACE.md).
- [ ] Get approval for the first business, owner, plan and operator. Confirm a protected provisioning procedure. The latest OGD panel supports first-owner setup. Confirm the exact owner, business and plan before enrollment.
- [ ] After separate approval, verify OGD mail binding, owner enrollment, actual delivery, phone and desktop sign-in, sign-out, revocation on reconnect and role isolation. Keep public releases, real accounts and Google changes on hold.

**Historical checkpoint · 26 December 2026 · Production build inspection · Publication blocked**

**Checkpoint · 29 December 2026 · Candidate 1.0.5 · Verification only**

## Recovery and workspace checks · 29 December

**OGD confirmation is live.** Cloudflare deployed [99756ab](https://github.com/lenluarun/ogd/commit/99756ab1d4483c85dc549a64e9e7ed899b9d2d60) to 100% of OGD traffic. After propagation, the live AdminPortal bundle matched the local build in both requests. The new screen verifies the returned business and owner before showing success. It does not create an account during deployment. The public BM probe still returned HTTP 409 with `BM_SETUP_REQUIRED`.

The current BM changes are approved for verification on the review branch only. The 3d3fe84 archives below predate them. Never use those archives as evidence of these fixes.

- [x] Killed the Qt process after a lost packing acknowledgement, restored a synthetic encrypted workspace offline and signed back in online. The new guard retained one encrypted scan through a failure before commit, a lost reply and an incomplete HTTP 200. Four attempts used one operation ID. Only one operation was committed.
- [x] Verified that session restoration honors the earliest of session expiry, license expiry and 12 hours. Tested the limit calculation and a synthetic encrypted keyring. Platform key stores, clock changes on hardware and a physical reboot remain open.
- [x] Passed 11 simulated Sheets tests. Tested pre-commit failure and lost acknowledgement for invoice edits, partial returns, packing, orders and admissions. Expired packer and gate sessions required fresh authentication before the original IDs could be retried.

## Previous verification · 3d3fe84

**Publication is blocked.** The live service still requires the first BM workspace. A fresh live website session, the licensed Windows sign-in test, Google authorization and a Windows publisher certificate are outstanding.

- [x] [Review source](https://github.com/lenluarun/saas1/commit/3d3fe842dfe01be4b3d7d60ac01b8b3a395e6a53) `3d3fe842dfe01be4b3d7d60ac01b8b3a395e6a53` contains the website from `145747b`. [Native verification](https://github.com/lenluarun/saas1/actions/runs/52476518122) and [desktop verification](https://github.com/lenluarun/saas1/actions/runs/52476518125) passed at the same revision. Android preview, live login and release jobs were skipped.
- [x] Verified six archive hashes and their contents, including the Windows app source and tree, the unsigned ARM64 APK and the iPhone and iPad bundle. The job table and archive hashes appear below.
- [x] Matched the website and Windows app in 20 full-frame captures and an additional Quotations comparison. The controlled test disabled partial rasterization and partial swaps on both test processes. Two earlier runs using normal rendering differed on three pixels in a rounded border.
- [x] Passed 64 BM tests, a browser suite, 64 responsive routes at 10 widths, local Qt tests, compiled Worker checks and a deployment dry run. The first local MongoDB container exited with code 139. Reran against an isolated replica with the project file limit. The desktop and native CI jobs used independent databases.
- [ ] Check the three default-rendering pixels across user hardware and driver versions. The full-frame result covers the tested environment and the listed pages.

## Workflow jobs

| Workflow | Job | Result |
| --- | --- | --- |
| Native | [version](https://github.com/lenluarun/saas1/actions/runs/52476518122/job/162342304495) | success |
| Native | [verify](https://github.com/lenluarun/saas1/actions/runs/52476518122/job/162342401252) | success |
| Native | [windows](https://github.com/lenluarun/saas1/actions/runs/52476518122/job/162342401302) | success |
| Native | [ios](https://github.com/lenluarun/saas1/actions/runs/52476518122/job/162342401324) | success |
| Native | [android](https://github.com/lenluarun/saas1/actions/runs/52476518122/job/162342401475) | success |
| Native | [android-preview](https://github.com/lenluarun/saas1/actions/runs/52476518122/job/162343924549) | skipped |
| Native | [release](https://github.com/lenluarun/saas1/actions/runs/52476518122/job/162345936055) | skipped |
| Desktop | [desktop (macos-15-intel, macintel, x86_64)](https://github.com/lenluarun/saas1/actions/runs/52476518125/job/162340476600) | success |
| Desktop | [desktop (ubuntu-24.04, linux, x86_64)](https://github.com/lenluarun/saas1/actions/runs/52476518125/job/162340477001) | success |
| Desktop | [desktop (windows-2022, win, x86_64)](https://github.com/lenluarun/saas1/actions/runs/52476518125/job/162340477127) | success |
| Desktop | [desktop (macos-15, macarm, arm64)](https://github.com/lenluarun/saas1/actions/runs/52476518125/job/162340477166) | success |
| Desktop | [live-login](https://github.com/lenluarun/saas1/actions/runs/52476518125/job/162340479021) | skipped |

## Archive provenance

The six rechecked ZIPs matched their GitHub sizes and SHA-256 values and passed member CRC checks. The unsigned runtime checks confirmed version 1.0.5, the production BM hostname and the absence of test ports and launcher flags. Android had 21 ARM64 libraries aligned for 16 KB pages. The iOS archive declared iPhone and iPad, camera use and bundle ID `me.lenlu.bm`. The Windows signing input identified the commit and source tree above.

| GitHub archive | Bytes | SHA-256 | Verification |
| --- | ---: | --- | --- |
| [bm-desktop-linux](https://github.com/lenluarun/saas1/actions/runs/52476518125/artifacts/18125392743) | 44,482,193 | `a6f7f18addacea432da3ff69e2fa5ac056afe4cb23a1395118e6927f4aed9b2e` | CI only |
| [bm-desktop-macarm](https://github.com/lenluarun/saas1/actions/runs/52476518125/artifacts/18126057674) | 41,807,217 | `c0d607704222d68f62a2b1bdcc002d3cde0fbcb39b16ccb7c978edc13c21ef03` | CI only |
| [bm-desktop-macintel](https://github.com/lenluarun/saas1/actions/runs/52476518125/artifacts/18125328452) | 41,926,733 | `9af15de258891f3e06de8db8d521598ac22df57d3d3655a0645836a86171f931` | CI only |
| [bm-desktop-win](https://github.com/lenluarun/saas1/actions/runs/52476518125/artifacts/18126456637) | 26,405,187 | `940ab6c060fc88c5b8b26a80cab64c8f33cd9ae16d7d90dac8af1dce0cbc68f7` | Rechecked |
| [bm-windows-comparison](https://github.com/lenluarun/saas1/actions/runs/52476518125/artifacts/18126291223) | 3,818,339 | `cc04af8ed5852488f506de8f6ad2001b9926b7c2e8dbcfed9916b9aff4cbe20a` | Rechecked |
| [bm-windows-signing-input](https://github.com/lenluarun/saas1/actions/runs/52476518125/artifacts/18125987596) | 29,578,259 | `7e198e4b3f631ad3df4c3b14652aa141caa5b5206f091fe1d4fd7c68f8121854` | Rechecked |
| [native-android](https://github.com/lenluarun/saas1/actions/runs/52476518122/artifacts/18126720741) | 16,513,809 | `4df832a3ea578465bc2a5a67e052410ba5adfcc38e82682b3a662679abfd68ee` | Rechecked |
| [native-ios](https://github.com/lenluarun/saas1/actions/runs/52476518122/artifacts/18126113010) | 8,931,622 | `82181353086eda40298dd8ae25dd25738819d43556bc5bfe1106aaa26cbc101c` | Rechecked |
| [native-windows](https://github.com/lenluarun/saas1/actions/runs/52476518122/artifacts/18127230180) | 26,720,531 | `8cefc08d51566840579c204038d925f936cd1e97b66826f90547171496a19631` | Rechecked |

| Inner file | SHA-256 |
| --- | --- |
| Lenlu-BM-Windows-x64-unsigned.zip | `0f4e4468c9a7d993d49cde583d5aee088ebc9152c50bc11bae207e74c8b55076` |
| Lenlu-BM-arm64-unsigned.apk | `e4eafe4cb25c951cd774422f5c089b13bf93b6c6bf9d38e3398e52e4123ab35d` |
| Lenlu-BM-iOS-unsigned.zip | `705b4e71b6ecf08717620180d1b14fcfa59ef93445d462b89d22aea8b767d525` |
| Windows setup | `09b7e873ac513d9dd59023f6a115d9e3e3c661194b1f9245c1aab46556860f67` |
| Windows app before signing | `b7e5ffd6fda66726060d8e556ffb8f986bd58b3ef4b350897315801b159cef99` |

## Previous checks

- [x] On 29 December all 21 deployed website assets matched the build of `145747b`. That update changed website and server source during verification. The combined review run is linked above.
- [x] The [Windows test on 986aeea](https://github.com/lenluarun/saas1/actions/runs/52474932266/job/162335270606) reproduced the three antialiased pixels in both captures on Quotations. The lighter side reversed from the earlier run. Both test processes now request full frames with partial rasterization and partial swaps disabled. The default rendering discrepancy remains recorded. No changes were made to the production website styles or renderer settings.
- [x] Ran all four account and installer checks against a locally compiled 1.0.5 Linux runtime from `986aeea` and a disposable profile. Verified interrupted delivery, repair, invalid replacements, retained update state, rollback after a failed swap and recovery from verified cache. The local archive digest was `44e3b282dbc343f669a2de8e29518167c07e58da6280ce430230b58b2e5f79d6`.
- [x] Verified ownership boundaries, role and department changes, blocked owner edits, multiple session revocations, module removals, disabling through removal and the original seller on historical receipts. Presence tests cover login and activity. Attendance is outside the tested feature set.
- [x] Reconciled one admission between competing gates and rejected transferred and cancelled credentials after review. A second scan could not admit the same guest. Packing after navigation replayed the saved operation and the original item. Retried dispatch and stock changes appeared once.

- [x] On `336ad53` the [native run](https://github.com/lenluarun/saas1/actions/runs/52319906370) passed version, verification, Windows, Android and iOS. Preview and release were skipped. The [desktop push](https://github.com/lenluarun/saas1/actions/runs/52319906350) passed all four platforms. The website comparison matched all 20 views. Live login was skipped. The tree matches main `94ce2bc`.
- [x] Examined the [second Windows run](https://github.com/lenluarun/saas1/actions/runs/52328032470/job/161839552363) on the same revision. On Quotations, three pixels at the upper right of the publisher badge differed by one color level. All control bounds and styles matched. Keep the zero-pixel requirement and recheck with the same capture method on both sides.
- [x] Tested disconnected weighted pricing, discounts, tax rounding, blocked card and UPI payments, a local receipt reference, an unreadable journal without the key, profile isolation and migration of a synthetic legacy record. Opening a list of 55 bills kept the first 50. With 100,000-character notes it kept five. Tokens and payment details were absent from the cache.

- [x] The staff page and website health returned HTTP 200. Protected data returned 401 without a session. The separate private directory still reports HTTP 409 with `BM_SETUP_REQUIRED`. The live release check stopped before authentication.
- [x] Ran the website and platform browser suites and checked 64 routes at ten widths. All 21 production assets matched the local website build byte for byte.
- [x] Checked final A4, 58 mm and 80 mm PDFs for clipping, text and image overlap, multilingual content and QR decoding at 203 dpi. The long receipt used seven A4 pages or two thermal pages. Manual bill wrapping and script checks passed. Physical printing remains open.
- [x] Replayed simulated Sheets operations after both a failed write and a lost acknowledgment. Checked fractional batch transfers, unassigned stock, invalid quantities, a held cart, loyalty credit and reversal, a full refund, import, receiving, a debit note and ticket issue, deletion and restoration. See `tests/sheets.test.ts`.
- [x] Tested an empty directory, enrollment, independent sign-in, a limited unpaired account and logout locally. Checked owner approval, package digests, staff revocation, downgrade, suspension and renewal with isolated accounts. Restarted the simulator and confirmed one receipt and shared stock after a retry.
- [x] Checked device binding, offline grace, revocation, update metadata, interrupted downloads and integrity locally with the Qt licensing test. No live activation was used.

## Production checklist

- [x] Checked the live native readiness endpoint on 26 December without sending login credentials. It returned HTTP 503. The app requires an active workspace directory. Website accounts and the simulator cannot substitute for it.
- [x] Added an unsigned production build check and tested the readiness probe against healthy, unavailable, redirected, malformed, incompatible and offline responses. Rechecked the live failure. Verification builds do not sign or publish.
- [x] Verified `336ad53` Windows runtime, Android ARM64 APK and iOS app against the production origin and version. Confirmed unsigned status, application IDs, absence of test launcher or loopback service, runtime files and checksums. Matched uploaded artifacts to this exact run.
- [ ] Recheck the live handshake with `node native/release-ready.mjs`. Resolve the directory outage only with new authorization. Require HTTP 200, Sheets storage and schema 1. Then verify authorized owner and staff sign-in, sign-out, scope, expiry, offline restore and revocation.
- [ ] Verify actual private spreadsheet pairing and reconciliation when authorized. Keep the website unchanged. Check live readback, network interruption, retries and recovery with two devices before a production rollout.
- [ ] Check each document format against its PDF or actual printer output, including custom fields, QR placement, discounts, coupons, taxes, long and multilingual descriptions, credits, split tender and page breaks. Verify stale drafts, queued bills, old pending records and offline cache eviction.
- [ ] Confirm the intended production distribution channel and signing availability. Current manual publication creates a public prerelease with Android preview signing. It does not meet the production-only requirement. Keep unsigned Android for inspection. Do not release any preview, unsigned inspection artifact or simulator.
- [ ] Before any separately authorized rollout, verify downloads and provenance against the approved commit. Test a rollback using the prior verified runtime and preserved encrypted data. Stop distribution on any sign-in, sync or reconciliation failure. Preserve records and pending writes for recovery.

## App checks completed on Windows

- [x] Verified the separate launcher, readiness feedback, three synthetic staff roles, a simulated spreadsheet save and read, and reopening a ₹25.50 invoice after an offline restart with protected session storage.
- [x] Confirmed the ₹48.20 live draft total, unpaid checkout preview, completed and pending receipts, saved invoices and receipt studio sample. Exercised 58 mm, 80 mm and A4 selectors at compact widths. Protected recent bill copies are capped at 50 entries and 512 KiB.
- [x] Tested 19 Qt views across 13 widths and compared 12 workspace screens at three widths with the unchanged local website. These desktop tests do not establish phone hardware behavior.
- [x] Reviewed [verification run 51822890495](https://github.com/lenluarun/saas1/actions/runs/51822890495) for BM `8863cf5`. Version, verification, Windows, Android and iOS passed. Signing and publication were skipped.

Use the [continuation prompt](#continuation-prompt) with this checklist. Record the evidence and the remaining gaps for each task. Continue independent local tests while release or live-service work is blocked.

## What has already passed locally

- [x] Diagnosed the Android Qt context problem from [run 51813204184](https://github.com/lenluarun/saas1/actions/runs/51813204184) and built the corrected unsigned ARM64 APK. Confirmed the separate application ID, optional camera features, loopback HTTP policy and 16 KB alignment for 21 libraries.
- [x] Passed 50 BM backend tests, website browser and responsive suites, edge build and compiled Worker checks. The Qt harness covered checkout, refund, exchange, gate sync, packing replay, recovery, reporting and compact layouts.
- [x] Verified local simulated Sheets pairing, staff access, invalid keys, tenant isolation, duplicate suppression, restart recovery, stock and authenticated document formats. No live Google result exists.
- [x] Verified unsigned Windows CLI and wizard payloads, startup, license decline, simulated upgrade from a 1.0.4 marker, repair, downgrade refusal and disposable uninstall. The prior preview stayed installed.

## 1. Verify the current source

The following archive digests apply to `336ad53` only. The archived app binaries contained the production origin and excluded both simulator ports and the test launcher. The iOS app declared `me.lenlu.bm`, iPhone and iPad support and the camera purpose. The Android APK included 21 aligned ARM64 libraries.

| Workflow artifact | GitHub archive SHA-256 |
| --- | --- |
| [bm-desktop-win](https://github.com/lenluarun/saas1/actions/runs/52319906350/artifacts/18059034120) | `ef2c611ec3b105472d415456e825a555390a6fceb1ed1e629abc9bec2961938f` |
| [bm-windows-comparison](https://github.com/lenluarun/saas1/actions/runs/52319906350/artifacts/18060003502) | `554ed7882d96e95a337b99679cc824addac8ac92f5bad1d43410859696a7e9a5` |
| [bm-windows-signing-input](https://github.com/lenluarun/saas1/actions/runs/52319906350/artifacts/18061580573) | `f5caf7d38d035addd16120d956f07c5214e223f5606fdeeee06a5d711dcc834d` |
| [native-android](https://github.com/lenluarun/saas1/actions/runs/52319906370/artifacts/18059937753) | `a348f96b68c11566808c80fe74051b39e77864e7b1ac4e667045f3af57a1c891` |
| [native-ios](https://github.com/lenluarun/saas1/actions/runs/52319906370/artifacts/18059749906) | `b8d3a60d49fd75fa6fa5c81d6ff289b8de7f9370df5052ae2d4fbeb6a25048f5` |
| [native-windows](https://github.com/lenluarun/saas1/actions/runs/52319906370/artifacts/18059349377) | `5c28f0512f578ebf00763069c67e8559ecb3b851321358185df1e56cd46b1bb2` |

- [x] Passed local TypeScript checks, all 63 BM tests, browser checks, resource validation, the production Worker build, secret declaration validation, the compiled Worker tests with a separate control database and the deployment dry run.

- [x] Matched all verification jobs to the exact source revision. Recorded previous failures and the final artifacts above.
- [x] Reproduced the report heading problem locally and checked the Windows pixel differences on the Windows runner. Reran browser, Qt, resource, backend and compiled Worker checks using separate control storage.
- [x] Compared the compiled artifacts from `336ad53` to the workflow revision and production flags, including the fresh iOS archive, bundle ID, privacy declaration and service endpoint.
- [x] Review the current readiness and manifest checks. Reject incompatible servers before credentials are submitted. Preserve role, tenant, operator, package and Sheets storage checks.

## 2. Offline work, staff and documents

- [x] Exercised cached cash checkout, weights, discounts, tax, receipt references, electronic tender rejection, stock reservation and forced restart replay.
- [x] The Qt harness reopened offline after forced termination, restored the edited version 2 invoice and customer, preserved the used pass and installed packages, and queued an offline manual invoice. On reauthentication it stored exactly one ₹7.00 bill.
- [ ] Interrupt each write before and after server commit. Retry with the same operation ID after reconnect, expiry and reauthentication. Check for one sale, receipt, stock movement or admission, visible conflicts and retained encrypted pending records.
- [x] Tested two simulated staff clients competing for the last units and for 1.125 kg of a 1.5 kg batch. Replayed the remaining 0.375 kg allocation and a partial transfer three times each. The history had exactly three movements, both bins held 0.75 kg and the app now preserves placement order. Advanced the business clock across India midnight. Sellable stock fell from six to four while physical stock remained nine. Checked Qt expiry labels at zero, seven and eight days and after expiry.
- [ ] Repeat the staff and activity checks with enrolled devices, including access removal while offline.
- [ ] Verify private bill and receipt permissions for owner, manager, cashier, wrong department and another tenant. Check 58 mm, 80 mm and A4 layouts, local receipt recovery and real ESC/POS output. Review any remaining public QR or invoice links in private workspace mode.

## 3. Reports and storage limits

On 28 December, the first [verification run](https://github.com/lenluarun/saas1/actions/runs/52318095306/job/161805655604) failed at Qt stage 47. Reproduced locally. The new assertion expected a mixed-case heading that the app renders in uppercase. The corrected check still requires the exact hours.

- [x] Compared the six Qt CSV exports online and offline byte for byte using `tests/native-reports.ts`. Four distinct bills gave ₹200 gross, ₹55 refunds, ₹145 net and ₹9.60 expected cash. Counted cash of ₹10 yielded ₹0.40 variance. A repeated sale contributed once in every report.
- [x] Checked all presets, custom dates, seller, department, payment and channel filters, the IST Sunday to Monday and month boundary, peak and quiet hours, seller changes, last sync and late credits. Owner-only pagination returned 51 older sales in two pages. Formula-like names were escaped.
- [x] Measured a local simulated connector with one sale, line, payment and operation per transaction. The 11,700-sale request used 8,345,142 bytes. The 11,800-sale attempt hit the 8 MiB request limit and all 11,700 previous sales were readable. Use encoded bytes for planning. Larger operations need incremental storage before hitting the limit. Row counts vary with record content.
- [ ] Confirm comparable memory use and latency in the target Worker environment. Local Node measurements exclude network and Google service time.

- [x] Reconcile reports and CSVs against a multi-day fixture with multiple sellers, split payments, discounts, taxes, partial and full refunds, exchanges, unsettled balances and duplicate retries. Check gross, net, average, units, payment totals and Z-report cash variance.
- [x] Compared all six CSVs with and without a real pending receipt in the isolated Qt harness. The pending notice appeared and exports remained unchanged. After a forced restart, the queued sale reached the server once.
- [x] Add bounded history queries or pagination where older bills or late credits fall outside the snapshot. Verify role-based report access, export safety and parity between cached and online reports.
- [ ] Test every supported operation through the Sheets adapter, including orders, packing, returns, tickets, loyalty, manual billing and inventory. Review Mingo query and aggregation behavior in the Worker, permitted inputs, memory and latency. Keep queries server-defined.
- [x] Stress the snapshot limits, concurrent revisions, interrupted writes, recovery, retries and corruption handling. Measure when incremental storage or a smaller snapshot is required. Keep business records out of website and control databases.

## 4. Desktop and mobile readiness

- [ ] Run the packaged Windows app through real local simulator sign-in, module installation, checkout, sync and restart. Check clean-machine dependencies, optional Qt translation and DirectX warnings, original logos, CLI progress, shortcuts and coexistence with the earlier preview.
- [ ] Test a genuine isolated prior-version upgrade with encrypted data and pending operations. Verify recovery from a damaged download, interrupted update, repair and uninstall without erasing history. Keep application updates separate from add-ons.
- [x] The compiled OGD client test exercised numeric comparison through 10.0.0, installed and offered versions, manual and quiet checks, offline and up-to-date notices, decline and explicit download consent. The stable feed rejects drafts, previews, invalid metadata, wrong platforms, oversized and damaged data. A completed cache entry survived bad downloads. No program was executed from the test feed.
- [ ] Review phone, tablet and desktop layouts in light and dark themes. Check sign-in, scrolling, sidebar, forms, inventory details, staff, add-ons, reports, offline status, camera size, touch targets and keyboard overlap.
- [ ] On authorized disposable profiles, test protected session persistence across restart, process termination, account switching, logout, revocation, missing keys, corrupted cache, expired license, invalid TLS and network loss. Cover Windows DPAPI, Android Keystore and iOS Keychain. Enforce the shortest of the 12-hour offline limit, session expiry and license expiry.
- [ ] After device testing is approved, verify continuous barcode and QR scanning at POS, lookup, product creation, receiving, shelves, batches, packing, receipts, loyalty and gate entry. Check rapid code changes, stationary repeats, removal and re-entry, rear camera preference, permission denial, background and resume, manual keyboard only, vibration and visual feedback. Record emulator and physical-device results separately.
- [ ] Verify packing retry after an actual device restart with a retained pending scan.

## 5. Owner approvals, packages and installer

The isolated owner tests covered the Express and Worker APIs, a signed-in Chromium dashboard, 45-row lists, competing decisions and enrollment. All data came from synthetic accounts. Live Google authorization, installation on two actual devices and production licensing remain open.

- [x] Test the complete authenticated owner dashboard through Express and Worker routes with isolated synthetic accounts. Verify disabled and misconfigured directory handling, schema initialization, platform-owner checks, denied staff access and absence of credentials or pairing keys in responses.
- [x] Exercise search, pending-only filtering, empty results and independent pagination beyond 40 businesses, requests and audit entries. Test concurrent approval and rejection, stale revisions, unavailable plans and the decision history.
- [ ] Follow a real native request through owner review, approval, refresh, explicit package install, resource integrity checks, updated navigation and staff entitlements. Verify denial, removal, plan downgrade, suspension and renewal across two clients.
- [x] Checked the product menu, branding, product flows, missing, wrong-digest and interrupted downloads with fixtures.
- [ ] Verify the CLI asset from an approved stable distribution channel when available.

## 6. External dependencies and release gates

These items require separate authorization. The checklist itself grants no permission.

- [ ] **Google**. Keep using simulation until changes are authorized. For an approved private test, verify the owner-only empty sheet, bound script, required scopes, owner consent, approved endpoint access and pairing. Never use public sharing to get around a sign-in requirement.
- [ ] **Live reconciliation**. Verify actual sheet revisions, read-after-write, concurrency, invalid keys, tenant isolation, duplicate submissions, quota behavior and recovery under contention. Reconcile staff bills, refunds and stock changes against real sheet data. Record results separately from simulations.
- [ ] **Reachable staging**. Obtain approval for any external environment. Confirm the intended endpoint, TLS, control directory, login, package installation, two-device offline replay and private documents. A device's loopback address cannot reach a server on another computer.
- [ ] **Mobile signing and installation**. Android remains unsigned and inspection-only. After specific approval, verify the intended package ID and signing continuity, phone and tablet installs, upgrades and preservation of data. Keep test and preview identities separate. Confirm iOS signing and provisioning separately.
- [ ] **Release review**. Recheck the next available version and the source SHA, CI results, latest installers, eligible mobile archives, checksums and provenance. Verify that distributable builds use the approved reachable endpoint. Include rollback and recovery instructions. Never publish the loopback build.
- [ ] **Production distribution** requires working native sign-in, verified storage, appropriate release credentials and authorized delivery. Current scope covers production builds for inspection only. Keep Cloudflare and credentials unchanged.

## Test entry points

Use [the workspace guide](WORKSPACE.md) for the simulator and [the native build notes](README.md) for the Qt harness, backend, browser and Worker tests. Use the branch in [the handoff](CONTINUE.md) for verification. Inspect the [native workflow](https://github.com/lenluarun/saas1/actions/workflows/native-release.yml) and [desktop workflow](https://github.com/lenluarun/saas1/actions/workflows/bm-desktop.yml) at the same source revision.

## Historical continuation prompt

Use [CONTINUE.md](CONTINUE.md) for current instructions.

```text
Continue Lenlu BM from review/bm-desktop-licensing in lenluarun/saas1.
Read native/TODO.md end to end, native/WORKSPACE.md and native/README.md.
Treat every unchecked item, including each subtask in partly tested areas, as pending.
Compare local and remote heads and review Actions for the exact commit, including
version, native and website tests, platform logs, artifact hashes and skipped jobs.
The earlier Android compile failure in run 51813204184 was fixed. The previous
successful verification of 8863cf5 is historical, not evidence for a newer commit.
Preserve unrelated edits, the existing Qt design, installed apps and offline records.

The current target is production binaries for verification only. Keep the website
and its accounts unchanged. Do not modify Cloudflare, credentials, signing material
or Google. Android is an unsigned APK for inspection only. No installation, key use,
preview publication, deployment, tag, sharing, new push or irreversible deletion
without specific authorization. Keep the simulator and existing test login separate.
Never substitute a local build or website database for a production workspace.

Run node native/release-ready.mjs to check the public native handshake without login.
The latest check returned HTTP 409 with BM_SETUP_REQUIRED. Keep publication blocked until the approved
directory is available, real authentication and private storage are validated and
suitable production signing and distribution are available. The manual workflow
with publish enabled produces a prerelease and invokes signing. Do not use it for
the current production inspection request. Follow the production checklist first.

Continue independent tests with isolated synthetic data and simulated Sheets.
Test owner review and package changes through to the native client, offline replay,
competing devices, staff isolation, inventory and reports. Compare invoice and
receipt previews against the website, exported files and authorized printer output.
Review phone and tablet layout, camera, session recovery, upgrades and rollback.
Use the remaining checklist sections for full acceptance criteria. Record evidence
and unfinished subtasks separately. Keep this prompt with the list and report exact
revisions, test failures, artifact checks, current blockers and next steps.
```
