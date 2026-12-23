# Hotel Management

Assets, rooms, stock, transfers, repairs, preventive maintenance, warranties, AMCs, verification and
disposal for every hotel, at `/hotel-management`.

## How it is built

| Part | Where |
| --- | --- |
| Screens | `src/components/hotel`, thin pages in `src/app/(protected)/hotel-management` |
| Rules without I/O (statuses, stock maths, reports, forms, rights) | `src/lib/hotel` |
| Server | `src/lib/hotel/server`, served by `src/app/api/hotel/[...path]/route.ts` |
| Scheduled jobs | `src/app/api/hotel/cron/[job]/route.ts` |
| Tests | `npm run test:hotel`, `npm run typecheck:hotel` |

Browsers never touch the `hotel*` collections. Every read and write goes through `/api/hotel` on the
Admin SDK, which checks the caller's rights at the record's own hotel and runs each change in a
transaction. A form carries a `clientRequestId`, so sending it twice writes once.

Vendors are the company-wide Vendor Management records; the module adds only hotel details beside
them. Users, notifications, email and the audit trail are the ones the rest of SEL Live uses.

## Who may do what

Two ways in, added together (`src/lib/hotel/access.ts`):

1. **Role permissions** in Settings › Access Management, under Hotel Management. They apply at the
   hotels whose team the person is on, or at every hotel with `Properties · View All Hotels`.
2. **Hotel team** (Properties › a hotel › Team): a person holds one of the 11 hotel roles at that
   hotel. What each role may do is set in the module's Settings › Hotel roles.

The home-page card appears only with `Hotel Management · View Module`. Give it to hotel team members
too; without it they can still open the module by its address or from a notification.

## Rules that do not bend

- A hotel has buildings, a building has floors, a floor has rooms. A floor cannot be saved without its
  building, nor a room without its floor. Room numbers are unique within a building, so two buildings may
  both have a 101. Departments, areas and stores may sit on a floor, in a building or directly in the hotel.
- Nothing with a history is deleted: masters are switched off, assets retired or disposed, stock
  movements reversed by a second movement.
- The stock ledger is only ever added to. A balance and its ledger line are written together, and
  stock never goes below zero or below what is reserved.
- An asset can be on one open transfer or disposal at a time, and not on either while under repair.
- Disposal, and a verification that found differences, always need a second person.
- Finance details (bill, voucher and payment references, cost centre, budgets, book value) are for
  reference. Nothing is posted to accounts.

## Scheduled jobs

`/api/hotel/cron/<job>`, protected by `CRON_SECRET`; every job may be run again safely. Times are IST
(`scripts/setup-cloud-scheduler.sh`).

| Job | When | What it does |
| --- | --- | --- |
| `escalate` | every 15 minutes | Chases critical complaints and moves overdue repairs up a level |
| `maintenance` | 01:30 | Opens the work orders that fall due |
| `alerts` | 07:00 | Warranty, AMC and low-stock alerts; automatic purchase requisitions |
| `reminders` | 09:00 | Pending approvals, overdue work, transfers to confirm, verifications due |
| `daily-summary` | 20:00 | The day's figures, to each hotel's managers |
| `weekly-report` | Monday 07:30 | The last seven days, also by email |
| `monthly-report` | the 1st, 06:00 | The last month, also by email |

What was sent, and what did not arrive, is on the module's Settings › Notifications sent.

## QR codes

A label holds only a link, `/hotel-management/assets/<id>`. Opening it needs a sign-in and access to
the hotel; the code itself says nothing about the asset. Scanning inside the module uses the browser's
own reader (Chrome on Android has one). Elsewhere, use the phone's camera app or type the code.

## Going live

1. Deploy the application.
2. Firestore rules: add the `hotel…` names from `serverOnly` in `firestore.rules` to the **live**
   rules. Do not publish the repository file whole; it is only part of what is live.
3. Storage rules: add the closed `/hotel/` block and its line in the catch-all.
4. Run `scripts/setup-cloud-scheduler.sh` for the seven `hotel-…` jobs.
5. Give the Hotel Management permissions, at least to whoever sets the module up: `View Module`,
   `Properties · View, Create, Edit, Manage Team, View All Hotels` and `Settings · View, Edit`.
6. In the module: add each hotel, its buildings, floors, rooms and stores, then its team; check
   Settings (categories, room types, approvals, repair targets); then import the assets from Excel.

No composite Firestore indexes are needed. There is no room reservation system in SEL Live, so
blocking a room for maintenance is recorded only here.
