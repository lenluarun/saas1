# Lenlu BM workspace

Native business records belong to the owner's paired workspace. Authentication and entitlements use a separate control directory. Employees sign in with their business accounts. They do not need the owner's pairing key. The local test uses the same connector code with simulated spreadsheet services.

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

## Owner pairing for a future authorized environment

Live Google deployment and testing are on hold. A connected simulator does not demonstrate a real Google connection.

1. Use a separate approved test environment. The owner should verify that the intended private spreadsheet is empty and owner-only.
2. After approval for Google changes, open **Extensions → Apps Script** in the sheet. Install [the connector](Lenlu-BM-Workspace.gs) in the bound project. The owner reviews consent and runs `setupWorkspace()`. Keep the displayed key private. Never paste it into a cell, a ticket, a log or source control.
3. The backend needs a policy-approved HTTPS web app endpoint ending in `/exec`, running as the sheet owner. It submits the connector key in a JSON request body. It cannot complete an interactive Google sign-in. If that access model fails, pause and resolve authorization before proceeding. Keep spreadsheet sharing private.
4. With the appropriate Google Workspace entitlement installed, the business owner opens **Plan & add-ons** or **Google Workspace**, enters the deployment URL and pairing key, then selects **Pair spreadsheet**. The first successful pairing binds the workspace to that tenant.
5. Check the owner and staff views against the actual sheet. Test a duplicate retry, a competing write, a credit and a shelf move. Verify rejection of invalid keys and other tenants. Check both databases for accidental business-record copies.

The connector alternates snapshots between **BM A** and **BM B**. Avoid manual changes to those tabs. The backend currently limits outgoing requests to 8 MiB and incoming responses to 10 MiB. See [pending work](TODO.md) for load, recovery and real-device checks.
