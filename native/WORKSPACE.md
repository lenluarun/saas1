# Lenlu BM workspace

## Private sign-in and password recovery

This integration candidate uses the BM private directory for authentication. Both [native editions](WORKSPACE-TODO.md) use private workspace accounts. Desktop activation is a separate OGD license check. Start the Cloud or Local app directly. The local simulator keeps its own launcher and test password.

1. Enter the business email and password. If two-factor authentication is on, include the authenticator or recovery code. A first-workspace setup message requires the platform owner to review **Owner tools → Desktop licenses → Lenlu BM** in OGD. Only an approved first enrollment should be submitted. The platform owner chooses a separate BM password. Changing a website password cannot create a workspace.
2. In the private app, select **Forgot password?** and confirm the business email. An eligible user receives an eight-digit code from OGD. Select **I already have a code** to return to the form after reopening the app.
3. Enter the latest code within ten minutes. Enter and confirm a new password of 12 to 128 characters. Sign in again with the new password and any required authentication factor. Existing online staff sessions are revoked. Offline devices must reconnect to learn of the change.

The native API uses `POST /api/native/auth/forgot` and `POST /api/native/auth/reset` with the native client header. The existing app paths under `/api/auth` use the same private service when that header is present. BM calls the named OGD mail service privately. No direct SMTP or public mail endpoint is used for private reset. Requests give the same acknowledgement for missing, ineligible and eligible addresses. Check the service and spam folder before repeating a request.

### Local verification

Use a disposable replica set and synthetic identities. Run `node --import tsx --test tests/native-directory.test.ts tests/native-first-owner.test.ts tests/native-reset.test.ts`. Build a Qt integration test target with `BM_INTEGRATION_TEST=ON`, then run `node tests/native-reset-form.mjs <test-executable> <isolated-output-directory>`. The test-only fixture uses loopback and no live delivery.

To verify both compiled services locally, place OGD in a sibling checkout named `ogd` and produce its dry-run Worker bundle in `build/worker`. Run `npm run edge:build` in BM and use `node tests/compiled-worker.mjs --ogd-reset` with an isolated rs0 replica on port 27017. The test intercepts delivery, checks both passwords independently and discards the synthetic data after the run. Keep the OGD mail configuration on OGD.

Authentication and entitlements use the private control directory. Cloud and Local both work without spreadsheet pairing. The older Sheets test simulator uses an owner-paired workspace and a simulated connector.

## Using the native editions

Cloud keeps business records in a dedicated BM store. Local keeps its business file on the device. Both need a private BM login and a valid license. Leave **Stay signed in on this device** checked on a trusted device. The app uses protected credentials to renew access online. Access to a disconnected cache is time-limited. Sign out before leaving a shared device.

- In **Inventory**, search by name, category, SKU or barcode. Use the top checkbox to select all matching items across pages. A filter change keeps earlier selections. **Export items** uses the current filter. **Download QR codes** lets you choose the whole inventory, the filter or the selection. For more than 500 labels, download in groups. The ZIP contains PNG and SVG codes, price labels, an A4 PDF and inventory data.
- Use **Scan to add or edit** with the camera or a typed code. A matching SKU or barcode opens the existing product. A new barcode opens the add form for an authorized operator. Owners and managers can review and import up to 500 products per file in CSV, Excel or JSON. Use name, sku, barcode, price and stock. Keep identifiers as text. Use rupees for prices, percent for tax, whole pieces for ea and up to three decimals for kg. Formula cells are unsupported. The starter catalog is for test stores only.
- **Batches** shows quantities, shelves and expiry. **Receive stock** adds a batch. **Put away** assigns stock or moves it between shelves. Local checkout and packing use the earliest unexpired batch first. A return puts the quantity back in its original batch without a shelf assignment. Earlier receipts without batch history use a separate return batch.
- In Settings the owner can export inventory and bills as CSV. **Export encrypted device data** saves the Local business file. It excludes login credentials and separate pending requests. Keep this backup private. **Restore encrypted device data** requires an empty destination, the same workspace, owner and key, and no pending work. Check the preview counts and confirm. Keep the original copy until the restored records have been checked. If the destination already has records, the app refuses to overwrite them. Do not delete an existing profile to make room.
- The Local edition keeps separate operator files. An order, booking, loyalty card or ticket created on one device is available only to that same operator and device. Use the issuing profile for admission. A Local event has no public listing. Confirm money received or returned through the chosen payment provider independently. Recording a payment or refund in Local does not move money.
- Right-click a product or bill row on desktop, or focus the row and use Menu or Shift+F10. The same actions are available through visible buttons. The bill menu opens the invoice preview. Mobile sharing, printing and file locations require device checks.
- Right-click **View bill** for preview, copy and edit actions. Use **Save preview PDF** on the selected paper size. Right-click **Label** in Inventory for product actions, or right-click a record to open or copy its reference.
- Google Workspace export is optional. Only an authorized owner can confirm a transfer. Each approved export creates a new readable inventory or bill summary tab. The separate `Lenlu-BM-Export.gs` script requires its own private spreadsheet. Never use a shared BM database sheet for these copies. No real script or spreadsheet has been provisioned.
- The test simulator below exercises the legacy paired-sheet model. Use the [edition tests](CONTINUE.md) to validate the two new storage paths.

## Run the local simulator

Use PowerShell 7 on Windows, Node 24, the checkout's installed dependencies and a MongoDB server executable. Close other **test** sessions on ports 37128 and 37481 first. From the repository root, use the following commands. If MongoDB is outside PATH, pass `-MongoD` with the path to the installed executable.

```powershell
pwsh -NoProfile -File .\deploy\Start-Local-Test.ps1 -Check
pwsh -NoProfile -File .\deploy\Start-Local-Test.ps1
```

The first command starts a dedicated test replica, pairs the simulated connector, creates a synthetic item and a cash sale, restarts the service and retries that sale. Expect one receipt and seven remaining units from eight. It stops its services when done.

The second command starts a separate interactive demo. Choose a disposable password of at least 12 characters. Open **Lenlu BM (Local Test)** built with `BM_LOCAL_STAGE=1`. Use `owner@example.invalid`, `cashier@example.invalid` or `floor@example.invalid` with that password. Each start resets these synthetic passwords and ends previous server sessions. The launcher listens only on the PC's loopback address. Never enter real credentials or business data. A phone's loopback address belongs to the phone.

Create a unique product as the owner, sell one for cash as the cashier, and check remaining stock as floor staff. Compare the owner's receipt and sales report. Confirm pending items before exiting. After closing the app, press Enter in the terminal. If a confirmation was lost, sign in as the same operator and check pending items before attempting another charge.

The launcher keeps smoke-test and demo state separate under the ignored `.data/bm-local/` directory. Preserve the staging secret, simulated sheet and database together. Never share or commit their contents. If a port is busy, identify the previous test session before stopping anything.

## Legacy Sheets simulator pairing for a future authorized test

Live Google deployment and testing are on hold. A connected simulator does not demonstrate a real Google connection.

1. Use a separate approved test environment. The owner should verify that the intended private spreadsheet is empty and owner-only.
2. After approval for Google changes, open **Extensions → Apps Script** in the sheet. Install [the connector](Lenlu-BM-Workspace.gs) in the bound project. The owner reviews consent and runs `setupWorkspace()`. Keep the displayed key private. Never paste it into a cell, a ticket, a log or source control.
3. The backend needs a policy-approved HTTPS web app endpoint ending in `/exec`, running as the sheet owner. It submits the connector key in a JSON request body. It cannot complete an interactive Google sign-in. If that access model fails, pause and resolve authorization before proceeding. Keep spreadsheet sharing private.
4. With the appropriate Google Workspace entitlement installed, the business owner opens **Plan & add-ons** or **Google Workspace**, enters the deployment URL and pairing key, then selects **Pair spreadsheet**. The first successful pairing binds the workspace to that tenant.
5. Check the owner and staff views against the actual sheet. Test a duplicate retry, a competing write, a credit and a shelf move. Verify rejection of invalid keys and other tenants. Check both databases for accidental business-record copies.

The connector alternates snapshots between **BM A** and **BM B**. Avoid manual changes to those tabs. The backend currently limits outgoing requests to 8 MiB and incoming responses to 10 MiB. See [pending work](TODO.md) for load, recovery and real-device checks.
