# Lenlu BM

Lenlu BM (Bill Mark) is a multi-tenant commerce workspace for an agency and its retail, e-commerce and event clients. New installations start with an empty workspace and use Indian rupees for pricing, settlement and reporting.

## Start a new deployment

### Docker Compose

Use a host with Node.js 22+, Docker Compose v2, and an HTTPS reverse proxy. From a fresh checkout, replace the example origin with the address customers will use.

```sh
node deploy/setup.mjs https://billing.example.com
docker compose up -d --build --wait
curl --fail http://127.0.0.1:3000/health/ready
```

The setup command generates private credentials in `.env` and refuses to overwrite an existing file. Keep a secure backup. If configuring it manually, set `PUBLIC_BASE_URL`, `QR_SECRET`, `SETUP_TOKEN` and three independent random hex values for `POSTGRES_PASSWORD`, `MONGO_ROOT_PASSWORD` and `MONGO_PASSWORD`. Database credentials initialize empty volumes only. Changing the file alone will not rotate existing passwords.

1. Forward the HTTPS origin to `127.0.0.1:3000` with the original Host header and streaming responses enabled. Only the web service publishes a port.
2. Visit `/owner`, enter the private `SETUP_TOKEN`, and choose your business name and owner credentials. The setup form closes when the first workspace is created. Remove the token from the environment after setup and run `docker compose up -d`.
3. Open **Business details** to set branding and taxes. Use **Create a bill** for an invoice or **Create an event** followed by **Booking office** to publish an event. Configure live gateway credentials separately before accepting online payments.

Use `docker compose logs --tail=60 web` to diagnose startup. Run `docker compose up -d --build --wait` to apply code changes. The named volumes persist across restarts. Keep regular PostgreSQL backups and the matching QR secret. Avoid deleting volumes during upgrades.

### Railway or managed databases

Deploy this repository as a Docker service. `railway.json` sets the readiness check and restart policy for Railway. Add PostgreSQL and MongoDB on the private network. Provide the web service with the PostgreSQL connection as `DATABASE_URL`, the MongoDB connection as `MONGODB_URI`, and `MONGODB_DB=lenlu_bm`. For MongoDB Atlas, use a dedicated user with read/write access only to this database and allow the service's outbound IP. Include the correct authentication database in the URI.

Set `PUBLIC_BASE_URL` to the generated public HTTPS origin, then supply separate random `QR_SECRET` and `SETUP_TOKEN` values (at least 32 characters each) in the hosting secret manager. Open `/owner` as described above. Existing deployments can still bootstrap with `ADMIN_EMAIL` and `ADMIN_PASSWORD` instead of a setup code.

MongoDB stores hashed staff and portal session identifiers, account references, last activity and expiry. The app creates the collection, presence index and 12-hour TTL policy at startup. It checks expiry on each request even before MongoDB removes a document. PostgreSQL retains business records, roles and transactions. Give each installation its own session database. Omit `MONGODB_URI` to keep the original SQL session store. Switching stores requires a new sign-in. A configured MongoDB outage fails readiness and does not switch authentication back to SQL.

## Booking and billing portals

| Page | Purpose |
| --- | --- |
| `/` | Browse published events, filter the programme and choose a pass. |
| `/business` | Book team passes, pay, download the company invoice and invite individual attendees to claim passes. |
| `/tickets` | Sign in as an attendee, view purchases and claimed tickets, and open the entry QR. |
| `/owner` | Open the SaaS owner dashboard, manage subscriptions and feature flags, and use the booking office to publish events. |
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

## Start on Windows

Install Node.js 22 or later with npm. Clone this repository, or extract the source archive, into `C:\Users\arune\Documents\github_f\saas` so that `package.json` is directly inside that folder. Copy `.env.example` to `.env` and fill in `ADMIN_EMAIL` and `ADMIN_PASSWORD` for the first owner. Double-click **Start Lenlu BM.cmd**. The launcher installs the locked dependencies on first use and starts the bundled app. Leave its terminal open and visit **http://localhost:3000**. The first install needs internet access.

For a manual launch in PowerShell, run these commands from the extracted project.

```powershell
npm.cmd ci
npm.cmd run build
npm.cmd start
```

Run `npm.cmd run dev` for live frontend development. Run `npm.cmd test` for isolated regression tests. The embedded database and its signing secret are stored under `.data/live`. Older local installations using `.data` are preserved. Set `DATA_DIR` to the existing directory to continue using genuine historical records. Fresh databases contain no sample transactions or products. The browser’s Install app command is available on the built app in a supported browser.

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

## Production configuration

Create a fresh PostgreSQL database, copy `.env.example` to `.env`, and configure `DATABASE_URL`, `NODE_ENV=production`, `PUBLIC_BASE_URL`, `QR_SECRET`, `ADMIN_EMAIL` and `ADMIN_PASSWORD`. Generate the persistent QR secret with `node -e "console.log(require('node:crypto').randomBytes(48).toString('hex'))"`. The first startup creates the schema and agency owner. Keep the secret with database backups so previously issued documents can still be verified.

Run the build and start commands above. Put the server behind HTTPS and forward the tenant hostnames to it. Production sessions use secure cookies. Configure DNS and TLS at the reverse proxy when assigning a custom domain. A tenant’s domain selects the sign-in branding. The authenticated staff record determines access to business data. Set `HOST=127.0.0.1` to bind to loopback. `HOST` and `PORT` set the listener explicitly.

The bootstrap database credential needs permission to create tables, indexes, policies and the restricted `tillmark_tenant` role, and to grant membership to the service account. Tenant transactions switch to that restricted role. Keep this service credential on the server. The billing console reports contracted monthly fees and transaction totals. Collection of agency subscription fees is a separate accounting operation.

### Deploy the payment service

Deploy the repository's Dockerfile as a long-running web service behind a public HTTPS origin. Supply the PostgreSQL connection, owner bootstrap credentials, persistent signing secret and gateway credentials through the host's secret manager. The service binds to `PORT` (default 3000). A request to `GET /health/ready` returns 200 when the application can query PostgreSQL and any configured MongoDB session store. Keep the service running for payment reconciliation.

1. Set `PUBLIC_BASE_URL` to the customer-facing HTTPS origin. Register `/webhooks/bookings/stripe` on that origin in the Stripe live dashboard for `checkout.session.completed` and `checkout.session.expired`. Store its signing secret as `STRIPE_BOOKING_SECRET` and the live account key as `STRIPE_KEY`.
2. Enable Payment Links for the merchant's Razorpay account. Store the live key ID as `RAZORPAY_KEY` and its paired secret as `RAZORPAY_SECRET`. Digital bills reconcile directly with Razorpay.
3. Run `npm run payments:verify` inside the deployed service. For an additional tenant, use `npm run payments:verify -- TENANT_ID`. This read-only check inspects Stripe charge eligibility and webhook registration and checks access to Razorpay Payment Links. The Stripe key used for the check needs read access to account details and webhook endpoints.
4. In the booking office, publish an event with the actual date, ticket capacity and INR price. Open its public booking page and complete a purchase. Match the amount and paid status in Stripe to the booking and issued pass. For a bill, save it in Bill generator, open its digital link, pay and match the Razorpay payment to the paid bill. Each live checkout collects the displayed amount.

### Provider connections

| Connection | Server configuration | Operation |
| --- | --- | --- |
| Stripe | `STRIPE_KEY`, `STRIPE_WEBHOOK_SECRET` | Create an order checkout link. Register `/webhooks/stripe` for checkout completion and asynchronous success events. |
| Razorpay | `RAZORPAY_KEY`, `RAZORPAY_SECRET`, `RAZORPAY_WEBHOOK_SECRET` | Create an order payment link. Register `/webhooks/razorpay` for `payment_link.paid`. |
| Email | `SMTP_URL`, `MAIL_FROM` | Deliver ticket links and digital receipts. |
| SMS | `TWILIO_SID`, `TWILIO_TOKEN`, `TWILIO_FROM` | Deliver ticket links using Twilio. |
| WhatsApp | `WA_PHONE_ID`, `WA_TOKEN` | Send ticket links as text using the WhatsApp Business API. The receiving conversation must permit free-form messages. Business-initiated delivery outside that window requires an approved template adaptation. |
| Accounting | `ACCOUNTING_URL`, `ACCOUNTING_SECRET` | Send signed sale events to the accounting receiver. Map the events to the receiving ledger’s accounts and tax codes. |
| Dispatch | `DISPATCH_URL`, `DISPATCH_SECRET` | Notify the fulfillment receiver when all units have been verified. |

The first workspace uses the individual environment variables. Additional tenants use `TENANT_CONNECTIONS`, a server-side JSON object keyed by tenant ID. Each value contains that tenant’s provider settings from the table. Use a secret manager in deployment.

Gateway callbacks verify the provider signature, amount and currency before recording an order payment. At the retail register staff record payment collected on a terminal or in cash. Register refunds record the return and restore stock. A card refund on an external terminal or gateway also needs to be processed there.

Accounting and dispatch receivers verify `X-Tillmark-Signature` as HMAC-SHA256 over the exact request body using their configured shared secret. Deduplicate by `X-Tillmark-Event`. The transactional outbox retries failures with backoff. Inspect `outbox` for delivery state and failed jobs.

## Architecture and data model

The client uses React, TypeScript, Tailwind CSS and Vite. Express serves the API and the built PWA from one origin. The same PostgreSQL schema runs in embedded PGlite for the single-process local installation and in PostgreSQL through a connection pool for deployment. Live updates use server-sent events and PostgreSQL notifications. The dashboard also refreshes periodically.

| Source | Responsibility |
| --- | --- |
| `client/pages/` | Dashboard, register, inventory, packing, events, scanner, receipt studio, reporting and administration |
| `client/offline.ts`, `server/build-sw.mjs` | Per-operator IndexedDB snapshots and queues, event manifests, versioned offline application shell |
| `shared/model.ts` | Domain types, role navigation, tax, promotion and payment calculations |
| `server/schema.sql`, `server/db.ts` | Relational schema, tenant constraints, row policies, indexes, connection handling and transactions |
| `server/operations.ts`, `server/stock.ts`, `server/invoices.ts` | Authorized commands, stock movements, sales, packing, admissions and invoice sequencing |
| `server/crypto.ts`, `server/gateways.ts`, `server/integrations.ts` | Protected QR payloads, payment reconciliation and queued deliveries |
| `tests/operations.test.ts` | Regressions for tenant isolation, pricing, stock, authorization, capacity, replay and packing |

Business tables use `tenant_id` and composite keys. Policies check the current transaction’s tenant on reads and writes. The API derives this scope from a hashed, time-limited session. Agency management is separately authorized. Composite unique indexes on tenant and barcode or SKU serve register lookups. Lots and stock movements record batch-level depletion and refunds. A completed sale commits its header, item lines, payments, loyalty update, stock movements, audit record and applicable delivery job together.

The owner has the financial reports. Managers handle catalog, staff and operations. Cashiers handle sales and returns. Packers verify shipments. Gate scanners validate passes. Floor associates check stock, maintain shelf prices and build carts. On mobile, operational roles enter their scanner workflow directly.

## QR security and offline behavior

Each version-one token has three segments, `tm1.body.signature`. The server derives separate encryption and signing keys from `QR_SECRET` using HMAC-SHA256 with distinct labels. It encrypts the tenant, record ID, purpose and expiry with AES-256-GCM and a fresh 96-bit nonce. The body contains the nonce, 128-bit authentication tag and ciphertext in base64url. The final segment is HMAC-SHA256 of that encoded body.

Verification checks the version and signature in constant time for equal-length signatures, authenticates and decrypts the body, checks its purpose and expiry, and looks up the record under its tenant. A receipt, order or loyalty QR can be read multiple times. A ticket has a stored SHA-256 digest of its issued token. Online gate entry locks the ticket row and records its gate and admission time exactly once. A repeated entry returns the original check-in details. Group admission and remaining tier capacity are checked inside database transactions.

The PWA precaches its application assets. An operator can pre-sync event pass hashes, validity times and admission state. A disconnected device records local check-ins and its pending operations together in IndexedDB. Cash checkout also journals an operation before network submission. On reconnect, operations replay with their original IDs. The server locks inventory and recalculates totals before committing. Failed replays stay in the device queue for review.

Two disconnected gates can admit the same pass before either receives the other’s update. The server records the first accepted check-in and the other device retains the conflict. Disconnected registers likewise share no real-time stock reservation. A refunded, expired or oversold item can require reconciliation. Keep the operator’s session and device data until pending work has synced.

## Verification and deployment limits

Run `npm test` for the isolated regression suite. Set `MONGODB_TEST_URI` to a disposable MongoDB service to run the owner setup and session tests against MongoDB. The test creates and removes a uniquely named test database. Never use production credentials for tests. Browser verification covered the built service worker, offline cash checkout, offline gate duplicate detection, reconnect sync, receipt QR generation, printing views, inventory batches, the agency console and a mobile viewport. A separate PostgreSQL run verified schema bootstrap, authentication and a concurrent sale retry with one stock deduction.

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
