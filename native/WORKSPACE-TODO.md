# Lenlu BM native workspace checklist

**2 January 2027 · Cloud and Local · Checkout and sign-in verification**

Start here for both editions. A check mark covers only the stated evidence. The remaining rows in [the detailed regression list](TODO.md) still apply unless replaced below. The existing website is the reference for workspace behavior and styling. Public navigation, marketing, and site account pages stay on the website.

## Full UPI checkout and staff access

- [x] In both Qt editions on a disposable test shop, finish a full ₹12.50 UPI sale and a split ₹6.75 UPI sale. Verify the receipt, clear the cart, and require exactly two Cloud writes or zero Local sale requests.
- [x] At 365 × 540, check that a missing confirmation leaves the cart intact, with the error, receipt checkbox and sale button visible. Explain a missing merchant ID, an invalid split and a refresh in progress. Keep the manual deposit check.
- [x] Sign in as a test owner and a separate cashier in each edition. Check cashier access to checkout and restricted owner controls. Test the OGD dashboard with reported Windows editions and a legacy login.
- [ ] Verify fresh production sign-ins on a Windows workstation for both roles. A readiness probe, remembered session or test account alone cannot establish this. Never post account details or credentials.

## 1.0.8 checkout verification

- [x] Price cart edits on the device. In the Cloud test, adding an item and changing the quantity required zero quote requests. Opening checkout used one quote request. Saving a product refreshed the data without another manifest request.
- [x] Test cash received, change due, split amounts, invalid GSTIN, UPI in either split position, manual payment verification and automatic receipt display in both Windows editions.
- [x] Decode the UPI payment QR from the visible checkout and unpaid 58 mm, 80 mm and A4 PDFs in both editions. A ₹12.50 test bill with ₹5.75 in cash requested ₹6.75 via UPI. The completed receipt offered lookup without another payment request.
- [ ] Check physical Android installation and upgrade, narrow-screen checkout, scans from actual thermal printers and merchant confirmation with an approved test account. Keep unapproved payments and live data out of testing.

## What to build

| Capability | Lenlu BM Cloud | Lenlu BM Local |
| --- | --- | --- |
| App identity | `me.lenlu.bm.cloud` | `me.lenlu.bm.local` |
| Workspace | Native C++17 and Qt Widgets | Same native interface and role model |
| Business records | Separate BM cloud database, protected device cache and pending operations | Protected device records. No BM cloud business storage |
| Google Workspace | Owner-approved, one-time export to a private sheet | Same export directly from the device, disabled by default |
| Authentication | BM private directory and online license checks | Same. Local still requires initial online sign-in and periodic verification |
| Mail | OGD for password resets only | Same |
| Session | Remember this device by default. Sign out, revocation or an invalid license ends access | Same |

**1.0.6 was published from 7d09e21.** Verify both editions on all six targets for 1.0.7. Unsigned Android and iOS builds are for inspection only. A signed Android preview has separate storage and is not an official store build. The private directory now responds. The earlier HTTP 409 is historical. Do not enroll another workspace or change credentials. The owner approved the dedicated `lenlu_bm_cloud` database using the existing BM connection only. Check each edition against the deployed source. Cloud must have access to its own workspace collection. A database name alone cannot demonstrate read access. A successful response does not verify a specific password or storage write. Use the source revision and checksums to distinguish current builds from older candidates with the same version number.

## 1. Native workspace and appearance

- [x] Check Windows control parenting on both editions. The integration harness rejects unexpected parentless controls on show. A separate Qt control test produced 30 transient windows with the old order and zero when the three controls were attached before showing them.
- [x] Verify the product panel follows inventory search and draft edits. Import both [JSON samples](samples/README.md) in isolated Local and Cloud workspaces, including leading-zero barcodes, rupee pricing and kilogram quantities.

- [x] Both edition targets start the Qt workspace after the applicable license check. The build no longer links the WebView2 host or launches the staff website. The workspace has no Public website button.
- [x] Separate display names, package identifiers, settings, vault namespaces, desktop license files and update metadata by edition. Keep the separate Sheets simulator and its launcher for regression tests.
- [x] Retain the existing fonts, yellow highlights, navigation, theme switch, workspace search, overview, notifications, refresh and sign-out. Add a sidebar toggle and Ctrl+K search shortcut on desktop.
- [x] Compare the existing website and Windows Qt overviews at 1280 × 850 using the same synthetic shop, date, owner, plan and light theme. Match the four summary cards and daily trends, chart arrangement, navigation and recent transaction layout more closely. The breadcrumb position, typography, control sizes, icons, scrollbars and chart spacing still differ.
- [x] Capture the website Inventory view and both editions with five units of the same ₹10 sample. Compare the product name, SKU, barcode, stock and price. Use `tests/edition-reference.ts` to reproduce the website fixture without editing the site.
- [x] Add the native inventory toolbar and table, scan lookup and new barcode entry, test catalog, import preview, low-stock and search filters, multi-select, QR downloads, filtered CSV, Excel and JSON, row controls and batch details. Verify both directions of Excel interchange with the existing website libraries. Exercise quoted CSV, string identifiers, tax, fractional weights, malformed input and duplicates.
- [ ] Complete the inventory comparison with owner, manager and floor accounts on both editions. Exercise every enabled button, camera input, large selections across pages, physical label output and long lists. Check the test-only catalog on both backends and verify cancellation during active downloads.
- [x] Add an offline side-by-side review and a repeatable unmasked screenshot comparison at 1280 × 850. Verify the existing web client and public assets are unchanged. Differences include intended app-only controls.
- [x] Align the native sidebar, shortcut hint, inventory header, footer, dropdowns and revenue grid. At 1280 × 850 the 31 December comparison counted 99,897 Cloud and 99,555 Local inventory pixels differing from the website. Overview counts were 91,723 and 91,439 out of 1,088,000. These are unmasked differences including app-only controls.
- [ ] Reach exact parity with identical fixtures. Capture both editions and the website at identical viewport, scale, date, role, feature set, language and theme. Compare typography, spacing, icons, charts, focus, scroll and dialogs. Only document exceptions the owner requested for the app.
- [x] Verify native module grants for owner, manager, floor, cashier, packer and gate. Exercise enabled and disabled features and restrictions on assigned managers, department owners and agency staff. The checks use package definitions, alongside the owner UI tests.
- [ ] Validate all roles in every enabled module. Compare setup, overview, POS, inventory, receive, put away, customers, orders, packing, events, bookings, gate, scanner, bills, receipts, reports, settings, team, security, plan and Google controls. Hide unsupported actions or explain the specific prerequisite before entry.
- [x] Run the separate Sheets simulator across 19 screens and 13 widths from 320 to 1920 pixels. Fix the 768 to 800 pixel header and inventory toolbar overflow, repeat the bounds sweep and check the compact reset form. This covers layout in the Windows simulator.
- [ ] Verify phone, tablet, compact desktop, high DPI, dark mode, keyboard navigation, text scaling, camera denial, rotation and screen readers. Recheck the website remains unchanged after every round.

## 2. Sign-in, license and first enrollment

- [x] Test a separate app account, eight-digit single-use OGD reset code, expiry, attempts, repeat requests, MFA, session revocation, failure handling and website account isolation. Use the private mail binding and simulated delivery only.
- [x] Rehearse concurrent first-owner enrollment in an isolated directory. Exactly one owner can be created. The OGD owner panel includes protected first enrollment, staff invitations and sign-in status.
- [x] Use a revocable per-device grant in protected storage alongside a short-lived cookie. Validate the license and actor before renewal. Rotate the grant and reject replay, another edition, logout and expired access. Keep the password out of saved sessions.
- [x] On Windows, close each Qt test process, force the saved cookie expiry, resume with no password entry, reopen the saved bill, explicitly sign out and sign back in. Test a duplicate renewal race on the server.
- [x] Simulate a failed readiness response in both Windows editions. Confirm no credentials go out on failure and manual retry succeeds. On the server simulate denied Cloud reads with a working directory, verify the Cloud preflight fails without disclosing the database error, then test recovery. Keep Local and legacy Sheets independent.
- [x] Reproduce a post-login reconnect loop with a missing server clock sample in both Windows test editions. Keep license timing local and short enough for Qt. Against a synthetic one-year license, each edition preserved a draft through 64 early timer events, 64 activations, an explicit background poll and a session rotation. Verify logout, cold process resume and actual timer expiry with no new manifest request after expiry. Live account behavior remains unverified.
- [x] Merge the post-login work from #51 and rerun the Windows edition tests. Check device-specific Local setup, missing Cloud setup, three successive dashboard polls, focus changes, renewal, logout and actual timer expiry. Verify the separate simulator. No live credentials, printers or Google accounts were used.
- [ ] Test actual shutdown and cold boot on each target, sleep during renewal, an interrupted rotation, a locked or missing keyring, a revoked device, a changed role and expiry during checkout. Keep unsent work recoverable. Reconnect to revalidate when the current offline authorization ends. Test the signed desktop license independently from the business session.
- [x] Rehearse first-owner setup through OGD and BM on a disposable private directory. Check dashboard status, invitations, owner and cashier login, rejected cross-edition sessions and logout in Local and Cloud.
- [ ] Confirm the existing business, authorized owner and plan privately before any pilot. Record backup and rollback arrangements. Use the first-enrollment plan only for a verified empty directory with separate approval. Keep real reset delivery, pilot access and account changes pending.
- [ ] After approval, validate both edition readiness responses and cloud database access, real owner and staff sign-in, OGD-only delivery, reset, MFA, revocation, renewal, logout and website isolation. Verify production mail does not send on ordinary logins.

## 3. Local records, cloud and Google

- [x] Use an atomic, authenticated, encrypted Local file scoped to the workspace and operator. Retain it across logout. Check the stored revision before replacement and refuse unreadable data. Exercise setup, product creation, a cash sale, deduplication, stock deduction, invoice creation and reopening with synthetic data.
- [x] Restrict Local requests to identity, security, entitlement and module routes. Reject business API calls in both the client and the server. The observed Local test sent no business calls to BM and created zero cloud workspace documents.
- [x] Exercise Cloud against a separate disposable database. Test encrypted storage, isolated tenants, a conflicting revision and restart readback. Fail closed when the cloud database is missing. Keep the older paired-sheet storage path separate.
- [x] Offer inventory and bill CSV exports, local PDF previews and an encrypted Local data export. Exercise the Windows UI and inspect the generated files. Warn that readable exports are private.
- [x] Add a direct, one-time inventory or bill summary export for a Google-enabled owner. Require explicit consent each time. The mock script verifies the key and workspace, protects text cells, refuses duplicate tabs and never writes into an existing tab. The legacy paired-sheet simulation remains separate.
- [x] Exercise Local receiving and put away using the Qt forms. Move a unit between shelves, retry receiving, exclude expired stock, check earliest-expiry depletion, hold and resume a cart, and reject a repeated resume. Verify partial and full returns, stale credit rejection, one-use exchange references, cash plus Wallet split, earned and reversed loyalty points and insufficient store credit.
- [x] Use a disposable account to install the approved commerce and event modules through Plan & add-ons. Create an order, refuse a wrong code, pack once, retry the operation, reject excess packing, issue a paid private pass, enforce capacity, review and admit once, reject a second gate attempt and verify stored records after reload.
- [x] Prepare a [shared-device proposal](SHARED-DEVICE-PLAN.md) with role boundaries, migration checks, rollback and owner decisions. No access changes were made.
- [x] Verify funded store credit and a split cash sale in the disposable Local profile. Two half returns restored the full original credit, stock and points after reload. Retries left the balance unchanged. An incorrect backup key was rejected.
- [ ] Reconcile funded store credit and positive refunds through the full operator interface. Complete assigned staff workflows, end-of-day reporting, and multi-operator order, event and booking tests. Local data remains isolated per operator. Review and approve a shared-device design before changing access boundaries.
- [ ] Expand Cloud beyond a bounded snapshot and short offline cache. Verify offline writes and reconnect conflicts across two real devices, packet loss before and after commit, concurrent sale of the last unit, history pagination, quota handling, and recovery without double charging. Current Local records are bounded to 32 MiB, cloud snapshots to 8 MiB and offline caches to 12 MiB.
- [x] Verify a Local backup against the signed-in owner, workspace, role, original key and schema. Restore into a separate empty test directory, reload, and reject altered bytes, another workspace, another operator and an occupied destination. Read the previous null collection representation. The device backup excludes pending requests.
- [ ] Verify restore on shared computers and under limited disk space, key changes, legacy migration and cancellation. Test recovery of separate queued work and rollback. Refuse overwrites of a working store.
- [x] Add an Android document destination and an iOS export-copy picker to the native export path. Android builds are unsigned. The unsigned Xcode builds passed. Physical Apple device checks remain open.
- [ ] Check the destination picker, cancellation, permissions, accessible file locations and readback on Apple and Android devices. Verify export completeness, large lists, CSV formula handling and owner restrictions. Test an explicitly approved private spreadsheet only after consent. Full bidirectional reconciliation, Workspace account management and live Google delivery remain open.

## 4. Documents and context actions

- [x] Open automatic previews for bills, saved invoices, checkout, receipts and receipt studio. Check a 1280-pixel workspace and a 390-pixel invoice editor in the synthetic Windows UI tests. Keep full-size previews and PDF controls available.

- [x] Use an on-device document preview for draft and saved invoices, checkout and receipt views. Exercise an inventory sale in Local and reopen an invoice for ₹25.50 in both editions. Test the invoice context action and generate 58 mm, 80 mm and A4 preview PDFs. Verify the size and single page count for each one-item bill after renewal and after sign-in. Render the six samples and confirm the item, tax and total remain visible.
- [x] Add native context actions on the invoice View button, product Label button and transaction lists. Offer preview, edit, open, label and copy actions where applicable.
- [x] Add focusable product and bill rows with context actions, Menu and Shift+F10 handling, long-press handling and visible alternatives. Exercise the two keyboard shortcuts and the invoice preview action in the Windows test app.
- [ ] Check each menu with real mouse, keyboard, touch and long press. Check restricted roles, empty lists, screen readers, invoice edits and stale selections after refresh. Extend the transaction list checks to each input method.
- [x] Format new Local invoice references with seven digits, starting at INV-0000001. Preserve saved references on edits. Assert the formatted first invoice on save and reopen in the two-edition test.
- [ ] Match website documents and printed output, including legacy reference reprints, for all templates, widths, field ordering, branding, tax splits, coupons, credits, mixed tenders, payment QR, multilingual content, overflow, page breaks, reprints and cancelled or queued records. Verify actual thermal printers, A4, PDF and ESC/POS output with matching totals. A preview PDF is a view of the available data.
- [ ] Verify scanner controls on physical hardware, disabled permissions, continuous scans, offline admission, two-gate conflicts and safe retries. Reconcile day-end and multi-day reports by seller, channel and department, including late credits and India-time boundaries.

## 5. Builds and publication

- [x] Verify [1.0.6 public downloads](https://github.com/lenluarun/saas1/actions/runs/52964721909) from 7d09e21. Keep the one-time upload job retired.
- [x] Test 1.0.7 in isolated workspaces. Verify separate ARM64 Android preview identities, v2 and v3 signatures, alignment and 21 native libraries per edition. Physical installation, launch, device login and official distribution signing remain open.

| Target | Cloud | Local | Required before stable release |
| --- | --- | --- | --- |
| Windows x64 | Unsigned runtime and setup | Unsigned runtime and setup | Authenticode, timestamp, clean install, upgrade, repair, uninstall |
| Android ARM64 | Unsigned inspection APK | Unsigned inspection APK | Separate signing approval, APK and store bundle, physical-device tests |
| Linux x64 | Unsigned build verified | Unsigned build verified | Build, keyring tests, package signature and clean launch |
| macOS Apple silicon | Unsigned build verified | Unsigned build verified | Native build, Developer ID, notarization, upgrade and rollback |
| macOS Intel | Unsigned build verified | Unsigned build verified | Same checks on Intel |
| iPhone and iPad ARM64 | Unsigned build verified | Unsigned build verified | Xcode, distribution profiles, approved delivery and device checks |

- [x] Prepare a read-only inspection workflow for both editions on all six targets. Calculate SHA-256 on each runner and require records for both editions at the same version and source. Upload metadata only on standard verification runs. The separate manual main dispatch can stage the complete unsigned set. Remove the prior preview publication path from this candidate workflow.
- [x] Require both edition readiness responses before any future release. Simulate missing enrollment, a healthy Local endpoint with Cloud down, the legacy Sheets response, redirects and schema mismatches.
- [x] Test the five-commit decision logic locally, including approval hold, a failed publication, retries, missing editions, mismatched versions, unsigned assets and version rollover. Verify the baseline and source against the local Git first-parent history. Exercise the four, five and six commit boundaries without creating commits or pushing. Release evidence is simulated.
- [x] Run 52709928046 verified both editions on six targets at the #48 source (76ba387), including the metadata consistency check. The simulator now saves its encrypted snapshot before the restart assertion.
- [x] Publish [1.0.5](https://github.com/lenluarun/saas1/releases/tag/v1.0.5) from 8e1f292 with all twelve unsigned targets, including separate Windows setup and runtime files. [The public download check](https://github.com/lenluarun/saas1/actions/runs/52778962768) verified fourteen packages, the manifest and checksums. The hosted readiness check received HTTP 403. Both editions passed on the operator PC before publishing.
- [x] Confirm the cause of both HTTP 403 responses. Cloudflare Bot Fight Mode challenged the GitHub runner. Check both native editions on the release device and stop on denial, schema mismatch or a different main revision. Keep hosted verification read-only and independent of the live service.
- [x] [Run 52889757185](https://github.com/lenluarun/saas1/actions/runs/52889757185) verified all 12 targets and assembled the complete unsigned files from f1d47d3. All 15 jobs passed. This run confirms the workflow fix and predates the post-login app changes.
- [ ] Verify installation, security, signing and real device requirements before the first publisher-signed release. Keep the operator readiness check mandatory for unsigned distribution.
- [ ] Complete the OGD catalog, CLI, installer and update channel for each edition. Prevent cross-edition downloads and accidental data migration. Test prior-version upgrades and rollback on isolated profiles.
- [ ] After explicit production approval, agree the baseline SHA, published version and protected branch. Count five genuine first-parent commits, including documentation on that branch. Use the fifth commit as the exact push and release source. Avoid artificial commits, skipped batches and tag replacement.
- [ ] Connect the local batch check to protected branch enforcement and a trusted publisher. At commit five, freeze the next batch, increment the shared version and build number once, create and sign all twelve targets, verify provenance and checksums, publish the complete stable release and verify downloaded files. A failure keeps the freeze in place. Retry the same revision and version. Never substitute a partial release, draft or preview. Reconcile any partially published state before retry.
- [x] Prepare the 1.0.5 draft and a manual unsigned GitHub distribution path. Require both editions on all six targets, explicit labeling, verified SHA-256 records and a matching source. Unsigned mobile packages need signing before installation. The temporary approval excludes signing, enrollment, credential changes, Google access and OGD catalog updates.

## Verification entry points

See `tests/native-package-roles.test.ts`, `tests/stock-files.cpp`, `tests/stock-interop.mjs`, `tests/compare-native.mjs`, `native/deviceChecks.h`, `tests/native-editions.test.ts`, `tests/edition-ui.ts`, `tests/native-reset.test.ts`, `tests/native-first-owner.test.ts`, `tests/native-reset-form.mjs`, `tests/compiled-worker.mjs`, `tests/native-browserless.ts`, `tests/sheet-export.mjs` and `native/release-batch.test.mjs`. The [continuation prompt](CONTINUE.md) lists the next steps. Preserve the older task-specific checks in [TODO.md](TODO.md).
