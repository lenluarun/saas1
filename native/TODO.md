# Lenlu BM pending work

**Checkpoint · 25 December 2026 · Candidate 1.0.5 · Release on hold**

Start with the first unchecked item that can be tested locally. Each checked item needs a commit, test result or device record. Record skipped tests and blockers explicitly. Keep the [continuation prompt](#continuation-prompt) with this list.

## What has already passed locally

- [x] Diagnosed the Android Qt context problem from [run 51813204184](https://github.com/lenluarun/saas1/actions/runs/51813204184) and built the corrected unsigned ARM64 APK. Confirmed the separate application ID, optional camera features, loopback HTTP policy and 16 KB alignment for 21 libraries.
- [x] Passed 50 BM backend tests, website browser and responsive suites, edge build and compiled Worker checks. The Qt harness covered checkout, refund, exchange, gate sync, packing replay, recovery, reporting and compact layouts.
- [x] Verified local simulated Sheets pairing, staff access, invalid keys, tenant isolation, duplicate suppression, restart recovery, stock and authenticated document formats. No live Google result exists.
- [x] Verified unsigned Windows CLI and wizard payloads, startup, license decline, simulated upgrade from a 1.0.4 marker, repair, downgrade refusal and disposable uninstall. The prior preview stayed installed.

## 1. Verify the current source

- [ ] Match the latest Actions run to the exact BM feature-branch SHA. Inspect version, verification, Windows, unsigned Android and iOS jobs. Confirm preview signing and publication were skipped. Record job links, failing steps and artifact digests. The old failed run is historical evidence only.
- [ ] Reproduce any new failure locally. Rerun the affected suite and a full regression on the candidate revision, including website behavior, native UI, setup resources and the compiled Worker with a separate control database.
- [ ] Compare compiled artifacts to their source revision and build flags. Inspect the fresh iOS archive, its bundle ID, privacy declarations and staging endpoint. The previous iOS download originated at `1f00a98`.
- [ ] Review the current readiness and manifest checks. Reject incompatible servers before credentials are submitted. Preserve role, tenant, operator, package and Sheets storage checks.

## 2. Offline work, staff and documents

- [ ] Exercise cash checkout from a synchronized cache with quantities, weights, discounts, tax, local references and receipts. Prevent offline electronic-payment confirmation. Check saved and pending bills, invoice editing, stock reservations, manual bills, customers, authorized passes and package state after a forced restart.
- [ ] Interrupt each write before and after server commit. Retry with the same operation ID after reconnect, expiry and reauthentication. Check for one sale, receipt, stock movement or admission, visible conflicts and retained encrypted pending records.
- [ ] Test two staff devices competing for the last units, moving partial quantities, using unassigned stock and crossing midnight in India. Compare lot and bin history, expiry warnings and sellable stock with the server. Check that repeated moves never create negative or duplicate allocations.
- [ ] Test owner-managed staff creation, edits, module, role and department changes, disabling, removal and session revocation. Confirm owner protections, denied self-elevation and cross-business access, historical invoices, stable seller identity and activity visibility. Review attendance only where supported.
- [ ] Verify private bill and receipt permissions for owner, manager, cashier, wrong department and another tenant. Check 58 mm, 80 mm and A4 layouts, local receipt recovery and real ESC/POS output. Review any remaining public QR or invoice links in private workspace mode.

## 3. Reports and storage limits

- [ ] Reconcile reports and CSVs against a multi-day fixture with multiple sellers, split payments, discounts, taxes, partial and full refunds, exchanges, unsettled balances and duplicate retries. Check gross, net, average, units, payment totals and Z-report cash variance.
- [ ] Check India-time day, week and month boundaries, crossing midnight, peak and quiet hours, staff renames and removals, late credits and sales outside the 62-day snapshot. Cover all date presets, custom ranges, staff, department, payment and channel filters. Confirm that pending sales are excluded and last sync is visible.
- [ ] Add bounded history queries or pagination where older bills or late credits fall outside the snapshot. Verify role-based report access, export safety and parity between cached and online reports.
- [ ] Test every supported operation through the Sheets adapter, including orders, packing, returns, tickets, loyalty, manual billing and inventory. Review Mingo query and aggregation behavior in the Worker, permitted inputs, memory and latency. Keep queries server-defined.
- [ ] Stress the snapshot limits, concurrent revisions, interrupted writes, recovery, retries and corruption handling. Measure when incremental storage or a smaller snapshot is required. Keep business records out of website and control databases.

## 4. Desktop and mobile readiness

- [ ] Run the packaged Windows app through real local simulator sign-in, module installation, checkout, sync and restart. Check clean-machine dependencies, optional Qt translation and DirectX warnings, original logos, CLI progress, shortcuts and coexistence with the earlier preview.
- [ ] Test a genuine isolated prior-version upgrade with encrypted data and pending operations. Verify recovery from a damaged download, interrupted update, repair and uninstall without erasing history. Keep application updates separate from add-ons.
- [ ] Validate version comparison, installed and available versions, update notifications, explicit download, offline and up-to-date messages, integrity and channel checks. Never auto-run untrusted code or replace a local test build with a public preview.
- [ ] Review phone, tablet and desktop layouts in light and dark themes. Check sign-in, scrolling, sidebar, forms, inventory details, staff, add-ons, reports, offline status, camera size, touch targets and keyboard overlap.
- [ ] On authorized disposable profiles, test protected session persistence across restart, process termination, account switching, logout, revocation, missing keys, corrupted cache, expired license, invalid TLS and network loss. Cover Windows DPAPI, Android Keystore and iOS Keychain. Enforce the shortest of the 12-hour offline limit, session expiry and license expiry.
- [ ] After device testing is approved, verify continuous barcode and QR scanning at POS, lookup, product creation, receiving, shelves, batches, packing, receipts, loyalty and gate entry. Check rapid code changes, stationary repeats, removal and re-entry, rear camera preference, permission denial, background and resume, manual keyboard only, vibration and visual feedback. Record emulator and physical-device results separately.
- [ ] Test gate review against a second scan, stale or transferred tickets, cancellation and competing offline admissions. Verify packing retries preserve the original item and operation after navigation or an app restart.

## 5. Owner approvals, packages and installer

- [ ] Test the complete authenticated owner dashboard through Express and Worker routes with isolated synthetic accounts. Verify disabled and misconfigured directory handling, schema initialization, platform-owner checks, denied staff access and absence of credentials or pairing keys in responses.
- [ ] Exercise search, pending-only filtering, empty results and independent pagination beyond 40 businesses, requests and audit entries. Test concurrent approval and rejection, stale revisions, unavailable plans and the decision history.
- [ ] Follow a real native request through owner review, approval, refresh, explicit package install, resource integrity checks, updated navigation and staff entitlements. Verify denial, removal, plan downgrade, suspension and renewal across two clients.
- [ ] Check the full product menu, original branding and existing product flows using fixtures. Test missing, wrong-digest and interrupted downloads and recovery. Verify the correct CLI asset from the approved distribution channel only when available.

## 6. External dependencies and release gates

These items require separate authorization. The checklist itself grants no permission.

- [ ] **Google**. Keep using simulation until changes are authorized. For an approved private test, verify the owner-only empty sheet, bound script, required scopes, owner consent, approved endpoint access and pairing. Never use public sharing to get around a sign-in requirement.
- [ ] **Live reconciliation**. Verify actual sheet revisions, read-after-write, concurrency, invalid keys, tenant isolation, duplicate submissions, quota behavior and recovery under contention. Reconcile staff bills, refunds and stock changes against real sheet data. Record results separately from simulations.
- [ ] **Reachable staging**. Obtain approval for any external environment. Confirm the intended endpoint, TLS, control directory, login, package installation, two-device offline replay and private documents. A device's loopback address cannot reach a server on another computer.
- [ ] **Mobile signing and installation**. Android remains unsigned and inspection-only. After specific approval, verify the intended package ID and signing continuity, phone and tablet installs, upgrades and preservation of data. Keep test and preview identities separate. Confirm iOS signing and provisioning separately.
- [ ] **Release review**. Recheck the next available version and the source SHA, CI results, latest installers, eligible mobile archives, checksums and provenance. Verify that distributable builds use the approved reachable endpoint. Include rollback and recovery instructions. Never publish the loopback build.
- [ ] **Production and public release**. Keep both on hold until independently authorized. Do not infer consent from verification, a successful build, an approved plan or a previous push.

## Test entry points

Use [the workspace guide](WORKSPACE.md) for the simulator and [the native build notes](README.md) for the Qt harness, backend, browser and Worker tests. Use the existing `feature/native-workspace` branch. A push runs verification only.

## Continuation prompt

```text
Continue from the latest existing feature-branch checkout. Read this checklist, inspect
git status and compare the local and remote heads. Preserve all unrelated changes.
Review the Actions run for the exact BM head SHA first. The earlier failed run
51813204184 is historical. Confirm signing and publication were skipped on a push.
Reproduce current failures locally, then work through the unchecked tasks in order.
Keep the existing Qt architecture, visual identity, website, private workspace storage
and installer behavior. Use synthetic accounts and isolated test state. Keep Google
unchanged and use the simulator. Android builds must remain unsigned and inspection-only.
Do not change credentials, signing material, security settings, sharing or external
resources, publish, deploy, push again or irreversibly delete data without explicit
authorization. Keep making independent local progress if another item is blocked.
Run relevant tests, preserve financial history, and update each completed checkbox with
evidence. Distinguish fixtures from live services, emulators from physical devices and
local builds from released software. End with exact revisions, test results, remaining
blockers and the next concrete step.
```
