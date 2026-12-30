# Local edition on a shared till

**Design for owner review. The inspection builds still isolate each operator.**

A cashier needs the manager's current stock on the same till. A gate attendant needs valid tickets for one event. Neither needs another employee's saved sign-in, exports or unrestricted access to the business file. The following proposal covers one enrolled device. It does not authorize a new credential, live enrollment, sharing or migration.

## Data and permissions

Keep login grants, pending work and personal preferences separate per operator. With explicit owner approval, create a new business store under the Local edition, workspace and enrolled device. The Cloud edition, website and other devices must never read this store. No business record or customer identifier goes to the BM directory. Google transfers remain explicit owner actions.

Use one local transaction service to own the shared file and apply the active operator's allowed actions. A UI filter alone cannot protect a file readable directly by all users. Where the host cannot enforce the required access boundary, retain separate operator stores. Recheck identity, edition, device enrollment, workspace, role, department, paid modules, expiry and revocation on each new session. Check the active session and scope on each operation. Returning from sleep or switching operator must lock the previous view and cancel pending previews and downloads.

| Operator | Proposed access on this till | Test for denial |
| --- | --- | --- |
| Owner | Full workspace, explicitly approved restore and export, staff assignments | Another business or another edition |
| Manager | Stock, receiving, orders and events in assigned modules | Owner credentials, unrestricted backups and unassigned departments |
| Cashier | Checkout, available quantities, permitted loyalty lookup, own holds and receipts | Full customer lists, other staff refunds and stock adjustments |
| Floor | Shelf lookup, assigned bin moves and permitted price updates | New items, imports, opening stock and bulk price changes outside permissions |
| Packer | Assigned orders, required item verification and packing | Other orders, pricing changes and unrelated customer details |
| Gate | Review and admit passes for the assigned event only | Other events, issuance, export and customer history |

## Safe migration proposal

1. Obtain the owner's written choice of business, operators, devices, departments and authority to migrate. Verify the owner can restore an encrypted backup to an empty isolated destination. Stop when the original data cannot be verified.
2. Inventory each operator file separately. Preserve source identifiers and immutable historical references. List overlapping SKUs, receipt numbers, adjustments, credit notes and gate scans for manual resolution. Never sum independent snapshots or assume two customers with the same name are the same person.
3. Prepare an empty candidate store in a separate directory. Keep pending writes with the originating operator. Reconcile those writes first or require an explicit disposition. Never charge a payment, issue a pass or submit an external request during migration.
4. Show the owner a reconciliation report by source, actor and day. Include product quantities, batches, bin totals, outstanding credits, customer balances, net tenders, booking counts and admission states. Require approval of all differences before switching.
5. Switch at a recorded revision with no active edits. Keep original operator files unchanged. If verification fails before any new shared write, reopen the original files. After new shared activity, freeze writes and reconcile that activity before rollback.
6. Exercise concurrent last-unit sales, repeated checkout IDs, simultaneous packing, partial refunds, reused tickets, account switching, license expiry, a revoked operator, local disk failure, process interruption and recovery. Verify that changing a role cannot reveal old exports or permit replay by another account. Use disposable fixtures on every OS before pilot approval.

## Decisions still required

The owner must approve the sharing boundary and a migration window. The platform review must confirm how each OS can isolate the file and its keys. No live sharing, credential provisioning, device enrollment, external transfer or deletion is part of this plan.
