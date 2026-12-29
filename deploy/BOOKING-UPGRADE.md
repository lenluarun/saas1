# Booking upgrade and release checklist

The public programme, booking office, organizer controls, agreements, pricing and homepage editors already share one React client and Express API. Cloudflare routes API requests through the Application Durable Object. The same MongoDB replica set holds tenants, buyer and staff sessions, listings, bookings and financial records. Keep the original signing key and owner identities.

## Deployment order

1. Check the verified installation, active owners, existing indexes and backup. Review duplicate references before enabling payments. Use a separate, restricted account for administration.
2. For an existing verified deployment send one JSON message to the private `lenlu-bm-jobs` queue with `type` set to `booking-indexes-v1` and `release` set to the deployed Worker's exact RELEASE value. Restrict queue writes to deployment administrators. Normal maintenance and web requests never run this upgrade.
3. Inspect the `maintenance_history` record with that job name as its ID. Confirm `after.ready`, no missing indexes, no ownerless active tenants and the count of archived invitations. The record documents the first successful run. Repeat `npm run db:check` for a fresh inspection. Keep `invite_archive` private. It preserves pre-upgrade invitations including expired entries. No authentication path reads it.
4. Verify both owner roles with separate sessions. Check sign-in, refresh, staff directory access, logout and rejection of a logged-out session. Keep credentials outside the repository.
5. Check the booking office, buyer wallet, concurrent group capacity, organizer UPI review, provider reconciliation, agreement permissions, promotions and negotiated pricing on a local replica. Use the browser suite at phone, tablet and desktop widths. Run the compiled Worker and public release checks.
6. Complete provider acceptance with a Stripe test account, webhook delivery and the organizer's bank statement before enabling real charges. Verify the organizer's receiving address independently. Never treat a submitted UPI reference as a bank confirmation.

The job builds unique invitation hashes and tenant/ID pairs, an expiration index, sparse unique event addresses and string-only unique Stripe checkout and verified UPI references. It also prepares missing content collections and supporting query indexes. It retains existing validators. Duplicate values stop index construction without changing the source records. Reconcile conflicts before resending. Application rollback uses the earlier Worker and its assets. Leave archived documents, business records and compatible indexes intact.

## Acceptance checklist

- [ ] Verify all six critical indexes and the invitation archive against the preflight counts.
- [ ] Compare tenant and financial record counts. Confirm directory access with the original platform owner and denial for a business owner.
- [ ] Check published links, structured event data, the available-ticket filter, owner-selected featured events and the automatic fallback after withdrawal.
- [ ] Verify agreement privacy, promotion ordering, negotiated pricing and annual discounts across role boundaries.
- [ ] Exercise concurrent reservations and replay signed test payment notifications. Check that a lost response uses the original checkout. Reconcile unknown payments without a checkout ID manually once the 24-hour retry window has passed.
- [ ] Run the local replica, browser and compiled Worker suites, then verify the deployed revision with the release checks above.

## Read-only production verification

Submit a JSON message with type `booking-indexes-check-v1` and the exact deployed `release` to the private `lenlu-bm-jobs` queue. Look for **Booking index inspection** in the Worker logs. The check reports the number of required booking indexes, missing indexes and active businesses without an owner. It never builds indexes or changes records. Locate the affected businesses under **Owner → All businesses**. Verify the intended recipient before using the invitation form. A missing owner still blocks the repair job.
