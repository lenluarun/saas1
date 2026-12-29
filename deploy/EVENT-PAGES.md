# Event pages and business access

## Publishing a listing

Use **Events → Create event** or **Owner → Organizer controls → New event**. Choose the business before entering details. A blank address gets a stable generated suffix. Custom addresses accept 3–60 lowercase letters, digits and single hyphens. The database reserves the slug for private listings too. Reusing it causes a conflict and the transaction rolls back. Review the preview and pass capacity before opening bookings. Capacity counts people, so each group pass uses its full group size.

**Events → Customize page** and **Booking office → Edit listing** edit the same record. Changing a short address changes the public URL. Existing tickets and booking identifiers stay attached to the event. Do not change occupied tiers or dates.

**Owner → Homepage & ads** controls the headline, emphasis color, hero image, featured event and promotions. A listing needs to be published, unexpired and associated with an eligible active business. When nothing qualifies, the public site retains the search and availability controls and displays an empty programme. It never inserts example listings.

## Inviting another owner

In **Owner → All businesses**, edit the existing secondary business, then open **Invite another owner** below the business form. Verify the business, recipient and staff allowance. Reauthenticate with the platform password and a fresh factor when enabled. Deliver the single-use invitation privately to its intended recipient. The link expires in one hour. Only a token digest is stored. The recipient supplies the matching email, name and a new password. The account is scoped to the selected business. The original owner retains their existing access. Verify the recipient in a separate browser profile and check that platform routes deny access.

## Operations

Run the private index verification described in BOOKING-UPGRADE.md before accepting custom event addresses. Existing listings can omit theme. Older clients may omit the page object during creation. Agreement history records state changes going forward and hides draft entries from the counterparty. Existing PDFs remain private. Do not replay an unresolved Stripe order creation older than 24 hours or missing a creation timestamp. Verify its reference with the provider first. No new runtime credentials are required for this release.

Run the build, application tests and browser suite against a local replica only, followed by the compiled Worker suite. Check the Cloudflare production deployment allocation, RELEASE binding, health checks, custom domain and public site after deployment. For rollback, select the previous production Worker with its matching assets. Preserve database records and indexes.

## Managing customers

Open **Owner → Customers** and choose the business when adding a customer. Edit the name and email from that row. The phone identifies the loyalty account and stays fixed. Archive removes the customer from active checkout and loyalty claims while keeping the account, receipts, points and wallet balance. Restore returns the same customer to the directory. Each change records an audit entry. Customer profile revisions protect against conflicting edits in older tabs. Existing customer records need no migration.

## Event details and sales

In **Edit listing**, open **Visitor information** for the schedule, accessibility details, refund policy and public contact. The booking window and quantity limit apply to new online reservations. Existing holds keep their original terms. The public short link supplies a share preview and calendar download. Unpublished listings have no public metadata.

## Payment review and devices

Open **Booking office** or select a business in **Organizer controls**. Use the payment filters to search by buyer name, company, booking ID, UPI reference or Stripe session. Each results page has its own paid totals per currency and CSV export. Confirm UPI only after matching the payee, reference and exact credit on the bank statement. Changing UPI requires the owner password and a current authenticator code when configured.

If a Stripe session is missing, copy its Checkout Session ID from Stripe into the recovery field. The server reads the session using the business connection and checks the booking reference, amount and currency. Do not start another payment when the first debit is uncertain.

In **My tickets** or **Business desk**, **End other sessions** signs out the other devices using that same ticket account. It leaves the current browser and staff logins active.

## Revision requests and promotions

The recipient can request changes while an agreement is shared. The author can prepare a private revision. The original is archived with its feedback and existing attachment. Share the new version for acceptance.

In **Homepage & ads**, set a linked announcement, sign-up label and default service. Banner and video schedules use the time zone shown in the editor. Leaving both dates blank keeps the original behavior. A promotion must be active and inside its display window for its media to be available.
