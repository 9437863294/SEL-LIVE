# Project Management readiness notes

Last brought up to date on 24 December 2026.

## What the module covers

The commercial and physical flow from BOQ through drawings, survey, requirement planning, indent,
RFQ, purchase order, manufacturing clearance, inspection, MDCC, dispatch instruction, GRN, MVAC and
JMC to billing release, with Project Controls (risks, issues, non-conformances, safety events and
milestones), an approved baseline and earned value beside it. Civil and Erection use accountable
work packages with owners, planned and actual dates, priority, progress, blockers, next actions,
audit logging and optimistic concurrency checks.

The landing page reads every register of the open project and shows:

- BOQ value and survey coverage;
- open indents and RFQs, live PO commitment, and overdue POs;
- committed value against the BOQ budget, with an exception when PO value crosses it;
- schedule position against the project's planned completion date;
- drawing approval and overdue engineering deliverables;
- unique BOQ lines at every supply gate, and supply progress as value accepted over value on order;
- stalled gates: records waiting longer than the stall threshold, grouped by who they sit with;
- a quantity roll-up that runs `reconcileBoqQuantities` over every BOQ line; and
- exceptions such as late requirements, failed inspections, blocking punch items, GRN
  discrepancies, held MVACs, and signed MVACs not released to billing.

The stall threshold, variation tolerance, survey plausibility limit and procurement lead time are
set in Settings › General (`projectManagementSettings/general`).

## One theme

`PmThemeProvider` (`src/components/project-management/pm-theme.tsx`) wraps every Project Management
page. It draws each `PageHeader` on the module's band and marks the page with `data-pm-theme`; CSS
that belongs to this module only sits under that marker in `src/styles/module-shell.css`.

Daily Progress (`/dpr`) and Erection (`/erection`, Tower Progress included) keep their own look.
They are listed in `UNTHEMED_ROOTS` in the same file; taking a path out of that list themes it.

Item and BOQ descriptions are held to two or three lines with the whole text on hover, or on a tap
on a phone: `ClampedText` in `src/components/shared/clamped-text.tsx`. Print sheets show them whole.

There is no module-wide sidebar. Indent, RFQ, Purchase Orders, Manufacturing Clearance, Inspections,
Survey, MDCC, Dispatch Instruction, GRN, BOQ, Project Controls, MDL, JMC and MVAC each have their
own. Supply, Civil and Erection have no sidebar and no side column.

## Settings

One Settings entry on the landing page; a sub-module's own settings are on its own Settings page.

- **Checks** (`projectManagementSettings/checks`, `src/lib/project-management-checks.ts`). Each is
  Off, Warn or Stop, for every project at once:

  | Check | Standard |
  |---|---|
  | A drawing is submitted before it is approved | Warn |
  | A drawing is approved by somebody other than its assignee | Off |
  | An indent is approved before its RFQ | Warn |
  | A drawing is approved before manufacturing clearance | Warn |
  | Open inspection points are closed before an MDCC | Warn |

  A new gate in Project Management is added here, not as a hard stop in code.
- **Field Control** (`projectManagementSettings/fieldControl`): show, hide, rename or make
  compulsory the fields of each form. Fields a record cannot exist without are locked.
- **Approval workflows** (`workflows/*`): one editor for indents, RFQ awards, PO issue, survey, JMC,
  MVAC, manufacturing clearance and inspection results. Clearance and inspection results are decided
  on the register until their page is switched to "Decided through the approval stages"
  (`decidedThrough`).
- **Access**: a person's Project Management rights, per project.

## Approvals

`getAssigneeForStep` in `src/lib/workflow-utils.ts` picks the people of a stage. A stage nobody is
set for leaves its records waiting; the editor warns about it. Somebody with Edit Settings of the
sub-module can then give a waiting record to named people with a reason
(`src/lib/project-management-request-assign.ts` for requests, `src/lib/workflow-assign.ts` for
records that carry their own stage). "Assign" is offered only while nobody can act.

Indents, surveys, JMCs and MVACs hold their stage on the record. The other four keep a request each:
`rfqAwardApprovals`, `poIssueApprovals`, `mcClearanceApprovals` and `inspectionResultApprovals`
under `projects/{id}/`.

## Quantity rules

- A variation names the quantity needed **in all**, not the extra. A survey above the BOQ has
  already counted its excess, so the two are not added (`src/lib/project-management-variations.ts`).
  Erection's work packages page still adds both; it was left as it was with the rest of Erection.
- Supply balances are kept per purchase order line under `{poId}__{poLineId}`. The first save at a
  supply gate brings every outdated balance of that gate in the project up to date. "Check balances"
  on MDCC, DI, GRN and MVAC lists differences first and writes only on "Correct"; "Rebuild balances"
  on clearance and inspections writes at once.
- An RFQ line on a purchase order never exceeds what was awarded; a cancelled order gives its
  quantity back.
- Rejected and cancelled JMCs do not use up the balance here. Billing Recon's JMC entry page still
  counts them.
- `purchaseOrders.totalAmount` is the basic value everywhere. Discount, freight, insurance and GST
  are separate fields and make up the total payable on the order and its prints.

## Earned value

A month can be saved while it runs and until the 10th of the next. Saved months count verified work
only, unless the setting says otherwise. The estimate at completion is statistical; it is not a
forecast anybody has entered.

## Rights

Project Management permissions are strict and per project: a screen answers only to its own
permission, and a new action belongs to nobody until it is ticked. **Tick these before the screens
can be used:**

| Resource | Actions |
|---|---|
| `Project Management.Project Controls` | View, Add, Edit, Close, Delete, Export, View Settings, Edit Settings |
| `Project Management.Baselines` | View, Create, Approve, Delete |
| `Project Management.EVM` | View, Record Cost |

Some existing rights reach further than before: Indent › Delete cancels an indent, RFQ › Award or
Delete closes an RFQ, Purchase Orders › Edit changes a draft or sent-back order, MDL › Edit reassigns
drawings and records transmittals, and each sub-module's Edit Settings assigns a stuck approval.

## Data ownership

Projects remain in `projectManagementProjects`. Operational data remains under the linked project at
`projects/{globalProjectId}/...`. Civil and Erection work packages are stored in
`projects/{globalProjectId}/scopeWorkPackages`, distinguished by their `scope` field.

Collections added in December 2026, all under `projects/{globalProjectId}/`: `controlRecords`,
`projectBaselines`, `projectControlSettings`, `projectActualCosts`, `projectEvmSnapshots`,
`drawingTransmittals`, `mcClearanceApprovals`, `inspectionResultApprovals`.

Every field added to an existing record is optional; older records read as before.

## Civil join (Billing Recon / Subcontractors Management)

The civil commercial chain is owned by Billing Recon and Subcontractors Management and READ by
Project Management, never written (`src/lib/civil-execution.ts` is the single join point):

- `projects/{id}/workOrders`: subcontract commitment; items join by `boqItemId`.
- `projects/{id}/jmcEntries` / `mvacEntries`: joint measurement (executed/certified); items join
  ONLY by the composite key (`scope1` lowercased, `scope2` lowercased, `boqSlNo` trimmed), because
  they carry no `boqItemId`. Both modules write the same collections, and both read the identical
  `projects/{id}/boqItems` documents, so rows correspond 1:1 by doc id.
- `projects/{id}/bills`: subcontractor bills; items join by `boqItemId`. Retention bills are
  excluded from quantity aggregation (they re-claim already-billed value).

The join feeds the civil lane in the BOQ item timeline, the civil quantity ladder, the subcontract
and measurement coverage table on the Civil and Erection workspaces, and the civil block, commitment
and stall ageing on the landing page. Cancelled work orders are left out everywhere.

## JMC screens hosted in Project Management

The JMC screens exist under `/project-management/jmc/**`. Billing Recon's originals at
`/billing-recon/[project]/jmc/**` and the Subcontractors copy of the entry screen stay live. All of
them read and write the same `projects/{id}/jmcEntries` documents, the same
`billingReconSerialConfigs` counter and the same `workflows/jmc-workflow` document, so editing that
workflow from any project changes it for every project.

The Project Management copies are routed by `?project={mappingId}` and answer to
`Project Management.JMC`. Somebody authorised only under `Billing Recon.JMC` sees Access Denied on
them. A finished JMC can have its certified quantities entered or corrected from the log, with a
reason, by the people of a stage that offers "Update Certified Qty".

## Known limits

- An RFQ can still be raised in the second or so while its indent is being cancelled.
- A dispatch against an expired MDCC is flagged, not refused.
- Transmittals can be taken back but not deleted, and are not e-mailed.
- Taking lines off a draft order does not reduce its discount, which stays the amount that was
  entered or awarded.
- Prints show GST as one figure: no CGST/SGST/IGST split and no rounding to the rupee.
- Surveys sent back before 24 December 2026 stay on the old approver's work dashboard until the
  surveyor corrects them.
- `STALL_RULES` in `src/lib/project-management-dashboard.ts` has no rule yet for clearance and
  inspection results waiting for approval.
- The stand-alone Master Drawing List still has faults in its Gantt chart, work plan calendar and
  S-curve that were fixed here.
- Overdue reminders are not sent for any Project Management workflow: they are not in the list in
  `src/app/api/workflow/check-escalations/route.ts`.

## Production gates outside the UI

These are not met by the screens alone:

1. **Firestore rules.** Every right above is enforced in the browser only. The repository's
   `firestore.rules` leaves `projects/**` and `projectManagement*` open to every signed-in user
   through its transitional catch-all, and the published rules have not been compared with it. Rules
   for this module have to allow, besides the obvious: a surveyor updating a survey they are not an
   approver of; Edit Settings holders updating waiting records; Indent › Delete holders updating
   indents; RFQ › Award and Delete holders updating RFQs and `rfqAwardApprovals`; award approvers
   reading the RFQ; and MDL › View and Edit holders reading and writing `drawingTransmittals`.
2. **Storage rules.** `storage.rules` lets any signed-in user overwrite files under
   `project-management/**`, and Project Controls attachments are readable by every signed-in user.
3. **Backups.** Configure Firestore backups or point-in-time recovery, retention, alerting and
   restore drills for the production project.
4. **Very large projects.** The landing page reads the open project's registers directly. Move the
   figures to maintained totals or a scheduled job if that becomes slow.
5. **Type and lint findings elsewhere.** The rest of the repository still has findings of its own, so
   the scoped checks below are the ones suitable for blocking a merge.

## Checks

- `npm run test:project-management` runs every `tests/project-management-*` and
  `tests/project-control-*` file; a new test needs no entry in `package.json`.
- `tsconfig.project-management.json` type-checks the module on its own.
