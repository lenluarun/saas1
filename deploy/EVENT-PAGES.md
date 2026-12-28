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
