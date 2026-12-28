# Lenlu BM

Lenlu BM (Bill Mark) is a multi-tenant commerce workspace for an agency and its retail, e-commerce and event clients. New installations start with an empty workspace and use Indian rupees for pricing, settlement and reporting.

## Cloudflare and MongoDB Atlas

The `lenlu-bm` Cloudflare Worker serves [bm.lenlu.me](https://bm.lenlu.me) with its bundled static assets. Requests to `/api/*`, `/health/*`, `/media/*` and `/webhooks/*` reach the Worker first. The Worker keeps its MongoDB client in a Durable Object. Atlas stores workspaces, staff accounts, sessions and transactions. The platform owner signs in at [/owner](https://bm.lenlu.me/owner).

1. Build the Worker and its browser assets together from the repository root. Keep the asset routing and security headers with the version. Never publish the source directory.
2. Use an Atlas replica set. Give the application user `readWrite` only on `lenlu_bm` and restrict network access. A Worker’s observed TCP source IP can change. Monitor readiness after deployments and use a stable egress solution if the address rotates.
3. Set the Worker secrets `QR_SECRET` (at least 32 random bytes, kept with the database backup) and `MONGODB_URI` (a TLS Atlas SRV URI). The production build expects only the username in the URI and the password in the separate `ATLAS_PASSWORD` secret by default. For a deployment with a full URI, set `SPLIT_ATLAS_SECRET=0` in both build systems. Use a full URI for command-line database tools. Never commit credentials.
4. Set `PUBLIC_BASE_URL` to the exact HTTPS origin before building. Configure the `lenlu-bm-jobs` queue and its Worker consumer. After readiness succeeds, enable the scheduled maintenance trigger. Event covers are stored inline by default. To use an existing R2 bucket, set `ENABLE_R2=1` before the build and bind `lenlu-bm-media`.
5. Run `npm run edge:build` and `npm run edge:check`. Confirm the production settings and secrets before `npx cf deploy --prebuilt`. The release workflow is gated by `LENLU_CUTOVER_READY`. Keep it disabled until the database is ready and the deployment credentials are configured.

### Database setup

For an existing installation, retain the original signing secret and back up both source stores with `deploy/backup.sh`. Use a separate, empty Atlas destination. Provide the read-only `SOURCE_DATABASE_URL` and the destination `MONGODB_URI`. Run `npm run migrate` for a dry run. Quiesce writes, check the backups, set `PG_BACKUP` and `MONGO_BACKUP` to the private backup files, then run `npm run migrate -- --apply`. Review reconciliation results and keep the source intact until acceptance. If a verified import has no owner, use `deploy/owner.ts` with its private owner settings.

For a **new**, privately provisioned installation only, set `INITIAL_OWNER_ID` to the existing platform owner's Atlas document ID and run `npm run db:prepare` from the administration environment. This explicit step replaces automatic setup on the first Worker request. It requires the sole platform tenant and super admin, refuses other business data or a partial migration, builds indexes and writes a verification record. A verified installation needs no new marker. Keep `INITIAL_OWNER_ID` outside the Worker. Public signup only grants ownership of a new tenant.

Cloudflare pull request previews serve the static frontend with an isolated handler. They have no database, sign-in, webhooks, queues or scheduled jobs. Run the full browser tests and compiled Worker tests on the local replica set to verify authenticated flows.

### Read-only release checks

- Before enabling the release gate, run `npm run db:check` using a full `MONGODB_URI` with read access and `MONGODB_DB=lenlu_bm`. It checks replica status, verification, the original owner link, active tenant ownership, session access and critical indexes. It returns counts and fixed diagnostic fields without printing identities or credentials. A nonzero exit blocks sign-off. The command never seeds or migrates data.
- After deploying the Worker and bundled assets, run `npm run site:check` against the HTTPS origin in `PUBLIC_BASE_URL`. It checks compiled pages and JavaScript, public data, signed-out access, readiness and sign-in mode using GET requests. Verify actual sign-in, refresh, logout and role boundaries separately on staging.
- For public monitoring use `GET /health/public`. This checks MongoDB, session reads, the production installation marker and read access to plans and event listings. An empty programme is valid. Run `npm run site:check -- --public` to also check pages and APIs without sending credentials. A passing public check does not certify staff access. Always use the default full check for releases.
- `GET /health/database` tests MongoDB and session reads. `GET /health/ready` additionally requires a verified installation and an active platform super admin. A 200 on the first and a 503 on the second can indicate missing accounts even when Atlas is reachable. Worker logs report safe failure categories. An empty staff directory disables sign-in through `/api/mode` while verified public content remains available.
- For connectivity failures, compare the Worker bindings with the intended Atlas cluster, database and stable outbound IPs. Check DNS, TLS, authentication and database permissions. Avoid broadening the access list to the entire internet. Monitor server selection failures, request latency and Atlas connection counts after a cold start, idle period and queue run.
- Preserve backups and previous deployment versions. See [account recovery](deploy/ACCOUNT-RECOVERY.md) when a verified database has missing staff. Never run fresh setup, a migration or a seed to replace missing accounts.

## Billing workspace

Open **Bill generator** at [/workspace/bills](https://bm.lenlu.me/workspace/bills). Business owners and managers can work within their assigned departments.

- Choose **New quotation**, add line items or use inventory prices, and set a validity date. Print the quotation for review. Record customer acceptance, select terms, then choose **Convert to invoice**. The accepted rates and discounts carry over once. The conversion uses one invoice allowance and leaves inventory unchanged. Use Point of sale to deduct stock.
- Choose **Payments** on an invoice. Record only money you have confirmed, including a transaction reference for non-cash receipts. The payment date follows India time. The first receipt locks invoice edits and turns off online checkout for that invoice. An active online checkout blocks manual receipts. Merchant UPI links use the remaining amount. External payment destinations are hidden after a receipt. Update any payment links you distributed separately.
- Use **Receipt** for a printable receipt. **Copy reminder** prepares a draft for review without sending it. Owners can void an incorrect receipt or expense with a reason. A void only corrects the register. Handle any movement of funds separately with the payment provider.
- **Statements** groups by customer name and address and shows current and overdue amounts. Verify customer identity before sharing. The ageing report, individual statements and cashbook can be printed or exported to CSV.
- Owners can enter paid expenses under **Expenses** and review payment methods and net cash flow in **Cashbook**. This covers the bill generator and expense register. It excludes POS, ticketing and order sales. Previously paid bills without recorded instalments are counted on their settlement dates. Archived bills remain available in reports.
- The platform owner can choose billing add-ons under **Feature pricing** and enter a rate for each. Price publication does not change existing contracts or role permissions.

## Booking and billing portals

| Page | Purpose |
| --- | --- |
| `/` | Browse published events, filter the programme and choose a pass. |
| `/business` | Book team passes, pay, download the company invoice and invite individual attendees to claim passes. |
| `/tickets` | Sign in as an attendee, view purchases and claimed tickets, and open the entry QR. |
| `/owner` | Open the SaaS owner dashboard, manage subscriptions and feature flags, and use the booking office to publish events. |
| `/signup` | Create a business and its first owner. Choose the optional starter catalog to install sample products. |
| `/join` | Accept an owner-issued invitation with the matching staff email. |
| `/phone` | Send one item at a time to a paired register from a second device. |
| `/staff` | Sign in to the workspace for the authenticated role. |
| `/pos` | Staff sign-in for the register, camera or handheld scanning, item editing and stock availability. |
| `/ticket-scanner` | Event gate, event manager and owner sign-in for ticket admission. |
| `/events/manage` and `/events/bookings` | Event management, poster upload and booking status. |
| `/grocery/inventory` | Manage stock, scan new product codes, copy item codes or import JSON. |
| `/fulfilment/orders` | Business order packing and payment status. |
| `/bill/:token` | Customer invoice, verified Razorpay payment and paid status. |
| **Bill generator** | Create a bill, set items and taxes, select Grid, Ledger or Minimal, and add an HTTPS payment link or UPI QR. Reopen a saved bill to edit it or print a PDF. |

For live website bookings, set the tenant's `STRIPE_KEY`, its booking webhook signing secret `STRIPE_BOOKING_SECRET`, and the application's `PUBLIC_BASE_URL`. Register the Stripe endpoint `/webhooks/bookings/stripe` for `checkout.session.completed` and `checkout.session.expired`. The booking flow reserves capacity and issues passes and a receipt when it receives a signed confirmation for the correct amount and currency. The buyer enters a name for each ticket on orders of up to 20 tickets. Personal and business accounts have separate wallets. A claimed team pass receives a fresh entry code.

Digital bills use Razorpay Payment Links with the merchant's `RAZORPAY_KEY` and `RAZORPAY_SECRET`. The server checks the provider's reference, amount, currency and settlement status before marking a bill paid. The service deletes paid bill documents 60 days after verification. Digital sale receipts expire after 60 days while the accounting ledger remains available. An optional custom destination on a printed invoice is external to this verification flow.

Owners assign a role and department under Settings → Team. Workspace pages follow those permissions. Active users shows login and last-seen times, with offline users last. Signing out closes the session immediately. An interrupted connection times out after 65 seconds.

Register shortcuts are F2 for search, F4 for barcode or QR scanning, and F8 for checkout. Configure the merchant UPI ID in Settings → Branding. Selecting UPI displays an amount-specific QR, including split tenders. The cashier checks the merchant account before completing the sale.

Inventory imports accept a JSON array of up to 500 items per transaction. Each row requires `name`, `sku`, `barcode`, numeric `price` in rupees and numeric `stock`. Optional fields include `category`, `tax` as a percentage, `unit` (ea or kg), `symbology` (code128, ean13 or upca), and `reorder`. A duplicate SKU, invalid barcode or invalid row rolls back the whole import.

## Store setup and rollout

Run `npm run db:init` against the intended replica set before enabling registration on an existing installation. This creates the invitation indexes, TTL cleanup and the sparse session pairing index. Use the existing backup procedure before updating the schema. The release does not change any existing store’s inventory.

* **Business and staff.** The public business form opens a Free workspace, separate from ticket buyer accounts. The owner can use Settings → Team → Invite staff to generate an email-bound, single-use link valid for 24 hours. Share it privately. Gate access can be restricted to one event. Staff sign in at `/staff`. Self-service owner signup rate-limits requests but does not verify mailbox ownership. Configure anti-abuse controls for public onboarding.
* **Branches.** Settings → Branches creates a separate tenant with a distinct owner email. Stock, customers, points, invoices, staff, events and credentials stay local to that branch. Parent status and feature limits apply to staff access. Existing platform directory entries remain directory records. A branch owner uses a separate login.
* **Catalog.** [Product sources](public/catalog.html) cover 50 Indian grocery products. Names and EANs are adapted from Open Food Facts contributors (ODbL). Product photos are supplied under CC BY-SA 3.0. See [the data file](server/catalog.json) for source URLs. The 24 units per item, regular and selling prices, zero tax rates and reorder levels are examples. Review against actual packaging and applicable rates before accepting orders. Only test mode offers catalog replacement. It archives old retail items and preserves stock history. Open packing orders or held carts prevent replacement.
* **Checkout.** Configure merchant UPI and invoice tax system under Settings → Branding. Enter a UPI ID or read one locally from a QR photo and check the payee before saving. For intra-state GST the system divides each tax slab into CGST and SGST, assigning an odd paise to SGST. Use inter-state GST for IGST. Prices are before tax. Product promotions apply before coupons. Enter a customer mobile at checkout to create or reuse a loyalty account and earn one point per whole rupee. Ten-digit domestic numbers use +91.
* **Scanning.** In Point of sale, use Camera / code on the register or Pair phone for a second device. Open the private QR link on an HTTPS-capable phone. Keep the register open, review received quantities and disconnect before handing off the cart. Pairing ends on checkout, hold, logout or after 15 minutes. Scanning requires a connection on both devices. The phone has no register session or access to customer records.
* **Payments.** Direct UPI QR codes include the amount due. Verify settlement in the merchant account before completing a POS sale. A direct UPI transfer does not automatically reconcile a digital bill. Use the Razorpay flow for provider-verified payment status. Browser Print / PDF preserves local scripts. Server PDFs embed DM Sans regular and bold with the rupee sign (SIL OFL, see public/DM-Sans-LICENSE.txt). Use browser printing for scripts outside the embedded Latin character set. Regenerate the faces with python deploy/receipt-fonts.py after npm ci with fonttools and brotli installed.
* **Delivery.** A POS sale and a saved digital bill support PDF attachments. A business owner can verify senders in Settings → PDF delivery. Platform provider settings remain available. The Worker uploads the PDF to WhatsApp and submits a document by media ID. Browser file sharing requires a supported device. Recipient consent, WhatsApp conversation rules and provider quotas apply. A queued or accepted message does not establish receipt.

### Attendance and ticket delivery

Open Events → View tickets to see holders, purchaser details, payment method and registration answers. Entered tickets are grouped by gate and staff account. The server records the authenticated scanner and acceptance time. An offline time is identified separately from the server sync time. Historical entries can lack a scanner name. New QR passes carry a private ten-character code for the authenticated gate scanner. The older signed wallet links still work. A transfer rotates both credentials. Sync offline gate lists after transfers.

Issue with Email or WhatsApp to prepare a delivery. The organizer can change the recipient, move deliveries between Drafts and Waiting list, or delete a delivery while keeping the ticket. Website purchases prepare email delivery for the booking address. Select Waiting list, check the displayed recipients, then confirm up to 100 matching deliveries. Only the reviewed waiting jobs can be queued. View Delivery for status. A wallet owner can request their PDF at the registered email or the mobile supplied in a ticket phone field.

### POS print layout

Owners can use Receipt studio to set company details, place of supply, support, terms, row order, labels, visibility and custom text. The sale preserves its original settings. At checkout choose whether to include the receipt QR and optionally add the customer's GSTIN, address and transaction references. Choose 58 mm, 80 mm or A4 before downloading or sending the PDF. Print roll PDFs at actual size. ESC/POS output assumes 32 or 48 columns. A masked mobile protects the customer's full number. Product rates are pre-tax. Redemption, rounding and cess rows show zero because the POS does not post these adjustments. Review required legal fields and your printer settings before use.

### Business Google Workspace connection

Free allows no new Google accounts. Starter and Growth include one, Professional includes three, Enterprise includes ten and Custom has no plan cap. The original, already paired MCP connection can continue on Free through its current expiry or until disconnection. Each new private setup reserves one slot for 15 minutes. Downgrading pauses newer connections beyond the plan allowance.

On Growth, each additional account costs ₹500 per month, including for annual plans. Collect the payment separately. In **Owner → Businesses → Edit**, select Growth, enter the total paid extra accounts and confirm payment. The add-on is included in monthly contracted totals without changing the base price. Reducing the count pauses excess connections. Moving away from Growth clears the paid count.

In Settings → Google Workspace, the business owner labels each account, selects Sheets only or Sheets and email, verifies their password, and generates a private Google Apps Script. Run installLenlu in a new, unshared Apps Script project under the intended account within 15 minutes. Review the Google permissions for spreadsheets, Drive folder creation, external calls, scheduled triggers and optionally sending email. Each branch needs its own project. Never send the setup script to customers or publish the project.

The generated client uses a separate per-account, business-scoped token to call the stateless MCP endpoint at /api/workspace/mcp. It stores the one-year credential in Script Properties. Google authorization stays with the script owner. A new private folder contains one workbook with managed tabs and a summary. The primary records remain in MongoDB. Snapshots refresh about every 30 minutes, subject to quota and script runtime limits. Keep edits in separate tabs. Prices are in paise, product tax rates in basis points and ISO times in UTC. The export includes personal details and excludes usable ticket codes, credentials and private receipt URLs. Protect access to the workbook.

When enabled, the script polls for confirmed PDF emails every five minutes. It handles up to 20 per invocation within the account's daily allowance. The first eligible mail account gets priority. A backup can claim unsent work on its next poll after quota exhaustion, a definite rejection or seven minutes of waiting. Without a backup the current MCP account continues polling. No connection borrows another business’s credentials. An ambiguous send or lost acknowledgement requires manual review before re-sending. Older scripts stop polling at zero quota and can use the waiting-time fallback. Disconnect in Lenlu to revoke access, then run stopLenlu in the script project to remove its trigger. Disconnecting leaves existing spreadsheet copies under the owner's control.

## Local development

Install Node.js 22 or later and Docker Compose v2. The Compose service is a development MongoDB replica set. Copy `.env.example` to `.env` and set private values for `ADMIN_EMAIL`, `ADMIN_PASSWORD` and `QR_SECRET`. Use a separate local database.

```sh
docker compose up -d --wait mongo-dev
npm ci
npm run dev
```

Open http://localhost:3000. To serve a compiled build locally, use `npm run build` and `npm start`. For tests, use the disposable local replica set or point `MONGODB_TEST_URI` at a dedicated test replica set.

## Try the main workflows

| Task | Where to start | What to try |
| --- | --- | --- |
| Sell at the counter | Point of sale | Scan a product or enter its SKU, hold and resume the cart, split the tender, then open the receipt. Coupons can be configured in Settings → Branding. |
| Receive stock | Inventory → Batches | Receive a lot with a quantity and expiry. Sales draw from the earliest unexpired lots. Refunds restore the sale’s stock movements. |
| Pack an order | Orders → Print label | Open the packing scanner, scan the label’s tracking barcode, then scan each requested unit. The final item marks the order ready for dispatch. |
| Admit an attendee | Events → Issue ticket | Issue a pass, open the gate scanner, select the event and gate, and scan. A repeat scan shows the first admission time and gate. |
| Inspect a bill | Receipt studio or Point of sale → Find receipt | Reorder print sections, print a thermal receipt or A4 document, export ESC/POS bytes, or scan a digital receipt to claim points or request a return. |
| Work offline | Scanner → Sync offline pass list | Sync while signed in and connected. Disconnect the same device, scan a pass or record a cash sale, then reconnect to reconcile. |
| Add another client | Agency console → Create workspace | Set the owner credentials, subscription, monthly fee, features and branding. Use a different browser profile to sign in as that client. |
| Manage operations | Settings and Reports | Add staff, configure tax and branding, inspect pending device operations, review register totals and export CSVs. |

### Input and printing

USB and Bluetooth scanners use keyboard-wedge mode with an Enter suffix. Camera scanning uses WebRTC and ZXing. The browser exposes zoom, focus and torch controls according to device capabilities. Serial scales use Web Serial at 9600 baud with readings in g or kg. Manual weight entry is available. Mobile phones need HTTPS for camera access to a remote host.

The print dialog handles 58 mm, 80 mm and A4 layouts and provides the browser’s Save as PDF action. ESC/POS export produces a binary job with printer-native QR commands. Send that file through the printer’s raw print utility or spooler. Device model, paper width and text encoding determine the physical result.

## Payment configuration

Use the Worker secret store for provider credentials and verify the scheduled job consumer before enabling live payments. The owner dashboard reports contracted monthly fees. Collecting agency subscriptions is a separate accounting operation.

1. Set `PUBLIC_BASE_URL` to the customer-facing HTTPS origin. Register `/webhooks/bookings/stripe` on that origin in the Stripe live dashboard for `checkout.session.completed` and `checkout.session.expired`. Store its signing secret as `STRIPE_BOOKING_SECRET` and the live account key as `STRIPE_KEY`.
2. Enable Payment Links for the merchant's Razorpay account. Store the live key ID as `RAZORPAY_KEY` and its paired secret as `RAZORPAY_SECRET`. Digital bills reconcile directly with Razorpay.
3. Run `npm run payments:verify` inside the deployed service. For an additional tenant, use `npm run payments:verify -- TENANT_ID`. This read-only check inspects Stripe charge eligibility and webhook registration and checks access to Razorpay Payment Links. The Stripe key used for the check needs read access to account details and webhook endpoints.
4. In the booking office, publish an event with the actual date, ticket capacity and INR price. Open its public booking page and complete a purchase. Match the amount and paid status in Stripe to the booking and issued pass. For a bill, save it in Bill generator, open its digital link, pay and match the Razorpay payment to the paid bill. Each live checkout collects the displayed amount.

### Provider connections

| Connection | Server configuration | Operation |
| --- | --- | --- |
| Stripe | `STRIPE_KEY`, `STRIPE_WEBHOOK_SECRET` | Create an order checkout link. Register `/webhooks/stripe` for checkout completion and asynchronous success events. |
| Razorpay | `RAZORPAY_KEY`, `RAZORPAY_SECRET`, `RAZORPAY_WEBHOOK_SECRET` | Create an order payment link. Register `/webhooks/razorpay` for `payment_link.paid`. |
| Email | `SMTP_URL`, `MAIL_FROM` | Send ticket, invoice and receipt PDFs. |
| SMS | `TWILIO_SID`, `TWILIO_TOKEN`, `TWILIO_FROM` | Deliver ticket links using Twilio. |
| WhatsApp | `WA_PHONE_ID`, `WA_TOKEN` | Send ticket, invoice and receipt PDFs in permitted conversations or via an approved document template. |
| Accounting | `ACCOUNTING_URL`, `ACCOUNTING_SECRET` | Send signed sale events to the accounting receiver. Map the events to the receiving ledger’s accounts and tax codes. |
| Dispatch | `DISPATCH_URL`, `DISPATCH_SECRET` | Notify the fulfillment receiver when all units have been verified. |

The legacy maple workspace uses individual environment variables. Additional tenants use `TENANT_CONNECTIONS`, a server-side JSON object keyed by tenant ID. Each value contains that tenant’s provider settings from the table. Use a secret manager in deployment.

Gateway callbacks verify the provider signature, amount and currency before recording an order payment. At the retail register staff record payment collected on a terminal or in cash. Register refunds record the return and restore stock. A card refund on an external terminal or gateway also needs to be processed there.

Accounting and dispatch receivers verify `X-Tillmark-Signature` as HMAC-SHA256 over the exact request body using their configured shared secret. Deduplicate by `X-Tillmark-Event`. The transactional outbox retries failures with backoff. Inspect `outbox` for delivery state and failed jobs.

## Architecture and data model

The client uses React, TypeScript, Tailwind CSS and Vite. The Worker runs the Express API. MongoDB transactions commit related changes together, and server-sent events refresh active workspaces.

| Source | Responsibility |
| --- | --- |
| `client/pages/` | Dashboard, register, inventory, packing, events, scanner, receipt studio, reporting and administration |
| `client/offline.ts`, `server/build-sw.ts` | Per-operator IndexedDB snapshots and queues, event manifests, versioned offline application shell |
| `shared/model.ts` | Domain types, role navigation, tax, promotion and payment calculations |
| `server/schema.ts`, `server/db.ts` | MongoDB validation, tenant filters, indexes, connection handling and transactions |
| `server/operations.ts`, `server/stock.ts`, `server/invoices.ts` | Authorized commands, stock movements, sales, packing, admissions and invoice sequencing |
| `server/crypto.ts`, `server/gateways.ts`, `server/integrations.ts` | Protected QR payloads, payment reconciliation and queued deliveries |
| `tests/operations.test.ts` | Regressions for tenant isolation, pricing, stock, authorization, capacity, replay and packing |

Business collections use `tenant_id` and compound indexes. Scoped queries apply the current tenant to reads and writes. The API derives this scope from a hashed, time-limited session. Agency management is separately authorized. Composite unique indexes on tenant and barcode or SKU serve register lookups. Lots and stock movements record batch-level depletion and refunds. A completed sale commits its header, item lines, payments, loyalty update, stock movements, audit record and applicable delivery job together.

The owner has the financial reports. Managers handle catalog, staff and operations. Cashiers handle sales and returns. Packers verify shipments. Gate scanners validate passes. Floor associates check stock, maintain shelf prices and build carts. On mobile, operational roles enter their scanner workflow directly.

## QR security and offline behavior

Each version-one token has three segments, `tm1.body.signature`. The server derives separate encryption and signing keys from `QR_SECRET` using HMAC-SHA256 with distinct labels. It encrypts the tenant, record ID, purpose and expiry with AES-256-GCM and a fresh 96-bit nonce. The body contains the nonce, 128-bit authentication tag and ciphertext in base64url. The final segment is HMAC-SHA256 of that encoded body.

Verification checks the version and signature in constant time for equal-length signatures, authenticates and decrypts the body, checks its purpose and expiry, and looks up the record under its tenant. A receipt, order or loyalty QR can be read multiple times. A ticket has a stored SHA-256 digest of its issued token. Online gate entry uses a conditional update to record a ticket’s gate and admission time once. A repeated entry returns the original check-in details. Group admission and remaining tier capacity are checked inside database transactions.

The PWA precaches its application assets. An operator can pre-sync event pass hashes, validity times and admission state. A disconnected device records local check-ins and its pending operations together in IndexedDB. Cash checkout also journals an operation before network submission. On reconnect, operations replay with their original IDs. The server locks inventory and recalculates totals before committing. Failed replays stay in the device queue for review.

Two disconnected gates can admit the same pass before either receives the other’s update. The server records the first accepted check-in and the other device retains the conflict. Disconnected registers likewise share no real-time stock reservation. A refunded, expired or oversold item can require reconciliation. Keep the operator’s session and device data until pending work has synced.

## Verification and deployment limits

Run `npm test` for regression coverage, including tenant isolation, owner permissions, fresh setup and import safeguards. After a production build, run `CHROME_PATH=/path/to/chromium npm run test:browser` to check owner sign-in, refresh, workspace creation and mobile layouts. These tests create and remove isolated databases. Keep production credentials out of the test environment.

Live provider accounts and physical tills, printers, scales and scanners require commissioning with the merchant’s credentials and equipment. Configure the merchant’s tax registration, invoice fields, currency, rates and jurisdictional rules before issuing statutory invoices. The implementation supports tax-exclusive item slabs, including VAT, sales tax, CGST/SGST and IGST presentation. Country-specific e-invoicing submissions require a local integration.

---

<p>
  <a href="https://lenlu-groups-digital-products.lenlu-arun-9783.chatgpt.site/projects/tillmark/">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="public/brand/lenlu-groups-lockup-mono.svg">
      <img src="public/brand/lenlu-groups-lockup.svg" width="160" height="56" alt="">
    </picture><br>
    A digital product by Lenlu Groups
  </a>
</p>

## Ticket forms and entry

New events start private unless you choose **Publish on the homepage and open public bookings** during creation. To show an existing eligible event on the homepage, open **Events → Booking office → Edit listing**, check **Publish on the booking website**, then select **Save listing**. Ended events drop out of the programme automatically.

In Events, create a pass tier and add up to 15 questions. Each pass has one holder and one set of answers, including group passes. Use Duplicate to reuse a form and its tiers with fresh dates. Delete event stops new reservations and hides the listing. Existing passes, payments and history remain available. Restore it under Deleted events and publish it again in Booking office when ready.

The printed ticket number comes from the ticket ID inside the signed QR. The number alone cannot grant entry. Staff can select Scan tickets on an event, review the holder and answers, then confirm admission or cancel without using the pass. Team invitees enter their own answers when claiming a pass. Public pass pages omit answers. Offline entry uses the last synced manifest, which excludes custom answers. Reconnect to verify current transfers and reconcile admissions across gates.

## Pricing and inventory downloads

The public Pricing page has separate `/pricing/monthly` and `/pricing/yearly` views with saved INR rates, trial days, features and limits from the owner’s subscription settings. A saved zero is displayed as ₹0. A plan without saved terms offers a contact link. After a save, other tabs in the same browser refresh automatically. Visible pricing pages check every 15 seconds and refresh when the tab becomes visible again.

In Inventory, use Download QR codes for the whole catalog, current results or checked rows. For a single product, open its QR menu. Download everything creates a ZIP with individual PNG and SVG codes, PNG price labels, a printable A4 sheet PDF and CSV, XLSX and JSON inventory data. The item code stays the same when prices change. Reprint labels after a price change. Files are generated in the browser from the current workspace without updating stock.

## Checkout preview and delivery

Select **Preview bill** in Take payment to review the item, discount, tax, customer and tender details at 58 mm, 80 mm or A4. Until payment completes, the preview is unpaid. It reserves no invoice number, creates no receipt token and makes no stock changes. Back to payment retains the form and paper size. UPI still requires the cashier to verify receipt in the merchant account.

**Settings → PDF delivery** is for a signed-in owner with full business access. Verify and save checks the connection before encrypting credentials for this business. It sends no test message. The selected provider may handle existing queued jobs. Google mail takes precedence over SMTP for new deliveries. The built-in secure email setup supports app passwords on Gmail and Zoho over port 465. The platform administrator can configure other trusted SMTPS servers.

For WhatsApp Cloud API, supply the phone number ID, business account ID and an access token with access to the phone and templates. A free-form PDF requires an open service window. For business-initiated messages choose an approved template with a document header, one body variable `{{1}}` for the message, and no buttons. Include the exact language code. For status updates set the app secret and a separate private verification token, then register the displayed callback URL in Meta and subscribe to messages. The callback accepts signed status events for the configured business and phone only. Keep both webhook fields populated when updating this connection.

Delivery history shows 25 documents at a time. Check provider records and recipient consent before retrying an unconfirmed document. Lost acknowledgements can mean the recipient already has it. A failed PDF needs an explicit retry, and two simultaneous retries cannot queue the same failure twice.

The latest private Apps Script reports row counts for 19 tabs, links to the folder and workbook, and warns of missed or failed runs. Run `refreshLenlu` for an immediate snapshot. Existing scripts continue working with the original status display. Replace a project only after checking for pending Google deliveries. Revoking access stops the new script on the next unauthorized request. No spreadsheet or business records are removed.

### Connection recovery and direct delivery

If Code.gs reports “Google sync disconnected”, first check Settings → Google Workspace. For a pending setup, run `installLenlu` in the newest private project. The current script also completes setup on the first manual `syncLenlu` or `refreshLenlu`. A scheduled run never pairs an account. Repeating installation in the paired project reuses its workbook and replaces the timer. Use the original project for an active connection. If its key was lost, replaced or expired, check PDF delivery for in-flight mail before generating a new script. Each replacement cancels the previous Google queue. Never post a script or key in support messages.

Select Email or WhatsApp Business when issuing a ticket, then choose Send directly and review the recipient. The default stays Waiting list. View tickets also offers individual sending, filters and an attendance CSV. The export uses a ticket reference and omits the admission code. On receipts and saved bills, connected senders attach PDFs. Open WhatsApp and Open email app prepare an itemized message without connecting a provider. Clear the recipient to select one in the app. The cashier reviews the draft and presses Send. Direct app links cannot attach files. Use Share PDF and text on compatible devices, or Download PDF for a manual attachment. The receiving app may drop a caption. An optional PDF link gives anyone who receives it access to the document. It starts off. Long drafts show a shorter list with totals and offer Copy full text. Only use consented destinations. Check Settings → PDF delivery before resending, especially when a request times out. The Worker blocks identical invoice attachments while queued and for one minute after submission.

Reports → HSN summary CSV groups completed sale lines by HSN/SAC and tax rate for the selected period. Missing classifications remain visible. GSTIN validation checks the structure and check digit of standard PAN-based registrations. Verify registration status separately.

After `npm run edge:build`, run `npm run test:worker` with the local replica running to exercise tenant isolation, 19 data tabs, updates and revocation against the bundled Worker. This CI test also waits 35 seconds for idle connections to expire and checks that scheduled maintenance executes through the queue and that the public programme still loads. It creates a random local test database and does not use Google credentials. New installations include indexes for setup, sync and delivery history. Apply indexes for an existing installation separately under deployment change control.


### Returns and exchanges for all stores

The Worker advertises item returns in the authenticated workspace. Older servers keep the existing full-refund control. Open a POS transaction, select the quantities, check the tender breakdown and confirm a return. A single transaction restores the original batches, credits any store balance, records the credit note and reverses earned points proportionally. Calculations use the original invoice and cumulative integer paise allocations for discounts and tax. Refunds cannot exceed outstanding payments. A refund record does not move funds on a terminal or gateway. Handle external refunds separately.

For an exchange, record the return, then select its unused note for the same customer at checkout. Charge the new sale independently. Owners can record a separate unpaid debit note for an undercharge at the original item tax rate. Notes print with the invoice. Reports show net sales against the original sale date and list notes issued against invoices in the selected period, including each note’s own date. The debit register is separate from captured sales. No redemption, points expiry, cess, tax-inclusive pricing or additional rounding is enabled.

## Event pages, payments and platform controls

### Upgrade

Back up MongoDB and preserve the existing signing secret. Run `npm run db:init` against the target replica set before enabling these features. The schema adds private agreements, homepage content and promotions, a sparse unique event slug, partial unique indexes for Stripe checkout IDs and verified UPI references, and indexes for payment review. Resolve any existing duplicate provider IDs before release. Deploy the client and Worker together. Retain the previous bundles for rollback and leave new records intact. Verify readiness, sign-in, refresh, logout and restricted-role access in staging.

### Bookings

* Publish in Events → Booking office. The generated `/e/…` address includes the event name and a stable suffix. Enter a custom address to replace it. Original `/event/:tenant/:id` links continue to work. Save the current short address before sharing it, since changing a custom address retires that address.
* Set a poster and a wide banner independently. Tier capacity counts people. A pass for four uses four places. Availability subtracts issued admissions and active holds and rounds down to whole passes. Server-sent events refresh visitors after changes. Periodic checks cover time-based expiry and interrupted streams. The transaction that locks the event is authoritative.
* Listings with issued or held places retain their dates and occupied tier names and group sizes. Closing an event preserves issued tickets. A platform owner can withdraw an unused ticket through Organizer controls. This releases capacity and invalidates online entry. Refresh disconnected gate manifests before admitting guests. Handle any refund with the payment provider separately.
* A full organizer owner can enable direct UPI in Booking office by confirming their password and entering a payment address. This is separate from the POS setting. Verify the payee before enabling it. The buyer sees the original payee and INR amount and submits a 12-digit bank reference from the wallet before the 45-minute hold ends. The hold remains reserved during review. Check the statement for the correct payee, reference and exact credit before approving. An entered reference, screenshot or redirect does not prove payment. Approval records the credit, receipt and passes in one transaction. Rejection requires a buyer-visible reason. Investigate late credits, unmatched payments and refunds directly with the bank. The platform cannot stop a person from initiating an additional transfer in a separate UPI app.
* For Stripe configure the booking webhook and the scheduled job described above. A buyer or owner can check a pending checkout manually. Automatic checks reuse the existing checkout or the original idempotency key and verify the provider response. Unknown provider status keeps inventory held. If a charge is uncertain, reconcile it before requesting a new payment. Verify the gateway with test credentials and signed events before enabling live charges.

### Administration

* At `/owner/organizers`, select a workspace to manage listings, complimentary tickets, payment reviews, UPI and agreements. Read-only support sessions cannot perform these actions. All businesses retains the existing create, edit, suspend and archive controls. Archiving blocks access and retains financial history.
* Both the platform owner and full business owner can create private agreement drafts with text or a PDF up to 1 MiB. Organizers can also use Settings → Agreements. Share the saved revision for the other party to accept. Shared terms are locked. Archive the old agreement and share a new draft for changes. Acceptance records the action and time. It does not use a digital signature service.
* At `/owner/homepage`, set the heading, introduction, accent and hero. Upload JPEG, PNG or WebP images up to 650 KB or short MP4 or WebM clips up to 8 MiB. Set placement and ascending display order. Only active promotions are public. Video playback supports byte ranges. Promotions use MongoDB storage, so budget for media size and transfer.
* Subscription plans accept an annual amount or a percentage off twelve monthly charges. The percentage takes precedence. All businesses can assign a negotiated contract name, monthly base, billing period and annual discount. The annual discount applies to the base. Monthly add-ons remain separate. Terms update the recorded contract and recurring revenue, not automatic bank debits.

Run `npm test`, then `npm run build` and `CHROME_PATH=/path/to/chromium npm run test:browser` with the isolated replica running. The platform checks exercise concurrent group reservations, reference reuse, cross-tenant access, signed checkout recovery, publication controls and the buyer-to-organizer flow. No live charges are needed.
