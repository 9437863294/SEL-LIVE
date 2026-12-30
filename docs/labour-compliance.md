# Labour Compliance (BAMS)

The monthly pack of statutory registers and proofs that a principal employer asks for, kept separately for every purchase order (PO). Built December 2026 from SEL's June 2026 TPSODL files.

Screens: `/hr/compliance` (the month at a glance), `/hr/compliance/{po}/{yyyy-mm}` (the pack), `/hr/compliance/orders` (POs, people, wages, checklist), and HR Settings › Labour compliance.

## Where things are

| Part | File |
|---|---|
| Pay rules, totals, remittance | `src/lib/compliance/engine.ts` |
| Attendance codes, half days, sharing a month between POs | `src/lib/compliance/attendance.ts` |
| greytHR payslip lines to Form A columns | `src/lib/compliance/pay.ts` |
| Sheet renderer and the ten writers | `src/lib/compliance/render.ts`, `registers.ts`, `layouts.json` |
| "Before you submit" | `src/lib/compliance/checks.ts` |
| Server | `src/lib/compliance/server/`, one route: `src/app/api/compliance/[...path]` |
| Screens | `src/components/hr/compliance/` |

`npm run test:compliance` runs everything offline. The golden tests compare every cell with the June 2026 files, through a fixture with made-up names. `scripts/make-compliance-fixture.mjs` rebuilds it from the real files, which must never be committed: `docs/compliance-reference/samples` is ignored by git.

## Where the figures come from

- **Labour** who are not in greytHR are added on the PO (*Add people › Add new labour*): a record in `compliancePeople` under an id starting `lab-`, with a number of their own (`L-001` onwards unless one is typed). Their wage terms are on the deployment, and no employee record is made.
- **Attendance:** greytHR's daily muster, fetched when somebody presses *Fetch from greytHR*. If greytHR cannot be reached, the attendance already in `employeeSwipes` is used and the screen says so. Labour, and any employee set to *Marked here*, are marked by hand in the pack's Attendance tab and kept on the pack (`marks`); days can be pasted from Excel. Only the days that change are sent, so two people can mark the same month.
- **Pay:** greytHR's salary statement for the month, printed as paid. Where there is no payslip, or the deployment says so, the PO's rules work it out from attendance. Daily-wage people use the rules unless their deployment says otherwise. A daily wage is the person's own when one is typed, else the PO's minimum wage for their skill; one below the minimum is pointed out.
- **People:** `employees` and `employeeSensitive`. Anything typed here is kept in `compliancePeople` and printed instead. Nothing is written back to greytHR or its mirror.
- The older salary sync (`sync-salary-flow.ts`) is not used.

Each pack keeps its own copy of what was fetched. A submitted pack also keeps a frozen copy of everything it was made from, so later changes cannot reach it. Reopening needs its own permission and a reason, and is recorded.

## Rules worth knowing

- greytHR does not say which PO somebody worked on. The deployment dates decide, and a payslip is shared between POs by paid days. While the other PO has unmarked days, the share is not final, so the month cannot be submitted.
- A labourer moved to another PO brings their terms along, and is one person: a day marked on both POs is pointed out.
- Removing a labourer from the only PO they are on deletes their details too. Once they are in a submitted pack they can only be given a last day.
- A half day present and half absent prints `HD` and counts as half a payable day. Other mixes print both codes, such as `P/L`.
- Overtime, fines and damages change pay only when the rules work it out. If a payslip does not show them, the pack points it out.
- A month uses the minimum wages in force on its first day.
- A file asks to be generated again only when a figure it prints has changed.
- Submitting needs every required register generated from today's figures. Other open problems can be accepted, and the history lists them.
- Only a PF or ESIC challan is ever sent to Claude for reading, and Settings can switch that off.

## Permissions

`HR & Recruitment › Labour Compliance`: View (shows wages), Edit, Generate, Download Registers, Submit, Reopen, Manage Setup, View Aadhaar. The registers print Aadhaar numbers in full, so **Download Registers** exposes them too.

## Before real data goes in

1. Publish the new names in `firestore.rules` (`serverOnly()`) and the `compliance/` block in `storage.rules`. Until then any signed-in user could read these records. Merge them into the live rules; never publish the repo file whole.
2. Deploy.
3. Grant the permissions to HR and administrators.
4. In Employee › Sync, turn on Addresses, Statutory, Identity, and Bank, PF & ESI.
5. Add TPSODL, the two POs, their minimum wages and their people.
6. Fetch one month and place any greytHR pay item the pack reports, in HR Settings › Labour compliance.

## Not confirmed yet

- The shape of greytHR's salary statement has not been seen for this tenant. The reader copes with pages counted from 0 or 1, and reports items it cannot place.
- Challan reading has not been tried on a real challan.
