# SEL Live — HR Recruitment & Onboarding Module: Technical and Functional Audit

| | |
|---|---|
| **Application** | SEL Live: Next.js 16.4.6 (App Router, Turbopack), React, TypeScript, Tailwind, Firebase (Firestore, Storage, Auth), hosted on Firebase App Hosting at `seltech.store` |
| **Module** | HR & Recruitment: manpower planning → requirement → approval → sourcing → pipeline → interviews → selection/CTC → offer → documents → joining → employee record |
| **Code baseline** | Branch `main`, commit `e75c8842` (2026-12-19), clean working tree |
| **Audit date** | 2026-12-19 |
| **Method** | Static reading of the repository by ten parallel reviewers, each covering one area. The audit lead re-checked the high-severity findings against the code and ran the offline test suites (Appendix A). No code, configuration, database or email was changed or sent. No production system was called. |
| **Audience** | Software architects or AI agents with no access to the repository |

### How to read this report

- **Evidence labels.**
  - **Confirmed (code)** means the behaviour was read in the source and is cited as `path:line`.
  - **Inferred** means it follows from the code but was not traced end to end.
  - **Not verified at runtime** means it depends on production data, production rules, environment variables or external services that could not be exercised safely.
- **Status labels** follow the audit brief. §4.1 gives the strict rule used: FULLY IMPLEMENTED needs code *and* passing relevant tests. §4.2 (the matrix) governs where a chapter's own label differs.
- **Citations.**
  - Paths are relative to the repository root.
  - "service" means `src/lib/hr-requirement-service.ts`, the 5,133-line `'use client'` module that performs almost every HR state change.
  - "policy" means `src/lib/hr-policy.ts`, which holds the pure business rules.
  - "rules" means the repository copy of `firestore.rules`.
- **Production Firestore rules are not in the repository.** The repo copy is known to be partial: publishing it whole once locked users out. Several recent HR rule edits are also unpublished. Every statement about rules therefore describes the repo file only, and production may be stricter or looser.
- **Specification vs implementation.** `docs/hr-requirement-management.md` (824 lines, last changed 2026-09-23) is the module's *specification*. The code cites its section numbers, for example "spec section 30". This audit treats it as statement of intent, never as evidence of implementation.
- **Recent work.** The HR module was heavily extended between 2026-12-15 and 2026-12-19. That work includes approvals and field control, letters, the document portal, the Office Hub interview link, redesigned emails, and the central audit integration. All of it is committed and pushed. Whether the latest commits are deployed to `seltech.store` was not verified.

### Report structure

1. Executive summary
2. Complete module architecture
3. Existing page and route inventory
4. Feature-by-feature implementation matrix, with detailed feature cards:
   - 4A: planning, requirements, dashboard and reports
   - 4B: offers, letters and documents
5. Current recruitment workflow:
   - 5A: end-to-end flow and stage table
   - 5B: candidates, pipeline and selection, with the pipeline analysis
6. Database schema and entity relationships
7. Approval workflow analysis
8. Integration analysis:
   - 8A: interviews and Office Hub
   - 8B: email, Google, storage and notification plumbing
   - 8C: joining, employee master and greytHR
9. HR settings analysis
10. Security and permission analysis, including soft delete/restore and audit history
11. Automation and notification inventory
12. Missing or incomplete features
13. Bugs and inconsistencies
14. Dependencies and technical limitations
15. Implementation status summary

Appendix A: verification performed. Appendix B: what could not be verified.

---

## 1. Executive summary

### 1.1 What exists

The HR Recruitment & Onboarding module is large. Every stage from manpower demand to the creation of an employee record is implemented in code.

| Measure | Value |
|---|---|
| Protected pages | 27, under `/hr/**` |
| Public candidate portals (token based, no login) | 2: `/offer/[token]` and `/documents/[token]` |
| HR API routes | 14, under `src/app/api/hr/**` |
| React components | 52 files (~27,900 lines) in `src/components/hr` |
| Libraries | 29 files (~15,000 lines): `src/lib/hr-*.ts`, `src/lib/hr-fields/*` |
| Firestore collections | 23 own collections (`HR_COLLECTIONS`, `src/lib/hr-requirement.ts:88-118`), plus `employees`, `users`, `userLogs`, `userNotifications`, Office Hub meetings and Storage prefix `hr-resumes/**` |
| Permission catalogue | 21 resources and 133 actions (`src/lib/permissions.ts:333-404`) |
| Automated tests | 197 HR tests (policy, renderers, server libraries with a fake Firestore), all passing on 2026-12-19. No test covers the browser service, the screens, the API route handlers or an end-to-end flow. |

The flow works in code from end to end:

- **Requirement.** Requirement wizard with configurable form fields, then a rule-based multi-stage approval with an inbox and an append-only trail, then recruiter assignment.
- **Sourcing.** Candidate database with duplicate detection and secure resume storage, plus a talent pool with matching.
- **Pipeline.** A 12-stage Kanban pipeline with 7 exit stages.
- **Interviews.** Scheduled at office, remote or hybrid, with per-person seating. Each interview can automatically create an Office Hub meeting with a Google Meet link, a designed candidate email, and panel reminders.
- **Feedback.** Panel feedback on a 7-criterion scorecard.
- **Selection and CTC.** Selection with a CTC band check. Compensation approval or, when switched off, manual CTC entry.
- **Offer.** Offer approval, then an offer letter from an editable template with financial-year numbering. A PDF is attached to a designed email. The candidate accepts or declines on a public page.
- **Documents.** The document checklist is seeded automatically and uploaded through a public candidate portal, with HR verification.
- **Joining.** Joining confirmation creates an `employees` record and an employee code.
- **Onboarding.** A manual onboarding checklist, plus an appointment letter with an email and PDF.
- **Cross-cutting.** Nearly everything is configurable in HR Settings (14 tabs). Deletions are soft, with a restore screen. Since 2026-12-19, every HR action also reaches the central audit trail (`userLogs`).

### 1.2 Architectural characteristic that drives most findings

Almost all business logic runs **in the user's browser**. The client Firestore SDK in `src/lib/hr-requirement-service.ts` (`'use client'`) performs every requirement, pipeline, interview, selection, offer and joining transition. Server code (Firebase Admin SDK) is used only for:

- emails, letter PDFs, the two public portals, document and resume storage;
- the nightly SLA job.

So the **only real enforcement boundary is Firestore security rules**. The repository rules give each HR collection its own block (no hard deletes, approver fields protected in places). But they do **not** enforce:

- workflow transitions;
- stage order in approvals;
- the rule that offered CTC must not exceed approved CTC;
- read restrictions on salary data.

Validation, approval gating and salary masking are therefore browser behaviour that a user could bypass with direct SDK writes, if production rules match the repo. Multi-document operations are not transactional (61 sequential `updateDoc` calls), and the double-submit guard protects one browser tab only.

### 1.3 Direct answers to key questions

| Question | Answer |
|---|---|
| Can a candidate who joins be created automatically in greytHR? | **No (NOT IMPLEMENTED).** The greytHR client only reads. Its only POSTs are the OAuth token call and a read-only lookup (`src/lib/greythr-client.ts:148,203,442-450`). `confirmJoining` writes only to Firestore. Nothing links an HR joiner to a greytHR employee, and a later greytHR sync creates a second `employees` document for the same person (`src/lib/greythr-sync-service.ts:595,725-755`). |
| Is there a joining approval? | **No.** Confirming a joining needs only `Joining › Confirm Joining` plus an optional documents check (§7.6). |
| Is salary negotiation implemented? | **No.** The only path is a proposal followed by an approval or a manual CTC entry (§5B F13). |
| Do internal HR document management and the candidate portal share configuration? | **Yes.** Both read the same checklist settings and the same `preJoining` rows. Exceptions: empty-checklist handling differs by path, and "Add standard checklist" ignores employment type (§4B.4b, §13 M34, L19). |
| Do the HR settings actually control behaviour? | **Mostly.** Form fields (31 of 32 forms), approval switches and chains, CTC rules, letters, emails, documents and the Office Hub interview options are enforced. Approval turnaround hours, interview rounds, feedback reminders, target closure days, auto-expiry, two notification switches, the referral reward and ten `Settings › Manage …` permissions are stored but unused (§9). |
| Does HR write to the central audit log? | **Yes, since `e75c8842`** (2026-12-19), both browser and server paths. Earlier history is only in `hrActivities` and was not backfilled. Raw values, including CTC and date of birth, are stored in `userLogs`, which any signed-in user can read under the repo rules; masking happens only on display (§10). |

### 1.4 Highest-risk findings

**Security** (repo rules; production may differ). Detail in §10:

1. **Approval and pay controls can be bypassed with direct Firestore writes.** All re-checked in the source during this audit:
   - a requirement writer can set any non-pending status, for example DRAFT → OPEN (`firestore.rules:1222-1228`);
   - an `Offers › Add` holder can create an offer already `APPROVED` (`:1431-1433`);
   - Selection editors can write `approvedCtc` and the compensation status (`:1386-1391`);
   - any of about 18 HR actions allows writing any application stage, `JOINED` included (`:1150-1155, 1306`).
2. **Every holder of HR `View Module` can read all candidate pay, personal data, feedback and offers**, including the offer portal token. That includes interviewers and referrers, who need the module to use My Interviews and Referrals. Salary hiding is UI-only.
3. **The `employees` collection has no rule of its own.** The catch-all lets any signed-in user read and write it (`firestore.rules:3835-3839`). Confirm Joining copies PAN, bank account, IFSC, UAN, address, date of birth and CTC into it (`service:4427-4466`), bypassing the server-only `employeeSensitive` collection that greytHR sync uses. Re-checked in the source.
4. **`userLogs` is readable by any signed-in user** (`firestore.rules:3816-3818`), and HR audit entries hold raw pay and date-of-birth values.
5. **The `syncSalary` server action** (`src/ai/actions.ts:51-53`, greytHR salary sync) has no server-side authentication. It uses the Admin SDK, writes `employees` and returns every employee's salary lines. Re-checked in the source. `syncGreytHRCategories` and `getAllEmployeePositions` are also unauthenticated.
6. **Cron routes run for anyone when `CRON_SECRET` is unset** (`src/app/api/hr/sla/route.ts:55-58`). The repo's scheduler script states the secret "is currently set nowhere" (`scripts/setup-cloud-scheduler.sh:20-30`).

**Functional.** Detail in §13:

1. **Cancelling a requirement reclassifies people who have already joined.** A full cancellation moves every application in `PIPELINE_STAGES` to Talent Pool or Rejected, and that set includes `OFFERED`, `OFFER_ACCEPTED`, `PRE_JOINING` and `JOINED`. Live offers and joinings are left untouched (`service:1662-1680`, `policy:451-454`). Re-checked in the source.
2. **The Project Head approval stage is probably unassignable.** It is fed from `project.siteInCharge`, which is a display-name string, not a user id (`src/components/hr/requirement-form.tsx:587`, `src/lib/types.ts:140`). Requirements routed to that stage (the default "within sanctioned plan" rule) can stall; how often depends on production data.
3. **Compensation approval is silently skipped** when a requirement carries a stored band maximum of 0 (`??` does not fall back to the grade master). It is also skipped whenever no band is configured, which is the shipped default (`service:689-690, 2954-2956`; `policy:1062-1080`). Re-checked in the source.
4. **Rejected requirements cannot be edited**, only resubmitted unchanged (`policy:421-423`, `service:759`).
5. **Race conditions.** Offer acceptance and joining confirmation check status outside their transactions, so duplicate joining records, employees and employee codes are possible. Employee codes are never checked for uniqueness.
6. **Portal acceptance leaves HR in the dark.** Accept or decline through the portal notifies nobody and does not refresh requirement counters. The portal also treats an offer as expired from the first minute of its `validUntil` date, while the nightly job expires it about a day late (`policy:26-27, 2335-2357`; `sla/route.ts:62,211`).
7. **Downstream data drift.** Joined candidates can be dragged back out of `JOINED` on the board. HR-created employees cannot be edited or deleted on the Manage Employee page. The nightly job rewrites document readiness with legacy logic that counts deleted rows.

### 1.5 Implementation status at a glance

Across the 117 features and sub-features in §4.2:

| Status | Count |
|---|---|
| FULLY IMPLEMENTED | 26 |
| PARTIALLY IMPLEMENTED | 51 |
| NOT VERIFIED (code complete, no tests) | 11 |
| NOT VERIFIED (external dependency) | 5 |
| NOT IMPLEMENTED | 13 |
| BROKEN | 3 |
| FRONTEND ONLY | 3 |
| BACKEND ONLY | 3 |
| CONFIGURATION ONLY | 2 |

The strongest areas:

- letters and PDFs;
- the candidate document portal and verification;
- form-field configuration;
- soft delete and restore;
- CTC and band arithmetic;
- interview scheduling with Office Hub.

The weakest:

- server-side enforcement and data protection;
- approval completeness (TAT, escalation, reject/send-back for compensation and offers, joining approval);
- integration with greytHR and login creation;
- interview no-show and feedback reminders;
- referral and agency processing;
- candidate profile editing;
- test coverage of the stateful flows.

### 1.6 What could not be verified

The audit could not verify:

- production Firestore/Storage rules and indexes;
- whether `CRON_SECRET` and the Cloud Scheduler jobs (`hr-sla`, Office Hub cron) exist;
- SMTP delivery;
- Google OAuth configuration for Meet;
- whether Next.js `after()` work completes on App Hosting;
- real data (for example whether `siteInCharge` holds names, and whether the role names the default approval matrix expects exist);
- whether the latest commits are deployed.

The Firestore rules test suite (`tests/firestore-rules/stage2-hr.test.mjs`) needs the emulator and was not run. See Appendix B.

---

## 2. Complete module architecture

Scope: the HR Recruitment & Onboarding module of SEL Live as it exists at HEAD `e75c8842` (2026-12-19). Stack: Next.js 16.4.6 App Router (Turbopack), React 19, TypeScript, Tailwind 3, Firebase (browser Firestore SDK in client code, Firebase Admin SDK in API routes). All paths are repo-relative. Evidence labels: **Confirmed (code)** = read in source; **Inferred** = follows from code but not traced end to end; **Not verified at runtime** = nothing was executed (no server, no emulator, no tests were run for this section).

### 2.1 Size and shape

| Layer | Location | Count | Lines |
|---|---|---|---|
| Protected pages | `src/app/(protected)/hr/**/page.tsx` + `layout.tsx` | 27 pages + 1 layout | ~110 (every page is a 2–24 line wrapper) |
| Public pages | `src/app/(public)/offer/[token]/page.tsx`, `src/app/(public)/documents/[token]/page.tsx` | 2 | 407 + 14 |
| API routes | `src/app/api/hr/**/route.ts` | 14 | 2,326 |
| Components | `src/components/hr/*` | 52 files (51 `.tsx` + `use-hr-config.ts`) | 28,131 |
| Libraries | `src/lib/hr-*.ts` (21) + `src/lib/hr-fields/*` (13) + `src/lib/email-inline-images.ts` | 35 | 15,201 |
| Tests | `tests/hr-*.test.mjs` (13) + `tests/email-inline-images.test.mjs`; rules suite `tests/firestore-rules/stage2-hr.test.mjs` | 15 | 2,683 + 424 |

**Confirmed (code)**: every page file only imports and renders one component from `src/components/hr/` (e.g. `src/app/(protected)/hr/agencies/page.tsx:1-2`). All business screens are client components (`'use client'`); there are no server components, server actions or `fetch` caching in the module's pages.

### 2.2 Layers and responsibilities

```mermaid
flowchart TB
  subgraph Browser["Browser (signed-in SEL user)"]
    P["Pages src/app/(protected)/hr/** (thin wrappers)"]
    L["HrLayoutShell module-layout-shell.tsx: sidebar + page gate (useAuthorization)"]
    C["Screens src/components/hr/* (dashboard, register, workspace, pipeline, offers, joining, settings ...)"]
    K["UI kit: hr-ui, hr-hero, hr-dialog-kit, hr-form-kit, hr-page-bar, hr-fields"]
    H["Hooks use-hr-config.ts: useHrConfig, useHrCollection, useHrPermissions, useEmployees"]
    S["Client service hr-requirement-service.ts ('use client', ~70 write functions, guardInFlight)"]
    POL["Pure rules: hr-policy.ts / hr-requirement.ts / hr-field-control.ts + hr-fields/* / hr-delete.ts / hr-audit.ts / hr-offer-letter.ts / hr-document-portal.ts"]
    CL["API clients: hr-document-portal-client.ts, hr-offer-email-client.ts, resume-file.tsx"]
    OHC["Office Hub client service office-hub-service.ts (dynamic import from hr-interview-meeting.ts)"]
    NOTC["notifications.ts dispatchNotification (writes userNotifications)"]
    LOGC["activity-logger.ts logUserActivity (writes userLogs)"]
  end
  subgraph Public["Browser (candidate, no login)"]
    OP["/offer/[token]"]
    DP["/documents/[token]"]
  end
  subgraph Server["Next.js route handlers (Admin SDK)"]
    A1["/api/hr/offer (token)"]
    A2["/api/hr/documents/portal, /upload, /files (token or bearer)"]
    A3["/api/hr/offer/email, /appointment/email, /documents/* , /resumes* (bearer + requireAccess)"]
    A4["/api/hr/sla (CRON_SECRET if set)"]
    SL["Server libs: hr-document-portal-server, hr-offer-server, hr-offer-letter-pdf (pdf-lib), hr-activity-server, hr-interview-email-server, email-inline-images, mail.ts (nodemailer)"]
    OHS["/api/office-hub/meetings/email-invitations, /api/office-hub/google/event"]
    PUSH["/api/notifications/push, /api/application-update-status/events"]
  end
  FS[("Firestore (default DB): hr* collections, candidates, offers, preJoining, joiningRecords, employees, users, userNotifications, userLogs, officeHubMeetings")]
  ST[("Firebase Storage: hr-resumes/{org}/{id}, hr-resumes/documents/{org}/{candidate}/{file}")]
  SMTP[["SMTP mailbox"]]
  GG[["Google Calendar / Meet"]]
  CS[["Cloud Scheduler job hr-sla 01:00 IST"]]

  P --> L --> C
  C --> K
  C --> H --> FS
  C --> S --> FS
  S --> POL
  C --> POL
  S --> OHC --> FS
  OHC --> OHS --> GG
  OHS --> SMTP
  S --> NOTC --> FS
  NOTC --> PUSH
  S --> LOGC --> FS
  C --> CL --> A2 & A3
  S -- "fetch /api/hr/documents/adopt" --> A3
  OP --> A1
  DP --> A2
  A1 & A2 & A3 & A4 --> SL
  SL --> FS
  SL --> ST
  SL --> SMTP
  CS --> A4
```

| Layer | Responsibility | Evidence |
|---|---|---|
| Pages | Route → one component; `useParams`/`useSearchParams` only | e.g. `src/app/(protected)/hr/offers/page.tsx:13-23` (Suspense around `useSearchParams`, `?proposal=` hands a selection proposal to the create-offer dialog) |
| Layout shell | Sidebar groups, phone bottom bar, module gate (`View Module`) and per-page gate | `src/components/hr/module-layout-shell.tsx:64-89` (nav), `:151-160` (gate), `:185-190` → `ModuleShell` renders `ModuleAccessDenied`/`PageAccessDenied` (`src/components/shared/module-shell.tsx:359,362`) |
| Screens | Read via hooks, filter/aggregate in memory, call service functions, render | 23 screen components (see §3a) |
| Client service | All browser writes: numbering, state transitions, cascades, activity log, notifications, Office Hub hand-off | `src/lib/hr-requirement-service.ts:1` (`'use client'`), design note `:120-133` |
| Pure policy | SLA maths, approval-chain resolution, CTC band checks, duplicate detection, stage-move rules, closure, funnel/cost analytics; dependency-free so it runs in browser, cron and tests | `src/lib/hr-policy.ts:1-12` |
| Model & constants | Interfaces for every record, `HR_COLLECTIONS`, defaults (`DEFAULT_HR_SETTINGS`, checklist, approval rules, masters); re-exports `hr-policy` | `src/lib/hr-requirement.ts:52-86` (design notes), `:88-118` (collections), `:1533` (defaults) |
| Field control | Per-form, per-field visible/required/label/help overrides stored in `hrSettings.fields` | `src/lib/hr-field-control.ts:1-16`, registry `src/lib/hr-fields/index.ts:19-32` (32 forms) |
| Server libs + API routes | Everything a browser must not do: public token portals, file bytes in Storage, SMTP email, PDF rendering, the daily cron | §3c |

### 2.3 Which writes happen where, and why

**Confirmed (code)** — the module is "browser-first": the client service writes Firestore directly under the signed-in user's security rules (`src/lib/hr-requirement-service.ts:130-133`, "Uses the Firestore *client* SDK … so these functions run under the signed-in user's security rules"). Writes go through `src/lib/firestore-safe-writes` wrappers that strip `undefined` (`:14-20`).

| Operation family | Writer | Atomicity | Evidence |
|---|---|---|---|
| Settings save (`saveHrSettings`) | Browser `setDoc(..., {mergeFields})` | single doc | `hr-requirement-service.ts:289-310` |
| Document numbers (requirement, candidate, application, interview, proposal, offer, joining, referral, letter refs) | Browser transaction on `hrCounters/{org}__{kind}__{FY}` | transaction | `reserveHrNumber`/`commitHrNumber` `:347-375`, `allocateHrNumber` `:385-388` |
| Requirements, approvals, candidates, pipeline, interviews, feedback, selection, compensation, offers (create/approve/send/record response/withdraw), pre-joining verify/waive, joining confirm/postpone/not-joined, referrals, costs, manpower plans, soft delete/restore | Browser | mostly sequential `updateDoc`/`addDoc` (61 `await updateDoc`, 13 `addDoc/setDoc`); 7 `runTransaction`, 4 `writeBatch` in the file | counts from `hr-requirement-service.ts`; guarded exports `:5092-5133` |
| Employee master record on joining (`confirmJoining`) | Browser transaction writes `employees/{autoId}`, joining → JOINED, requirement `joinedCount+1`, employee code counter | transaction (joining status checked *outside* it) | `:4378-4466` |
| Agency create/edit | Browser, **directly from the component** with raw `firebase/firestore` (bypasses the service, `guardInFlight` and safe-writes) | single doc | `src/components/hr/agencies.tsx:5,347,360` |
| Candidate accepting/declining an offer | Server `/api/hr/offer` (Admin SDK) — public page has no Firestore access | transaction for counter + joining + offer (offer status checked *outside* it) | `src/app/api/hr/offer/route.ts:30-41,213-267` |
| Candidate document portal (open, upload, remove, submit) | Server `/api/hr/documents/*` | upload: Storage write then one transaction | `src/app/api/hr/documents/upload/route.ts` (transaction at L194) |
| HR-side document list (add/update/remove rows, link create/regenerate/close/reopen, email link, adopt pre-offer rows) | Server | per call | `/api/hr/documents/items`, `/link`, `/email`, `/adopt` |
| Resume bytes | Server `/api/hr/resumes` → Storage `hr-resumes/{org}/{id}`; the candidate doc then stores `resumeFileId` from the browser | — | `src/app/api/hr/resumes/route.ts:56-67`; Storage closed to clients `storage.rules:133-135` |
| Offer/appointment email (with PDF) | Server (SMTP creds server-only) | — | `/api/hr/offer/email`, `/api/hr/appointment/email` |
| SLA state, escalations, offer expiry, joining reminders | Server cron `/api/hr/sla` | none (sequential) | `src/app/api/hr/sla/route.ts` |
| HR activity trail `hrActivities` + audit `userLogs` | Browser `logHrActivity` (awaited HR entry, fire-and-forget audit) / server `recordHrActivity` | — | `hr-requirement-service.ts:429-460`; `src/lib/hr-activity-server.ts:20-54` |

Why server-side for those paths (stated in code): (1) a public page cannot be given Firestore rules keyed by token without exposing every offer (`src/app/api/hr/offer/route.ts:33-37`); (2) `preJoining.offerId/joiningRecordId` are immutable for browsers under the rules, so linking pre-offer rows needs the Admin SDK (`src/app/api/hr/documents/adopt/route.ts:21-24`, `firestore.rules:1448-1459` `hrKeeps([...'joiningRecordId','offerId'...])`); (3) Storage prefixes `hr-resumes/**` are closed to browsers (`storage.rules:126-135,174`); (4) SMTP credentials and pdf-lib run server-only; (5) the cron has no user session (`src/app/api/hr/sla/route.ts:28-30`).

Implication (**Inferred**): since nearly all state transitions are browser code, every control rule in `hr-requirement-service.ts` (status gates, CTC band, required fields, approver identity) is advisory unless also expressed in `firestore.rules`. The repo rules re-express many of them (status, named approvers, field allow-lists at `firestore.rules:1051-1500`) but not field-control "required" settings or CTC bands.

### 2.4 Organisation scoping

- **Confirmed (code)**: every HR record carries `organizationId`. The browser derives it as `user.organizationId || 'default'` (`src/components/hr/use-hr-config.ts:53-55`), matching the server's `String(userData.organizationId || 'default')` (`src/lib/access-control-server.ts`, `accessContextForUserSnapshot`).
- Reads are scoped by query (`where('organizationId','==',org)` in `useHrCollection`, `use-hr-config.ts:235-236`; `docsFor`, `hr-requirement-service.ts:519-522`), not by rules: **`firestore.rules:1070-1071`** "Organisation is not checked: `userPermissions` does not carry it." Several service reads have no org filter at all (rules test "the service reads without an organisation filter", `tests/firestore-rules/stage2-hr.test.mjs:124-145`).
- API routes compare org only when both sides are non-empty: `if (offer.organizationId && context.organizationId && offer.organizationId !== context.organizationId)` (`src/app/api/hr/offer/email/route.ts:64`; same pattern in every bearer route). A record with an empty `organizationId` passes for any caller.
- Global singletons: company profile is one document `settings/companyProfile` (`src/lib/company-profile-server.ts:16`); greytHR mirror `employees` is unscoped; `useHrConfig` reads whole `users`, `departments`, `projects` (`use-hr-config.ts:100-106`). **Inferred**: the module is effectively single-organisation; `organizationId` is a partition key, not an isolation boundary.

### 2.5 State and data-loading pattern

| Hook | What it does | Evidence | Consequence |
|---|---|---|---|
| `useHrConfig()` | Loads HR settings (`loadHrSettings`, deep-merged over defaults), all `departments`, `projects`, `users` (whole collections, `getDocs`), greytHR designation index; builds `actor` `{userId,userName,userEmail,organizationId}` | `use-hr-config.ts:67-162` | It is a plain hook with local state (no context/cache): **every component instance that calls it re-reads the four collections**. `requirement-workspace.tsx` contains 7 `useHrConfig()` calls and embeds other screens that call it again |
| `useHrCollection<T>(name)` | Live `onSnapshot` of the *whole* org collection, filters `isDeleted` in memory | `use-hr-config.ts:224-250` | Screens filter/aggregate in memory (no pagination, no `limit`). A listener error sets `loaded=true` with `rows=[]` (`:244`) — a permission refusal looks like "no data" |
| `useHrPermissions()` | `can(action, resource)` prefixed with `HR & Recruitment.`; `canViewSalary` = Reports/Selection `View Sensitive Data` or Dashboard `View Financial Values` | `use-hr-config.ts:168-182` | Salary masking is UI-only (`SensitiveMoney`, `hr-ui.tsx`) |
| `useEmployees()` | Live listener on the whole `employees` collection | `use-hr-config.ts:192-219` | Used by referrals and the requirement form |
| `useDocumentActivity()` | `hrActivities` where `entityId in [≤30 ids]` | `src/components/hr/candidate-documents-parts.tsx:26-50` | Firestore `in` cap: ids beyond 30 silently dropped (`:27`) |
| Letter pages | `onSnapshot` on one offer/joining + `getDoc` of candidate/offer | `offer-letter-page.tsx:47-61`, `appointment-letter-page.tsx:57-81` | — |

Subscriptions per screen (**Confirmed (code)**, `useHrCollection` calls): e.g. reports hub 9 collections; requirement workspace 9 (including the entire org `hrActivities` trail, `requirement-workspace.tsx:143`); my-tasks 7; candidate detail 6.

### 2.6 In-flight / double-submit guard

`guardInFlight(name, fn)` (`src/lib/hr-in-flight.ts:12-31`) keys a call by `name + JSON.stringify(args)` in a module-level `Map` (`:33`); an identical call while the first is pending receives the same promise. All 42 exported write entry points are wrapped (`hr-requirement-service.ts:5092-5133`). Tested in `tests/hr-in-flight.test.mjs`. Limits (**Confirmed (code)** / **Inferred**): per browser tab only; does not protect two tabs, two users, or HR vs candidate portal; not used by API routes or by `agencies.tsx` (which uses its own `busyRef`, `agencies.tsx:385`). Several critical transitions read state outside their transaction (accept offer: `hr-requirement-service.ts:3950-3972` and `api/hr/offer/route.ts:148-213`; confirm joining `:4389-4413`; requirement approval `:1215-1267`), so cross-actor races are possible.

### 2.7 Shared UI kit

| File | Role | Main exports |
|---|---|---|
| `src/components/hr/module-layout-shell.tsx` (196) | Sidebar config (19 entries, 6 groups), phone bottom bar, module + page gate over `ModuleShell` | `HR_PERMISSION_MODULE`, default `HrLayoutShell` |
| `src/components/hr/hr-ui.tsx` (443) | Mobile-first kit: badges, money (`SensitiveMoney`), loaders/empty/denied states, person option, meters, funnels, `hrDialog`, `HrDataList` | `Money`, `SensitiveMoney`, `HrLoader`, `HrEmptyState`, `HrAccessDenied`, `HrPersonOption`, `HrAlertNotice`, `HrBarList`, `HrFunnel`, … |
| `src/components/hr/hr-hero.tsx` (225) | Animated skyline banner with overlapping figure cards — every HR page opens on it | `HrHeroBanner`, `HrHeroStatCard`, `HrHeroArt`, `HR_TONES` |
| `src/components/hr/hr-dialog-kit.tsx` (326) | Themed dialog shell and sections | `HrThemedDialog`, `HrDialogSections`, `HrDialogProfile`, `HrDialogProgress`, … |
| `src/components/hr/hr-form-kit.tsx` (184) | Form sections, adorned inputs, people picker | `HrFormSection`, `HrAdornedInput`, `HrPeoplePicker` |
| `src/components/hr/hr-fields.tsx` (79) | Field-control bindings | `useHrFormFields`, `HrFieldLabel`, `HrControlledField` |
| `src/components/hr/hr-page-bar.tsx` (57) | Back/actions bar for banner pages | `HrPageBar` |
| `src/components/hr/hr-multi-picker.tsx` (437) | Multi-select, tag, suggest, chip toggles | `HrMultiPicker`, `HrTagInput`, … |
| `src/components/hr/hr-delete-button.tsx` (158) | Soft delete with blockers (`hr-delete.ts`) | `HrDeleteButton` |
| `src/components/hr/use-hr-config.ts` (250) | Data hooks (§2.5) | `useHrConfig`, `useHrCollection`, `useHrPermissions`, `useEmployees`, `hrOrganizationId` |

### 2.8 Field control

32 configurable forms (`src/lib/hr-fields/*.ts`, registry `index.ts:19-32`; keys include `requirement`, `candidate`, `interviewSchedule`, `offer`, `offerAcceptance`, `joiningConfirm`, `documentVerification`, …). Overrides live in `hrSettings.fields[formKey][fieldKey]`; `locked` fields can only be renamed; a hidden field is never required (`hr-field-control.ts:12-15,64-128`). Edited on Settings › Form fields (`settings-field-control.tsx`). **Enforcement**: components call `useHrFormFields(...).missing()`; the service re-checks only the requirement form (`validateRequirementInput`, `hr-requirement-service.ts:627-636`). No rule or server check enforces "required" for the other 31 forms (**Confirmed (code)**: `settings.fields` is read in the service only at `:628`). Tests: `tests/hr-field-control.test.mjs`.

### 2.9 Related functionality outside the module and how HR calls it

| Dependency | How HR calls it | Evidence | Notes |
|---|---|---|---|
| **Office Hub meetings** (interviews) | `scheduleInterview` → dynamic `import('@/lib/hr-interview-meeting')` → `createInterviewMeeting` → dynamic `import('@/lib/office-hub-service').createMeeting(...)` with `hrInterviewId`, panel as participants, candidate as external guest; reschedule/cancel via `updateMeeting`/`cancelMeeting` + `requestMeetingGuestUpdate` | `hr-requirement-service.ts:2603-2640,2708-2753`; `src/lib/hr-interview-meeting.ts:265-414` | Browser writes `officeHubMeetings`; Office Hub then calls `/api/office-hub/google/event` (Meet link) and `/api/office-hub/meetings/email-invitations`. Both routes accept HR interview managers via `managesHrInterviewMeeting` (Interviews › Schedule/Reschedule/Cancel; `src/lib/office-hub-permissions.ts:694-697`). Failure is a warning, interview still saved (`hr-interview-meeting.ts:31-36`). Panel profiles read from `users` (`:213-245`) |
| **Designed interview email** | `office-hub-server.ts:400` dynamically imports `hr-interview-email-server.interviewGuestRenderer` when a meeting carries `hrInterviewId` | `src/lib/hr-interview-email-server.ts:16-34` | Base URL `NEXT_PUBLIC_APP_URL || APP_BASE_URL || 'https://seltech.store'` (`:35`) |
| **Notifications** | Browser `notifyHr` → `dispatchNotification` (checks `settings.notifications[event]`), resolves roles via `users where role in` (chunks of 30), writes one `userNotifications` doc per recipient, then `POST /api/notifications/push` | `hr-requirement-service.ts:476-505`; `src/lib/notifications.ts:134,148-166,219-266,281-302` | Server cron uses `dispatchNotificationServer` (`src/lib/notifications-server.ts:59`; `api/hr/sla/route.ts:98-113`). Candidate portal accept/decline sends **no** notification (`api/hr/offer/route.ts` has no notify call) |
| **Mail** | `sendEmail` (nodemailer over SMTP env) from offer email, appointment email, document-link email | `src/lib/mail.ts:2,24,38-43`; callers `api/hr/offer/email/route.ts:120`, `api/hr/appointment/email/route.ts:117`, `hr-document-portal-server.ts:710` (`sendDocumentPortalEmail`) | Logo attached inline (`email-inline-images.ts`) |
| **Audit userLogs** | Browser `logHrActivity` → `hrActivities` (awaited) + `logUserActivity` (`userLogs`, relay to `/api/application-update-status/events` on failure); server `recordHrActivity` → both | `hr-requirement-service.ts:429-460`; `src/lib/activity-logger.ts:127-158`; `src/lib/hr-activity-server.ts:20-54`; mapping `src/lib/hr-audit.ts` | Portal actors recorded as `candidate:<id>` (`hr-audit.ts:145`). Cron offer expiry writes **no** activity (`api/hr/sla/route.ts:203-229`) |
| **Company profile / letterhead** | Server `getCompanyProfile()` (60 s cache) for portal, emails, PDF letterhead; client `useCompanyProfile`/`useUiText`; letters render with `LetterheadPage` | `src/lib/company-profile-server.ts:16,19,48`; `src/components/hr/offer-letter.tsx:4`; `src/lib/hr-offer-server.ts:75-91` | Single global profile |
| **Employees mirror / greytHR** | `confirmJoining` writes a new `employees/{autoId}` document (employee code from `hrCounters/{org}__employeeCode`) including CTC, PAN and optional bank/IFSC/UAN/address extras; `useEmployees` reads the whole collection | `hr-requirement-service.ts:398-413,4427-4466`; `joining-panel.tsx:653-664` | greytHR sync owns the same collection keyed by greytHR id (`src/lib/greythr-sync-service.ts:144-146`) and leaves unknown docs untouched with a warning (`:721-737`). No HR → greytHR push exists (**Confirmed (code)**: no greytHR import in HR files). **Inferred**: a hire later entered in greytHR yields a second `employees` doc |
| **Storage** | Server only, via `getFirebaseAdminBucket()`; prefixes `hr-resumes/{org}/{resumeId}` and `hr-resumes/documents/{org}/{candidateId}/{fileId}` | `hr-resume.ts:16`; `hr-document-portal.ts:409`; `hr-document-portal-server.ts:797` | Closed to browsers (`storage.rules:133-135,174`) |
| **Access control** | Client `useAuthorization().can`; server `authenticateAccess` + `requireAccess/requireAnyAccess` | `src/lib/access-control-server.ts:129-178,259-280`; catalogue `src/lib/permissions.ts:333-397` | Firestore rules read `userPermissions/{uid}.p` (`firestore.rules:1075-1081`) |
| **Work dashboard (/ and /my-work)** | Reads `hrRequirements`, `compensationApprovals`, `offers` (`pendingApproverIds array-contains me`) and `interviews` (`interviewerIds`) and links into HR | `src/lib/work-dashboard-sources.ts:706-791` | Interview queue links to `/hr/interviews` (needs Interviews › View), not `/hr/interviews/my` (`:790`) |

### 2.10 Library file → responsibility → main exports → line count

| Library file | Responsibility | Main exports | Lines |
|---|---|---|---|
| `src/lib/hr-requirement-service.ts` | `'use client'` write service: settings, numbering, activity, notifications, every state transition, Office Hub hand-off, soft delete/restore | `loadHrSettings`, `saveHrSettings`, `logHrActivity`, `createRequirement`…`restoreHrRecord` (42 guarded), `generatePreJoiningChecklist`, `refreshJoiningDocumentState`, `HrControlError` | 5,133 |
| `src/lib/hr-policy.ts` | Dependency-free domain rules | `evaluateRequirementSla`, `resolveDueEscalations`, `resolveRequirementApprovalChain`, `resolveStageApprovers`, `evaluateCtcAgainstBand`, `findDuplicateCandidates`, `evaluateStageMove`, `summarizePanelFeedback`, `summarizeDocumentChecklist`, `dueJoiningReminders`, `evaluateRequirementClosure`, `evaluateOfferValidity`, `canReleaseOffer`, `hrDocumentNumber` | 2,409 |
| `src/lib/hr-requirement.ts` | Types for all records, `HR_COLLECTIONS`, settings type and defaults; re-exports policy | `HR_COLLECTIONS`, `HrRequirement`, `Candidate`, `HrOffer`, `JoiningRecord`, `HrSettings`, `DEFAULT_HR_SETTINGS`, `DEFAULT_DOCUMENT_CHECKLIST`, `DEFAULT_HR_APPROVAL_RULES` | 1,672 |
| `src/lib/hr-offer-letter.ts` | Offer/appointment letter templates, tokens, Indian number words, page setup, rendering to runs | `renderOfferLetter`, `defaultOfferLetterEdition`, `sanitizeOfferLetterTemplate`, `offerLetterFacts`, `appointmentLetterFacts`, `indianAmount` | 864 |
| `src/lib/hr-document-portal-server.ts` | Admin-SDK candidate document portal: tokens, rows, seeding/adoption, joining refresh, portal view, link email | `findCandidateByPortalToken`, `seedCandidateChecklist`, `refreshJoiningDocumentStateAdmin`, `sendDocumentPortalEmail`, `ensureOpenDocumentPortal`, `publicBaseUrl`, `newPortalToken` | 813 |
| `src/lib/hr-document-portal.ts` | Shared portal types/rules: levels, file limits, token pattern, file checks, settings | `DOCUMENT_PORTAL_TOKEN_PATTERN`, `DOCUMENT_STORAGE_PREFIX`, `documentFileProblem`, `documentBytesMatch`, `documentPortalState`, `sanitizeDocumentPortalSettings` | 605 |
| `src/lib/hr-offer-letter-pdf.ts` | Server PDF of a letter with pdf-lib, Helvetica, letterhead | `renderLetterPdf`, `letterPdfFileName`, `letterheadImageType` | 455 |
| `src/lib/hr-interview-meeting.ts` | `'use client'` interview ↔ Office Hub bridge and seating rules | `resolveInterviewSeating`, `createInterviewMeeting`, `rescheduleInterviewMeeting`, `cancelInterviewMeeting` | 415 |
| `src/lib/hr-interview-email.ts` | Designed candidate interview email (pure) | `renderInterviewEmail`, `sanitizeInterviewEmailSettings` | 347 |
| `src/lib/hr-offer-email.ts` | Offer/appointment email HTML/text (pure) | `buildOfferEmail`, `sanitizeOfferEmailSettings`, `isEmailAddress`, `escapeHtml` | 289 |
| `src/lib/hr-delete.ts` | Soft-delete catalogue, blockers, restore rules | `HR_DELETABLE`, `hrDeleteBlocker`, `hrRestoreBlocker`, `liveHrRecords` | 164 |
| `src/lib/hr-field-control.ts` | Field override resolution | `hrFormFields`, `resolveHrField`, `defineHrForm`, `compactHrFieldOverrides` | 160 |
| `src/lib/hr-audit.ts` | HR activity → `userLogs` event fields (pure) | `hrActivityAuditFields`, `HR_ENTITY_COLLECTIONS`, `hrCandidateAuditUserId` | 145 |
| `src/lib/hr-offer-server.ts` | Server: issued offer/appointment letter + PDF letterhead (fetches logo, https only, 5 s) | `loadIssuedOfferLetter`, `loadIssuedAppointmentLetter`, `pdfLetterhead` | 127 |
| `src/lib/hr-interview-email-server.ts` | `server-only` renderer used by Office Hub | `interviewGuestRenderer` | 115 |
| `src/lib/hr-document-portal-client.ts` | Bearer-token client for `/api/hr/documents/*` | `requestDocumentLink`, `emailDocumentLink`, `saveDocumentItem`, `uploadDocumentFiles`, `removeDocumentFile`, `openDocumentFile` | 113 |
| `src/lib/hr-email-frame.ts` | Shared email frame | `renderHrEmailFrame`, `hrEmailButton`, `hrEmailBadge` | 85 |
| `src/lib/hr-resume.ts` | Resume prefix, size (5 MB), types, byte-signature check, id pattern | `HR_RESUME_STORAGE_PREFIX`, `resumeBytesMatch`, `HR_RESUME_ID_PATTERN` | 84 |
| `src/lib/hr-offer-email-client.ts` | Bearer client for offer/appointment email routes | `requestOfferEmail`, `requestAppointmentEmail`, `describeOfferEmail` | 81 |
| `src/lib/hr-activity-server.ts` | `server-only` `hrActivities` + `userLogs` writer | `recordHrActivity`, `refererPath` | 66 |
| `src/lib/hr-in-flight.ts` | Per-tab duplicate-call guard | `guardInFlight` | 33 |
| `src/lib/hr-fields/*.ts` (13 files) | Form/field definitions for 32 forms | `HR_FORMS`, `REQUIREMENT_FORM`, `CANDIDATE_FORM`, … | 769 total |
| `src/lib/email-inline-images.ts` | `cid:` inline logo/images; public base that never points at localhost | `loadEmailLogo`, `loadInlineEmailImage`, `publicEmailBase`, `mailAttachmentOf` | 165 |

Exported but with **no caller outside the service file** (**Confirmed (code)**, grep over `src/`): `updateCandidate`, `createReplacementRequirement`, `generateRequirementsFromTemplate`, `evaluateRequirementEscalations`, `recordEscalationsSent`, `expireStaleOffers`, `requirementAnnualCost`, `loadRequirements`, `loadCandidates`, `loadManpowerPlans`, `loadApplicationsForRequirement`, `loadApplicationsForCandidate`, `loadRequirementActivity`, `approvalContextFor`; `recordDocumentUpload` (URL-based upload) is referenced only by `hr-fields/joining.ts`. These are **BACKEND ONLY** (client-service functions with no UI). `recordEscalationsSent` would write `hrEscalations` from the browser (`hr-requirement-service.ts:2109`), which the repo rules make read-only (`firestore.rules:1186-1188`) — dead and unrunnable as written (**Inferred**).

### 2.11 Collection map (who writes, which rule)

All in the `(default)` Firestore database. "Browser" = `hr-requirement-service.ts` under rules; "Server" = Admin SDK (rules do not apply). Rule lines are the repo `firestore.rules` only; production may differ (the repo file is documented as staged and partial, `firestore.rules:7-17`).

| Collection | Browser writers | Server writers | Repo rule (read / write summary) |
|---|---|---|---|
| `hrSettings/{org}` | `saveHrSettings` | — (read by all routes) | `:1160` get: module users; write: `Settings › Edit`, doc id = org |
| `hrCounters` | every numbered create (transaction) | `/api/hr/offer` accept (joining no.) | `:1171` any module user; sequence must increase |
| `hrRequirements` | create/update/submit/act/assign/hold/resume/cancel/close, counters | `/api/hr/sla` (SLA fields, `escalationsSent`) | `:1261` read: module users or named approvers; writes split into edit / decision / counters / soft-delete |
| `hrRequirementApprovals` | `actOnRequirement` | — | `:1271` append-only, approver must be named |
| `hrManpowerPlans` | `upsertManpowerPlan` | — | `:1277` |
| `candidates` | `createCandidate`, DNH flag, counters, talent-pool flags, `employeeId` | `/api/hr/documents/*` (`documentPortal` sub-object) | `:1286` read: module users |
| `candidateApplications` | pipeline moves, screening, interviews, selection, offers, joining | `/api/hr/offer` (stage on accept/decline) | `:1299` |
| `talentPools` | `addToTalentPool` | — | `:1311` |
| `interviews` | schedule/reschedule/cancel, panel summary | — | `:1331` read: module users or panel |
| `interviewFeedback` | `submitInterviewFeedback` (append-only) | — | `:1349` own entry; panel member or `Revise Feedback` |
| `selectionProposals`, `compensationApprovals` | selection desk | — | `:1384`, `:1400` (approved CTC ≤ proposed) |
| `offers` | create/approve/send (token)/accept/reject/withdraw/letter | `/api/hr/offer` (VIEWED, ACCEPTED/REJECTED), `/offer/email` (email status), `/api/hr/sla` (EXPIRED) | `:1429` read: module users or named approvers; create must have empty `portalToken` |
| `preJoining` | checklist from HR acceptance, verify/waive | `/api/hr/offer` seed, `/documents/upload|files|items|adopt|link` | `:1448` `offerId/joiningRecordId/candidateId/documentType` immutable from browser |
| `joiningRecords` | HR acceptance, confirm/postpone/not-joined, onboarding, appointment letter, doc state | `/api/hr/offer` (create), `/documents/*` (doc state), `/appointment/email`, `/api/hr/sla` (`remindersSent`, readiness) | `:1461` `JOINED` only with `Confirm Joining` |
| `hrReferrals`, `recruitmentAgencies`, `hrRecruitmentCosts` | referral form, `agencies.tsx` (direct), cost entry | — | `:1479`, `:1486`, `:1496` |
| `hrActivities` | `logHrActivity` | `recordHrActivity` | `:1180` append-only, `userId` = caller |
| `hrEscalations` | (dead `recordEscalationsSent`) | `/api/hr/sla` | `:1186` read-only |
| `hrRequirementTemplates`, `jobDescriptions`, `recruitmentSources` | none (template read only, `hr-requirement-service.ts:1891`) | none | `:1189-1197` read-only — no code creates them (**CONFIGURATION ONLY / NOT IMPLEMENTED** as stored entities) |
| `employees` | `confirmJoining` | greytHR sync | not in any HR list → transitional catch-all (`firestore.rules:3835-3838`): any signed-in user reads/writes |
| `users`, `departments`, `projects` | — (read whole by `useHrConfig`) | — | outside HR rules |
| `userNotifications`, `userLogs`, `officeHubMeetings` | via notifications, audit, Office Hub | push/audit/Office Hub routes | owned by those modules |

### 2.12 Key cross-layer flows

Offer send → email → candidate response (**Confirmed (code)** path; **Not verified at runtime**):

```mermaid
sequenceDiagram
  participant HR as HR user (offer-panel.tsx)
  participant SVC as hr-requirement-service (browser)
  participant FS as Firestore
  participant API as /api/hr/offer/email
  participant SMTP as SMTP
  participant CAND as Candidate (/offer/[token])
  participant PORT as /api/hr/offer
  HR->>SVC: sendOffer(offerId) (offer-panel.tsx:187)
  SVC->>FS: save letter if none, offers: SENT + portalToken + expiry, application OFFERED, hrActivities, counters (hr-requirement-service.ts:3881-3940)
  HR->>API: requestOfferEmail (unless settings.offers.email.autoSend === false, offer-panel.tsx:197-202)
  API->>FS: read offer, settings, candidate, company profile
  API->>SMTP: sendEmail(message + /offer/<token> link + pdf-lib PDF + inline logo)
  API->>FS: offers.emailSentAt / emailError, hrActivities + userLogs
  CAND->>PORT: GET ?token (marks VIEWED)
  CAND->>PORT: POST accept | reject
  PORT->>FS: transaction: hrCounters + joiningRecords(DOCUMENTS_PENDING) + offers ACCEPTED (portalToken cleared)
  PORT->>FS: seedCandidateChecklist -> preJoining, application OFFER_ACCEPTED, hrActivities
  PORT-->>SMTP: after(): document upload link email if settings allow (route.ts:305-336)
```

Interview scheduling → Office Hub:

```mermaid
sequenceDiagram
  participant HR as interview-panel.tsx
  participant SVC as scheduleInterview (browser)
  participant HIM as hr-interview-meeting.ts
  participant OH as office-hub-service.ts (browser)
  participant G as /api/office-hub/google/event
  participant E as /api/office-hub/meetings/email-invitations
  HR->>SVC: scheduleInterview(input)
  SVC->>SVC: interviews doc + application stage (transaction for number)
  SVC->>HIM: createInterviewMeeting (if settings.interviews.officeHub.enabled)
  HIM->>OH: createMeeting({... hrInterviewId, externalGuests: candidate})
  OH->>G: Meet link (Google acting user)
  OH->>E: invitations, server renders HR interview email (hr-interview-email-server)
  HIM-->>SVC: {meetingId, meetingLink, warnings, error}
  SVC->>SVC: interviews.officeHubMeetingId / officeHubError, else notifyHr(interviewScheduled) to panel
```

### 2.13 Authorization layers (how a check is actually enforced)

| Layer | Mechanism | Strength | Evidence |
|---|---|---|---|
| Route redirect | `ClientSessionHandler` redirects signed-out users except public paths | Client-only UX | `src/components/auth/ClientSessionHandler.tsx:79-118` |
| Module/page gate | `HrLayoutShell` → `ModuleShell` | Client-only UX | `module-layout-shell.tsx:151-190` |
| Button/action visibility | `useHrPermissions().can(...)` per component | Client-only UX | §3a column 5 |
| Service control rules | status gates, named-approver check, CTC band, required fields, `HrControlError` | Runs in the browser — bypassable by a direct Firestore call | `hr-requirement-service.ts:144-155,1245,627-636` |
| Firestore rules | `userPermissions/{uid}.p` actions, named-person fields, field allow-lists, immutables; **no org check, no salary-field protection** | Authoritative for browser writes/reads (repo copy) | `firestore.rules:1051-1500` |
| API routes | `authenticateAccess` + `requireAccess/requireAnyAccess`; token routes check token, expiry, state | Authoritative for server paths | §3c |
| Storage rules | `hr-resumes/**` closed to clients | Authoritative | `storage.rules:133-135,174` |

Salary confidentiality (control rule 63.12) is implemented as UI masking only (`SensitiveMoney`, `canViewSalary`); the rules let every module user read `candidates` (current/expected CTC), `offers`, `selectionProposals`, `compensationApprovals` and `joiningRecords` (`firestore.rules:1053-1058` comment and per-collection `allow read: if hrUser()`). Interviewers and referrers reach the module through the ALWAYS_VISIBLE pages and therefore hold `View Module` (**Inferred** from `module-layout-shell.tsx:102-108` + rules).

## 3. Existing page and route inventory

### 3(a) Protected pages (27)

Gate mechanics (**Confirmed (code)**, `src/components/hr/module-layout-shell.tsx`): the whole module needs `View Module` on `HR & Recruitment` (`:151`). A page is allowed if (i) path is `/hr/tasks` (`:155`), or (ii) it starts with an `ALWAYS_VISIBLE` path `/hr/interviews/my`, `/hr/referrals` (`:108,156`), or (iii) it matches `EXTRA_PAGES` (`/hr/documents/` → `Pre-Joining › View`, `:56-58,157-159`), or (iv) it matches a visible sidebar item by prefix (`:160`, `matchesPath` `:110-115`). Sidebar visibility = `View` on `HR & Recruitment.<resource>`, except `/hr` and the ALWAYS_VISIBLE items which are always visible (`:125`). Client-only gate; actual data protection is `firestore.rules`.

| # | Route | Page file | Component | Permission gate (page) + in-component checks | Purpose | Sidebar |
|---|---|---|---|---|---|---|
| 1 | `/hr` | `hr/page.tsx` | `HrDashboard` (`dashboard.tsx`, 621) | Module only — item always visible (`:125`), `Dashboard › View` **not enforced**; in-comp `Requirements › Add` (`dashboard.tsx:290`), salary via `canViewSalary` | Figures, pipeline, fulfilment, action centre, analytics | Yes "HR Dashboard" |
| 2 | `/hr/tasks` | `hr/tasks/page.tsx` | `MyHrTasks` (`my-tasks.tsx`, 263) | Always allowed (`:155`); sidebar entry needs `Dashboard › View`; in-comp `Offers › Approve` (`my-tasks.tsx:104`) | Personal task queue (approvals, interviews, documents, joinings) | Yes "My HR Tasks" |
| 3 | `/hr/manpower/planning` | `hr/manpower/planning/page.tsx` | `ManpowerPlanning` (622) | `Manpower Planning › View`; Add/Edit/Delete/Export | Sanctioned strength per dept/project × designation | Yes |
| 4 | `/hr/requirements` | `hr/requirements/page.tsx` | `RequirementRegister` (775) | `Requirements › View`; Add/Delete/Export | Register of requisitions, in-memory filters | Yes "Requirement Register" |
| 5 | `/hr/requirements/new` | `hr/requirements/new/page.tsx` | `RequirementForm` (1,621) | `Requirements › View` (prefix); in-comp `Requirements › Add` (`requirement-form.tsx:892`) | 5-step requisition wizard | No (phone "New" tab if Add, `:169-171`) |
| 6 | `/hr/requirements/[requirementId]` | `…/[requirementId]/page.tsx` | `RequirementWorkspace` (1,719) | `Requirements › View`; in-comp Requirements Edit/Submit/Assign Recruiter/Hold/Resume/Cancel/Close, Pipeline Add Candidate/Delete, Recruitment Cost Add/Delete, Job Descriptions Edit | Control centre for one requirement (embeds pipeline, interviews, offers, activity) | No |
| 7 | `/hr/requirements/[requirementId]/edit` | `…/edit/page.tsx` | `RequirementForm` | `Requirements › View`; **no `Requirements › Edit` check in component** (only `Add` for new, `:892`); service blocks by status (`hr-requirement-service.ts:758-775`); rule `hrRequirementEdit` (`firestore.rules:1222`) accepts any requirement-writer action | Edit a draft/sent-back requirement | No |
| 8 | `/hr/approvals` | `hr/approvals/page.tsx` | `ApprovalInbox` (554) | `Approvals › View`; decisions require being named in `pendingApproverIds` + action enabled in settings (no `Approvals › Approve/Reject…` check) | Requirement approval cards | Yes |
| 9 | `/hr/manpower/project` | `hr/manpower/project/page.tsx` | `ProjectManpower` (393) | `Project Manpower › View`; Export | Sanctioned vs on-roll vs pipeline per project | Yes |
| 10 | `/hr/candidates` | `hr/candidates/page.tsx` | `CandidateDatabase` (1,106) | `Candidates › View`; Add, Upload Resume, Set Do Not Hire, Export; Talent Pool › Add; Pre-Joining › View/Send Reminder | Candidate master with duplicate detection, resume upload | Yes |
| 11 | `/hr/candidates/[candidateId]` | `…/[candidateId]/page.tsx` | `CandidateDetail` (690) | `Candidates › View` (prefix); CTC via `canViewSalary` | One candidate, all applications/interviews/offers | No |
| 12 | `/hr/pipeline` | `hr/pipeline/page.tsx` | `PipelineBoard` (1,463) | `Pipeline › View`; Add Candidate, Move Stage, Screen | Kanban of applications | Yes |
| 13 | `/hr/interviews` | `hr/interviews/page.tsx` | `InterviewPanel` (1,416) | `Interviews › View` (regex excludes `/my`, `:113`); Schedule/Reschedule/Cancel/Delete; Office Hub View checks for meeting links | Schedule/reschedule/cancel; Office Hub meetings | Yes |
| 14 | `/hr/interviews/my` | `hr/interviews/my/page.tsx` | `MyInterviews` (648) | ALWAYS_VISIBLE — module only; in-memory filter `interviewerIds.includes(me)` (`my-interviews.tsx:88`); `My Interviews › Revise Feedback` (`:317`) | Interviewer's own interviews and feedback form | Yes |
| 15 | `/hr/selection` | `hr/selection/page.tsx` | `SelectionPanel` (1,015) | `Selection › View`; Selection Add/Edit/Delete, Offers Add; compensation decision by named approver | Selection proposals + compensation approval | Yes |
| 16 | `/hr/offers` | `hr/offers/page.tsx` | `OfferPanel` (904) | `Offers › View`; Add/Approve/Send/Withdraw/Record Response | Offer lifecycle, email to candidate | Yes |
| 17 | `/hr/offers/[offerId]/print` | `…/[offerId]/print/page.tsx` | `OfferLetterPage` (152) | `Offers › View` (prefix) + `canViewSalary` or Offers Add/Edit/Send (`offer-letter-page.tsx:87-89,113`) | View/edit/print one offer letter | No |
| 18 | `/hr/pre-joining` | `hr/pre-joining/page.tsx` | `JoiningPanel mode="pre-joining"` (828) | `Pre-Joining › View` | Document chase before joining | Yes |
| 19 | `/hr/documents/[candidateId]` | `…/documents/[candidateId]/page.tsx` | `CandidateDocumentsPage` (1,161) | `EXTRA_PAGES` Pre-Joining › View + in-comp Pre-Joining › View (`candidate-documents-page.tsx:283,346`); Upload/Verify/Waive/Send Reminder | One candidate's documents, upload link, verification | No (highlights Pre-Joining, `:47-48`) |
| 20 | `/hr/joining` | `hr/joining/page.tsx` | `JoiningPanel mode="joining"` | `Joining › View`; Confirm Joining, Postpone, Manage Onboarding; Pre-Joining › Send Reminder | Confirm joining → employee record | Yes |
| 21 | `/hr/joining/[joiningId]/print` | `…/[joiningId]/print/page.tsx` | `AppointmentLetterPage` (226) | `Joining › View` + Joining rights or `canViewSalary` (`appointment-letter-page.tsx:110-112,136`) | Appointment letter edit/print/email | No |
| 22 | `/hr/talent-pool` | `hr/talent-pool/page.tsx` | `TalentPool` (501) | `Talent Pool › View`; Add/Remove/Delete/Export; Pipeline Add Candidate | Pool + matching to open requirements | Yes |
| 23 | `/hr/referrals` | `hr/referrals/page.tsx` | `Referrals` (428) | ALWAYS_VISIBLE; register needs `Referrals › View` (`referrals.tsx:59`), Delete (`:123`) | Employee referral form + register | Yes |
| 24 | `/hr/agencies` | `hr/agencies/page.tsx` | `Agencies` (549) | `Agencies › View`; Add/Edit/Delete/View Performance | Agency master + performance | Yes |
| 25 | `/hr/reports` | `hr/reports/page.tsx` | `ReportsHub` (769) | `Reports › View`; Export; `sensitive` reports need `canViewSalary` (`reports-hub.tsx:587`) | Registry of 17 reports, Excel export (`exceljs`) | Yes |
| 26 | `/hr/reports/[slug]` | `…/reports/[slug]/page.tsx` | `ReportsHub slug` | `Reports › View` (prefix) | One report | No |
| 27 | `/hr/settings` | `hr/settings/page.tsx` | `HrSettingsHub` (791) | `Settings › View` (nav + `settings-hub.tsx:122`); every save needs `Settings › Edit` (`:90`) — the ten `Settings › Manage …` actions are never checked | 14 tabs: General, Masters, Approvals, Form fields, CTC rules, SLA & escalation, Offers, Offer letter, Appointment letter, Documents, Interviews, Referrals, Notifications, Deleted records (`settings-hub.tsx:142-155`) | Yes |

Notes: `dashboardMatch` accepts `/hr/dashboard` (`:44`) but no such page exists. Permissions in the catalogue never checked anywhere in code (**Confirmed (code)**, scripted search over HR files): `Dashboard › View Organization Totals/Export`, `Manpower Planning › Approve`, `Requirements › View All/Reopen/Generate From Template/Manage Sourcing`, all `Approvals` actions, `Job Descriptions` (except Edit), `Candidates › View All`, `Interviews › View Feedback/Export`, `My Interviews › Submit Feedback`, all `Compensation Approvals`, `Offers › Export`, `Joining › Export`, `Referrals › Refer/Process/Approve Reward`, `Recruitment Cost › View/Edit/Export`, `Settings › Manage *` (10). Some others appear only in `firestore.rules` (`Candidates › Edit`, `Pipeline › Reject/Hold/Move To Talent Pool`, `Selection › Withdraw`, `Joining › Mark Not Joined/Create Employee`, `Agencies › Deactivate`) → **CONFIGURATION ONLY** in the UI.

### 3(b) Public routes (no SEL login)

| Route | Auth model | Whitelisted | Data exposed / actions |
|---|---|---|---|
| `/offer/[token]` (`src/app/(public)/offer/[token]/page.tsx`, client component, no Firestore) | 48-hex token minted in the **browser** by `sendOffer` (`crypto.getRandomValues`, `Math.random` fallback; `hr-requirement-service.ts:3435-3443`), stored on `offers.portalToken` with `portalTokenExpiresAt` (default 15 days, `:3909-3918`); cleared on respond/expire/withdraw | `ClientSessionHandler.tsx:30` `PUBLIC_PREFIXES = ['/offer/', '/documents/']`, applied `:79-80` | `GET /api/hr/offer?token` returns `candidateView` (offer number, name, designation, grade, dept, project, location, reporting-to, employment type, CTC + breakup, bonus, probation, conditions, joining date, validity, `letterUrl`, status), the rendered letter and company profile (`api/hr/offer/route.ts:44-67,121-129`). First GET flips SENT → VIEWED (`:117-119`). POST accept/decline. No `robots` metadata on this page |
| `/documents/[token]` (`src/app/(public)/documents/[token]/page.tsx` → `DocumentPortalPage`, 1,250 lines) | 48-hex token (`randomBytes(24)`, `hr-document-portal-server.ts:122`), pattern `^[a-f0-9]{48}$` (`hr-document-portal.ts:224`), on `candidates.documentPortal.token`; state open/expired/closed; whole portal switchable off in settings | same line `ClientSessionHandler.tsx:30` | `GET /api/hr/documents/portal` returns name, position, requested documents, file names/sizes, company profile — no paths/emails (`api/hr/documents/portal/route.ts:23-30`); upload/remove via `/upload`, `/files`; submit via POST `/portal`. `robots: noindex,nofollow` (`page.tsx:5-7`) |

Both are protected only by the client redirect being skipped; there is no middleware/proxy file in the repo (**Confirmed (code)**: no `src/middleware.ts`/`proxy.ts`). Any future page under `/documents/…` or `/offer/…` would also be public (prefix match).

### 3(c) API routes

`authenticateAccess` = verifies the Firebase ID token (`Authorization: Bearer`), loads the `users` doc and resolves roles/grants (`src/lib/access-control-server.ts:129-178`); `requireAccess(ctx, resource, action)` throws 403 (`:259-270`). All HR bearer routes also require `HR & Recruitment › View Module`.

| Path | Methods | Authentication / authorization | Purpose | Collections / storage touched | Called from |
|---|---|---|---|---|---|
| `/api/hr/offer` | GET, POST | **Public, token only** (`findByToken` on `offers.portalToken`, `route.ts:87-97`); expiry + status + validity checks (`:109-112,144-154`); no rate limit | Candidate views / accepts / declines offer; acceptance creates joining record (counter transaction), seeds checklist, updates application, emails upload link via `after()` (`:207-336`) | `offers`, `hrCounters`, `joiningRecords`, `candidateApplications`, `hrSettings`, `preJoining`, `candidates`, `hrActivities`, `userLogs`, `settings/companyProfile`; SMTP | `src/app/(public)/offer/[token]/page.tsx:86,113` |
| `/api/hr/offer/email` | POST | Bearer; `Offers › Send` (`route.ts:45-47`); org check `:64` | Email offer (message, portal link, PDF attachment) | `offers`, `hrSettings`, `candidates`, `hrActivities`, `userLogs`; SMTP | `src/lib/hr-offer-email-client.ts:33` ← `offer-panel.tsx` |
| `/api/hr/appointment/email` | POST | Bearer; any of `Joining › Confirm Joining/Postpone/Mark Not Joined/Manage Onboarding/Create Employee` (`route.ts:25,38-43`); org check `:60` | Email saved appointment letter (PDF) | `joiningRecords`, `offers`, `candidates`, `hrSettings`, `hrActivities`, `userLogs`; SMTP | `hr-offer-email-client.ts:62` ← `appointment-email-dialog.tsx` |
| `/api/hr/documents/adopt` | POST | Bearer; any of `Offers › Record Response`, `Pre-Joining › Upload` (`route.ts:28-33`) | Link pre-offer document rows to a new joining | `offers`, `joiningRecords`, `preJoining` | `hr-requirement-service.ts:4250` (`generatePreJoiningChecklist`) |
| `/api/hr/documents/email` | POST | Bearer; `Pre-Joining › Send Reminder` (`route.ts:34-36`) | Email candidate the upload link (creates one if none open) | `candidates`, `preJoining`, `hrSettings`, `hrActivities`; SMTP | `hr-document-portal-client.ts:57` ← `send-document-link-dialog.tsx`, `candidate-documents-dialogs.tsx` |
| `/api/hr/documents/file/[documentId]` | GET | Bearer; `Pre-Joining › View` (`route.ts:24-26`); file path must be under the row's own prefix (`:40`) | Stream one uploaded document (no-store, nosniff) | `preJoining`; Storage read | `hr-document-portal-client.ts:94` (`openDocumentFile`) |
| `/api/hr/documents/files` | POST | Token (candidate, open link) **or** bearer + `Pre-Joining › Upload` (`route.ts:50-66`) | Remove one file; status falls back to PENDING below minimum | `preJoining`, `candidates`, `joiningRecords`, `hrActivities`; Storage delete | `document-portal-page.tsx:791`; `hr-document-portal-client.ts:65` |
| `/api/hr/documents/items` | POST | Bearer; `Pre-Joining › Upload` (`route.ts:50-52`) | Add / update / soft-remove requested documents | `preJoining`, `candidates`, `joiningRecords`, `hrActivities` | `hr-document-portal-client.ts:61` |
| `/api/hr/documents/link` | POST | Bearer; `Pre-Joining › Send Reminder` (`route.ts:51-53`) | Create/regenerate/close/reopen/update upload link; optional checklist seed; returns token URL | `candidates.documentPortal`, `preJoining`, `hrSettings`, `hrActivities` | `hr-document-portal-client.ts:53` |
| `/api/hr/documents/portal` | GET, POST | **Public, token only** (`route.ts:31-51,82-96`) | Candidate portal view; "Submit documents" marker | `candidates`, `preJoining`, `hrSettings`, `hrActivities`, `settings/companyProfile` | `document-portal-page.tsx:120,320` |
| `/api/hr/documents/upload` | POST (multipart) | Token **or** bearer + `Pre-Joining › Upload` (`route.ts:84-110`); per-file name/size/byte-signature checks; ≤10 files/request | Store files then record in one transaction; candidate may add own documents if allowed | `preJoining`, `candidates`, `joiningRecords`, `hrActivities`, `userLogs`; Storage write | `document-portal-page.tsx:774,970`; `hr-document-portal-client.ts:75` |
| `/api/hr/resumes` | POST (multipart) | Bearer; `Candidates › Upload Resume` (`route.ts:35-37`) | Store a resume (PDF/Word ≤5 MB, signature-checked) before the candidate exists | Storage `hr-resumes/{org}/{id}`; `userLogs` | `src/components/hr/resume-file.tsx:39` |
| `/api/hr/resumes/[resumeId]` | GET | Bearer; **`View Module` only** (`route.ts:29-30`) — any module user incl. interviewers/referrers | Download a resume of the caller's org folder | Storage read | `resume-file.tsx:58` |
| `/api/hr/sla` | GET | `Authorization: Bearer ${CRON_SECRET}` **only if `CRON_SECRET` is set** (`route.ts:55-58`); otherwise open to anyone | Daily sweep: SLA state + escalations, offer expiry, joining reminders | reads all `hrRequirements`; `hrSettings`, `users`, `hrEscalations`, `offers`, `joiningRecords`, `preJoining`, `userNotifications` | Cloud Scheduler `hr-sla` `0 1 * * *` Asia/Kolkata (`scripts/setup-cloud-scheduler.sh:50,119,161`); also listed in `vercel.json` (inert on App Hosting per the script header `:5-16`) |
| `/api/office-hub/meetings/email-invitations` (non-HR) | POST | Bearer; `canEditMeeting` or `managesHrInterviewMeeting` (`route.ts:31,50-51`) | Sends Office Hub guest/candidate invitations (designed HR email when `hrInterviewId`) | `officeHubMeetings`, HR `interviews`/`hrSettings` via renderer; SMTP | `src/lib/office-hub-email-client.ts:13,27,63` ← `hr-interview-meeting.ts` |
| `/api/office-hub/google/event` (non-HR) | POST, DELETE | Bearer; organizer/`canEditMeeting`/`canCancelAnyMeeting` or `managesHrInterviewMeeting` (`route.ts:56,110,120`) | Create/update/withdraw Google Calendar event + Meet link | `officeHubMeetings`, Google tokens | `office-hub-google-client.ts:28` ← `office-hub-service.ts:1719-1723` |
| `/api/notifications/push` (non-HR) | POST | `verifyIdToken` (`route.ts:45`) | FCM push for already-written `userNotifications` | `userNotifications`, device tokens | `src/lib/notifications.ts:281-302` |
| `/api/application-update-status/events` (non-HR) | POST | `authenticateAccess` (`route.ts:66`) | Relay for `userLogs` writes the browser could not make | `userLogs` | `src/lib/activity-logger.ts:127-144` |

Routes with weak or missing auth (detail and severity in §10): `/api/hr/sla` is unauthenticated when `CRON_SECRET` is unset (repo `apphosting.yaml` declares it only in a comment, `:122`; dev `.env` has no `CRON_SECRET`); `/api/hr/resumes/[resumeId]` needs only module access; the two token routes (`/api/hr/offer`, `/api/hr/documents/*`) have no rate limiting and `/api/hr/documents/upload` parses the full multipart body (`request.formData()`, `route.ts:69`) **before** validating the token (`:84`); bearer routes skip the org check when the record's `organizationId` is empty.

**Not verified at runtime**: none of these routes were called; production Firestore/Storage rules and environment variables may differ from the repo.

---

## 4. Feature-by-feature implementation matrix

### 4.1 How the status was assigned

The status labels are the eight defined in the audit brief. They are applied strictly, using these rules:

- **FULLY IMPLEMENTED** needs two things.
  - The path from UI through service or route to the Firestore/Storage write and on to its consumer is complete in code.
  - Relevant automated tests exist and pass. For this audit, "relevant tests" means unit tests of the policy, renderer or server functions that make the feature's decisions; they were run on 2026-12-19, see Appendix A.
  - No test exercises the browser service (`src/lib/hr-requirement-service.ts`), the React screens, or the HR API route handlers end to end.
- **NOT VERIFIED (code complete)**: the code path looks complete but nothing tests it, and no safe runtime check was possible.
- **NOT VERIFIED (external)**: the feature depends on SMTP, Google, Cloud Scheduler or production configuration, which could not be exercised.
- **BROKEN** is used only when the feature's *primary* path fails in code. Defects in secondary paths go in §13 and do not change the label.
- **Chapter labels may differ.** The chapter sections (4A–11) were written from code reading and sometimes say FULLY IMPLEMENTED for a code-complete path that has no tests. Where they differ, this matrix applies the stricter rule and governs.

Test column legend: **P** = policy unit tests (`tests/hr-domain.test.mjs`, `hr-field-control`, `hr-compensation-entry`, `hr-delete`, `hr-in-flight`, `hr-interview-attendance`); **S** = server-library tests with a fake Firestore (`hr-document-portal`, `hr-audit`, `hr-resume-and-safe-writes`, `email-inline-images`); **R** = renderer/letter/PDF/email tests (`hr-offer-letter`, `hr-offer-email`, `hr-interview-email`, `hr-interview-meeting`, `document-numbers`); **G** = greytHR suite; **—** = no automated test.

Permissions are written `Resource › Action` under the module `HR & Recruitment`. Every HR page also needs `View Module`.

### 4.2 Matrix

#### A. Planning, requirements and approvals

| ID | Feature | Route / entry | Key source | Collections | Permissions | Tests | Status | Main limitations | Detail |
|---|---|---|---|---|---|---|---|---|---|
| A1 | HR Dashboard | `/hr` | `src/components/hr/dashboard.tsx` | reads requirements, applications, interviews, offers, joinings | module only (`Dashboard › View` not enforced) | P | FULLY IMPLEMENTED | Browser aggregation of whole collections; permission not enforced | 4A F1 |
| A2 | My HR Tasks | `/hr/tasks` | `my-tasks.tsx` | reads | always allowed | — | PARTIALLY IMPLEMENTED | "Sent back" tile counts rejected requirements | 4A F10 |
| A3 | Manpower Planning | `/hr/manpower/planning` | `manpower-planning.tsx`; service plan functions | `hrManpowerPlans` | Manpower Planning › View/Add/Edit/Delete/Export | — | PARTIALLY IMPLEMENTED | No plan approval (status is a free dropdown); `Approve` never checked | 4A F2 |
| A4 | Project Manpower | `/hr/manpower/project` | `project-manpower.tsx` | plans, requirements, employees | Project Manpower › View/Export | P | FULLY IMPLEMENTED | Read-only; sanctioned strength summed across all financial years | 4A F3 |
| A5 | Requirement wizard (create, draft, submit) | `/hr/requirements/new`, `/[id]/edit` | `requirement-form.tsx`; `createRequirement`/`updateRequirement`/`submitRequirement` | `hrRequirements`, `hrCounters` | Requirements › Add/Submit (edit page has no `Edit` check) | P | PARTIALLY IMPLEMENTED | `projectHeadId` taken from a name field; edit drops `ctcAboveBand`; promised attachments absent | 4A F4 |
| A6 | Revising a rejected requirement | workspace / edit | `hr-policy.ts:421-423`; service `:759` | `hrRequirements` | Requirements › Edit | P | BROKEN | REJECTED is terminal, so every edit save fails; only an unchanged resubmission works | 4A.8, 7.12 |
| A7 | Requirement Register | `/hr/requirements` | `requirement-register.tsx` | `hrRequirements` | Requirements › View/Delete/Export | — | NOT VERIFIED (code complete) | `View All` not enforced; whole-collection load | 4A F5 |
| A8 | Requirement workspace (tabs and actions) | `/hr/requirements/[id]` | `requirement-workspace.tsx` | many | Requirements › Edit/Submit/Assign Recruiter/Hold/Resume/Cancel/Close | — | PARTIALLY IMPLEMENTED | Hold, close and cancel defects; JD and Documents tabs incomplete | 4A F6 |
| A9 | Recruiter assignment | workspace | `assignRecruiter` | `hrRequirements` | Requirements › Assign Recruiter | — | NOT VERIFIED (code complete) | — | 4A F7 |
| A10 | Hold / resume | workspace | `holdRequirement`/`resumeRequirement` | `hrRequirements` | Requirements › Hold/Resume | P | PARTIALLY IMPLEMENTED | Held days are credited only on resume, so the SLA job escalates held requirements | 4A F6 |
| A11 | Close requirement | workspace | `closeRequirement` | `hrRequirements` | Requirements › Close | P | PARTIALLY IMPLEMENTED | A draft can be closed; auto-FILLED skips closure details; deleted joinings are counted | 4A F6 |
| A12 | Cancel requirement | workspace | `cancelRequirement` (`service:1640-1724`) | requirements, applications | Requirements › Cancel | — | PARTIALLY IMPLEMENTED | **High defect**: a full cancel reclassifies OFFERED…JOINED applications; live offers and joinings are untouched | §13 H1 |
| A13 | Requirement approval (matrix, stages, inbox) | `/hr/approvals`, workspace | `hr-policy.ts` engine; `approval-inbox.tsx`; `settings-approvals.tsx` | `hrRequirements`, `hrRequirementApprovals` | Approvals › View + named approver (Approvals › Approve/Reject… never checked) | P | PARTIALLY IMPLEMENTED | No turnaround times (TAT), escalation or `requireAll`; Forward = Delegate; stage order not enforced by rules | 7.3 |
| A14 | Requirement SLA tracking and escalation | nightly `GET /api/hr/sla` | `src/app/api/hr/sla/route.ts`; `evaluateRequirementSla` | `hrEscalations`, `userNotifications` | cron (`CRON_SECRET` optional) | P | PARTIALLY IMPLEMENTED | Schedule not verified; holds not paused; escalations never shown in the UI | 4A F8, 11 |
| A15 | Reports and analytics (17 reports) | `/hr/reports`, `/hr/reports/[slug]` | `reports-hub.tsx` | reads | Reports › View/Export/View Sensitive Data | P | FULLY IMPLEMENTED | Salary hiding is UI-only; funnel undercounts late stages (§13 M9) | 4A F9 |
| A16 | Recruitment cost | workspace tab | `addRecruitmentCost` | `hrRecruitmentCosts` | Recruitment Cost › Add/Delete | P | PARTIALLY IMPLEMENTED | No edit; View/Edit/Export permissions unchecked | 4A F11 |
| A17 | Job description | workspace tab | `requirement-workspace.tsx:1085-1107` | `hrActivities` only | Job Descriptions › Edit | — | FRONTEND ONLY | "Save" writes only an activity entry; `jobDescriptions` is read-only in rules | 4A F12 |
| A18 | Requirement templates / bulk generation | none | `generateRequirementsFromTemplate` | `hrRequirementTemplates` | Requirements › Generate From Template (unchecked) | — | BACKEND ONLY | No UI; the rules make templates read-only | 4A F13 |
| A19 | Linked replacement requirement | none | `createReplacementRequirement` | `hrRequirements` | — | — | BACKEND ONLY | No UI caller | 4A F14 |
| A20 | Requirement attachments | wizard | — | — | — | — | FRONTEND ONLY | Upload promised by the wizard does not exist | 4A F16 |
| A21 | Duplicate and sanctioned-strength advisory checks | wizard | `hr-policy.ts`; service `:840-858` | plans, requirements | — | P | PARTIALLY IMPLEMENTED | Plan check ignores financial year and plan status, and takes the first match | 4A F15 |
| A22 | Reopen / auto-expire requirement | — | statuses declared only | — | Requirements › Reopen (unchecked) | — | NOT IMPLEMENTED | `REOPENED`/`EXPIRED` never written; `autoExpireAfterDays` has no consumer | 4A F17 |
| A23 | Manpower plan approval | — | — | — | Manpower Planning › Approve (unchecked) | — | NOT IMPLEMENTED | — | 7.7 |
| A24 | Job description approval/publishing | — | type only | `jobDescriptions` | Job Descriptions › Approve/Publish/Archive (unchecked) | — | NOT IMPLEMENTED | — | 7.7 |

#### B. Candidates and sourcing

| ID | Feature | Route / entry | Key source | Collections | Permissions | Tests | Status | Main limitations | Detail |
|---|---|---|---|---|---|---|---|---|---|
| B1 | Candidate Database | `/hr/candidates` | `candidate-database.tsx` | `candidates` | Candidates › View/Add/Export; Talent Pool › Add; Pre-Joining › Send Reminder | — | NOT VERIFIED (code complete) | Whole-collection load; `View All` unchecked | 5B F1 |
| B2 | Candidate profile (view) | `/hr/candidates/[id]` | `candidate-detail.tsx` | candidates, applications, interviews, offers | Candidates › View | — | NOT VERIFIED (code complete) | No history tab | 5B F2 |
| B3 | Candidate profile editing | — | `updateCandidate` (no caller) | `candidates` | Candidates › Edit (unchecked) | — | BACKEND ONLY | Profiles cannot be edited after creation | 5B F2 |
| B4 | Add candidate + duplicate detection | dialog | `addCandidate`; fingerprint policy | `candidates` | Candidates › Add | P | PARTIALLY IMPLEMENTED | Duplicate check is advisory, browser-only; an exact duplicate does not block saving | 5B F3 |
| B5 | Resume upload and storage | Add candidate dialog | `src/app/api/hr/resumes/*`, `hr-resume.ts` | Storage `hr-resumes/{org}/{id}` | Candidates › Upload Resume; download needs only `View Module` | S | PARTIALLY IMPLEMENTED | At creation only; no replace/remove; orphaned uploads remain | 5B F4 |
| B6 | Do-not-hire flag | candidate row | service | `candidates` | Candidates › Set Do Not Hire | — | PARTIALLY IMPLEMENTED | Blocks only new applications | 5B F5 |
| B7 | Talent Pool (+ matching) | `/hr/talent-pool` | `talent-pool.tsx` | `talentPools` | Talent Pool › View/Add/Remove/Export | P | PARTIALLY IMPLEMENTED | Two paths set stage TALENT_POOL without a pool entry; joiners never removed | 5B F6 |
| B8 | Employee referrals | `/hr/referrals` | `referrals.tsx` | `hrReferrals` | Referrals › Refer/View/Delete | — | PARTIALLY IMPLEMENTED | Submit and list only; no processing, conversion or reward (reward is a banner) | 5B F7 |
| B9 | Recruitment agencies (master) | `/hr/agencies` | `agencies.tsx` | `recruitmentAgencies` | Agencies › View/Add/Edit/Delete | — | NOT VERIFIED (code complete) | `Deactivate` unchecked; writes Firestore directly | 5B F8 |
| B10 | Agency performance | `/hr/agencies` | `refreshAgencyPerformance` | agencies, applications | Agencies › View Performance | — | BROKEN | No screen ever sets `agencyId` on an application, so figures stay 0 | 5B F8 |
| B11 | Candidate applications (several requirements per candidate) | pipeline / workspace | `createApplication` | `candidateApplications` | Pipeline › Add Candidate | — | PARTIALLY IMPLEMENTED | One live application per requirement (non-transactional; deleted rows block re-adding); no reassignment | 5B F9 |

#### C. Pipeline, selection and compensation

| ID | Feature | Route / entry | Key source | Collections | Permissions | Tests | Status | Main limitations | Detail |
|---|---|---|---|---|---|---|---|---|---|
| C1 | Recruitment pipeline board (manual moves) | `/hr/pipeline`, requirement tab | `pipeline-board.tsx`; `evaluateStageMove` | `candidateApplications` | Pipeline › View/Move Stage | P | PARTIALLY IMPLEMENTED | Gates are browser-only; moves out of JOINED/OFFER_ACCEPTED allowed; rules allow any stage write | 5B.2 |
| C2 | Automatic stage transitions | service | 15+ implicit setters | `candidateApplications` | — | P | PARTIALLY IMPLEMENTED | Implicit setters don't check the current stage; offer, joining and portal paths skip `stagesReached` | 5B.2 §3 |
| C3 | Screening / shortlisting | board dialog | `recordScreening` | applications | Pipeline › Screen | — | PARTIALLY IMPLEMENTED | No current-stage check; no exit reason recorded | 5B F11 |
| C4 | Exits, hold and resume | board | `ExitDialog`, `moveApplicationStage` | applications | Pipeline › Move Stage (Reject/Hold/Move To Talent Pool unchecked) | P | PARTIALLY IMPLEMENTED | No UI to resume ON_HOLD/TALENT_POOL/NO_RESPONSE; exit reason optional | 5B.2 §6 |
| C5 | Candidate selection (proposal) | `/hr/selection` | `selection-panel.tsx`; `createSelectionProposal` | `selectionProposals` | Selection › Add/Edit/Delete | — | PARTIALLY IMPLEMENTED | No stage, do-not-hire or existing-proposal checks; no withdraw/revise | 5B F12 |
| C6 | CTC calculation and band check | selection | `hr-policy.ts:1055-1141` | — | — | P | FULLY IMPLEMENTED | Monthly figure is display-only (annual ÷ 12); variance rounding edge | 5B F14 |
| C7 | Compensation (CTC) approval | `/hr/selection` | `actOnCompensationApproval` | `compensationApprovals`, proposals | named approver (Compensation Approvals › * unchecked) | P | PARTIALLY IMPLEMENTED | One fixed chain; stored band 0 skips approval; later stage resets the CTC; no stage move; no revise | 7.4 |
| C8 | Manual CTC entry when approval is off | `/hr/selection` | `enterCompensation` | approvals, proposals, applications | Selection › Add/Edit | P | FULLY IMPLEMENTED | Offer CTC not capped to the entered figure (§13 M12) | 5B F16 |
| C9 | Salary negotiation / counter-offer | — | — | — | — | — | NOT IMPLEMENTED | — | 5B F13 |

#### D. Interviews and Office Hub

| ID | Feature | Route / entry | Key source | Collections | Permissions | Tests | Status | Main limitations | Detail |
|---|---|---|---|---|---|---|---|---|---|
| D1 | Interview scheduling | `/hr/interviews` | `interview-panel.tsx`; `scheduleInterview` | `interviews`, applications | Interviews › Schedule | P, R | FULLY IMPLEMENTED | No clash, past-date or availability check; not transactional | 8A A |
| D2 | Panel assignment and per-person seating | schedule dialog | as D1; `hr-interview-meeting.ts` | `interviews` | Interviews › Schedule | P, R | PARTIALLY IMPLEMENTED | Panel can't be edited after scheduling; picker offers users who can't submit feedback | 8A B |
| D3 | Online / at-office / hybrid modes, venue and map link | schedule dialog | as D1 | `interviews` | — | P, R | FULLY IMPLEMENTED | Legacy phone/walk-in only displayed | 8A |
| D4 | Interview rounds configuration | Settings › Interviews | `interviews.rounds` | `hrSettings` | Settings › Edit | — | CONFIGURATION ONLY | The form uses a hard-coded list (`interview-panel.tsx:866`) | 8A L |
| D5 | Feedback and scorecard | `/hr/interviews/my` | `my-interviews.tsx`; `recomputeInterviewSummary` | `interviewFeedback`, applications | named panellist; My Interviews › Revise Feedback | P | FULLY IMPLEMENTED | Needs HR `View Module`; accepted in any status; no HR screen for written feedback | 8A C |
| D6 | My Interviews | `/hr/interviews/my` | `my-interviews.tsx` | reads | always visible | — | NOT VERIFIED (code complete) | Loads every interview, feedback and candidate into the browser; filtering is cosmetic | 8A H |
| D7 | Office Hub meeting per interview | schedule dialog | `hr-interview-meeting.ts`; `office-hub-service.ts` | `officeHubMeetings`, reminders | Office Hub rule exception `ohHrInterviewMeeting` | R | PARTIALLY IMPLEMENTED | One-way; no retry; organisation's Office Hub settings ignored; rule may be unpublished | 8A D |
| D8 | Google Meet link and Calendar event | via Office Hub | `office-hub-google*.ts`; `/api/office-hub/google/event` | Office Hub meeting | — | R | NOT VERIFIED (external) | Needs a connected Google account; a later link isn't written back; candidate invite shows the internal title and Office Hub link | 8A E |
| D9 | Candidate interview email and "send the link?" choice | schedule dialog | `hr-interview-email*.ts`; `office-hub-server.ts` | — | — | P, R | FULLY IMPLEMENTED | Sent only through an Office Hub meeting; delivery seen once during development, current version not re-observed | 8A F |
| D10 | Panel interview reminders | Office Hub | `reminderOffsets` → `officeHubReminders` → `/api/office-hub/cron` | Office Hub | — | R | PARTIALLY IMPLEMENTED | Needs a cron job not in the repo's scheduler script; candidate gets none | 8A G |
| D11 | Reschedule / cancel propagation | `/hr/interviews` | `rescheduleInterview`/`cancelInterview` | interviews, meeting | Interviews › Reschedule/Cancel | — | PARTIALLY IMPLEMENTED | Works only with a meeting; time-only changes; nobody told otherwise | 8A I |
| D12 | Interview attendance / no-show | — | — | — | — | — | NOT IMPLEMENTED | `NO_SHOW` never written for interviews | 8A J |
| D13 | Feedback reminders | Settings | `feedbackReminderHours`, `interviewFeedbackPending` | `hrSettings` | — | — | CONFIGURATION ONLY | Nothing reads them | 8A K |
| D14 | Interviewer availability / clash check | — | Office Hub availability API unused | — | — | — | NOT IMPLEMENTED | — | 8A.8 |

#### E. Offers, letters and candidate documents

| ID | Feature | Route / entry | Key source | Collections | Permissions | Tests | Status | Main limitations | Detail |
|---|---|---|---|---|---|---|---|---|---|
| E1 | Offer management (create, send, withdraw) | `/hr/offers` | `offer-panel.tsx`; `createOffer`/`sendOffer`/`withdrawOffer` | `offers`, proposals | Offers › Add/Send/Withdraw | P | PARTIALLY IMPLEMENTED | No revise/re-issue; `ctcBreakup`/`specialConditions` never collected; withdraw leaves proposal and application at OFFERED | 4B F1 |
| E2 | Offer approval (release) | `/hr/offers` | `approveOffer`; `canReleaseOffer` | `offers` | named approver / Offers › Approve | P | PARTIALLY IMPLEMENTED | Approve only (no reject/remarks); not in inbox; letter editable after approval | 7.5 |
| E3 | Offer letter generation (template, tokens, page setup, lock on send) | `/hr/offers/[id]/print` | `hr-offer-letter.ts`; `letter-workspace.tsx`; `offer-letter-editor.tsx` | `offers.letter`, `hrSettings` | Offers › View + salary or edit rights | R | FULLY IMPLEMENTED | No version history; conditions/breakup have no token | 4B F2 |
| E4 | Letter numbering (FY series) | letter save | `hrCounters` allocation | `hrCounters` | — | R | FULLY IMPLEMENTED | Numbers allocated before the document exists, leaving gaps on failure | 4B.4b |
| E5 | Salary annexure / CTC breakup in letter | — | — | — | — | — | NOT IMPLEMENTED | No token, no annexure page | 4B F2 |
| E6 | Letter revision history / re-issue | — | — | — | — | — | NOT IMPLEMENTED | — | 4B |
| E7 | Authorised signatory | template | signatory block text in template | `hrSettings` | Settings › Edit | R | FULLY IMPLEMENTED | Text only; no signature image or e-sign (NOT IMPLEMENTED) | 4B F2 |
| E8 | Letter PDF | email routes | `hr-offer-letter-pdf.ts` (pdf-lib) | — | — | R | FULLY IMPLEMENTED | Email attachment only, never stored; Helvetica (`₹`→"Rs.", non-Latin→"?") | 4B F3 |
| E9 | Offer email (auto on send, resend) | `/hr/offers` | `/api/hr/offer/email`; `hr-offer-email.ts`; `hr-email-frame.ts` | `offers` | Offers › Send | R, S | NOT VERIFIED (external) | Route untested; fails for ACCEPTED offers | 4B F4 |
| E10 | Candidate offer portal (view / accept / decline) | `/offer/[token]`, `/api/hr/offer` | `src/app/api/hr/offer/route.ts` | offers, joiningRecords, preJoining, applications | token | P | PARTIALLY IMPLEMENTED | No HR notification or counter refresh; expires at the start of the validity day; acceptance not atomic; "portal off" not enforced | 4B F5 |
| E11 | HR-recorded acceptance / decline | `/hr/offers` | `acceptOffer`/`rejectOffer` | offers, joining, applications | Offers › Record Response | P | NOT VERIFIED (code complete) | Auto document-link email needs a different right | 4B F6 |
| E12 | Offer expiry | nightly job | `sla/route.ts:201-229` | `offers` | cron | P | PARTIALLY IMPLEMENTED | Expires a day late; no activity entry or counter refresh; schedule unverified | 11 #15 |
| E13 | Appointment letter generation | `/hr/joining/[id]/print` | `appointment-letter-page.tsx`; `hr-offer-letter.ts` | `joiningRecords`, `hrCounters` | Joining › View + Joining rights or salary | R | FULLY IMPLEMENTED | — | 4B F7 |
| E14 | Appointment letter email (PDF) | letter page, Joining row | `/api/hr/appointment/email` | `joiningRecords` | any of 5 Joining actions | R | NOT VERIFIED (external) | Route untested | 4B F7 |
| E15 | Candidate acknowledgement / signed copy | portal | `declaration`, `signedOfferUrl` | `offers` | token | — | PARTIALLY IMPLEMENTED | Signed copy is a URL text field never displayed to HR | 4B F13 |
| E16 | Document checklist configuration | Settings › Documents | `settings-documents.tsx`; `hr-document-portal.ts` | `hrSettings` | Settings › Edit | S | FULLY IMPLEMENTED | — | 4B F8 |
| E17 | Employment-type-specific documents (`appliesTo`) | checklist | `hr-document-portal*.ts` | `hrSettings` | — | S | PARTIALLY IMPLEMENTED | "Add standard checklist" ignores `appliesTo` | 4B F8 |
| E18 | Candidate document management (HR page) | `/hr/documents/[candidateId]` | `candidate-documents-page.tsx`; `/api/hr/documents/*` | `preJoining`, `candidates.documentPortal`, Storage | Pre-Joining › View/Upload/Verify/Waive/Send Reminder | S | FULLY IMPLEMENTED | Removed requests leave files in Storage | 4B F9 |
| E19 | Candidate document upload portal | `/documents/[token]` | `document-portal-page.tsx`; portal/upload/files routes | as E18 | token | S | FULLY IMPLEMENTED | No rate limit; whole body buffered before checks; magic bytes only, no AV scan | 4B F10 |
| E20 | Document verification | HR page | verify/reject/re-upload/waive | `preJoining` | Pre-Joining › Verify/Waive | S | FULLY IMPLEMENTED | Candidate not told when re-upload is requested | 4B F11 |
| E21 | Document upload-link email | dialogs; auto on acceptance | `/api/hr/documents/email` | `candidates.documentPortal` | Pre-Joining › Send Reminder | S, R | NOT VERIFIED (external) | — | 4B F12 |
| E22 | Pre-joining list | `/hr/pre-joining` | `joining-panel.tsx` | `preJoining`, `joiningRecords` | Pre-Joining › View | P | FULLY IMPLEMENTED | Readiness computed three ways; nightly job overwrites it with legacy logic (§13 M26) | 8C Card 2 |

#### F. Joining, onboarding, employee master and greytHR

| ID | Feature | Route / entry | Key source | Collections | Permissions | Tests | Status | Main limitations | Detail |
|---|---|---|---|---|---|---|---|---|---|
| F1 | Joining confirmation + employee creation | `/hr/joining` | `confirmJoining` (`service:4378-4527`) | `joiningRecords`, `employees`, `hrCounters`, applications, requirements | Joining › Confirm Joining (`Create Employee` never checked) | — | PARTIALLY IMPLEMENTED | Firestore employee only (no login, no greytHR); not transactional; no code uniqueness | 8C Card 4 |
| F2 | Postpone / did not join / offer cancelled | `/hr/joining` | `postponeJoining`/`markNotJoined` | `joiningRecords`, applications | Joining › Postpone (gates all three) | — | NOT VERIFIED (code complete) | `Mark Not Joined` never checked; a cancelled joining can be revived | 8C §B |
| F3 | Onboarding checklist | `/hr/joining` | `updateOnboardingStep` | `joiningRecords.onboarding` | Joining › Manage Onboarding | — | PARTIALLY IMPLEMENTED | Seven manual ticks; no step triggers anything | 8C Card 3 |
| F4 | Employee code generation | joining dialog | `nextEmployeeCode` (`service:398-412`) | `hrCounters` | — | — | PARTIALLY IMPLEMENTED | Start number used only for the first code; no uniqueness check; a typed code bypasses the counter | 8C Card 5 |
| F5 | Internal joining reminders | nightly job | `sla/route.ts:231-300`; `dueJoiningReminders` | `joiningRecords`, `userNotifications` | cron | P | PARTIALLY IMPLEMENTED | Staff only; schedule unverified | 8C Card 6 |
| F6 | Joining approval | — | — | — | — | — | NOT IMPLEMENTED | — | 7.6 |
| F7 | App login creation at joining | — | — | — | — | — | NOT IMPLEMENTED | Separate manual Add User flow; HR-created employees absent from its picker | 8C Card 9 |
| F8 | greytHR read sync into the employee master | `/employee/sync` etc. | `src/lib/greythr-*.ts`; `/api/greythr/*` | `employees`, `employeeSensitive`, rosters | Employee module permissions | G | FULLY IMPLEMENTED | One-way read; automatic schedule off by default; legacy salary action unauthenticated (§10) | 8C Card 7 |
| F9 | greytHR employee creation / write-back | — | none (HTTP client allows only GET/POST; POSTs are token and `/hr/v2/lov`) | — | — | — | NOT IMPLEMENTED | Joiners must be keyed into greytHR by hand | 8C Card 8 |
| F10 | HR joiner ↔ greytHR employee linking / reconciliation | — | display-time match by `employeeNo` only | — | — | — | NOT IMPLEMENTED | greytHR sync creates a second `employees` document | 8C §7 |
| F11 | Editing HR-created employees in Manage Employee | `/employee/manage` | `employee/manage/page.tsx:351,368` | `employees` | Employee module | — | BROKEN | Doc id is auto-generated but `employeeId` holds the code, so Edit/Delete miss | 8C B3 |

#### G. Settings, security, audit and automation

| ID | Feature | Route / entry | Key source | Collections | Permissions | Tests | Status | Main limitations | Detail |
|---|---|---|---|---|---|---|---|---|---|
| G1 | HR Settings hub (14 tabs) | `/hr/settings` | `settings-hub.tsx` + 9 sub-components | `hrSettings/{org}` | Settings › View/Edit (10 `Manage …` actions unchecked) | P, S, R | PARTIALLY IMPLEMENTED | Several settings unused (G4, G6, G9–G12); tabs share one draft (Inferred) | 9 |
| G2 | Masters (grades, designations, qualifications, skills, pool categories, senior grades, CTC bands) | Settings › Masters | `settings-masters.tsx` | `hrSettings.masters` | Settings › Edit | — | NOT VERIFIED (code complete) | Bands unvalidated (min > max saves); a list can't be emptied | 9 |
| G3 | Form field control (32 forms, 211 fields, 41 locked) | Settings › Form fields | `hr-field-control.ts`, `hr-fields/*` | `hrSettings.fields` | Settings › Edit | P | FULLY IMPLEMENTED | Enforced in the browser; the service re-checks only the requirement form | 9 |
| G4 | Approval settings (switches, matrix, chains, actions) | Settings › Approvals | `settings-approvals.tsx` | `hrSettings.approvals`… | Settings › Edit | P | PARTIALLY IMPLEMENTED | `tatHours`/`defaultStageTatHours` unused; fast-track is a badge | 9 |
| G5 | CTC rules (tolerance, below-band) | Settings › CTC rules | service | `hrSettings.compensation` | Settings › Edit | P | FULLY IMPLEMENTED | — | 9 |
| G6 | SLA and escalation settings | Settings › SLA | sla route | `hrSettings.sla` | Settings › Edit | P | PARTIALLY IMPLEMENTED | Emptied ladder replaced by the default; audiences mapped to hard-coded role names | 9 |
| G7 | Letter and email settings (offer, appointment) | Settings › Offers/letters | `settings-offer-*.tsx` | `hrSettings.offers` | Settings › Edit | R | FULLY IMPLEMENTED | Portal switch only removes the link from the email | 9 |
| G8 | Document and portal settings | Settings › Documents | `settings-documents.tsx` | `hrSettings.documents` | Settings › Edit | S | FULLY IMPLEMENTED | Empty-checklist behaviour differs by path | 9 |
| G9 | Interview settings (Office Hub, candidate email) | Settings › Interviews | `settings-interview-*.tsx` | `hrSettings.interviews` | Settings › Edit | P, R | PARTIALLY IMPLEMENTED | Rounds and feedback reminder unused | 9 |
| G10 | Referral settings | Settings › Referrals | `settings-hub.tsx` | `hrSettings.referrals` | Settings › Edit | — | PARTIALLY IMPLEMENTED | Reward amount and days are display-only | 9 |
| G11 | Notification switches (21) | Settings › Notifications | `notifyHr` | `hrSettings.notifications` | Settings › Edit | — | PARTIALLY IMPLEMENTED | `requirementSubmitted`, `interviewFeedbackPending` have no sender | 9, 11.3 |
| G12 | Employee code settings | Settings › General | `nextEmployeeCode` | `hrSettings.general` | Settings › Edit | — | PARTIALLY IMPLEMENTED | Start number ignored once the counter exists | 9 |
| G13 | Permission catalogue (21 resources, 133 actions) | User Roles | `src/lib/permissions.ts:333-404` | `roles`/`users` | — | — | PARTIALLY IMPLEMENTED | About 40–50 actions never checked anywhere | 10 |
| G14 | Page gates | all HR pages | `module-layout-shell.tsx:117-196` | — | per page | — | NOT VERIFIED (code complete) | Client-side only, not a data boundary | 3(a), 10 |
| G15 | Department / project data scoping | — | — | — | — | — | NOT IMPLEMENTED | Every screen loads whole organisation collections | 10 |
| G16 | Salary visibility (masking) | UI | `canViewSalary` (`use-hr-config.ts:175-179`) | — | Selection/Reports › View Sensitive Data | P | FRONTEND ONLY | All CTC fields readable by any module user | 10 |
| G17 | Firestore rules for HR (23 collections) | `firestore.rules:1050-1510` | rules + `tests/firestore-rules/stage2-hr.test.mjs` | all | — | not run (needs emulator) | PARTIALLY IMPLEMENTED | Workflow transitions, approver order and CTC caps not enforced; production differs from repo | 10, 6.10 |
| G18 | Storage rules for HR files | `storage.rules:126-135,174` | — | `hr-resumes/**` | — | — | NOT VERIFIED (code complete) | Closed to browsers; served via API | 10 |
| G19 | Server-side route authorisation | 14 HR routes | `access-control-server.ts` | — | per route | — | PARTIALLY IMPLEMENTED | `/api/hr/sla` open when `CRON_SECRET` unset; resume download needs only `View Module` | 3(c), 10 |
| G20 | Public candidate portal security | 2 portals | token routes | — | token | S | PARTIALLY IMPLEMENTED | 192-bit tokens, expiry and revocation work; no rate limit, AV scan or noindex | 10 |
| G21 | Double-submit guard | all service mutations | `hr-in-flight.ts` | — | — | P | PARTIALLY IMPLEMENTED | One browser tab only; no transactions | 2.6 |
| G22 | Audit history (`hrActivities` + central `userLogs`) | requirement Activity tab; Application Update Status; Settings › Audit Logs | `hr-audit.ts`, `hr-activity-server.ts`, `logHrActivity` | `hrActivities`, `userLogs` | — | S | PARTIALLY IMPLEMENTED | Raw values stored (masked only on display); `userLogs` readable by all signed-in users; history before 2026-12-19 not backfilled | 10 |
| G23 | Deleted records and restoration | Settings › Deleted records | `hr-delete.ts`, `hr-delete-button.tsx` | all (soft delete) | each resource's `Delete` | P | FULLY IMPLEMENTED | Blockers enforced in the browser only; removed pre-joining rows have no restore screen | 10 |
| G24 | In-app and push notifications (19 events) | service | `notifyHr` → `dispatchNotification` | `userNotifications` | — | — | PARTIALLY IMPLEMENTED | Sent from the acting user's browser; portal actions notify nobody | 11 |
| G25 | Email infrastructure (SMTP, shared frame, inline logo) | routes | `mail.ts`, `hr-email-frame.ts`, `email-inline-images.ts` | — | — | S, R | FULLY IMPLEMENTED | Delivery is external; dev emails carry localhost links | 8B |
| G26 | Scheduled jobs (`hr-sla`, Office Hub cron) | Cloud Scheduler | `scripts/setup-cloud-scheduler.sh`; `vercel.json` | — | `CRON_SECRET` | — | NOT VERIFIED (external) | Whether the jobs and secret exist in production is unknown; the Office Hub cron is not in the script | 11 |

---

### 4A. Manpower planning, requirements, register, dashboard and reports

**Scope.** HR Dashboard (`/hr`), Manpower Planning, Project Manpower, the requirement wizard, register and workspace (with its actions), requirement SLA and escalation, Reports, and My HR Tasks. Also covered: the smaller features these screens contain (recruitment cost, job description tab, templates, replacement requirements, duplicate and plan checks, attachments).
**Baseline.** Repo at HEAD `e75c8842` (2026-12-19). Next.js 16.4.6 App Router. All requirement writes run **in the browser** through the Firestore client SDK, under the signed-in user's security rules (`src/lib/hr-requirement-service.ts:1` `'use client'`, header note at `:121-134`). The only server code in this scope is the SLA cron `src/app/api/hr/sla/route.ts`, which uses the Admin SDK.
**Evidence labels.** **Confirmed (code)**: read in source. **Inferred**: deduced from several code facts. **Not verified at runtime**: no app run, network call or emulator run was made (read-only audit). The repo `firestore.rules` is partial compared with production, and some HR rule changes are unpublished. Every rule statement below therefore describes the **repo** rules.

#### 4A.1 Component map

```mermaid
flowchart LR
  subgraph Browser["Browser (React client components)"]
    D[dashboard.tsx /hr]
    MP[manpower-planning.tsx]
    PM[project-manpower.tsx]
    RF[requirement-form.tsx wizard]
    RR[requirement-register.tsx]
    RW[requirement-workspace.tsx]
    RH[reports-hub.tsx]
    MT[my-tasks.tsx]
    AI[approval-inbox.tsx - see section 7]
    CFG[use-hr-config.ts: useHrConfig / useHrCollection / useHrPermissions]
    SVC[hr-requirement-service.ts - client SDK writes]
    POL[hr-policy.ts - pure rules, unit-tested]
  end
  subgraph Firestore
    REQ[(hrRequirements)]
    APR[(hrRequirementApprovals)]
    PLN[(hrManpowerPlans)]
    CST[(hrRecruitmentCosts)]
    ACT[(hrActivities)]
    ESC[(hrEscalations)]
    CNT[(hrCounters)]
    SET[(hrSettings)]
    KIDS[(candidateApplications / offers / joiningRecords ...)]
  end
  CRON["GET /api/hr/sla (Admin SDK, daily 01:00)"]
  D & PM & RR & RH & MT -->|onSnapshot whole org| CFG
  CFG --> REQ & PLN & KIDS & CST
  RF & RW & MP --> SVC
  AI --> SVC
  SVC --> POL
  SVC --> REQ & APR & PLN & CST & ACT & CNT
  SVC -->|refreshRequirementCounters| REQ
  KIDS -.child steps call refresh.-> SVC
  CRON --> REQ & ESC & KIDS
```

**Data access pattern (Confirmed, code).** Every screen subscribes to whole collections for the organisation and filters in memory: `useHrCollection` runs an `onSnapshot` with `where('organizationId','==',org)` and drops records with `isDeleted === true` (`src/components/hr/use-hr-config.ts:224-249`). The organisation falls back to `'default'` when the user document has none (`use-hr-config.ts:53-55`). Reference data (settings, departments, projects, users) is read once per screen (`use-hr-config.ts:67-162`). Firestore holds no server-side aggregates or queries for these screens.

#### 4A.2 Feature cards

##### F1. HR Dashboard
| Field | Detail |
|---|---|
| Purpose | Management overview: positions needed, where, and what is blocking them. |
| Existing functionality | Department and project filters. 12 figure tiles: open requirements, positions required/filled/balance, critical, pending approval, recruitment in progress, offers released, joining awaited, over SLA, joining this month, offer rejections. Pipeline bars, fulfilment %, action centre (critical, pending approval, over SLA, joining awaited, approved with no recruiter). Latest 6 open requirements. Hiring funnel with average time-to-hire. Ageing buckets. Balance by department and by project. Recruiter workload. |
| Route | `/hr` → `src/app/(protected)/hr/page.tsx` → `HrDashboard` |
| Source | `src/components/hr/dashboard.tsx:111-621`. Subscriptions `:114-117`. Stats `:141-192`. Funnel `:194`. Time-to-hire `:196-210`. Ageing `:247-266`. Workload `:268-276`. Tiles `:294-307`. Action centre `:320-326` |
| Backend | None. Browser-side aggregation over `hrRequirements`, `candidateApplications`, `offers` and `joiningRecords`. Uses policy helpers `summarizeRequirementFill` (`hr-policy.ts:726`), `evaluateRequirementSla` (`:1534`), `summarizeHiringFunnel` (`:1930`), `summarizeRequirementAgeing` (`:1633`) and `averageTimeToHire` (`:2071`). |
| Collections | Read only: `hrRequirements`, `candidateApplications`, `offers`, `joiningRecords`, `hrSettings` |
| Roles & permissions | The page is always reachable for holders of `HR & Recruitment` › `View Module`: the shell exempts `/hr` (`module-layout-shell.tsx:125`). `Dashboard › View`, `View Financial Values`, `View Organization Totals` and `Export` (`permissions.ts:335`) are **not checked** on this page. `Requirements › Add` only shows the "New requirement" button (`dashboard.tsx:290`). |
| Status | **FULLY IMPLEMENTED.** A read-only view that is complete in code, and its policy maths is unit-tested (`tests/hr-domain.test.mjs`: fill, ageing, funnel, time-to-hire). Not verified at runtime. |
| Known limitations | Org-wide figures are shown to every module user, with no department scoping. Fill and balance use the **stored** counters (`joinedCount`, etc.), not the child records (`:144-153`). Ageing runs from `createdAt`, while the SLA runs from approval. Full collection reads on every visit. |
| Dependencies | Counter refresh (§4A.5), SLA policy, Reports (`/hr/reports/sla` link). |

##### F2. Manpower Planning
| Field | Detail |
|---|---|
| Purpose | Sanctioned strength per (department **or** project) × designation for a financial year. It is the ceiling that the requirement approval matrix checks against. |
| Existing functionality | Filters for financial year, department and project. Table columns: sanctioned, on roll, planned +, vacancy, live "under recruitment", critical gap, position status, fulfilment meter. Add/Edit dialog, soft delete, Excel export. The status (`Draft/Approved/Revised/Closed`) is picked freely in the dialog (`manpower-planning.tsx:587-591`). |
| Route | `/hr/manpower/planning` |
| Source | `src/components/hr/manpower-planning.tsx`. Open positions per key `:85-98`. Rows `:100-122`. `PlanDialog` `:363+` (save `:416`). Policy `summarizeManpowerPosition` `hr-policy.ts:833-869`. Service `upsertManpowerPlanUnguarded` `hr-requirement-service.ts:4853-4910`. Field control `src/lib/hr-fields/manpower.ts`. |
| Backend | Browser: `upsertManpowerPlan` (addDoc/updateDoc plus an `hrActivities` entry). Validates designation, department-or-project, and that strength is not negative (`:4873-4877`). |
| Collections | `hrManpowerPlans` (r/w), `hrRequirements` (r), `hrActivities` (w) |
| Roles & permissions | `Manpower Planning › View` (page gate), `Add`, `Edit`, `Delete`, `Export` (`manpower-planning.tsx:208-271`). Repo rule: create needs `Add`, update needs `Edit`, delete is a soft-delete step (`firestore.rules:1277-1282`). `Manpower Planning › Approve` exists (`permissions.ts:336`) but is **never used**. |
| Status | **PARTIALLY IMPLEMENTED.** Plan line CRUD works end to end. There is **no plan approval**: `approvedBy`/`approvedAt` (`hr-requirement.ts:155-157`) are never written, and the status is typed in freely. `planNumber` (HR-MPP) is never allocated. |
| Known limitations | Existing strength is entered by hand, not read from the employee master (deliberate, `:52-57`). The under-recruitment key `projectId‖departmentId + designation` (`:94`) misses department-plan matches for requirements that also carry a project. Consumers ignore plan status (Draft counts as sanction) and financial year (see F4). |
| Dependencies | Used by `evaluateAgainstManpowerPlan` (approval routing), Project Manpower and the planned-vs-actual report. |

##### F3. Project Manpower
| Field | Detail |
|---|---|
| Purpose | Per-project position: sanctioned vs on roll vs under recruitment vs offered vs awaiting joining, plus the critical shortage. |
| Existing functionality | Project cards ranked by critical shortage, project picker, designation drill-down table, export. |
| Route | `/hr/manpower/project` |
| Source | `src/components/hr/project-manpower.tsx:48-393`. Row assembly `:59-157`. Rollup `:160-182`. Export `:268-273` |
| Backend | None, all derived in the browser. Plans (non-Closed, with a project) give sanctioned and existing `:96-102`. Open requirements give balance `:104-124`. SENT/VIEWED offers `:126-131`. Pending joinings `:140-145`. |
| Collections | Read: `hrManpowerPlans`, `hrRequirements`, `offers`, `joiningRecords`, `projects` |
| Roles & permissions | `Project Manpower › View` (gate), `Export` (`:268`) |
| Status | **FULLY IMPLEMENTED** as a read-only view. `summarizeManpowerPosition` is tested (`tests/hr-domain.test.mjs` "the spec section 61 project example"). Not verified at runtime. |
| Known limitations | Plan lines from **all financial years** are summed (`:96-102`), so several FY lines double the sanction. For a designation with no plan, the "sanctioned" figure is borrowed from only the first open requirement (`:123`). Department-scope plans are excluded. |
| Dependencies | F2, counter sync. |

##### F4. Manpower requirement wizard (create, draft, edit, submit)
| Field | Detail |
|---|---|
| Purpose | Raise a requisition (spec §5–11) with a permanent number, then save it as a draft or submit it for approval. |
| Existing functionality | Five steps (`requirement-form.tsx:84-90`). (1) **Requirement**: date, department, project/site/location (auto-filled from the project), requesting manager (defaults to the user), owner, type, reason, replaced employee and last working date. (2) **Position**: designation, job title, grade, quantity, employment type, reporting to, joining date, priority, shift, travel, gender with justification, age range, experience min/max, qualification, specialisation. (3) **Skills**: comma lists. (4) **Budget**: expected CTC; band min/max and maximum approved CTC are shown only with salary visibility; cost centre; budget available. Live CTC band check (`:504-513`, UI `:1387-1470`). (5) **Justification**. Each step is gated by `stepProblem` (`:713-803`). An advisory duplicate warning needs a checkbox before submit (`:516-529`, `:1086-1112`, `:807`). A live sanctioned-strength hint comes from `evaluateAgainstManpowerPlan` (`:533-555`). "Save draft" and "Submit request" both go through `persist` (`:648-704`). `createdIdRef` stops a retry from creating duplicate drafts (`:313-318`). Edit mode loads the record (`:344-416`) and refuses anything not `DRAFT`/`REJECTED` (`:868-890`). |
| Routes | `/hr/requirements/new`; `/hr/requirements/[requirementId]/edit` |
| Source | Form above. Field control `src/lib/hr-fields/requirement.ts:13-83` (locked: department, type, replaced employee, designation, quantity, gender justification). Service `createRequirementUnguarded` `hr-requirement-service.ts:677-742`, `updateRequirementUnguarded` `:751-794`, `validateRequirementInput` `:627-668`. |
| Backend | Browser only. **Create**: validates (`:683`), computes the CTC band check (`:686-692`), and in a transaction allocates `HR-REQ-<FYstart>-NNNNN` from `hrCounters/{org}__requirement__{FY}` (`:694-699`; format `hr-policy.ts:74-78`). It writes `status:'DRAFT'`, zeroed counters, `slaTargetDays` from priority, `budget.ctcAboveBand` and `ctcVariancePercent` (`:701-727`), then logs an `hrActivities` entry (`:731-739`). **Update**: refuses terminal statuses (`:759-761`). Outside DRAFT/REJECTED it freezes quantity, designation, grade, employment type, department and type (`:766-778`). The patch is written **without re-validation** (`:780-783`). |
| Collections | `hrRequirements`, `hrCounters`, `hrActivities`, `hrSettings` (r), `hrManpowerPlans` (r), `employees` (r, replacement picker), `departments`/`projects`/`users` (r) |
| Roles & permissions | New: page gate `Requirements › View` (prefix match `module-layout-shell.tsx:160`) **and** `Requirements › Add` (`requirement-form.tsx:892-898`). Edit page: **no `Edit` check** in the UI. Repo rule: create needs `Add`, `createdBy` = me and `status=='DRAFT'` (`firestore.rules:1263-1264`). Update needs any "requirement writer" action (`:1212-1216`). Salary visibility comes from `canViewSalary` (`use-hr-config.ts:176-179`). |
| Status | **PARTIALLY IMPLEMENTED.** Create, draft save, draft edit and submit work in code. Revising a **rejected** requirement is broken: the form and workspace offer Edit (`requirement-workspace.tsx:366-374`, form `:868`), but REJECTED is terminal (`hr-policy.ts:421-423`), so `updateRequirement` throws (`hr-requirement-service.ts:759-761`). The form's submit always updates first (`requirement-form.tsx:660`). |
| Known limitations | (a) A **new** draft cannot be saved incomplete: create runs the full validation (`:683`), so "Save draft" needs every required field. (b) An edit replaces the whole `budget` map without `ctcAboveBand`/`ctcVariancePercent` (`requirement-form.tsx:564-572`), and nothing recomputes them, so custom matrix rules on `ctcAboveBand` (`approvalContextFor` `:823`) mis-route. (c) A priority change after creation leaves `slaTargetDays` stale (`:723` vs `:951-952`). (d) Duplicate "Link" is not implemented: only acknowledge or continue, and `linkedRequirementIds` is set only by the unused replacement function. (e) The duplicate acknowledgement is UI-only; the service does not check it. (f) `projectHeadId` is taken from `project.siteInCharge` (`requirement-form.tsx:587`), which stores a person's **name**, not a user id (`src/components/settings/projects/project-dialogs.tsx:35-48`). See bug B1. (g) A non-salary user still sees the variance % text and, when editing, the stored expected CTC. (h) The text "will route through Finance and management" (`:1452`) appears even though the default matrix has no `ctcAboveBand` rule. |
| Dependencies | HR settings (field control, SLA targets, CTC bands, approvals toggle), manpower plans, the approval engine (§7). |

##### F5. Requirement Register
| Field | Detail |
|---|---|
| Purpose | Every requisition with fill, SLA and status. Entry point to the workspace. |
| Existing functionality | Banner with 6 figures (requirements, positions required/joined/balance, critical, over SLA) `:482-489`. Panels for fulfilment, SLA health and recruitment focus. Tabs All/Open/Critical/Overdue/Filled (`:83-89`). Search plus 6 filters: department, project, status or status group, priority, type, recruiter (`:223-256`). Overdue rows sort first (`:259-263`). Excel export of the visible rows (`:451-475`). Soft delete per row. A `scope` prop (`all/open/mine/overdue/unassigned`) exists (`:56`, `:205-222`). Inferred: only the default `all` is routed. |
| Route | `/hr/requirements` |
| Source | `src/components/hr/requirement-register.tsx:138-775` |
| Backend | None. Fill comes from **stored** counters (`:165-172`). SLA is computed on the fly (`:173-179`). Terminal rows display Filled/Closed (`shownSla` `:72-76`). |
| Collections | Read `hrRequirements`. Delete goes through `deleteHrRecord` (soft delete, `hr-requirement-service.ts:5000-5038`). |
| Roles & permissions | `Requirements › View` (gate), `Add`, `Export`, `Delete` (`:297-299`). `Requirements › View All` (`permissions.ts:340`) is **not enforced**: every viewer sees every requirement, and the repo read rule is any module user (`firestore.rules:1262`). |
| Status | **FULLY IMPLEMENTED** (read, filter, export, delete). Not verified at runtime. |
| Known limitations | The `overdue` scope filter and the export "SLA" column use the raw SLA state, which includes closed rows (`:216`, `:471`). The export header "Requested Qty" holds the *effective* required count (`:462`). |
| Dependencies | Counter sync, SLA policy. |

##### F6. Requirement workspace (`/hr/requirements/[requirementId]`)
| Field | Detail |
|---|---|
| Purpose | Control centre for one requirement (spec §16). |
| Existing functionality | **Header**: number, quantity × designation, the stats Required/Joined/Offer accepted/Offered/In pipeline/Balance (`requirement-workspace.tsx:350-362`), badges, SLA chip, fill bar, alerts (hold, rejected reason, "fulfilled – close now") `:491-518`. **Actions** (`:364-459`): Edit and Submit (DRAFT/REJECTED), Assign recruiter (APPROVED/RECRUITER_ASSIGNMENT_PENDING), Reassign, Hold (recruiting), Resume (ON_HOLD), Close and Cancel (any non-terminal), Delete. **14 tabs** (`:521-548`): Overview (details, budget masked by `SensitiveMoney`, skills, justification, talent-pool matches with "Add" → `createApplication` `:662-694`); Job description (F12); Candidates list; Pipeline, Interviews, Selection, Offers and Joining (embedded panels from other screens `:774-792`); Documents (F16); Communication (comments as `hrActivities` with `action:'Comment'` `:317-332`, `:824-851`); Approvals trail (`:854-921`); Activity log (`:924-945`); Cost (F11); Notes (`updateRequirement({notes})` `:312-315`). |
| Source | `src/components/hr/requirement-workspace.tsx:132-1719`. Dialogs: Assign `:1142-1265`, Hold `:1267-1349`, Close `:1351-1479`, Cancel `:1481-1611`, Cost `:1613-1719`. Field control `src/lib/hr-fields/requirement-actions.ts`. |
| Backend | Browser service calls: `submitRequirement`, `assignRecruiter`, `holdRequirement`, `resumeRequirement`, `closeRequirement`, `cancelRequirement`, `recordRecruitmentCost`, `updateRequirement`, `logHrActivity`, `createApplication` (imports `:69-81`). Each is wrapped by `guardInFlight`, which de-duplicates identical concurrent calls (`hr-requirement-service.ts:5092-5133`; `tests/hr-in-flight.test.mjs`). |
| Collections | 9 live org-wide subscriptions (`:138-146`): `hrRequirements`, `candidateApplications`, `offers`, `joiningRecords`, `hrRequirementApprovals`, `hrActivities`, `hrRecruitmentCosts`, `talentPools`, `candidates` |
| Roles & permissions | `Requirements › Edit` (Edit button, Notes), `Submit`, `Assign Recruiter`, `Hold`, `Resume`, `Close`, `Cancel`, `Delete` (via `HrDeleteButton`). `Pipeline › Add Candidate`, `Pipeline › Delete`. `Job Descriptions › Edit`. `Recruitment Cost › Add`/`Delete`. Salary display uses `canViewSalary`. |
| Status | **PARTIALLY IMPLEMENTED.** Status per action: Assign recruiter = FULLY. Hold/resume = PARTIAL (B5). Close = PARTIAL (B6, B7). Cancel = PARTIAL / BROKEN for full cancellation after joinings (B4). Comments and notes = FULLY. JD = PARTIAL. Documents = FRONTEND ONLY. |
| Known limitations | Loads all org records of 9 collections to show one requirement. Close and Cancel buttons show for DRAFT and pending statuses too (`canAct` `:334`). The "Returned" banner shows only for REJECTED; send-back remarks on a DRAFT appear only in the trail. |
| Dependencies | Approval engine, pipeline/offer/joining panels (§5B, §4B, §8C), counter sync. |

##### F7. Recruiter assignment
| Field | Detail |
|---|---|
| Purpose | Name primary and secondary recruiters and a target closure date. Opens the requirement for sourcing. |
| Existing functionality | The dialog lists **all active users** (`requirement-workspace.tsx:1239-1253`). The target date defaults to today plus the priority's SLA days (`:1163-1170`). |
| Source / backend | `assignRecruiterUnguarded` `hr-requirement-service.ts:1471-1528`: refuses terminal statuses, needs a primary recruiter, and sets `OPEN` only when the status is APPROVED/RECRUITER_ASSIGNMENT_PENDING (`:1490-1499`). Logs activity and sends the `recruiterAssigned` notification. |
| Collections | `hrRequirements`, `hrActivities`, notifications |
| Permissions | `Requirements › Assign Recruiter`. Repo rule: writer action (`firestore.rules:1212-1216`). |
| Status | **FULLY IMPLEMENTED** (code complete; not verified at runtime). |
| Limitations | No HR-role filter on recruiters. A reassignment does not re-baseline the SLA. |

##### F8. Requirement SLA tracking and escalation
| Field | Detail |
|---|---|
| Purpose | Age approved requirements against per-priority targets and escalate on a configurable ladder (spec §40–42). |
| Existing functionality | Targets default to Critical 15 / High 20 / Normal 30 / Low 45 days (`hr-policy.ts:1502-1507`). The clock starts at final approval (`approvalCompletionPatch` `hr-requirement-service.ts:948-966`). `evaluateRequirementSla` (`hr-policy.ts:1534-1575`) returns age, held days, consumed %, state (Not started / On track / Due soon ≥75% / Overdue). The ladder runs 50 → recruiter, 75 → recruiter + HR Manager, 100 → HR Head, 120 → HOD, 150 → Director (`:1593-1599`). `resolveDueEscalations` is idempotent against `escalationsSent` (`:1609-1618`). The state is recomputed live in the register, workspace, dashboard, reports and tasks. **Cron** `GET /api/hr/sla` (`src/app/api/hr/sla/route.ts:54-310`) runs daily at 01:00 (`vercel.json`; `scripts/setup-cloud-scheduler.sh:119`). For each non-deleted *open* requirement (`isOpenRequirementStatus`, which includes ON_HOLD, `route.ts:122-128`) it refreshes `slaConsumedPercent`/`slaState` (`:141-143`), notifies the due levels via `dispatchNotificationServer` (roles resolved from `users.role`, `:84-96`), writes `hrEscalations` (`:183-193`) and updates `escalationsSent` (`:196-198`). The same route also expires offers and sends pre-joining reminders (§4B, §8C). Settings UI: pause on hold, escalation on/off, ladder editor (`settings-hub.tsx:409-483`). |
| Collections | `hrRequirements`, `hrEscalations` (Admin write only, `firestore.rules:1186-1188`), `hrSettings`, `users`, notifications |
| Permissions | Cron: `CRON_SECRET` bearer **only if set** (`route.ts:55-58`). Settings: `Settings › Edit` (repo rule `firestore.rules:1160-1165`). `Manage SLA & Escalation` is not separately checked. |
| Status | **PARTIALLY IMPLEMENTED.** The calculation is tested (`tests/hr-domain.test.mjs` "22 days against a 20-day target", "time on hold is deducted only…", "due soon…", "escalation returns every newly crossed level…"). Pause-on-hold does **not** pause during an active hold (B5). Not verified at runtime whether the scheduler job exists and authenticates in production. |
| Limitations | `slaHeldDays` accumulates only on resume (`hr-requirement-service.ts:1580-1605`). Expiry by `autoExpireAfterDays` is not implemented (B12). The client-side `evaluateRequirementEscalations`/`recordEscalationsSent` (`:2018-2124`) are unused, and the latter would be refused by rules (no client create on `hrEscalations`). |

##### F9. Reports and analytics (`/hr/reports`, `/hr/reports/[slug]`)
All 17 reports are built in the browser from live collections (`src/components/hr/reports-hub.tsx:101-551`). They support search and, with `Reports › Export`, Excel export (`:700-701`). Reports marked `sensitive` are hidden without `canViewSalary` (`:586-589`). An unknown or hidden slug shows "not found / not available" (`:665-670`). Slugs are exported as `HR_REPORT_SLUGS` (`:769`).

| Slug | Group | Computes (source lines) |
|---|---|---|
| `requirement-register` | Manpower | Every requirement: ids, place, designation, grade, type, priority, required/joined/balance, requester, recruiter, target, age, status `:102-130` |
| `open-positions` | Manpower | Open requirements with balance > 0: in-pipeline/offered/accepted/joined/balance `:131-159` |
| `requirement-ageing` | Control | Open requirements bucketed 0-15/16-30/31-45/46-60/>60 days by `createdAt`, with open positions `:160-176` |
| `planned-vs-actual` | Manpower | Per plan line: sanctioned, on roll, planned, vacancy, under recruitment, critical gap, fulfilment % `:177-213` |
| `department-vacancy` | Manpower | Open requirements by department: count, required, joined, balance, fill % `:214-241` |
| `project-vacancy` | Manpower | Same by project, plus critical count `:242-269` |
| `recruitment-funnel` | Recruitment | Stage-reached counts and conversion (`summarizeHiringFunnel`) `:270-284` |
| `recruiter-performance` | Recruitment | Per primary recruiter: requirements, positions, joined, fill %, open over SLA, average approval→joining days `:285-325` |
| `source-effectiveness` | Recruitment | Per source: applied → joined, yield %, cost per join (agency fee and portal costs only) `:326-350` |
| `candidate-rejection` | Recruitment | Exited applications grouped by `exitReason` or stage `:351-371` |
| `offer-acceptance` | Recruitment | Offers by department: released, accepted, declined, expired, acceptance % `:372-398` |
| `no-show` | Control | Joining records NOT_JOINED/OFFER_CANCELLED with reason `:399-417` |
| `joining-forecast` | Recruitment | Pending joinings by date, with document % `:418-438` |
| `hiring-cost` | Commercial, **sensitive** | Per requirement: total cost, cost per hire, largest cost head `:439-471` |
| `ctc-variance` | Commercial, **sensitive** | Per selection proposal: current/budgeted/band max/proposed/approved/offered CTC, variance %, compensation status `:472-499` |
| `agency-performance` | Commercial | Agency stored counters, yield %, fee basis, replacement guarantee `:500-521` |
| `sla` | Control | Open requirements: target, effective age, held, consumed %, overdue days, balance, escalations sent, state `:522-550` |

| Field | Detail |
|---|---|
| Collections | Read: `hrRequirements`, `candidateApplications`, `offers`, `joiningRecords`, `hrManpowerPlans`, `hrRecruitmentCosts`, `recruitmentAgencies`, `selectionProposals`, `compensationApprovals` (subscribed but unused, `:565`) |
| Permissions | `Reports › View` (gate), `Export`. "Sensitive" means `Reports›View Sensitive Data` **or** `Selection›View Sensitive Data` **or** `Dashboard›View Financial Values` (`use-hr-config.ts:176-179`). |
| Status | **FULLY IMPLEMENTED** as client-side reports. The underlying maths is unit-tested (fill, ageing, funnel, source, cost, time-to-hire). Not verified at runtime. |
| Limitations | No date-range or financial-year filters. No server export. Everything depends on full collection reads. Agency fee basis is not marked sensitive. Sensitivity is enforced only in the UI (S3). |

##### F10. My HR Tasks (`/hr/tasks`)
| Field | Detail |
|---|---|
| Purpose | One queue of everything waiting on the user (spec §55). Tiles with count 0 are hidden. |
| Existing functionality | 13 tiles (`src/components/hr/my-tasks.tsx:169-190`): my requirement approvals (pending status + named in `pendingApproverIds`), my feedback pending, my interviews in the next 7 days, my compensation approvals, offers to approve (named approver, or `Offers›Approve` when none is named), approved offers not sent, documents pending, joining this week, my requirements due soon or overdue (as recruiter), all over SLA, approved without a recruiter, my drafts, "sent back to you". |
| Collections | Read: `hrRequirements`, `interviews`, `interviewFeedback`, `compensationApprovals`, `offers`, `joiningRecords`, `preJoining` |
| Permissions | Always allowed for module users (`module-layout-shell.tsx:155`). Only `Offers › Approve` is consulted (`my-tasks.tsx:104`). |
| Status | **PARTIALLY IMPLEMENTED.** Counts are correct in code except "Sent back to you for revision", which counts `REJECTED` (`:165-167`), whereas Send Back actually sets `DRAFT` (`hr-requirement-service.ts:1314-1325`). Shared-queue tiles are not permission-filtered and may link to pages the user cannot open. |

##### F11. Recruitment cost tracking
| Field | Detail |
|---|---|
| Purpose | Record recruitment spend per requirement and derive cost per hire (spec §52). |
| Functionality | Workspace Cost tab: total, joined, cost per hire, list, soft delete (`requirement-workspace.tsx:948-994`). Add dialog with head (10 heads, `hr-policy.ts:2019-2034`), amount, date, invoice, remarks (`:1613-1719`). Consumed by the `hiring-cost` and `source-effectiveness` reports. |
| Backend | `recordRecruitmentCostUnguarded` (`hr-requirement-service.ts:4737-4773`): amount > 0, head required, addDoc, activity entry. Summary via `summarizeRecruitmentCost` (`hr-policy.ts:2044-2057`; tested "the spec section 52 cost-per-hire example"). |
| Collections | `hrRecruitmentCosts` (repo rule: create needs `Recruitment Cost›Add`; the only update allowed is soft delete; read by any module user, `firestore.rules:1496-1500`) |
| Permissions | `Recruitment Cost › Add`, `Delete`. `View`/`Edit`/`Export` exist but are unused (`permissions.ts:388`). |
| Status | **PARTIALLY IMPLEMENTED.** Add, list and delete work end to end. There is no edit path in the UI or the rules. The Cost tab shows amounts unmasked, while the hiring-cost report is "sensitive". |

##### F12. Job description tab
| Field | Detail |
|---|---|
| Functionality | A read-only text block generated from the requirement, plus "purpose" and "responsibilities" textareas. **Save draft** only writes an `hrActivities` entry (`action:'JD updated'`, `newValue:{purpose,responsibilities}`) (`requirement-workspace.tsx:1085-1107`). |
| Collections | `hrActivities`. `jobDescriptions` is **read-only** in the repo rules (`firestore.rules:1192-1194`) and never written. `jobDescriptionId`/`jdPublished` (`hr-requirement.ts:316-317`) are never set. |
| Permissions | `Job Descriptions › Edit`. `View/Add/Approve/Publish/Archive` are unused. |
| Status | **PARTIALLY IMPLEMENTED** (closer to FRONTEND ONLY). The text is captured in the activity log but never reloaded into the tab, and there is no JD record, version, approval or publishing. |

##### F13. Requirement templates / bulk generation from a template
| Field | Detail |
|---|---|
| Functionality | `generateRequirementsFromTemplateUnguarded` (`hr-requirement-service.ts:1875-1938`) creates one DRAFT "Project Requirement" per template line. Two shipped templates exist as constants (`DEFAULT_REQUIREMENT_TEMPLATES`, `hr-requirement.ts:1637-1672`). |
| Status | **BACKEND ONLY.** It has no UI caller, the constants are never seeded, `hrRequirementTemplates` is read-only in the repo rules (`firestore.rules:1189-1191`), and `Requirements › Generate From Template` / `Settings › Manage Templates` are unused. In practice it is unreachable. |

##### F14. Linked replacement requirement
`createReplacementRequirementUnguarded` (`hr-requirement-service.ts:1804-1872`) copies an original requirement into a new DRAFT "Replacement" and links both ways (`originalRequirementId`, `linkedRequirementIds`). It has **no UI caller**. The workspace only *displays* `originalRequirementId` (`requirement-workspace.tsx:696-704`). **Status: BACKEND ONLY.**

##### F15. Advisory checks: duplicate detection and sanctioned-strength
`findDuplicateRequirements` (`hr-policy.ts:902-935`; tests "a duplicate needs the same department, designation and place" and others) runs in the wizard when `general.warnOnDuplicateRequirement` is on. `evaluateAgainstManpowerPlan` (`hr-requirement-service.ts:837-870`) returns `withinManpowerPlan`/`aboveSanctionedStrength`. These feed the approval matrix and the optional hard block `general.blockAboveSanctionedStrength` (`:1051-1055`). Limitations: the plan lookup **ignores financial year and plan status** (any non-Closed line counts, `plans[0]` wins). A requirement with a project only matches project plans. No plan line means "above sanctioned". **Status: FULLY IMPLEMENTED** (as designed, advisory). Its edge-case accuracy is limited.

##### F16. Requirement documents (attachments)
The Documents tab renders `requirement.attachments` (`requirement-workspace.tsx:795-821`). Nothing in the module writes `attachments`. The wizard says "Supporting documents can be attached in the requirement workspace after saving the draft" (`requirement-form.tsx:1614`), but no upload control exists. **Status: FRONTEND ONLY.**

##### F17. Not implemented, though declared
- **Reopen**: status `REOPENED` and permission `Requirements › Reopen` are never written or checked.
- **Expiry**: status `EXPIRED` and `general.autoExpireAfterDays` (model only, `hr-requirement.ts:1173`) are never implemented.
- **Default target closure days**: `general.defaultTargetClosureDays` is editable (`settings-hub.tsx:196-200`) but never consumed (**CONFIGURATION ONLY**).
- **Sourcing setup**: `Requirements › Manage Sourcing`, `sourcingChannels` and `agencyIds` on the requirement are never written.
- **Notification flag `requirementSubmitted`**: never used.

#### 4A.3 Workflow stage tables

**Stage 1. Creation / draft**
| Aspect | Detail |
|---|---|
| Who initiates | A holder of `Requirements › Add`, through the wizard (also the bottom-bar "New" `module-layout-shell.tsx:169-171`) |
| Information | All five wizard steps (F4) |
| Validations | **Client**: per-step `stepProblem` (`requirement-form.tsx:713-803`), duplicate acknowledgement for submit only. **Service**: `validateRequirementInput` (`hr-requirement-service.ts:627-668`) checks department, designation and quantity ≥ 1, HR field-control required fields (`hrFormFields(...).missing`), max ≥ min experience, replacement employee for Replacement/Internal Transfer, business justification for headcount-adding types (when the setting is on and the field is shown), Emergency type allowed, gender justification. **Rule**: `Add`, `createdBy` = me, `status:'DRAFT'` (`firestore.rules:1263-1264`); counter forward-only (`:1171-1178`) |
| Approval required | No |
| Records | `hrRequirements` (new, DRAFT, number allocated), `hrCounters`, `hrActivities` ("Requirement created") + central `userLogs` via `logUserActivity` (`:456-461`) |
| Status | → `DRAFT` |
| Notifications | None |
| Next stage | "Submit request" in the wizard, or Submit in the workspace |
| Exceptions | If submit fails after the draft is saved, the toast "Saved as a draft, not submitted" appears, and a retry reuses the same id (`requirement-form.tsx:691-699`). Draft edits skip service validation. A draft can be soft-deleted (`hr-delete.ts`, blocked only by active pipeline entries) or cancelled. |

**Stage 2. Submission (hand-off to approval)**
| Aspect | Detail |
|---|---|
| Who initiates | A holder of `Requirements › Submit` (workspace `requirement-workspace.tsx:375-403`; the wizard calls submit after save, with no Submit-permission check in the form) |
| Information | None new. The context passes department HOD id (`departments.head`), project head (`projects.siteInCharge`, a **name**), requesting manager and `roleByUserId` |
| Validations | Status ∈ {DRAFT, REJECTED} (`hr-requirement-service.ts:1039-1041`). Full `validateRequirementInput` (`:1044`). Plan facts (`:1046-1049`). Optional block above sanction (`:1051-1055`). Chain must be non-empty (`:1066-1068`). Every mandatory stage must resolve to someone, else "Nobody is set to approve…" (`advanceApprovalStage` `:998-1005`). Repo rule: the requirement-writer clause allows any change from a non-pending status (`firestore.rules:1222-1228`) |
| Approval required | Yes when `approvals.enabled`. The chain is chosen by `resolveRequirementApprovalChain` (most specific rule wins, `hr-policy.ts:1336-1370`; tested) from settings rules or the defaults (`hr-requirement.ts:1427-1518`), with fallback HOD → HR Head (`:1521-1524`). The chain is snapshotted on the requirement |
| Records | `hrRequirements` gets status, `approvalRuleId/Name`, `approvalStages`, `approvalStageIndex`, `currentApprovalStage(Label)`, `pendingApproverIds`, `fastTrack`, `submittedAt`, `rejectionReason:''` (`:1093-1107`). `hrActivities` gets "Submitted for approval" |
| Status | → `requirementStatusForStage(first live stage)`: PENDING_HOD / HR / BUDGET / MANAGEMENT, or SUBMITTED for a REQUESTING_MANAGER stage (`hr-policy.ts:1431-1451`). → `RECRUITER_ASSIGNMENT_PENDING` when approvals are off (`approveOnSubmission` `:1157-1202`) or every stage was skipped. Skips happen for optional stages with nobody, or when only the requester resolves and `skipSelfApproval` is on (`:993-1008`) |
| Notifications | `approvalRequested` → pending approvers (link `/hr/approvals`, CRITICAL severity for Critical priority). Or `requirementApproved` → requester, HOD, roles HR Manager/HR Head (`:1121-1148`). In-app via `dispatchNotification`, gated by the `settings.notifications` flags (`:476-506`) |
| Next stage | Approver acts in the Approval Inbox (`approval-inbox.tsx:413` → `actOnRequirement`) |
| Exceptions | A configuration gap throws before any write. Bug B1: a PROJECT_HEAD stage resolves to a name, so nobody can act. |

**Stage 3. Approval outcome → requirement status** (engine internals in §7)
| Aspect | Detail |
|---|---|
| Who initiates | A user listed in `pendingApproverIds`. The assignment *is* the authority: no role permission is needed (`hr-requirement-service.ts:1238-1246`, by design) |
| Information | Action, remarks, condition, forward/delegate target |
| Validations | Action enabled in settings (`approvalActionAllowed` `hr-policy.ts:1485`). Remarks required for the configured actions (`:1491`). Condition required for "Approve With Condition". Target required for Forward/Delegate (`hr-requirement-service.ts:1251-1265`). Repo rules: `hrRequirementDecision` requires the actor named, prior status pending, new status ∈ pending ∪ {RECRUITER_ASSIGNMENT_PENDING, REJECTED, DRAFT}, and only decision fields changed (`firestore.rules:1231-1237`). The approval doc can be created only by a named approver (`:1271-1275`). Rules are tested in `tests/firestore-rules/stage2-hr.test.mjs:181-225` |
| Records | `hrRequirementApprovals` entry written **first** (`:1267-1283`), then the requirement patch, then `hrActivities` |
| Status changes | **Approve / Approve With Condition** → next stage's pending status, or `RECRUITER_ASSIGNMENT_PENDING` plus `approvedAt`, `slaStartedAt`, `slaTargetDays`, `slaState`, `targetClosureDate` (`:1350-1377`, `:948-966`). **Reject** → `REJECTED` with `rejectedAt`, `rejectionReason` (`:1301-1312`). **Send Back** → `DRAFT`, stage index 0, approvers cleared, remarks kept in `rejectionReason` (`:1314-1325`). **Request Clarification** → no change (`:1327-1336`). **Forward / Delegate** → swap self for target in `pendingApproverIds` (`:1338-1348`). `APPROVED` is never persisted |
| Notifications | Reject → requester and HOD (`requirementRejected`, WARNING). Send back → requester (`requirementRejected` event, link to edit). Final approve → `requirementApproved`. Intermediate approve, forward or delegate → `approvalRequested` to the new approvers. Clarification → requester (`approvalRequested` event) (`:1401-1465`) |
| Next stage | RECRUITER_ASSIGNMENT_PENDING leads to Stage 4. DRAFT or REJECTED leads to Stage 6 |
| Exceptions | `requireAll` on a stage (`hr-policy.ts:1197-1198`) is not honoured (any one approver advances it). Inferred from `advanceApprovalStage`. |

**Stage 4. Recruiter assignment**
| Aspect | Detail |
|---|---|
| Who initiates | `Requirements › Assign Recruiter` |
| Information | Primary (locked), secondary, target closure date |
| Validations | Client: field control (`requirement-workspace.tsx:1176-1180`). Service: not terminal, primary required (`hr-requirement-service.ts:1485-1488`). Repo rule: writer action |
| Approval required | No |
| Records | Requirement recruiter fields, `recruiterAssignedAt`, `targetClosureDate`. Activity "Recruiter assigned" |
| Status | APPROVED or RECRUITER_ASSIGNMENT_PENDING → `OPEN`. Otherwise unchanged (`:1490-1499`) |
| Notifications | `recruiterAssigned` → primary and secondary (WARNING if Critical) (`:1513-1527`) |
| Next stage | `createApplication` is allowed only in recruiting statuses (`:2289-2293`). Pipeline moves call `refreshRequirementCounters`, which derives SOURCING / SCREENING / INTERVIEWING / SELECTION_IN_PROGRESS / OFFER_IN_PROGRESS / PARTIALLY_FILLED / FILLED (`hr-policy.ts:772-791`; tested) |
| Exceptions | Reassignment is available in recruiting statuses. The service accepts any non-terminal status (the UI restricts it). |

**Stage 5. Hold / resume**
| Aspect | Detail |
|---|---|
| Who initiates | `Requirements › Hold` / `Resume` |
| Information | Hold reason (6 values, `hr-policy.ts:347-358`, locked) and remarks |
| Validations | Hold only from recruiting statuses (`hr-requirement-service.ts:1542-1544`); reason required. Resume only from `ON_HOLD` (`:1578`). Repo rule: writer action |
| Approval required | No |
| Records | Hold sets `holdReason/holdRemarks/heldAt/heldBy`. Resume clears them and adds whole days held to `slaHeldDays` (`:1580-1605`). Activity entries |
| Status | recruiting → `ON_HOLD`. Resume → `deriveRecruitingStatus` from **stored** counters (can land on FILLED) (`:1592-1601`) |
| Notifications | None |
| Next stage | Recruiting continues |
| Exceptions | APPROVED, RECRUITER_ASSIGNMENT_PENDING and pending requirements cannot be held. The SLA keeps counting during the hold (B5). Closing from ON_HOLD never accumulates the held days. |

**Stage 6. Revision / edit after submission or rejection**
| Aspect | Detail |
|---|---|
| Who initiates | Requester or a writer. The form's edit page checks no specific permission; the rule needs any writer action |
| Information | Any wizard field |
| Validations | Form refuses statuses other than DRAFT/REJECTED (`requirement-form.tsx:868-890`). Service refuses terminal statuses, **including REJECTED** (`hr-requirement-service.ts:759-761`), and freezes key fields outside DRAFT/REJECTED (`:766-778`). No re-validation on update. Repo rule during pending: notes and other non-approval fields can be edited, but status and approver fields cannot (`firestore.rules:1222-1228`; test `stage2-hr.test.mjs:197`) |
| Approval required | Re-submission repeats Stage 2 (the chain is recomputed) |
| Records | `hrRequirements` patch; activity "Requirement updated" |
| Status | DRAFT stays DRAFT. REJECTED cannot be edited (B2), but can be re-submitted unchanged from the workspace (Submit accepts REJECTED, `:1039`) |
| Notifications | None on edit |
| Next stage | Submit |
| Exceptions | Send-back returns DRAFT, so editing works. Final rejection cannot be revised. `ctcAboveBand` and `slaTargetDays` go stale (F4 b/c). |

**Stage 7. Close / fill**
| Aspect | Detail |
|---|---|
| Who initiates | `Requirements › Close` (workspace button for any non-terminal status, and the "Close now" alert) |
| Information | Closure type (Fully Filled / Partially Filled), reason (mandatory for partial) |
| Validations | Client and service both use `evaluateRequirementClosure` (`hr-policy.ts:2162-2221`; tests "a live offer blocks closure"…): blockers are live offers (SENT/VIEWED) and upcoming joinings (CONFIRMED / CONFIRMATION_PENDING / DOCUMENTS_PENDING); warnings are active candidates. Fully Filled needs joined ≥ **requestedQuantity**. Service re-reads children (`hr-requirement-service.ts:1743-1772`). Repo rule: writer action, but blocked while pending because `pendingApproverIds` and status change (`firestore.rules:1222-1228`) |
| Approval required | No |
| Records | `status`, `closureType`, `closureReason`, `closedAt/By/ByName`, recomputed `joinedCount`, `pendingApproverIds:[]` (`:1774-1784`). Activity |
| Status | → `FILLED` (fully) or `CLOSED` (partially) |
| Notifications | None on close. `requirementFulfilled` is sent from `confirmJoining` when joined ≥ effective required (`:4529-4553`) |
| Next stage | Terminal |
| Exceptions | **Automatic fill**: `refreshRequirementCounters` sets `FILLED` as soon as joined ≥ effective required (`:1995-2005`), without closure metadata. This makes "Close fully filled" mostly unreachable (B6). `cancelledPositions` is ignored by the closure check (B7). A DRAFT can be closed as partially filled (unguarded). |

**Stage 8. Cancel (whole or partial)**
| Aspect | Detail |
|---|---|
| Who initiates | `Requirements › Cancel` (any non-terminal status, including DRAFT and pending) |
| Information | Positions to cancel (default all unfilled), candidate disposition (Talent Pool / Rejected / Leave As Is, full cancellation only), reason (locked) |
| Validations | Service: not terminal, reason required, count ≤ unfilled balance (`hr-requirement-service.ts:1638-1655`). **No check of live offers or upcoming joinings** (unlike close). Repo rule: writer action. During pending, a status change to CANCELLED is explicitly allowed (`firestore.rules:1225`) |
| Approval required | No |
| Records | `cancelledPositions += n`. If full: `status`, `cancellationReason`, `cancelledAt`, approvers cleared (`:1682-1694`). Full cancellation with disposition ≠ Leave moves **every application whose stage is in `PIPELINE_STAGES` (including OFFERED, OFFER_ACCEPTED, PRE_JOINING and JOINED)** to TALENT_POOL or REJECTED in a batch (`:1662-1679`). Activity |
| Status | Full → `CANCELLED`. Partial → unchanged (no counter or status refresh) |
| Notifications | `requirementCancelled` → recruiter, requester, HOD, roles HR Manager/HR Head (`:1708-1728`) |
| Next stage | Terminal (full) or continue recruiting (partial) |
| Exceptions | B4: joined and offered candidates are released, and a later `confirmJoining` on the cancelled requirement is not blocked (`:4378-4404` has no requirement-status check). |

#### 4A.4 Requirement status catalogue

There are 22 values, defined at `src/lib/hr-policy.ts:370-399`. Groups: `PENDING_APPROVAL_STATUSES` (`:402-405`), `RECRUITING_REQUIREMENT_STATUSES` (`:412-415`), `TERMINAL_REQUIREMENT_STATUSES` (`:421-423`). "Open" (`isOpenRequirementStatus`) means recruiting ∪ {APPROVED, RECRUITER_ASSIGNMENT_PENDING, ON_HOLD} (`:432-434`). Labels come from `hrStatusLabel` (`:549-565`). The repo rules mirror the pending and recruiting sets (`firestore.rules:1201-1210`).

| Status | Group | Written by (Confirmed, code) |
|---|---|---|
| DRAFT | — | create `:707`; Send Back `:1316` |
| SUBMITTED | pending | submit/approve when the stage is REQUESTING_MANAGER (`requirementStatusForStage`) |
| PENDING_HOD_APPROVAL / PENDING_HR_APPROVAL / PENDING_BUDGET_APPROVAL / PENDING_MANAGEMENT_APPROVAL | pending | submit `:1091`, approve `:1362` |
| APPROVED | open | **Never persisted**. The final approval writes RECRUITER_ASSIGNMENT_PENDING instead |
| RECRUITER_ASSIGNMENT_PENDING | open | submit (approvals off or all skipped) `:1091/:1162`; final approve `:1362` |
| OPEN | recruiting | assign recruiter `:1499`; derive `hr-policy.ts:790` |
| SOURCING, SCREENING, INTERVIEWING, SELECTION_IN_PROGRESS, OFFER_IN_PROGRESS, PARTIALLY_FILLED | recruiting | `refreshRequirementCounters` `:1995-2005`; resume `:1593` |
| FILLED | terminal | derive (auto) `hr-policy.ts:783`; close Fully Filled `:1775` |
| ON_HOLD | open | hold `:1548` |
| REJECTED | terminal (but re-submittable) | Reject `:1303` |
| CANCELLED | terminal | full cancel `:1687` |
| CLOSED | terminal | close Partially Filled `:1775` |
| EXPIRED | terminal | **Never written** |
| REOPENED | recruiting | **Never written** |

```mermaid
stateDiagram-v2
  [*] --> DRAFT: createRequirement (Add)
  DRAFT --> PENDING_X: submit, approvals on (PENDING_HOD/HR/BUDGET/MANAGEMENT or SUBMITTED)
  DRAFT --> RECRUITER_ASSIGNMENT_PENDING: submit, approvals off / all stages skipped
  REJECTED --> PENDING_X: re-submit (unchanged; edit blocked)
  REJECTED --> RECRUITER_ASSIGNMENT_PENDING: re-submit, approvals off
  PENDING_X --> PENDING_X: Approve (next stage) / Forward / Delegate / Clarification
  PENDING_X --> RECRUITER_ASSIGNMENT_PENDING: final Approve
  PENDING_X --> REJECTED: Reject
  PENDING_X --> DRAFT: Send Back
  RECRUITER_ASSIGNMENT_PENDING --> OPEN: assignRecruiter
  state Recruiting {
    OPEN --> SOURCING
    SOURCING --> SCREENING
    SCREENING --> INTERVIEWING
    INTERVIEWING --> SELECTION_IN_PROGRESS
    SELECTION_IN_PROGRESS --> OFFER_IN_PROGRESS
    OFFER_IN_PROGRESS --> PARTIALLY_FILLED
    note right of OPEN: any-to-any by deriveRecruitingStatus on each counter refresh
  }
  Recruiting --> FILLED: counters joined >= effective required (auto) / close Fully Filled
  Recruiting --> CLOSED: close Partially Filled
  Recruiting --> ON_HOLD: hold
  ON_HOLD --> Recruiting: resume (derived)
  ON_HOLD --> FILLED: resume when joined >= required
  ON_HOLD --> CLOSED: close (held days not accumulated)
  DRAFT --> CLOSED: close Partially Filled (UNGUARDED)
  DRAFT --> CANCELLED: cancel
  PENDING_X --> CANCELLED: cancel (rule exception)
  RECRUITER_ASSIGNMENT_PENDING --> CANCELLED: cancel
  Recruiting --> CANCELLED: full cancel
  ON_HOLD --> CANCELLED: full cancel
  FILLED --> [*]
  CLOSED --> [*]
  CANCELLED --> [*]
```

**Possible but unguarded transitions.**
- (a) DRAFT → CLOSED through the Close dialog. Service and repo rules allow it.
- (b) Any writer-action holder can write **any** status from any non-pending state with a direct SDK write, for example DRAFT → OPEN, skipping approval. The rule `hrRequirementEdit` restricts only the *pending* states (`firestore.rules:1222-1228`).
- (c) Any module user can move a recruiting requirement to FILLED or between recruiting sub-statuses via the counters clause (`firestore.rules:1244-1249`). The test `stage2-hr.test.mjs:227-233` asserts that a plain "member" may do this.
- (d) The service and the UI never write the reverse transitions (FILLED/CLOSED → REOPENED, → EXPIRED).
- (e) Pending → CLOSED is offered by the UI but refused by the repo rules (Inferred; not tested).

#### 4A.5 How filled / joined / balance figures are computed and kept in sync

**Arithmetic** (`summarizeRequirementFill`, `hr-policy.ts:726-761`; tested in `tests/hr-domain.test.mjs:92-135`):
- `effectiveRequired = requested − cancelledPositions`
- `balance = effectiveRequired − joined` (management view)
- `uncoveredBalance = effectiveRequired − joined − offerAccepted` (recruiter view)
- `filledPercent = joined / effectiveRequired`
- `fillStatus` ∈ Not started / In progress / Partially / Fully / Over filled
- `recommendClosure = joined ≥ effectiveRequired`

**Stored counters** on `hrRequirements` (`hr-requirement.ts:323-330`) are `applicationCount`, `screeningCount`, `interviewingCount`, `selectedCount`, `offeredCount`, `offerAcceptedCount`, `joinedCount` and `cancelledPositions`. All are zeroed at create (`hr-requirement-service.ts:715-722`).

**Recompute.** `refreshRequirementCounters(requirementId)` (`:1952-2009`) reads the requirement's applications, offers and joining records (live, non-deleted) and derives:
- application count = live pipeline stages
- screening = NEW / SCREENING / SHORTLISTED
- interviewing = INTERVIEW_1 / INTERVIEW_2 / FINAL_INTERVIEW
- selected = SELECTED / COMPENSATION_APPROVAL
- offered = offers SENT or VIEWED
- accepted = offers ACCEPTED
- joined = joining records JOINED

It writes the counters. Only while the requirement is in a recruiting status does it also re-derive the status (`deriveRecruitingStatus`, furthest stage wins, FILLED when joined ≥ effective required). The write is not transactional (read-modify-write).

**When it runs** (Confirmed call sites):
- create application `:2369`
- stage move `:2443`
- screening `:2483`
- schedule interview `:2672`
- selection proposal `:3074`
- compensation entry `:3195`
- offer send, accept, reject and withdraw `:3938/:4057/:4139/:4169`
- confirm joining `:4530`
- mark not joined `:4658`
- client offer expiry (unused) `:4843`
- soft delete and restore of an application, offer or joining `:5036/:5084`

`confirmJoining` also increments `joinedCount` inside its transaction (`:4481-4482`) before the refresh. The rules allow this cascade to any module user (`firestore.rules:1244-1249`).

**Not refreshed by:** partial cancel (`:1682-1694`), close (sets only `joinedCount`), the cron's offer expiry (`route.ts:203-229`), and hold/resume. Resume derives from the stored counters.

**Who reads what** (risk of disagreement):

| Consumer | Joined | Offers | In pipeline |
|---|---|---|---|
| Register, dashboard, reports, planning, project manpower balance | stored `joinedCount` | stored | stored `applicationCount` |
| Workspace header and closure check (`requirement-workspace.tsx:183-196`, `:245-262`) | live joining records | live offers | stored `applicationCount` (header "In pipeline" tile is live) |
| `closeRequirement` (`:1749-1755`) | live joinings (soft-deleted **not** excluded) | live offers (excl. ACCEPTED) | live applications |
| Project Manpower offered / awaiting joining | — | live offers | live joinings |

#### 4A.6 Permission strings in this scope (`src/lib/permissions.ts:333-404`, module `HR & Recruitment`)

| Resource | Used (where) | Declared but unused |
|---|---|---|
| `View Module` (module) | shell gate `module-layout-shell.tsx:151`; every repo rule (`hrUser`) | — |
| Dashboard | `View` gates only the `/hr/tasks` sidebar entry (`:66`). `View Financial Values` feeds `canViewSalary` | `View` on `/hr` itself, `View Organization Totals`, `Export` |
| Manpower Planning | View, Add, Edit, Delete, Export | **Approve** |
| Project Manpower | View, Export | — |
| Requirements | View (gate), Add, Edit, Delete, Submit, Assign Recruiter, Hold, Resume, Cancel, Close, Export | **View All, Reopen, Generate From Template, Manage Sourcing** (Reopen and Manage Sourcing appear only in the rule writer list) |
| Approvals | approver identity comes from assignment, not role (by design) | — (§7) |
| Job Descriptions | Edit | View, Add, Approve, Publish, Archive |
| Recruitment Cost | Add, Delete | View, Edit, Export |
| Reports | View, Export, View Sensitive Data (via `canViewSalary`) | — |
| Settings | Edit (rules), the settings hub | Manage SLA & Escalation, Manage Templates (not separately enforced) |

#### 4A.7 Collections and repo rules in scope

| Collection | Writers (code) | Repo rule summary (`firestore.rules`) |
|---|---|---|
| `hrRequirements` | service (browser) | read: module user or named approver `:1262`. Create: Add + DRAFT `:1263-1264`. Update: writer edit (pending-protected) OR approver decision OR counters cascade (any module user) OR soft delete `:1265-1267`; `requirementNumber`, `organizationId`, `createdAt/By` immutable |
| `hrRequirementApprovals` | `actOnRequirement` | append-only; created by a named approver `:1271-1275` |
| `hrManpowerPlans` | `upsertManpowerPlan` | Add / Edit / soft delete `:1277-1282` |
| `hrRecruitmentCosts` | `recordRecruitmentCost` | Add; update only for soft delete `:1496-1500` |
| `hrActivities` | `logHrActivity` | append-only, `userId` = me `:1180-1183` |
| `hrCounters` | number allocation | any module user, forward-only `:1171-1178` |
| `hrEscalations` | cron (Admin) | read only for clients `:1186-1188` |
| `hrRequirementTemplates`, `jobDescriptions` | none | read only `:1189-1194` |
| `hrSettings` | settings hub | `Settings › Edit` `:1160-1165` |

The rules have emulator tests in `tests/firestore-rules/stage2-hr.test.mjs` (requirements `:181-225`, counters `:227-233`, costs, plans and activity `:385-416`). They were not run for this audit.

#### 4A.8 Issues

**Bugs and inconsistencies**
| # | Location | Impact | Sev |
|---|---|---|---|
| B1 | `requirement-form.tsx:587`, `requirement-workspace.tsx:385-386` (projectHeadId = `project.siteInCharge`, a name per `settings/projects/project-dialogs.tsx:35-48`) → `hr-policy.ts:1421` | PROJECT_HEAD stages (the default "Project manpower within sanctioned plan" rule, `hr-requirement.ts:1497-1505`) get a name in `pendingApproverIds`, so no user can approve and the requirement is stuck. Not verified at runtime. | High |
| B2 | `hr-requirement-service.ts:759-761` vs `requirement-workspace.tsx:366-374`, `requirement-form.tsx:868` | Rejected requirements show Edit but every save fails. They can only be re-submitted unchanged. | Med |
| B3 | `requirement-form.tsx:564-572` + `hr-requirement-service.ts:780-783` | Editing drops `budget.ctcAboveBand`/`ctcVariancePercent` and keeps a stale `slaTargetDays`. This causes mis-routing and wrong SLA targets. | Med |
| B4 | `hr-requirement-service.ts:1662-1679`, `:1626-1655`, `:4378-4404` | Full cancellation after some joinings marks JOINED, OFFERED and PRE_JOINING applications as TALENT_POOL or REJECTED. Cancel ignores live offers and joinings, and a joining can still be confirmed on a cancelled requirement. | High |
| B5 | `hr-requirement-service.ts:1580-1605`, `hr-policy.ts:1561-1563`, `route.ts:127` | "Pause on hold" pauses nothing during the hold: the cron escalates held requirements, and the UI says the clock is paused (`requirement-workspace.tsx:498`). | Med |
| B6 | `hr-requirement-service.ts:1995-2005` vs `:1734-1795`, `:4547` | Auto-FILLED requirements never get `closureType` or `closedAt`. The fulfilled notification says "can be closed", but closing is refused (already terminal). | Med |
| B7 | `hr-policy.ts:2184-2187`, `hr-requirement-service.ts:1759`, `:1682-1694` | Closure ignores `cancelledPositions`, and partial cancel does not refresh status, so fully covered requirements can only close as "Partially Filled". | Low |
| B8 | `requirement-workspace.tsx:438-448`, `hr-requirement-service.ts:1734-1766` | Close is offered for DRAFT and pending requirements. DRAFT → CLOSED succeeds; pending → CLOSED fails with a rules error. | Low |
| B9 | `my-tasks.tsx:165-167` | "Sent back to you" counts REJECTED, but send-backs become DRAFT. | Low |
| B10 | `hr-requirement-service.ts:840-858` | The plan check ignores financial year and plan status and takes the first match, so routing can rest on old or draft plans. | Med |
| B11 | `project-manpower.tsx:96-102`, `:123` | Sanction is summed across all financial years, and unplanned rows count only the first requirement. Figures are inflated or deflated. | Low |
| B12 | `hr-requirement.ts:1173-1174`, `settings-hub.tsx:196-200` | `autoExpireAfterDays` and `defaultTargetClosureDays` have no effect. EXPIRED and REOPENED are never reached. | Low |
| B13 | `route.ts:203-229` | Cron-expired offers do not refresh requirement counters, so `offeredCount` and the derived status stay stale. | Low |
| B14 | `hr-requirement-service.ts:1752` vs `:1963` | Close counts soft-deleted joining records, while counters exclude them. | Low |
| B15 | `requirement-form.tsx:1614`, `requirement-workspace.tsx:795-821` | The UI promises attachment upload, but none exists. | Low |

**Security concerns** (repo rules; production rules may differ, not verified)
| # | Location | Impact | Sev |
|---|---|---|---|
| S1 | `firestore.rules:1222-1228`, `:1265-1267` | Any holder of any requirement writer action can set any status (for example DRAFT → OPEN) or change quantity, designation or grade after approval with direct SDK writes. Approval and control rule 63.3 are enforced only in client code. | High |
| S2 | `firestore.rules:1244-1249` (test `stage2-hr.test.mjs:227-229`) | Any module user (View Module only) can rewrite counters and mark recruiting requirements FILLED. | Med |
| S3 | `firestore.rules:1262`, `:1497`; `use-hr-config.ts:176-179` | Salary masking is UI-only: every module user can read `budget.*`, `replacement.currentCtc` and recruitment costs. | Med |
| S4 | `route.ts:55-58`; `scripts/setup-cloud-scheduler.sh:28-30` | `/api/hr/sla` has no auth when `CRON_SECRET` is unset (documented as unset), so anyone can trigger escalation mails and offer expiry. | Med |
| S5 | `module-layout-shell.tsx:125`, `:155`; `permissions.ts:340` | Dashboard and My Tasks ignore `Dashboard›View`, and `Requirements›View All` is not enforced, so org-wide requirement data is visible to all module users. | Low |
| S6 | `firestore.rules:1171-1178` | Any module user can advance any document counter, which creates numbering gaps. | Low |
| S7 | `requirement-form.tsx:892` | The edit page does not check `Requirements›Edit`; any writer action passes the rules. | Low |

#### 4A.9 Tests relevant to this scope (read, not run)
- `tests/hr-domain.test.mjs`. Pure policy only: numbering, status sets, fill arithmetic, recruiting sub-status, manpower position, duplicates, CTC band, approval chain resolution and stage approvers, status per stage, SLA and escalation, ageing, funnel, source effectiveness, cost per hire, time to hire, closure readiness, talent matching.
- `tests/hr-field-control.test.mjs`. Field control and approver-action settings.
- `tests/hr-in-flight.test.mjs`. `guardInFlight` de-duplication.
- `tests/hr-delete.test.mjs`. Soft-delete blockers (requirement with active pipeline).
- `tests/firestore-rules/stage2-hr.test.mjs`. Repo rules for requirements, approvals, counters, costs, plans and activities (emulator).
- **No tests** for `hr-requirement-service.ts` transitions, the wizard, workspace, register, dashboard, reports, My Tasks or `/api/hr/sla`.

#### 4A.10 Not determined
- Whether production Firestore rules match the repo (`hrRequirements` update clauses in particular), and whether the HR rule changes are published.
- Whether `CRON_SECRET` is set in App Hosting, and whether the Cloud Scheduler `hr-sla` job exists and runs.
- Whether production `projects.siteInCharge` values are names (as current code writes) or legacy user ids (B1 severity depends on this).
- Whether users hold the role names the default matrix expects (`HR Head`, `Finance Head`, `Director`, …). If not, submission throws "Nobody is set to approve".
- Real data volumes, and therefore the cost of the full-collection subscriptions.

---

### 4B. Offers, letters and candidate documents

> Scope: offer management, offer and appointment letters (template, numbering, PDF, email), the public candidate offer portal, the candidate document checklist, the HR document page, the public document upload portal, verification, and the upload-link email. Offer **approval** (stage resolution, approvers) is documented in §7 and only referenced here.
> Evidence labels: **Confirmed (code)** = read in source at HEAD e75c8842; **Inferred** = follows from code paths but not exercised; **Not verified at runtime** = needs production (SMTP delivery, App Hosting behaviour, live Firestore/Storage rules). Nothing was executed; no network calls were made.
> Rule citations use the repo `firestore.rules` / `storage.rules`. The repo rules file is known to be partial. The live rules may differ (**Not verified at runtime**).

#### 4B.1 Source map

| Layer | Files (repo-relative) | Role |
|---|---|---|
| HR pages (auth) | `src/app/(protected)/hr/offers/page.tsx` → `src/components/hr/offer-panel.tsx` | Offer list, create, approve, send+email, record accept/decline, withdraw, copy link |
| | `src/app/(protected)/hr/offers/[offerId]/print/page.tsx` → `offer-letter-page.tsx` + `letter-workspace.tsx` + `offer-letter-editor.tsx` + `offer-letter.tsx` | Per-offer letter editor, numbering, print |
| | `src/app/(protected)/hr/joining/[joiningId]/print/page.tsx` → `appointment-letter-page.tsx` (+ `appointment-email-dialog.tsx`) | Appointment letter editor, print, email |
| | `src/app/(protected)/hr/documents/[candidateId]/page.tsx` → `candidate-documents-page.tsx` (+ `-parts.tsx`, `-dialogs.tsx`) | Per-candidate document register, link panel, verification |
| | `src/app/(protected)/hr/pre-joining/page.tsx` → `joining-panel.tsx` (`mode="pre-joining"`) + `send-document-link-dialog.tsx` | Pre-joining list, per-row "Send upload link" |
| | `src/components/hr/settings-hub.tsx:500-625` → `settings-offer-letter.tsx`, `settings-offer-email.tsx`, `settings-documents.tsx` | HR Settings tabs: Offers, Offer letter, Appointment letter, Documents |
| Public pages (no login) | `src/app/(public)/offer/[token]/page.tsx` (client) | Candidate offer view/accept/decline |
| | `src/app/(public)/documents/[token]/page.tsx` → `src/components/hr/document-portal-page.tsx` | Candidate document upload page |
| Public-path allow-list | `src/components/auth/ClientSessionHandler.tsx:25-30,78-80` | `PUBLIC_PREFIXES = ['/offer/', '/documents/']` prefix match, path must be longer than the prefix |
| API (Admin SDK) | `src/app/api/hr/offer/route.ts` (public GET/POST), `offer/email/route.ts`, `appointment/email/route.ts`, `documents/{portal,upload,files}` (public by token, or HR by bearer for upload/files), `documents/{link,email,items,adopt,file/[documentId]}` (HR bearer) | Server half |
| Client service (browser SDK) | `src/lib/hr-requirement-service.ts` `createOffer`, `approveOffer`, `saveOfferLetter`, `saveAppointmentLetter`, `sendOffer`, `acceptOffer`, `rejectOffer`, `withdrawOffer`, `generatePreJoiningChecklist`, `verifyDocument`, `refreshJoiningDocumentState` (wrapped by `guardInFlight`, `:5114-5125`) | Most offer and letter writes happen **in the browser** |
| Pure libs | `hr-offer-letter.ts` (template, tokens, render), `hr-offer-letter-pdf.ts` (pdf-lib), `hr-offer-email.ts` (offer + appointment email builder), `hr-email-frame.ts` (shared HTML frame), `email-inline-images.ts` (cid logo), `hr-document-portal.ts` (levels, settings, file rules, view types) | Unit-tested without a bundler |
| Server libs | `hr-offer-server.ts` (`loadIssuedOfferLetter`, `loadIssuedAppointmentLetter`, `pdfLetterhead`), `hr-document-portal-server.ts` (token, seed, view, email, storage path), `hr-activity-server.ts` (`recordHrActivity`) | Admin SDK |
| Client fetch helpers | `hr-offer-email-client.ts` (`requestOfferEmail`, `requestAppointmentEmail`), `hr-document-portal-client.ts` (`requestDocumentLink`, `emailDocumentLink`, `saveDocumentItem`, `removeDocumentFile`, `uploadDocumentFiles`, `openDocumentFile`) | Bearer = Firebase ID token |
| Cron | `src/app/api/hr/sla/route.ts:200-300` (offer expiry, pre-joining reminders); scheduled only in `vercel.json:19-21` (`0 1 * * *`) | See 4B.9 |

##### API endpoint catalogue

| Method + path | Auth | Request | Response | Writes |
|---|---|---|---|---|
| `GET /api/hr/offer?token=` | none (token) | query `token` | `{offer: candidateView, letter, company, canRespond, validity}`; 400/404/410 | offer `VIEWED`, `viewedAt` (first open) |
| `POST /api/hr/offer` | none (token) | `{token, decision:'accept' \| 'reject', declaration?, reason?, signedOfferUrl?}` | `{ok, status, documentsCreated?}`; 400/404/409/410 | offer, joining, counter, preJoining, application, activity; `after()` link + email |
| `POST /api/hr/offer/email` | Bearer; `View Module` + `Offers › Send` | `{offerId, to?}` | `{ok, to, attached, note?}`; 409/422/502 | offer email fields, activity |
| `POST /api/hr/appointment/email` | Bearer; `View Module` + any of five Joining rights | `{joiningId, to?}` | `{ok, to, attached, note?}`; 409/422/502 | joining `appointmentEmail*`, activity |
| `GET /api/hr/documents/portal?token=[&refresh=1]` | none (48-hex token) | query | `{view: DocumentPortalView, company}`; 404/410 | `documentPortal.openCount/lastOpenedAt` |
| `POST /api/hr/documents/portal` | none (token) | `{token, action:'submit'}` | `{ok, submittedAt}` | `documentPortal.submittedAt/Count`, activity |
| `POST /api/hr/documents/upload` (multipart) | token **or** Bearer + `Pre-Joining › Upload` | `file`×≤10, `documentId` or `documentType`, `note?`, `token?` | `DocumentUploadResult` | Storage objects, preJoining row, readiness, activity ×2 |
| `POST /api/hr/documents/files` | token **or** Bearer + `Pre-Joining › Upload` | `{documentId, fileId, token?}` | `{ok, fileCount}` | preJoining files/status, Storage delete, activity |
| `GET /api/hr/documents/file/[documentId]?file=` | Bearer + `Pre-Joining › View` | path + query | file bytes | — |
| `POST /api/hr/documents/link` | Bearer + `Pre-Joining › Send Reminder` | `{candidateId, action, validDays?, allowAdditions?, message?, seedChecklist?}` (action = create / regenerate / close / reopen / update) | `{ok, portal, url, seeded}` | `candidates.documentPortal`, optional checklist rows, activity |
| `POST /api/hr/documents/email` | Bearer + `Pre-Joining › Send Reminder` | `{candidateId, to?}` | `{ok, to, url, note?}`; 409/422/502 | link (created if needed), email outcome, activity |
| `POST /api/hr/documents/items` | Bearer + `Pre-Joining › Upload` | `{action, …}` (action = add / update / remove) | `{ok, documentId}`; 409 duplicate name | preJoining row, readiness, activity |
| `POST /api/hr/documents/adopt` | Bearer + `Offers › Record Response` or `Pre-Joining › Upload` | `{offerId, joiningRecordId}` | `{ok, adopted}` | preJoining `offerId/joiningRecordId` on earlier rows |

#### 4B.2 Data model (only what this scope reads/writes)

| Store | Doc / path | Key fields (this scope) | Writer |
|---|---|---|---|
| Firestore `offers` | auto id | `offerNumber` (HR-OFR-YYYY-NNNNN), `selectionProposalId`, `candidateId/Name/Email/Mobile`, designation, grade, dept/project/location/reportingTo, `employmentType`, `offeredCtc`, `ctcBreakup[]`, `joiningBonus`, `probationMonths` (default 6), `employmentConditions`, `specialConditions`, `joiningDate`, `validUntil`, `letter` (OfferLetterEdition + savedAt/By), approval fields, `sentAt`, `sentToEmail`, `emailSentAt/ByName/Count/Error/FailedAt`, `portalToken`, `portalTokenExpiresAt`, `viewedAt`, `respondedAt`, `acceptanceDeclaration`, `acceptanceIp`, `signedOfferUrl`, `rejectionReason`, `withdrawalReason`, `expiredAt` — type `src/lib/hr-requirement.ts:773-851` | Browser (create/approve/letter/send/accept/reject/withdraw); Admin (portal view/accept/decline, email outcome, cron expiry) |
| Firestore `preJoining` | auto id, one row per requested document | `candidateId`, `requirementId`, `applicationId`, optional `offerId`, `joiningRecordId`, `documentType`, `mandatory`, `level` (priority/mandatory/optional), `note`, `dueDate`, `minFiles`, `maxFiles`, `files[]` (`id,fileName,filePath,fileSize,contentType,uploadedAt,uploadedVia,uploadedByName`), `status` (DocumentVerificationStatus), `verifiedBy/ByName/At`, `verificationRemarks`, `waiverReason`, `candidateNote`, `addedBy` (checklist/hr/candidate), `order`, `isDeleted` — `hr-requirement.ts:861-884`, `hr-document-portal.ts:58-98` | Admin (rows, files, items), browser (checklist rows on HR acceptance; verification status) |
| Firestore `joiningRecords` | auto id | `joiningNumber` (HR-JON-…), `offerId`, `plannedJoiningDate`, `status` (starts `DOCUMENTS_PENDING`), `documentsReady`, `documentCompletionPercent`, `remindersSent[]`, `appointmentLetter` (edition), `appointmentEmailSentTo/At/ByName/Count/Error` — `hr-requirement.ts:886-948` | Browser (HR acceptance, appointment letter save), Admin (portal acceptance, readiness refresh, appointment email outcome) |
| Firestore `candidates.documentPortal` | field on candidate | `token` (48 hex), `status` OPEN/CLOSED, `expiresAt`, `allowAdditions`, `message`, `sentToEmail`, `emailSentAt/ByName/Count/Error`, `lastOpenedAt`, `openCount`, `lastUploadAt`, `submittedAt`, `submittedCount`, `closedAt/ByName` — `hr-document-portal.ts:181-207` | Admin only by design ("Written only by the server") |
| Firestore `hrCounters` | `{org}__offer__{fy}` etc. (via `nextHrNumber`), `{org}__joining__{fy}`, `{org}__offerLetter__{fy}`, `{org}__appointmentLetter__{fy}` | `nextSequence`, `kind`, `financialYear` | Browser transactions; Admin transaction for portal joining (`api/hr/offer/route.ts:208-224`) |
| Firestore `hrSettings/{org}` | `offers.{defaultValidityDays, requireOfferApproval, approvalStages, enableCandidatePortal, portalTokenValidityDays, requireSignedCopy, letter, appointmentLetter, email, appointmentEmail}`, `documents.{checklist, portal, reminderDays, blockJoiningOnPendingDocuments}` — `hr-requirement.ts:1226-1251`; defaults `:1566-1584` | Browser (Settings › Edit) |
| Firestore `hrActivities` + central `userLogs` | append-only | Every offer/letter/document action; candidate actions logged as `candidate:<id>`, page path stripped of the token (`hr-document-portal-server.ts:656-685`, `api/hr/offer/route.ts:156-171`) | Both |
| Cloud Storage | `hr-resumes/documents/{organizationId}/{candidateId}/{fileId}` (`hr-document-portal.ts:409`, `hr-document-portal-server.ts:797-800`) | Object metadata `originalName`, `uploadedBy`, `uploadedByName` | Admin only; `storage.rules:133-135` `allow read, write: if false` and catch-all exclusion `:174` |

#### 4B.3 State machines

```mermaid
stateDiagram-v2
  [*] --> PENDING_APPROVAL: createOffer (requireOfferApproval and a stage resolves)
  [*] --> APPROVED: createOffer (no approval needed)
  PENDING_APPROVAL --> PENDING_APPROVAL: approveOffer (earlier stage)
  PENDING_APPROVAL --> APPROVED: approveOffer (last stage)
  APPROVED --> SENT: sendOffer (mints portalToken, fixes letter)
  SENT --> VIEWED: GET /api/hr/offer (first open)
  SENT --> ACCEPTED: portal POST accept / HR acceptOffer
  VIEWED --> ACCEPTED: portal POST accept / HR acceptOffer
  SENT --> REJECTED: portal POST reject / HR rejectOffer
  VIEWED --> REJECTED: portal POST reject / HR rejectOffer
  SENT --> EXPIRED: cron /api/hr/sla (validUntil before today)
  VIEWED --> EXPIRED: cron /api/hr/sla
  PENDING_APPROVAL --> WITHDRAWN: withdrawOffer
  APPROVED --> WITHDRAWN: withdrawOffer
  SENT --> WITHDRAWN: withdrawOffer
  VIEWED --> WITHDRAWN: withdrawOffer
  ACCEPTED --> [*]
  REJECTED --> [*]
  EXPIRED --> [*]
  WITHDRAWN --> [*]
```

- `DRAFT` exists in `OfferStatus` (`hr-policy.ts:495-504`) but no code path creates it. **Confirmed (code)**: `createOfferUnguarded` writes only `PENDING_APPROVAL` or `APPROVED` (`hr-requirement-service.ts:3561`), and the create rule allows only those two (`firestore.rules:1431-1433`).
- Every terminal transition (accept, reject, withdraw, expire) sets `portalToken: ''` (`hr-requirement-service.ts:4015,4098,4155`; `api/hr/offer/route.ts:180,265`; `api/hr/sla/route.ts:212`).
- `withdrawOffer` refuses only `ACCEPTED` (`:4149-4151`). In code it would also re-withdraw REJECTED/EXPIRED offers; the UI hides the button for those (`offer-panel.tsx:316`).

| Document status | Set by | Candidate may add/remove files (`candidateMayEdit`, `hr-document-portal-server.ts:76`) |
|---|---|---|
| PENDING | row creation; files fall below `minFiles` | yes |
| UPLOADED | `documentStatusAfterFiles` once `files.length >= minFiles` (`hr-document-portal-server.ts:87-100`) | yes |
| UNDER_VERIFICATION | HR `verifyDocument` | yes |
| REJECTED / REUPLOAD_REQUIRED | HR `verifyDocument` (a remark is required) | yes; the next complete upload sets UPLOADED and clears the remark (`api/hr/documents/upload/route.ts:233`) |
| VERIFIED / WAIVED | HR `verifyDocument` (WAIVED needs a remark and the Waive right) | **no** (settled) |

Upload link state (`documentPortalState`, `hr-document-portal.ts:211-216`): `none` → `open` → `expired` (by `expiresAt`) or `closed` (HR). When `settings.documents.portal.enabled=false`, every public route treats the link as `closed` (`api/hr/documents/portal/route.ts:49`).

#### 4B.4 Feature cards

##### F1. Offer Management
| Field | Detail |
|---|---|
| Purpose | Turns an approved selection proposal into an offer, then approves, sends, tracks the response and withdraws it |
| Existing functionality | "Ready for an offer" strip lists APPROVED proposals that have no offer yet (`offer-panel.tsx:155-160,384-399`). The create dialog collects offered CTC (blank = approved CTC), joining bonus, joining date (prefilled from the proposal), valid-until (blank = today + `defaultValidityDays`, 7), probation (default 6) and employment conditions (`CreateOfferDialog`, `:477-690`). A live CTC gate uses `canReleaseOffer` (`:506-520`). Row actions are Approve, Send (sends then auto-emails), Accepted, Declined, Withdraw, Letter, Email/Resend/"Email failed", Copy candidate link, Delete (`:270-347`). Validity column shows days left or "Expired" (`:239-251`) |
| Page route | `/hr/offers` (`?proposal=<id>` preselect, `src/app/(protected)/hr/offers/page.tsx`); embedded in the requirement workspace via `requirementId` prop |
| Source files | `offer-panel.tsx`, `src/lib/hr-fields/offer.ts` (field control: `offeredCtc` and `joiningDate` locked), `hr-requirement-service.ts:3436-4177` |
| Backend | Browser SDK service. `createOfferUnguarded` (`:3453-3604`) re-checks the CTC gate (`:3480-3489`), blocks closed requirements (`:3475-3477`), allocates `HR-OFR-{FY start}-{5 digits}` in a transaction (`:3525-3527`; format `hr-policy.ts:74-78`), copies proposal and requirement facts, sets proposal `OFFERED` and `application.offerId` (`:3573-3580`), logs, and notifies the first approvers. Approval: `approveOfferUnguarded` (`:3613`, §7.5). Send: see F5 and W1. Withdraw: `withdrawOfferUnguarded` (`:4142-4177`) needs a reason, clears the token and refreshes counters |
| Collections | `offers`, `selectionProposals`, `candidateApplications`, `hrCounters`, `hrActivities` |
| Permissions | Page: sidebar resource `Offers` (`module-layout-shell.tsx:79`). Actions use `HR & Recruitment.Offers`: `Add` (create strip), `Approve` (only when no approver is named; named approvers need no right, `offer-panel.tsx:281-287`), `Send` (Send, Email), `Record Response` (Accepted/Declined), `Withdraw`, `Delete`. Salary column: `canViewSalary` = `View Sensitive Data` on Reports or Selection, or `View Financial Values` on Dashboard (`use-hr-config.ts:176-179`) |
| Status | **PARTIALLY IMPLEMENTED**. Create/approve/send/withdraw work. No revise or re-issue path; `ctcBreakup`, `specialConditions` and `templateId` are not collected |
| Limitations | (a) No "revise offer". The letter locks once sent (`OFFER_LETTER_EDITABLE_STATUSES`, `:3714`), and withdrawal leaves the proposal `OFFERED`, so the "Ready for an offer" strip (filters `status === 'APPROVED'`, `offer-panel.tsx:159`) never offers it again (**Inferred**). (b) Withdraw does not move the application stage (still `OFFERED`) (**Confirmed**, `:4153-4157`). (c) `ctcBreakup` is never set by the UI (`createOffer` call `offer-panel.tsx:533-544`), so the portal breakup block never shows. (d) `sendOffer` reads then writes outside a transaction (`:3888-3918`), so two concurrent sends mint two tokens and the last one wins. (e) Per repo rules, any holder of any Offers action may update any non-key field, including `offeredCtc`, `status` and `portalToken` (`firestore.rules:1434-1436`) |
| Dependencies | Selection proposal and compensation gate (§5B, §7), offer approval engine, `hrSettings.offers`, company profile `shortName` (letter numbering) |

##### F2. Offer Letter Generation (template + per-offer edition)
| Field | Detail |
|---|---|
| Purpose | Produces the company's offer letter from an editable template. Each offer gets its own saved "edition" that stays fixed after sending |
| Existing functionality | **Template** (`OfferLetterTemplate`, `hr-offer-letter.ts:102-130`): reference format and start number, labels, date styles (5 styles), To-block style, mobile/email lines, title, salutation, opening, ordered clauses (on/off, max 80), closing, sign-off, signatory name and title, acceptance lines, `ctcPeriod` (monthly/annual), page setup. **Markup**: `{token}`, `**bold**`, `*italic*`, blank line = paragraph. Rendered as text runs, never HTML (`renderLetterText`, `:686-760`); unknown tokens print literally. **Tokens** (`OFFER_LETTER_TOKENS`, `:135-164`): referenceNo, letterDate, candidateTitle, candidateName, firstName, designation, jobTitle, grade, department, project, workLocation, reportingTo, joiningDate, validUntil, ctcAmount, ctcInWords, ctcPeriod, monthlyCtc(+InWords), annualCtc(+InWords), joiningBonus, probationMonths, employmentType, companyName, companyNameUpper, companyShort, offerNumber. A missing fact prints `__________` (`:677`). Amounts use Indian grouping and words (lakh/crore, `:571-603`). **Shipped template** (`DEFAULT_OFFER_LETTER_TEMPLATE`, `:182-228`) has 14 clauses and the CTC clause "CTC @ Rs {ctcAmount}/- … {ctcPeriod}" |
| | **Edition** (`OfferLetterEdition`, `:309-322`): referenceNo, letterDate, joiningDate, candidateTitle (Mr/Ms from gender, `:542-548`), candidateAddress (from the candidate record), workLocation, reportingTo, plus a full template copy. **Editor**: `/hr/offers/[id]/print` shows the letter as printed; the editor side panel edits the edition and wording (`letter-workspace.tsx:173-245`, `offer-letter-editor.tsx:62-200`); "Reset to template" keeps the page setup (`offer-letter-page.tsx:143-146`) |
| Numbering | On save with a blank reference, the next number comes from `hrCounters/{org}__offerLetter__{FY of letterDate}`: `max(counter.nextSequence, template.referenceStartAt)` formatted by `referenceFormat` (default `{companyShort}/{fy}/HR/{seq}`, e.g. `SEL/2026-27/HR/424`; tokens `{companyShort} {fy} {year} {seq} {offerNumber}`). Allocation shares the transaction with the save (`hr-requirement-service.ts:3743-3770`; `formatLetterReference` `hr-offer-letter.ts:649-670`). `{seq}` is not zero-padded. A manually typed reference is accepted as-is, with no uniqueness check (**Confirmed**, `:3742`) |
| Letter date vs joining date | Separate fields. Saving an offer letter whose joining date differs moves `offer.joiningDate` and logs old/new (`:3771-3796`). The appointment letter's joining date does **not** move the joining record |
| Page setup | `LetterPageSetup` (`:43-65`): A4/Letter/Legal, four margins 0–60 mm, font 10–18 px (UI offers 11–16), `printLetterhead` (off = pre-printed paper). Print CSS `@page` from `letterPageCss` (`:93-96`). A locked letter can still change its page setup "for this print only" (`letter-workspace.tsx:140-144`) |
| Locking | Editable only while `DRAFT`/`PENDING_APPROVAL`/`APPROVED`; enforced in the save transaction (`:3735-3737`) and the UI (`offer-letter-page.tsx:90,130`). Print auto-saves an unsaved editable letter, so no unnumbered letter is printed (`letter-workspace.tsx:99-107`). `sendOffer` saves the template letter if HR never opened it (`hr-requirement-service.ts:3897-3906`) |
| Revisions | None. Each save overwrites `offer.letter`; history exists only as `hrActivities` entries ("Offer letter saved"). There is no version list or diff |
| Authorised signatory | Free-text `signatoryName` / `signatoryTitle` (default "Authorized Signatory"), sign-off `FOR {companyNameUpper},`. No signature image, digital signature or e-sign (**Confirmed**: no such field in `OfferLetterTemplate`) |
| Salary annexure | **NOT IMPLEMENTED**. No annexure or CTC breakup block exists in the letter, the PDF or the email. `ctcBreakup` is only listed on the portal summary card (`(public)/offer/[token]/page.tsx:257-275`) and is always empty from the UI. `employmentConditions` / `specialConditions` have **no letter token**, so they never print in the letter or PDF (they appear only on the portal card) |
| Acceptance block | `acceptance` lines printed right-aligned (default "Received & Accepted / Signature of Employee") for wet signature |
| Page route | `/hr/offers/[offerId]/print`; template at `/hr/settings` › Offer letter tab |
| Source files | `hr-offer-letter.ts`, `offer-letter-page.tsx`, `letter-workspace.tsx`, `offer-letter-editor.tsx`, `offer-letter.tsx` (`OfferLetterDocument`, letterhead from `components/shared/company-letterhead`), `settings-offer-letter.tsx` (preview on sample facts) |
| Backend | `saveOfferLetterUnguarded` (`hr-requirement-service.ts:3722-3803`), browser transaction |
| Collections | `offers.letter`, `hrCounters`, `hrSettings.offers.letter` |
| Permissions | View page: `canViewSalary` or Offers `Add`/`Edit`/`Send` (`offer-letter-page.tsx:87-88`). Edit/save: Offers `Add`/`Edit`/`Send` (`:89`). Template: Settings `Edit` (`settings-hub.tsx:90`). Catalogue permission `Settings › Manage Offer Templates` (`src/lib/permissions.ts`) is **not referenced anywhere** |
| Status | **FULLY IMPLEMENTED** (template, edition, numbering, print). Salary annexure NOT IMPLEMENTED. Revisions NOT IMPLEMENTED |
| Limitations | The letter (wording, CTC clause text, joining date) stays editable after approval (`PENDING_APPROVAL`/`APPROVED`), with no re-approval (**Confirmed**). Manual references can collide. Server-side dates use the server's local time (`todayLetterDate`, `:536-538`) |
| Dependencies | Company profile (legal/short name, letterhead), candidate record (gender, address, mobile, email) |

##### F3. Offer / Appointment Letter PDF
| Field | Detail |
|---|---|
| Purpose | A server-made PDF of the issued letter, attached to the offer and appointment emails |
| Existing functionality | `renderLetterPdf` (`hr-offer-letter-pdf.ts:84-442`), **pdf-lib**, no browser. Uses Standard 14 **Helvetica** (regular/bold/oblique/bold-oblique, `:96-101`; WinAnsi). Characters outside the font map to near equivalents (₹ → "Rs.", special spaces and hyphens) or `?` (`:52-67,103-111`). Honours paper, margins, font size and `printLetterhead`. Justified paragraphs, numbered clauses kept together, signatory block kept together, acceptance block, "Page n of N" when there is more than one page (`:425-435`). Letterhead (`pdfLetterhead`, `hr-offer-server.ts:75-91`) draws name, tagline, address/tax/contact lines and layout/divider from Company Profile. Logo: PNG/JPEG only, `https://` only, 5 s timeout, ≤2 MB (`:56-68`). A custom HTML letterhead falls back to the standard layout. File name `"{Title} - {Name} - {Ref}.pdf"` (`:445-455`) |
| Page route | none (attachment only). Browser print/"Save as PDF" is the HR and candidate route to a PDF |
| Backend | Called only by `api/hr/offer/email/route.ts:82-102` and `api/hr/appointment/email/route.ts` when `attachPdf` is on. If the PDF fails, the email still goes with the letter in its body, and the note is returned to HR (`offer/email/route.ts:97-101,110`) |
| Permissions | Inherits the email routes' permissions |
| Status | **FULLY IMPLEMENTED** (as an email attachment). **NOT IMPLEMENTED** as a downloadable or stored PDF: nothing writes a PDF to Storage, and `letterUrl` is always `''` (no caller passes it to `sendOffer`, `offer-panel.tsx:187`) |
| Limitations | Non-Latin scripts (e.g. Odia/Hindi names or addresses) print as `?` (**Confirmed**: test `hr-offer-email.test.mjs:110-119` only asserts it does not throw). No embedded font. The letterhead is drawn once, on the first page (**Inferred**) |
| Dependencies | `pdf-lib` package, Company Profile logo URL |

##### F4. Offer Email
| Field | Detail |
|---|---|
| Purpose | Emails the candidate HR's message, a button to the portal and the letter (PDF and/or inline) |
| Existing functionality | `POST /api/hr/offer/email {offerId, to?}` (`offer/email/route.ts:42-177`). Requires status SENT/VIEWED/ACCEPTED **and** a non-empty `portalToken` (`:67-69`). Recipient: explicit `to`, else `sentToEmail`, `candidateEmail`, then the candidate record; validated by `isEmailAddress`. Settings `HrOfferEmailSettings` (`hr-offer-email.ts:20-57`): `autoSend` (default true), subject/message/headline with letter tokens and `**`/`*` marks, buttonLabel, `attachPdf` (true), `includeLetter` (false), `cc[]` (≤10, deduped), `replyTo`, eyebrow. Builder `buildOfferEmail` (`:233-289`) escapes all text; frame `renderHrEmailFrame` (`hr-email-frame.ts:44-85`); logo attached inline as `cid:sel-company-logo` (`email-inline-images.ts:139-160`) with fallback to `/logo.png`, then a linked https URL. Portal link = `${NEXT_PUBLIC_APP_URL || APP_BASE_URL || request origin}/offer/{token}` (`:27-31,114`); omitted when `enableCandidatePortal === false` |
| Auto-send | `sendAndEmail` in the browser runs `sendOffer`, then `requestOfferEmail` unless `settings.offers.email.autoSend === false` (`offer-panel.tsx:183-212`). A failed email leaves the offer SENT and shows a destructive toast |
| Failure recording | Failure: `offer.emailError` (≤300 chars) + `emailFailedAt`, plus activity "Offer email failed", HTTP 502. Success: `sentToEmail`, `emailSentAt`, `emailSentByName`, `emailCount++`, error fields deleted, activity "Offer emailed" (`:141-166`). The row shows "Email failed" with a tooltip (`offer-panel.tsx:332-348`) |
| Transport | `sendEmail` (`src/lib/mail.ts:24-48`) via nodemailer SMTP from env `SMTP_*`; returns `{success:false}` when credentials are missing |
| Permissions | `HR & Recruitment` › `View Module` + `HR & Recruitment.Offers` › `Send` (`:46-47`); org match (`:64-66`) |
| Status | **FULLY IMPLEMENTED** (code). Delivery **Not verified at runtime** |
| Limitations | "ACCEPTED (a copy for their records)" never works: acceptance clears `portalToken`, and the route then returns 409 (`:24` vs `:67`) (**Confirmed**). The UI also hides the button without a token (`offer-panel.tsx:332`). From a dev PC the link points at localhost when `NEXT_PUBLIC_APP_URL`/`APP_BASE_URL` are local (memory note "Emails from localhost"); the logo fallback uses `publicEmailBase()` |
| Dependencies | SMTP env, Company Profile, `loadIssuedOfferLetter` (`hr-offer-server.ts:36-53`) |

##### F5. Candidate Offer Acceptance/Rejection Portal (public)
| Field | Detail |
|---|---|
| Purpose | Lets a candidate with no account open, print, accept or decline the offer |
| Existing functionality | Page `/offer/[token]` (client component) calls `GET /api/hr/offer?token=` and shows the rendered letter on the letterhead (with "Print / save as PDF"), a summary card (designation, department, project, location, reporting to, annual CTC, joining bonus, probation, joining date, valid until, CTC breakup if any, employment and special conditions, optional `letterUrl`) and a response card (Accept requires a declaration checkbox plus an optional "signed copy" **URL text field**; Decline takes an optional reason) (`(public)/offer/[token]/page.tsx:212-385`). After a response, the page shows a thank-you card |
| Token | Minted in the **browser** at send: 24 bytes from `crypto.getRandomValues` as 48 hex (192 bits; `Math.random` fallback only if WebCrypto is absent) (`hr-requirement-service.ts:3436-3444`). Expiry = now + `portalTokenValidityDays` (default 15) in `portalTokenExpiresAt` (`:3908-3918`). Stored in plain text on the offer. Lookup `where('portalToken','==',token).limit(1)` (`api/hr/offer/route.ts:87-97`); no format check. "Unknown" and "cleared" return the same 404; expired returns 410 |
| GET | Checks expiry, computes `evaluateOfferValidity`, flips `SENT → VIEWED` + `viewedAt` on first open (`:116-119`). Returns `candidateView` (allow-listed fields, `:44-67`), the rendered letter (`loadIssuedOfferLetter`), the full company profile, `canRespond` and `validity` |
| POST | `{token, decision, declaration?, reason?, signedOfferUrl?}`. Re-checks expiry and status (must be SENT/VIEWED) and validity. **Decline**: `REJECTED`, `respondedAt`, `rejectionReason` (default text), token cleared; application `OFFER_REJECTED` with exit fields; activity (`:174-193`). **Accept**: enforces `requireSignedCopy` (a URL string only, `:198-200`). One Admin transaction allocates `HR-JON-…` from `hrCounters/{org}__joining__{fy}`, creates the joining record (`DOCUMENTS_PENDING`) and marks the offer `ACCEPTED` with `acceptanceDeclaration`, `acceptanceIp` (raw `x-forwarded-for`), `signedOfferUrl`, token cleared (`:207-267`). It then seeds the checklist via `seedCandidateChecklist` (settings checklist, else `DEFAULT_DOCUMENT_CHECKLIST`), sets application `OFFER_ACCEPTED` + `joiningRecordId`, logs, and when `documents.portal.enabled && autoSendOnOfferAccepted` creates/reuses the upload link and emails it inside `after()` (`:269-336`) |
| Collections | `offers`, `joiningRecords`, `hrCounters`, `preJoining`, `candidateApplications`, `candidates.documentPortal`, `hrActivities`, `userLogs` |
| Permissions | None (token only). Path allow-listed by `PUBLIC_PREFIXES` (`ClientSessionHandler.tsx:30`) |
| Status | **FULLY IMPLEMENTED** (code). Production behaviour **Not verified at runtime** |
| Limitations | See 4B.8. Portal decisions **do not notify HR** (no `notifyHr`) and **do not call `refreshRequirementCounters`**, unlike HR-recorded ones (`hr-requirement-service.ts:4040-4058,4124-4139`) (**Confirmed**). `enableCandidatePortal=false` only drops the link from the email; the token is still minted, "Copy candidate link" still shows, and the API never checks the flag (**Confirmed**). The validity check expires the offer at 00:00 on its `validUntil` day (4B.9 B2). The signed copy is a URL text field that no HR screen displays (no reference to `signedOfferUrl` outside `offer-panel.tsx` inputs) |
| Dependencies | `hr-offer-server.ts`, `hr-document-portal-server.ts`, Next `after()` |

##### F6. HR-recorded response (accept / decline)
| Field | Detail |
|---|---|
| Purpose | HR records a verbal, email or paper response |
| Existing functionality | **Accept** dialog: confirmed joining date (default: the offer's), signed-copy URL (forced visible and required when `requireSignedCopy`), declaration (`AcceptOfferDialog`, `offer-panel.tsx:696-826`). `acceptOfferUnguarded` (`hr-requirement-service.ts:3949-4085`): creates the joining record in a transaction (`HR-JON-…`), then (outside it) offer `ACCEPTED` + token cleared + `joiningDate`, application `OFFER_ACCEPTED`, `generatePreJoiningChecklist` (filters `appliesTo` by employment type, skips names already asked, POSTs `/api/hr/documents/adopt` for earlier rows, `:4185-4263`), activity, `notifyHr('offerAccepted')` to recruiter, requesting manager and HR Manager, `refreshRequirementCounters`, then the optional auto upload-link email through `/api/hr/documents/email` (`:4060-4083`). **Decline**: a reason is required; REJECTED, token cleared, application `OFFER_REJECTED`, notify (WARNING), counters (`:4087-4140`) |
| Permissions | Offers `Record Response` (UI `offer-panel.tsx:306`; rules create joining/preJoining `firestore.rules:1450,1463`). The auto email needs **Pre-Joining › Send Reminder** (`api/hr/documents/email/route.ts:35`). Adopt needs Offers `Record Response` or Pre-Joining `Upload` (`documents/adopt/route.ts:30-33`) |
| Status | **FULLY IMPLEMENTED** |
| Limitations | Not atomic: the joining record is committed before the offer status update, and the status check is outside the transaction (`:3958-3962`), so an HR acceptance racing a portal acceptance could create two joining records (**Inferred**). An HR user with Record Response but without Send Reminder gets "upload link not emailed" (403) (**Inferred**) |

##### F7. Appointment Letter Generation + Email
| Field | Detail |
|---|---|
| Purpose | Issues the appointment letter on joining, as a separate document with its own number series |
| Template | `DEFAULT_APPOINTMENT_LETTER_TEMPLATE` (`hr-offer-letter.ts:234-249`): same engine and page setup, title "Appointment Letter", reference `{companyShort}/{fy}/HR/APT/{seq}`, an opening citing the offer letter number and date, extra clauses `probation` and `employee-code`, then the 14 offer clauses. Extra tokens `employeeCode`, `offerReferenceNo`, `offerLetterDate`, `joiningNumber` (`APPOINTMENT_LETTER_TOKENS`, `:167-178`) |
| Facts | `appointmentLetterSource` uses joining-record facts first and offer facts as fallback (`:455-475`). Joining date = actual, else revised, else planned (`appointmentJoiningDate`, `:448-449`). CTC = `joining.ctc` (copied from the offer) |
| Numbering | First save allocates from `hrCounters/{org}__appointmentLetter__{FY of letterDate}` with the same max(start) rule; `{offerNumber}` in the format means the **joining number** (`hr-requirement-service.ts:3831-3854`) |
| Locking | Editable after joining. Blocked for deleted records and for `NOT_JOINED` / `OFFER_CANCELLED` (`APPOINTMENT_LETTER_CLOSED_STATUSES`, `hr-requirement.ts:951`; `:3826-3830`). No lock once emailed |
| Email | `POST /api/hr/appointment/email {joiningId, to?}`: Admin. Refuses closed statuses and unsaved letters (`issued.saved` = has referenceNo, `hr-offer-server.ts:126`). Recipient = `to`, else `appointmentEmailSentTo`, offer emails, then the candidate email. Settings `offers.appointmentEmail` (same shape; no button; `autoSend` false and unused; welcome wording). PDF attached the same way. Outcome: `appointmentEmailError` on failure (no timestamp), success fields + activity (`appointment/email/route.ts`). The letter page saves unsaved changes before opening the email dialog (`appointment-letter-page.tsx:144-151`) |
| Page route | `/hr/joining/[joiningId]/print`; row buttons "Appointment letter" and "Email letter/Resend letter" on Joining/Pre-joining lists (`joining-panel.tsx:257-277`) |
| Permissions | View: any of Joining `Confirm Joining`/`Postpone`/`Mark Not Joined`/`Manage Onboarding`/`Create Employee`, or `canViewSalary`. Edit/save/email: one of those five Joining rights (`appointment-letter-page.tsx:110-113`; route `requireAnyAccess`, `appointment/email/route.ts:25,40-43`) |
| Status | **FULLY IMPLEMENTED** (code). Delivery **Not verified at runtime** |
| Limitations | A saved letter keeps its saved joining date even after the actual date is confirmed (edition value wins, `offerLetterTokens` `:787-788`) (**Inferred**). No candidate acknowledgement online |

##### F8. Document checklist configuration
| Field | Detail |
|---|---|
| Purpose | Defines what every new joiner is asked for, and how the candidate upload link behaves |
| Existing functionality | HR Settings › Documents (`settings-documents.tsx`). **Checklist entries** (`DocumentChecklistEntry`, `hr-document-portal.ts:150-160`): name, level (`priority` = needed first, `mandatory`, `optional`), note to the candidate, min/max files (cap 24), reorder, and `appliesTo` employment types (empty = everyone) (`settings-documents.tsx:143-262`). Shipped default: 16 entries (Aadhaar, PAN, Photograph priority; Bank, Education, Experience, Relieving, Salary slips ×3 mandatory; UAN, PF, ESIC, Medical, BGV, Passport/Visa, Safety optional; Address Proof mandatory) (`hr-requirement.ts:1400-1417`). Missing counts are suggested by name (`suggestedFileLimits`, `hr-document-portal.ts:122-130`). **Other**: `blockJoiningOnPendingDocuments` (enforced in `confirmJoining`, `hr-requirement-service.ts:4402`, and the dialog, `joining-panel.tsx:633`), `reminderDays` (cron). **Portal settings** (`HrDocumentPortalSettings`, `:244-299`; defaults `:308-336`; sanitiser clamps `:345-385`): enabled, `linkValidDays` 30 (0–365, 0 = never), `allowCandidateAdditions`, `maxCandidateAdditions` 10 (0–50), `maxFileMb` 10 (1–25), `allowedKinds` pdf/image/word, `autoSendOnOfferAccepted` true, page intro (tokens), `welcomeFrom` appointment/offer-accepted/never, welcome line, banner caption, about headline, support text, contact name/email/phone, email subject/message/button/cc/replyTo/eyebrow/headline |
| Due dates | Per candidate row only (`dueDate`); not configurable on checklist entries |
| Employment-type requirements | **Exist**. `appliesTo` is honoured by `planChecklistSeed` (`hr-document-portal-server.ts:170-195`; an unknown employment type keeps restricted entries) and by `generatePreJoiningChecklist` (`hr-requirement-service.ts:4217`). **Ignored** by the HR page's "Add standard checklist" (`candidate-documents-page.tsx:413-416`) |
| Permissions | Settings `View`/`Edit` (`settings-hub.tsx:90,122`). Catalogue `Settings › Manage Document Checklist` is **unused** |
| Status | **FULLY IMPLEMENTED** |
| Limitations | An org that saves an **empty** checklist gets no rows on HR acceptance (client `loadHrSettings` spreads `saved.documents`, `hr-requirement-service.ts:192-196`) but the full default on portal acceptance (`api/hr/offer/route.ts:274`, `loadPortalSettings` `hr-document-portal-server.ts:409-413`). The comment there claims they mirror each other (**Confirmed** divergence) |

##### F9. Candidate Document Management (HR page)
| Field | Detail |
|---|---|
| Purpose | A per-candidate register at any stage (pre-interview to joining), plus control of the upload link |
| Existing functionality | Hero with five figure cards (priority/mandatory/optional/to verify/required), tabs (All, Mandatory, Optional, Priority, To verify, Added by candidate), search, document register (table/cards), per-row actions: Upload (HR, multi-file), Verify, Ask to re-upload, Under verification, Reject, Waive, Edit request (name, level, note, due date, file counts), Remove request (soft delete; a reason is required if VERIFIED), remove a file, open a file (blob via bearer) (`candidate-documents-page.tsx:283-600,829-895`). "Add standard checklist" adds missing names one by one (`:413-450`). **Link panel** (`UploadLinkPanel`, `:904-1100`): state pill, validity select (7/14/30/60/90/no expiry), seed-checklist toggle on create, Create, Copy, Email, Regenerate (confirm), Close (confirm), Reopen, toggle extra documents; facts: last emailed, open count, last upload, submitted at. Recent activity panel (`useDocumentActivity`, `-parts.tsx`) |
| Page route | `/hr/documents/[candidateId]` (shell extra page gated by Pre-Joining, `module-layout-shell.tsx:56-57`). Linked from Pre-joining/Joining rows and the candidate list |
| Backend | List/link/files via HR API routes (Admin). The verification decision is a browser write (`verifyDocument`) |
| Collections | `preJoining`, `candidates.documentPortal`, `joiningRecords` (readiness), Storage |
| Permissions | `HR & Recruitment.Pre-Joining`: `View` (page, file open), `Upload` (upload, items add/update/remove, remove file), `Verify`, `Waive`, `Send Reminder` (link + email) (`:283-287`; routes `documents/items/route.ts:52`, `upload/route.ts:95`, `files/route.ts:64`, `link/route.ts:53`, `email/route.ts:35`, `file/[documentId]/route.ts:26`) |
| Status | **FULLY IMPLEMENTED** |
| Limitations | Removing a request soft-deletes the row but leaves its Storage objects (`items/route.ts:131-142`, no `deleteStoredFiles`) (**Confirmed**). No bulk verify. Rejecting or asking for a re-upload sends the candidate nothing; HR must resend the link email (**Confirmed**: `verifyDocumentUnguarded` has no email, `hr-requirement-service.ts:4290-4327`) |

##### F10. Document Upload Portal (candidate, public)
| Field | Detail |
|---|---|
| Purpose | The candidate uploads requested documents, adds their own, and signals "Submit documents" |
| Existing functionality | `/documents/[token]` (`robots: noindex,nofollow`) renders `DocumentPortalPage`: header, welcome or "Documents requested" banner, journey bar, documents by level with notes, due dates, file progress ("2 of 3 files"), HR remarks on REJECTED/REUPLOAD_REQUIRED, multi-file upload per document, file removal, an "Add a document of your own" dialog (when allowed), contact panel, and a Submit button (`document-portal-page.tsx`). Client-side pre-check with `documentFileProblem` (`:762,957`) |
| API | `GET /api/hr/documents/portal?token=` validates `/^[a-f0-9]{48}$/`, looks up `candidates where documentPortal.token == token` (deleted candidates excluded), returns 410 for expired/closed/disabled, otherwise `buildDocumentPortalView` (names and sizes only; never paths or HR fields; `hr-document-portal-server.ts:197-229,264-310`) + company profile, `no-store`. It records `lastOpenedAt`/`openCount` unless `refresh=1`. `POST {token, action:'submit'}` records `submittedAt`/`submittedCount` + activity (`portal/route.ts:82-119`). Upload/remove: F10a below |
| Welcome gating | `welcome` = `offerAccepted` (live joining or ACCEPTED offer) or `appointed` (joining with `appointmentLetter.referenceNo` or status JOINED) per `welcomeFrom` (default `appointment`); the joining date is shown only when welcomed (`hr-document-portal-server.ts:274-288`; context `:457-516`). "Appointed" means the letter was **saved** (numbered), not emailed (**Inferred**) |
| Permissions | None (token). Allow-listed `/documents/` prefix |
| Status | **FULLY IMPLEMENTED** (code). Production **Not verified at runtime** |
| Limitations | `{joiningDate}` in the page intro or email is filled even when not welcomed (`documentTokenValues` `:242-261` is used for the intro at `:294` regardless of `welcome`) (**Confirmed**). This contradicts the "joining date only once welcomed" rule |

##### F10a. Upload pipeline (shared by candidate and HR)
| Step | Detail (`api/hr/documents/upload/route.ts`) |
|---|---|
| Caller | Multipart. With `token`: candidate (format check, lookup, link must be open and enabled). Without it: HR bearer, `View Module` + Pre-Joining `Upload`, `documentId` required, org match (`:84-117`) |
| Validation | ≤10 files per request (`:49,76`). Per file: non-empty, ≤ `maxFileMb`, kind allowed by name or reported type (`documentFileProblem`, `hr-document-portal.ts:437-447`), **magic bytes** match (`documentBytesMatch` `:450-470`: %PDF, JPEG, PNG, RIFF/WEBP, OLE for .doc, ZIP for .docx). All files are checked before any is stored (`:120-133`). Name sanitised to a letter/digit allow-list, ≤120 chars (`hr-document-portal-server.ts:107-115`) |
| Target | Existing `documentId` (must belong to this candidate, not deleted; candidate blocked if VERIFIED/WAIVED). Or a new candidate-added document by `documentType`: needs `allowAdditions` and room under `maxCandidateAdditions`, no duplicate name; created `optional`, `minFiles 1`, `maxFiles` 5–10, linked to the current hiring context (`:140-168`) |
| Storage | `bucket.file('hr-resumes/documents/{org}/{candidateId}/{32-hex id}').save(...)` non-resumable, contentType set (`:173-192`) |
| Record | Transaction: re-read row, enforce `maxFiles`, append files, recompute status, set `fileName`, `uploadedAt/By/Via/ByName`, `candidateNote`; uploaded objects are deleted if the transaction fails (`:194-239,284`) |
| After | `documentPortal.lastUploadAt`, `refreshJoiningDocumentStateAdmin` (level-based readiness, deleted rows excluded, `hr-document-portal-server.ts:627-650`), `logPortalActivity` **and** a second `logServerActivity` (two central audit entries per upload, since `recordHrActivity` already calls `logServerActivity`, `hr-activity-server.ts:45-53`) |
| Read-back | HR only: `GET /api/hr/documents/file/[documentId]?file=` with Pre-Joining `View`. It checks org and that the path starts with the expected prefix, then streams the bytes with `no-store`, `nosniff`, inline for PDF/images, attachment for Word (`file/[documentId]/route.ts:22-62`) |
| Remove | `POST /api/hr/documents/files {documentId, fileId, token?}`: candidate (token) or HR (Upload); blocked once settled; status recomputed; object deleted after commit (`files/route.ts:41-102`) |

##### F11. Document Verification
| Field | Detail |
|---|---|
| Purpose | HR decides on each document |
| Existing functionality | `verifyDocumentUnguarded` (`hr-requirement-service.ts:4290-4327`): status ∈ VERIFIED / UNDER_VERIFICATION / REJECTED / REUPLOAD_REQUIRED / WAIVED. A remark is required for REJECTED/REUPLOAD_REQUIRED/WAIVED; it sets `verifiedBy/ByName/At` and `verificationRemarks` (and `waiverReason` for WAIVED), refreshes joining readiness (browser `refreshJoiningDocumentState`, `:4329-4363`) and logs. UI shows Verify only when the document has files (`candidate-documents-page.tsx:564`). The candidate sees the remark for REJECTED/REUPLOAD_REQUIRED |
| Readiness | `summarizeDocumentChecklist` (`hr-policy.ts:2093-2115`): settled = VERIFIED/WAIVED; `readyForJoining` = ≥1 row and no unsettled required (priority/mandatory) row. Joining status moves between `DOCUMENTS_PENDING` ↔ `CONFIRMATION_PENDING` (CONFIRMED kept) |
| Permissions | Rules: Pre-Joining `Verify` for VERIFIED/UNDER_VERIFICATION/REUPLOAD_REQUIRED/REJECTED; `Waive` for WAIVED; `documentType`, `candidateId`, `offerId`, `joiningRecordId` kept (`firestore.rules:1448-1458`) |
| Status | **FULLY IMPLEMENTED** |
| Limitations | The server does not check that files exist before VERIFIED (UI-only). REJECTED and REUPLOAD_REQUIRED behave the same for the candidate. Three readiness calculators disagree (4B.9 B5) |

##### F12. Document link email
| Field | Detail |
|---|---|
| Purpose | Emails the upload link and the list of documents still wanted |
| Existing functionality | `POST /api/hr/documents/email {candidateId, to?}` (Pre-Joining `Send Reminder`): validates the address, refuses when the portal is disabled, `ensureOpenDocumentPortal` (reuses the open link or writes a **new** token; an expired or closed link is replaced), then `sendDocumentPortalEmail` (`hr-document-portal-server.ts:691-794`). Builder `buildDocumentRequestEmail` (`:319-389`): tokens `{candidateName} {firstName} {designation} {company} {joiningDate} {expiresOn} {documentCount} {requiredCount} {link}`, the same frame, a "Documents we need" box grouped by level (only rows the candidate can still edit), inline logo, cc, replyTo (falls back to `contactEmail`). Outcome: `documentPortal.emailError` on failure (+ activity "Document link email failed"), or `sentToEmail/emailSentAt/emailSentByName/emailCount++` (+ activity). The response adds notes such as "A new upload link was created" or "Nothing is on the list yet" (`email/route.ts:82-95`). Also fired automatically on portal acceptance (`after()`) and HR acceptance (client) when `autoSendOnOfferAccepted`. Row button on Pre-joining/Candidates lists (`send-document-link-dialog.tsx`) |
| Status | **FULLY IMPLEMENTED** (code); delivery **Not verified at runtime** |
| Limitations | Document email `cc` is sanitised only by `includes('@')`, not deduped or capped (`hr-document-portal.ts:376`), unlike the offer email (≤10, `isEmailAddress`). The text part has no escaping issue (plain) |

##### F13. Extras
| Feature | Status | Note |
|---|---|---|
| Pre-joining list (`/hr/pre-joining`) | **FULLY IMPLEMENTED** | `JoiningPanel mode="pre-joining"` filters joinings not ready for joining; per row: documents page link with "x of y done", Send upload link, appointment letter (`joining-panel.tsx:137,159-190,286-323`). Reminder badge offsets are hard-coded `[7,3,1,0]`, not `settings.documents.reminderDays` (`:169-173`) |
| Offer expiry sweep | **NOT VERIFIED** | Implemented in `api/hr/sla/route.ts:200-229` (SENT/VIEWED with `validUntil < today` become EXPIRED, token cleared, recruiter notified). Scheduled only in `vercel.json`, while the app runs on Firebase App Hosting (`apphosting.yaml`), so a real schedule is unconfirmed. `expireStaleOffers` (`hr-requirement-service.ts:4808-4850`) has **no caller** |
| Pre-joining reminders | **NOT VERIFIED** | Same cron (`:231-300`). Notifies HR users only (recruiter, requesting manager, HR Manager), never the candidate |
| Signed-copy capture | **PARTIALLY IMPLEMENTED** | URL text only (portal and HR dialog); not uploaded, never displayed |
| Salary annexure / CTC breakup | **NOT IMPLEMENTED** | See F2 |
| Offer revision / re-issue | **NOT IMPLEMENTED** | See F1 |
| `recordDocumentUpload` (legacy `fileUrl` path) | **BACKEND ONLY** | `hr-requirement-service.ts:4265-4288`, exported, no UI caller |

#### 4B.4b Cross-cutting reference tables

##### Number series in this scope

| Series | Counter doc (`hrCounters`) | Default format / example | Start | FY basis | Allocated when | Writer |
|---|---|---|---|---|---|---|
| Offer number | `{org}__offer__{fy}` via `nextHrNumber` | `HR-OFR-2026-00012` (5-digit pad, FY start year) | 1 | creation date (`financialYearForHrDate`, server/browser local time) | `createOffer` transaction | Browser |
| Joining number | `{org}__joining__{fy}` | `HR-JON-2026-00007` | 1 | acceptance date | HR `acceptOffer` (browser txn) or portal accept (Admin txn, same key with `/`→`_`, `api/hr/offer/route.ts:208-210`) | Both |
| Offer letter reference | `{org}__offerLetter__{fy}` | `{companyShort}/{fy}/HR/{seq}` → `SEL/2026-27/HR/424` | `template.referenceStartAt` (max with counter) | **letter date** (`letterFinancialYear`) | first save with blank reference, or at send | Browser |
| Appointment letter reference | `{org}__appointmentLetter__{fy}` | `{companyShort}/{fy}/HR/APT/{seq}` (`{offerNumber}` = joining number) | `template.referenceStartAt` | letter date | first save with blank reference | Browser |
| Employee code (context only) | `{org}__employeeCode` (perpetual) | `E10001` | `general.employeeCodeStart` | none | `confirmJoining` | Browser |

Counter writes are guarded by the repo rule "sequence only moves forward" (`firestore.rules:1171-1177`). Any HR user may create or advance any counter (**Confirmed**, repo rules).

##### The three emails compared

| Aspect | Offer email | Appointment letter email | Document upload-link email |
|---|---|---|---|
| Route | `api/hr/offer/email/route.ts` | `api/hr/appointment/email/route.ts` | `api/hr/documents/email/route.ts` (+ portal `after()`, HR acceptance) |
| Builder | `buildOfferEmail` (`hr-offer-email.ts:233`) | `buildOfferEmail` with `kind:'appointment'` | `buildDocumentRequestEmail` (`hr-document-portal-server.ts:319`) |
| Shared frame | `renderHrEmailFrame` (`hr-email-frame.ts:44`) | same | same |
| Settings path | `hrSettings.offers.email` | `hrSettings.offers.appointmentEmail` | `hrSettings.documents.portal.email` (+ contact fields) |
| Placeholders | letter tokens + `**`/`*` | appointment letter tokens | `{candidateName} {firstName} {designation} {company} {joiningDate} {expiresOn} {documentCount} {requiredCount} {link}` (plain, no marks) |
| Button | portal link (if portal enabled) | none | upload link |
| Attachments | letter PDF (`attachPdf`), inline logo | letter PDF, inline logo | inline logo only |
| Auto-trigger | after Send, unless `autoSend=false` | never (`autoSend` stored, unused) | on offer acceptance if `autoSendOnOfferAccepted` |
| Recipient fallback | `to` → `sentToEmail` → `candidateEmail` → candidate | `to` → `appointmentEmailSentTo` → offer emails → candidate | `to` → candidate email |
| cc / replyTo | ≤10 valid, deduped / valid address | same | `includes('@')` only / replyTo → `contactEmail` |
| Failure record | `offer.emailError`, `emailFailedAt`, activity, 502 | `joining.appointmentEmailError`, activity, 502 | `documentPortal.emailError`, activity, 502 |
| Success record | `sentToEmail`, `emailSentAt`, `emailSentByName`, `emailCount` | `appointmentEmailSentTo/At/ByName/Count` | `documentPortal.sentToEmail/emailSentAt/emailSentByName/emailCount` |
| Tests | `hr-offer-email.test.mjs` | `hr-offer-email.test.mjs:157-208` | `hr-document-portal.test.mjs:322-370` |

##### Offer link vs document upload link

| Aspect | Offer portal token | Document upload token |
|---|---|---|
| Stored on | `offers.portalToken` (+ `portalTokenExpiresAt` Timestamp) | `candidates.documentPortal.token` (+ `expiresAt` ISO string) |
| Minted by | Browser `sendOffer` (WebCrypto) | Server `newPortalToken` (node crypto) |
| Format check on use | none | `/^[a-f0-9]{48}$/`, lower-cased |
| Default lifetime | `offers.portalTokenValidityDays` = 15 | `documents.portal.linkValidDays` = 30 (0 = never) |
| One per | offer | candidate (shared across applications/offers) |
| Revocation | cleared on accept/reject/withdraw/expire | `regenerate` (new token), `close`; `reopen` revives the **same** token |
| Global switch | `offers.enableCandidatePortal` (email link only, not enforced) | `documents.portal.enabled` (enforced on all public routes) |
| View tracking | first open: `SENT→VIEWED`, `viewedAt` | every real open: `openCount`, `lastOpenedAt` |
| HR can copy link | yes (`offer-panel.tsx:349-363`, uses `window.location.origin`) | yes (`candidate-documents-page.tsx` link panel) |

##### Does internal HR document management share the portal's configuration and data?

| Concern | HR page (`/hr/documents/[id]`, pre-joining list) | Candidate portal | Same? |
|---|---|---|---|
| Document rows | `preJoining` filtered by `candidateId` | `preJoining` by `candidateId` (`loadCandidateDocuments`) | **Yes**, the same records |
| Levels / counts / notes | `level`, `minFiles`, `maxFiles`, `note`, `dueDate` | same fields via `documentPortalItemView` | Yes |
| Checklist source | `settings.documents.checklist` (client `loadHrSettings`) | same field via `loadPortalSettings` (default when empty) | Yes, except the empty-list case (B4) |
| File kinds / size | `documentAcceptAttribute(portalSettings.allowedKinds)`; server enforces `maxFileMb` for HR uploads too | same settings | Yes |
| Upload route | `/api/hr/documents/upload` (bearer) | same route (token) | Yes |
| Status after files | `documentStatusAfterFiles` | same | Yes |
| Readiness refresh | browser `refreshJoiningDocumentState` (after verify) | Admin `refreshJoiningDocumentStateAdmin` (after upload) | Same logic, two copies; the cron uses a third (B5) |
| Employment-type filter | ignored by "Add standard checklist" (B6) | applied on seeding | **No** |

##### Portal acceptance vs HR-recorded acceptance

| Effect | Portal (`api/hr/offer/route.ts`) | HR (`acceptOfferUnguarded`) |
|---|---|---|
| Joining record + number | Admin transaction (counter + joining + offer update together) | Browser transaction (counter + joining); offer updated afterwards |
| Joining date | offer's `joiningDate` | dialog value or offer's; written back to offer |
| Checklist | `seedCandidateChecklist` (Admin; create + adopt in one batch) | `generatePreJoiningChecklist` (browser batch) + `/api/hr/documents/adopt` |
| Application stage | `OFFER_ACCEPTED` + `joiningRecordId` | same + `stageChangedBy` + audit stamps |
| In-app notification | **none** | `offerAccepted` to recruiter, requesting manager, HR Manager |
| Requirement counters | **not refreshed** | `refreshRequirementCounters` |
| Upload-link email | `after()`, failure only in server console | client call, outcome in toast and activity |
| Activity actor | `candidateId` + "(candidate portal)" | HR user |

#### 4B.5 Workflow stage tables

##### W1. Offer creation → approval → send
| Aspect | Create | Approve (see §7.5) | Send |
|---|---|---|---|
| Who initiates | HR with Offers `Add`, from "Ready for an offer" or `/hr/offers?proposal=` | Named stage approver, or Offers `Approve` holder when no one is named | Offers `Send` holder (row "Send") |
| Information entered | Offered CTC (blank = approved), joining bonus, joining date, valid until, probation, employment conditions (field control per `OFFER_FORM`) | Optional remarks | None (letter optional beforehand via Letter page) |
| Validations | `canReleaseOffer` (CTC vs approved/band/tolerance; UI and service), joining date required, requirement not terminal, field-control required fields | Stage authority (UI + `hrOfferStepOk` rule) | Status must be `APPROVED` (`:3891`) |
| Approval | `requireOfferApproval` (default true); first stage resolved via `nextStageWithApprovers` (`:3512-3523`) | Walks `approvalStages` | — |
| Records created/updated | `offers` (+ `HR-OFR` counter), `selectionProposals.status=OFFERED`, `application.offerId`, `hrActivities` | offer approval fields | Template letter saved and numbered if missing (`offerLetter` counter); offer `SENT`, `sentAt`, `sentToEmail`, `portalToken`, `portalTokenExpiresAt`; application `stage=OFFERED`; requirement counters |
| Status changes | → `PENDING_APPROVAL` or `APPROVED` | → next stage / `APPROVED` | `APPROVED → SENT`; letter locked |
| Notifications | `approvalRequested` to first-stage approvers | `offerApproved` (recruiter + HR Manager) | Offer email (auto unless `autoSend=false`) |
| Next stage trigger | Approval or immediate send | Send button | Candidate opens link or HR records response |
| Exceptions | Gate failure (toast); closed requirement; missing joining date | Rejection path (§7.5) | Email failure leaves offer SENT and records `emailError`; no template letter = auto-numbered on send |

##### W2. Candidate response
| Aspect | Portal (candidate) | HR-recorded |
|---|---|---|
| Who initiates | Candidate via `/offer/{token}` | Offers `Record Response` holder |
| Information entered | Declaration checkbox (fixed text sent), optional signed-copy URL, or optional decline reason | Joining date, signed-copy URL, declaration; or decline reason (required) |
| Validations | Token exists, not expired (`portalTokenExpiresAt`), status SENT/VIEWED, `validUntil` not passed, signed copy if required | Status SENT/VIEWED (not ACCEPTED), signed copy if required, decline reason |
| Approval | None | None |
| Records created/updated | Accept: `hrCounters` joining, `joiningRecords` (DOCUMENTS_PENDING), offer ACCEPTED (+IP, declaration), `preJoining` rows created/adopted, application OFFER_ACCEPTED + joiningRecordId, optional `candidates.documentPortal`. Decline: offer REJECTED, application OFFER_REJECTED + exit fields | Same records (browser), plus `joiningDate` on the offer; adoption via `/api/hr/documents/adopt` |
| Status changes | SENT/VIEWED → ACCEPTED or REJECTED; token cleared | Same |
| Notifications | None to HR (activity only); upload-link email to candidate (`after()`) | `offerAccepted` / `offerRejected` in-app notifications; upload-link email |
| Next stage trigger | Pre-joining documents (W3) | Same |
| Exceptions | 404 invalid/cleared token, 410 expired, 409 already responded, 400 missing signed copy. Email failure only logged to the console (`route.ts:331-333`) | Email failure shown as a destructive toast; adopt failure only `console.warn` |

##### W3. Pre-joining documents collection & verification
| Aspect | Request | Candidate upload | HR verification |
|---|---|---|---|
| Who initiates | System on acceptance (checklist); HR (Upload: add/edit/remove rows; Send Reminder: link/email); before an offer via link `create` + `seedChecklist` when the list is empty | Candidate via `/documents/{token}`; or HR uploading on their behalf | Pre-Joining `Verify` / `Waive` holder |
| Information entered | Name, level, note, due date, min/max files; link validity, extra-documents toggle, message | Files (≤10 per request), optional note; for own documents a name | Decision + remark (required for reject/re-upload/waive) |
| Validations | Unique name per candidate (case-insensitive); level enum; counts clamped 1..24, max ≥ min; cannot lower max below files held | Link open and enabled; size ≤ `maxFileMb`; kind allowed; magic bytes; row belongs to candidate; not settled; `maxFiles`; additions cap | Remark rule; rules per status; UI requires files to verify |
| Approval | — | — | The decision is the approval |
| Records created/updated | `preJoining` rows; `candidates.documentPortal`; joining readiness | Storage objects; `preJoining.files/status`; `documentPortal.lastUploadAt`; joining readiness; `hrActivities` + `userLogs` | `preJoining.status/verified*/remarks`; joining `documentsReady`, `documentCompletionPercent`, `status` |
| Status changes | Row PENDING; link OPEN/CLOSED/expired | PENDING/REJECTED/REUPLOAD_REQUIRED → UPLOADED at `minFiles`; UPLOADED/UNDER_VERIFICATION → PENDING when files drop below | → VERIFIED / UNDER_VERIFICATION / REJECTED / REUPLOAD_REQUIRED / WAIVED; joining DOCUMENTS_PENDING ↔ CONFIRMATION_PENDING |
| Notifications | Upload-link email (manual or auto) | None to HR except the activity entry and "Submit documents" timestamp | None to candidate (remark visible only on next visit) |
| Next stage trigger | Candidate visit | "Submit documents" (informational) | All required rows settled → `readyForJoining` → Confirm joining (blocked if `blockJoiningOnPendingDocuments`) |
| Exceptions | Portal disabled (409); candidate missing email (422) | 404 invalid link, 410 expired/closed, 409 settled or duplicate, 422 limits/type | Rule rejection if the HR user lacks the specific right |

#### 4B.6 Sequence: offer → acceptance → document portal

```mermaid
sequenceDiagram
  autonumber
  actor HR as HR user (browser)
  participant FS as Firestore (browser SDK)
  participant API as Next API (Admin SDK)
  participant SMTP as SMTP (nodemailer)
  actor C as Candidate (no login)
  participant ST as Cloud Storage
  HR->>FS: createOffer (txn: hrCounters HR-OFR, offers PENDING_APPROVAL/APPROVED)
  HR->>FS: approveOffer ... APPROVED (approval engine)
  HR->>FS: sendOffer: save letter if none (txn offerLetter counter), status SENT, portalToken (24B hex), expiry +15d, application OFFERED
  HR->>API: POST /api/hr/offer/email {offerId} (Bearer, Offers.Send)
  API->>API: loadIssuedOfferLetter, renderLetterPdf (pdf-lib), loadEmailLogo (cid)
  API->>SMTP: offer email + PDF + link /offer/{token}
  API->>FS: emailSentAt/emailCount or emailError
  C->>API: GET /api/hr/offer?token
  API->>FS: status SENT to VIEWED, viewedAt
  API-->>C: candidateView + rendered letter + company
  C->>API: POST /api/hr/offer {token, decision:accept}
  API->>FS: txn hrCounters HR-JON, joiningRecords DOCUMENTS_PENDING, offer ACCEPTED, portalToken cleared
  API->>FS: seedCandidateChecklist (preJoining rows, adopt earlier rows), refresh readiness
  API->>FS: application OFFER_ACCEPTED, hrActivities
  API-->>C: {ok, documentsCreated}
  API->>FS: after(): ensureOpenDocumentPortal (candidates.documentPortal token 24B hex, +30d)
  API->>SMTP: after(): upload-link email /documents/{token}
  C->>API: GET /api/hr/documents/portal?token
  API->>FS: openCount++, lastOpenedAt
  API-->>C: DocumentPortalView (names/sizes only)
  C->>API: POST /api/hr/documents/upload (multipart token+documentId+files)
  API->>API: size/kind/magic-byte checks
  API->>ST: save hr-resumes/documents/{org}/{cand}/{fileId}
  API->>FS: txn preJoining.files, status UPLOADED at minFiles, then joining readiness
  C->>API: POST /api/hr/documents/portal {action:submit}
  HR->>API: GET /api/hr/documents/file/{docId}?file= (Pre-Joining.View)
  API->>ST: download
  HR->>FS: verifyDocument VERIFIED/REUPLOAD_REQUIRED/... + refreshJoiningDocumentState
```

#### 4B.7 Permission matrix (exact strings)

| Operation | Check (resource › action) | Enforced where |
|---|---|---|
| Create offer | `HR & Recruitment.Offers` › `Add` | UI `offer-panel.tsx:384`; rule `firestore.rules:1431` |
| Approve offer | Named in `pendingApproverIds`, else `Offers › Approve` | UI `offer-panel.tsx:281-287`; rule `hrOfferStepOk` `:1422-1427` |
| Edit/save offer letter | `Offers › Add` / `Edit` / `Send` | UI `offer-letter-page.tsx:89`; rule = any Offers action `:1436` |
| Send offer / email offer | `Offers › Send` (+ `HR & Recruitment › View Module` on API) | UI `offer-panel.tsx:299,332`; API `offer/email/route.ts:46-47` |
| Record accept/decline | `Offers › Record Response` | UI `offer-panel.tsx:306`; rules `:1450,1463` (preJoining/joining create) |
| Withdraw | `Offers › Withdraw` | UI `offer-panel.tsx:316` |
| Delete offer | `Offers › Delete` (blocked for SENT/VIEWED/ACCEPTED, `hr-delete.ts:136-142`) | `HrDeleteButton` + rule `hrDeleteStep` |
| Appointment letter save/email | any of `Joining › Confirm Joining`, `Postpone`, `Mark Not Joined`, `Manage Onboarding`, `Create Employee` | UI `appointment-letter-page.tsx:110-111`; API `appointment/email/route.ts:25,40-43`; rule `firestore.rules:1468` |
| View letter pages | above, or `canViewSalary` | UI only |
| Templates / checklist / portal / email settings | `Settings › Edit` (view: `Settings › View`) | UI `settings-hub.tsx:90,122`; rule `firestore.rules:1162` |
| Document page | `Pre-Joining › View` | UI `candidate-documents-page.tsx:283`; shell `module-layout-shell.tsx:57` |
| Add/edit/remove requests, HR upload, remove file | `Pre-Joining › Upload` | API `items/route.ts:52`, `upload/route.ts:95`, `files/route.ts:64` |
| Open file | `Pre-Joining › View` | API `file/[documentId]/route.ts:26` |
| Link create/regenerate/close/reopen/update, link email | `Pre-Joining › Send Reminder` | API `link/route.ts:53`, `email/route.ts:35` |
| Verify / Under verification / Reject / Re-upload | `Pre-Joining › Verify` | UI + rule `firestore.rules:1455-1456` |
| Waive | `Pre-Joining › Waive` | UI + rule `:1457` |
| Adopt earlier rows | `Offers › Record Response` or `Pre-Joining › Upload` | API `adopt/route.ts:30-33` |
| Unused catalogue entries | `Settings › Manage Offer Templates`, `Settings › Manage Document Checklist` | Defined in `src/lib/permissions.ts`; zero references |

#### 4B.8 Public portal security review

| # | Finding | Evidence | Label |
|---|---|---|---|
| S1 | Token entropy is adequate: offer 192-bit (browser WebCrypto), documents 192-bit (`node:crypto randomBytes(24)`). Unknown and cleared tokens return the same answer; activity paths strip the token | `hr-requirement-service.ts:3436-3444`; `hr-document-portal-server.ts:122`; `api/hr/offer/route.ts:104-106,169-170` | Confirmed (code) |
| S2 | Tokens are stored in **plain text** on documents readable by every HR module user (`offers` and `candidates` read = `hrUser()`), so any HR user can open or act on any candidate's offer or upload link | `firestore.rules:1287,1430` | Confirmed (repo rules) |
| S3 | `candidates.documentPortal` is meant to be server-written, but the repo candidate rule lets `Candidates › Edit` holders update any non-`candidateNumber` field. A browser write could set a known token, `status:'OPEN'`, `expiresAt:null` and `allowAdditions` | `firestore.rules:1289-1290`; claim `hr-document-portal.ts:180` | Confirmed (repo rules); live rules not verified |
| S4 | The offer token is minted in the browser and written through rules that let any Offers-action holder update `portalToken`, `status`, `offeredCtc` etc. after creation (only leaving PENDING_APPROVAL is guarded) | `firestore.rules:1434-1436` | Confirmed (repo rules) |
| S5 | Accept is not idempotent under concurrency: the status check is outside the Admin transaction (which reads only the counter), so two simultaneous POSTs can create two joining records and two checklists | `api/hr/offer/route.ts:148-150,213-267` | Inferred |
| S6 | Public POST accepts unbounded, unvalidated strings (`reason`, `declaration`, `signedOfferUrl`), stored verbatim. Any `decision` other than `'reject'` is treated as accept | `api/hr/offer/route.ts:133-138,174-266` | Confirmed (code) |
| S7 | `acceptanceIp` is the raw `x-forwarded-for` header (client-supplied chain, not parsed) | `api/hr/offer/route.ts:263` | Confirmed (code) |
| S8 | No rate limiting on any public route (`/api/hr/offer`, `/api/hr/documents/portal`, `/upload`, `/files`). Guessing is infeasible, but a leaked token allows unlimited uploads within limits | No limiter found in `src/app/api/hr/**` | Confirmed (code) |
| S9 | Upload reads the whole multipart body into memory (`request.formData()`, then `arrayBuffer()` per file) before validating. Up to 10 × 25 MB per request when `maxFileMb=25`; no overall body cap in code | `upload/route.ts:69-76,121-125` | Confirmed (code); platform limits not verified |
| S10 | Content checks are magic bytes only: any ZIP passes as .docx and any OLE file as .doc; PDFs are not sanitised; no malware scan. HR opens PDFs and images inline from a blob URL | `hr-document-portal.ts:450-470`; `hr-document-portal-client.ts:88-112` | Confirmed (code) |
| S11 | The candidate-additions cap is checked outside the write transaction (parallel requests can exceed `maxCandidateAdditions`) | `upload/route.ts:148-152` vs transaction `:194` | Inferred |
| S12 | Files are private: Storage prefix closed to browsers; read only via the authenticated file route with path-prefix and org checks; `no-store` + `nosniff` | `storage.rules:133-135,174`; `file/[documentId]/route.ts:35-61` | Confirmed (repo rules + code) |
| S13 | Public offer GET returns CTC, joining bonus, conditions, reporting manager and the rendered letter (candidate address, mobile, email when the template shows them) plus the full company profile (PAN/CIN/GST registrations). These are appropriate for the candidate but exposed to anyone holding the link for up to 15 days | `api/hr/offer/route.ts:44-67,121-129` | Confirmed (code) |
| S14 | `enableCandidatePortal=false` is not enforced server-side; the token is still minted and works | `offer/email/route.ts:78` is the only reader | Confirmed (code) |
| S15 | The offer page has no `noindex` metadata (the documents page has one). Both tokens travel in query strings to the API (server/access logs) | `(public)/offer/[token]/page.tsx` (client, no metadata); `(public)/documents/[token]/page.tsx:4-9` | Confirmed (code) |
| S16 | The public offer route does not check `isDeleted` on the offer (defence in depth only; delete is blocked while SENT/VIEWED) | `api/hr/offer/route.ts:87-97`; `hr-delete.ts:138-142` | Confirmed (code) |

#### 4B.9 Bugs and inconsistencies

| # | Issue | Evidence | Impact | Sev |
|---|---|---|---|---|
| B1 | The offer email allows ACCEPTED "copy for records", but acceptance clears `portalToken` and the route then requires it | `offer/email/route.ts:24,67`; `api/hr/offer/route.ts:265`; `hr-requirement-service.ts:4015` | Post-acceptance copy email is impossible (409) | Low |
| B2 | Off-by-one on offer validity. The portal calls `evaluateOfferValidity` without `asOf` (`new Date()` with time of day), so `dayDifference` floors to −1 from 00:00 on the `validUntil` date and the offer becomes "expired". The letter and email say "accept by {validUntil}", and the cron uses `validUntil < today`. Tests pass only because they use date-only `asOf` | `hr-policy.ts:2335-2357`, `:25-26`; `api/hr/offer/route.ts:114,151`; `api/hr/sla/route.ts:210`; `tests/hr-domain.test.mjs:690-693` | The candidate loses the last day stated in the letter (from 05:30 IST on a UTC server) | Med |
| B3 | Portal accept/decline skip `notifyHr` and `refreshRequirementCounters`; HR-recorded ones do both | `api/hr/offer/route.ts:174-338` vs `hr-requirement-service.ts:4040-4058,4124-4139` | Recruiters are not alerted to online responses; requirement offered/accepted counts go stale | Med |
| B4 | An empty saved checklist is honoured on HR acceptance but replaced by the default on portal acceptance and link seeding | `hr-requirement-service.ts:192-196` vs `hr-document-portal-server.ts:409-413`, `api/hr/offer/route.ts:274` | Same org, different checklists depending on who records the acceptance | Low |
| B5 | Three readiness calculators: browser/admin refresh (level-based, deleted rows excluded), the SLA cron (`data.mandatory`, deleted rows **included**, overwrites `documentsReady`/`documentCompletionPercent`), and the confirm-joining dialog (`document.mandatory`) | `hr-requirement-service.ts:4337-4343`; `hr-document-portal-server.ts:637-638`; `api/hr/sla/route.ts:252-262,294-298`; `joining-panel.tsx:621-628` | The nightly sweep can flip a ready joining back to not-ready (or the reverse) after a request was removed | Med |
| B6 | "Add standard checklist" on the HR page ignores `appliesTo` employment types | `candidate-documents-page.tsx:413-416` | Requests documents that do not apply (e.g. apprentice-only) | Low |
| B7 | A second offer for a returning candidate: rows from an earlier joining (with both ids) count as "already asked" but are not adopted, so the new joining may get no rows for those documents. Rows with only `joiningRecordId` get the new `offerId` while keeping the old joining id | `planChecklistSeed` `hr-document-portal-server.ts:178-194`; `generatePreJoiningChecklist` `hr-requirement-service.ts:4211-4219,4245`; test `hr-document-portal.test.mjs:217-238` (adopts `r2` with `joiningRecordId:'old'`) | Readiness of the new joining under-counts; cross-linked rows | Low |
| B8 | The offer letter stays editable in PENDING_APPROVAL/APPROVED, so wording, the CTC clause text and the joining date can change after approval without re-approval | `OFFER_LETTER_EDITABLE_STATUSES` `hr-requirement-service.ts:3714`; `:3771-3786` | Approved terms can drift before sending | Med |
| B9 | Withdrawing does not reset the selection proposal or the application stage | `withdrawOfferUnguarded` `:4142-4177`; `offer-panel.tsx:155-160` | No UI path to re-offer; pipeline shows OFFERED for a withdrawn offer | Med |
| B10 | `employmentConditions` / `specialConditions` / `ctcBreakup` never reach the letter, PDF or email (no tokens), and `ctcBreakup` and `specialConditions` are not even collected | `OFFER_LETTER_TOKENS` `hr-offer-letter.ts:135-164`; `offer-panel.tsx:529-541` | HR-entered conditions are invisible on the legal document | Med |
| B11 | `{joiningDate}` is filled in the portal intro and the document email before the candidate is "welcomed" | `hr-document-portal-server.ts:242-261,294`; vs `:286-288` | Leaks a joining date that welcome gating hides elsewhere | Low |
| B12 | Removing a document request leaves its Storage objects | `documents/items/route.ts:126-152` | Orphaned personal data in Storage | Low |
| B13 | Upload writes two central audit entries | `upload/route.ts:251-274`; `hr-activity-server.ts:45-53` | Duplicate rows in Application Update Status | Low |
| B14 | HR acceptance auto-email needs `Pre-Joining › Send Reminder`, a different right from `Offers › Record Response` | `hr-requirement-service.ts:4065-4067`; `documents/email/route.ts:35` | Silent "not emailed" for some HR users | Low |
| B15 | Reminder badges in the pre-joining list use hard-coded `[7,3,1,0]`, not settings | `joining-panel.tsx:169-173` | UI and cron disagree when settings change | Low |
| B16 | Offer portal actor id is the raw `candidateId` in `hrActivities`; the document portal uses `candidate:<id>` | `api/hr/offer/route.ts:156`; `hr-document-portal-server.ts:66-69` | Inconsistent candidate identity in HR trail | Low |
| B17 | Manual letter reference numbers are not checked for uniqueness, and `{seq}` is not padded | `hr-requirement-service.ts:3742`; `hr-offer-letter.ts:662-663` | Possible duplicate references | Low |

#### 4B.10 Tests (read, not run)

| Test file | What it asserts |
|---|---|
| `tests/hr-offer-letter.test.mjs` (12 tests) | Indian number words and grouping; 5 date styles with ordinal `sup`; `letterFinancialYear` (Apr–Mar) and `formatLetterReference` (`SEL/2026-27/HR/424`, unknown tokens kept); `**`/`*` marks and token rendering (values never parsed as marks); shipped letter filled from an offer; annual CTC, switched-off clauses, `__________` blanks; sanitising partial templates/editions; Mr/Ms from gender; page-setup clamping; the letter's own joining date vs letter date; appointment template distinct (title, reference format, `employeeCode`/`offerReferenceNo` tokens, +2 clauses) |
| `tests/hr-offer-email.test.mjs` (12 tests) | Subject/message token fill; button link present, letter only when `includeLetter`; HTML escaping of record text; no-portal variant; settings sanitiser (cc filter/cap, replyTo); default = PDF attached, not inline; **PDF**: A4 595×842, page count, title metadata; Legal 612×1008 and non-WinAnsi characters do not throw; PDF file name and logo type sniffing; email frame layout (logo, band, footer); appointment facts precedence (joining over offer, offer-letter reference); appointment email badge, no button |
| `tests/hr-document-portal.test.mjs` (18 tests) | Level fallback from `mandatory`; sort order; file limit clamping; suggested counts by name; checklist entry fill; portal settings sanitiser; token fill; `documentFileProblem`; magic-byte matching; safe file names (no colon); link state, 48-hex token, expiry maths; `documentStatusAfterFiles` transitions and `candidateMayEdit`; `planChecklistSeed` (dedupe, `appliesTo`, adopt); `seedCandidateChecklist` against a fake Firestore (writes, adopts, refreshes joining); candidate view hides paths and HR fields; request email escaping and grouping; email frame; `logPortalActivity` writes both trails with `/documents` page path |
| `tests/hr-domain.test.mjs:690-693` | `evaluateOfferValidity` with date-only `asOf` (does not catch B2) |
| `tests/document-numbers.test.mjs` | **Not relevant to HR**: covers only SFR, Daily Requisition and Store GRN series (`DOCUMENT_SERIES`). HR offer, appointment, joining and letter numbering is outside the central series registry |
| Not covered by tests | API routes (`api/hr/offer`, `documents/*`, email routes), browser service functions (`createOffer`, `sendOffer`, `acceptOffer`, `saveOfferLetter`, `verifyDocument`), Firestore and Storage rules, the public pages |

#### 4B.11 Could not be determined

- Whether `/api/hr/sla` is scheduled in production. Only `vercel.json` lists it; App Hosting needs an external scheduler. Offer auto-expiry and reminders therefore have no confirmed schedule.
- Live Firestore/Storage rules (the repo files are partial). S2–S4 describe the repo rules only.
- SMTP delivery, Gmail/Outlook rendering of the cid logo, and whether `after()` completes on App Hosting after the response.
- The production value of `NEXT_PUBLIC_APP_URL` / `APP_BASE_URL` (portal links in emails), and platform request-body limits for the upload route.
- Whether any production offers have non-empty `ctcBreakup` (possible only via data written outside the UI).

---

## 5. Current recruitment workflow

### 5A. End-to-end flow as implemented

This section describes the workflow **as the code implements it** at `e75c8842`, not the specification. Each stage is analysed in detail in the stage tables of §4A.3 (requirements), §5B.3 (candidates and selection), §8A.5 (interviews), §4B.5 (offers and documents) and §8C.4 (joining). Unless stated otherwise, every transition is performed by the acting user's browser through `src/lib/hr-requirement-service.ts`, using the Firestore client SDK.

#### 5A.1 Flowchart (implemented paths only)

Dashed edges are optional or conditional. Nodes marked NOT IMPLEMENTED show where the flow stops today.

```mermaid
flowchart TD
  P["Manpower plan line (optional)<br/>hrManpowerPlans<br/>status is a free field, no approval"] -. "advisory sanction check" .-> R1
  R1["Requirement wizard (5 steps)<br/>hrRequirements: DRAFT<br/>number HR-REQ-FY-NNNNN"] --> R2{"Submit"}
  R2 -- "requirement approval off,<br/>or every stage skipped" --> R4
  R2 -- "rule matched: stage 1" --> R3["PENDING_HOD / HR / BUDGET / MANAGEMENT<br/>pendingApproverIds; trail in hrRequirementApprovals"]
  R3 -- "Approve: next stage" --> R3
  R3 -- "Send back" --> R1
  R3 -- "Reject" --> RX["REJECTED<br/>edit refused; resubmit unchanged"]
  RX -- "resubmit" --> R2
  R3 -- "final Approve" --> R4["RECRUITER_ASSIGNMENT_PENDING<br/>SLA clock starts"]
  R4 -- "Assign recruiter" --> R5["OPEN, then recruiting sub-status<br/>derived from counters after each step"]
  R5 --> C1["Candidate created or picked<br/>candidates (+ resume in Storage)<br/>or Talent Pool"]
  C1 --> C2["Application NEW<br/>candidateApplications"]
  C2 --> C3["Screening: SHORTLISTED<br/>or exit REJECTED / ON_HOLD / TALENT_POOL"]
  C3 --> I1["Schedule interview<br/>interviews; stage INTERVIEW_1 / 2 / FINAL"]
  I1 -. "Office Hub on" .-> OH["Office Hub meeting, Google Meet link,<br/>panel invitations and reminders,<br/>designed candidate email"]
  I1 --> I2["Panel feedback (7 criteria, recommendation)<br/>interviewFeedback; score copied to application"]
  I2 -. "next round" .-> I1
  I2 --> S1["Selection proposal (annual CTC)<br/>selectionProposals"]
  S1 --> S2{"CTC outside grade band beyond tolerance<br/>AND compensation approval on?"}
  S2 -- "no" --> S3["stage SELECTED<br/>compensation NOT_REQUIRED"]
  S2 -- "yes" --> S4["stage COMPENSATION_APPROVAL<br/>compensationApprovals chain"]
  S4 -- "all stages approve" --> S3b["compensation APPROVED<br/>application stage NOT moved"]
  S4 -- "reject" --> S5["proposal REJECTED<br/>no revise path"]
  S4 -. "approval switched off: HR enters CTC" .-> S3
  S3 --> O1["Create offer<br/>offers: PENDING_APPROVAL or APPROVED"]
  S3b --> O1
  O1 -- "offer approval stages (approve only)" --> O2["offer APPROVED"]
  O1 -- "no offer approval" --> O2
  O2 --> O3["Send: 48-hex token, letter fixed with<br/>SEL/FY/HR/n reference; auto email with PDF;<br/>stage OFFERED"]
  O3 --> O4{"Candidate response<br/>portal /offer/token or HR records it"}
  O4 -- "decline" --> OX["offer REJECTED<br/>stage OFFER_REJECTED"]
  O4 -- "no answer by validUntil" --> OE["EXPIRED by nightly job<br/>(application stays OFFERED)"]
  O4 -- "accept" --> J1["offer ACCEPTED; stage OFFER_ACCEPTED<br/>joiningRecords created (HR-JON);<br/>preJoining checklist seeded; upload link emailed"]
  J1 --> D1["Candidate uploads at /documents/token<br/>HR verifies / waives / asks for re-upload<br/>readiness rolled onto the joining"]
  D1 --> J2{"Joining screen"}
  J1 --> J2
  J2 -- "Postpone" --> JP["POSTPONED"]
  J2 -- "Did not join / offer cancelled" --> JN["NOT_JOINED / OFFER_CANCELLED<br/>stage NO_SHOW / WITHDRAWN"]
  J2 -- "Confirm (documents check optional)" --> E1["JOINED; employees doc (Firestore) with code ENNNNN,<br/>stage JOINED; requirement joined count,<br/>auto FILLED when complete"]
  E1 --> E2["Onboarding checklist<br/>7 manual ticks"]
  E1 --> E3["Appointment letter<br/>print / email PDF"]
  E1 -.-> G1["greytHR employee creation<br/>NOT IMPLEMENTED"]
  E1 -.-> G2["App login creation<br/>NOT IMPLEMENTED (manual Add User)"]
```

#### 5A.2 Stage-by-stage summary

The stage tables in the chapter sections hold the full detail and citations.

| # | Stage | Who initiates | Information entered | Validations applied | Approval required | Records created / updated | Status changes | Notifications | How the next stage starts | Rejection, cancellation, revision, exceptions |
|---|---|---|---|---|---|---|---|---|---|---|
| 1 | Manpower plan (optional) | HR with `Manpower Planning › Add/Edit` | FY, department/project, designation, sanctioned count, free status | Field-control required fields (browser) | None (`Approve` never checked) | `hrManpowerPlans` | Plan status is typed freely | None | Read by the wizard's advisory sanction check (matched by value; ignores FY and status) | Edit/delete; no versioning |
| 2 | Requirement creation | `Requirements › Add` (form records the requesting manager) | Department, project/site, designation, grade, quantity, type/reason, replacement employee, experience, skills, budget (expected CTC; band copied from grade), justification, priority, joining date | Field control (browser); requirement form re-checked in the service (`service:627-636`); duplicate and sanctioned-strength **warnings only** | None to save a draft | `hrRequirements` (DRAFT), `hrCounters` (HR-REQ number), `hrActivities` + `userLogs` | → DRAFT | None | Submit | `projectHeadId` set from a name field (§13 H2); attachments not uploadable |
| 3 | Submission and approval | `Requirements › Submit`; then the approvers named on each stage | Remarks (mandatory per settings), decision | Rule matching on type, grade (senior management), replacement, critical, above sanction; approver resolution (users, roles, department head user id, project head, requesting manager); skip-self; allowed actions per settings | Per matched rule, sequential stages; none if requirement approval is off | Requirement `status`, `pendingApproverIds`, stage index; append-only `hrRequirementApprovals`; activities | DRAFT → SUBMITTED / PENDING_HOD/HR/BUDGET/MANAGEMENT → RECRUITER_ASSIGNMENT_PENDING (APPROVED is never persisted) | `approvalRequested` to stage approvers; `requirementApproved`; `requirementRejected`; clarification → requesting manager | Final approval sets RECRUITER_ASSIGNMENT_PENDING and starts the SLA clock | Reject → REJECTED (edit blocked, §13 M1); send back → DRAFT; clarification has no reply path; Forward and Delegate run the same code; cancel allowed while pending; stage order **not** enforced by rules |
| 4 | Recruiter assignment and recruiting | `Requirements › Assign Recruiter` | Primary and secondary recruiters | Requirement must be awaiting assignment | None | Requirement recruiters, status | → OPEN, then derived sub-statuses (SOURCING … PARTIALLY_FILLED) after every pipeline step via `refreshRequirementCounters` | `recruiterAssigned` | Recruiter sources candidates | Hold/resume (SLA not paused until resume); close (draft can be closed); cancel (full cancel reclassifies late-stage candidates, §13 H1); nightly SLA escalation |
| 5 | Sourcing and application | `Candidates › Add`, `Pipeline › Add Candidate`, Talent Pool → pipeline (referrals are not converted) | Candidate profile, resume (PDF/Word ≤5 MB), source | Duplicate fingerprint (mobile, email, PAN; advisory only); do-not-hire blocks applications; one live application per requirement; requirement recruiting | None | `candidates`, Storage `hr-resumes/{org}/{id}`, `candidateApplications` (NEW), `applicationCount`, counters | Application → NEW | `candidateAssigned` to recruiter | Screening or interview scheduling from the board | Deleted applications still block re-adding (§13 M7); no reassignment between requirements |
| 6 | Screening and shortlisting | `Pipeline › Screen` / `Move Stage` | Screening result, remarks | `evaluateStageMove` for manual moves (browser); screening itself does not check the current stage | None | Application `stage`, `screening`, `stagesReached`, `previousStage` | NEW → SHORTLISTED, or exit REJECTED / ON_HOLD / TALENT_POOL | None | Interview scheduling | Exit reason optional by default; no exit reason on screening exits; no UI to resume held or pooled candidates |
| 7 | Interview | `Interviews › Schedule` | Application, round, date/time, duration, mode (at office / remote / both), venue and map link, meeting link, panel with per-person seating, candidate invitation choice, Office Hub on/off | At least one interviewer, a date, requirement recruiting; http(s) links only (no clash, past-date or availability check) | None | `interviews` (number), application stage and `interviewCount`, Office Hub meeting and reminder rows, Google event | Application → INTERVIEW_1 / INTERVIEW_2 / FINAL_INTERVIEW; interview SCHEDULED | Office Hub invitations (in-app, email, Google Calendar) and the designed candidate email; without a meeting, `interviewScheduled` to the panel | Panel submits feedback | Reschedule (time only) and cancel propagate only when a meeting exists; cancel does not roll back the stage; no-show not recordable |
| 8 | Feedback and evaluation | Named panellist (needs HR `View Module`) | 7 criteria rated 1–5, recommendation, comments | Must be on the panel; append-only; revision needs `My Interviews › Revise Feedback` | None | `interviewFeedback`; interview summary; application `latestInterviewScore`, `panelRecommendation` | Interview marked complete on first submission; application stage unchanged | None (feedback-pending switch has no sender) | HR schedules the next round or opens selection | Feedback accepted in any interview status; HR has no screen for written comments |
| 9 | Selection and CTC | `Selection › Add` | Proposed annual CTC, joining date, remarks | Requirement recruiting; CTC > 0; band check (requirement's stored band, else grade master), tolerance, below-band flag (`policy:1055-1141`) | Compensation approval if outside band beyond tolerance **and** enabled | `selectionProposals`; application stage; `compensationApprovals` when needed | Application → SELECTED or COMPENSATION_APPROVAL | `candidateSelected`; `compensationApprovalRequired` to stage approvers | Offer creation (or wait for approval) | No withdraw/revise (delete only); no stage, do-not-hire or existing-proposal checks; band 0 skips approval (§13 H3) |
| 10 | Compensation approval / manual CTC | Named approvers; or HR with Selection rights via "Enter CTC" when approval is off | Decision, approved CTC (≤ proposed), remarks | Approver named on the record (rule); approved ≤ proposed (rule) | The fixed compensation chain | Approval status/stage; proposal `compensationApprovalStatus`, `approvedCtc`; with approval off, the pending approval is withdrawn and the application moves to SELECTED | Proposal APPROVED / REJECTED; application stage **not** moved on approve/reject | Next-stage approvers; final "compensation approved" to recruiter and HR Manager; nothing on rejection | Offer creation allowed by `canReleaseOffer` | Rejection is a dead end; a later stage with a blank CTC resets an earlier reduction (§13 M10) |
| 11 | Offer creation and approval | `Offers › Add`; offer approvers if enabled | Offer terms (CTC from the approved or selected figure, designation, grade, joining date, validity, reporting to) | `canReleaseOffer`: compensation cleared; offered ≤ approved (browser only) | Offer approval stages if `requireOfferApproval` (Approve only) | `offers` (number); proposal → OFFERED; application `offerId` | Offer PENDING_APPROVAL → APPROVED (or created APPROVED) | `approvalRequested` to offer approvers; `offerApproved` | Send | Withdraw leaves proposal and application at OFFERED (§13 M28); letter stays editable after approval |
| 12 | Offer send | `Offers › Send` | Letter edits (reference, dates, page setup), recipient | Offer APPROVED | None | Offer SENT, `portalToken` (browser-minted), `portalTokenExpiresAt` (default 15 days), letter fixed with reference from `hrCounters`; email outcome fields | Offer → SENT; application → OFFERED | Offer email with PDF (auto unless switched off) | Candidate response | Email failure keeps the offer sent and shows "Email failed" for resend |
| 13 | Candidate response | Candidate on `/offer/[token]`, or HR with `Offers › Record Response` | Accept with declaration and optional signed-copy URL; or decline with reason | Token valid, link not expired, offer SENT/VIEWED, `evaluateOfferValidity` (expires at the start of `validUntil` day, §13 M21) | None | Offer ACCEPTED/REJECTED (token cleared, IP recorded); application stage; on accept: `joiningRecords` (HR-JON), `preJoining` checklist, upload link | → OFFER_ACCEPTED or OFFER_REJECTED; VIEWED on first open | HR-recorded path: `offerAccepted` / `offerRejected` to recruiter and managers. Portal path: **none** | Document collection | Nightly job expires unanswered offers about a day late; acceptance not atomic (duplicate joinings possible) |
| 14 | Pre-joining documents | HR (`Pre-Joining › Send Reminder/Upload/Verify/Waive`) and candidate (token) | Checklist rows (level, min/max files, due date, notes); files | Token open and not expired; file type, size, signature bytes; minimum file count → UPLOADED | None | `preJoining` rows, Storage `hr-resumes/documents/…`, `candidates.documentPortal`, joining `documentsReady` and % | Document PENDING → UPLOADED → UNDER_VERIFICATION → VERIFIED / REJECTED / REUPLOAD_REQUIRED / WAIVED | Upload-link emails (manual, and automatic on acceptance); internal T-7/3/1/0 joining reminders from the nightly job; **no** candidate reminders or HR alerts on uploads | Joining confirmation | Nightly job recomputes readiness with legacy logic (§13 M26); removed requests leave files in Storage |
| 15 | Joining confirmation and employee creation | `Joining › Confirm Joining` | Actual joining date, employee code (auto or typed), employee details (PAN, bank, UAN, address…) | Joining not already JOINED (checked outside the transaction); optional documents-ready check | None | `joiningRecords` JOINED with `employeeId`/`employeeCode`; new `employees` doc (auto id); `hrCounters` (employee code); application JOINED; requirement joined count | Joining → JOINED; application → JOINED; requirement → FILLED when complete | `candidateJoined` | Onboarding and appointment letter | Postpone / did not join / offer cancelled (all gated on `Postpone`); duplicate employees possible on concurrent confirm; no greytHR push; no login created |
| 16 | Onboarding and appointment letter | `Joining › Manage Onboarding`; any of five Joining rights for the letter | Seven onboarding ticks; letter edits; recipient | Letter must be saved before emailing; closed joinings refused | None | `joiningRecords.onboarding`, `appointmentLetter`, `appointmentEmail*` | None | Appointment email with PDF to the candidate | End of the HR flow | Onboarding ticks trigger nothing (no email request, attendance, payroll or login) |

#### 5A.3 Cross-cutting behaviour of the flow

- **Counters.** After each pipeline, interview, selection, offer, joining or delete step the browser calls `refreshRequirementCounters` (`service:1952`). It recomputes counts and the recruiting sub-status. Portal accept/decline and nightly offer expiry do **not** call it, so requirement figures go stale until the next HR action (§13 M23, M22).
- **Activity and audit.** Each step writes `hrActivities` (the requirement's Activity tab) and, since `e75c8842`, a `userLogs` event (§10). Portal actions are logged as `candidate:<id>` with page `/offer` or `/documents`.
- **Requirement status is mostly derived.** After approval, the recruiting sub-status is recomputed from application counts, and FILLED is set automatically when joined ≥ required.
- **Enforcement location.** Every rule listed under "Validations" is browser code unless marked as a rule. See §7.10 and §10 for what Firestore rules enforce.

---

### 5B. Candidates, pipeline and selection

**Scope.** Candidate master, resumes, do-not-hire, talent pool, referrals, agencies, applications, the recruitment pipeline board, screening, selection proposals, CTC rules, the compensation-approval outcome as it affects the pipeline, and CTC entry when approval is switched off. The approval engine is in §7; interviews, offers and joining are in §8A, §4B and §8C, and are covered here only where they change an application's stage.
**Evidence base.** Repo `d:\Application Dev\SEL Live`, HEAD `e75c8842`, clean tree, read only. Nothing was executed: no app, no tests, no Firebase. Every claim cites `path:line`. Labels: **Confirmed (code)** means read in source. **Inferred** means deduced from code. **Not verified at runtime** means it was never observed running.
**Rules caveat.** The repo's `firestore.rules` is known to be partial against production (project memory: "rules for older items unpublished"). Every statement below about what rules permit describes the **repo copy** and is **Not verified at runtime** against the live rules.

---

#### 5B.0 Architecture at a glance

- **All writes happen in the browser.** `src/lib/hr-requirement-service.ts` is `'use client'` (line 1). It uses the Firestore client SDK, so every transition runs under the signed-in user's security rules (header comment `hr-requirement-service.ts:121-134`). There is **no API route** for candidates, applications, screening, selection or compensation. Only two server paths touch this scope: the resume API (`src/app/api/hr/resumes/**`, Admin SDK) and the candidate offer portal (`src/app/api/hr/offer/route.ts`, Admin SDK), which writes application stages on accept or decline. **Confirmed (code).**
- **Reads are whole-organisation live listeners.** `useHrCollection` (`src/components/hr/use-hr-config.ts:224-246`) subscribes to `where organizationId == org` and drops `isDeleted` rows in the browser. The candidate profile page alone opens 6 such listeners (`candidate-detail.tsx:182-187`). **Confirmed (code).**
- **Double-submit guard.** Every exported write is wrapped in `guardInFlight` (`hr-requirement-service.ts:5092-5133`; `src/lib/hr-in-flight.ts:12-34`). The guard keeps a **module-level Map in one browser tab**: it de-duplicates identical calls in that tab only. It does nothing about other tabs or other users. **Confirmed (code).** Tested in `tests/hr-in-flight.test.mjs`: identical concurrent calls share one run, different args run separately, failures are shared and do not stick.
- **Audit trail.** `logHrActivity` (`hr-requirement-service.ts:429-462`) appends to `hrActivities`. It also fires an un-awaited `logUserActivity` into the central `userLogs` (mapping in `src/lib/hr-audit.ts`; `tests/hr-audit.test.mjs` asserts the mapping and that pay fields are masked for viewers without View Sensitive).
- **Undefined stripping.** Service writes go through `@/lib/firestore-safe-writes` (`hr-requirement-service.ts:20`). `agencies.tsx` is the exception: it imports raw `firebase/firestore` (line 5).

**Collections in scope** (`HR_COLLECTIONS`, `src/lib/hr-requirement.ts:88-119`)

| Collection | Holds | Written by (function, path:line) |
|---|---|---|
| `candidates` | Profile, resume file fields, source, do-not-hire flag, `inTalentPool`/`talentPoolCategories`, `applicationCount`, `employeeId` | `createCandidate` 2143, `updateCandidate` 2170 (no UI caller), `setCandidateDoNotHire` 2189, `addToTalentPool` 2216, `createApplication` 2348, `confirmJoining` ~4494, soft delete 5000 |
| `candidateApplications` | One row per candidate × requirement: `stage`, `previousStage`, `stagesReached[]`, `stageChangedAt/By`, embedded `screening`, `exitReason/Remarks/exitedAt`, `selectionProposalId`, `offerId`, `joiningRecordId`, interview score | See the automatic-transition table in 5B.2 |
| `talentPools` | Pool entry per candidate × category, with a snapshot of designation, skills, experience and location | `addToTalentPool` 2216; soft delete |
| `selectionProposals` | Proposed/approved CTC, band, variance, status, compensation status | `createSelectionProposal` 2924, `raiseCompensationApproval` 3200, `actOnCompensationApproval` 3290, `enterCompensation` 3091, `createOffer` 3573 |
| `compensationApprovals` | Chain instance: stages, `stageIndex`, `pendingApproverIds`, status | `raiseCompensationApproval` 3236, `actOnCompensationApproval`, `enterCompensation` (withdraw) 3131 |
| `hrReferrals` | Employee referral | `submitReferral` 4694; soft delete |
| `recruitmentAgencies` | Agency master and performance counters | `agencies.tsx:347,360` (direct SDK), `refreshAgencyPerformance` 4782 |
| `hrActivities` | Append-only HR trail | `logHrActivity` 429 |
| `hrCounters` | Document number sequences (candidate, application, selection, referral …) | `allocateHrNumber` 385 (transaction) |
| Storage `hr-resumes/{org}/{id}` | Resume bytes | `POST /api/hr/resumes` (Admin SDK) |

**Permissions in scope** (catalogue `src/lib/permissions.ts:366-387`; module key `'HR & Recruitment'`, sub-resources `'HR & Recruitment.<Page>'`)

| Resource | Actions defined | Actions any UI checks (grep of `can(…)`) | Defined but never checked in UI |
|---|---|---|---|
| Module | `View Module` | Gate for every HR page (`module-layout-shell.tsx:151,187`) | — |
| Candidates | View, View All, Add, Edit, Delete, Upload Resume, Set Do Not Hire, Export | View (page gate), Add, Export, Set Do Not Hire, Upload Resume, Delete (via `HrDeleteButton`) | **View All, Edit** |
| Pipeline | View, Add Candidate, Move Stage, Screen, Reject, Hold, Move To Talent Pool, Delete | View, Add Candidate, Move Stage, Screen, Delete | **Reject, Hold, Move To Talent Pool** (every exit is gated by Move Stage) |
| Selection | View, Add, Edit, Withdraw, Delete, View Sensitive Data | Add, Edit, Delete, View Sensitive Data (salary mask) | **Withdraw** (no withdraw function exists) |
| Compensation Approvals | View, Approve, Reject | none | **all**: decisions are authorised by `pendingApproverIds` alone (`hr-requirement-service.ts:3301-3303`) |
| Talent Pool | View, Add, Remove, Export | View, Add, Remove, Export (+ `Delete`, which is not in the catalogue) | — |
| Referrals | View, Refer, Process, Approve Reward, Delete | View (as "see all"), Delete | **Refer, Process, Approve Reward** |
| Agencies | View, Add, Edit, Deactivate, Delete, View Performance | View, Add, Edit, Delete, View Performance | **Deactivate** |

Page gate: `HrLayoutShell` lets a route through if the user holds `View Module` **and** `View` on the sidebar item's resource. `/hr/referrals` and `/hr/interviews/my` are open to any module user (`module-layout-shell.tsx:108,151-160`). The requirement workspace embeds `PipelineBoard` and `SelectionPanel` (`requirement-workspace.tsx:774-784`) **without** checking `Pipeline.View` or `Selection.View`. Action buttons inside still check their own permissions. **Confirmed (code).**

Salary masking (`canViewSalary` = `Reports.View Sensitive Data` ∨ `Selection.View Sensitive Data` ∨ `Dashboard.View Financial Values`, `use-hr-config.ts:176-179`) is **display-only**. The repo rules let any `View Module` holder read every candidate, proposal and approval document, CTC fields included (`firestore.rules:1057-1059`, `1287`, `1385`, `1401`). **Confirmed (code).**

---

#### 5B.1 Feature cards

##### F1. Candidate Database
| Field | Detail |
|---|---|
| Purpose | Organisation-wide candidate master list. |
| Existing functionality | 4 stat tiles: total, talent pool, applications, upload link sent (`candidate-database.tsx:183-188`). Free-text search over name, number, mobile, email, company, designation and skills; source filter; tabs All / Talent pool / Applied; sort by newest, name or experience (`146-171`); table or card view. Excel export **without CTC columns** (`190-208`). Row actions (`260-310`): Open; Docs (`/hr/documents/[id]`); a ⋯ menu with send document link, Add to talent pool (hidden when the candidate is do-not-hire or already pooled), Flag/clear do-not-hire; Delete. Expected CTC is masked by `canViewSalary` (`341`, `534`). |
| Page route | `/hr/candidates` → `src/app/(protected)/hr/candidates/page.tsx` → `CandidateDatabase` |
| Source files | `src/components/hr/candidate-database.tsx:120-590`; `use-hr-config.ts:168-246` |
| Backend implementation | None beyond Firestore listeners on `candidates` and `candidateApplications` (`123-124`). |
| Collections | `candidates`, `candidateApplications` (read) |
| Roles & permissions | Page: `HR & Recruitment`/`View Module` + `HR & Recruitment.Candidates`/`View`. Actions: `Candidates.Add`, `Candidates.Export`, `Candidates.Set Do Not Hire`, `Candidates.Delete`, `Talent Pool.Add`, `Pre-Joining.View`, `Pre-Joining.Send Reminder` (`175-180`). |
| Status | **FULLY IMPLEMENTED** as a register (list, search, filter, export, row actions). Code-evidenced; no UI test; **Not verified at runtime**. |
| Limitations | `Candidates.View All` is unused, and nothing scopes candidates to a recruiter (`ownerRecruiterId` is never written; grep finds no writer). The page loads the whole collection. Salary masking is UI-only. |
| Dependencies | `useHrConfig`, `HrDeleteButton` (`hr-delete.ts`), document-portal dialogs (§4B). |

##### F2. Candidate Profile
| Field | Detail |
|---|---|
| Purpose | One candidate's 360° view. |
| Existing functionality | Header with a Resume button and Delete (`candidate-detail.tsx:395-398`). Do-not-hire alert (`478-482`) and "Now an employee" alert. Metrics: applications, interviews, feedback, offers. Tabs: Overview, Applications, Interviews, Offers (Offers appears only when the candidate has one) (`251-256`). Overview shows CTC masked by `canViewSalary` (`584-587`) and a "Last rejection" field. |
| Page route | `/hr/candidates/[candidateId]` (`page.tsx`, client `useParams`) |
| Source files | `src/components/hr/candidate-detail.tsx:178-690` |
| Backend implementation | Read-only. Subscribes to 6 whole-org collections to show one person (`182-187`). |
| Collections | `candidates`, `candidateApplications`, `interviews`, `interviewFeedback`, `offers`, `joiningRecords` (read) |
| Roles & permissions | Page gate `Candidates.View` (prefix match `module-layout-shell.tsx:110-115`). Delete: `Candidates.Delete`. |
| Status | **PARTIALLY IMPLEMENTED.** View only. |
| Limitations | **No edit.** `updateCandidate` (`hr-requirement-service.ts:2170-2181`) has no caller anywhere in `src/` (**Confirmed (code)**, grep). Profile data, CTC and resume cannot change after creation. No per-candidate activity or stage history. No actions on applications from here: no move, no apply to another requirement. "Last rejection" reads `lastRejectionReason`, **which no code ever writes** (grep: read at `candidate-detail.tsx:560` and `candidate-database.tsx:837` only). |
| Dependencies | `ResumeLink` (`resume-file.tsx`), `HrDeleteButton`. |

##### F3. Add candidate + duplicate detection
| Field | Detail |
|---|---|
| Purpose | Create a candidate master record, warning when the person already exists. |
| Existing functionality | `AddCandidateDialog` (`candidate-database.tsx:602-1020`). Its fields come from `CANDIDATE_FORM` (`src/lib/hr-fields/candidate.ts`); only Name is locked, and HR can hide, require or rename the rest. A resume upload or link sits in the form. **Duplicate check** runs as the recruiter types: `findDuplicateCandidates({name, mobile, email, dateOfBirth}, candidates)` (`649-656`) against the live candidates already loaded in the browser. The match alert lists up to 3 hits, linked to their profiles, with the fields matched (`828-847`). |
| Matching rules | `hr-policy.ts:941-1023`. Mobile is normalised to its last 10 digits (`950-953`) and matches only when 10 digits long. Email is trimmed and lower-cased. PAN is upper-cased with spaces removed. A mobile, email or PAN hit is `exact`; name + DOB alone is `probable`. Exact matches sort first (`1022`). |
| Page route | `/hr/candidates` (Add button) |
| Backend implementation | `createCandidate` (`hr-requirement-service.ts:2143-2167`) requires a name and a mobile or email. It allocates `candidateNumber` through a transactional counter (`allocateHrNumber` 385), then runs `addDoc({...input, organizationId, candidateNumber, applicationCount: 0, audit})` and logs "Candidate added". **No server-side duplicate check, format validation or field-control enforcement.** The service comment says the caller owns duplicate detection (`2134-2141`). |
| Collections | `candidates`, `hrCounters`, `hrActivities` |
| Roles & permissions | UI `Candidates.Add` (`175`). Rules: create needs `hrUser()` ∧ `Candidates.Add` ∧ `createdBy == me` (`firestore.rules:1288`). Resume upload needs `Candidates.Upload Resume`. |
| Status | **PARTIALLY IMPLEMENTED.** Creation works. Duplicate detection is advisory and client-side only. An exact match **does not block** Save: `submitDisabled` ignores `exactDuplicate` (`candidate-database.tsx:740`); the footer only warns (`764-775`). This contradicts the policy comment that "control rule 63.8 requires reuse of the existing profile when the match is exact" (`hr-policy.ts:989-991`). |
| Limitations | Two recruiters adding the same person at once both succeed. Soft-deleted candidates are excluded from the check. PAN is not on the form, so PAN matching never runs at creation. Agency and referrer cannot be linked: only free-text `source`/`sourceDetail`, and `agencyId`/`referredByEmployeeId`/`isInternal` are never set by any UI. The input object is spread into the document, so a direct SDK call could set extra fields such as `doNotHire:false` or `inTalentPool`. |
| Tests | `tests/hr-domain.test.mjs:233-265`: mobile normalisation across country code and spacing; fingerprint fallback mobile → email → PAN; exact outranks probable; a short or empty mobile never matches everything. |
| Dependencies | `hr-field-control.ts` (tested in `tests/hr-field-control.test.mjs`), resume API. |

##### F4. Resume upload / storage
| Field | Detail |
|---|---|
| Purpose | Store a candidate's CV privately and open it for HR users. |
| Existing functionality | `ResumeUploadField` (`resume-file.tsx:160-305`) uploads as soon as a file is picked or dropped. Without `Upload Resume` it offers a link field only (`candidate-database.tsx:993`). Client checks type and size (`hr-resume.ts:50-55`). `ResumeLink`/`openStoredResume` open a PDF in a new tab or download a Word file (`resume-file.tsx:50-80, 95-153`). |
| Page route | Add candidate dialog; profile header; anywhere `ResumeLink` renders. |
| Backend implementation | `POST /api/hr/resumes` (`src/app/api/hr/resumes/route.ts:31-92`): authenticates the Firebase ID token; requires `HR & Recruitment`/`View Module` and `HR & Recruitment.Candidates`/`Upload Resume` (`34-36`). Accepts PDF, DOC or DOCX up to 5 MB (`hr-resume.ts:18-24`) and checks magic bytes (`resumeBytesMatch` 62-68). Writes `hr-resumes/{org}/{uuid}` via the Admin bucket and logs "Resume Uploaded" server-side. `GET /api/hr/resumes/[resumeId]` (`[resumeId]/route.ts:27-63`) requires `View Module` only; enforces an id pattern (`hr-resume.ts:31`); reads only the caller's org folder; sends `no-store` and `nosniff`; PDFs inline, Word files as attachment. The candidate doc stores `resumeFileId/Name/Size/ContentType`. |
| Collections / storage | Storage `hr-resumes/**`, denied to all clients (`storage.rules:133-135`) and excluded from the catch-all (`storage.rules:174`). `candidates` fields. |
| Roles & permissions | Upload: `Candidates.Upload Resume`. View: `View Module` (any HR module user). |
| Status | **PARTIALLY IMPLEMENTED.** Upload at creation and secure retrieval are complete in code. A resume **cannot be added, replaced or removed** on an existing candidate, because there is no edit UI (F2). Files uploaded and then abandoned (dialog cancelled, "Remove" clicked) stay in Storage: no delete endpoint, no cleanup. **Not verified at runtime.** |
| Limitations | The GET comment says interviewers on My Interviews can open resumes. That is true only if they hold `View Module`, which the route requires. `resumeUrl` is any free text rendered as `<a href>` (`resume-file.tsx:142-151`); React 19.2 (`package.json:154`) neutralises `javascript:` URLs, so the risk is low. No malware scan. |
| Tests | `tests/hr-resume-and-safe-writes.test.mjs:101-156`: content-type fallback by extension; rejects other types, empty and oversize files; signature check; filename sanitising; id pattern refuses path traversal. The routes themselves are not tested. |

##### F5. Do-not-hire flag
| Field | Detail |
|---|---|
| Purpose | Bar a person from future hiring, with a recorded reason. |
| Existing functionality | `DoNotHireDialog` (`candidate-database.tsx:1022-1106`). The reason is mandatory both to set and to clear the flag (locked field, `hr-fields/candidate.ts` `CANDIDATE_DO_NOT_HIRE_FORM`). There is a badge in the list and an alert on the profile. |
| Backend implementation | `setCandidateDoNotHire` (`hr-requirement-service.ts:2189-2213`) writes `doNotHire`, `doNotHireReason`, `doNotHireBy` (set to `''` on clear), `doNotHireAt` (null on clear). The activity log carries the reason as remarks. |
| Where enforced | `createApplication` refuses (`2287-2289`). The pipeline Add dialog hides flagged candidates (`pipeline-board.tsx:960`), as do the talent-pool Add dialog (`talent-pool.tsx:378`) and the candidate list's "Add to talent pool" item. |
| Where NOT enforced | `moveApplicationStage`, `recordScreening`, `scheduleInterview`, `createSelectionProposal`, `createOffer`. Flagging a candidate does **not** exit or freeze their live applications. Talent-pool matching still lists flagged candidates; adding them then fails in the service. **Confirmed (code).** |
| Collections | `candidates`, `hrActivities` |
| Roles & permissions | `Candidates.Set Do Not Hire`. Rules let that holder change only the 4 flag fields (`firestore.rules:1292-1293`). The reason requirement exists only in the client service. |
| Status | **PARTIALLY IMPLEMENTED.** Flag and audit work; enforcement is limited to creating new applications. |
| Limitations | The model comment promises "a reason and an authoriser" (`hr-requirement.ts:493-496`). In practice there is no second authoriser, and clearing the flag erases `doNotHireBy`. The history survives only in `hrActivities`. No notification. |

##### F6. Talent Pool
| Field | Detail |
|---|---|
| Purpose | Keep good unhired candidates findable and match them to new requirements. |
| Existing functionality | List of entries with `active !== false` (`talent-pool.tsx:65`), category filter, search, export, and remove (soft delete) (`166-172`). "Match against" an open requirement runs `matchTalentPool` and offers **Add to pipeline** → `createApplication(source 'Talent Pool')` (`95-130`). The Add to pool dialog (`360-420`) lists only non-do-not-hire candidates. The requirement workspace shows up to 8 suggestions and an add button (`requirement-workspace.tsx:216-243, 304-310, 661-690`). |
| Matching formula | `hr-policy.ts:2242-2322`. Score = 50 × (matched mandatory ÷ mandatory) + 15 × (matched preferred ÷ preferred) + 20 for the same designation + 10 for experience within min–max + 5 for the same location. Kept if score ≥ 30 (default); sorted descending; limit 20 on the page, 8 in the workspace. |
| Backend implementation | `addToTalentPool` (`hr-requirement-service.ts:2216-2261`) requires a category. It snapshots designation, skills, experience and location from the candidate, adds a `talentPools` doc, and sets `candidates.inTalentPool` and `talentPoolCategories`. Other entry paths: `moveApplicationStage` → `TALENT_POOL` calls `addToTalentPool` and **swallows errors** (`2429-2440`). |
| Collections | `talentPools`, `candidates` |
| Roles & permissions | `Talent Pool.View/Add/Remove/Export`; add to pipeline needs `Pipeline.Add Candidate`. Rules: create with `Talent Pool.Add` or `Pipeline.Move Stage`/`Move To Talent Pool`; update is soft delete only (`firestore.rules:1311-1317`). |
| Status | **PARTIALLY IMPLEMENTED.** |
| Limitations | `recordScreening` with result "Talent Pool" (`2457-2471`) and full requirement cancellation with the default "Talent Pool" disposition (`1662-1680`) set the stage `TALENT_POOL` but **create no pool entry**, so those candidates never appear in the pool. Snapshots are never refreshed. Nothing ever sets `active:false`, and `confirmJoining` clears `candidates.inTalentPool` (`4497`) without retiring the entries, so joined employees stay listed and matchable. The same candidate and category can be added twice (no dedupe); multi-category entries can produce duplicate match rows. |
| Tests | `tests/hr-domain.test.mjs:767-799`: scoring beats filtering (a partial skill match still surfaces), limit and threshold respected. |

##### F7. Employee Referrals
| Field | Detail |
|---|---|
| Purpose | Employees refer candidates; HR tracks rewards. |
| Existing functionality | Page open to every module user (`module-layout-shell.tsx:108`). Holders of `Referrals.View` see all referrals; others see only their own, filtered **in the browser** (`referrals.tsx:59,83`). Shows open requirements with an uncovered balance (`65-75`) and the reward amount and waiting days from settings (`179-185`). The Refer dialog (`REFERRAL_FORM`, `hr-fields/referral.ts`) calls `submitReferral` (`306-319`). Delete needs `Referrals.Delete` (`123`). The whole screen is replaced by a notice when `settings.referrals.enabled` is false (`137`). |
| Backend implementation | `submitReferral` (`hr-requirement-service.ts:4694-4735`) requires referrals enabled, a candidate name and a mobile. It allocates `referralNumber`, sets `status:'SUBMITTED'` and `referredByUserId = actor`, and logs activity. |
| Collections | `hrReferrals`, `hrCounters`, `hrActivities` |
| Roles & permissions | Any `View Module` holder may submit. Rules: create needs `referredByUserId == me` and status `SUBMITTED`; **update is soft delete only** (`firestore.rules:1479-1484`); read is any `hrUser`. |
| Status | **PARTIALLY IMPLEMENTED.** Submission and listing only. |
| Limitations | **NOT IMPLEMENTED:** referral processing (ACCEPTED/DUPLICATE/REJECTED), conversion into a candidate or application (`candidateId`/`applicationId` are never written), the reward lifecycle (`REWARD_DUE`/`REWARD_PAID`, `rewardAmount` never set), duplicate check against candidates, and notifying HR. The statuses exist only in the type (`hr-requirement.ts:1010`). The repo rules forbid any status update from the browser. Any employee can be picked as the referrer. The fallback writes the **user id** into `referredByEmployeeId` (`referrals.tsx:309`). Permissions `Refer`, `Process` and `Approve Reward` are unused. |

##### F8. Recruitment Agencies
| Field | Detail |
|---|---|
| Purpose | Agency master (agreement, fees) and agency performance. |
| Existing functionality | List sorted by joins; Add/Edit dialog (`AGENCY_FORM`: name locked; contact, GSTIN, agreement ref, validity, fee type %/flat, guarantee days, payment terms, status Active/Inactive/Blacklisted, permitted roles, notes); Delete; "Refresh performance" (`agencies.tsx:70-80`). |
| Backend implementation | Save writes **directly** with the raw SDK `addDoc`/`updateDoc` from the component (`agencies.tsx:325-372`), plus `logHrActivity`. `refreshAgencyPerformance` (`hr-requirement-service.ts:4782-4800`) counts `candidateApplications where agencyId == id`: submitted, plus shortlisted/interviewed/offered/joined (via `stagesReached` or the current stage's index). |
| Collections | `recruitmentAgencies`, `candidateApplications` (read) |
| Roles & permissions | `Agencies.Add/Edit/Delete/View Performance`. Rules `firestore.rules:1486-1493`: the counters-only update is allowed with `View Performance`. |
| Status | **PARTIALLY IMPLEMENTED.** |
| Limitations | **No UI anywhere sets `agencyId`** on a candidate or an application (grep finds no `agencyId` in `src/components`/`src/app`), so every performance figure stays 0 (**Inferred** from code). Refresh is manual only, despite the type comment saying the counters refresh on stage moves (`hr-requirement.ts:981`). The counts include soft-deleted applications. Status (Blacklisted), validity dates, permitted roles and fees are stored but never enforced or used: no fee calculation, `agencyNumber` never allocated, `invoiceDueAmount` never computed. `Agencies.Deactivate` is unused. |

##### F9. Candidate applications (one candidate, many requirements)
| Field | Detail |
|---|---|
| Purpose | Link a candidate to a requirement's pipeline. |
| Existing functionality | Entry points: Pipeline › Add candidate (`pipeline-board.tsx:911-1100`; the requirement picker lists **all** requirements, `1032`); talent-pool Add to pipeline; requirement-workspace suggestions. The candidate list in the dialog hides people already live in that requirement and flagged candidates (`952-967`). |
| Backend implementation | `createApplication` (`hr-requirement-service.ts:2264-2371`) checks, in order: requirement exists and is not deleted; candidate exists and is not deleted; requirement status is recruiting (`isRecruitingStatus`, `hr-policy.ts:412-415`: OPEN, SOURCING, SCREENING, INTERVIEWING, SELECTION_IN_PROGRESS, OFFER_IN_PROGRESS, PARTIALLY_FILLED, REOPENED); candidate not do-not-hire; **no other application for this candidate and requirement in a board stage** (query `2293-2307`). It then allocates `applicationNumber`; writes the application with stage `NEW`, `stagesReached:['NEW']`, denormalised candidate and requirement fields, and source/agency/recruiter defaults; increments `candidates.applicationCount` by read-modify-write (`2348-2351`); logs activity; notifies; and calls `refreshRequirementCounters`. |
| Multiple applications | Unlimited across requirements, with **no cross-requirement guard**: a candidate can be live or selected in two requirements at once, and joining one does not exit the others. After a terminal exit, re-entry means a **new application** (`hr-policy.ts:1700-1707`). |
| Reassignment | **NOT IMPLEMENTED.** No function moves an application to another requirement. Rules freeze `requirementId`/`candidateId` (`firestore.rules:1302`). |
| Collections | `candidateApplications`, `candidates`, `hrRequirements` (counters), `hrActivities`, `hrCounters` |
| Roles & permissions | UI `Pipeline.Add Candidate`. Rules: create needs `Pipeline.Add Candidate` ∧ `createdBy == me` ∧ `stage == 'NEW'` (`firestore.rules:1300-1301`). |
| Notifications | `candidateAssigned` to the given or primary recruiter when that is not the actor (`2353-2367`). |
| Status | **PARTIALLY IMPLEMENTED.** |
| Bugs | (a) The duplicate query does **not** filter soft-deleted rows (`2298-2307`, unlike `loadApplicationsForRequirement` 533-538). A deleted application that was still in a board stage blocks re-adding the candidate with "already in this requirement's pipeline", while the UI lists them as available. (b) Check-then-add is not transactional, so concurrent adds create duplicates. (c) `applicationCount` is a racy increment and is never decremented on delete. |

##### F10. Recruitment Pipeline board
| Field | Detail |
|---|---|
| Purpose | Kanban of applications by stage, for all requirements or one. |
| Existing functionality | Columns from `boardPipelineStages` (`pipeline-board.tsx:239-242`). Requirement filter, search, stats, board or list view, Excel export (`pipeline-board.tsx:~320-348`, includes the exit reason). Drag and drop on desktop (`456-467`, `488-489`); a **Move stage** menu on every card and row (`StageMoveMenu` `827-905`) that greys out targets refused by `evaluateStageMove` and shows the reason. "Take off the board" exits open `ExitDialog` (`1366-1455`, reason and remarks per `PIPELINE_EXIT_FORM`, **optional by default**: `hr-field-control.ts:71`). NEW → Screening opens `ScreeningDialog`. Exited applications appear **only as counts** per exit (`749-776`) and are not openable or movable. Delete is soft (`HrDeleteButton`). Embedded in the requirement workspace (`requirement-workspace.tsx:774-776`). |
| Page route | `/hr/pipeline`; requirement workspace › Pipeline tab |
| Source files | `src/components/hr/pipeline-board.tsx:179-820`; `hr-policy.ts:437-493, 1650-1737`; `hr-requirement-service.ts:2374-2444` |
| Backend implementation | `moveApplicationStage` (`2374-2444`) reads the application, its proposal and its offers; runs `evaluateStageMove` with `compensationApproved = proposal.compensationApprovalStatus ∈ {APPROVED, NOT_REQUIRED}` and `offerAccepted = any offer ACCEPTED`. It writes `stage`, `previousStage`, the `stagesReached` union, `stageChangedAt/By`, and the exit fields when exiting. It logs "Stage changed" with old and new values, adds a talent-pool entry for `TALENT_POOL`, and refreshes requirement counters. |
| Collections | `candidateApplications`, `selectionProposals`/`offers` (read), `talentPools`, `candidates`, `hrRequirements`, `hrActivities` |
| Roles & permissions | Page `Pipeline.View`; move, drag and exit: `Pipeline.Move Stage` (`234`, `261-266`); add: `Pipeline.Add Candidate`; delete: `Pipeline.Delete`. Rules: see 5B.2 §8. |
| Status | **PARTIALLY IMPLEMENTED.** Board and gates work in the browser. Transition rules are client-side only and have the gaps listed in 5B.2. |
| Tests | `tests/hr-domain.test.mjs:492-524` (free moves, offer gate, acceptance and joining not manual, exits and resumable pauses). `tests/hr-compensation-entry.test.mjs:5-30` (compensation column hidden when off unless occupied; gate message). No test for moves **out of** JOINED, OFFER_ACCEPTED or resumable exits into gated stages. |

##### F11. Screening
| Field | Detail |
|---|---|
| Purpose | Record an HR screen and decide the next step. |
| Existing functionality | `ScreeningDialog` (`pipeline-board.tsx:1102-1365`) opens **only** when a NEW card is moved to Screening (`270-273`). It needs `Move Stage` to open and `Screen` to save (`1203`). Fields (`PIPELINE_SCREENING_FORM`): five yes/no matches; current and expected CTC and notice (blank falls back to the candidate's values); availability; reason for change; communication; recommendation; **Result** (locked): Shortlist / Reject / Hold / Talent Pool. |
| Backend implementation | `recordScreening` (`hr-requirement-service.ts:2447-2487`) embeds `screening` (overwriting any earlier one) and sets `stage = stageForScreeningResult` (`hr-policy.ts:1744-1755`: SHORTLISTED / REJECTED / ON_HOLD / TALENT_POOL). It adds `SCREENING` and the new stage to `stagesReached` and logs activity. **It does not call `evaluateStageMove` or check the current stage or the requirement status.** |
| Collections | `candidateApplications`, `hrActivities`, `hrRequirements` |
| Roles & permissions | `Pipeline.Move Stage` + `Pipeline.Screen`. Rules: `Screen` is part of `hrPipelineWriter` (`firestore.rules:1157-1164`). |
| Status | **PARTIALLY IMPLEMENTED.** |
| Limitations | The `SCREENING` stage is never a resting stage via the dialog; a NEW candidate cannot be marked "in screening" without a result. Reject, Hold and Talent Pool results set **no** `exitReason/exitedAt`. Talent Pool creates no pool entry. Screened CTC and notice are not written back to the candidate. Screening CTC placeholders show the candidate's CTC regardless of `canViewSalary` (`1299-1319`). There is no screening history beyond `hrActivities` (result and recommendation only). |

##### F12. Candidate Selection (selection proposal)
| Field | Detail |
|---|---|
| Purpose | Propose a candidate at an annual CTC and decide whether compensation approval is needed. |
| Existing functionality | `SelectionPanel` (`selection-panel.tsx:81-379`). "Ready for selection" lists applications in SHORTLISTED…COMPENSATION_APPROVAL **with no proposal at all** (`117-125`), so interviews are optional. `ProposalDialog` (`381-675`) shows a live band check, increase %, monthly figure, the approval chain, and the `SELECTION_PROPOSAL_FORM` fields (CTC locked; joining date, notice, relocation, special conditions configurable). The proposals table masks CTC (`165-185`). Row actions (`222-268`): Approve/Reject for the named approver, Enter/Edit CTC (approval off), Create offer (status APPROVED + `Offers.Add`), Delete. |
| Backend implementation | `createSelectionProposal` (`hr-requirement-service.ts:2924-3076`) requires a recruiting requirement and CTC > 0. Band = `requirement.budget.bandMin/Max ?? settings.masters.ctcBands[grade]` (`2952-2955`, `ctcBandForGrade` 312-315). It runs `evaluateCtcAgainstBand` with `settings.compensation.tolerancePercent`. `outsideBand = requiresApproval ∨ (requireApprovalForBelowBand ∧ Below band)`; `requiresApproval = approvalEnabled !== false ∧ outsideBand` (`2962-2967`). It checks that the chain resolves before writing (`2969-2985`). The proposal is written with status `PENDING_COMPENSATION_APPROVAL`/`APPROVED` and compensation `PENDING`/`NOT_REQUIRED`, `approvedCtc` = proposed when no approval is needed (`3021-3024`). The application stage becomes `COMPENSATION_APPROVAL` or `SELECTED` (`3028-3037`). Then `raiseCompensationApproval` runs if needed, plus activity, notification and counters. |
| Collections | `selectionProposals`, `candidateApplications`, `compensationApprovals`, `candidates` (read), `hrRequirements`, `hrSettings` (read), `hrActivities` |
| Roles & permissions | UI `Selection.Add`. Rules: proposal create `Selection.Add` ∧ `createdBy == me` (`firestore.rules:1386`); update by `Selection.Add/Edit/Withdraw`, **any field** except the keys (`1387-1390`). |
| Notifications | `candidateSelected` to primary recruiter, requesting manager and department HOD (`3058-3071`). |
| Status | **PARTIALLY IMPLEMENTED.** |
| Limitations | The service does not check the application's stage (a rejected or offered application can be selected), the do-not-hire flag, or an existing proposal (a second proposal silently replaces `selectionProposalId`). **No withdraw or revise**: statuses `DRAFT`/`WITHDRAWN` are never written (grep); `Selection.Withdraw` is unused. After a rejection, the only way to re-propose is to delete the proposal (`hr-delete.ts` 'selection' blocker allows it when no offer exists and nothing is pending). A pending compensation approval cannot be cancelled while approval is on. |

##### F13. Salary negotiation
| Field | Detail |
|---|---|
| Status | **NOT IMPLEMENTED.** No negotiation record, counter-offer, round history or candidate-side proposal exists in this scope. The closest mechanisms: an approver may approve a **lower** CTC than proposed (`hr-requirement-service.ts:3333-3341`), and with approval off HR may overwrite the CTC through Enter/Edit CTC (F16). Grep for "negotiat" finds only comments (`hr-policy.ts:1050`, `hr-requirement-service.ts:3334`, `settings-hub.tsx:333`). |

##### F14. CTC calculation (annual/monthly, bands, above-band detection)
| Field | Detail |
|---|---|
| Purpose | Value and police the proposed salary. |
| Formulae (Confirmed (code)) | **Unit**: CTC is entered and stored as an **annual** rupee figure (`proposedCtc`, `approvedCtc`). **Monthly** = `Math.round(annual / 12)`, display only (`CtcHint`, `selection-panel.tsx:680-689`); never stored. **Increase %** = `roundPercent((proposed − current) / current × 100)`, 0 when current ≤ 0 (`hr-policy.ts:1131-1136`). **Rounding**: `roundMoney` to 2 decimals and `roundPercent` to 1 decimal (`hr-policy.ts:14-16`). **Band**: requirement band first, else the grade band from `settings.masters.ctcBands` (default empty, `hr-requirement.ts:1628`). **Band check** `evaluateCtcAgainstBand` (`hr-policy.ts:1055-1129`): `bandMax ≤ 0` means no band, within band, no approval. `proposed > bandMax` gives `variance = proposed − bandMax`, `variance% = variance / bandMax × 100`, and requires approval when `variance% > tolerance%` (else "Within tolerance"). `proposed < bandMin` gives "Below band" (negative variance), never requires approval by itself. **Above-band flag** stored on the proposal: `ctcAboveBand = !withinBand ∧ varianceAmount > 0` (`hr-requirement-service.ts:3015`). **Annual manpower cost** = `expectedCtc × floor(quantity)` (`hr-policy.ts:1139-1141`). **Offer gate** `canReleaseOffer` (`hr-policy.ts:2366-2408`): PENDING or REJECTED blocks; APPROVED with `approvedCtc` caps the offer; approval off allows; otherwise the band decides. |
| Status | **FULLY IMPLEMENTED** as pure policy functions with unit tests. No salary-component breakup is computed here; the offer's `ctcBreakup` is free input (`hr-requirement-service.ts:3461`). |
| Bugs | Because `variance%` is rounded to 0.1 before comparison, with the default 0 % tolerance an overshoot under 0.05 % of `bandMax` (e.g. ₹400 on ₹10 L) gets `requiresApproval:false` ("Within tolerance"), contradicting "any rupee above the ceiling routes" (`hr-policy.ts:1048-1050`). Low. The requirement form saves `bandMax: Number(form.bandMax) || 0` (`requirement-form.tsx:566-567`), and `??` treats `0` as set, so a requirement saved with a blank band **suppresses the grade-band fallback** at selection (**Inferred**). |
| Tests | `tests/hr-domain.test.mjs:267-300` (14 % above routes; inside tolerance does not; below band flagged, never blocks; missing band; increase and annual cost); `696-716` (offer above approved blocked; band governs without approval); `tests/hr-field-control.test.mjs:128-138` and `tests/hr-compensation-entry.test.mjs:32-41` (approval off). |

##### F15. Compensation approval outcome (pipeline-side only; the engine is in another section)
| Field | Detail |
|---|---|
| Existing functionality | `raiseCompensationApproval` (`hr-requirement-service.ts:3200-3287`) creates a `compensationApprovals` doc from `settings.compensation.approvalStages` (default HR Head → Finance → Director, `hr-requirement.ts:1527-1531`) and notifies the approvers. `actOnCompensationApproval` (`3290-3428`): only `pendingApproverIds` may act; Reject needs remarks; Approve may lower but never raise the CTC; it advances stages and finally sets proposal `APPROVED` with `approvedCtc`. |
| Pipeline effect | **Neither decision changes the application's stage.** An approved or rejected candidate stays in the `COMPENSATION_APPROVAL` column until the offer is **sent** (`sendOffer` → OFFERED). The board cannot tell pending from approved from rejected. |
| Status | **PARTIALLY IMPLEMENTED.** |
| Bugs | A later stage that leaves "Approved CTC" blank approves `approval.proposedCtc` (`3338`), **undoing a lower figure set by an earlier stage**. The cap is checked against the original proposed figure, not the previous stage's (`3339`). Rejection sends **no notification** (`3305-3330`). The final-approval notification reuses event `compensationApprovalRequired` and goes to the role `HR Manager` (`3418-3428`). The raise message always says "% above band", even when routed for below band (`3272-3284`). |

##### F16. Compensation entry when approval is off
| Field | Detail |
|---|---|
| Purpose | With `settings.compensation.approvalEnabled = false`, HR types the final annual CTC itself. |
| Existing functionality | "Enter CTC" / "Edit CTC" on proposals in `DRAFT`, `PENDING_COMPENSATION_APPROVAL`, `REJECTED` or `APPROVED` (`COMPENSATION_ENTRY_STATUSES`, `hr-requirement-service.ts:3079-3084`; UI `selection-panel.tsx:230-245`). A banner lists proposals still waiting on a retired approval (`127-131`, `290-299`). `CompensationEntryDialog` (`694-870`) shows the band evaluation, increase and monthly figures. |
| Backend implementation | `enterCompensation` (`3091-3197`) refuses when approval is on, the proposal is deleted, the status is `OFFERED` or not allowed, or CTC ≤ 0. It withdraws any still-pending `compensationApprovals` doc (`3127-3143`). It sets the proposal `APPROVED`, `NOT_REQUIRED`, `approvedCtc = proposedCtc = entered`, recomputed variance and `compensationEnteredBy/At/Remarks`. It moves the application `COMPENSATION_APPROVAL → SELECTED` only if it is there (`3165-3178`), then logs and refreshes. |
| Board effect | `boardPipelineStages` hides the Compensation approval column while off unless an application still sits there (`hr-policy.ts:477-485`). |
| Roles & permissions | UI `Selection.Add` ∨ `Selection.Edit` (`selection-panel.tsx:103`). Rules: the withdraw clause on `compensationApprovals` needs `Selection.Add/Edit` and changes only the status/closure fields (`firestore.rules:1410-1414`). |
| Status | **FULLY IMPLEMENTED** in code (UI → service → rules clause). Tests cover only the policy side: column visibility, gate wording, offer gate (`tests/hr-compensation-entry.test.mjs`). `enterCompensation` itself is untested. **Not verified at runtime.** |
| Limitations | Three sequential non-transactional writes. It overwrites a figure an approval **chain** had already approved (APPROVED is an entry status), which contradicts `canReleaseOffer`'s note that "a decision already … approved at a figure still stands" (`hr-policy.ts:2375-2377`). No notification. |

##### F17. Additional features found
| Feature | Evidence | Status |
|---|---|---|
| Field control (show, require, rename, help) for the candidate, do-not-hire, pipeline add, screening, exit, selection, compensation decision, talent-pool, referral and agency forms | `src/lib/hr-fields/{candidate,pipeline,selection,talent-pool,referral,agency}.ts`; `hr-field-control.ts:60-125`; `tests/hr-field-control.test.mjs` | **PARTIALLY IMPLEMENTED.** Enforced in the browser only (`fields.missing`). The service applies field control only to requirements (`hr-requirement-service.ts:628`). |
| Soft delete and restore of candidate, application, talent-pool entry, proposal, referral, agency, with dependency blockers | `hr-delete.ts:37-140`; service `4932-5089`; rules `hrDeleteStep` (`firestore.rules:1112-1115`); `tests/hr-delete.test.mjs` | **FULLY IMPLEMENTED** (tested). Its application blocker says "Withdraw it first" about proposals although no withdraw exists (`hr-delete.ts:126`). |
| Pipeline Excel export | `pipeline-board.tsx:~320-356` | Implemented; no permission check beyond page view (Inferred). |
| Requirement counter and status re-derivation after every step | `refreshRequirementCounters` `hr-requirement-service.ts:1952-2009` | Implemented client-side. Repo rules let **any** `hrUser` rewrite counters (`firestore.rules:1244-1249`). |
| Internal candidate / IJP route | Fields `isInternal`, `currentManagerApproved`, `receivingHodApproved` (`hr-requirement.ts:567-570`) | **NOT IMPLEMENTED.** No writer in the UI. |

---

#### 5B.2 Recruitment pipeline analysis

##### 1. Stages (Confirmed (code), `src/lib/hr-policy.ts:437-493`)

| # | Stage constant | Kind | Board column? | Set automatically by | Manual move into it? |
|---|---|---|---|---|---|
| 1 | `NEW` | board | yes | `createApplication` (only allowed create value, `firestore.rules:1301`) | yes, from any board stage |
| 2 | `SCREENING` | board | yes | never as the current stage; added to `stagesReached` by `recordScreening` | yes (NEW → Screening opens the screening dialog instead) |
| 3 | `SHORTLISTED` | board | yes | `recordScreening` (Shortlist) | yes |
| 4 | `INTERVIEW_1` | board | yes | `scheduleInterview` (round number < 2, not final) | yes |
| 5 | `INTERVIEW_2` | board | yes | `scheduleInterview` (round number ≥ 2) | yes |
| 6 | `FINAL_INTERVIEW` | board | yes | `scheduleInterview` (round "Final Round" or "Director Round") | yes |
| 7 | `SELECTED` | board | yes | `createSelectionProposal` (no approval needed); `enterCompensation` | yes |
| 8 | `COMPENSATION_APPROVAL` | board, **hidden when approval is off and the column is empty** (`boardPipelineStages` 477-485) | conditional | `createSelectionProposal` (above band, approval on) | yes, **ungated** |
| 9 | `OFFERED` | board | yes | `sendOffer` | only if the proposal's compensation is APPROVED or NOT_REQUIRED |
| 10 | `OFFER_ACCEPTED` | board | yes | `acceptOffer`; portal accept | only if an ACCEPTED offer exists |
| 11 | `PRE_JOINING` | board | yes | **never** | yes (the only way in) |
| 12 | `JOINED` | board | yes | `confirmJoining` | never |
| x | `REJECTED` | exit | counts only | `recordScreening` (Reject); `cancelRequirement` (disposition Rejected) | yes (ExitDialog) |
| x | `WITHDRAWN` | exit | counts only | `markNotJoined` (outcome other than NOT_JOINED) | yes |
| x | `NO_RESPONSE` | exit, resumable | counts only | never | yes |
| x | `ON_HOLD` | exit, resumable | counts only | `recordScreening` (Hold) | yes |
| x | `OFFER_REJECTED` | exit | counts only | `rejectOffer`; portal decline | yes |
| x | `NO_SHOW` | exit | counts only | `markNotJoined` (NOT_JOINED) | yes |
| x | `TALENT_POOL` | exit, resumable | counts only | `recordScreening` (Talent Pool); `cancelRequirement` (default disposition) | yes (creates a pool entry) |

Resumable exits: `RESUMABLE_PIPELINE_EXITS = ['ON_HOLD','TALENT_POOL','NO_RESPONSE']` (`hr-policy.ts:487`).

##### 2. Transition rules: `evaluateStageMove` (`hr-policy.ts:1671-1737`)
Evaluated in this order:
1. `from === to` → refused.
2. `to` is an exit → allowed, unless `from` is a non-resumable exit (exit → exit is refused from REJECTED, WITHDRAWN, OFFER_REJECTED, NO_SHOW).
3. `from` is an exit → allowed if resumable (**to any stage**), else refused ("Add a new application").
4. `to === 'JOINED'` → refused ("recorded from the joining screen").
5. `to === 'OFFER_ACCEPTED'` without `offerAccepted` → refused.
6. `to === 'OFFERED'` without `compensationApproved` → refused (the wording changes when approval is off).
7. Otherwise any board → board move is allowed, forward or backward (skipping rounds is intended, per the comment at 1657-1667).

No other prerequisites exist: no screening record before SHORTLISTED, no interview before SELECTED, no offer record before OFFERED, no documents before PRE_JOINING.

##### 3. Manual vs automatic transitions
**Manual** (`pipeline-board.tsx`): drag/drop (`456-467`) and the Move stage menu (`827-905`) both call `requestMove` (`261-283`). It checks `Pipeline.Move Stage`, routes NEW → SCREENING to the screening dialog and exits to the ExitDialog, pre-checks `evaluateStageMove`, then calls `moveApplicationStage`, which re-checks.

**Automatic** (every code path that sets `stage` implicitly):

| Trigger | Function, path:line | From → to | Checks current stage? | Updates `previousStage` / `stagesReached`? |
|---|---|---|---|---|
| Add to requirement | `createApplication` `hr-requirement-service.ts:2322-2326` | ∅ → NEW | n/a | sets `['NEW']` |
| Screening saved | `recordScreening` `2457-2471` | any → SHORTLISTED / REJECTED / ON_HOLD / TALENT_POOL | **no** (the UI only opens it from NEW) | yes / yes (+SCREENING) |
| Interview scheduled | `scheduleInterview` `2563-2580` | any → INTERVIEW_1 / INTERVIEW_2 / FINAL_INTERVIEW | **no** in the service (requirement must be recruiting, 2519-2522). The UI lists only SCREENING…FINAL_INTERVIEW (`interview-panel.tsx:520-528`) | yes / yes |
| Interview rescheduled or cancelled | `rescheduleInterview` 2676, `cancelInterview` 2726 | no stage change (and `interviewCount` is not decremented) | — | — |
| Feedback submitted | `recomputeInterviewSummary` `2898-2909` | no stage change (writes `latestInterviewScore`, `panelRecommendation`) | — | — |
| Selection proposal | `createSelectionProposal` `3028-3037` | any → SELECTED or COMPENSATION_APPROVAL | **no** | yes / yes |
| Compensation approved or rejected | `actOnCompensationApproval` `3290-3428` | **no stage change** | — | — |
| CTC entered (approval off) | `enterCompensation` `3165-3178` | COMPENSATION_APPROVAL → SELECTED | yes (only from that stage) | yes / yes |
| Offer created | `createOffer` `3577-3580` | no stage change (`offerId` only) | — | — |
| Offer sent | `sendOffer` `3922-3927` | any → OFFERED | offer must be APPROVED; application stage not checked | **no / no** |
| Offer accepted (HR) | `acceptOffer` `4019-4024` | → OFFER_ACCEPTED | — | **no / no** |
| Offer accepted (candidate portal) | `src/app/api/hr/offer/route.ts:291-295` (Admin SDK) | → OFFER_ACCEPTED | — | **no / no** (no `stageChangedBy`) |
| Offer declined (HR) | `rejectOffer` `4102-4110` | → OFFER_REJECTED (+ exit fields) | — | **no / no** |
| Offer declined (portal) | `offer/route.ts:182-189` | → OFFER_REJECTED (+ exit fields) | — | **no / no** |
| Offer withdrawn or expired | `withdrawOffer` 4142-4171, `expireStaleOffers` 4808-4846 | **no stage change**: the application stays OFFERED | — | — |
| Joining confirmed | `confirmJoining` `4487-4492` | → JOINED | — | **no / no** |
| Not joined / offer cancelled | `markNotJoined` `4611-4616` | → NO_SHOW / WITHDRAWN (+ exit fields) | blocked only if already JOINED | **no / no** |
| Requirement fully cancelled | `cancelRequirement` `1662-1680` | every board stage → REJECTED or TALENT_POOL (batch) | — | previousStage yes, `stagesReached` **no**; no pool entry; no per-application activity |

##### 4. Required approvals
- **Compensation approval** is the only approval between NEW and OFFERED. It is raised only when the CTC is outside the band beyond tolerance (or below band with `requireApprovalForBelowBand`) **and** `approvalEnabled`. It gates OFFERED through `evaluateStageMove` and gates offer creation through `canReleaseOffer`.
- Offer approval gates **sending** (§7.5). Screening, shortlisting, rejection, holds and selection itself need no approval.

##### 5. Stage-specific validations (service)
- NEW: requirement recruiting; candidate not do-not-hire; no live duplicate (F9).
- Interview: at least one interviewer, a date, requirement recruiting (`2516-2522`).
- Selection: requirement recruiting; CTC > 0; the chain resolves if approval is needed.
- OFFERED (manual): compensation cleared. OFFER_ACCEPTED (manual): an ACCEPTED offer exists. JOINED: never manual.
- Exit: reason and remarks only if HR made them required (default optional).
- `moveApplicationStage` and `recordScreening` do **not** check the requirement status. Applications on CLOSED, CANCELLED (partial) or ON_HOLD requirements remain movable; `closeRequirement` leaves live applications in place (`1755`).

##### 6. Rejection, exit and hold mechanisms
- Exits come from the ExitDialog (`pipeline-board.tsx:1366`) for 7 targets, from screening results, or from offer and joining events. `exitReason/exitRemarks/exitedAt` are written only by `moveApplicationStage` (2411-2413), `rejectOffer`, `markNotJoined`, the portal decline and `cancelRequirement`, **not** by `recordScreening`.
- **Hold** at application level is the `ON_HOLD` exit. Requirement-level hold (`holdRequirement`) does not touch applications.
- **Resume from hold or pool** is allowed by policy but **there is no UI**: exits render only as counts (`pipeline-board.tsx:749-776`), and no other screen calls `moveApplicationStage` (grep). In practice a resumed candidate needs a new application, which `createApplication` permits because exits are not "live".
- Moving to an exit does **not** withdraw a live offer, cancel scheduled interviews or close a pending compensation approval.

##### 7. History tracking
- On the application: `stage`, a **single** `previousStage`, `stagesReached` (an unordered set via `Array.from(new Set(...))`), `stageChangedAt/By` (last change only), the exit fields, and an embedded `screening` (overwritten on re-screen).
- Full trail: `hrActivities` rows ("Stage changed" with `oldValue/newValue` from `moveApplicationStage`; other actions log their own entries) plus `userLogs`. Shown per requirement through `loadRequirementActivity` (`hr-requirement-service.ts:547-557`). The candidate profile shows **no history**. No per-application history subcollection exists.
- **Gap.** The offer, joining, portal and cancel paths do not append to `stagesReached` (table above). `summarizeHiringFunnel` (`hr-policy.ts:1930-1971`) and `refreshAgencyPerformance` fall back to the current stage's index, which is −1 for exits. So an `OFFER_REJECTED` application is **not counted as offered**, inflating offer-acceptance rate. A `NO_SHOW`/`WITHDRAWN` after acceptance is not counted as accepted, distorting the no-show rate. **Inferred** from code; the funnel tests (`tests/hr-domain.test.mjs:578-600`) use hand-built `stagesReached`.

##### 8. How stages can be skipped or incorrectly updated
1. **Enforcement is client-side only.** `evaluateStageMove` runs inside the browser service. The repo rule for `candidateApplications` update (`firestore.rules:1299-1309`) lets any `hrPipelineWriter` change **any field** except `applicationNumber`, `requirementId` and `candidateId`, `stage` included, with no transition check. That covers holders of any of `Pipeline.{Add Candidate, Move Stage, Screen, Reject, Hold, Move To Talent Pool}`, `Interviews.Schedule`, `Selection.{Add, Edit, Withdraw}`, `Offers.{Add, Send, Record Response, Withdraw}`, `Joining.{Confirm Joining, Postpone, Mark Not Joined}` or `Requirements.Cancel` (`1157-1164`). Such a user can write `stage:'JOINED'` or `'OFFER_ACCEPTED'` directly with the SDK.
2. **Policy gaps reachable from the board.** (a) Nothing guards moves **out of** `JOINED`, `OFFER_ACCEPTED` or `PRE_JOINING`. A joined application can be dragged back to NEW or exited to REJECTED; the joining record, the employee and the accepted offer are untouched (`hr-policy.ts:1689-1736`, untested). (b) `OFFERED` can be set by hand once compensation is cleared even when **no offer exists** (`hr-requirement-service.ts:2396-2402`). (c) `COMPENSATION_APPROVAL` can be entered or left by hand with no approval behind it. (d) Exits to REJECTED or OFFER_REJECTED leave live offers live.
3. **Latent policy gap.** From a resumable exit, step 3 returns `allowed` **before** the JOINED, OFFER_ACCEPTED and OFFERED gates. ON_HOLD → JOINED is accepted by `evaluateStageMove`. The comment says resumption is limited "to a stage at or before where they left" (`1698-1699`), but no such check exists. The UI cannot reach it (exits have no cards); the service and SDK can.
4. **Implicit setters skip the evaluator.** `recordScreening`, `scheduleInterview`, `createSelectionProposal`, `sendOffer`, `acceptOffer` and `confirmJoining` overwrite `stage` without checking the current stage. Example: scheduling an interview against an OFFERED or REJECTED application (possible from the service; the UI filters it out) pulls it back to INTERVIEW_x.
5. **Selection and compensation fields are writable by Selection editors.** Repo rules allow `Selection.Add/Edit/Withdraw` holders to create or update proposals with any `status`, `compensationApprovalStatus` and `approvedCtc` (`firestore.rules:1384-1395`). `createOffer` trusts exactly these fields (`canReleaseOffer`, `hr-requirement-service.ts:3486-3494`). That is a direct-SDK **bypass of compensation approval**.
6. **Approval-chain skip.** The `compensationApprovals` rule lets any currently named approver set `status:'APPROVED'` in one write (`firestore.rules:1403-1408`). Stage progression is enforced only in the client service.
7. **Races (no transactions).** `createApplication` queries and then adds; `applicationCount` is read-modify-write. `moveApplicationStage` reads, evaluates and writes, so a recruiter exit concurrent with a portal acceptance ends in last-write-wins. `createSelectionProposal` has no existing-proposal check; the UI hides such rows, but two users or a stale tab can create two proposals. `guardInFlight` is per tab.
8. **Partial failures.** Multi-write sequences are non-atomic: `createSelectionProposal` writes the proposal, then the application, then raises the approval; `enterCompensation` writes the approval, then the proposal, then the application. A failure midway leaves, for example, an application at COMPENSATION_APPROVAL with no approval doc.
9. **Stale data.** Menu enablement, "Ready for selection" and the candidate lists are computed from live snapshots. The service re-reads the application but evaluates against a proposal and offers read moments earlier, outside any transaction. Requirement counters are recomputed in the browser after each step.
10. **Soft-deleted rows.** A deleted application in a board stage still blocks re-adding (F9-a). Deleting an application does not decrement `candidates.applicationCount`.

##### 9. State diagram (automatic, gated and policy-permitted transitions)
```mermaid
stateDiagram-v2
    [*] --> NEW : createApplication
    NEW --> SHORTLISTED : recordScreening Shortlist
    NEW --> REJECTED : recordScreening Reject
    NEW --> ON_HOLD : recordScreening Hold
    NEW --> TALENT_POOL : recordScreening Talent Pool (no pool entry)
    SCREENING --> SHORTLISTED : manual
    SHORTLISTED --> INTERVIEW_1 : scheduleInterview round 1
    INTERVIEW_1 --> INTERVIEW_2 : scheduleInterview round 2+
    INTERVIEW_2 --> FINAL_INTERVIEW : scheduleInterview Final or Director
    SHORTLISTED --> SELECTED : createSelectionProposal in band or approval off
    FINAL_INTERVIEW --> SELECTED : createSelectionProposal in band or approval off
    FINAL_INTERVIEW --> COMPENSATION_APPROVAL : createSelectionProposal above band and approval on
    COMPENSATION_APPROVAL --> SELECTED : enterCompensation (approval off)
    COMPENSATION_APPROVAL --> OFFERED : sendOffer after approval (stage unchanged until send)
    SELECTED --> OFFERED : sendOffer, or manual if compensation cleared
    OFFERED --> OFFER_ACCEPTED : acceptOffer or portal accept
    OFFERED --> OFFER_REJECTED : rejectOffer or portal decline
    OFFER_ACCEPTED --> PRE_JOINING : manual only
    OFFER_ACCEPTED --> JOINED : confirmJoining
    PRE_JOINING --> JOINED : confirmJoining
    OFFER_ACCEPTED --> NO_SHOW : markNotJoined
    OFFER_ACCEPTED --> WITHDRAWN : markNotJoined offer cancelled
    ON_HOLD --> NEW : policy allows any stage, no UI
    TALENT_POOL --> NEW : policy allows any stage, no UI
    NO_RESPONSE --> NEW : policy allows any stage, no UI
    JOINED --> NEW : NOT GATED (board allows backward move)
    REJECTED --> [*] : terminal, new application needed
    OFFER_REJECTED --> [*]
    NO_SHOW --> [*]
    WITHDRAWN --> [*]
    JOINED --> [*]
    note right of NEW
      Any board stage may move to any other board stage manually,
      except into OFFERED, OFFER_ACCEPTED and JOINED (gated).
      Any board stage may exit to REJECTED, WITHDRAWN, NO_RESPONSE,
      ON_HOLD, OFFER_REJECTED, NO_SHOW or TALENT_POOL via ExitDialog.
      cancelRequirement moves every board stage to REJECTED or TALENT_POOL.
    end note
```

---

#### 5B.3 Workflow stage tables

##### W1. Sourcing / adding a candidate
| Attribute | Detail |
|---|---|
| Who initiates | Holder of `Candidates.Add` (`/hr/candidates` › Add candidate). Referrals do **not** create candidates. |
| Information entered | `CANDIDATE_FORM`: name (locked), mobile, email, DOB, company, designation, location, address, experience, current and expected CTC, notice, qualification, skills, resume file or link, source, source detail. |
| Validations | Client: name; mobile or email; HR-required fields (`candidate-database.tsx:666-683, 740`); resume type, size and signature (client and server). Service: name; mobile or email (`hr-requirement-service.ts:2145-2148`). |
| Approval required | None. |
| Records created/updated | `candidates` doc (`candidateNumber` via `hrCounters` transaction); Storage `hr-resumes/{org}/{id}`; `hrActivities` "Candidate added"; `userLogs`; server activity "Resume Uploaded". |
| Status changes | None (a candidate has no status field). |
| Notifications | None. |
| Next stage trigger | Manual: add to a requirement (W2), or add to the talent pool. |
| Exceptions | Duplicates are **warned, not blocked**. No edit after creation. Soft delete is blocked while the candidate has live applications (`hr-delete.ts:116-121`). |

##### W2. Linking to a requirement (application)
| Attribute | Detail |
|---|---|
| Who initiates | Holder of `Pipeline.Add Candidate`, from the pipeline board, requirement workspace suggestions or the talent-pool matches. |
| Information entered | Requirement (locked), candidate (locked), optional source override (`PIPELINE_ADD_CANDIDATE_FORM`). |
| Validations | Requirement exists, not deleted, recruiting; candidate exists, not deleted, not do-not-hire; no live application for the same pair (including deleted rows, bug F9-a). |
| Approval required | None. |
| Records created/updated | `candidateApplications` (`applicationNumber`, stage NEW); `candidates.applicationCount/lastApplicationAt`; `hrActivities`; `hrRequirements` counters and derived recruiting status (`deriveRecruitingStatus`, `hr-policy.ts:772-795`). |
| Status changes | Application → NEW. The requirement status may advance (e.g. to SOURCING). |
| Notifications | `candidateAssigned` → requirement primary recruiter (if not the actor). |
| Next stage trigger | Manual move NEW → Screening (opens W3). |
| Exceptions | No reassignment to another requirement. Re-entry after a terminal exit needs a new application. Concurrent adds can duplicate. |

##### W3. Screening
| Attribute | Detail |
|---|---|
| Who initiates | A user holding **both** `Pipeline.Move Stage` (to open, `pipeline-board.tsx:261-273`) and `Pipeline.Screen` (to save, `1203`). |
| Information entered | 5 yes/no match checks; current and expected CTC and notice (fall back to the profile); availability; reason for change; communication; recommendation; Result (locked). |
| Validations | Client: HR-required fields. Service: application exists. **No stage or requirement-status check.** |
| Approval required | None. |
| Records created/updated | `candidateApplications.screening` (embedded, overwrites), stage fields; `hrActivities` "Screening recorded"; requirement counters. |
| Status changes | NEW → SHORTLISTED / REJECTED / ON_HOLD / TALENT_POOL; `stagesReached` += SCREENING. |
| Notifications | None. |
| Next stage trigger | Shortlisted → schedule an interview (Interviews › Schedule; the stage auto-advances) or straight to selection. |
| Exceptions | Reject, Hold and Talent Pool via screening write no exit reason and no pool entry. A candidate cannot rest in SCREENING. Re-screening is possible only after a manual move back to NEW. |

##### W4. Shortlisting
| Attribute | Detail |
|---|---|
| Who initiates | Screening result "Shortlist" (W3) or a manual move by `Pipeline.Move Stage`. |
| Information entered | None for a manual move. |
| Validations | `evaluateStageMove` only; no screening record required. |
| Approval required | None. |
| Records created/updated | Application stage fields; `hrActivities` "Stage changed" (manual) or "Screening recorded". |
| Status changes | → SHORTLISTED. Requirement counter `screeningCount` covers NEW, SCREENING and SHORTLISTED (`hr-requirement-service.ts:1972`). |
| Notifications | None. |
| Next stage trigger | `scheduleInterview` → INTERVIEW_1/2/FINAL automatically. Or "Ready for selection" (SHORTLISTED is eligible, `selection-panel.tsx:121-123`): interviews can be skipped entirely. |
| Exceptions | Backward moves allowed; exits via ExitDialog (reason optional by default). |

##### W5. Selection proposal and CTC
| Attribute | Detail |
|---|---|
| Who initiates | Holder of `Selection.Add` (Selection page or requirement workspace › Selection). |
| Information entered | Proposed **annual** CTC (locked); proposed joining date; notice; relocation and support; special conditions (`SELECTION_PROPOSAL_FORM`). |
| Validations | Service: requirement recruiting; CTC > 0; band evaluated (F14); if approval is needed, the chain must have at least one stage and resolve to approvers (`hr-requirement-service.ts:2969-2985`). **No** check of application stage, do-not-hire or an existing proposal. |
| Approval required | Compensation approval only when outside band beyond tolerance (or below band with `requireApprovalForBelowBand`) and `approvalEnabled`. |
| Records created/updated | `selectionProposals` (`proposalNumber`, band, variance, increase %, status); application `selectionProposalId` and stage; `compensationApprovals` (if needed); proposal `compensationApprovalId`; `hrActivities` "Candidate selected" and "Compensation approval raised"; requirement counters. |
| Status changes | Proposal APPROVED/NOT_REQUIRED, or PENDING_COMPENSATION_APPROVAL/PENDING. Application → SELECTED or COMPENSATION_APPROVAL. |
| Notifications | `candidateSelected` → recruiter, requesting manager, HOD. `compensationApprovalRequired` (WARNING) → first-stage approvers. |
| Next stage trigger | In band / approval off: "Create offer" (`/hr/offers?proposal=…`, needs `Offers.Add`). Otherwise, the approvers act (W6). |
| Exceptions | No withdraw or revise. Delete the proposal to re-propose (allowed unless an offer exists or compensation is pending). Non-atomic multi-write. |

##### W6. Compensation outcome → ready for offer
| Attribute | Detail |
|---|---|
| Who initiates | Approval on: the user ids in `compensationApprovals.pendingApproverIds` (no `Compensation Approvals.*` permission is checked). Approval off: `Selection.Add` or `Selection.Edit` via Enter CTC. |
| Information entered | Approve: optional approved CTC (≤ the original proposed figure) and remarks per `COMPENSATION_DECISION_FORM`. Reject: remarks (required). Enter CTC: annual CTC, joining date, remarks. |
| Validations | Approval pending and assigned to the actor; Reject needs remarks; approved ≤ proposed (`hr-requirement-service.ts:3298-3341`). Enter CTC: approval switched off, proposal status in `COMPENSATION_ENTRY_STATUSES`, not OFFERED, CTC > 0. |
| Approval required | Every configured stage in order (approval on); none (approval off). |
| Records created/updated | `compensationApprovals` (stage advance or decision); proposal `status`, `compensationApprovalStatus`, `approvedCtc`, `approvedAt` / `rejectionReason`; for Enter CTC also `compensationEnteredBy/At/Remarks` and withdrawal of a pending approval; `hrActivities`. |
| Status changes | Proposal → APPROVED (offer may be created up to `approvedCtc`) or REJECTED. The application stage is **unchanged** by approve or reject (stays COMPENSATION_APPROVAL). Enter CTC moves COMPENSATION_APPROVAL → SELECTED. The stage becomes OFFERED only at `sendOffer`. |
| Notifications | Stage advance → next approvers. Final approval → primary recruiter + role "HR Manager" ("offer can now be created"). **Reject → none.** Enter CTC → none. |
| Next stage trigger | "Create offer" button appears for status APPROVED with `Offers.Add` (`selection-panel.tsx:227, 260-264`); `createOffer` re-checks `canReleaseOffer`. |
| Exceptions | Rejected with approval on: no revise action, so delete and re-propose. A later stage can unintentionally restore the full proposed CTC (F15 bug). A pending approval cannot be withdrawn while approval is on. Turning approval off lets HR overwrite even chain-approved figures. |

---

#### 5B.4 Issue register (this scope)

| # | Location | Issue | Impact | Severity |
|---|---|---|---|---|
| 1 | `firestore.rules:1299-1309, 1157-1164` | Any pipeline-adjacent permission may write any application field, `stage` included | Stage gates (OFFERED, OFFER_ACCEPTED, JOINED) are bypassable with the SDK | High (repo rules; live rules not verified) |
| 2 | `firestore.rules:1384-1395`; `hr-requirement-service.ts:3486-3494` | Selection editors can set proposal status, compensation status and `approvedCtc` directly; `createOffer` trusts them | Compensation approval bypass | High (repo rules) |
| 3 | `hr-policy.ts:1689-1736` | No guard on moves out of JOINED, OFFER_ACCEPTED or PRE_JOINING | Joined or accepted candidates can be dragged back or exited; the pipeline disagrees with joining, offer and employee records | Med |
| 4 | `hr-policy.ts:1700-1709` | A resumable exit resumes to any stage before the gates | ON_HOLD → JOINED/OFFERED allowed by policy (untested; no UI path) | Med (latent) |
| 5 | `hr-requirement-service.ts:2298-2307` | Duplicate-application query ignores `isDeleted` | Candidate cannot be re-added after their application is deleted | Med |
| 6 | `hr-requirement-service.ts:2457-2471, 1662-1680` | Screening "Talent Pool" and requirement-cancel set TALENT_POOL without a pool entry | Those candidates are invisible in the talent pool | Med |
| 7 | `sendOffer` 3922, `acceptOffer` 4019, `rejectOffer` 4102, `confirmJoining` 4487, `markNotJoined` 4611, `offer/route.ts:183,291` | Stage written without `stagesReached` or `previousStage` | Funnel and agency metrics undercount offered and accepted for exited applications | Med |
| 8 | `hr-requirement-service.ts:3290-3428` | Compensation decisions do not move the application | The Compensation approval column mixes pending, approved and rejected | Med |
| 9 | `hr-requirement-service.ts:3338` | Blank approved CTC at a later stage resets to the original proposed figure | Silently reverses an earlier stage's reduction | Med |
| 10 | `candidate-database.tsx:740` | An exact duplicate does not block creation | Duplicate profiles split a candidate's history (contradicts rule 63.8 comment) | Med |
| 11 | `hr-requirement-service.ts:2924-3076` | No stage, do-not-hire or existing-proposal checks; no withdraw or revise | Wrong or duplicate proposals; rejected proposals need deletion to retry | Med |
| 12 | `setCandidateDoNotHire` 2189; callers | Do-not-hire blocks only new applications | Flagged candidates continue through live pipelines to offer | Med |
| 13 | `agencies.tsx` + no `agencyId` writer | Applications never carry an agency | Agency performance always 0 | Med |
| 14 | `firestore.rules:1482-1483` | Referral updates limited to soft delete | Referral processing and rewards cannot be built on current rules | Low (feature absent) |
| 15 | `hr-policy.ts:1084-1085` | `variance%` rounded before the tolerance comparison | Tiny above-band overshoots skip approval at 0 % tolerance | Low |
| 16 | `talent-pool.tsx:65`; `hr-requirement-service.ts:4497` | Pool entries never retired on joining; no dedupe | Joined employees still suggested | Low |
| 17 | `pipeline-board.tsx:1299-1319` | Screening CTC placeholders ignore `canViewSalary` | UI salary leak (rules already expose CTC to all module users) | Low |
| 18 | `use-hr-config.ts:176-179`; rules 1287, 1385 | Salary masking is presentation-only | Any `View Module` user can read every CTC via the SDK | Med (security) |
| 19 | `hr-requirement-service.ts:2348-2351` | Racy `applicationCount` increment, never decremented | Stale denormalised count (UI recomputes, so low visibility) | Low |
| 20 | `resumes/route.ts` | Upload before the candidate exists; no delete | Orphaned personal-data files accumulate in Storage | Low |

---

## 6. Database schema and entity relationships

### 6.1 Scope, sources and confidence

- Store: Cloud Firestore (native mode), one `(default)` database. Browser code uses the Firebase JS SDK (`firebase/firestore`) under the signed-in user's security rules; API routes under `src/app/api/hr/**` use the Firebase Admin SDK, which bypasses rules. Files live in Firebase Storage; HR files are written and read only through Admin-SDK routes.
- Sources read: `src/lib/hr-requirement.ts` (interfaces, `HR_COLLECTIONS` at :88), `src/lib/hr-policy.ts` (enums, numbering), `src/lib/hr-requirement-service.ts` (all browser writes), `src/lib/hr-delete.ts`, `src/lib/hr-document-portal*.ts`, `src/lib/hr-offer-server.ts`, `src/lib/hr-activity-server.ts`, `src/lib/hr-audit.ts`, `src/lib/hr-interview-meeting.ts`, `src/lib/hr-resume.ts`, the 14 routes under `src/app/api/hr/**`, `src/components/hr/use-hr-config.ts`, `src/components/hr/agencies.tsx`, `firestore.rules` (HR block :1051–1500, catch-all :3824–3840), `storage.rules`, `firestore.indexes.json`.
- Labels: **Confirmed (code)** = read in the source at the cited line; **Inferred** = reasoned from code, not executed; **Not verified at runtime** = depends on production data or deployed rules/indexes, which this audit could not see. The repo `firestore.rules` is partial versus production and recent HR rule edits are unpublished; repo `firestore.indexes.json` entries are not auto-deployed. Everything said about rules and indexes below describes the **repo files**, and production may differ.
- No subcollections are used anywhere in the HR module. Every HR entity is a top-level collection; nesting is done with embedded maps/arrays (`screening`, `documentPortal`, `letter`, `appointmentLetter`, `files[]`, `approvalStages[]`). **Confirmed (code)**.

### 6.2 Collection inventory

`HR_COLLECTIONS` (`src/lib/hr-requirement.ts:88-118`) declares 23 collections. All 23 are listed in `ownRules()` (`firestore.rules:111-142`; HR names at :128-133), i.e. removed from the transitional catch-all and governed only by their own HR blocks.

| # | Collection | Key in `HR_COLLECTIONS` | Interface (file:line) | Browser writer | Server writer | Repo rule | Status |
|---|---|---|---|---|---|---|---|
| 1 | `hrSettings` | settings | `HrSettings` hr-requirement.ts:1163 | `saveHrSettings` service:289 | — (read only) | rules:1160 | FULLY IMPLEMENTED |
| 2 | `hrCounters` | counters | none (ad-hoc shape) | service:347-412, 3746, 3835 | offer route:207-224 | rules:1171 | FULLY IMPLEMENTED |
| 3 | `hrManpowerPlans` | manpowerPlans | `HrManpowerPlan` :134 | `upsertManpowerPlan` service:4853 | — | rules:1277 | PARTIALLY IMPLEMENTED (no approval writer, `planNumber` never set) |
| 4 | `hrRequirements` | requirements | `HrRequirement` :231 | service:677-2124 | sla route:142,196 | rules:1261 | FULLY IMPLEMENTED |
| 5 | `hrRequirementApprovals` | requirementApprovals | `HrRequirementApproval` :358 | `actOnRequirement` service:1267 | — | rules:1271 | FULLY IMPLEMENTED |
| 6 | `hrRequirementTemplates` | requirementTemplates | `RequirementTemplate` :413 | none (read in service:1891) | — | rules:1189 (read only) | NOT IMPLEMENTED (no writer, reader never called) |
| 7 | `candidates` | candidates | `Candidate` :435 | service:2143-2250, 4495 | documents routes (`documentPortal.*`) | rules:1286 | FULLY IMPLEMENTED |
| 8 | `candidateApplications` | applications | `CandidateApplication` :526 | service:2264-3180, 3577, 3922, 4019, 4487, 4611 | offer route:182,290 | rules:1299 | FULLY IMPLEMENTED |
| 9 | `interviews` | interviews | `Interview` :579 | service:2491-2910 | — | rules:1331 | FULLY IMPLEMENTED |
| 10 | `interviewFeedback` | interviewFeedback | `InterviewFeedback` :635 | `submitInterviewFeedback` service:2837 | — | rules:1349 | FULLY IMPLEMENTED |
| 11 | `selectionProposals` | selectionProposals | `SelectionProposal` :667 | service:2987, 3146, 3255, 3315, 3398, 3573 | — | rules:1384 | FULLY IMPLEMENTED |
| 12 | `compensationApprovals` | compensationApprovals | `CompensationApproval` :737 | service:3132, 3235, 3308, 3359, 3390 | — | rules:1400 | FULLY IMPLEMENTED |
| 13 | `offers` | offers | `HrOffer` :773 | service:3453-4170, 4622 | offer route:118,179,250; offer email route:143,153; sla route:212 | rules:1429 | FULLY IMPLEMENTED |
| 14 | `preJoining` | preJoining | `PreJoiningDocument` :861 + `PortalDocumentFields` hr-document-portal.ts:61 | service:4219, 4276, 4305 | documents routes (items/upload/files/adopt), offer route:275 | rules:1448 | FULLY IMPLEMENTED |
| 15 | `joiningRecords` | joiningRecords | `JoiningRecord` :886 | service:3975, 3857, 4356, 4468, 4572, 4605, 4673 | offer route:226; appointment email route:140,150; doc-portal server:645; sla route:295 | rules:1461 | FULLY IMPLEMENTED |
| 16 | `recruitmentAgencies` | agencies | `RecruitmentAgency` :957 | `agencies.tsx:347,360` (component, not service); service:4793 | — | rules:1486 | PARTIALLY IMPLEMENTED (`agencyNumber`, `agreementUrl`, `invoiceDueAmount` never written) |
| 17 | `talentPools` | talentPool | `TalentPoolEntry` :1015 | service:2226, delete/restore | — | rules:1311 | FULLY IMPLEMENTED |
| 18 | `jobDescriptions` | jobDescriptions | `JobDescription` :382 | none | none | rules:1192 (read only) | NOT IMPLEMENTED |
| 19 | `recruitmentSources` | recruitmentSources | none | none | none | rules:1195 (read only) | NOT IMPLEMENTED |
| 20 | `hrReferrals` | referrals | `EmployeeReferral` :991 | `submitReferral` service:4716 | — | rules:1479 | PARTIALLY IMPLEMENTED (only `SUBMITTED` is ever written) |
| 21 | `hrRecruitmentCosts` | costs | `RecruitmentCost` :1033 | `recordRecruitmentCost` service:4755 | — | rules:1496 | FULLY IMPLEMENTED |
| 22 | `hrActivities` | activities | `HrActivity` :1068 | `logHrActivity` service:442 | `recordHrActivity` hr-activity-server.ts:34 | rules:1180 | FULLY IMPLEMENTED |
| 23 | `hrEscalations` | escalations | `HrEscalationLog` :1085 | `recordEscalationsSent` service:2109 (dead code, denied by rules) | sla route:183 | rules:1186 (read only) | BACKEND ONLY (written by cron, never read by any screen) |

Collections outside `HR_COLLECTIONS` that HR reads or writes: `employees`, `users`, `departments`, `projects`, `userLogs`, `userNotifications`, `officeHubMeetings`, `officeHubParticipants`, `settings/companyProfile`, `userPermissions` (rules only). See 6.6.

### 6.3 Cross-cutting conventions

| Convention | Detail | Evidence |
|---|---|---|
| Organisation scoping | Every HR document carries `organizationId`. Screens read whole collections with `where('organizationId','==',org)` via `onSnapshot`, then filter in memory. `org` = `user.organizationId || 'default'`; most users have none, so in practice everything is filed under `'default'` (**Inferred**, **Not verified at runtime**). | `use-hr-config.ts:53-55, 236`; `service:519-522` |
| Org isolation in rules | Not enforced. Rules check permissions only; `userPermissions` does not carry an org. | rules comment :1070-1071 |
| Document IDs | Firestore auto-IDs for all entity docs. Natural keys: `hrSettings/{organizationId}`, `hrCounters/{org}__{kind}__{FY}`, `officeHubParticipants/{meetingId}_{userId}`. Human numbers (`HR-REQ-…`) are fields, never IDs. | service:324-325, 701, 2151 |
| Audit stamps | `HrAuditFields` (`createdAt/By/ByName`, `updatedAt/By/ByName`), hr-requirement.ts:121-128. Browser writes use `withCreateAudit` (sets all six; `updated*` mirrors `created*`) and `withUpdateAudit` (`src/lib/audit-fields.ts`). `*By` = `users` document id (not auth uid). Server writes stamp by hand with `FieldValue.serverTimestamp()`; candidate actors are `candidate:<candidateId>` (document portal) or the raw `candidateId` (offer portal). | audit-fields.ts:58-77; hr-document-portal-server.ts:64-67; offer route:156 |
| Cascade writes without stamps | `refreshRequirementCounters`, `recomputeInterviewSummary`, `refreshJoiningDocumentState(Admin)`, `refreshAgencyPerformance`, `createApplication`'s candidate counter, SLA cron writes — no `updated*` change. Rules allow this via `hrStamped()` ("unchanged or me"). | service:2007, 2898-2909, 4356, 4793, 2339; rules:1123-1126 |
| Soft delete | 12 kinds (`HR_DELETABLE`, hr-delete.ts:37-50) get `isDeleted:true, deletedAt, deletedBy, deletedByName, deleteReason, deletedWith?` + update stamps; restore nulls them. `deletedWith = "<kind>:<id>"` marks children deleted with a requirement/candidate. No trash collection — the "Deleted records" screen reads the same collections with `includeDeleted`. `preJoining` rows are soft-deleted only by the server (`/api/hr/documents/items` remove), and are not in `HR_DELETABLE`. None of these fields is declared in any interface. | service:5000-5086; hr-delete.ts:91; settings-deleted-records.tsx:39; items route:137-146 |
| Hard delete | None anywhere in HR (no `deleteDoc`). Rules grant no `delete`. | rules HR block |
| `undefined` handling | Browser writes go through `@/lib/firestore-safe-writes` (strips `undefined`); server uses `withoutUndefined`. Optional strings are frequently written as `''` and absent IDs as `''` or `null`, not omitted. | service:20; hr-document-portal-server.ts:155 |
| Timestamp types | Mixed: Firestore `Timestamp` for audit/state times; `'YYYY-MM-DD'` strings for business dates (`requirementDate`, `joiningDate`, `validUntil`, `plannedJoiningDate`, `incurredOn`); local `'YYYY-MM-DDTHH:mm'` string for `Interview.scheduledAt`; ISO-8601 strings for everything inside `Candidate.documentPortal` and `DocumentFile.uploadedAt`; JS `Date` → Timestamp for `offers.portalTokenExpiresAt`. | interfaces; service:3909-3918; hr-document-portal.ts:85-96,181-207 |
| Status tokens | SCREAMING_SNAKE for workflow statuses (requirements, applications, offers, joining, documents, compensation, interviews, selection, referrals); Title Case for `HrManpowerPlan.status`, `JobDescription.status`, `RecruitmentAgency.status`; lowercase for document `level` and portal `status` (`OPEN`/`CLOSED` upper). | hr-policy.ts:370-546 |

### 6.4 Numbering (`hrCounters`) and reference formats

| Series | Counter doc ID | Format | Allocated by | Atomicity |
|---|---|---|---|---|
| Requirement | `{org}__requirement__{FY}` | `HR-REQ-{FYstart}-{00001}` | `createRequirement` service:695 (FY of `requirementDate`) | Same transaction as the document. **Confirmed** |
| Offer | `{org}__offer__{FY}` | `HR-OFR-…` | `createOffer` service:3526 | Same transaction |
| Joining | `{org}__joining__{FY}` | `HR-JON-…` | `acceptOffer` service:3973; offer portal route:207-224 (Admin, same key) | Same transaction |
| Candidate / Application / Interview / Selection / Referral | `{org}__candidate__{FY}` etc. | `HR-CAN-`, `HR-APP-`, `HR-INT-`, `HR-SEL-`, `HR-REF-` | `allocateHrNumber` service:385 | Separate transaction **before** `addDoc` → a failed create leaves a gap. **Inferred** |
| Manpower plan / Agency | prefixes `HR-MPP`, `HR-AGY` defined (hr-policy.ts:50,57) | — | never allocated | `planNumber`, `agencyNumber` never written |
| Employee code | `{org}__employeeCode` (perpetual) | `{prefix}{seq padded}` default `E10001` (settings `general.employeeCodePrefix/Start/Width`) | `nextEmployeeCode` service:398, inside `confirmJoining` transaction | Atomic, but a manually typed code bypasses the counter and is not checked for uniqueness (service:4419-4425). |
| Offer-letter reference | `{org}__offerLetter__{FY}` | template `referenceFormat`, default `{companyShort}/{fy}/HR/{seq}` → `SEL/2026-27/HR/424`; start at `referenceStartAt` | `saveOfferLetter` service:3746 | In transaction with the offer update |
| Appointment-letter reference | `{org}__appointmentLetter__{FY}` | default `{companyShort}/{fy}/HR/APT/{seq}` (hr-offer-letter.ts:236) | `saveAppointmentLetter` service:3835 | In transaction |

- `hrDocumentNumber` (hr-policy.ts:74-78): `${prefix}-${FY start year}-${sequence padStart 5}`. The year segment is the **financial-year start year** (April–March, `financialYearForHrDate` hr-policy.ts:19-23), so a requirement raised in Feb 2027 is `HR-REQ-2026-…`. Five digits, not three.
- Counter doc shape (no interface): `{ organizationId, kind, financialYear?, nextSequence: int, updatedAt }`. Written with `set(..., {merge:true})`.
- Rule (rules:1171-1177): any `View Module` holder may create a counter with `nextSequence > 1` or move it forward; `allow get` only (no list).

### 6.5 Per-collection schema

Notation: **Req** R = required in the TS interface, O = optional; "w@create" = the create payload always writes it.

#### 6.5.1 `hrSettings/{organizationId}`

- Purpose: one document per organisation holding every HR configuration section. Interface `HrSettings` hr-requirement.ts:1163-1318; defaults `DEFAULT_HR_SETTINGS` :1533-1631.
- Read: `loadHrSettings` service:172-208 deep-merges each section over defaults (so absent keys resolve to defaults); server reads raw in offer route:203, `loadPortalSettings` hr-document-portal-server.ts:400, `loadIssuedOfferLetter` hr-offer-server.ts:44, sla route:68.
- Write: `saveHrSettings` service:289-309 — `setDoc(..., { mergeFields: [paths…, 'organizationId', 'updatedBy','updatedByName','updatedAt'] })`, i.e. each named section/key is replaced whole. Activity logged with `newValue: patch` (the whole patch, potentially large).

| Section | Contents (type) |
|---|---|
| `organizationId` | string (R) |
| `general` | `requireJustificationForNewPositions`, `blockAboveSanctionedStrength`, `warnOnDuplicateRequirement`, `allowEmergencyRequirements` (bool); `autoExpireAfterDays`, `defaultTargetClosureDays` (number); `employeeCodePrefix` (string), `employeeCodeStart`, `employeeCodeWidth` (number) |
| `approvals` | `enabled` bool; `rules: HrApprovalRule[]` (approval matrix, hr-policy.ts:1229); `fallbackStages: HrApprovalStage[]`; `defaultStageTatHours`; `actions: ApprovalAction[]`; `remarksRequiredFor: ApprovalAction[]`; `skipSelfApproval` bool. Legacy keys `allowDelegation/allowForward` still honoured (service:271-276). |
| `sla` | `targets: Record<Priority, days>`; `pauseOnHold`; `escalationLadder: EscalationLevel[]` (`{atPercent, notify: EscalationAudience[], label?}` hr-policy.ts:1585); `escalationEnabled` |
| `compensation` | `approvalEnabled`; `tolerancePercent`; `approvalStages: HrApprovalStage[]`; `requireApprovalForBelowBand` |
| `offers` | `defaultValidityDays`, `requireOfferApproval`, `approvalStages`, `enableCandidatePortal`, `portalTokenValidityDays`, `requireSignedCopy`, `letter: OfferLetterTemplate`, `appointmentLetter: OfferLetterTemplate` (hr-offer-letter.ts:102), `email`, `appointmentEmail: HrOfferEmailSettings` (hr-offer-email.ts:20) |
| `documents` | `checklist: DocumentChecklistEntry[]` (`{documentType, mandatory, appliesTo?, level?, note?, minFiles?, maxFiles?}` hr-document-portal.ts:150); `portal: HrDocumentPortalSettings` (:244); `reminderDays: number[]`; `blockJoiningOnPendingDocuments` |
| `interviews` | `officeHub: HrInterviewOfficeHubSettings` (:1106); `email: HrInterviewEmailSettings`; `rounds`; `allowAuthorFeedbackRevision`; `requireCommentsOnRejection`; `feedbackReminderHours` |
| `notifications` | 21 booleans (`requirementSubmitted` … `requirementCancelled`) gating `notifyHr` (service:488) |
| `referrals` | `enabled`, `rewardAmount`, `rewardAfterDays` |
| `masters` | `grades`, `seniorManagementGrades`, `designations`, `qualifications`, `skills`, `talentPoolCategories` (string[]), `ctcBands: {grade,min,max}[]`. Departments/projects/locations are deliberately **not** here (from `departments`/`projects`). |
| `fields` | `HrFieldOverrides = Record<formKey, Record<fieldKey, HrFieldOverride>>` (hr-field-control.ts:61) |
| audit | `updatedAt/By/ByName` (no `created*`) |

- Embedded value object `HrApprovalStage` (hr-policy.ts:1184): `key: HrApprovalStageKey` (10 keys, :1147: `REQUESTING_MANAGER, DEPARTMENT_HOD, PROJECT_HEAD, HR_MANAGER, HR_HEAD, FINANCE, PROJECT_COMMERCIAL, DIRECTOR_HR, DIRECTOR, MD_ED`), `label?`, `assignmentType` (`User-based|Role-based|Department-based|Project-based|Reporting-based`), `userIds?`, `roles?`, `assignmentMap?`, `reportingSource?`, `tatHours?`, `requireAll?`, `optional?`. Copied by value onto requirements, compensation approvals and offers at the time the chain starts.
- Rule (rules:1160-1165): `get` by `View Module`; create/update by `Settings › Edit`, doc ID must equal `organizationId`. No `list`.
- Indexes: none needed (single doc).

#### 6.5.2 `hrCounters/{counterId}` — see 6.4.

#### 6.5.3 `hrManpowerPlans`

- Purpose: sanctioned strength per designation per department or project per FY; consulted by `evaluateAgainstManpowerPlan` (service:837-870) to set approval-matrix conditions.
- Writer: `upsertManpowerPlan` service:4853-4910 (create via `addDoc` or full update). No numbering, no approval action.

| Field | Type | Req | Notes |
|---|---|---|---|
| organizationId | string | R | w@create |
| planNumber | string | O | **declared, never written** |
| financialYear | string | R | free text from form (e.g. `2026-27`) |
| departmentId / departmentName | string | O | one of department or project required (service:4874) |
| projectId / projectName | string | O | |
| designation | string | R | matched by equality against requirement designation |
| grade | string | O | |
| approvedStrength, existingStrength | number | R | floored ≥0 |
| plannedAdditional, expectedExits | number | R/O | floored ≥0 |
| remarks | string | O | |
| status | `'Draft'\|'Approved'\|'Revised'\|'Closed'` | R | set from form; `'Closed'` excluded by plan lookup |
| approvedBy / approvedByName / approvedAt | string/Timestamp | O | **declared, never written** |
| + HrAuditFields, soft-delete fields | | | |

- Rule :1277-1282: create `Manpower Planning › Add`; update `Edit` or delete step. Indexes (repo): `(organizationId, designation, departmentId)`, `(organizationId, designation, projectId)`, `(organizationId, financialYear)` — firestore.indexes.json:938-987.

#### 6.5.4 `hrRequirements`

- Purpose: the manpower requisition; root aggregate of the hiring chain. Interface `HrRequirement` :231-355 with value objects `ReplacementDetails` :165, `RequirementSkills` :178, `RequirementBudget` :194, `RequirementJustification` :209, `HrAttachment` :220.
- Create (`createRequirement` service:677-742): spreads the wizard input, then sets `organizationId, requirementNumber, requirementDate, status:'DRAFT', budget{…, bandMin, bandMax, ctcAboveBand, ctcVariancePercent}`, all eight counters = 0, `slaTargetDays, slaHeldDays:0, escalationsSent:[]`, create audit.

| Group | Fields (type, Req) | Meaning / writer |
|---|---|---|
| Identity | `id`, `organizationId` R, `requirementNumber` R (`HR-REQ-…`), `requirementDate` R (`YYYY-MM-DD`) | create |
| Org placement | `departmentId/Name` R; `projectId/Name`, `siteId/Name`, `locationId`, `location` O | from `departments`/`projects` (denormalised names) |
| People | `requestingManagerId/Name` R; `requirementOwnerId/Name`, `departmentHodId`, `projectHeadId`, `reportingToId/Name` O | **users** doc IDs (requirement-form.tsx:562) |
| Type | `requirementType` R (10 values, hr-policy.ts:84), `requirementReason` O (14), `replacement: ReplacementDetails|null` O (`employeeId` = **employees** doc ID, `employeeCode`, `employeeName`, `designation`, `currentCtc`, `reason`, `lastWorkingDate`, `exitId`) | |
| Position | `designation`, `jobTitle`, `grade` R; `requestedQuantity` R; `employmentType` R (9 values); `requiredJoiningDate` R; `priority` R (`Critical|High|Normal|Low`); `shift`, `travelRequirement`, `genderRequirement('Any'|'Male'|'Female')`, `genderRequirementJustification`, `minAge`, `maxAge`, `maxExperienceYears`, `specialization` O; `minExperienceYears`, `qualification` R | frozen after approval: quantity, designation, grade, employmentType, departmentId, requirementType (service:766-777) |
| Blocks | `skills: RequirementSkills` R; `budget: RequirementBudget` R (`budgetedGrade, bandMin, bandMax, expectedCtc, maximumApprovedCtc, projectBudget, costCentre, budgetAvailable, ctcAboveBand, ctcVariancePercent`); `justification` O; `attachments: HrAttachment[]` O | budget is a separate map so UI can hide it — **not** separable in Firestore (see 6.10) |
| Links | `linkedRequirementIds: string[]` O, `duplicateAcknowledged` O, `originalRequirementId` O | `linkedRequirementIds` written only by `createReplacementRequirement` (service:1857), which no screen calls |
| Approval | `status` R; `currentApprovalStage` (key|null), `currentApprovalStageLabel`, `pendingApproverIds: string[]` (users IDs), `approvalRuleId|null`, `approvalRuleName`, `approvalStages: HrApprovalStage[]` (snapshot), `approvalStageIndex`, `fastTrack` | `submitRequirement` service:1093-1107, `actOnRequirement` :1300-1382, `approveOnSubmission` :1163 |
| Approval times | `submittedAt`, `approvedAt`, `rejectedAt` (Timestamp), `rejectionReason` | |
| Recruiters | `primaryRecruiterId/Name`, `secondaryRecruiterId/Name` (users IDs, `''` when none), `recruiterAssignedAt`, `targetClosureDate` | `assignRecruiter` :1491 |
| Sourcing | `sourcingChannels`, `agencyIds`, `jobDescriptionId`, `jdPublished` | **declared, never written or read** anywhere |
| Counters (denormalised) | `applicationCount, screeningCount, interviewingCount, selectedCount, offeredCount, offerAcceptedCount, joinedCount, cancelledPositions` (number) | `refreshRequirementCounters` :1952-2009 recomputes from children; `confirmJoining` increments `joinedCount` in its transaction :4482 |
| SLA | `slaTargetDays`, `slaStartedAt`, `slaHeldDays`, `slaConsumedPercent`, `slaState ('Not started'|'On track'|'Due soon'|'Overdue')`, `escalationsSent: number[]` (ladder % already fired) | start at approval (:948-966); SLA cron updates state (sla route:142,196) |
| Hold | `holdReason` (6 values, hr-policy.ts:347) `|null`, `holdRemarks`, `heldAt`, `heldBy` | hold/resume :1547, :1592 |
| Closure | `closureType ('Fully Filled'|'Partially Filled'|'Cancelled'|'Expired')`, `closureReason`, `closedAt`, `closedBy`, `closedByName`, `cancellationReason`, `cancelledAt` | close :1774 (only writes Fully/Partially); cancel :1682 (never sets `closureType`) |
| Misc | `notes` O; HrAuditFields; soft-delete fields | |

- Status enum `RequirementStatus` (hr-policy.ts:370-392, 22 values): `DRAFT, SUBMITTED, PENDING_HOD_APPROVAL, PENDING_HR_APPROVAL, PENDING_BUDGET_APPROVAL, PENDING_MANAGEMENT_APPROVAL, APPROVED, RECRUITER_ASSIGNMENT_PENDING, OPEN, SOURCING, SCREENING, INTERVIEWING, SELECTION_IN_PROGRESS, OFFER_IN_PROGRESS, PARTIALLY_FILLED, FILLED, ON_HOLD, REJECTED, CANCELLED, EXPIRED, CLOSED, REOPENED`. Groups: `PENDING_APPROVAL_STATUSES` :402, `RECRUITING_REQUIREMENT_STATUSES` :412, `TERMINAL_REQUIREMENT_STATUSES` :421. `EXPIRED`, `REOPENED` and `APPROVED` are never written by any code path found (submission goes straight to `RECRUITER_ASSIGNMENT_PENDING`). **Confirmed (code)** by search.
- Rule :1261-1268: read `View Module` **or** named in `pendingApproverIds`; create `Requirements › Add`, `createdBy == me`, status `DRAFT`; update = (writer permission, not moving a pending approval) OR (named approver, limited fields) OR **counters-only edit (no permission beyond View Module)** OR delete step; `requirementNumber`, `organizationId`, `createdAt`, `createdBy` immutable.
- Indexes (repo, :1002-1083): `(organizationId, departmentId, status)`, `(organizationId, primaryRecruiterId, status)`, `(organizationId, projectId, status)`, `(organizationId, requirementDate DESC)`, `(organizationId, status)`. No code query uses them (screens read the whole org collection). Code queries: by doc ID; `array-contains pendingApproverIds` (work-dashboard-sources.ts:710, single-field); SLA cron full scan of the collection across all orgs (sla route:122).

#### 6.5.5 `hrRequirementApprovals`

- Purpose: append-only trail, one doc per approver action. Interface `HrRequirementApproval` :358-379. Written by `actOnRequirement` before the requirement moves (service:1267-1283).

| Field | Type | Req | Written |
|---|---|---|---|
| organizationId, requirementId, requirementNumber | string | R/R/O | yes |
| stageKey, stageLabel, stageIndex | key/string/number | R | yes |
| action | `'Approve'|'Reject'|'Send Back'|'Request Clarification'|'Forward'|'Delegate'|'Approve With Condition'` (hr-policy.ts:1453) | R | yes |
| approverId, approverName | string | R | acting user |
| forwardedToId, forwardedToName | string | O | written as `null` when absent (type says string) |
| remarks, condition | string | O | `''` default |
| actedAt | Timestamp | O | yes |
| onBehalfOfId, onBehalfOfName, dueAt | string/Timestamp | O | **declared, never written** |
| HrAuditFields | | | create audit |

- Rule :1271-1275: create only if `approverId == me` and me ∈ the requirement's current `pendingApproverIds` (one `get()`); no update. Index: none in repo; screen reads org-wide.

#### 6.5.6 `hrRequirementTemplates`, `jobDescriptions`, `recruitmentSources`

- `hrRequirementTemplates` (`RequirementTemplate` :413-429: `name, description?, projectType?, active?, lines[{designation, grade?, quantity, employmentType?, priority?, minExperienceYears?, qualification?}]`). Read by `generateRequirementsFromTemplate` (service:1891), which no component calls; `DEFAULT_REQUIREMENT_TEMPLATES` (:1637) is never seeded. No writer. Rule: read only (:1189). **NOT IMPLEMENTED.**
- `jobDescriptions` (`JobDescription` :382-410: versioned JD with `requirementId?`, `isMaster?`, `version`, `supersedesId?`, `status 'Draft'|'Pending Approval'|'Approved'|'Published'|'Archived'`, …). Only referenced by `HR_ENTITY_COLLECTIONS` in hr-audit.ts:34. Rule read only (:1192). **NOT IMPLEMENTED.**
- `recruitmentSources`: no interface, no reader/writer; rule read only (:1195). Sources are the hard-coded `RecruitmentSourceKind` enum (hr-policy.ts:166-187). **NOT IMPLEMENTED.**

#### 6.5.7 `candidates`

- Purpose: the person master — one doc per person regardless of how many requirements (design note hr-requirement.ts:68-71). Interface `Candidate` :435-504.
- Create `createCandidate` service:2143-2168 (`...input, organizationId, candidateNumber, applicationCount:0`, audit). Name + (mobile or email) required. **Duplicate detection is client-side only**; no uniqueness constraint on mobile/email/PAN exists in the database (**Inferred** from service comment :2138-2142).

| Group | Fields |
|---|---|
| Identity | `organizationId` R, `candidateNumber` R (`HR-CAN-…`), `name` R, `mobile` R, `email` R (type R, but either may be `''`), `alternateMobile`, `dateOfBirth`, `gender`, `pan`, `address` O |
| Profile | `currentCompany, currentDesignation, currentLocation, locationId, preferredLocations[], totalExperienceYears, relevantExperienceYears, currentCtc, expectedCtc, noticePeriodDays, qualification, specialization, skills[]` O |
| Resume | `resumeUrl` (external link) or uploaded file `resumeFileId, resumeFileName, resumeFileSize, resumeContentType` (Storage `hr-resumes/{org}/{resumeFileId}`), `documents: HrAttachment[]` O |
| Source | `source` R (`RecruitmentSourceKind`, 14 values), `sourceDetail`, `agencyId/agencyName`, `referredByEmployeeId/Name`, `isInternal`, `employeeId` O |
| Ownership | `ownerRecruiterId/Name` O |
| Talent pool | `talentPoolCategories[]`, `inTalentPool` — maintained by `addToTalentPool` :2243, `syncTalentPoolFlag` :4957, `confirmJoining` :4497 |
| Do-not-hire | `doNotHire, doNotHireReason, doNotHireBy, doNotHireAt` — `setCandidateDoNotHire` :2197 |
| Counters | `applicationCount` (incremented :2340, never decremented), `lastApplicationAt`, `lastRejectionReason` (**read by UI, never written**) |
| Portal | `documentPortal: CandidateDocumentPortal|null` (below) |
| Audit | HrAuditFields, soft-delete fields |

- `employeeId` is overloaded: for an internal (IJP) candidate it is the applicant's existing employee; after `confirmJoining` it is overwritten with the **new `employees` doc ID** (service:4496). **Confirmed (code)**.
- Embedded `documentPortal` (`CandidateDocumentPortal` hr-document-portal.ts:181-207) — written only by Admin routes (`newDocumentPortal` hr-document-portal-server.ts:131; link route:132; portal route:60,102; upload route:242; `sendDocumentPortalEmail` :758,772):

| Field | Type | Meaning |
|---|---|---|
| token | string, 48 hex (`randomBytes(24)`) | the whole secret of `/documents/{token}`; looked up by `where('documentPortal.token','==',token).limit(1)` (:417) |
| status | `'OPEN'|'CLOSED'` | derived state also `expired` when `expiresAt` passed (`documentPortalState` :211) |
| createdAt, createdById, createdByName | ISO string, string, string | |
| expiresAt | ISO string|null | null = no expiry; default `linkValidDays` 30 |
| allowAdditions | bool | candidate may add own documents |
| message | string|null | HR note |
| sentToEmail, emailSentAt, emailSentByName, emailCount, emailError | | last email outcome (`emailCount` via `FieldValue.increment`) |
| lastOpenedAt, openCount | ISO, number | each public GET |
| lastUploadAt, submittedAt, submittedCount | ISO, ISO, number | candidate activity |
| closedAt, closedByName | ISO|null | |

  "Regenerate" replaces the whole map with a new token, which kills the old link; "close"/"reopen" flip `status`. One live link per candidate.
- Rule :1286-1297: read `View Module`; create `Candidates › Add`; update `Candidates › Edit` (any field except `candidateNumber, organizationId, createdAt, createdBy` — **including `documentPortal`**), or `Set Do Not Hire` (4 fields), or pipeline/talent-pool cascades (`applicationCount, lastApplicationAt, inTalentPool, talentPoolCategories, employeeId`), or delete step.
- Indexes: none in repo; code queries are by ID or single-field (`documentPortal.token`). Nested-field single-field index is automatic unless exempted (**Not verified at runtime**).

#### 6.5.8 `candidateApplications`

- Purpose: one candidate against one requirement (the pipeline card). Interface `CandidateApplication` :526-573; embedded `ScreeningRecord` :507-524.
- Create `createApplication` service:2264-2371: requires requirement in `RECRUITING_REQUIREMENT_STATUSES`, candidate not do-not-hire, no live duplicate (`where requirementId == && candidateId ==`, checked outside any transaction).

| Field | Type | Req | Writer / note |
|---|---|---|---|
| organizationId, applicationNumber (`HR-APP-…`) | string | R | create |
| requirementId, requirementNumber | string | R | FK → hrRequirements (+ denormalised number) |
| candidateId, candidateName, candidateMobile | string | R/R/O | FK → candidates (+ denormalised name/mobile) |
| designation, departmentId, projectId | string | O | copied from requirement (`projectId` `''` when none) |
| stage | `ApplicationStage` | R | `NEW` at create |
| stagesReached | ApplicationStage[] | O | appended by move/screen/schedule/select; **not** by sendOffer, acceptOffer, confirmJoining, rejectOffer, markNotJoined, offer portal |
| stageChangedAt, stageChangedBy, previousStage | | O | `previousStage` not written by offer/joining steps |
| source, sourceDetail, agencyId | | R/O/O | `agencyId` `''` default |
| recruiterId, recruiterName | users ID | O | from requirement's primary recruiter |
| screening | `ScreeningRecord|null` | O | `{qualificationMatch?, experienceMatch?, skillMatch?, currentCtc?, expectedCtc?, noticePeriodDays?, locationWilling?, siteWilling?, reasonForChange?, communicationAssessment?, interviewAvailability?, recruiterRecommendation?, result ('Shortlist'|'Reject'|'Hold'|'Talent Pool'), screenedBy, screenedByName, screenedAt}` — `recordScreening` :2458 |
| interviewCount, latestInterviewScore, panelRecommendation | number/number/string | O | schedule :2571; `recomputeInterviewSummary` :2906 |
| selectionProposalId | string | O | FK → selectionProposals (:3029) |
| offerId | string | O | FK → offers (:3578) — overwritten if a second offer is made |
| joiningRecordId | string | O | FK → joiningRecords (:4023, offer route:293) |
| exitReason, exitRemarks, exitedAt | | O | on side exits |
| isInternal, currentManagerApproved, receivingHodApproved | bool | O | `isInternal` written; the two approvals **never written** |
| appliedAt | Timestamp | O | create |

- `ApplicationStage` = `PipelineStage` (12, hr-policy.ts:437-454: `NEW, SCREENING, SHORTLISTED, INTERVIEW_1, INTERVIEW_2, FINAL_INTERVIEW, SELECTED, COMPENSATION_APPROVAL, OFFERED, OFFER_ACCEPTED, PRE_JOINING, JOINED`) ∪ `PipelineExit` (7, :457-468: `REJECTED, WITHDRAWN, NO_RESPONSE, ON_HOLD, OFFER_REJECTED, NO_SHOW, TALENT_POOL`). `PRE_JOINING` is never written.
- Rule :1299-1309: create `Pipeline › Add Candidate`, stage `NEW`; update by any pipeline-writer permission (6 pages, rules:1149-1156), **or by any module user if only `latestInterviewScore/panelRecommendation` change**, or delete steps (Pipeline/Requirements/Candidates). Immutable: `applicationNumber, requirementId, candidateId, organizationId, createdAt, createdBy`.
- Indexes (repo :280-321): `(organizationId, agencyId)`, `(organizationId, stage)`, `(requirementId, candidateId)`. Code queries: `requirementId ==`, `candidateId ==`, `agencyId ==`, `deletedWith ==`, `requirementId == && candidateId ==` — all single-field or equality-only (served by index merging); none needs a missing composite. **Inferred**.

#### 6.5.9 `talentPools`

- Interface `TalentPoolEntry` :1015-1031. Created by `addToTalentPool` (service:2226-2241), automatically when an application moves to `TALENT_POOL` via `moveApplicationStage` (:2430-2441, category = designation). Fields: `organizationId, candidateId, candidateName, category` R; `designation, skills[], totalExperienceYears, locationId, location` (snapshot of candidate at add time), `addedReason, sourceRequirementId` (`''` default), `addedAt`, `active:true`; audit; soft-delete.
- `active` is never set false (removal = soft delete). Cancelling a requirement moves applications to `TALENT_POOL` **without** creating pool entries (service:1662-1679).
- Rule :1311-1317: create by Talent Pool Add or Pipeline Move Stage/Move To Talent Pool; update only delete steps. Index :2390 `(organizationId, category, active)` — unused by code.

#### 6.5.10 `interviews`

- Interface `Interview` :579-633. Create `scheduleInterview` service:2491-2674; also moves the application to `INTERVIEW_1/2/FINAL_INTERVIEW`.

| Field | Type | Req | Note |
|---|---|---|---|
| organizationId, interviewNumber (`HR-INT-…`) | string | R | |
| requirementId, requirementNumber, applicationId, candidateId, candidateName, designation | | R/O/R/R/R/O | FKs + denormalised copies from the application |
| round | `InterviewRound` (6, hr-policy.ts:189) | R | |
| roundNumber | number | R | defaults to `interviewCount+1` |
| mode | `'In Person'|'Video'|'Hybrid'|'Telephonic'|'Walk-in'` | R | |
| scheduledAt | string `YYYY-MM-DDTHH:mm` (local, no zone) | R | |
| durationMinutes | number | O | default 45 |
| location, locationMapUrl, meetingLink | string | O | `meetingLink` replaced by the Office Hub Meet link |
| candidateAttendance | `'office'|'remote'|null` | O | |
| panelAttendance | `Record<userId,'office'|'remote'>|null` | O | |
| candidateInvite | `'link'|'details'|'none'|null` | O | |
| officeHubMeetingId, officeHubError | string|null | O | FK → officeHubMeetings (:2634-2639) |
| interviewerIds | string[] (users IDs) | R | panel |
| interviewerNames | string[] | O | parallel array — positional pairing with IDs |
| expectedFeedbackCount | number | O | = panel size |
| status | `'SCHEDULED'|'RESCHEDULED'|'COMPLETED'|'CANCELLED'|'NO_SHOW'|'FEEDBACK_PENDING'` (inline union :624) | R | `NO_SHOW` never written |
| rescheduledFromAt, rescheduleReason, cancellationReason | string | O | |
| averageScore, panelRecommendation, hasDissent, completedAt | | O | `recomputeInterviewSummary` :2898 (no audit stamps) |

- Rule :1331-1343: read `View Module` or named interviewer; create `Interviews › Schedule`, status `SCHEDULED`, `interviewerIds` list; update by Schedule/Reschedule/Cancel, or panel member/Revise Feedback limited to summary fields with status `COMPLETED|FEEDBACK_PENDING`, or delete step.
- Indexes (repo :1098-1125): `(organizationId, scheduledAt)`, `(organizationId, status)` — unused by code. Dashboard uses `interviewerIds array-contains` (single-field).

#### 6.5.11 `interviewFeedback`

- Append-only per panel member; a correction is a new doc with `revisionOf`. Interface `InterviewFeedback` :635-661; write service:2837-2858.
- Fields: `organizationId, interviewId, applicationId, requirementId, candidateId, interviewerId, interviewerName` R; `interviewerDesignation` (**never written**); `ratings: Partial<Record<criterion,1-5>>` (criteria hr-policy.ts:1761: `technicalKnowledge, relevantExperience, problemSolving, communication, leadership, roleSuitability, cultureBehaviour`); `score` (computed); `recommendation` (`'Strong Hire'|'Hire'|'Hold'|'Not Recommended'`); `strengths, concerns, comments` (`''`); `submitted: true` (drafts never written); `submittedAt`; `revisionOf` (feedback ID or `null`), `revisionNumber`, `revisionReason`, `revisionAuthorisedBy`; create audit.
- Effective feedback = docs not referenced by any other doc's `revisionOf` (service:2890-2891).
- Rule :1349-1355: create only, as yourself, `submitted == true`, and you are on the interview's panel (one `get()`) or hold My Interviews › Revise Feedback. No update/delete. Index :1084 `(interviewId, interviewerId)` matches the duplicate check (:2801-2807).

#### 6.5.12 `selectionProposals`

- Interface `SelectionProposal` :667-723. Create `createSelectionProposal` service:2924-3076; decides on the spot whether compensation approval is needed from band and tolerance.
- Fields: `organizationId, proposalNumber (HR-SEL-…)`, FKs `requirementId (+requirementNumber), applicationId, candidateId (+candidateName)`; position copy `designation, grade, departmentId/Name, projectId/Name, locationId, location, reportingToId/Name` (from requirement, `''` defaults); money `currentCtc, expectedCtc` (from candidate), `proposedCtc` R, `increasePercent, budgetedCtc (= requirement.budget.expectedCtc), bandMin, bandMax, ctcVariancePercent, ctcAboveBand`; `proposedJoiningDate, noticePeriodDays, relocationRequired, relocationSupport, specialConditions`; panel copy `interviewScore, panelRecommendation` (`hasDissent` **never written**); `status`; `compensationApprovalId` (FK), `compensationApprovalStatus`, `approvedCtc`, `approvedAt`, `rejectionReason`; manual-CTC trail `compensationEnteredBy/ByName/At, compensationRemarks` (`enterCompensation` :3146-3162).
- `status` (inline union :708): `DRAFT, PENDING_COMPENSATION_APPROVAL, APPROVED, REJECTED, WITHDRAWN, OFFERED` — `DRAFT` and `WITHDRAWN` are never written. `compensationApprovalStatus` = `CompensationApprovalStatus` (hr-policy.ts:546: `NOT_REQUIRED, PENDING, APPROVED, REJECTED, WITHDRAWN`).
- Rule :1384-1394: create `Selection › Add`; update by Selection Add/Edit/Withdraw; or Offers › Add setting only `status:'OFFERED'`; or the compensation decision carried over (`hrCompensationOutcome`: the linked approval was last stamped by me and its status/approvedCtc match); or delete step. Index :2080 `(organizationId, status)` — unused.

#### 6.5.13 `compensationApprovals`

- Interface `CompensationApproval` :737-767. Raised by `raiseCompensationApproval` (service:3200-3287); decided by `actOnCompensationApproval` (:3290-3429); withdrawn by `enterCompensation` (:3132-3140).
- Fields: `organizationId, requirementId, selectionProposalId, candidateId, candidateName`; `proposedCtc` R, `budgetedCtc, bandMax, variancePercent`; `justification` (**never written**); `stages: HrApprovalStage[]` (snapshot of `settings.compensation.approvalStages`), `stageIndex`, `currentStageKey`, `currentStageLabel`, `pendingApproverIds`; `approverContext: HrApproverContextSnapshot` (:729: `departmentId, projectId, departmentHodId, projectHeadId, requestingManagerId`, nulls not undefined); `status` (`PENDING|APPROVED|REJECTED|WITHDRAWN`; `NOT_REQUIRED` only appears on the proposal); `approvedCtc` (may only decrease), `decidedAt`, `decisionRemarks`; `closedReason, closedBy, closedByName, closedAt` (withdrawal); audit.
- No per-stage decision history is kept: intermediate stage approvals only overwrite `stageIndex/pendingApproverIds/approvedCtc` (:3359-3366); the trail of who approved which stage exists only in `hrActivities`. **Confirmed (code)**.
- Rule :1400-1414: read module or named; create Selection › Add, status `PENDING`; update by named approver while `PENDING`, `approvedCtc <= proposedCtc`, immutable FKs/stages; second update path for Selection Add/Edit to `WITHDRAWN` only. Index :336 `(organizationId, status)` — unused.

#### 6.5.14 `offers`

- Interface `HrOffer` :773-852. Create `createOffer` (service:3453-3606) in a transaction with the `HR-OFR` counter; the CTC gate `canReleaseOffer` runs first.

| Group | Fields |
|---|---|
| Identity / FKs | `organizationId, offerNumber, requirementId (+requirementNumber), applicationId, candidateId (+candidateName, candidateEmail, candidateMobile), selectionProposalId` |
| Position copy | `designation, jobTitle, grade, departmentId/Name, projectId/Name, locationId, location, reportingToId/Name, employmentType` (from proposal/requirement) |
| Terms | `offeredCtc` R, `ctcBreakup [{component, annualAmount, monthlyAmount?}]`, `joiningBonus`, `probationMonths` (default 6), `employmentConditions`, `specialConditions`, `joiningDate` R (`YYYY-MM-DD`), `validUntil` |
| Letter | `templateId`, `letterHtml` (legacy, `''`), `letterUrl`, `letter: OfferLetterEdition & {savedAt, savedBy, savedByName}` (hr-offer-letter.ts:309: `referenceNo, letterDate, joiningDate, candidateTitle, candidateAddress, workLocation, reportingTo, template` — a **full copy of the template**), fixed once status leaves `DRAFT/PENDING_APPROVAL/APPROVED` |
| Approval | `status`, `approvalStages[]`, `approvalStageIndex`, `currentApprovalStage`, `currentApprovalStageLabel`, `approverContext`, `pendingApproverIds` (empty = "anyone with Offers › Approve"), `approvedBy/ByName/At` |
| Delivery | `sentAt, sentToEmail`, `emailSentAt, emailSentByName, emailCount, emailError, emailFailedAt` (offer email route:143-160) |
| Portal | `portalToken` (48 hex, **generated in the browser** with `crypto.getRandomValues`, `Math.random` fallback, service:3436-3444), `portalTokenExpiresAt`, `viewedAt` (portal GET :118) — token cleared to `''` on accept/reject/withdraw/expire |
| Response | `respondedAt, acceptanceDeclaration, acceptanceIp (x-forwarded-for, portal only), signedOfferUrl, rejectionReason, withdrawalReason, expiredAt` |

- `OfferStatus` (hr-policy.ts:495-508): `DRAFT, PENDING_APPROVAL, APPROVED, SENT, VIEWED, ACCEPTED, REJECTED, EXPIRED, WITHDRAWN`; `LIVE_OFFER_STATUSES = SENT, VIEWED, ACCEPTED` (:511). `DRAFT` never written (create is `PENDING_APPROVAL` or `APPROVED`).
- Rule :1429-1445: read module or named approver; create Offers › Add, status `PENDING_APPROVAL|APPROVED`, `portalToken == ''`; update gated by `hrOfferStepOk` (an offer pending approval moves only by named approver or Offers › Approve when none named, or to `WITHDRAWN`), immutable FKs; Joining Postpone/Mark Not Joined may set `WITHDRAWN`.
- Indexes (repo :1406-1433): `(organizationId, status)` (matches `expireStaleOffers` :4810-4816), `(requirementId, status)` (unused). Admin queries: `portalToken ==` (single-field), `status in [SENT,VIEWED]` (single-field).

#### 6.5.15 `preJoining`

- One row per requested document (not per file). Interface `PreJoiningDocument` :861-884 extended by `PortalDocumentFields` (hr-document-portal.ts:61-82). Rows are created three ways: (1) checklist on acceptance — browser `generatePreJoiningChecklist` (service:4185-4263) or server `seedCandidateChecklist` (hr-document-portal-server.ts:567-624) from the offer portal; (2) HR "add" (`/api/hr/documents/items`); (3) candidate self-add on upload (`/api/hr/documents/upload` :156-169).

| Field | Type | Req | Note |
|---|---|---|---|
| organizationId, candidateId | string | R | |
| requirementId, applicationId | string | R | **`''` when requested before any application** (`contextIds` hr-document-portal-server.ts:510-516) |
| offerId, joiningRecordId | string | O | absent until "adopted" on acceptance (`/api/hr/documents/adopt`, `planChecklistSeed` :170-195) |
| documentType | string | R | matched case-insensitively for de-duplication per candidate |
| mandatory | bool | R | kept in step with `level` |
| level | `'priority'|'mandatory'|'optional'|null` | O | rows before levels read from `mandatory` (`documentLevelOf` :49) |
| note, dueDate (`YYYY-MM-DD`), addedBy (`'checklist'|'hr'|'candidate'`), addedByName, order, minFiles, maxFiles, candidateNote | | O | |
| files | `DocumentFile[]` (`{id, fileName, filePath, fileSize, contentType, uploadedAt ISO, uploadedVia 'portal'|'hr', uploadedByName}`) | O | ≤ `MAX_FILES_PER_DOCUMENT` 24; Admin only |
| status | `DocumentVerificationStatus` (`PENDING, UPLOADED, UNDER_VERIFICATION, VERIFIED, REJECTED, REUPLOAD_REQUIRED, WAIVED`, hr-policy.ts:513) | R | `documentStatusAfterFiles` (:87-100) |
| fileUrl, fileName, uploadedAt (Timestamp), uploadedBy | | O | `fileUrl` legacy (`recordDocumentUpload` :4265 — no caller); `fileName` = first file's name |
| uploadedVia, uploadedByName (top level) | string | — | **written by upload route :227-228, not declared** |
| verifiedBy/ByName/At, verificationRemarks, waiverReason | | O | `verifyDocument` :4305-4313 |
| soft-delete | `isDeleted, deletedAt, deletedBy, deletedByName, deleteReason` | — | server "remove" only (items route:137-146) |
| audit | HrAuditFields | | server writes stamp `candidate:<id>` for portal actions |

- Rule :1448-1458: read module; create Offers › Record Response, status `PENDING`; update only to `UPLOADED` (Pre-Joining › Upload), to `VERIFIED|UNDER_VERIFICATION|REUPLOAD_REQUIRED|REJECTED` (Verify), to `WAIVED` (Waive); `joiningRecordId, offerId, candidateId, documentType` immutable from the browser (hence the server adopt route). No delete step.
- Index :2066 `(joiningRecordId, status)` — unused (code queries `joiningRecordId ==` and `candidateId ==`, plus `organizationId == && candidateId ==` at service:4197-4203).

#### 6.5.16 `joiningRecords`

- Interface `JoiningRecord` :886-948. Created at acceptance (browser service:3972-4005 or portal route:213-259, both `HR-JON-…`).

| Group | Fields |
|---|---|
| FKs / copies | `organizationId, joiningNumber, requirementId (+requirementNumber), applicationId, candidateId (+candidateName), offerId`; `designation, grade, departmentId/Name, projectId/Name, locationId, location, reportingToId/Name, employmentType, ctc (= offeredCtc)` |
| Dates | `plannedJoiningDate` R, `revisedJoiningDate`, `actualJoiningDate` (`YYYY-MM-DD`) |
| Status | `JoiningStatus` (hr-policy.ts:529: `CONFIRMATION_PENDING, DOCUMENTS_PENDING, CONFIRMED, JOINED, POSTPONED, NOT_JOINED, OFFER_CANCELLED`); created `DOCUMENTS_PENDING`; `CONFIRMED` is never written by any path found |
| Readiness | `documentsReady, documentCompletionPercent` (three writers: service:4356, hr-document-portal-server.ts:645, sla route:295 — see bug B1), `remindersSent: number[]` (day offsets) |
| Employee link | `employeeId` (= **`employees` doc auto-ID**), `employeeCode` (e.g. `E10023`), `employeeCreatedAt` (service:4468-4479) |
| Onboarding | `onboarding: {employeeMasterCreated, officialEmailRequested, attendanceEnrolled, payrollActivated, reportingHierarchySet, appLoginCreated, inductionScheduled}` booleans — checkboxes only; nothing provisions email/attendance/payroll/login |
| Reasons / confirm | `postponementReason, notJoinedReason, confirmedBy/ByName/At` |
| Appointment letter | `appointmentLetter: OfferLetterEdition & {savedAt, savedBy, savedByName}` (:3857); `appointmentEmailSentTo/At/ByName/Count/Error` (appointment email route:140-156) |

- `APPOINTMENT_LETTER_CLOSED_STATUSES = ['NOT_JOINED','OFFER_CANCELLED']` (:951).
- Rule :1461-1474: read module; create Offers › Record Response with status `DOCUMENTS_PENDING`; update by Joining permissions (only Confirm Joining may set `JOINED`), or Pre-Joining Upload/Verify/Waive limited to `documentsReady, documentCompletionPercent, status` in the three pre-joining statuses, or delete step. Indexes (repo :1180-1207) `(organizationId, plannedJoiningDate)`, `(organizationId, status)` — unused.

#### 6.5.17 `recruitmentAgencies`

- Interface `RecruitmentAgency` :957-989. Written directly from the component (`agencies.tsx:325-370`), not the service. Fields written: `organizationId, name, contactPerson, mobile, email, address, gstin, agreementRef, validFrom, validUntil, feeType ('Percentage of CTC'|'Flat Fee'), feePercent, flatFee, replacementGuaranteeDays, paymentTermsDays, permittedRoles[], status ('Active'|'Inactive'|'Blacklisted'), notes`, counters `submittedCount, shortlistedCount, interviewedCount, offeredCount, joinedCount` (0 at create, recomputed by `refreshAgencyPerformance` service:4782 from `candidateApplications where agencyId ==`, **including soft-deleted applications**). **Declared, never written**: `agencyNumber, agreementUrl, invoiceDueAmount`.
- Rule :1486-1494: create Agencies › Add; update Edit/Deactivate, or View Performance limited to the five counters, or delete step.

#### 6.5.18 `hrReferrals`

- Interface `EmployeeReferral` :991-1013. `submitReferral` service:4694-4735 writes `...input` (`requirementId?, requirementNumber?, referredByEmployeeId, referredByEmployeeName, candidateName, candidateMobile, candidateEmail?, relationship?, resumeUrl?, remarks?`) + `organizationId, referralNumber (HR-REF-…), referredByUserId, status:'SUBMITTED'`, audit.
- Status union `SUBMITTED, ACCEPTED, DUPLICATE, REJECTED, JOINED, REWARD_DUE, REWARD_PAID`: only `SUBMITTED` is ever written; `candidateId`, `applicationId`, `rewardAmount`, `rewardPaidAt` never written — referrals are not linked to candidates in the database. Rule :1479-1484: create by anyone in the module as themselves, status `SUBMITTED`; update = delete step only (so no status workflow is even permitted).

#### 6.5.19 `hrRecruitmentCosts`

- Interface `RecruitmentCost` :1033-1045; `recordRecruitmentCost` service:4737-4773 writes `...input` (`requirementId?, requirementNumber?, candidateId?, head (10 values, hr-policy.ts:2019), amount, incurredOn, agencyId?, invoiceRef?, remarks?`) + `organizationId`, audit. Rule :1496-1500: create Recruitment Cost › Add; update delete step only (no edit). Index :988 `(organizationId, requirementId)` — unused.

#### 6.5.20 `hrActivities`

- Module trail. Interface `HrActivity` :1068-1083: `organizationId, entityType (HrEntityType, 15 values :1051), entityId, requirementId|null, action, summary, oldValue|null, newValue|null (maps), userId, userName, remarks, createdAt`. No update stamps. Writers: browser `logHrActivity` (service:429-462) and server `recordHrActivity` (hr-activity-server.ts:22-55). Each entry is **also mirrored into `userLogs`** (`hrActivityAuditFields`, hr-audit.ts:107-141: module, action, actionType, `details{summary, entityType, entityId, requirementId, remarks, changes|from|to}`, `recordId`, `recordRef`, `collectionName`, `documentPath`, `projectId`, `status`).
- `userId` for candidate actions is inconsistent: offer portal writes the raw `candidateId` (offer route:156), document portal writes `candidate:<candidateId>` (hr-document-portal-server.ts:64-67).
- Rule :1180-1183: read module; create by module user as themselves (`userId == me`); append-only. Indexes :910-937 `(organizationId, createdAt DESC)`, `(requirementId, createdAt DESC)` — the latter matches `loadRequirementActivity` (service:547-556). `candidate-documents-parts.tsx:40` queries `organizationId == && entityId in [...]` (equality + `in`, no composite needed — **Inferred**).

#### 6.5.21 `hrEscalations`

- Interface `HrEscalationLog` :1085-1096: `organizationId, requirementId, requirementNumber, atPercent, label, notified (audience keys), notifiedUserIds, consumedPercent, createdAt`. Written by the SLA cron (`add`, sla route:183-193). The browser variant (`recordEscalationsSent` service:2107-2123, which omits `notifiedUserIds`) is denied by the read-only rule (:1186-1188) and has no caller. No screen reads the collection. **BACKEND ONLY.**

### 6.6 Collections outside `HR_COLLECTIONS`

| Collection | HR access | Evidence | Repo rule |
|---|---|---|---|
| `employees` | **Write**: `confirmJoining` creates one doc (auto-ID) in its transaction with `employeeId` & `employeeNo` (= code), `name, email, phone, department, departmentId, designation, grade, status:'Active', dateOfJoin, dateOfBirth, gender, projectId/Name, locationId, location, reportingToId/Name, employmentType, ctc, pan, organizationId`, provenance `sourceCandidateId, sourceRequirementId, sourceRequirementNumber, sourceJoiningRecordId`, `...employeeExtras`, audit. **Read**: `useEmployees` live listener on the whole collection (replacement picker, referrals). | service:4427-4466; use-hr-config.ts:192-215 | **None** — falls to the catch-all (rules:3835-3839): any signed-in user can read and write |
| `users` | Read whole collection (`useHrConfig`, `withRoleDirectory` role map, panel people for Office Hub, SLA cron `where role ==`). Never written by HR. | use-hr-config.ts:106; service:883-893; hr-interview-meeting.ts:213-243; sla route:89 | None (catch-all) |
| `departments`, `projects` | Read whole; names denormalised onto HR docs | use-hr-config.ts:104-105 | None (catch-all) |
| `userLogs` | Create (mirror of every HR activity; resume and document uploads also log directly) | service:456-461; hr-activity-server.ts:47-54; upload route; resumes route | rules:3816-3821 — **read by any signed-in user**; create by self; immutable |
| `userNotifications` | Create via `dispatchNotification` / `dispatchNotificationServer` | service:492; sla route:104; notifications.ts:120 | None (catch-all) |
| `officeHubMeetings` | Create/update/cancel through Office Hub's service with `hrInterviewId`, `hrInterviewRef`, `tags:['HR Interview']`, `meetingType` from settings | hr-interview-meeting.ts:303-345; office-hub-service.ts:1035-1036 | rules:2069-2095; `ohHrInterviewMeeting` (:2005-2008) lets Interviews › Schedule/Reschedule/Cancel holders create/read/run any meeting whose `hrInterviewId` is non-empty |
| `officeHubParticipants` | Created by Office Hub per panel member, ID `{meetingId}_{userId}` | office-hub-service.ts:1134 | rules:2097+ |
| `settings/companyProfile` | Read (letters, emails, portals) | company-profile-server.ts:16 | `settings/appearance` has a rule; `companyProfile` relies on catch-all/other (**Not verified**) |
| `userPermissions/{authUid}` | Read by every HR rule (`hasPermissions`, `get(permissionsPath())`) | rules:1075-1086 | server-written (rules header) |

Links: `officeHubMeetings.hrInterviewId` ↔ `interviews.officeHubMeetingId` (two-way, 1:0..1). `employees.sourceJoiningRecordId` ↔ `joiningRecords.employeeId` (two-way, 1:0..1). `employees.sourceCandidateId` ↔ `candidates.employeeId`.

### 6.7 Firebase Storage

| Prefix | Content | Writer | Reader | Rule |
|---|---|---|---|---|
| `hr-resumes/{organizationId}/{resumeFileId}` | candidate resume (PDF/DOC/DOCX ≤5 MB, magic-byte checked); ID = UUID without hyphens (32 hex) | `POST /api/hr/resumes` (Candidates › Upload Resume), Admin SDK (resumes route:56-65) | `GET /api/hr/resumes/[resumeId]` (View Module only), path built from caller's org | storage.rules:133-135 `allow read, write: if false`; excluded from catch-all :174 |
| `hr-resumes/documents/{organizationId}/{candidateId}/{fileId}` (`DOCUMENT_STORAGE_PREFIX` hr-document-portal.ts:409; `documentStoragePath` hr-document-portal-server.ts:797) | candidate documents, fileId 32 hex; metadata `originalName, uploadedBy, uploadedByName` | `POST /api/hr/documents/upload` (portal token or Pre-Joining › Upload) | `GET /api/hr/documents/file/[documentId]?file=` (Pre-Joining › View), validates the path prefix against the row's org/candidate (file route:41) | same closed prefix |

- The candidate document is linked to its file only through `candidates.resumeFileId` / `preJoining.files[].filePath`; deleting a row never deletes its objects except on file removal (`deleteStoredFiles` files route:102). Soft-deleted rows/candidates leave their objects in Storage (**Inferred**).
- Org fallback `'default'` is used in both path builders; resume and document trees share the `hr-resumes/` root (an organisation literally named `documents` would collide — theoretical).

### 6.8 How the hiring chain is linked

```
hrManpowerPlans ··(matched by org+designation+dept/project, no FK)··> hrRequirements
hrRequirements 1 ──< hrRequirementApprovals          (requirementId)
hrRequirements 1 ──< candidateApplications >── 1 candidates   (requirementId, candidateId)
candidateApplications 1 ──< interviews 1 ──< interviewFeedback (applicationId / interviewId; feedback also carries requirementId, candidateId, applicationId)
candidateApplications 1 ── 0..n selectionProposals   (applicationId; application.selectionProposalId points at the latest)
selectionProposals 1 ── 0..1 compensationApprovals   (proposal.compensationApprovalId ↔ approval.selectionProposalId)
selectionProposals 1 ── 0..n offers                  (offer.selectionProposalId; application.offerId = latest)
offers 1 ── 0..1 joiningRecords                      (joining.offerId; application.joiningRecordId)
candidates 1 ──< preJoining  (candidateId; offerId/joiningRecordId added on acceptance)
joiningRecords 1 ── 0..1 employees                   (joining.employeeId = employees doc id; employee.sourceJoiningRecordId)
```

| Link | Carrier field(s) | Cardinality enforced? | Notes |
|---|---|---|---|
| Plan → requirement | none; equality match at submission | n/a | the matched `planId` is not stored on the requirement (service:858-869) |
| Requirement → application | `application.requirementId` (+`requirementNumber`) | one live application per (requirement, candidate) — checked in code, not transactional | |
| Candidate → application | `application.candidateId` (+`candidateName`, `candidateMobile`) | — | candidate's `applicationCount` is a counter, not a list |
| Application → interview | `interview.applicationId` (+`requirementId`, `candidateId`, `candidateName`, `requirementNumber`, `designation`) | n | |
| Interview → feedback | `feedback.interviewId` | one live per (interview, interviewer) in code | revisions chain via `revisionOf` |
| Application → proposal | `proposal.applicationId`; back-pointer `application.selectionProposalId` | code does not block a second proposal; the back-pointer is overwritten | |
| Proposal → compensation approval | both directions | 0..1 live (a new raise overwrites `compensationApprovalId`) | |
| Proposal → offer | `offer.selectionProposalId`; `application.offerId` | not enforced; rejecting/withdrawing then re-offering creates more | |
| Offer → joining | `joining.offerId`; `application.joiningRecordId` | 0..1 by status check, not transactional (browser and portal paths both create) | |
| Candidate → documents | `preJoining.candidateId`; adopted later with `offerId`, `joiningRecordId`, `applicationId`, `requirementId` | de-duplicated by `documentType` per candidate | readiness is per joining record |
| Joining → employee | `joining.employeeId/employeeCode`; `employees.source*`; `candidates.employeeId` | exactly once by status check outside the transaction | |
| Everything → requirement | `requirementId` stamped on activities, costs, escalations, feedback, documents | | lets the requirement Activity tab be one query |

**Denormalised copies and drift risk** (none of these copies is ever re-synchronised after the source changes — **Confirmed (code)**: no code path updates children when a candidate or requirement is edited):

| Copied value | Copied onto | Source of truth | Drift scenario |
|---|---|---|---|
| `candidateName`, `candidateMobile`, `candidateEmail` | applications, interviews, proposals, compensation approvals, offers, joining records, talent pool | `candidates` | candidate renamed / number corrected → pipeline board, offer letter recipient and joining record show old values; the offer email uses `offer.candidateEmail` fallback |
| `requirementNumber`, `designation`, `grade`, department/project/location names, `reportingToId/Name` | applications, interviews, proposals, offers, joining records, employees | `hrRequirements`, `departments`, `projects`, `users` | department/project renamed → historical copies keep old names (arguably desired for issued letters; not for registers) |
| CTC chain: `budget.expectedCtc` → `budgetedCtc` → `proposedCtc` → `approvedCtc` → `offeredCtc` → `joining.ctc` → `employees.ctc` | each step | each step owns its own figure | intended snapshotting; an edited offer CTC is not reflected on the proposal |
| Requirement counters | `hrRequirements.*Count` | children | recomputed on most steps, but **not** on offer-portal acceptance/decline, cron offer expiry, or offer approval |
| Candidate `applicationCount`, `inTalentPool`, `talentPoolCategories`, `lastRejectionReason` | `candidates` | applications / talentPools | `applicationCount` never decremented; `lastRejectionReason` never written |
| Interview summary → application `latestInterviewScore`, `panelRecommendation` → proposal `interviewScore` | | `interviewFeedback` | proposal copy frozen at selection time |
| Joining `documentsReady`, `documentCompletionPercent` | `joiningRecords` | `preJoining` | three writers with two different formulas (bug B1) |
| Agency performance counters | `recruitmentAgencies` | applications | recomputed only when the Agencies screen's refresh runs; counts soft-deleted rows |
| Approval chains (`approvalStages`, `stages`) | requirements, compensation approvals, offers | `hrSettings` | intentional snapshot so an in-flight chain is not rerouted |
| `stagesReached` | applications | stage history | not appended by the offer/joining steps (bug B3) |

### 6.9 Entity-relationship diagram

```mermaid
erDiagram
    hrSettings ||--o{ hrCounters : "numbers (org)"
    hrManpowerPlans }o..o{ hrRequirements : "matched by org+designation+dept/project (no FK)"
    hrRequirementTemplates }o..o{ hrRequirements : "unused generator"
    hrRequirements ||--o{ hrRequirementApprovals : requirementId
    hrRequirements ||--o{ candidateApplications : requirementId
    candidates ||--o{ candidateApplications : candidateId
    candidates ||--o{ talentPools : candidateId
    candidateApplications ||--o{ interviews : applicationId
    interviews ||--o{ interviewFeedback : interviewId
    interviewFeedback |o--o| interviewFeedback : revisionOf
    interviews |o--o| officeHubMeetings : "officeHubMeetingId / hrInterviewId"
    candidateApplications ||--o{ selectionProposals : applicationId
    selectionProposals |o--o| compensationApprovals : "compensationApprovalId / selectionProposalId"
    selectionProposals ||--o{ offers : selectionProposalId
    offers |o--o| joiningRecords : offerId
    candidates ||--o{ preJoining : candidateId
    joiningRecords |o--o{ preJoining : joiningRecordId
    joiningRecords |o--o| employees : "employeeId / sourceJoiningRecordId"
    candidates |o--o| employees : "employeeId / sourceCandidateId"
    hrRequirements ||--o{ hrRecruitmentCosts : requirementId
    hrRequirements ||--o{ hrEscalations : requirementId
    hrRequirements ||--o{ hrActivities : requirementId
    recruitmentAgencies |o--o{ candidateApplications : agencyId
    recruitmentAgencies |o--o{ candidates : agencyId
    hrRequirements |o--o{ hrReferrals : requirementId
    users ||--o{ hrRequirements : "requestingManagerId, pendingApproverIds, recruiters"
    users ||--o{ interviews : interviewerIds

    hrSettings {
        string organizationId PK "doc id"
        map general
        map approvals
        map sla
        map compensation
        map offers
        map documents
        map interviews
        map masters
        map fields
    }
    hrCounters {
        string id PK "org__kind__FY"
        string kind
        string financialYear
        int nextSequence
    }
    hrManpowerPlans {
        string id PK
        string financialYear
        string departmentId
        string projectId
        string designation
        int approvedStrength
        int existingStrength
        string status
    }
    hrRequirements {
        string id PK
        string requirementNumber "HR-REQ-FY-00001"
        string departmentId FK
        string projectId FK
        string requestingManagerId FK
        string designation
        int requestedQuantity
        string status
        string_array pendingApproverIds
        map budget
        int joinedCount
        string originalRequirementId FK
    }
    hrRequirementApprovals {
        string id PK
        string requirementId FK
        string stageKey
        string action
        string approverId FK
    }
    candidates {
        string id PK
        string candidateNumber "HR-CAN"
        string name
        string mobile
        string email
        string resumeFileId
        string agencyId FK
        string employeeId FK
        map documentPortal "token 48 hex"
    }
    candidateApplications {
        string id PK
        string applicationNumber "HR-APP"
        string requirementId FK
        string candidateId FK
        string stage
        string selectionProposalId FK
        string offerId FK
        string joiningRecordId FK
        map screening
    }
    talentPools {
        string id PK
        string candidateId FK
        string category
        string sourceRequirementId FK
    }
    interviews {
        string id PK
        string interviewNumber "HR-INT"
        string applicationId FK
        string requirementId FK
        string candidateId FK
        string_array interviewerIds
        string scheduledAt
        string status
        string officeHubMeetingId FK
    }
    interviewFeedback {
        string id PK
        string interviewId FK
        string interviewerId FK
        string recommendation
        number score
        string revisionOf FK
    }
    selectionProposals {
        string id PK
        string proposalNumber "HR-SEL"
        string applicationId FK
        string requirementId FK
        number proposedCtc
        number approvedCtc
        string status
        string compensationApprovalId FK
    }
    compensationApprovals {
        string id PK
        string selectionProposalId FK
        string requirementId FK
        number proposedCtc
        number approvedCtc
        string status
        string_array pendingApproverIds
    }
    offers {
        string id PK
        string offerNumber "HR-OFR"
        string selectionProposalId FK
        string applicationId FK
        string candidateId FK
        number offeredCtc
        string status
        string portalToken
        map letter
    }
    preJoining {
        string id PK
        string candidateId FK
        string offerId FK
        string joiningRecordId FK
        string documentType
        string level
        string status
        map_array files
    }
    joiningRecords {
        string id PK
        string joiningNumber "HR-JON"
        string offerId FK
        string applicationId FK
        string candidateId FK
        string status
        string employeeId FK
        string employeeCode
        map appointmentLetter
    }
    employees {
        string id PK "auto id"
        string employeeId "code E10023"
        string sourceCandidateId FK
        string sourceJoiningRecordId FK
        number ctc
        string pan
    }
    recruitmentAgencies {
        string id PK
        string name
        string status
        int joinedCount
    }
    hrReferrals {
        string id PK
        string referralNumber "HR-REF"
        string requirementId FK
        string referredByUserId FK
        string status
    }
    hrRecruitmentCosts {
        string id PK
        string requirementId FK
        string head
        number amount
    }
    hrActivities {
        string id PK
        string entityType
        string entityId
        string requirementId FK
        string userId
    }
    hrEscalations {
        string id PK
        string requirementId FK
        int atPercent
    }
    officeHubMeetings {
        string id PK
        string hrInterviewId FK
    }
    users {
        string id PK
        string role
    }
    hrRequirementTemplates {
        string id PK
        string name
    }
```

(`jobDescriptions` and `recruitmentSources` are omitted: declared but never read or written.)

### 6.10 Security-rule summary (repo `firestore.rules`)

| Collection | Read | Create | Update | Delete |
|---|---|---|---|---|
| hrSettings | get: View Module | Settings › Edit | Settings › Edit | no |
| hrCounters | get: View Module | View Module, `nextSequence>1` | View Module, sequence forward | no |
| hrActivities | View Module | View Module, as self | no | no |
| hrEscalations / hrRequirementTemplates / jobDescriptions / recruitmentSources | View Module | no | no | no |
| hrRequirements | View Module or named approver | Requirements › Add, DRAFT | writer perms / named approver / **counters by anyone in module** / Delete | no |
| hrRequirementApprovals | View Module | named approver as self | no | no |
| hrManpowerPlans | View Module | Add | Edit / Delete | no |
| candidates | View Module | Candidates › Add | Edit (incl. `documentPortal`) / Set Do Not Hire / cascades / Delete | no |
| candidateApplications | View Module | Pipeline › Add Candidate, NEW | pipeline writers / **score fields by anyone in module** / Delete | no |
| talentPools | View Module | Talent Pool Add or Pipeline move | delete steps only | no |
| interviews | View Module or panel | Interviews › Schedule | Schedule/Reschedule/Cancel / panel summary / Delete | no |
| interviewFeedback | View Module | panel member or Revise Feedback, as self | no | no |
| selectionProposals | View Module | Selection › Add | Selection perms / Offers Add→OFFERED / compensation carry-over / Delete | no |
| compensationApprovals | View Module or named | Selection › Add, PENDING | named approver; Selection Add/Edit → WITHDRAWN | no |
| offers | View Module or named | Offers › Add, no token | Offers perms gated by `hrOfferStepOk` / named approver / Joining → WITHDRAWN / Delete | no |
| preJoining | View Module | Offers › Record Response, PENDING | Upload→UPLOADED, Verify, Waive | no |
| joiningRecords | View Module | Offers › Record Response | Joining perms (JOINED only by Confirm Joining) / Pre-Joining readiness fields / Delete | no |
| hrReferrals | View Module | anyone in module as self, SUBMITTED | delete step only | no |
| recruitmentAgencies | View Module | Agencies › Add | Edit/Deactivate / View Performance counters / Delete | no |
| hrRecruitmentCosts | View Module | Recruitment Cost › Add | delete step only | no |
| employees, users, departments, projects, userNotifications | **no rule in repo → catch-all: any signed-in user, read and write** | | | |
| userLogs | any signed-in user | self, `timestamp == request.time` | no | no |

Permission names are checked against `userPermissions/{authUid}.p['HR & Recruitment.<Page>']` (rules:1079-1081). Field-level confidentiality is impossible in Firestore rules, so CTC/budget "withholding" (control rule 63.12, hr-requirement.ts:82-83) is FRONTEND ONLY.

Storage: both HR prefixes closed to browsers (storage.rules:133-135, :174). **Confirmed (code)**.

### 6.11 Indexes

- Repo `firestore.indexes.json` holds 25 composite indexes on HR collections (listed per collection above; e.g. hrRequirements ×5 at :1002-1083, hrActivities ×2 at :910-937). They are **not auto-deployed**; production may lack them (**Not verified at runtime**).
- Code queries found (browser and Admin): org-equality listeners on every collection (`use-hr-config.ts:236`); single-field equality on `requirementId`, `candidateId`, `applicationId`, `interviewId`, `joiningRecordId`, `selectionProposalId`, `offerId`, `agencyId`, `deletedWith`, `portalToken`, `documentPortal.token`, `role`; equality pairs (`requirementId+candidateId`, `interviewId+interviewerId`, `organizationId+candidateId`, `organizationId+designation+dept/project`); `organizationId == && status in` (offers); `organizationId == && entityId in` (activities); `requirementId == orderBy createdAt desc` (activities); `array-contains` on `pendingApproverIds`/`interviewerIds` (work dashboard). Only the `orderBy` query strictly needs a composite, and it exists (:924). **No code query was found that needs a composite index missing from the repo file.** **Inferred** (equality-only combinations rely on Firestore index merging).
- Most repo HR indexes have no matching code query (the screens filter in memory), e.g. `hrRequirements (organizationId, requirementDate DESC)`, `interviews (organizationId, scheduledAt)`, `talentPools (organizationId, category, active)`, `preJoining (joiningRecordId, status)`, `offers (requirementId, status)`.
- Scalability note: every HR screen subscribes to whole org collections (including `employees` and `users` unfiltered); the SLA cron scans all `hrRequirements` across organisations (sla route:122). **Inferred** cost/latency growth with data volume.

### 6.12 Findings

#### Declared but unused / partially used

| Item | Evidence | Status |
|---|---|---|
| `jobDescriptions`, `recruitmentSources` collections | only hr-audit.ts:34; rules read-only | NOT IMPLEMENTED |
| `hrRequirementTemplates` + `generateRequirementsFromTemplate` + `DEFAULT_REQUIREMENT_TEMPLATES` | service:1875, no caller; no writer | NOT IMPLEMENTED |
| `createReplacementRequirement`, `evaluateRequirementEscalations`, `recordEscalationsSent`, `expireStaleOffers` (browser), `recordDocumentUpload` | no component caller (search) | BACKEND ONLY (dead) |
| `hrEscalations` | written by cron, read by no screen | BACKEND ONLY |
| Referral workflow statuses, `candidateId/applicationId/reward*` | only `SUBMITTED` written | PARTIALLY IMPLEMENTED |
| Statuses never written: requirement `APPROVED, EXPIRED, REOPENED`; application `PRE_JOINING`; interview `NO_SHOW`; proposal `DRAFT, WITHDRAWN`; offer `DRAFT`; joining `CONFIRMED`; closure `Cancelled, Expired` | search of all writers | — |

#### Fields declared but never written

`HrManpowerPlan.planNumber, approvedBy/ByName/At`; `HrRequirement.sourcingChannels, agencyIds, jobDescriptionId, jdPublished`; `HrRequirementApproval.onBehalfOfId/Name, dueAt`; `Candidate.lastRejectionReason` (read by UI: candidate-detail.tsx:560); `CandidateApplication.currentManagerApproved, receivingHodApproved`; `InterviewFeedback.interviewerDesignation`; `SelectionProposal.hasDissent`; `CompensationApproval.justification`; `RecruitmentAgency.agencyNumber, agreementUrl, invoiceDueAmount`; `EmployeeReferral.candidateId, applicationId, rewardAmount, rewardPaidAt`; `TalentPoolEntry.active=false`. **Confirmed (code)** by search.

#### Fields written but not declared

Soft-delete fields (`isDeleted, deletedAt, deletedBy, deletedByName, deleteReason, deletedWith`) on all 12 deletable collections and `preJoining`; `preJoining.uploadedVia/uploadedByName` (upload route:227-228); counter documents have no interface; `employees` provenance fields (`source*`) are outside any HR type.

#### Inconsistent names / types

- `employeeId` means three things: `employees` doc auto-ID (`joiningRecords.employeeId`, `candidates.employeeId` after joining), the employee **code** (`employees.employeeId = employeeCode`, service:4436), and an existing employee for IJP candidates. **Medium** (join mistakes, drift).
- `reportingToId` holds a `users` doc ID (requirement-form.tsx:562) but is copied verbatim into `employees.reportingToId` (service:4453), where an employee ID is the more likely expectation (**Inferred**).
- Candidate actor ID: `candidate:<id>` vs raw `<id>` (6.5.20).
- Time representations mixed (6.3).
- Duplicated status lists: `FINISHED_STAGES` in hr-document-portal-server.ts:450 includes non-existent stages `NOT_JOINED`, `BLACKLISTED`; hr-delete.ts:81 hard-codes `PIPELINE_EXITS`; rules hard-code pending/recruiting lists (rules:1201-1210). Drift risk, **Low**.
- hr-audit.ts:79 comment cites `HR-JN-…`; the real prefix is `HR-JON` (hr-policy.ts:56). Trivial.
- `preJoining.requirementId/applicationId` typed required but stored as `''` before any application.

#### Bugs (data-integrity)

| ID | Location | Issue | Impact | Severity |
|---|---|---|---|---|
| B1 | sla route:253-260, 295-299 vs service:4339-4344 & hr-document-portal-server.ts:636-650 | Cron recomputes `documentsReady`/`documentCompletionPercent` from the legacy `mandatory` flag and **includes soft-deleted rows**; the two other writers use `level` and exclude deleted rows. | readiness flips daily; can wrongly block/allow confirmation when `blockJoiningOnPendingDocuments` is on | Medium |
| B2 | offer route:173-188, 213-299 | Candidate-portal accept/decline never refreshes requirement counters or status (the browser path does, service:4057, 4139). | register/dashboard counts stale until another step runs | Medium |
| B3 | service:3922-3927, 4019-4025, 4487-4492, 4102-4110, 4611-4619; offer route:182-187, 290-294 | `stagesReached`/`previousStage` not updated for OFFERED, OFFER_ACCEPTED, JOINED, OFFER_REJECTED, NO_SHOW, WITHDRAWN. | funnel analytics undercount late stages (agency counters partly compensate via current index) | Medium |
| B4 | service:4396-4413, 4419-4425 | `confirmJoining` checks `status !== 'JOINED'` outside the transaction and accepts a typed employee code without a uniqueness check. | concurrent confirmations (two tabs/users) or a reused code → duplicate `employees` docs/codes | Medium-Low (**Inferred**) |
| B5 | service:3949-4005 + offer route | Both acceptance paths create a joining record after a non-transactional status check. | duplicate joining records if HR records acceptance while the candidate accepts online | Low (**Inferred**) |
| B6 | sla route:212; service:4826-4831 | Offer expiry leaves the application at `OFFERED` and does not refresh counters. | stale pipeline | Low-Medium |
| B7 | service:1662-1679 vs 2430-2441 | Requirement cancellation moves applications to `TALENT_POOL` without talent-pool entries. | candidates invisible in Talent Pool | Low |
| B8 | service:2150-2151, 2312, 2533, 2986, 4715 | Number allocated in its own transaction before the `addDoc`; duplicate-application check not transactional. | numbering gaps; rare duplicate applications | Low |
| B9 | service:2339-2342 | `candidates.applicationCount` only ever increments. | inflated counts after deletes/exits | Low |
| B10 | service:4783-4799 | Agency performance counts soft-deleted applications. | inflated agency KPIs | Low |
| B11 | service:2107-2123 | `recordEscalationsSent` writes `hrEscalations`, which rules forbid to browsers. | BROKEN if ever wired up (currently dead) | Low |

#### Security concerns (repo rules; production may differ)

| ID | Location | Concern | Severity |
|---|---|---|---|
| S1 | service:4435-4466; no `employees` rule → catch-all rules:3835-3839 | Joining copies `pan`, `ctc`, DOB, phone, email into `employees`, which any signed-in user can read **and write**. The greytHR module deliberately keeps PAN in `employeeSensitive` for this reason (greythr-sync-service.ts:149-156). | High |
| S2 | rules:3816-3821; hr-audit.ts:120-140; service:456-461 | Every HR activity (summaries with CTC figures, `newValue` of candidate edits, settings patches) is mirrored into `userLogs`, readable by every signed-in user. | Medium-High |
| S3 | rules:1287, 1430 | Every View Module holder can read live candidate secrets (`offers.portalToken`, `candidates.documentPortal.token`) and so act as a candidate on the public offer/document portals; plus all CTCs, feedback and PII. | Medium |
| S4 | rules:1244-1249, 1266 | `hrRequirementCounters` needs no permission beyond View Module: any module user may rewrite counters and move a recruiting requirement to `FILLED`. | Medium |
| S5 | rules:1306 | Any module user may change `latestInterviewScore`/`panelRecommendation` on any application. | Low-Medium |
| S6 | rules:1289-1290 vs hr-requirement.ts:439 | Candidates › Edit can overwrite `documentPortal` from the browser (e.g. set a chosen token or reopen a closed link), though it is documented as server-only. | Low-Medium |
| S7 | sla route:55-58 | `/api/hr/sla` (writes, notifications) is unauthenticated when `CRON_SECRET` is unset. | Medium (env-dependent, **Not verified at runtime**) |
| S8 | rules:1070-1071 | No organisation isolation in any HR rule. | Low while single-org (**Inferred**) |
| S9 | rules:1171-1177, 1180-1183 | Any module user can advance any counter or append arbitrary activity entries as themselves. | Low |
| S10 | rules:2005-2008 | `ohHrInterviewMeeting` trusts any non-empty `hrInterviewId` without checking the interview exists. | Low |
| S11 | service:3436-3444 | Offer token minted in the browser with a `Math.random` fallback. | Low |

#### Missing items

- Repo rules: no blocks for `employees`, `users`, `departments`, `projects`, `userNotifications` (all fall to the catch-all), and no evidence of a `settings/companyProfile` read rule in the HR context. HR-owned collections are all covered.
- No `delete` allowed anywhere (by design); `preJoining` has no browser soft-delete path (by design, server only).
- Indexes: none found missing for current code queries; 25 repo HR indexes depend on manual deployment.
- No uniqueness constraints (candidate mobile/email/PAN, employee code, one joining per offer) exist at database level; all are code checks.

### 6.13 Could not determine

- Production rules, production indexes and whether the unpublished HR rule edits are live.
- Actual data: document counts, whether more than one `organizationId` exists, how many legacy rows lack `level`, `files`, or `documentPortal`.
- Whether greytHR sync (which writes `employees` under its own document IDs) reconciles or duplicates employees created by `confirmJoining` with auto-IDs.
- Office Hub side effects beyond `officeHubMeetings`/`officeHubParticipants` (reminders, Google Calendar sync) during interview scheduling — not traced.
- Firestore single-field index exemptions (none in the repo file) that could break `documentPortal.token` or `portalToken` lookups.

---

## 7. Approval workflow analysis

**Scope.** Every approval decision in HR Recruitment & Onboarding: manpower requirement approval, compensation (CTC) approval on selection proposals, offer approval (release), joining (checked: none exists), and the rule-driven variants (senior management, above band, replacement, contract, critical, above sanctioned strength), plus approvals that exist only as types or permissions (manpower plan, job description, internal transfer).

**Evidence base.** HEAD `e75c8842`, read-only static reading. Nothing was run: no tests, no dev server, no Firestore. Labels: **Confirmed (code)** means read in source. **Inferred** means a reasoned conclusion from code. **Not verified at runtime** means it depends on live data, deployed rules or configuration.

**Architecture in one line.** Every approval transition runs in the **browser**: `src/lib/hr-requirement-service.ts` starts with `'use client'` and uses the Firestore *client* SDK, so it runs under the signed-in user's security rules (header comment, `hr-requirement-service.ts:131-133`). No server route decides an approval. The only server code involved is the daily cron `src/app/api/hr/sla/route.ts` (Admin SDK), and it never touches a pending approval. Whatever is not in `firestore.rules` is therefore enforced only by well-behaved browser code.

**Deployment caveat.** The repo `firestore.rules` is partial compared with production. Three HR rule changes are known to be unpublished: (a) a named offer approver may advance an offer's stage (`firestore.rules:1437-1440`); (b) HR may withdraw a pending compensation approval (`firestore.rules:1408-1413`); (c) soft delete and restore (`hrDeleteStep`, `firestore.rules:1112-1115`). Everything below describes the **repo file**. Production behaviour of those paths is **Not verified at runtime**.

---

### 7.1 Status summary

| Approval | Status | One-line reason |
|---|---|---|
| Manpower requirement approval | **PARTIALLY IMPLEMENTED** | Multi-stage matrix, inbox, trail and notifications work in the browser service. Stage turnaround (TAT), escalation, `requireAll`, a reply path for clarifications and on-behalf-of are missing. The rules do not enforce stage order. |
| Compensation (CTC) approval | **PARTIALLY IMPLEMENTED** | Chain with Approve/Reject only, and a manual CTC entry when switched off. Approval is skipped when the requirement's stored band is 0. A later stage can undo an earlier stage's reduction. No per-stage trail. The rules let Selection holders self-approve. |
| Offer approval (release) | **PARTIALLY IMPLEMENTED** | Staged Approve only. No reject, no remarks in the UI, no inbox entry. Offers can be created already `APPROVED` under the repo rules. The letter stays editable after approval. |
| Joining approval | **NOT IMPLEMENTED** | `confirmJoining` is gated only by the permission `Joining › Confirm Joining` and an optional documents check. |
| Senior-management rule | **PARTIALLY IMPLEMENTED** | Default rule through the engine. Loses to any more specific rule (by design, and tested). Its role holders (`HR Head`, `Director HR`, `MD`…) are **Not verified at runtime**. |
| Requirement "CTC above band" condition | **CONFIGURATION ONLY** | Available as a rule condition. No default rule uses it. |
| Replacement / replacement-with-increase rules | **PARTIALLY IMPLEMENTED** | Matching works and is tested. The increase test compares annual CTC with what is probably a monthly gross (Inferred). |
| Critical fast track | **PARTIALLY IMPLEMENTED** | A shorter chain is real. `fastTrack` is only a badge, and the 8-hour TAT is never used. |
| Above-sanctioned-strength rule | **PARTIALLY IMPLEMENTED** | Plan lookup is real. Draft plans count as sanction. |
| Manpower plan approval | **NOT IMPLEMENTED** | `status: 'Approved'` is a free dropdown. The permission `Manpower Planning › Approve` is never checked. |
| Job description approval | **NOT IMPLEMENTED** | Statuses exist only as a type (`hr-requirement.ts:406`). The rules make `jobDescriptions` read-only (`firestore.rules:1192-1194`). |
| Internal transfer approval (spec §45) | **NOT IMPLEMENTED** | No code path. |
| Approval-stage SLA / escalation | **CONFIGURATION ONLY** | `tatHours` and `defaultStageTatHours` are editable and never read. |
| Post-approval recruitment SLA escalation | **BACKEND ONLY** | Admin-SDK cron. Whether it is actually scheduled is **Not verified at runtime**. |

---

### 7.2 Shared approval engine (`src/lib/hr-policy.ts`, `hr-requirement-service.ts`)

#### 7.2.1 Stage model, and which fields are actually used

`HrApprovalStage` (`hr-policy.ts:1184-1200`). **Confirmed (code)** by grepping `src/` for each field.

| Field | Meaning (type comment) | Used by the engine? |
|---|---|---|
| `key: HrApprovalStageKey` (10 keys: `REQUESTING_MANAGER`, `DEPARTMENT_HOD`, `PROJECT_HEAD`, `HR_MANAGER`, `HR_HEAD`, `FINANCE`, `PROJECT_COMMERCIAL`, `DIRECTOR_HR`, `DIRECTOR`, `MD_ED`, `:1147-1157`) | Stage type | Yes. It sets the requirement status through `requirementStatusForStage` (`:1431-1451`) and the default label. |
| `label` | Display name | Yes (`stageLabel`, service `:872-874`) |
| `assignmentType` (`User-based` / `Role-based` / `Department-based` / `Project-based` / `Reporting-based`, `:1182`) | How approvers are resolved | Yes (`resolveStageApprovers`, `:1389-1428`) |
| `userIds`, `roles`, `assignmentMap{primary,alternative}`, `reportingSource` | Approver sources | Yes |
| `optional` | Skip the stage when nobody resolves | Yes (service `:938`, `:999`) |
| `tatHours` | "Turnaround in hours, fed to the app's business-hours deadline calculation" | **No.** Editable in the UI (`settings-approvals.tsx:716-731`) and never read. |
| `requireAll` | "A stage everyone in `userIds` must clear" | **No.** Not in the UI and not read. Every stage is "any one approver". |

Unused `HrRequirementApproval` fields: `onBehalfOfId/Name` and `dueAt` (`hr-requirement.ts:370-377`) are never written (`hr-requirement-service.ts:1267-1283`). Unused `settings.approvals.defaultStageTatHours` (`hr-requirement.ts:1199`): only the settings input reads it (`settings-approvals.tsx:383-384`). **Confirmed (code).**

#### 7.2.2 Rule matching (requirement approval only)

`resolveRequirementApprovalChain(context, rules, fallbackStages)` (`hr-policy.ts:1336-1370`). It uses `scoreApprovalRule` (`:1270-1325`).

- A rule is skipped if `active === false` or it has no stages (`:1344-1345`).
- Every stated condition must match, or the rule scores `null`. The **score is the number of stated conditions**. The highest score wins. Ties go to the lower `order`, then to the earlier position in the list (`:1348-1355`).
- No match: the fallback stages, with rule name "Default approval chain" (`:1358-1360`).
- The UI rewrites `order` to follow list position, `(index+1)*10` (`settings-approvals.tsx:925-927`).

| Condition (`HrApprovalCondition`, `:1202-1221`) | Matched against (`approvalContextFor`, service `:807-827`) | Source of that value |
|---|---|---|
| `requirementTypes`, `employmentTypes`, `priorities`, `grades`, `departmentIds`, `projectIds` | Requirement fields | Requirement doc, written by the requester |
| `seniorManagement` | `isSeniorManagementGrade(settings, grade)` (`:317-318`) | `settings.masters.seniorManagementGrades`, default `M5,M6,M7` (`hr-requirement.ts:1354`) |
| `ctcAboveBand` | `requirement.budget.ctcAboveBand` | Computed at create (`:712`) against the requester's band (see §7.4.2) |
| `withinManpowerPlan` / `aboveSanctionedStrength` | `evaluateAgainstManpowerPlan` (`:837-870`), unless the caller passes them in `context` (`:1046-1049`) | First non-Closed plan row for org + designation + (project or department). No row means "above sanctioned" (`:852-856`). **Draft plans count** (`:850`). |
| `salaryIncrease` | `expectedCtc > replacedEmployeeCtc > 0` (`hr-policy.ts:1303-1309`) | `replacement.currentCtc = employee.grossSalary` (`requirement-form.tsx:596`) |
| `minPositions` / `minAnnualCost` | quantity / `expectedCtc × quantity` | Requirement |

**Units issue (Inferred, Not verified at runtime).** `grossSalary` is written by the greytHR salary sync from the payslip `GROSS` line (`src/ai/flows/sync-salary-flow.ts:174-184`), which is most likely monthly. `expectedCtc` is labelled "Expected annual CTC" (`requirement-form.tsx:857`). If that holds, almost every replacement matches `salaryIncrease: true` and takes the four-stage *Replacement with salary increase* route.

**Specificity quirk (Confirmed, tested).** `senior management` scores only 1. A senior-management replacement with an increase therefore goes to the replacement-increase chain (HOD → HR Head → Finance → Director) and never reaches Director HR or MD (`tests/hr-domain.test.mjs` "senior management overrides the requirement type", which asserts `replacement-increase`).

#### 7.2.3 Approver resolution (`resolveStageApprovers`, `hr-policy.ts:1389-1428`)

| Assignment type | Resolves to | Fallback |
|---|---|---|
| User-based | `stage.userIds` | none |
| Role-based | every user whose `users.role` (one string, normalised) is in `stage.roles` | none |
| Department-based | `assignmentMap[departmentId]` primary **and** alternative, both able to act | `departmentHodId` |
| Project-based | `assignmentMap[projectId]` primary **and** alternative | `projectHeadId` |
| Reporting-based | `department-hod` gives `departmentHodId`. `project-head` gives `projectHeadId`. Otherwise `requestingManagerId`. | none |

- The result is deduplicated. Approval is **parallel any-one-of within a stage** and **sequential across stages**.
- The role directory comes from `withRoleDirectory` (service `:883-893`): every `users` doc with `status !== 'Inactive'`, read only when a role stage exists **and the caller did not supply `roleByUserId`** (`:884`). No organisation filter.
- `departmentHodId` comes from `departments.head`, a **user id** (`requirement-form.tsx:586`). `projectHeadId` comes from `projects.siteInCharge` (`:587`). Both are copied onto the requirement when it is saved.
- **No reporting-manager-of-requester lookup exists.** "Requesting manager" is whichever user the requester picked in the form (`requirement-form.tsx:582`).

There are two stage walkers with different gap behaviour. **Confirmed (code).**

| Walker | Used by | Mandatory stage with nobody | Self-approval filter |
|---|---|---|---|
| `advanceApprovalStage` (`service:977-1021`) | Requirement approval | Throws "Nobody is set to approve…" (`:1000-1005`). If the only approver was the requesting manager and `skipSelfApproval` is on, the stage is treated as **satisfied** and skipped with no record (`:1006-1008`). | Drops `requestingManagerId` from **every** stage when `skipSelfApproval` is on (`:993-996`) |
| `nextStageWithApprovers` (`service:928-945`) | Compensation (`onGap:'throw'`) and offers (`onGap:'open'`) | `throw`: error. `open`: the stage waits with `pendingApproverIds: []`. | None |

#### 7.2.4 Approver actions and remarks

| Item | Value | Where |
|---|---|---|
| All actions | Approve, Reject, Send Back, Request Clarification, Forward, Delegate, Approve With Condition | `hr-policy.ts:1453-1464` |
| Enabled by default | Approve (always on) plus Approve With Condition, Send Back, Request Clarification, Delegate, Reject. **Forward is off**: "it moves the stage exactly as Delegate does". | `:1479-1482`, `:1485-1488` |
| Remarks required by default | Reject, Send Back, Request Clarification, Approve With Condition | `:1467-1469`, `:1491-1493` |
| Legacy setting migration | Old `allowDelegation` / `allowForward` set to false are honoured | `service:271-276` |
| Scope | **Requirement approval only.** Compensation has a hard-coded Approve/Reject. Offers have Approve only. | §7.4, §7.5 |

The permission matrix defines `Approvals: View, Approve, Reject, Send Back, Request Clarification, Forward, Delegate, Approve With Condition` (`src/lib/permissions.ts:355-364`) and `Compensation Approvals: View, Approve, Reject` (`:371`). **No code checks any of these except `Approvals › View`**, which gates the inbox page (`module-layout-shell.tsx:70`, `:122-127`, `:151-160`). The design is that assignment is the authority (`service:1238-1246`). The action permissions are therefore **CONFIGURATION ONLY**: dead grants.

---

### 7.3 Manpower requirement approval

#### 7.3.1 Default matrix (`DEFAULT_HR_APPROVAL_RULES`, `hr-requirement.ts:1427-1518`)

| Rule (order) | Condition | Stages (TAT h, never used) |
|---|---|---|
| Senior management hiring (10) | `seniorManagement` | HOD (dept-hod, 24) → HR Head (role, 24) → Director HR (role, 48) → MD/ED (roles `MD`,`ED`,`Managing Director`, 72) |
| Critical hiring fast track (20, `fastTrack`) | priority Critical | HOD (8) → HR Head (8) |
| Replacement with salary increase (30) | Replacement / Internal Transfer Replacement + `salaryIncrease` | HOD → HR Head → Finance (`Finance Head`,`Finance`) → Director |
| Replacement within approved salary (40) | Replacement types | HOD → HR Head |
| Contract manpower (50) | Contract, Fixed Term, Casual, Deputation | HOD → HR Head → Project/Commercial (`Commercial Head`,`Project Head`) |
| Above sanctioned manpower (60) | `aboveSanctionedStrength` | HOD → HR Head → Finance → Director |
| Project manpower within plan (70) | Project Requirement + `withinManpowerPlan` | Project head → HR Head |
| New position (80) | New Position, Additional Manpower, Expansion, Management Requirement | HOD → HR Head → Finance → Director |
| *Fallback* | no match | HOD → HR Head (`:1521-1524`) |

The spec's "Requesting manager → HOD → …" opening stage (`docs/hr-requirement-management.md:204-208`) is **not** in any default rule. Role names must match `users.role` exactly after normalisation. Whether any production user holds `HR Head`, `Director HR`, `Finance Head`, `Director` or `MD` is **Not verified at runtime**. If none does, every submission whose chain has a mandatory role stage throws.

#### 7.3.2 Lifecycle (service functions)

| Step | Function / line | Guard (browser) | Writes |
|---|---|---|---|
| Create | `createRequirementUnguarded` `:677-742` | Field control and validation (`:627-668`) | `status:'DRAFT'`, band and `ctcAboveBand` computed (`:686-713`), SLA target |
| Submit | `submitRequirementUnguarded` `:1031-1151` | Status ∈ {DRAFT, REJECTED} (`:1039`). Re-validates. Optional block above sanctioned strength (`:1051-1055`). | Chain snapshot `approvalStages`, `approvalRuleId/Name`, `approvalStageIndex`, `currentApprovalStage(+Label)`, `pendingApproverIds`, `fastTrack`, `submittedAt` (`:1093-1107`) |
| Approval off | `approveOnSubmission` `:1157-1202` | `settings.approvals.enabled === false` (`:1057-1059`) | `RECRUITER_ASSIGNMENT_PENDING`, `approvalRuleName:'Approvals switched off'`, SLA starts |
| All stages skipped | `:1088-1091` | — | Status goes straight to `RECRUITER_ASSIGNMENT_PENDING` plus completion patch |
| Decide | `actOnRequirementUnguarded` `:1215-1468` | Caller ∈ `pendingApproverIds` (`:1244-1246`). Action enabled (`:1251-1253`). Remarks (`:1254-1256`). Condition text (`:1257-1259`). Target user for forward/delegate (`:1260-1265`). | 1) `addDoc(hrRequirementApprovals)` (`:1267-1283`); 2) `updateDoc(hrRequirements)` (`:1380-1382`). **Two separate writes, no transaction.** |
| Approve / Approve With Condition | `:1350-1377` | — | Next stage (`advanceApprovalStage`), or `RECRUITER_ASSIGNMENT_PENDING` plus `approvalCompletionPatch` (`approvedAt`, `slaStartedAt`, `targetClosureDate`, `:948-966`). The condition is stored only on the approval doc. |
| Reject | `:1301-1312` | — | `REJECTED`, `pendingApproverIds:[]`, `rejectionReason` |
| Send Back | `:1314-1325` | — | `DRAFT`, `approvalStageIndex:0`, approvers cleared. On resubmission the chain is re-resolved from scratch. |
| Request Clarification | `:1327-1336` | — | No change to the requirement. The approval doc is written and the requester notified. **No reply mechanism exists**: the only HR files mentioning clarification are the service, policy, types, inbox and settings. |
| Delegate / Forward | `:1338-1348` | Target id present | Caller replaced by the target in `pendingApproverIds`. **Identical code for both.** The target is not validated: any id, including the requester or a colleague. |
| Withdraw by requester | — | — | **No withdraw action.** The only exit is `cancelRequirement` (`:1626-1700`, clears `pendingApproverIds` at `:1690`), which needs `Requirements › Cancel`. |
| Resubmit after rejection | `submitRequirement` accepts REJECTED (`:1039`) | — | **But** `updateRequirement` refuses any terminal status, and `REJECTED` is terminal (`hr-policy.ts:421-423`, service `:759-761`). A rejected requirement can be resubmitted unchanged but not edited, even though the workspace shows Edit for REJECTED (`requirement-workspace.tsx:366-374`). |

**Self-approval.** `skipSelfApproval` (default `true`, `hr-requirement.ts:1553`) filters `requestingManagerId`, a person the submitter chooses, out of **every** stage. It never filters the submitter (`acting.userId`) or `createdBy`. The UI label "Skip a stage when its only approver raised the request" (`settings-approvals.tsx:387-393`) therefore misdescribes what happens. With the switch off, the requesting manager approves their own request. A delegate can be the requester. **Confirmed (code).**

**Approver context is supplied by the client.** The screens pass `departmentHodId`, `projectHeadId`, `requestingManagerId` and `roleByUserId` (`requirement-form.tsx:669-674`, `requirement-workspace.tsx:384-389`, `approval-inbox.tsx:418-425`). The service prefers these over the stored values (`service:1080-1082`, `:1290-1292`) and skips its own role lookup when a map arrives (`:884`). **Confirmed (code).**

```mermaid
flowchart TD
  D[DRAFT] -->|submitRequirement| S{approvals.enabled?}
  S -->|off| RAP[RECRUITER_ASSIGNMENT_PENDING<br/>ruleName = Approvals switched off]
  S -->|on| M[resolveRequirementApprovalChain<br/>most specific rule, else fallback]
  M --> A[advanceApprovalStage from 0<br/>skipSelf filters requestingManagerId<br/>optional and empty: skip, mandatory and empty: throw]
  A -->|all skipped| RAP
  A --> P["PENDING_* status from stage key<br/>pendingApproverIds = resolved"]
  P -->|Approve / With Condition| A2[advanceApprovalStage from index+1]
  A2 -->|more stages| P
  A2 -->|none left| RAP
  P -->|Reject, remarks| R[REJECTED: terminal, cannot be edited, can be resubmitted]
  P -->|Send Back, remarks| D
  P -->|Request Clarification| P
  P -->|Delegate / Forward| P
  P -->|cancelRequirement| C[CANCELLED]
  R -->|submitRequirement| S
  RAP -->|assignRecruiter| O[OPEN]
```

#### 7.3.3 Notifications (requirement)

These go through `notifyHr` (`service:476-506`). Each one is skipped if its `settings.notifications.<event>` flag is off (`:488`). They are fire-and-forget `dispatchNotification`, type `record_assigned`; delivery channels are **Not verified at runtime**.

| Trigger | Event flag | Recipients |
|---|---|---|
| Submitted, first stage pending | `approvalRequested` | Stage approvers (`:1134-1147`) |
| Approved (including approved on submission) | `requirementApproved` | Requesting manager, department HOD, roles HR Manager and HR Head (`:1121-1132`, `:1189-1199`, `:1427-1438`) |
| Moved to the next stage | `approvalRequested` | Next stage approvers (`:1439-1451`) |
| Rejected | `requirementRejected` | Requesting manager, HOD (`:1401-1413`) |
| Sent back | `requirementRejected` (reused) | Requesting manager (`:1414-1426`) |
| Clarification | `approvalRequested` (reused) | Requesting manager (`:1453-1465`) |

The `requirementSubmitted` flag (`hr-requirement.ts:1264`) is never used (0 occurrences in the service): **CONFIGURATION ONLY**. No reminders are sent for pending approvals.

#### 7.3.4 Inbox (`/hr/approvals`, `src/components/hr/approval-inbox.tsx`)

- **Access.** Page gated by `HR & Recruitment › View Module` and `Approvals › View` (`module-layout-shell.tsx:151-160`, `:185-190`).
- **Tabs.** *Awaiting me* shows status ∈ `PENDING_APPROVAL_STATUSES` and caller ∈ `pendingApproverIds`. *All pending* is read-only (`:79-86`, `:119-129`). Sorted oldest first.
- **Card.** Shows type, joining date, SLA target, expected CTC, annual cost, band, routing rule, CTC-above-band alert, replacement details, justification, and similar open requirements (`:303-372`). CTC figures are masked without salary visibility (`use-hr-config.ts:176-179`). A "Waiting Nd" badge appears after more than 2 days, a hard-coded threshold (`:240`).
- **Buttons.** Shown only to assigned approvers, and limited to enabled actions (`:254-289`).
- **Decision dialog.** Enforces remarks, condition text and delegate target (`:453-465`). The delegate picker lists **all active users** (`:516-524`).
- **Other approvals.** Compensation approvals appear only as a banner linking to `/hr/selection` (`:106-117`). **Offer approvals are absent.**
- **Elsewhere.** `/hr/tasks` (`my-tasks.tsx`) and the cross-module work dashboard (`work-dashboard-sources.ts:702-770`, `array-contains` on `pendingApproverIds`) count all three approval types and link to their screens.

**Assignment vs page access (Confirmed, code).** A named approver who lacks `View Module` fails every rules check (`hrUser()`, `firestore.rules:1075-1077`, required on every HR write). One who lacks `Approvals › View` cannot open the inbox, and the requirement workspace has no approve buttons. "Assignment is the authority" therefore only holds for users who already hold HR page permissions.

**Trail display (`requirement-workspace.tsx:854-921`).** Each stage shows the **first** approval doc with that `stageIndex`. Docs are sorted ascending (`:172-174`) and picked with `find` (`:859`). After a send-back and resubmission, the previous round's decision is shown. A Delegate or Clarify entry hides the later Approve. Stages skipped by `skipSelfApproval` show "Pending".

---

### 7.4 Compensation (CTC) approval

#### 7.4.1 Trigger

`createSelectionProposalUnguarded` (`service:2924-3076`):
- Band: `bandMin/Max = requirement.budget.bandMin/Max ?? masterBand` (`:2953-2955`). Evaluated by `evaluateCtcAgainstBand` with `compensation.tolerancePercent` (default 0, `hr-requirement.ts:1563`).
- `outsideBand = requiresApproval || (requireApprovalForBelowBand && severity === 'Below band')` (`:2962-2963`). `requireApprovalForBelowBand` defaults to false and is edited in `settings-hub.tsx:346-349`.
- `requiresApproval = approvalEnabled !== false && outsideBand` (`:2966`).
- Before any write, the chain is pre-checked with `nextStageWithApprovers(..., onGap:'throw')` (`:2970-2984`).
- Proposal written as `PENDING_COMPENSATION_APPROVAL`/`PENDING`, **or** `APPROVED`/`NOT_REQUIRED` with `approvedCtc = proposedCtc` (`:3021-3024`).
- Application stage set to `COMPENSATION_APPROVAL` or `SELECTED` (`:3028-3038`). `raiseCompensationApproval` called (`:3040-3042`).

`evaluateCtcAgainstBand` (`hr-policy.ts:1055-1128`) returns **"within band" when `bandMax <= 0`** (`:1068-1080`). Variance is measured above the ceiling (`:1082-1098`). Below the floor never requires approval unless the below-band switch is on.

#### 7.4.2 Band-source defect (Confirmed, code; impact Not verified at runtime)

- The requirement form auto-fills the band from the grade master only when `band.max > 0` (`requirement-form.tsx:427-437`). Users with salary visibility may type over it (`:1411-1417`).
- The value is saved as `Number(form.bandMax) || 0` (`:566-567`).
- The service keeps the requester's figure because `??` treats `0` as a real value (`service:689-690`, `:710-711`). Selection then reuses it (`:2954-2955`).
- Shipped `ctcBands` are empty (`hr-requirement.ts:1628`).
- **Result:** any requirement created before its grade had a band, or with the band typed higher, will never trigger compensation approval for any of its selections, and the offer gate uses the same figure (`proposal.bandMax`, `service:3488`). Approvers do see the stored band on the requirement card (`approval-inbox.tsx:317-321`).

#### 7.4.3 Chain and decisions

| Aspect | Behaviour | Where |
|---|---|---|
| Stages | `settings.compensation.approvalStages`, default HR Head → Finance → Director (`hr-requirement.ts:1527-1531`). One chain for every proposal: **no rule matching** by grade, department, amount or variance. | `service:3214` |
| Raising | `compensationApprovals` doc: `stages` snapshot, `stageIndex`, `currentStageKey/Label`, `pendingApproverIds`, `approverContext` (the requirement's dept/project/HOD/head/manager, `hr-requirement.ts:729-735`), `status:'PENDING'`. Then the proposal is marked PENDING. | `service:3235-3260` |
| Who decides | Caller ∈ `pendingApproverIds` and status PENDING | `:3301-3304` |
| Approve | `approvedCtc = options.approvedCtc ?? approval.proposedCtc` and must be ≤ `proposedCtc` (`:3338-3341`). Next stage via `nextStageWithApprovers(onGap:'throw')` (`:3352-3355`). Mid-stage: overwrites `approvedCtc`, moves the stage (`:3357-3388`). Last stage: approval and proposal set to `APPROVED` with `approvedCtc` (`:3390-3404`). | |
| **Defect** | A later stage that leaves the figure blank resets `approvedCtc` to the **proposed** amount, undoing an earlier stage's reduction. The UI sends `undefined` for a blank field (`selection-panel.tsx:913`). The ceiling is `proposedCtc`, not the previous stage's figure. | `service:3338-3339` |
| Reject | Remarks required (`:3305`). Approval and proposal set to `REJECTED` (`:3307-3320`). **No notification.** | |
| Send back, clarify, delegate, forward, approve with condition | **Not implemented** for compensation | — |
| Self-approval | No check. A recruiter who holds the HR Head role approves their own proposal. | — |
| Remarks on approve | Required only if HR field control marks the field required (`COMPENSATION_DECISION_FORM`, `selection-panel.tsx:889-909`). **Browser UI only**: the service checks remarks only on reject. | |
| Revision after rejection | Nothing exists: no re-raise function or UI, and `raiseCompensationApproval` is called only from proposal creation (`service:3041`). `readyForSelection` excludes any application that already has a proposal (`selection-panel.tsx:117-125`). The only path is to delete the rejected proposal (allowed, `hr-delete.ts:132-135`) and select again. The gate message "Revise the proposal" (`hr-policy.ts:2385`) points at a function that does not exist. | |
| Inbox | Selection desk: rows show Approve/Reject to assigned approvers (`selection-panel.tsx:224-257`), plus a banner (`:290-297`) | |
| History | **No per-stage record.** Only `hrActivities` entries ("Compensation approved at stage"…, `service:3367-3375`, `:3406-3414`) and final `decidedAt`/`decisionRemarks` on the approval doc. Intermediate `approvedCtc` values are overwritten. | |
| Notifications | Raise and stage move: `compensationApprovalRequired` to approvers (`:3271-3284`, `:3376-3386`). Final approval notifies recruiter and HR Manager role **under the same flag** (`:3416-3426`). | |

#### 7.4.4 Switching compensation approval off, and manual CTC entry

- **Off at selection time:** the variance is still recorded, and the proposal is `APPROVED`/`NOT_REQUIRED` at the proposed figure (`service:2966`, `:3021-3024`).
- **Manual entry (`enterCompensationUnguarded`, `:3091-3197`).** Allowed only while `approvalEnabled === false` (`:3104-3108`), for statuses DRAFT / PENDING / REJECTED / APPROVED (`:3079-3084`), never after an offer (`:3109-3111`). It closes a still-pending approval as `WITHDRAWN` with `closedReason/By/At` (`:3128-3143`). It writes `approvedCtc`, `compensationEnteredBy/Name/At` and `compensationRemarks` (`:3146-3162`), and moves the application from `COMPENSATION_APPROVAL` to `SELECTED` (`:3164-3179`). UI: "Enter CTC / Edit CTC" for `Selection › Add|Edit` (`selection-panel.tsx:103`, `:228-244`), plus a banner for approvals still waiting from before the switch (`:299-306`).
- **Offer cap gap (Confirmed, code).** `canReleaseOffer` honours `approvedCtc` only when the status is `APPROVED` (`hr-policy.ts:2388-2398`). With the switch off it returns allowed at once (`:2400`). An offer on a `NOT_REQUIRED` proposal whose CTC HR entered can therefore exceed that figure without limit. `tests/hr-compensation-entry.test.mjs` asserts only that the entered figure itself may exceed the band.

```mermaid
flowchart TD
  SEL[createSelectionProposal] --> B["evaluateCtcAgainstBand<br/>band = requirement.budget ?? master<br/>bandMax 0 means within band"]
  B -->|in band or tolerance, or approval off| AP["proposal APPROVED / NOT_REQUIRED<br/>approvedCtc = proposed"]
  B -->|outside band and approval on| PRE[pre-check chain, throw if a stage is empty]
  PRE --> RA[raiseCompensationApproval<br/>compensationApprovals PENDING, stage 0]
  RA --> ST{approver in pendingApproverIds}
  ST -->|Approve with figure ≤ proposed<br/>blank resets to proposed| NX{next stage?}
  NX -->|yes| ST
  NX -->|no| OK[approval + proposal APPROVED<br/>approvedCtc]
  ST -->|Reject, remarks| RJ[REJECTED: no revise path,<br/>delete the proposal and reselect]
  ST -.->|approval switched off,<br/>enterCompensation| WD[approval WITHDRAWN<br/>proposal APPROVED / NOT_REQUIRED, HR figure]
  OK --> OF[createOffer gate canReleaseOffer]
  AP --> OF
```

---

### 7.5 Offer approval (release)

| Aspect | Behaviour | Where |
|---|---|---|
| Switch | `settings.offers.requireOfferApproval`, default true. Stages default to HR Head (role). | `hr-requirement.ts:1567-1570` |
| CTC gate at creation | `canReleaseOffer` with the proposal's `approvedCtc`, `bandMax`, `compensationApprovalStatus`, tolerance and switch. Checked in the service (`service:3485-3493`) and the dialog (`offer-panel.tsx:509`). | `hr-policy.ts:2366-2409` |
| First stage | `nextStageWithApprovers(onGap:'open')`. A mandatory stage nobody resolves to waits with `pendingApproverIds: []`, so **any holder of `Offers › Approve`** may approve it. Approval on with **zero stages** gives `PENDING_APPROVAL` with nobody named. Approval on with every stage optional and empty gives `APPROVED` immediately. | `service:3510-3523` |
| Created status | `PENDING_APPROVAL` or `APPROVED`, with stage snapshot and `approverContext` | `:3561-3567` |
| Approve | Status must be PENDING_APPROVAL. Caller must be named, unless nobody is named, in which case the service checks nothing and the UI requires `Offers › Approve` (`offer-panel.tsx:282-286`). Then the next stage, or `APPROVED` with `approvedBy/Name/At`. | `service:3613-3711` |
| Remarks | The service accepts `remarks`, but the UI calls `approveOffer(row.id, actor!)` without them | `offer-panel.tsx:293` |
| Reject | **No approver reject.** `withdrawOffer` (`service:4142-4170`, reason required) needs `Offers › Withdraw` (`offer-panel.tsx:316-322`). It does not clear `pendingApproverIds` (`:4152-4157`). | |
| Delegate / forward / clarify / send back | **Not implemented** | — |
| Self-approval | No check (the offer creator can be the approver) | — |
| Edits after approval | The letter (`template` clauses, address, joining date) stays editable while `PENDING_APPROVAL` or `APPROVED` (`OFFER_LETTER_EDITABLE_STATUSES`, `service:3714`, `:3738-3740`). Saving can move the offer's `joiningDate` (`:3773-3785`). There is no re-approval. Clause text is free text and may carry a typed CTC instead of `{ctcAmount}` (`hr-offer-letter.ts:203`). | |
| Send | Only `APPROVED` (`service:3891`), by `Offers › Send` | |
| History | `hrActivities` only ("Offer approved at stage", "Offer approved"). Final `approvedBy` on the offer. No per-stage record. | `:3653-3661`, `:3687-3695` |
| Notifications | `approvalRequested` to the first and next approvers (`:3591-3603`, `:3662-3674`). `offerApproved` to recruiter and HR Manager (`:3697-3708`). | |
| Inbox | Not in `/hr/approvals`. Offers page row action, `/hr/tasks` count (`my-tasks.tsx:100-106`) and the work dashboard. | |

`canReleaseOffer` decision table (`hr-policy.ts:2366-2409`, Confirmed):

| Proposal compensation status | Switch | Offered CTC rule |
|---|---|---|
| PENDING / REJECTED | any | Blocked |
| APPROVED and `approvedCtc > 0` | any | Must be ≤ `approvedCtc` |
| NOT_REQUIRED / WITHDRAWN / APPROVED with 0 | on | Band ceiling plus tolerance (`bandMax` 0 means unlimited) |
| NOT_REQUIRED (including HR-entered) | **off** | **Unlimited** |

```mermaid
flowchart TD
  CO[createOffer, gate canReleaseOffer] --> Q{requireOfferApproval?}
  Q -->|off| APR[APPROVED]
  Q -->|on, every stage optional and empty| APR
  Q -->|on, zero stages| PO["PENDING_APPROVAL, nobody named<br/>any Offers › Approve holder"]
  Q -->|on| FS[first stage with approvers<br/>or open stage]
  FS --> PA[PENDING_APPROVAL<br/>pendingApproverIds]
  PO -->|approveOffer| APR
  PA -->|approveOffer by named<br/>or Offers › Approve if open| NS{later stage?}
  NS -->|yes| PA
  NS -->|no| APR
  PA -->|withdrawOffer, Offers › Withdraw| WDN[WITHDRAWN]
  APR -->|letter still editable| APR
  APR -->|sendOffer| SENT[SENT, portal token]
```

---

### 7.6 Joining approval: NOT IMPLEMENTED

There is no joining approval chain, setting or collection. `confirmJoiningUnguarded` (`service:4378-…`) checks: not already JOINED or cancelled (`:4396-4399`), an actual joining date (`:4400`), and documents ready only when `documents.blockJoiningOnPendingDocuments` is on (default false, `hr-requirement.ts:1583`; check at `service:4402-4404`). It then creates the `employees` record in a transaction. The rules gate `JOINED` to `Joining › Confirm Joining` (`firestore.rules:1467`). **Confirmed (code).**

```mermaid
flowchart LR
  ACC[offer accepted: joining record DOCUMENTS_PENDING] --> DOC{blockJoiningOnPendingDocuments?}
  DOC -->|on and docs not ready| X[blocked]
  DOC -->|off, or ready| CJ[confirmJoining by Confirm Joining permission holder<br/>no approval step] --> EMP[employees doc + JOINED]
```

### 7.7 Other approvals

| Item | Finding | Evidence |
|---|---|---|
| Senior management, replacement, contract, critical, above sanctioned, new position | Default requirement-matrix rules (§7.3.1). Behaviour as the engine (§7.2). | `hr-requirement.ts:1427-1518` |
| Above band at requirement stage | Condition `ctcAboveBand` exists (`settings-approvals.tsx:1218`). **No default rule uses it.** | `hr-policy.ts:1214`, `:1299` |
| Above band at selection stage | Compensation approval (§7.4) | — |
| Critical fast track | `fastTrack` shown only as a badge (`approval-inbox.tsx:239`, `requirement-workspace.tsx:469`). No other effect. | grep |
| Manpower plan "Approved" | Free status dropdown (`manpower-planning.tsx:591`). Saved by `upsertManpowerPlan` (`service:4886`). Permission `Manpower Planning › Approve` (`permissions.ts:336`) is unused. **NOT IMPLEMENTED.** | |
| Job description approval | Statuses `'Pending Approval'` and `'Approved'` plus `approvedBy` exist only as a type (`hr-requirement.ts:406-409`). No writer exists, and the rules allow read only. **NOT IMPLEMENTED.** | `firestore.rules:1192-1194` |
| Internal transfer (spec §45: current manager → receiving HOD → HR) | Absent | `docs/hr-requirement-management.md:494-499` |
| Requirement reopen | Permission `Requirements › Reopen` exists. No service function. | grep `REOPENED` |

---

### 7.8 Escalation and SLA

| Layer | Behaviour | Evidence |
|---|---|---|
| Approval-stage TAT | `tatHours` and `defaultStageTatHours` are stored and **never read**. `dueAt` is never written. Nothing chases a pending approver except a hard-coded "Waiting Nd" badge after 2 days. **CONFIGURATION ONLY.** | §7.2.1 |
| Recruitment SLA | Starts **at approval** (`approvalCompletionPatch`, `service:948-966`). Targets per priority 15/20/30/45 days (`hr-policy.ts:1502-1507`). Pause on hold. | `evaluateRequirementSla` `:1534-1575` |
| Ladder | 50% recruiter · 75% recruiter + HR Manager · 100% HR Head · 120% HOD · 150% Director (`:1593-1599`). `resolveDueEscalations` returns every newly crossed level, idempotent through `escalationsSent` (`:1609-1618`). | tests below |
| Cron `GET /api/hr/sla` | Admin SDK. Skips requirements that are not open, so **pending-approval requirements are never escalated** (`route.ts:127`, using `isOpenRequirementStatus`, `hr-policy.ts:432-434`). Writes `hrEscalations` with `notifiedUserIds` (`route.ts:183-193`). Also expires SENT/VIEWED offers (`:203-229`) and sends joining reminders. Guarded by `CRON_SECRET` **only if set** (`:55-58`). Scheduled `0 1 * * *` in `vercel.json:20-21` and `scripts/setup-cloud-scheduler.sh:119`. Whether it is live is **Not verified at runtime** (not called in this audit). | |
| Client copies | `evaluateRequirementEscalations` / `recordEscalationsSent` (`service:2018-2124`) are **never called**. The latter would also be denied, because the rules give `hrEscalations` read access only (`firestore.rules:1186-1188`). Dead code. | grep |

### 7.9 Approval history: where it is stored

| Approval | Per-decision record | Other trail |
|---|---|---|
| Requirement | `hrRequirementApprovals`: `organizationId, requirementId, requirementNumber, stageKey, stageLabel, stageIndex, action, approverId, approverName, forwardedToId/Name, remarks, condition, actedAt, created*/updated*` (`service:1267-1283`). Append-only in the rules (create only, `firestore.rules:1271-1275`). **No submission-round id**: rounds mix (§7.3.4). | `hrActivities` per action, with old and new status (`service:1384-1394`). Mirrored to `userLogs` (`:456-461`). Requirement keeps `approvalRuleId/Name`, stage snapshot, `submittedAt/approvedAt/rejectedAt`. |
| Compensation | None per stage | `hrActivities`. Final `decidedAt`, `decisionRemarks`, `closed*` on withdrawal. |
| Offer | None per stage | `hrActivities`. `approvedBy/Name/At` (last stage only). |
| Settings changes | — | `hrActivities` "Settings updated" with the full patch (`service:301-308`) |

`hrActivities` is append-only and must carry the caller's id (`firestore.rules:1180-1183`), but its text is whatever the client sends.

---

### 7.10 Where each control is enforced

**(1) Settings that exist in the UI** (`settings-approvals.tsx`, saved as paths `approvals`, `compensation.approvalEnabled`, `compensation.approvalStages`, `offers.requireOfferApproval`, `offers.approvalStages`, `:63-69`; plus `settings-hub.tsx` and `settings-masters.tsx`; gated by `Settings › Edit`, `settings-hub.tsx:90`, rules `firestore.rules:1160-1165`):

| Setting | Effective? |
|---|---|
| Requirement, compensation and offer switches (`:336-356`) | Yes (browser service) |
| Rules editor: all conditions, stage type, approver mode, optional flag, order, active, fast track (`:880-1271`) | Yes, except `fastTrack` (badge only) |
| Stage turnaround and default turnaround (`:374-386`, `:716-731`) | **No** |
| Approver actions on/off and remarks per action (`:506-562`) | Yes, requirement approval only |
| `skipSelfApproval` (`:387-393`) | Yes, but filters `requestingManagerId` at every stage, not the raiser |
| Save validation (`:286-313`) | Chains non-empty, people/role lists non-empty, map rows have a primary. It does **not** check that a role has holders (a warning is shown, `:754-763`) or that departments have a head. |
| Tolerance %, below-band approval, CTC bands, senior grades, block above sanctioned strength | Yes (browser service) |
| SLA targets, pause, ladder, escalation switch | Yes (cron) |
| Notification flags | Yes, except `requirementSubmitted` (unused) |

**(2) Enforced only in the browser service** (a direct Firestore SDK write skips them):

- Chain resolution, the rule matrix, `skipSelfApproval`, the mandatory-stage-has-approver check, sequential stage order, final-stage completion patch.
- Action allow-list, required remarks, condition text, delegate target present (`service:1251-1265`).
- The approval switch itself: approval-off is a service branch (`:1057`, `:2966`, `:3512`).
- Compensation: band and tolerance decision, the pre-check, `approvedCtc ≤ proposed` (also in rules), reject remarks.
- `enterCompensation` only while approval is off (`:3104`). Offer `canReleaseOffer` gate (`:3485-3493`). Send only APPROVED (`:3891`). Letter frozen after sending (`:3738`).
- Frozen quantity, designation and grade after approval (`:766-778`). Status preconditions for submit (`:1039`).

**(3) Enforced by `firestore.rules` (repo version)** (no server routes decide approvals):

| Collection | What the rules guarantee | What they do not |
|---|---|---|
| `hrRequirements` (`:1261-1268`) | Create only as DRAFT by `Requirements › Add`, stamped as the creator. While pending, register writers cannot change status (except to CANCELLED) or the approval fields (`:1222-1228`). Decision writes need the caller in `pendingApproverIds`, the record pending, and only approval/SLA fields changed (`:1231-1237`). | Stage order and finality. Who the next approvers are. That an approval record exists. Anything at all once the record is **not** pending. |
| `hrRequirementApprovals` (`:1271-1275`) | `approverId` is the caller and the caller is currently named on the requirement. Append-only. | `action`, `stageIndex` and the other contents |
| `selectionProposals` (`:1384-1394`) | Approvers without Selection rights can only copy a decided approval they last stamped (`:1367-1382`) | Selection `Add/Edit/Withdraw` holders can write **any** status, `approvedCtc` or `compensationApprovalStatus` |
| `compensationApprovals` (`:1400-1414`) | Create by `Selection › Add`, PENDING. Decision only by a named approver, with `approvedCtc ≤ proposedCtc` and key fields kept. Withdrawal only to WITHDRAWN by Selection Add/Edit. | Who is named at creation. Stage order (a named approver may write APPROVED at stage 1). Withdrawal does not check that approval is switched off. |
| `offers` (`:1422-1445`) | Leaving PENDING_APPROVAL only to APPROVED (named approver, or `Offers › Approve` when nobody is named) or to WITHDRAWN. `portalToken` empty at create. | Create directly as `APPROVED`. `pendingApproverIds` rewritten while status stays PENDING_APPROVAL. `offeredCtc` vs the approved CTC. Later stages skipped. |
| `hrSettings` (`:1160-1165`) | `Settings › Edit` only | — |
| All | `hrUser()` (`View Module`) on every write | Organisation, which is not checked (`:1070-1071`) |

---

### 7.11 Concrete bypass and abuse paths

Each needs only an authenticated session and the Firestore web SDK in the browser console. Rule references are to the repo file. Production rules may differ (Not verified at runtime).

| # | Path | Evidence | Severity |
|---|---|---|---|
| B1 | **Skip requirement approval entirely.** Any holder of a register action (`Add`, `Edit`, `Submit`, `Assign Recruiter`, …) updates a DRAFT or REJECTED requirement to `status:'OPEN'` (or `RECRUITER_ASSIGNMENT_PENDING`) with any `pendingApproverIds` or `approvalStages`. `hrRequirementEdit` only restricts records that are *already* pending. | `firestore.rules:1212-1228`, `:1265-1267` | High |
| B2 | **Stage skipping by an approver.** A stage-1 approver writes `RECRUITER_ASSIGNMENT_PENDING` directly, or sets `pendingApproverIds:[self]` and a later `approvalStageIndex`. | `firestore.rules:1231-1237` | High |
| B3 | **Choose your own approvers at submission.** Submit writes status and `pendingApproverIds` from the browser (B1 allows it). The service also trusts client-supplied `roleByUserId`, `departmentHodId` and `requestingManagerId`. | `service:1075-1085`, `:1285-1295`, `:884`, `:914-916` | High (via B1) |
| B4 | **Self-approve compensation.** A `Selection › Add` holder creates the proposal as `status:'APPROVED'`, `compensationApprovalStatus:'NOT_REQUIRED'` with any `approvedCtc`, or updates an existing one the same way. | `firestore.rules:1386`, `:1389` | High |
| B5 | **Name yourself on a compensation approval.** Create a `compensationApprovals` doc with `pendingApproverIds:[self]`, then decide it. A named approver at any stage can also set `APPROVED` and skip later stages. | `firestore.rules:1402-1407` | High |
| B6 | **Withdraw a pending compensation approval while approval is ON**, then use B4. The rule does not check the switch (rule unpublished per the caveat). | `firestore.rules:1410-1413` | Med |
| B7 | **Create an offer already approved.** `Offers › Add` may create with `status:'APPROVED'` and any `offeredCtc`, regardless of `requireOfferApproval` or the CTC gate. | `firestore.rules:1431-1433` | High |
| B8 | **Re-route a pending offer.** Holders of Offers `Add/Edit/Send/Withdraw/Record Response` may change `pendingApproverIds` while status stays PENDING_APPROVAL (`hrOfferStepOk` allows it), to self or to `[]` for an Approve holder. A named first-stage approver may set `APPROVED` and skip later stages. | `firestore.rules:1422-1427`, `:1436-1440` | High |
| B9 | **Change CTC after approval.** Offers `Edit` (and other Offers actions) may change `offeredCtc` on a PENDING/APPROVED offer. The letter text is editable after approval through the normal UI as well. | `firestore.rules:1436`; `service:3714`, `:3738-3785` | Med |
| B10 | **Change approval inputs mid-flight.** While a requirement is pending, register writers may change `departmentHodId`, `requestingManagerId`, `budget`, `requestedQuantity` and `grade`, none of which is frozen. Later stages resolve from the stored HOD (`service:1290`). | `firestore.rules:1226-1227` | Med |
| B11 | **Delegate to a friend or to the requester.** The delegate/forward target is unvalidated. The UI lists every active user. | `service:1260-1265`, `:1338-1348`; `approval-inbox.tsx:516-524` | Med |
| B12 | **Avoid compensation approval through the band.** Raise `bandMax` on the requirement (salary-visibility users), or leave it 0. | §7.4.2 | High (0 case is accidental) |
| B13 | **Self-approval through the requesting-manager field.** The submitter names someone else as requesting manager and then approves the HOD/HR stage themselves. `skipSelfApproval` never looks at the submitter. | `service:993-996`; `requirement-form.tsx:582` | Med |
| B14 | **Switch approvals off.** `Settings › Edit` turns approvals off, and the only trace is an activity entry and `approvalRuleName:'Approvals switched off'`. By design. | `service:289-309`, `:1157-1177` | Low |
| B15 | **Role-based approver sets follow `users.role`.** Whoever can edit a user's role controls who approves (Inferred). No organisation filter. | `service:886-891` | Low (Inferred) |

### 7.12 Bugs and inconsistencies

| # | Issue | Evidence | Impact | Sev |
|---|---|---|---|---|
| G1 | Requirement band 0 or requester-typed band governs compensation approval and the offer gate | `service:689-690`, `:2954-2955`; `hr-policy.ts:1068-1080`; `requirement-form.tsx:427-437`, `:566-567` | Compensation approval silently never fires | High |
| G2 | Blank figure at a later compensation stage resets to proposed | `service:3338`; `selection-panel.tsx:913` | An earlier reduction is lost | Med |
| G3 | Offer CTC uncapped when compensation approval is off (approvedCtc ignored for NOT_REQUIRED) | `hr-policy.ts:2388-2400` | Offer can exceed the CTC HR entered | Med |
| G4 | REJECTED is terminal, so it cannot be edited (Edit button shown) but can be resubmitted as-is | `hr-policy.ts:421-423`; `service:759-763`, `:1039`; `requirement-workspace.tsx:366-374` | Rejections cannot be revised | Med |
| G5 | `skipSelfApproval` filters `requestingManagerId` from every stage, ignores the submitter, and skips stages with no record | `service:993-1008`; `settings-approvals.tsx:387-393` | Self-approval possible. Silent chain shortening. | Med |
| G6 | Replacement increase compares annual CTC with (likely) monthly gross | `requirement-form.tsx:596`; `sync-salary-flow.ts:174-184`; `hr-policy.ts:1303-1305` | Most replacements take the four-stage route (Inferred) | Med |
| G7 | Draft manpower plans count as sanctioned | `service:850` | Shorter "within plan" route without an approved plan | Low |
| G8 | Requirement decision is non-transactional: separate read, approval doc and update | `service:1228`, `:1267`, `:1381`; same in compensation `:3297-3320` | Concurrent approve/reject can end in the wrong state, with an orphan trail entry | Low |
| G9 | Trail picks the first doc per `stageIndex`, mixing rounds; skipped stages show "Pending" | `requirement-workspace.tsx:172-174`, `:859`, `:886-890` | Misleading audit view | Low |
| G10 | Named approvers need `View Module` (rules) and page `View` (shell) | `firestore.rules:1075-1077`; `module-layout-shell.tsx:151-160` | Chains stall on approvers outside HR | Med |
| G11 | A role with no holders can be saved, and every later submission throws | `settings-approvals.tsx:147-155`, `:754-763`; `service:1000-1005` | Requirement submissions blocked | Low |
| G12 | Withdrawn offer keeps `pendingApproverIds`. The proposal stays OFFERED and is hidden from "Ready for an offer". | `service:4152-4157`, `:3573-3576`; `offer-panel.tsx:150-155` | Re-offer needs a delete first | Low |
| G13 | No revise path after compensation rejection | `selection-panel.tsx:117-125`; `service:3041` | Workaround: delete and reselect | Low |
| G14 | Notification flags misused or unused: `requirementSubmitted` unused; send-back under `requirementRejected`; compensation "approved" under `compensationApprovalRequired`; no notice on compensation reject or offer withdraw | `service:1414-1426`, `:3416-3426`, `:3307-3331` | Switching flags behaves unexpectedly | Low |
| G15 | `/hr/tasks` "Sent back to you" counts REJECTED, but send-back produces DRAFT | `my-tasks.tsx:165-166`, `:189` | Wrong counts | Low |
| G16 | Request Clarification has no reply path. The Approve With Condition condition is not tracked. | §7.3.2 | Incomplete actions | Low |
| G17 | `tatHours`, `defaultStageTatHours`, `requireAll`, `dueAt`, `onBehalfOf*`, `fastTrack` are configuration-only or unused | §7.2.1 | Misleading settings | Low |
| G18 | `recordEscalationsSent` (client) would be denied by the rules; it is unused | `service:2107-2123`; `firestore.rules:1186-1188` | Dead code | Low |
| G19 | Delete (soft) of a requirement or offer is allowed while approval is pending, and `actOnRequirement` does not check `isDeleted` | `hr-delete.ts:109-115`, `:136-143`; `service:1228-1246` | Approvals can land on deleted records | Low |

### 7.13 Relevant tests (read, not run)

| File | What it asserts (approval-related) |
|---|---|
| `tests/hr-domain.test.mjs` | Band: 14% over the band requires approval; inside the tolerance does not; below the band never blocks; a missing band does not route. Matrix: the more specific rule wins; same-salary replacement takes the short route; the senior-management replacement goes to the replacement-increase rule; the fallback applies when nothing matches; inactive or stageless rules are ignored; `minPositions` must be met. `resolveStageApprovers` for each assignment type (dedup, role map, department map primary + alternative, HOD fallback, requesting manager). Stage key to requirement status. SLA (§40 example, pause on hold, due soon at 75%, no SLA before approval). Escalation returns every newly crossed level once. `evaluateStageMove`: OFFERED needs compensation cleared; OFFER_ACCEPTED and JOINED cannot be set by hand. `canReleaseOffer`: capped by `approvedCtc`; PENDING/REJECTED blocked; band governs without an approval. |
| `tests/hr-compensation-entry.test.mjs` | Board drops the COMPENSATION_APPROVAL column when approval is off, unless it is occupied. The gate message with approval off asks for the CTC. A CTC HR entered with approval off can release an offer above the band. |
| `tests/hr-in-flight.test.mjs` | `guardInFlight` de-duplicates identical concurrent calls in one tab, which covers double-click approvals (not cross-user races). |
| `tests/hr-delete.test.mjs` | Delete blockers (e.g. a selection with PENDING compensation approval is not deletable). No check on a pending requirement or offer approval. |
| `tests/hr-audit.test.mjs` | `hrActivities` mapping to the central audit trail and pay-field masking |

There are **no tests** for `submitRequirement`, `actOnRequirement`, `actOnCompensationApproval`, `approveOffer`, `skipSelfApproval`, the delegation semantics, or the rules (no rules emulator test found among the HR tests).

### 7.14 Not determined

- The live production Firestore rules for HR, including the three unpublished changes, and therefore whether B1–B9 are exploitable in production.
- Whether users holding the default role names (`HR Head`, `Director HR`, `Finance Head`, `Finance`, `Director`, `MD`, `ED`, `Commercial Head`, `Project Head`, `HR Manager`) exist, and whether production `hrSettings` overrides the default matrix.
- Whether `/api/hr/sla` is scheduled and `CRON_SECRET` is set in production (deliberately not called).
- The unit of `employees.grossSalary` (monthly assumed from the payslip sync).
- Notification delivery channels (`dispatchNotification` internals not audited here).

---

## 8. Integration analysis

HR integrates with six things outside the module:

- **Office Hub**: meetings, reminders and guest emails for interviews (§8A).
- **Google Calendar / Meet**: through Office Hub's OAuth (§8A).
- **SMTP email**: through `src/lib/mail.ts` and Office Hub's mail provider (§8B).
- **Firebase Storage**: resumes and candidate documents (§8B).
- **The employee master**: Firestore `employees`, which greytHR sync also feeds (§8C).
- **greytHR**: one-way read (§8C).

It also uses the shared notifications, audit and company-profile services (§8B).

| Integration | Direction | Trigger | Status | Section |
|---|---|---|---|---|
| Office Hub meeting per interview | HR → Office Hub (one way) | `scheduleInterview` / reschedule / cancel, when Office Hub is enabled for the interview | PARTIALLY IMPLEMENTED, runtime not verified | 8A D |
| Google Meet + Calendar | Office Hub → Google | Meeting creation; uses organiser, then scheduler, then shared office account | NOT VERIFIED (external) | 8A E |
| Candidate and panel emails for interviews | Office Hub provider → SMTP | Meeting create/update/cancel | Built and tested as renderers; delivery seen during development | 8A F, 8B |
| Offer, appointment and document-link emails | HR API routes → SMTP | Send/resend actions; automatic on send and on acceptance | NOT VERIFIED (external); renderers tested | 4B, 8B |
| Resumes and candidate documents | HR API routes ↔ Storage | Upload/download routes | Implemented; Storage closed to browsers | 4B F10a, 10 |
| Employee master (`employees`) | HR → Firestore | `confirmJoining` | PARTIALLY IMPLEMENTED (data protection and duplicate issues) | 8C |
| greytHR | greytHR → SEL Live only | Manual sync pages; optional schedule (off by default) | Read sync implemented; **no write or create** | 8C |
| In-app and push notifications | HR → `userNotifications` → FCM | 19 workflow events, nightly job | PARTIALLY IMPLEMENTED | 11 |
| Central audit trail | HR → `userLogs` | Every logged HR activity | Implemented 2026-12-19 | 10 |
| Company profile / letterhead | HR reads `settings/companyProfile` | Letters, PDFs, emails, candidate portal header | Implemented | 4B |

---

### 8A. Interviews and Office Hub integration

**Scope.** Interview scheduling, panel and seating, the Office Hub meeting raised for each interview, Google Meet / Google Calendar, candidate and panel emails, reminders, the interviewer's own screen (My Interviews), feedback and scorecards, reschedule, cancel and no-show.
**Snapshot.** HEAD `e75c8842`, 2026-12-19. Clean tree.
**Method.** Static reading only: no server, emulator, Google, SMTP or Firestore access. Every claim carries one of these labels:
- **Confirmed (code)**: read directly in the source.
- **Inferred**: follows from the code, but the whole path was not traced or not run.
- **Not verified at runtime**: anything that depends on Google, SMTP, Cloud Scheduler or the published Firestore rules.

#### 8A.1 Architecture in one paragraph

All HR interview logic runs **in the browser**, using the Firestore client SDK. The entry points live in `src/lib/hr-requirement-service.ts`: `scheduleInterview`, `rescheduleInterview`, `cancelInterview` and `submitInterviewFeedback`. All four are wrapped in `guardInFlight` (`:5109-5112`), so a double-click joins the call already running instead of starting a second one.

When an interview is scheduled, HR imports a bridge on demand: `src/lib/hr-interview-meeting.ts`. The bridge calls Office Hub's own client service (`createMeeting`, `updateMeeting`, `cancelMeeting` in `src/lib/office-hub-service.ts`). It never writes meeting documents itself (`hr-interview-meeting.ts:32-36`).

Office Hub then calls two server routes, which use the Firebase Admin SDK:
- `POST /api/office-hub/google/event`: creates or updates the Google Calendar event and its Meet link.
- `POST /api/office-hub/meetings/email-invitations`: sends emails through the nodemailer SMTP adapter.

For a meeting that carries `hrInterviewId`, the email route swaps Office Hub's plain guest email for HR's designed candidate email (`src/lib/hr-interview-email-server.ts`).

The sync is **one-way**: HR → Office Hub. Nothing in Office Hub writes back to `interviews` (**Confirmed**: the only readers of `hrInterviewId` are the meeting page, the permissions helper, the email server and the model; see grep in 8A.10).

```mermaid
flowchart LR
  subgraph Browser["Browser (client SDK)"]
    IP["interview-panel.tsx<br/>/hr/interviews"] --> SVC["hr-requirement-service.ts<br/>schedule/reschedule/cancel"]
    MI["my-interviews.tsx<br/>/hr/interviews/my"] --> FB["submitInterviewFeedback<br/>recomputeInterviewSummary"]
    SVC --> BR["hr-interview-meeting.ts<br/>(bridge, never throws)"]
    BR --> OHS["office-hub-service.ts<br/>createMeeting/updateMeeting/cancelMeeting"]
    OHS --> GC["office-hub-google-client.ts"]
    OHS --> EC["office-hub-email-client.ts"]
  end
  subgraph Server["Next.js API routes (Admin SDK)"]
    GC --> GR["/api/office-hub/google/event"]
    EC --> ER["/api/office-hub/meetings/email-invitations"]
    GR --> GS["office-hub-google-server.ts<br/>Calendar + Meet REST"]
    ER --> OSV["office-hub-server.ts<br/>sendMeetingInvitationEmails / sendMeetingGuestUpdate"]
    OSV --> IES["hr-interview-email-server.ts<br/>designed candidate email"]
    CRON["/api/office-hub/cron (CRON_SECRET)"] --> SW["runOfficeHubSweep<br/>reminders + Meet retry"]
  end
  subgraph Firestore
    I[(interviews)]; F[(interviewFeedback)]; A[(candidateApplications)]; M[(officeHubMeetings)]; P[(officeHubParticipants)]; R[(officeHubReminders)]; N[(userNotifications)]
  end
  SVC --> I & A; FB --> F & I & A; OHS --> M & P & R & N; GS --> M; SW --> R & N
```

#### 8A.2 Data model

**`interviews` document** (`Interview`, `src/lib/hr-requirement.ts:579-633`; written by `hr-requirement-service.ts:2536-2561`):

| Field group | Fields | Notes |
|---|---|---|
| Identity | `interviewNumber` (`HR-INT-…`, `allocateHrNumber(org,'interview')` `:2533`; prefix `hr-policy.ts:53`), `organizationId`, `requirementId/Number`, `applicationId`, `candidateId/Name`, `designation` | Denormalised when the interview is scheduled. |
| Round | `round` (`InterviewRound`), `roundNumber` (= `application.interviewCount + 1` unless given, `:2534`) | |
| When / where | `mode`, `scheduledAt` (`YYYY-MM-DDTHH:mm` local, from datetime-local), `durationMinutes` (default 45), `location`, `locationMapUrl` (http(s) only, `mapUrlOf` `:216-219`), `meetingLink` | `meetingLink` is replaced by the Meet link Office Hub returns (`:2634-2639`). |
| Seating | `candidateAttendance` (`office`/`remote`), `panelAttendance` (map userId → place), `candidateInvite` (`link`/`details`/`none`) | Interviews scheduled before 12-18 have none of these; read via fallbacks (8A.9). |
| Office Hub link | `officeHubMeetingId`, `officeHubError` | Set right after the meeting is raised (`:2634-2639`). |
| Panel | `interviewerIds[]` (users doc ids), `interviewerNames[]`, `expectedFeedbackCount` (= panel size when scheduled) | Fixed once scheduled: no service function edits the panel. |
| Lifecycle | `status`: `SCHEDULED`, `RESCHEDULED`, `FEEDBACK_PENDING`, `COMPLETED`, `CANCELLED`, `NO_SHOW` (`:624`); `rescheduledFromAt`, `rescheduleReason`, `cancellationReason` | `NO_SHOW` is never written by any code (8A.3 card J). |
| Summary | `averageScore`, `panelRecommendation`, `hasDissent`, `completedAt` | Written by `recomputeInterviewSummary` (`:2881-2910`). |

**`interviewFeedback` document** (`InterviewFeedback`, `hr-requirement.ts:635-661`; written at `hr-requirement-service.ts:2837-2858`). Fields: `interviewId`, `applicationId`, `requirementId`, `candidateId`, `interviewerId/Name`, `ratings` (7 criteria, 1–5), `score`, `recommendation`, `strengths`, `concerns`, `comments`, `submitted: true`, `submittedAt`, `revisionOf`, `revisionNumber`, `revisionReason`, `revisionAuthorisedBy`. The collection is append-only (`hr-requirement.ts:78`; rules allow `create` only, `firestore.rules:1349-1355`).

**Settings `hrSettings/{org}.interviews`** (`hr-requirement.ts:1252-1262`; defaults `:1585-1592`; merged and sanitised by `loadHrSettings` → `interviewOfficeHubOverDefaults`, `hr-requirement-service.ts:197-246`):

| Key | Default | Used by |
|---|---|---|
| `officeHub.enabled` | `true` | Schedule form switch; service `input.addToOfficeHub ?? enabled` (`:2604`) |
| `officeHub.createMeetLink` | `true` | `onlinePlatform = 'Google Meet'` only when no link is typed (`hr-interview-meeting.ts:301`) |
| `officeHub.inviteCandidate` | `true` | `defaultCandidateInvite` (`hr-policy.ts:296-314`) |
| `officeHub.candidateLinkDefault` | `'auto'` (also `ask`/`always`/`never`) | Same |
| `officeHub.defaultCandidateAttendance` / `defaultPanelAttendance` | `'office'` / `'office'` | Hybrid ("Both") seating |
| `officeHub.candidateEmailTitle` | `Interview for {designation} — {round}` | `guestTitle` (`interviewGuestTitle`, `hr-interview-meeting.ts:145-164`) |
| `officeHub.emailInvitations` | `true` | Meeting `emailInvitations`, which drives Google `sendUpdates` and Office Hub participant emails |
| `officeHub.joinAccess` | `'invited'` | Meet access type: `RESTRICTED`, or `OPEN` when set to open (`office-hub-google.ts:309-313`) |
| `officeHub.reminderOffsets` | `[1440, 60]` min | Meeting `reminderOffsets` (`hr-interview-meeting.ts:331`) |
| `officeHub.meetingType` | `'Interview'` | Meeting `meetingType` |
| `officeHub.defaultVenue` / `venueMapUrl` | Hard-coded head-office address + `maps.app.goo.gl` link (`hr-requirement.ts:1159-1160`) | Pre-fills the schedule form |
| `email.*` | `DEFAULT_INTERVIEW_EMAIL_SETTINGS` (`hr-interview-email.ts:47-74`) | Designed candidate email |
| `rounds` | HR, Technical, Project Head, Final | **Not read by the schedule form** (8A.3 card L) |
| `allowAuthorFeedbackRevision` | `false` | Feedback revision guard |
| `requireCommentsOnRejection` | `true` | Feedback validation (client + service) |
| `feedbackReminderHours` | `24` | **Nothing reads it** (card K) |

**Office Hub meeting fields that HR adds** (`office-hub-model.ts:415-436`; written by `createMeeting`, `office-hub-service.ts:1030-1036`):
- `externalGuests[]` (`{name,email,withLink?}`)
- `guestTitle`
- `remoteParticipantIds`
- `emailInvitations`, `joinAccess`
- `hrInterviewId`, `hrInterviewRef`
- `tags: ['HR Interview']`
- `guestInvitationsSentTo[]`, written by the server.

#### 8A.3 Feature cards

##### A. Interview Scheduling
| Field | Detail |
|---|---|
| Purpose | Book one interview round for one candidate application, with panel, time, mode and venue or link. |
| Existing functionality | "Schedule interview" dialog (`ScheduleDialog`, `interview-panel.tsx:468-1180`), in four steps: 01 Candidate, 02 When & where, 03 Panel, 04 Candidate invitation. A side card "Interview at a glance" and a live footer show what is still missing (`blocker`, `:638-652`) or a read-back summary (`:603-627`). |
| Inputs | Candidate application, round, mode (At office / Remote / Both, from `INTERVIEW_MODE_CHOICES`, `hr-policy.ts:219-223`), duration (15–120 min), date & time (`datetime-local`), venue + map link (when the mode has a venue), meeting link (when the mode has video; optional when Office Hub will create a Meet), "Add to Office Hub" switch, panel (multi-select), candidate seat and per-person panel seats (Both only), candidate email choice. |
| Eligible candidates | Applications at stage `SCREENING`, `SHORTLISTED`, `INTERVIEW_1`, `INTERVIEW_2` or `FINAL_INTERVIEW`, filtered to the requirement when the dialog is embedded (`:520-529`). **Confirmed:** client-side filter only; the service does not re-check the stage. |
| Validations (client) | Candidate, date/time and ≥1 interviewer are required (`:638-652`). Venue, map link and meeting link are required when HR field control says so (`fields.missing`, `:629-635`). The email question must be answered when the default is "ask" (`inviteUnanswered`). The map link must be http(s) (`mapUrlBad`, `:715`). |
| Validations (service) | ≥1 interviewer and a non-empty `scheduledAt` (`hr-requirement-service.ts:2517-2518`). The application must exist. The requirement must be in a recruiting status (`isRecruitingStatus`, `:2524-2527`). There is **no** check for a past date, a time clash or panel availability, and no check that `round` or `mode` is valid. |
| "Both" collapse | A "Both" interview where everyone ends up in one place is saved as At office or Remote (`effectiveMode`, `interview-panel.tsx:562`; `interviewModeForAttendance`, `hr-policy.ts:259-267`). |
| Page route | `/hr/interviews` (`src/app/(protected)/hr/interviews/page.tsx`). Also embedded in the requirement workspace's Interviews tab (`requirement-workspace.tsx:779`). |
| Source files | `src/components/hr/interview-panel.tsx`, `src/lib/hr-requirement-service.ts:2491-2674`, `src/lib/hr-policy.ts:188-345`, `src/lib/hr-fields/interview.ts:13-70` (field control: `applicationId`, `scheduledAt` and `interviewerIds` are locked). |
| Backend implementation | Client SDK, in this order:<br>1. `addDoc(interviews)`.<br>2. `updateDoc(candidateApplications)`: stage, `interviewCount`, `stagesReached`.<br>3. `hrActivities` log.<br>4. Office Hub bridge (card D).<br>5. Link fields written back.<br>6. HR in-app notification **only when no Office Hub meeting was raised** (`:2643-2671`).<br>7. `refreshRequirementCounters`.<br>Not transactional: a failure after step 1 leaves a partial record (**Inferred**). |
| Pipeline effect | The application stage becomes `FINAL_INTERVIEW` for Final or Director round. Otherwise `INTERVIEW_2` when `roundNumber ≥ 2`, else `INTERVIEW_1` (`:2563-2578`). |
| Collections | `interviews`, `candidateApplications`, `candidates` (read: email), `hrActivities`, `hrCounters`, `hrSettings`, `userNotifications`. Office Hub collections are listed in card D. |
| Roles & permissions | UI: `HR & Recruitment` › `View Module`. Page: `HR & Recruitment.Interviews` › `View`. Button: `HR & Recruitment.Interviews` › `Schedule` (`interview-panel.tsx:333,351,382`). Rules: create needs `hrUser()` + `hrHolds('Interviews',['Schedule'])`, `createdBy == me`, `interviewerIds` is a list, `status == 'SCHEDULED'` (`firestore.rules:1333-1334`). The number counter is also gated by `Interviews › Schedule` (`firestore.rules:1151`). |
| Status | **FULLY IMPLEMENTED**. Runtime NOT VERIFIED. |
| Limitations | No past-date, conflict or availability check (Office Hub has `/api/office-hub/meetings/availability`, which HR does not use). Round list ignores Settings › "Interview rounds in use". `reset()` keeps mode, round, venue and link from the last booking (`:667-674`). Default venue is a hard-coded address (`hr-requirement.ts:1159`), not the Company Profile. |
| Dependencies | HR settings; `users` directory (panel picker); Office Hub (optional); field control (`hr-field-control.ts`). |

##### B. Interview Panel Management (assignment + seating)
| Field | Detail |
|---|---|
| Purpose | Choose interviewers and say, per person, whether they sit at the venue or join remotely. |
| Existing functionality | `HrPeoplePicker` over **all `users`** (`interview-panel.tsx:957`; `use-hr-config.ts:106`). On "Both", each picked person gets an At office / Remote toggle (`AttendanceToggle`, `:1236-1270`; list `:960-1000`), and the candidate gets one too (`:813-822`). Unset answers take the settings defaults. `resolveInterviewSeating` (`hr-interview-meeting.ts:71-110`) settles everything again on save. For non-hybrid modes the mode decides everyone's seat, so a stray answer is ignored. |
| Table display | The Panel column shows names with a video icon for remote members on hybrid interviews (`interview-panel.tsx:183-211`). |
| Page route | `/hr/interviews` (schedule dialog). |
| Source files | `interview-panel.tsx`, `hr-interview-meeting.ts:51-138`, `hr-policy.ts:225-314`. |
| Backend implementation | `panelAttendance` is stored on the interview. Office Hub receives `participantJoinModes` (`interviewJoinModes`, `hr-interview-meeting.ts:127-138`: `remote` or `in-person`), saved on participant rows and in `remoteParticipantIds` (`office-hub-service.ts:977-978, 1034`). |
| Collections | `interviews`, `officeHubParticipants`, `officeHubMeetings`. |
| Roles & permissions | Same as scheduling. Panel members need **no** HR permission to be picked. |
| Status | **PARTIALLY IMPLEMENTED** |
| Limitations | (1) The panel cannot be changed after scheduling: there is no update function, and `expectedFeedbackCount` is frozen. (2) Reschedule cannot change seats. (3) The picker offers users who lack `HR & Recruitment › View Module`. Such users cannot open My Interviews, and the rules refuse their feedback (`firestore.rules:1349-1354`), so the interview can never reach `COMPLETED` (**Inferred**). (4) No interviewer availability or clash check. (5) The HR scheduler is silently added as a *Required* participant (the organizer) of the Office Hub meeting (`office-hub-rules.ts:504-506`), so they also get invitations and reminders. |
| Dependencies | `users` collection; Office Hub participants. |

##### C. Interview Feedback & Evaluation (scorecard)
| Field | Detail |
|---|---|
| Purpose | Each panel member records ratings and a recommendation. HR gets a panel summary with a dissent flag. |
| Criteria | Seven criteria, each rated 1–5: Technical knowledge, Relevant experience, Problem solving, Communication, Leadership, Role suitability, Culture/behaviour (`INTERVIEW_RATING_CRITERIA`, `hr-policy.ts:1761-1781`). Each can be hidden by field control. A hidden criterion is simply not rated (`hr-fields/interview.ts:94-103`). |
| Score | Mean of the criteria actually rated, out of 5 (`interviewFeedbackScore`, `hr-policy.ts:1798-1804`). |
| Recommendation | One of Strong Hire, Hire, Hold, Not Recommended. Panel weights are +2, +1, 0, −2. A net weight above 0 gives "Recommended", below 0 "Not Recommended", exactly 0 "Hold", and no submissions "Awaiting feedback". `hasDissent` is true whenever anyone said Not Recommended (`summarizePanelFeedback`, `hr-policy.ts:1825-1875`). |
| Who can submit | Service: a panel member, or any holder of `Revise Feedback` (`hr-requirement-service.ts:2789-2791`). Rules: `hrUser()` and `interviewerId == me` and `submitted == true`, and either the caller is on the panel or holds `My Interviews › Revise Feedback` (`firestore.rules:1351-1354`). |
| Validation | A recommendation is required. Comments are required for Not Recommended while `requireCommentsOnRejection` is on (service `:2793-2799`; UI `my-interviews.tsx:334-337`). Field-control "required" flags are checked in the browser only (`my-interviews.tsx:353-368`). |
| Append-only revisions | A second submission without `revisionOf` is refused. A revision is allowed for the author when `allowAuthorFeedbackRevision` is on, or for a `Revise Feedback` holder, and needs a stated reason (`canReviseFeedback`, `hr-policy.ts:1885-1900`; service `:2810-2834`). Superseded entries are dropped before the summary is computed (`:2890-2892`). |
| Completeness | `pendingCount = expectedFeedbackCount − effective submissions`. The interview status becomes `COMPLETED` when that reaches 0, else `FEEDBACK_PENDING` (`:2898-2904`). |
| Effect on pipeline | No stage change. The application gets `latestInterviewScore` and `panelRecommendation` (`:2906-2909`), which the selection proposal copies (`:3019-3020`). The selection panel warns on "Not Recommended" (`selection-panel.tsx:570`). |
| HR visibility | Scores and panel view only. HR has no screen showing an interviewer's written strengths, concerns or comments (`candidate-detail.tsx:55, 658`). `Interviews › View Feedback` is defined but never checked (grep). |
| Page route | `/hr/interviews/my` (FeedbackDialog `my-interviews.tsx:292-…`). |
| Collections | `interviewFeedback` (create only), `interviews` (summary fields), `candidateApplications` (score fields), `hrActivities`. |
| Roles & permissions | `HR & Recruitment` › `View Module`. `HR & Recruitment.My Interviews` › `Revise Feedback` is checked. `My Interviews` › `View` and `Submit Feedback` are defined (`permissions.ts:369`) but not checked by UI or rules. |
| Status | **FULLY IMPLEMENTED** for capture and summary. HR review of written feedback is NOT IMPLEMENTED (by design). |
| Limitations | Feedback is accepted for an interview in **any status and at any time**: there is no status or time guard in service or UI. The first submission flips `SCHEDULED → FEEDBACK_PENDING`, which removes Join, Reschedule and Cancel from both lists (`interview-panel.tsx:273`; `my-interviews.tsx:114, 181`). A non-panel `Revise Feedback` holder can create a first-time entry that counts toward completeness (`:2789`). `latestInterviewScore` is overwritten by whichever interview recomputed last, not necessarily the latest round. |
| Dependencies | `hr-policy.ts` scoring; field control `INTERVIEW_FEEDBACK_FORM`. |

##### D. Office Hub Integration (meeting per interview)
| Field | Detail |
|---|---|
| Purpose | Make each interview an Office Hub meeting. The panel gets an invitation, reminders and a calendar entry. The candidate is an outside guest. |
| When | Inside `scheduleInterview`, after the interview and application writes, when `input.addToOfficeHub ?? settings.interviews.officeHub.enabled` (`hr-requirement-service.ts:2604`). The form forces `addToOfficeHub = enabled && switch` (`interview-panel.tsx:566`). |
| Fields sent | `createInterviewMeeting` (`hr-interview-meeting.ts:265-361`) sends:<br>• title `Interview: <candidate> — <round>`<br>• `meetingType = settings.meetingType` (default `Interview`)<br>• description: candidate, position, requirement, round, panel with seats, candidate email choice, interview number (`interviewMeetingDescription`, `:167-194`)<br>• priority Medium, status Scheduled<br>• date/start/end from `interviewMeetingSlot` (`hr-policy.ts:334-344`; end clamped to 23:59)<br>• browser time zone, else `Asia/Kolkata`<br>• `mode`: Offline, Online or Hybrid (`interviewMeetingMode`)<br>• `onlinePlatform`: `null` when offline; `'Other'` when a link is typed, there is no video, or Meet creation is off; else `'Google Meet'`<br>• `meetingUrl` = the typed link<br>• `location` + `mapUrl` when the mode has a venue<br>• organizer = the scheduler; participants `selection.userIds` = panel<br>• `reminderOffsets`, `tags:['HR Interview']`, `emailInvitations`<br>• `joinAccess` (null when offline)<br>• `externalGuests` = the candidate, unless choice `none` or no email (`interviewCandidateGuests`, `:116-124`)<br>• `guestTitle`, `participantJoinModes`, `hrInterviewId`, `hrInterviewRef` |
| What Office Hub does | `createMeeting` (`office-hub-service.ts:959-1110`), in order:<br>1. Batch-writes the meeting, participant rows and agenda.<br>2. `syncGoogleConference` (card E).<br>3. When Scheduled: `scheduleMeetingReminders` + in-app `MEETING_INVITATION` to participants (`sendInvitations`, `:1769-1781`).<br>4. When `emailInvitations` is on or there are guests: calls the email route (`:1088`). |
| Result back to HR | `meetingId` and `meetingLink` (`googleMeetUrl`, else `meetingUrl`, else the typed link), plus warnings (`hr-interview-meeting.ts:349-357`). Stored as `officeHubMeetingId`, `officeHubError`, `meetingLink` (`hr-requirement-service.ts:2634-2639`). A failure is a warning in the toast. The interview stays scheduled (`:2598-2602`). |
| Panel view | The Office Hub meeting page shows "You join remotely" + Join, or "You're at the venue: …" + Open map, for hybrid meetings (`src/app/(protected)/office-hub/meetings/[meetingId]/page.tsx:444-495`). It also shows an "HR interview" field linking to `/hr/interviews` and a Guests list with a "Gets the link" / "Venue details only" badge (`:618-645`). Calendar drawer and dashboard show the same via `viewerJoinMode` (`calendar-drawer.tsx:135`; `office-hub/page.tsx:433`). HR screens link to `/office-hub/meetings/<id>` only for users with `Office Hub` › `View Module`, or `Office Hub.Meetings` › `View` / `View All` (`interview-panel.tsx:126`; `my-interviews.tsx:78`). |
| Page route | `/hr/interviews`, `/office-hub/meetings/[meetingId]`. |
| Source files | `hr-interview-meeting.ts`, `office-hub-service.ts`, `office-hub-rules.ts`, `office-hub-guests.ts`, `office-hub-permissions.ts:689-697`, `office-hub-model.ts`, `office-hub-integrations.ts` (provider registry, `EmailMessage`). |
| Backend implementation | Browser client SDK for meeting, participant and reminder writes. Admin-SDK routes for Google and email. Authority over a meeting with `hrInterviewId` comes from `managesHrInterviewMeeting`: any of `HR & Recruitment.Interviews` › `Schedule`/`Reschedule`/`Cancel` (`office-hub-permissions.ts:694-697`). It is mirrored in the rules by `ohHrInterviewMeeting` (`firestore.rules:2005-2008`, used for read `:2072-2073`, create `:2079-2081`, update `:2012`) and `ohReminderWriter` (`:2372-2374`). |
| Collections | `officeHubMeetings`, `officeHubParticipants`, `officeHubAgenda`, `officeHubReminders`, `userNotifications`, `userLogs` (Office Hub audit), plus `users` (read for panel people, `hr-interview-meeting.ts:213-245`). |
| Roles & permissions | Scheduler needs `HR & Recruitment.Interviews` › `Schedule`. No Office Hub grant is needed **if the 12-17 rules are published**. Otherwise `Office Hub.Meetings` › `Create` is needed; the bridge says so in its error text (`hr-interview-meeting.ts:250-251`). |
| Status | **PARTIALLY IMPLEMENTED**. Runtime NOT VERIFIED. |
| Limitations | One-way sync: a meeting moved or cancelled in Office Hub leaves the interview unchanged. There is no "retry Office Hub meeting" action; the HR list shows only a "No Office Hub meeting" label with the error as tooltip (`interview-panel.tsx:300-304`). `createMeeting` is called with `settings: null` (`hr-interview-meeting.ts:346`), so organisation Office Hub settings (default reminders, MoM requirement, notification settings) are replaced by shipped defaults (`office-hub-rules.ts:95-99`). Meeting type `Interview` is not in `DEFAULT_MEETING_TYPES` (`office-hub-model.ts:214-228`). The rules supporting HR-only schedulers date from commit `efbc9228` (2026-12-17). Production publication is unknown, and the repo `firestore.rules` is partial relative to production (project memory). |
| Dependencies | Office Hub module, Firestore rules state, Google Meet (card E), SMTP (card F), Cloud Scheduler (card G). |

##### E. Google Meet link and Google Calendar event
| Field | Detail |
|---|---|
| Purpose | Create a Meet link and Calendar event for online or hybrid interviews when no link is typed. |
| Existing functionality | `syncGoogleConference` (`office-hub-service.ts:1708-1750`) asks the pure `googleSyncPlan` (`office-hub-google.ts:370-451`). Offline, Draft, Completed and non-Meet platforms (`'Other'`) produce no event, so typed-link and phone interviews never get a Google event. Otherwise the client calls `POST /api/office-hub/google/event` (`office-hub-google-client.ts:139-168`). |
| Whose account | `resolveGoogleActingUser` (`office-hub-google-server.ts:501-520`) tries, in order:<br>1. The existing event owner.<br>2. The organizer (the HR scheduler).<br>3. `scheduledById` (the same person for HR).<br>4. The **shared office account** (Office Hub › Settings › Google Meet).<br>If none is available, the route returns 409 `needsConnect` with `explainNoGoogleAccount` text (`event/route.ts:129-136`), which becomes a scheduler warning. |
| Fallback when no Google | The meeting is saved without a link. HR stores `meetingLink = ''`, and the bridge warns "candidate was emailed without a link" (`hr-interview-meeting.ts:354-356`). The link can later be made from the Office Hub meeting page. The no-account path does **not** set `googleSyncState:'failed'` (that is only written inside `syncMeetingToGoogle`'s failure branches), so the cron retry, which selects `googleSyncState == 'failed'` (`office-hub-google-server.ts:1564-1590`), will not retry it (**Inferred**). |
| Attendees | All participant rows (panel + organizer) and every guest with `withLink !== false` (`office-hub-google-server.ts:1331-1347`). A "details-only" candidate is kept off the event, because Google's invitation would carry the link. |
| Calendar invites | Sent by **Google** with `sendUpdates = 'all'` when the meeting's `emailInvitations === true`, `'none'` when it is false (`meetingSendUpdates`, `office-hub-google.ts:293-300`). HR's "Email the panel" switch therefore also decides whether Google emails a linked candidate. Offline and typed-link interviews get no Google invite. Office Hub's own emails attach **no .ics**: the SMTP adapter forwards to/subject/html/text/cc/replyTo/inline images only (`office-hub-server.ts:117-140`), although `EmailMessage.icsBody` exists (`office-hub-integrations.ts:119-121`). |
| Access | `joinAccess` maps to the Meet space `accessType` (`RESTRICTED` / `OPEN`, `office-hub-google.ts:309-313`; set via `syncMeetAccess`, `office-hub-google-server.ts:1060-1120`). |
| Page route | n/a (server route `/api/office-hub/google/event`). |
| Source files | `office-hub-google-client.ts`, `office-hub-google.ts`, `office-hub-google-server.ts`, `src/app/api/office-hub/google/{event,authorize,callback,status,shared-account}/route.ts`. |
| Backend implementation | Admin SDK + Google Calendar REST with `conferenceDataVersion=1` (`office-hub-google-server.ts:827-866`). OAuth tokens are held server-side in `officeHubGoogleConnections`. Route authorisation re-runs `canEditMeeting` or `managesHrInterviewMeeting` (`event/route.ts:97-124`). |
| Collections | `officeHubMeetings` (`googleEventId`, `googleMeetUrl`, `googleSyncState`…), `officeHubGoogleConnections`. |
| Roles & permissions | Organizer, or `Office Hub.Meetings` edit capability, or the HR interview managers above. |
| Status | **FULLY IMPLEMENTED** in code. Runtime NOT VERIFIED: Meet creation, Calendar delivery and RESTRICTED access for the candidate cannot be checked locally. |
| Limitations | The event shown to a linked candidate uses the panel's internal **title** (`summary: meeting.title`, `office-hub-google.ts:569`) and internal **description**: panel names and seats, "Candidate email: …", the HR interview number, then "Agenda, minutes and attendance: `<app>/office-hub/meetings/<id>`" and "Respond in Office Hub…" (`googleEventDescription`, `office-hub-google.ts:688-696`). It also carries a `source` link "Open in Office Hub" (`:625-626`; URL built at `office-hub-google-server.ts:1349-1353`). This contradicts the dialog's own note "Candidate-facing invitations must not expose internal Office Hub links" (`interview-panel.tsx:1103-1104`). |
| Dependencies | Google OAuth env vars, a connected scheduler account or a shared account, Google Meet enabled in Office Hub settings (`googleMeetSettings`). |

##### F. Candidate interview emails (designed) and guest emails
| Field | Detail |
|---|---|
| Purpose | Tell the candidate about the interview, a reschedule or a cancellation, in HR's branded design. |
| Choices | Per interview (`CandidateInviteChoice`, `hr-policy.ts:234-246`):<br>• **With the link** (`link`)<br>• **Without the link** (`details`: date, time, venue)<br>• **Don't email** (`none`)<br>Defaults come from `defaultCandidateInvite` (`hr-policy.ts:296-314`):<br>• `inviteCandidate` off → `none`<br>• no video → `details`<br>• `auto` → `link` if the candidate is remote, else `details`<br>• `always` → `link`; `never` → `details`<br>• `ask` → no default; the scheduler must pick (form blocks on it, `interview-panel.tsx:578-581, 646-647`)<br>If the field is hidden, `ask` resolves to `none` (`hr-interview-meeting.ts:98-106`). A `link` pick without video becomes `details` (`:107`). Office Hub off → `none` (`interview-panel.tsx:582`). |
| Who sends what | See the 8A.4 matrix. The designed email goes from Office Hub's server for any meeting with `hrInterviewId` when HR's `email.enabled` is on (`interviewEmailRenderer`, `office-hub-server.ts:397-406`). A linked candidate gets it **in addition to** Google's calendar invite, by design (`office-hub-server.ts:285-292`). With the designed email off, Office Hub sends its plain guest email (`renderGuestEmail`, `office-hub-guests.ts:136-205`) only when Google does not (`officeHubEmailsGuest`, `:50-55`). |
| Design | `renderInterviewEmail` (`hr-interview-email.ts:211-…`):<br>• company header, dark headline band, optional header picture<br>• badge INTERVIEW SCHEDULED / RESCHEDULED / CANCELLED<br>• calendar-style date block, details table<br>• Google Meet button (only when this candidate gets the link)<br>• venue + "Open in Google Maps"<br>• remote or office tips, signature, footer<br>Subjects are prefixed "Rescheduled:" or "Cancelled:". A cancellation shows "Reason: …" (`:299`). All HR text is HTML-escaped. Settings are sanitised: header image http(s) only, valid reply-to (`sanitizeInterviewEmailSettings`, `:79-98`). Logo and header are attached as `cid:` inline images (`email-inline-images.ts`; `hr-interview-email-server.ts:62-76`). |
| Venue / link logic | Link only if the meeting is not Offline **and** the guest gets the link. The venue is hidden for a remote candidate who has the link (`hr-interview-email-server.ts:78-84`). Date, time and place come from the **meeting**, so a reschedule shows the new time. |
| Settings UI | HR Settings › Interviews › Candidate's interview email (`settings-interview-email.tsx:104-260`): every text, the tip lists, show panel, header image, reply-to, and a live preview (Remote / At office / Rescheduled / Cancelled) in a `sandbox=""` iframe (`:255`). |
| Page route | `/hr/settings` (Interviews tab, `settings-hub.tsx:628-701`). |
| Source files | `hr-interview-email.ts`, `hr-interview-email-server.ts`, `email-inline-images.ts`, `office-hub-server.ts:250-475`, `office-hub-guests.ts`, `src/app/api/office-hub/meetings/email-invitations/route.ts`. |
| Backend implementation | Admin SDK + nodemailer (`ensureEmailProvider`, `office-hub-server.ts:105-145`; needs `SMTP_HOST`, `EMAIL_SERVER_HOST` or `GMAIL_USER`). Idempotent per guest through `guestInvitationsSentTo` (`:376-381`). The update path (`sendMeetingGuestUpdate`, `:445-475`) emails only guests already emailed. |
| Collections | `officeHubMeetings` (`externalGuests`, `guestInvitationsSentTo`), `interviews`, `hrSettings` (server reads `hrSettings/{interview.organizationId‖'default'}`), company profile. |
| Roles & permissions | Settings edit: `HR & Recruitment.Settings` › `Edit` (`settings-hub.tsx:90`; rules `firestore.rules:1160-1165`). The email route is authorised by `canEditMeeting` or `managesHrInterviewMeeting` (`email-invitations/route.ts:51-55`). |
| Status | **FULLY IMPLEMENTED** in code. Real delivery NOT VERIFIED. |
| Limitations | The candidate email address is read once, at scheduling (`hr-requirement-service.ts:2605-2606`). A later change to the candidate record is not propagated. The cancellation reason HR types is sent to the candidate verbatim. The plain guest email also shows the reschedule reason (`office-hub-guests.ts:190-192`). The remote tip "Confirm your availability using the calendar invitation" is shown even when there is no calendar invite (typed link). The candidate gets no reminder emails (reminders are participant-only). |
| Dependencies | SMTP env, the company profile, the public base URL for the logo (`publicEmailBase`). |

##### G. Interview reminders (panel)
| Field | Detail |
|---|---|
| Purpose | Remind the panel before the interview. |
| Existing functionality | HR passes `reminderOffsets` (default `[1440, 60]`; presets 15 min–2 days, `settings-interview-office-hub.tsx:13-21, 171-189`). `scheduleMeetingReminders` writes one `officeHubReminders` row per participant per offset, with deterministic ids, so a reschedule moves them (`office-hub-service.ts:3418-3452`). Users who switched reminders off get no row. The meeting's offsets win over personal defaults (`office-hub-reminders.ts:87-97`). |
| Execution | `GET /api/office-hub/cron` (requires `CRON_SECRET`) → `runOfficeHubSweep` → `deliverReminders` (`office-hub-server.ts:491-640`). This sends in-app notifications (`dispatchNotificationServer`) and an email when the user's preferences allow. The intended schedule is an external job every 30 min (`docs/office-hub.md:311-326`). No scheduler config is in the repo. |
| Reschedule / cancel | `updateMeeting` cancels and rewrites reminder rows when timing changes (`office-hub-service.ts:1481-1484`). `cancelMeeting` cancels them (`:1906-1908`). |
| Page route | n/a. Settings at `/hr/settings` › Interviews. |
| Source files | `settings-interview-office-hub.tsx`, `office-hub-service.ts`, `office-hub-reminders.ts`, `office-hub-server.ts`, `src/app/api/office-hub/cron/route.ts`. |
| Collections | `officeHubReminders`, `userNotifications`. |
| Roles & permissions | Rows are written by HR interview managers (`ohReminderWriter`, `firestore.rules:2372-2385`). |
| Status | **PARTIALLY IMPLEMENTED**. Delivery NOT VERIFIED. |
| Limitations | Only when an Office Hub meeting exists. The candidate gets no reminders. Clearing every offset in HR does **not** switch reminders off: `createMeeting` replaces `[]` with the Office Hub default `[15]` (`office-hub-service.ts:1018`). Delivery depends on a Cloud Scheduler job that cannot be seen from the repo. |
| Dependencies | Office Hub cron + `CRON_SECRET`, SMTP for emailed reminders. |

##### H. My Interviews (interviewer workspace)
| Field | Detail |
|---|---|
| Purpose | An interviewer's own panels, with a restricted candidate view and the feedback form. |
| Existing functionality | Lists interviews where `interviewerIds` includes me and status is not `CANCELLED` (`my-interviews.tsx:85-91`), split into "Awaiting your feedback" and "Completed". Each card shows:<br>• the interviewer's own seat: "You join remotely" (with or without link), "At office — venue" + Map, or "By phone" (`:116-176`)<br>• Join (when the interview is live and has a link)<br>• Office Hub link (if permitted)<br>• Give / View feedback<br>• restricted candidate facts: experience, current company, qualification, mode, skills, resume (`:214-247`) |
| Page route | `/hr/interviews/my` (`src/app/(protected)/hr/interviews/my/page.tsx`). Always visible in the HR sidebar to anyone with module access (`module-layout-shell.tsx:108`). |
| Source files | `src/components/hr/my-interviews.tsx`, `use-hr-config.ts`. |
| Backend implementation | `onSnapshot` over the **whole organisation's** `interviews`, `interviewFeedback` and `candidates` (`my-interviews.tsx:80-82`; `useHrCollection`, `use-hr-config.ts:224-236`), filtered in the browser. |
| Collections | `interviews`, `interviewFeedback`, `candidates`. |
| Roles & permissions | `HR & Recruitment` › `View Module`. `My Interviews` › `Revise Feedback` for revisions. |
| Status | **FULLY IMPLEMENTED** |
| Limitations | The "restricted view" is visual only. The browser receives every candidate (including CTC fields, `hr-requirement.ts:459-460`) and every panellist's feedback (8A.8 S1). Join disappears as soon as any panellist submits feedback (status leaves `SCHEDULED`/`RESCHEDULED`, `:114, 181`). The work dashboard card "Interviews on your panel" links to `/hr/interviews`, which needs `Interviews › View`, instead of `/hr/interviews/my` (`work-dashboard-sources.ts:773-790`). |
| Dependencies | HR module access; field control (feedback form). |

##### I. Reschedule and cancellation propagation
| Field | Detail |
|---|---|
| Purpose | Move or cancel an interview and keep Office Hub, the panel and the candidate in step. |
| Existing functionality | `ReasonDialog` (`interview-panel.tsx:1275-…`) with locked fields "New date & time" + "Reason" (reschedule) or "Reason" (cancel) (`hr-fields/interview.ts:72-87`). Both actions are offered only on `SCHEDULED`/`RESCHEDULED` rows (`:273-321`). |
| Reschedule | `rescheduleInterview` (`hr-requirement-service.ts:2676-2724`): requires a time and a reason. Writes `scheduledAt`, `rescheduledFromAt`, `rescheduleReason`, `status: 'RESCHEDULED'`, plus an activity log. If `officeHubMeetingId` is set, `rescheduleInterviewMeeting` (`hr-interview-meeting.ts:364-392`) calls `updateMeeting` with date/start/end only. That moves the reminders, sends in-app `MEETING_RESCHEDULED` to participants and patches the Google event (Google emails per `sendUpdates`). It then calls `requestMeetingGuestUpdate(…,'changed')`, which sends the designed "Rescheduled" email. Finally `officeHubError` and a fresh `meetingLink` are written back. |
| Cancel | `cancelInterview` (`:2726-2758`): requires a reason. Writes `status: 'CANCELLED'`, `cancellationReason`, plus a log. `cancelInterviewMeeting` (`hr-interview-meeting.ts:395-415`) emails the guests **first** (the "Cancelled" email), then `cancelMeeting`. That marks the meeting Cancelled, deletes the Google event (Google sends the cancellation), cancels reminders and notifies participants in-app (`office-hub-service.ts:1839-1926`). |
| Page route | `/hr/interviews`. |
| Collections | `interviews`, `hrActivities`, `officeHubMeetings`, `officeHubReminders`, `userNotifications`. |
| Roles & permissions | UI: `HR & Recruitment.Interviews` › `Reschedule` / `Cancel`. Rules let any of Schedule, Reschedule or Cancel update the interview (`firestore.rules:1335-1338`). |
| Status | **PARTIALLY IMPLEMENTED** |
| Limitations | Without an Office Hub meeting (switched off, failed, or scheduled before the integration), reschedule and cancel notify **nobody**: there is no `notifyHr` call on these paths. Only the time can be changed; duration, panel, mode, venue and link stay. A failed Office Hub cancel is a toast warning only: `officeHubError` is not written (`:2751-2756`), so the meeting can stay live on calendars without trace. Cancel does not revert the application stage or `interviewCount`, so the next booking becomes round n+1 and may move a `FINAL_INTERVIEW` application back to `INTERVIEW_2` (`:2534, 2563-2569`). |
| Dependencies | Office Hub, Google, SMTP. |

##### J. Attendance / no-show
| Field | Detail |
|---|---|
| Purpose | Record whether the candidate (or panel) attended the interview. |
| Existing functionality | The `NO_SHOW` interview status exists in the type (`hr-requirement.ts:624`) and in list filters ("Cancelled / no show", `interview-panel.tsx:151-152, 371`; `my-tasks.tsx:86`), but **no function writes it**. "Attendance" in `hr-interview-attendance.test.mjs` and `InterviewAttendance` means **seating** (office/remote), not presence. The only no-show recording is for *joining* (`recordJoiningOutcome` → application `NO_SHOW`, `hr-requirement-service.ts:4592-4645`). Office Hub has its own meeting attendance, but nothing flows back to HR. |
| Page route | none |
| Status | **NOT IMPLEMENTED** |
| Limitations | A candidate who skips an interview can only be handled by cancelling it or moving the pipeline stage by hand. |

##### K. Feedback reminders / escalation
| Field | Detail |
|---|---|
| Purpose | Chase interviewers who have not submitted feedback. |
| Existing functionality | Settings exist with no sender: `interviews.feedbackReminderHours` (edited at `settings-hub.tsx:657-671`) and `notifications.interviewFeedbackPending` (`hr-requirement.ts:1273, 1603`). No code reads either one; grep finds only the definitions and the settings form. `notifyHr` is never called with `interviewFeedbackPending`. `/api/hr/sla` has no interview logic. The only nudge is passive: the My HR Tasks counter "Interview feedback pending from you" (`my-tasks.tsx:78-87, 171`) and the work dashboard card. |
| Status | **CONFIGURATION ONLY** |

##### L. Interview rounds configuration
| Field | Detail |
|---|---|
| Existing functionality | Six rounds exist (`INTERVIEW_ROUNDS`, `hr-policy.ts:189-199`). Settings › "Interview rounds in use" saves `interviews.rounds` (`settings-hub.tsx:647-655`), but the schedule form always lists all six (`interview-panel.tsx:866`). Field control notes that Final and Director rounds move the candidate to Final interview (`hr-fields/interview.ts:23`). |
| Status | **CONFIGURATION ONLY** (the setting has no effect). |

##### M. HR Settings › Interviews › Office Hub meetings (settings UI)
| Field | Detail |
|---|---|
| Existing functionality | `HrInterviewOfficeHubSettings` (`settings-interview-office-hub.tsx:35-223`). Toggles: raise a meeting, create a Meet link, email the candidate by default, email the panel. Other controls: link default (Automatic / Ask every time / Always / Never), candidate and panel default seat, candidate email title with tokens, join access, panel reminders, meeting type, default venue, venue map link. Values are re-sanitised on load (`interviewOfficeHubOverDefaults`, `hr-requirement-service.ts:221-246`). |
| Roles & permissions | `HR & Recruitment.Settings` › `Edit`. `Manage Interview Forms` is defined (`permissions.ts:398`) but unused. |
| Status | **FULLY IMPLEMENTED** |

#### 8A.4 Decision tables

**Mode mapping** (`hr-policy.ts:201-212, 316-327`; tested in `tests/hr-interview-meeting.test.mjs:13-27`):

| Interview mode (label) | Offered on form | Office Hub mode | Venue | Video link | Google event |
|---|---|---|---|---|---|
| In Person ("At office") | yes | Offline | yes | no | none |
| Video ("Remote") | yes | Online | no | yes | yes, if no typed link and `createMeetLink` |
| Hybrid ("Both") | yes | Hybrid | yes | yes | yes, same condition |
| Telephonic ("Remote, by phone") | legacy only | Online | no | no | none (`onlinePlatform:'Other'`) |
| Walk-in ("Walk-in at office") | legacy only | Offline | yes | no | none |

**Who notifies whom on scheduling** (**Confirmed** from `hr-requirement-service.ts:2643-2671`, `office-hub-service.ts:1078-1089`, `office-hub-server.ts:271-376`, `office-hub-guests.ts:42-55`, `office-hub-google-server.ts:1331-1347`):

| Recipient | No Office Hub meeting | Meeting, offline or typed link (no Google event) | Meeting with Google event (Meet created) |
|---|---|---|---|
| Panel: in-app | HR `notifyHr('interviewScheduled')`, split by seat (venue / link) | Office Hub `MEETING_INVITATION` | Office Hub `MEETING_INVITATION` |
| Panel: email | none | Office Hub invitation email if "Email the panel" on (scheduler skipped) | Google Calendar invite if "Email the panel" on; Office Hub email skipped |
| Panel: reminders | none | Office Hub rows (in-app + email) | Same |
| Candidate `link` | not emailed (forced `none`) | Designed email with link/venue (or plain, if designed off) | Google invite (if "Email the panel" on) **plus** designed email; with designed off, plain only when Google does not email |
| Candidate `details` | not emailed | Designed/plain email without link | Kept off Google event; designed/plain email without link |
| Candidate `none` / no email on file | — | nothing (warning if no email) | nothing |

Duplicates are avoided for the **panel**: HR's own notification is skipped when Office Hub raised the meeting, and Office Hub participant email is skipped when a Google event exists. They are **not** avoided for a linked candidate, who deliberately gets two emails (Google + designed).

#### 8A.5 Workflow stage table: Interview stage

| Aspect | Detail |
|---|---|
| Who initiates | A user with `HR & Recruitment.Interviews` › `Schedule`, from `/hr/interviews` or the requirement workspace's Interviews tab. Panel members act later from `/hr/interviews/my`. |
| Information entered | Candidate application, round, mode, date & time, duration, venue + map link, meeting link, Office Hub on/off, panel, per-person seats (Both), candidate email choice. Feedback: 7 ratings, recommendation, strengths, concerns, comments, revision reason. |
| Validations | Client: blocker list + field control. Service: ≥1 interviewer, time present, application exists, requirement recruiting. Feedback: panel membership (or `Revise Feedback`), recommendation, comments on Not Recommended, single live submission per interviewer. Rules: Schedule permission, createdBy, status SCHEDULED, feedback create-only by self. No past-date, clash or status checks. |
| Approval | None. Scheduling and feedback need no approver. |
| Records created/updated | Created: `interviews`, `hrCounters` (number), `hrActivities`, optional `officeHubMeetings` + `officeHubParticipants` + `officeHubReminders` + `userNotifications`, Google event, `interviewFeedback`. Updated: `candidateApplications` (stage, `interviewCount`, `stagesReached`, `latestInterviewScore`, `panelRecommendation`), requirement counters. |
| Status changes | Interview: `SCHEDULED` → (`RESCHEDULED`) → `FEEDBACK_PENDING` (first feedback) → `COMPLETED` (all expected feedback); or → `CANCELLED`. `NO_SHOW` is never set. Application: → `INTERVIEW_1` / `INTERVIEW_2` / `FINAL_INTERVIEW` when scheduled. Meeting: `Scheduled` → `Cancelled`. |
| Notifications | See 8A.4. Reschedule: Office Hub in-app `MEETING_RESCHEDULED`, Google update, designed "Rescheduled" email. Cancel: designed "Cancelled" email, Google cancellation, Office Hub in-app `MEETING_CANCELLED`. No feedback-pending notifications. |
| Next stage trigger | Manual. HR raises a selection proposal (Selection, section 8B/8C), which copies `latestInterviewScore` and `panelRecommendation`. Interview completion does not move the pipeline. |
| Reschedule / cancel / no-show / exceptions | Reschedule changes time only; reason mandatory. Cancel: reason mandatory; the application is not rolled back. No-show is not recorded. Meeting failure: the interview is kept, the warning is shown and `officeHubError` stored, with no retry. A meeting moved or cancelled in Office Hub does not sync back. Interviews scheduled before the integration: HR-only reschedule/cancel with no notifications. Delete (soft) is allowed only when not `SCHEDULED`/`RESCHEDULED` (`hr-delete.ts:92, 128-131`). |

#### 8A.6 Sequence: schedule → meeting → Meet → emails → feedback → pipeline

```mermaid
sequenceDiagram
  autonumber
  actor HR as HR scheduler (browser)
  participant SVC as hr-requirement-service
  participant FS as Firestore (client SDK)
  participant BR as hr-interview-meeting
  participant OH as office-hub-service
  participant GR as /api/office-hub/google/event
  participant G as Google Calendar + Meet
  participant ER as /api/office-hub/meetings/email-invitations
  participant SMTP as nodemailer SMTP
  actor PN as Panel members
  actor CA as Candidate
  HR->>SVC: scheduleInterview(input)
  SVC->>FS: read candidateApplications, requirement, hrSettings
  SVC->>FS: allocate HR-INT number; add interviews {status SCHEDULED, seating, candidateInvite}
  SVC->>FS: update application stage INTERVIEW_1/2/FINAL; hrActivities
  alt Office Hub on
    SVC->>FS: read candidates/{id}.email
    SVC->>BR: createInterviewMeeting(interview, settings)
    BR->>FS: read users (panel people)
    BR->>OH: createMeeting(type Interview, mode, guests, joinModes, hrInterviewId)
    OH->>FS: batch meeting + participants + agenda
    OH->>GR: POST {meetingId} (online/hybrid, Meet platform)
    GR->>GR: resolveGoogleActingUser: organizer → scheduler → shared account
    alt account available
      GR->>G: insert event (panel + linked candidate), conferenceDataVersion=1
      G-->>CA: Calendar invite (if emailInvitations)
      G-->>PN: Calendar invite (if emailInvitations)
      GR->>FS: googleMeetUrl, googleEventId
    else none
      GR-->>OH: 409 needsConnect (warning)
    end
    OH->>FS: officeHubReminders rows; userNotifications (MEETING_INVITATION)
    OH->>ER: POST {meetingId}
    ER->>SMTP: panel invitation email (only if no Google event)
    ER->>SMTP: designed candidate email (link/details) via hr-interview-email-server
    SMTP-->>CA: "Interview scheduled" email
    BR-->>SVC: meetingId, meetingLink, warnings
    SVC->>FS: interviews.officeHubMeetingId / meetingLink / officeHubError
  else Office Hub off or failed
    SVC->>FS: userNotifications via notifyHr (venue or link by seat)
  end
  Note over PN: Cron sweep (external scheduler) delivers reminders (in-app + email)
  PN->>FS: My Interviews (Join / venue)
  PN->>SVC: submitInterviewFeedback(ratings, recommendation)
  SVC->>FS: add interviewFeedback (append-only)
  SVC->>FS: recomputeInterviewSummary → interviews FEEDBACK_PENDING/COMPLETED, avg, panelRecommendation, hasDissent
  SVC->>FS: application.latestInterviewScore, panelRecommendation
  HR->>FS: Selection proposal reads latestInterviewScore (next stage, manual)
```

#### 8A.7 Permission strings in play

| String | Where checked |
|---|---|
| `HR & Recruitment` › `View Module` | Module shell; rules `hrUser()` (`firestore.rules:1075-1077`); needed to read interviews, feedback and candidates and to create feedback. |
| `HR & Recruitment.Interviews` › `View` | Sidebar/page access to `/hr/interviews` (`module-layout-shell.tsx:76, 121-127, 151-162`). |
| `…Interviews` › `Schedule` | Schedule buttons; rules create; counter; `managesHrInterviewMeeting`. |
| `…Interviews` › `Reschedule` / `Cancel` | Row buttons. Rules: any of Schedule/Reschedule/Cancel may update an interview and run its meeting. |
| `…Interviews` › `Delete` | `HrDeleteButton` (`hr-delete.ts:43`); rules `hrDeleteStep`. |
| `…Interviews` › `View Feedback`, `Export` | **Defined only.** |
| `…My Interviews` › `Revise Feedback` | Feedback dialog + service + rules. |
| `…My Interviews` › `View`, `Submit Feedback` | **Defined only.** |
| `…Settings` › `Edit` | HR settings save; rules `hrSettings`. |
| `Office Hub` › `View Module`; `Office Hub.Meetings` › `View` / `View All` | Visibility of the "Office Hub" link in HR lists. |
| `Office Hub.Meetings` › `Create` | Fallback authority to raise the meeting while the HR rules are unpublished (`hr-interview-meeting.ts:250-251`). |

#### 8A.8 Issues

**Bugs / inconsistencies**

| # | Evidence | Impact | Sev |
|---|---|---|---|
| B1 | `office-hub-google-server.ts:1343-1353`; `office-hub-google.ts:569, 625-626, 688-696`; `hr-interview-meeting.ts:314-316` vs `interview-panel.tsx:1103-1104` | A linked candidate's Google invite shows the internal title, panel names and seats, interview number and an internal Office Hub URL. | Med |
| B2 | `hr-requirement-service.ts:2634-2639, 2717-2721`; no write-back in `office-hub-google-server.ts` | A Meet link made later (retry or page button) never reaches `interview.meetingLink`, so the HR and My Interviews Join buttons stay missing. | Med |
| B3 | `hr-requirement-service.ts:2676-2758` | Reschedule/cancel of an interview without a meeting (off, failed, or older) notifies neither panel nor candidate. | Med |
| B4 | `interview-panel.tsx:957`; `firestore.rules:1349-1354` | Panel members without HR module access cannot submit feedback, so the interview never completes. | Med |
| B5 | `interview-panel.tsx:300-304` | No way to raise a missing Office Hub meeting after a failure (e.g., rules unpublished), so the candidate is never emailed. | Med |
| B6 | `hr-requirement-service.ts:2768-2800, 2898-2904`; `my-interviews.tsx:114` | Feedback is accepted before the interview or in any status. The first submission flips the status and hides Join/Reschedule/Cancel for everyone. | Med |
| B7 | `hr-requirement-service.ts:2726-2758, 2534, 2563-2569` | Cancel does not roll back `interviewCount`/stage. Rounds inflate, and FINAL can regress to INTERVIEW_2. | Low |
| B8 | `interview-panel.tsx:866` vs `settings-hub.tsx:647-655` | "Interview rounds in use" setting has no effect. | Low |
| B9 | `office-hub-service.ts:1018`; `hr-interview-meeting.ts:331` | HR cannot switch panel reminders off: empty offsets become 15 min. | Low |
| B10 | `hr-interview-meeting.ts:346`; `office-hub-rules.ts:95-99` | Interview meetings ignore organisation Office Hub settings (`settings: null`). | Low |
| B11 | `hr-requirement-service.ts:2751-2756` | A failed meeting cancel is not stored (`officeHubError`), so a live meeting may linger unseen. | Low |
| B12 | `event/route.ts:129-136`; `office-hub-google-server.ts:1564-1590` | No-account Meet failures are never marked `failed`, so the cron never retries them (**Inferred**). | Low |
| B13 | `work-dashboard-sources.ts:773-790` | Dashboard sends panel members to `/hr/interviews`, a page they may not be allowed to open. | Low |
| B14 | `hr-policy.ts:334-344` vs `interview-panel.tsx:653-662` | Interviews past midnight show "(next day)" in HR, but the meeting ends at 23:59. | Low |
| B15 | `office-hub-model.ts:214-228` | Meeting type `Interview` is absent from Office Hub's default type list (filters and reports). | Low |
| B16 | `office-hub-server.ts:117-140`; `office-hub-integrations.ts:119-121` | Office Hub invitation emails carry no `.ics`, so offline interviews reach nobody's external calendar. | Low |
| B17 | `hr-requirement-service.ts:2789` | A non-panel `Revise Feedback` holder's first-time entry counts toward completeness. | Low |
| B18 | `hr-requirement-service.ts:2536-2578` | Scheduling is not transactional, so a mid-way failure leaves an interview without its stage move. | Low |

**Security concerns**

| # | Evidence | Concern | Sev |
|---|---|---|---|
| S1 | `my-interviews.tsx:80-82`; `firestore.rules:1051-1059, 1332, 1350` | Any HR-module user, including an interviewer given only `View Module`, receives every interview, every panellist's feedback and every candidate (with CTC) in the browser. The "restricted view" is cosmetic. | High |
| S2 | B1 | Candidate-facing Google event leaks internal Office Hub URL and panel details. | Med |
| S3 | All of `hr-requirement-service.ts` runs client-side | Service checks (eligible stage, reason, status, recruiting requirement) are bypassable. Rules let any Schedule/Reschedule/Cancel holder rewrite any interview field except four (`firestore.rules:1335-1338`). | Med |
| S4 | `firestore.rules:2005-2081`; commit `efbc9228` | HR→Office Hub authority depends on rules whose production publication is unverified. The repo rules file is partial relative to production. | Not verified |
| S5 | `office-hub-permissions.ts:694-697` | Any Interviews Schedule/Reschedule/Cancel holder may edit or withdraw any HR interview meeting's Google event and email its guests (by design, broad). | Low |
| ✓ | `hr-interview-email.ts:79-98, 182-299`; `settings-interview-email.tsx:255` | Positive: HR text is escaped, header/map URLs are restricted to http(s), the preview iframe is sandboxed, and OAuth tokens stay server-side. | — |

#### 8A.9 Interviews scheduled before the integration (legacy)

These records lack `officeHubMeetingId`, `candidateAttendance`, `panelAttendance` and `candidateInvite`.
- **Reading:** goes through fallbacks. `candidateAttendanceOf` and `interviewerAttendance` (`hr-policy.ts:273-289`) return "remote" for Video/Telephonic and "office" otherwise. Older hybrid interviews read as "at office" (`tests/hr-interview-attendance.test.mjs:36`).
- **Display:** the "Candidate invite" column shows "—" (`interview-panel.tsx:218`). Legacy modes are shown in words (`modeTitle`, `:104-105`).
- **Reschedule and cancel:** only the HR document is updated, with no notifications (B3).
- **Meetings:** there is no way to attach an Office Hub meeting afterwards.

#### 8A.10 Tests (read, not run)

| Test | What it asserts |
|---|---|
| `tests/hr-interview-meeting.test.mjs` | Mode → meeting mode. Venue/video per mode. `interviewMeetingSlot` parsing and 23:59 clamp. `managesHrInterviewMeeting` true only for Schedule/Reschedule/Cancel holders on meetings with `hrInterviewId`. External guest reaches Google attendees (`buildGoogleEventBody`). `resolveInterviewSeating`: non-hybrid forced, hybrid defaults, "ask" → none, no video → details, bogus → default. `interviewCandidateGuests` (`withLink:false`, no email → none). `interviewJoinModes`. `interviewGuestTitle` tokens/fallback. `interviewMeetingDescription` seating text. |
| `tests/hr-interview-attendance.test.mjs` | `interviewModeForAttendance`, `interviewerAttendance`, `candidateAttendanceOf` (legacy fallbacks), every `defaultCandidateInvite` branch, label keys. Seating only; nothing about presence or no-show. |
| `tests/hr-interview-email.test.mjs` | Date/clock formatting. Remote email (Meet button, subject, IST, 45 min, panel, no venue, remote tips). Office email (venue, Maps button, no Meet link). Rescheduled/cancelled variants and reason. Escaping and `showPanel`. Settings sanitising. Full-width layout, `cid:` logo, no banner by default. |
| `tests/office-hub-guests.test.mjs` | `cleanMeetingGuests`, `guestGetsLink`, Google-event guest filter, **`officeHubEmailsGuest` whenever Google does not** (`:71-87`), plain guest email link/venue rules, guest title, join modes, `viewerJoinMode`, at-office interview with map, `safeMapUrl`. |
| `tests/office-hub-google.test.mjs` (52 tests) | Scopes, event body, recurrence, attendee truncation, `sendUpdates` precedence (`:617, 639`), access-change errors, Meet URL normalisation. |
| `tests/office-hub-reminders.test.mjs` | Reminder offset resolution and delivery windows (generic Office Hub). |
| `tests/firestore-rules/stage2-hr.test.mjs:264-277` | Interview create by Schedule only. Panel member cannot reschedule. Feedback create by self for own panel only. Others refused. |

No test covers: `scheduleInterview`/`rescheduleInterview`/`cancelInterview` orchestration, `submitInterviewFeedback`/`recomputeInterviewSummary` against Firestore, the email-invitations route, or the `ohHrInterviewMeeting` rules (**Confirmed** by the Grep hit list: no test imports `hr-requirement-service` interview functions).

#### 8A.11 Not verified / not determinable

- Whether production Firestore rules include `ohHrInterviewMeeting` / `ohReminderWriter` (committed 2026-12-17 in `efbc9228`). Until they are published, HR schedulers without `Office Hub.Meetings › Create` get "No Office Hub meeting".
- Whether production has Google OAuth env vars, a connected scheduler account or a **shared office account**. This decides whether Meet links are created at all.
- Real SMTP delivery (designed email, panel invitations, reminder emails), Gmail/Outlook rendering of `cid:` images, Google Calendar invite delivery to candidates, and Meet `RESTRICTED` behaviour for a candidate on the event.
- Whether a Cloud Scheduler job calls `/api/office-hub/cron` every 30 min in production. Without it, panel reminders are never delivered.
- Actual behaviour of `allocateHrNumber`, the `users` read rules for `panelPeople`, and `notify()` under production rules.

---

### 8B. Email, Google, storage and notification plumbing

**SMTP.**
- `sendEmail` in `src/lib/mail.ts` uses nodemailer with the environment variables `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS` (App Hosting secret `smtp-pass`), `SMTP_FROM_NAME` and `SMTP_FROM_EMAIL`. It sends from one company mailbox.
- Without credentials it returns `{success:false, 'SMTP credentials missing'}`. It does not throw.
- **Direct sends from HR API routes.** Offer, appointment and document-link emails are sent this way. The outcome is stored on the record (`sentToEmail`/`emailError`, `appointmentEmail*`, `documentPortal.emailError`) and logged as an HR activity; failures are recorded with `status:'failed'` in `userLogs`.
- **Interview emails** go through Office Hub's provider (`src/lib/office-hub-server.ts`), gated by Office Hub's `emailNotificationsEnabled` switch. Their HTML is HR's designed template (`src/lib/hr-interview-email*.ts`).

**Email design.**
- The offer, document-link and appointment emails share one full-width frame (`src/lib/hr-email-frame.ts`): logo header, coloured headline band, body, dark footer with the company signature.
- The interview email has its own renderer.
- Pictures are attached inline as `cid:` images by `src/lib/email-inline-images.ts`. It fetches the company-profile logo, then `/logo.png`, preferring a public base URL (falls back to `https://seltech.store`) and never a private host. Cache: 1 hour; size cap 3 MB; SVG is refused.
- **Limitation (Confirmed, code):** links inside emails (offer link, upload link) come from `NEXT_PUBLIC_APP_URL` / `APP_BASE_URL`. The development `.env` points these at `localhost`, so emails sent from a developer PC carry links that only work on that PC. Pictures are unaffected, because they are attached.

**Google.**
- Meet links and Calendar events are created server-side by Office Hub routes (`/api/office-hub/google/event`). OAuth tokens stay on the server.
- HR interview managers may drive these routes for HR interview meetings through `managesHrInterviewMeeting` (`src/lib/office-hub-permissions.ts:694-697`).
- When no Google account is connected, the interview is saved without a link and a warning is shown.

**Storage.**
- Resumes are stored at `hr-resumes/{org}/{resumeId}` and candidate documents under `hr-resumes/documents/…`.
- Both are written and read only by the Admin SDK through `/api/hr/resumes*` and `/api/hr/documents/*`. They are excluded from the Storage catch-all read rule (`storage.rules:133-135,174`).
- Uploads are validated by extension, reported type, size and signature bytes. Nothing cleans up orphaned resumes or files of removed document requests.

**Notifications.**
- `notifyHr` (`service:476-506`) checks the `settings.notifications.<event>` switch, removes duplicate recipients and calls `dispatchNotification` (`src/lib/notifications.ts`). That writes `userNotifications` and requests FCM push through `/api/notifications/push`.
- Role recipients are matched against the legacy `users.role` field using hard-coded names (HR Manager, HR Head, Director…).
- The nightly job uses `dispatchNotificationServer`.

**Audit.**
- Browser: `logHrActivity` → `hrActivities` + `logUserActivity`.
- Server: `recordHrActivity` (`src/lib/hr-activity-server.ts`) → `hrActivities` + `logServerActivity`.
- Both use `hrActivityAuditFields` (`src/lib/hr-audit.ts`) to set module "HR & Recruitment", action type, record ref, document path, field-level changes and failure status.

**Company profile.** Letters, PDFs, the email header/footer and the candidate portal header read the shared company profile and letterhead (`settings/companyProfile`).

---

### 8C. Joining, onboarding, employee creation and greytHR

> **Headline answer — Can a candidate who joins currently be created automatically in greytHR? NO.**
> Confirmed (code): no code in the repo sends a create or update request to greytHR. The HTTP client only allows `GET | POST` (`src/lib/greythr-client.ts:202-209`), and its only POSTs are the OAuth token call (`:148-153`) and the read-only list-of-values lookup `POST /hr/v2/lov` (`:442-450`). Confirming a joining writes a Firestore `employees` document and nothing else (`src/lib/hr-requirement-service.ts:4413-4485`). No greytHR file mentions `joiningRecords`, `sourceJoiningRecordId` or `sourceCandidateId`. A greytHR category write-body builder exists (`src/lib/greythr.ts:4347` `buildCategoryWriteBody`), but only tests call it (`tests/greythr-domain.test.mjs:952-990`).
> **Link from HR joining records to greytHR: none stored.** The only overlap happens at read time: the Manage Employee roster API matches a mirror row to the live greytHR roster by `employeeNo` (`src/app/api/greythr/employees/roster/route.ts:147-150, 218-224, 253-254`). That happens only if HR typed the same number by hand in both systems, and nothing is written back.

Evidence labels: **Confirmed (code)** = read in source at HEAD e75c8842. **Inferred** = a conclusion drawn from several code facts. **Not verified at runtime** = needs live data, rules or deployment config. Nothing was executed.

---

#### 8C.1 Sources examined

| Area | Files (repo-relative) |
|---|---|
| Joining UI | `src/components/hr/joining-panel.tsx` (828 lines); routes `src/app/(protected)/hr/joining/page.tsx`, `src/app/(protected)/hr/pre-joining/page.tsx` (each one line: `<JoiningPanel mode=…/>`) |
| Joining service | `src/lib/hr-requirement-service.ts` (browser Firestore SDK, `'use client'` line 1) |
| Model and policy | `src/lib/hr-requirement.ts`, `src/lib/hr-policy.ts`, `src/lib/hr-fields/joining.ts`, `src/lib/permissions.ts:384` |
| Cron | `src/app/api/hr/sla/route.ts` (Admin SDK), `vercel.json:20-22`, `scripts/setup-cloud-scheduler.sh:119` |
| Rules (partial copy in repo) | `firestore.rules:1171-1177` (`hrCounters`), `:1461-1472` (`joiningRecords`); **no `employees` rule in the repo file** |
| greytHR core | `src/lib/greythr.ts` (rules only, no I/O), `greythr-client.ts` (HTTP), `greythr-sync-service.ts` (Admin SDK writes), `greythr-sync-client.ts` (browser to API), `greythr-link-service.ts`, `greythr-linking.ts`, `greythr-live-roster.ts`, `greythr-roster-store.ts` |
| greytHR APIs | `src/app/api/greythr/{sync,link,documents}/route.ts`, `src/app/api/greythr/employees/{route,roster,current,leave,attendance,reporting,swipes,[employeeId]}/route.ts` |
| Legacy Genkit flows | `src/ai/flows/sync-greythr-flow.ts` (deprecated), `sync-categories-flow.ts`, `sync-salary-flow.ts`, `get-all-employee-positions-flow.ts`, exposed via `src/ai/actions.ts` |
| Employee pages | `src/app/(protected)/employee/**` (sync, manage, category, position-details, salary, current, reporting, leave, attendance, swipes, reports, `[employeeId]`) |
| Linking page | `src/app/(protected)/settings/access-management/greythr-linking/page.tsx`, which renders `GreytHRLinkingWorkspace` |
| Login creation | `src/app/api/create-user/route.ts` |
| Design doc (used for orientation only; claims re-checked in code) | `docs/greythr-integration.md` |

---

#### 8C.2 Data model

##### Collections touched by joining and employee creation

| Collection | Constant | Written by | Notes |
|---|---|---|---|
| `joiningRecords` | `HR_COLLECTIONS.joiningRecords` (`hr-requirement.ts:105`) | `acceptOffer` (`hr-requirement-service.ts:3972-4005`); candidate online acceptance (`src/app/api/hr/offer/route.ts:212-240`, Admin SDK); confirm, postpone, not-joined and onboarding functions | One per accepted offer |
| `preJoining` | `:104` | `generatePreJoiningChecklist` (`hr-requirement-service.ts:4185-4263`) | The document checklist. Readiness rolls up onto the joining record |
| `employees` | literal `'employees'` (`hr-requirement-service.ts:4427`) | `confirmJoining` (browser SDK); the greytHR sync (Admin SDK); `/employee/manage` Add (browser SDK); the salary flow (Admin SDK) | Shared by four writers that use **different document-id schemes** (see 8C.6) |
| `hrCounters` | `:117` | `nextEmployeeCode` (`hr-requirement-service.ts:398-412`), `nextHrNumber` (`:374`) | Doc `${organizationId}__employeeCode`, never reset; `HR-JON` numbers reset per financial year |
| `candidateApplications`, `candidates`, `offers`, `hrRequirements` | `:94-103` | Updated after joining | See the workflow tables |
| `hrActivities` + `userLogs` | `:114` | `logHrActivity` (`hr-requirement-service.ts:429-462`) | `userLogs` write is fire-and-forget |

##### `JoiningRecord` (`src/lib/hr-requirement.ts:886-947`) — Confirmed (code)

| Group | Fields |
|---|---|
| Identity | `id, organizationId, joiningNumber` (format `HR-JON-<FY start year>-00001`, `hr-policy.ts:56,74-78`), `requirementId, requirementNumber, applicationId, candidateId, candidateName, offerId` |
| Position (copied from the offer) | `designation, grade, departmentId/Name, projectId/Name, locationId/location, reportingToId/Name, employmentType, ctc` |
| Dates and status | `plannedJoiningDate, revisedJoiningDate, actualJoiningDate, status: JoiningStatus` |
| Documents | `documentsReady, documentCompletionPercent, remindersSent: number[]` |
| Employee link | `employeeId` (**Firestore doc id** of the created employee), `employeeCode`, `employeeCreatedAt` |
| Onboarding | `onboarding{employeeMasterCreated, officialEmailRequested, attendanceEnrolled, payrollActivated, reportingHierarchySet, appLoginCreated, inductionScheduled}` (`:924-932`) |
| Exceptions | `postponementReason, notJoinedReason, confirmedBy/Name/At` |
| Appointment letter | `appointmentLetter, appointmentEmailSentTo/At/ByName/Count/Error` (§4B F7) |

`JoiningStatus` (`hr-policy.ts:529-540`): `CONFIRMATION_PENDING | DOCUMENTS_PENDING | CONFIRMED | JOINED | POSTPONED | NOT_JOINED | OFFER_CANCELLED`. **`CONFIRMED` is never set by any writer.** It is only read and preserved (`hr-requirement-service.ts:4347-4354`, `hr-document-portal-server.ts:637-642`, dashboards). Confirmed (code).

##### Settings that apply here (`HrSettings`, defaults in `hr-requirement.ts:1535-1620`)

| Setting | Default | Used by |
|---|---|---|
| `general.employeeCodePrefix / Start / Width` (`:1180-1182`) | `'E' / 10001 / 5` (`:1542-1544`) | `nextEmployeeCode`; the input placeholder (`joining-panel.tsx:791`) |
| `documents.reminderDays` (`:1248`) | `[7,3,1,0]` | SLA cron (`sla/route.ts:75`). The panel ignores it and hard-codes the same list (`joining-panel.tsx:171`) |
| `documents.blockJoiningOnPendingDocuments` (`:1250`) | `false` | Confirm dialog (`joining-panel.tsx:633`) and service (`hr-requirement-service.ts:4402`) |
| `notifications.candidateJoined / candidateNoShow / joiningApproaching / documentsPending` | all `true` | `notifyHr` (`:488`) and the cron |
| Form-field control `JOINING_CONFIRM_FORM / POSTPONE / NOT_JOINED / ONBOARDING_FORM` | `hr-fields/joining.ts:11,39,54,88` | Show/hide/rename/require per field. `actualJoiningDate`, postpone date and reason, and the not-joined reason are `locked` |

---

#### 8C.3 Feature cards

##### Card 1 — Joining Management

| Field | Content |
|---|---|
| Purpose | One queue from offer acceptance to "joined" |
| Existing functionality | Filters: Awaiting joining / Documents pending / Joined / Did not join–cancelled / All (`joining-panel.tsx:176-189, 388-397`). Each row shows candidate link, designation, project or department, joining date, document meter, CTC (masked unless `canViewSalary`), employee code and status. Actions: **Joined** (the confirm dialog), Postpone, Did not join, Cancel the offer, Documents, send document link, appointment letter (print and email), Delete (`:253-346`). Hero banner counts records joining this week and records with documents pending (`:351-376`). Embedded mode can filter by `requirementId` (`:162`). |
| Page route | `/hr/joining` (`mode="joining"`); `/hr/pre-joining` (`mode="pre-joining"`). Page gate is View on `HR & Recruitment.Joining` / `.Pre-Joining` (`module-layout-shell.tsx:80-81, 126`) |
| Source files | `joining-panel.tsx`; `hr-requirement-service.ts:4378-4688`; `hr-fields/joining.ts` |
| Backend | No API route. Browser Firestore SDK transactions and writes under the signed-in user's rules (`hr-requirement-service.ts:131-133`). Each export is wrapped in `guardInFlight`, which only de-duplicates identical calls within one tab (`:5126-5128`; `hr-in-flight.ts:12`) |
| Collections | `joiningRecords`, `preJoining`, `candidates`, `candidateApplications`, `offers`, `hrRequirements`, `employees`, `hrCounters`, `hrActivities`, `userLogs`, notifications |
| Roles & permissions | Module `HR & Recruitment` (`module-layout-shell.tsx:31`). Resource `Joining`: `View, Confirm Joining, Postpone, Mark Not Joined, Create Employee, Manage Onboarding, Delete, Export` (`permissions.ts:384`). UI checks: Joined button `Confirm Joining` (`:318`). **Postpone, Did not join and Cancel the offer all sit under `Postpone`** (`:324-338`). Onboarding ticks need `Manage Onboarding` (`:565`). Document link needs `Pre-Joining.Send Reminder` (`:143`). Rules: setting `JOINED` needs `Confirm Joining`; any update needs one of the five joining rights or a narrow Pre-Joining roll-up (`firestore.rules:1461-1472`) |
| Status | **FULLY IMPLEMENTED** (defects below; Not verified at runtime) |
| Limitations | `Mark Not Joined` and `Create Employee` are never checked on their own. No server-side transition table: the service only blocks `JOINED` (`:4570, :4603`). Postpone sends no notification. The reminder offsets computed in the panel (`:169-174`) are never displayed |
| Dependencies | Offer acceptance creates the record. Pre-joining documents roll up `documentsReady`. HR settings. Notifications module |

##### Card 2 — Pre-joining list (joining side)

| Field | Content |
|---|---|
| Purpose | Same queue, opening on "Documents pending" so HR can chase documents before the date |
| Existing functionality | Default filter `documents` = not terminal and `!summary.readyForJoining` (`joining-panel.tsx:137, 178-179`). Rows with pending mandatory documents are tinted amber (`:406`). A badge shows the mandatory-pending count (`:308-310`). Per-row "send upload link" (`:313-317`). Checklist creation: `generatePreJoiningChecklist` runs on acceptance (`hr-requirement-service.ts:4027-4030`). It filters the configured checklist by employment type, skips document types the candidate already has, writes `preJoining` rows with status `PENDING`, and adopts earlier orphan rows through `POST /api/hr/documents/adopt` (`:4185-4263`). Readiness rolls up via `refreshJoiningDocumentState` (`:4329-4361`): `DOCUMENTS_PENDING ↔ CONFIRMATION_PENDING`, and only from the three movable statuses |
| Page route | `/hr/pre-joining`; per-candidate documents at `/hr/documents/[candidateId]` (another section) |
| Collections | `preJoining`, `joiningRecords` |
| Roles & permissions | `Pre-Joining`: `View, Upload, Verify, Waive, Send Reminder` (`permissions.ts:383`) |
| Status | **FULLY IMPLEMENTED** |
| Limitations | Readiness is computed three different ways (see bugs). An empty checklist is never "ready" (`hr-policy.ts:2115`, tested). So when `blockJoiningOnPendingDocuments` is on and no documents are configured, a joining cannot be confirmed — Inferred |
| Dependencies | HR Settings › Documents checklist; document portal |

##### Card 3 — Onboarding checklist

| Field | Content |
|---|---|
| Purpose | Post-joining steps (spec §36) |
| Existing functionality | A dialog of seven tick boxes (`joining-panel.tsx:99-107, 503-589`); each step can be hidden or renamed in Form fields (`hr-fields/joining.ts:88-104`, `noRequired`). Each tick calls `updateOnboardingStep`, which merges `onboarding[step]` and logs "Onboarding step updated" with old and new values (`hr-requirement-service.ts:4662-4688`). `employeeMasterCreated` is set automatically by `confirmJoining` (`:4474`) |
| Page route | `/hr/joining` → row action "Onboarding" (JOINED rows only, `:279-293`) |
| Collections | `joiningRecords`, `hrActivities` |
| Roles & permissions | `Joining.Manage Onboarding` (UI `:565`; rules `:1467`) |
| Status | **PARTIALLY IMPLEMENTED** — a manual record only |
| Limitations | No step triggers anything. No official-email request, attendance enrolment, payroll activation, reporting-hierarchy write, login creation or induction scheduling happens. Ticking "App login created" does not create a login. No due dates, owners or reminders. The checkbox handler ignores the step's `done` value if the write fails silently, and the toast says only "Could not update the step" (`:570-572`) |
| Dependencies | None outbound |

##### Card 4 — Employee creation from joining ("Confirm & create employee")

| Field | Content |
|---|---|
| Purpose | Control rule 63.7: one candidate becomes exactly one employee |
| Existing functionality | Dialog `ConfirmJoiningDialog` (`joining-panel.tsx:595-825`) shows the fields carried over (name, designation, grade, department, project, location, reporting to, CTC, mobile, email, DOB, requirement). Inputs: actual joining date (prefilled with the revised or planned date), optional employee code, and the gap fields bank account, IFSC, PAN (defaults to the candidate's PAN), UAN and address, each controlled by field settings. It blocks when the "block on pending documents" setting is on and documents are not ready (`:633, 715`). It calls `confirmJoining` (`:653-667`) |
| Backend | `confirmJoiningUnguarded` (`hr-requirement-service.ts:4378-4556`); detail in 8C.4 and 8C.6 |
| Collection written | **`employees` (Firestore) only.** New auto-id document (`:4427`). **No `users` document, no Firebase Auth account, no greytHR call** — Confirmed (code). `/api/create-user` is never called from HR code |
| Department / project / manager | Copied as stored values: `department` (name), `departmentId`, `projectId/projectName`, `locationId/location`, `reportingToId` (an **app user id** from the offer), `reportingToName` (`:4441-4454`). No validation that they still exist |
| Requirement / candidate / application updated | Requirement `joinedCount += 1` inside the transaction (`:4481-4482`), then recomputed from JOINED joinings (`:4530`, `refreshRequirementCounters` `:1966`). Application `stage = JOINED` (`:4487-4492`). Candidate `employeeId = <doc id>`, `inTalentPool = false` (`:4494-4500`). **The offer is left as `ACCEPTED`** |
| Roles & permissions | UI: `Joining.Confirm Joining`. Rules on `joiningRecords`: JOINED needs `Confirm Joining` (`firestore.rules:1466`). `Create Employee` is defined (`permissions.ts:384`) but never enforced on its own. The rule for writing `employees` from the browser is **not in the repo** — Not verified at runtime |
| Status | **PARTIALLY IMPLEMENTED** (local employee master record only; Not verified at runtime) |
| Limitations | No duplicate-person or duplicate-code check. The joining status is not re-read inside the transaction. Bank, PAN, UAN, address and CTC go into the broadly readable `employees` collection. The document-id scheme is incompatible with the greytHR mirror and with `/employee/manage`. No login, no greytHR record |
| Dependencies | `hrCounters`; HR settings; the live `employees` rule |

##### Card 5 — Employee code generation

| Field | Content |
|---|---|
| Purpose | Allocate a lifetime employee code |
| Existing functionality | `nextEmployeeCode` (`hr-requirement-service.ts:398-412`) runs inside the confirm transaction. Counter doc `hrCounters/${organizationId}__employeeCode`. `nextSequence` defaults to `settings.general.employeeCodeStart` (10001). Output is `prefix + zero-padded sequence`, e.g. `E10001`. Manually typed codes skip the counter (`:4419-4420`) |
| Collections | `hrCounters` (rule: create needs `nextSequence > 1`; update must increase it — `firestore.rules:1171-1177`) |
| Status | **PARTIALLY IMPLEMENTED** |
| Limitations | No uniqueness check against `employees.employeeNo/employeeId`, nor against greytHR numbers. A manual code is not validated and does not move the counter, so a later auto code can collide with it. Changing `employeeCodeStart` after the counter exists has no effect (`:405`). The series is independent of greytHR's own `employeeNo` allocation, and greytHR is never asked |
| Dependencies | HR Settings › General |

##### Card 6 — Joining reminders (extra)

| Field | Content |
|---|---|
| Purpose | T-7/T-3/T-1/T-0 reminders (spec §33) |
| Existing functionality | `GET /api/hr/sla` part 3 (`sla/route.ts:231-300`) queries joinings in `DOCUMENTS_PENDING, CONFIRMATION_PENDING, CONFIRMED, POSTPONED`. It calls `dueJoiningReminders` (`hr-policy.ts:2126-2141`), sends **one** in-app/push notification to the primary recruiter, requesting manager and every `users.role == 'HR Manager'`, then writes `remindersSent`, `documentsReady` and `documentCompletionPercent`. Postpone clears `remindersSent` so the ladder restarts (`hr-requirement-service.ts:4577`) |
| Triggers | `vercel.json:20-22` (inert on App Hosting per `docs/greythr-integration.md` §6); `scripts/setup-cloud-scheduler.sh:119` (`0 1 * * *`) |
| Roles & permissions | Cron only. Guarded by `CRON_SECRET` **only when it is set** (`sla/route.ts:55-58`) |
| Status | **PARTIALLY IMPLEMENTED** (scheduling Not verified at runtime) |
| Limitations | Staff only — no reminder to the candidate. When several offsets fall due together, only the first is notified but all are recorded (`:273, :296`). Readiness here uses the legacy `mandatory` flag and includes deleted rows (`:256-261`) |
| Dependencies | `notifications-server`; Cloud Scheduler job (may not exist) |

##### Card 7 — greytHR integration (read / sync)

| Field | Content |
|---|---|
| Purpose | Mirror greytHR (the system of record) into Firestore. Drive login deactivation and access membership |
| Existing functionality | `runGreytHRSync` (`greythr-sync-service.ts:297-1334`) fetches four bulk sources in parallel plus optional detail groups. It reconciles against `employees`, writes nine kinds of record in chunks of 400 (`:1633-1646`), replaces the stored CURRENT roster snapshot, auto-links users, refreshes rules permissions and records the run. Console at `/employee/sync` (`GreytHRSyncWorkspace`): test connection, preview (dry run), run now, full resync, per-unit schedules, exit policy, Review tab (enable/disable/dismiss). Read-only screens: manage, current, category, position details, reporting, leave, attendance, swipes, reports, profile and documents (proxied). Detail in 8C.7 |
| Collections | `employees`, `employeeSensitive`, `employeePositions`, `categories`, `employeeLeaveBalance`, `employeeAttendance`, `employeeSwipes`, `greythrCurrentRoster`, `settings/greythrSync`, `settings/greythrCurrentRoster`, `greythrSyncRuns`, `greythrSyncReviews`, `users` (status fields only), `accessGrants` (`greythr-sync-service.ts:144-189`) |
| Roles & permissions | `Settings.Employee Management`: `View, Add, Edit, Delete, Sync from GreytHR` (`permissions.ts:1128-1134`). `Employee.Personal Data: View, View Unmasked, Export`; `Employee.Documents: View, Download` (`:618-634`). Route checks in 8C.7 |
| Status | **FULLY IMPLEMENTED** (read-only direction) |
| Limitations | One-way. Automatic schedule ships switched off (`DEFAULT_SYNC_SCHEDULE.enabled = false`, `greythr.ts:2244-2249`). Keyed by greytHR numeric id, so it never recognises HR-created employees. Payroll is limited to the legacy salary flow |
| Dependencies | Env `GREYTHR_USERNAME`, `GREYTHR_PASSWORD`, optional `GREYTHR_DOMAIN`, `CRON_SECRET`; Firebase Admin; GitHub Actions workflow `.github/workflows/greythr-sync.yml` (`*/5 * * * *` tick) |

##### Card 8 — greytHR employee creation / write-back

| Field | Content |
|---|---|
| Purpose | (Would) create or update the joiner in greytHR |
| Existing functionality | **None.** `buildCategoryWriteBody` (`greythr.ts:4347-4377`) builds a `POST/PUT /employee/v2/employees/{id}/categories` body, but only tests reference it. No create-employee endpoint wrapper exists |
| Status | **NOT IMPLEMENTED** |
| Limitations | A new joiner has to be keyed into greytHR by hand. Their greytHR employee number is unrelated to the HR code unless HR copies it by hand |
| Dependencies | n/a |

##### Card 9 — Login ↔ employee linking and login creation (extra)

| Field | Content |
|---|---|
| Purpose | One greytHR employee → at most one app login. The link drives the exit policy |
| Existing functionality | Linking console `/settings/access-management/greythr-linking`. API `GET/POST /api/greythr/link` (`link`, `unlink`, `bulk-link`). Per-user transaction with append-only `greythrLinkAudit` (`greythr-link-service.ts:193-300, 356-400`). Match tiers: manual, employeeId, employeeNo, email (automatic); phone and name are suggestions only (`greythr-linking.ts:184-208`). The sync auto-links when `mapping.autoLinkUsers` is on (default `true`, `greythr.ts:2836-2841`; `greythr-sync-service.ts:1191-1227`). Login creation `POST /api/create-user` validates the picked greytHR employee against the mirror or a live lookup (`create-user/route.ts:164-235`) |
| Roles & permissions | `Settings.User Management`: `View` to read; `Link greytHR` or `Edit` to change (`link/route.ts:32, 49, 62-65`); `Add` to create users (`create-user/route.ts:120`) |
| Status | **FULLY IMPLEMENTED** (not connected to HR joining) |
| Limitations | An HR-created employee has no `employmentState`, so it resolves to `Unknown` (`greythr.ts:1321`, `toLinkableEmployee :4098-4126`) and is **not offered** in the Add User picker (`api/greythr/employees/route.ts:281-284`) — Inferred. A new joiner can only get a login through manual entry, or after greytHR has them |
| Dependencies | greytHR roster |

##### Card 10 — Legacy Genkit greytHR server actions (extra)

| Field | Content |
|---|---|
| Purpose | Older per-screen syncs: categories, positions, salary |
| Existing functionality | `syncGreytHRCategories` (upserts `categories`, `sync-categories-flow.ts:80-179`), `getAllEmployeePositions` (writes `employeePositions`), `syncSalary` (`GET /payroll/v2/employees/salary/statement/{month}`; writes one doc per employee per month **into `employees`** with `salaryMonth`; log `salarySyncLogs/{yyyy-MM}`; returns every employee's salary lines, `sync-salary-flow.ts:110-226`). Exposed as `'use server'` actions in `src/ai/actions.ts:31-53`. `syncAllGreytHR` is a no-op shim (`:21-29`); the deprecated flow is imported for its type only |
| Roles & permissions | **Client-side checks only** (`can('Sync from GreytHR','Settings.Employee Management')`, e.g. `employee/salary/page.tsx:137, 215-225`). No server-side auth in any `src/ai` file (grep for `verifyIdToken`/`authenticateAccess` finds nothing) |
| Status | **PARTIALLY IMPLEMENTED** (works; insecure; salary rows pollute the employee master) |
| Dependencies | Same env vars; tenant domain hard-coded (`sync-salary-flow.ts:49,118`) |

---

#### 8C.4 Workflow stage tables

##### A. Joining confirmation (record creation → JOINED)

| Row | Detail |
|---|---|
| Who initiates | Creation: HR recording the acceptance (`Offers.Record Response`, rule `firestore.rules:1463-1464`) or the candidate on the public offer link (`api/hr/offer/route.ts:202-240`). Confirmation: a user holding `Joining.Confirm Joining` |
| Information entered | Actual joining date (locked). Optional employee code. Optional bank account, IFSC, PAN, UAN, address (`joining-panel.tsx:612-618`) |
| Validations | Service: record exists; not already `JOINED`; not `NOT_JOINED/OFFER_CANCELLED`; date present; if the block setting is on, `documentsReady` must be true; requirement exists (`hr-requirement-service.ts:4393-4411`). UI: `fields.missing` for required gap fields (`:638-650`). **No duplicate-employee check** (name, PAN, email, code) |
| Approval | None. Single actor |
| Records created/updated | See D below |
| Status changes | Joining → `JOINED`; application → `JOINED`; requirement status may be re-derived (`:1995-2005`) |
| Notifications | `candidateJoined` → recruiter, requesting manager, `reportingToId`, roles HR Manager and HR Head (`:4512-4527`). `requirementFulfilled` when joined ≥ required (`:4529-4553`). Delivered through `dispatchNotification` (in-app/push). No email |
| Next stage trigger | Onboarding dialog becomes available (`joining-panel.tsx:279-283`). Nothing automatic |
| Exceptions | `HrControlError` messages are shown in a toast (`:673-678`). Writes after the transaction are not compensated (`:4487-4527`) |

##### B. Postpone / Did not join / Cancel offer

| Row | Postpone (`postponeJoiningUnguarded :4558-4590`) | Did not join / Cancel (`markNotJoinedUnguarded :4593-4659`) |
|---|---|---|
| Who initiates | UI: `Joining.Postpone` | UI: **also `Joining.Postpone`** (`joining-panel.tsx:324-338`); the defined `Mark Not Joined` right is unused |
| Information | Revised date + reason (both locked) | Reason (locked); outcome `NOT_JOINED` or `OFFER_CANCELLED` |
| Validations | Date and reason present; record not `JOINED`. Not checked: `NOT_JOINED`/`OFFER_CANCELLED` (a cancelled record can be revived) or a date in the past | Reason present; record not `JOINED`. A repeat call is not blocked |
| Approval | None | None |
| Records updated | Joining: `status=POSTPONED`, `revisedJoiningDate`, `postponementReason`, `remindersSent=[]` | Joining: `status`, `notJoinedReason`. Application: `stage = NO_SHOW` or `WITHDRAWN`, exit fields. Offer: `WITHDRAWN` + reason. Requirement counters refreshed |
| Status changes | → `POSTPONED`. Readiness roll-ups then stop moving the status (POSTPONED is not "movable", `:4347`) | → terminal |
| Notifications | **None** | `candidateNoShow` (WARNING) → recruiter, requesting manager, HOD, HR Manager, HR Head (`:4640-4656`) |
| Next stage | The cron reminder ladder restarts from the new date | The vacancy reopens through recomputed counters |
| Exceptions | `closeRequirement` ignores POSTPONED joinings as blockers (`:1753`) | No offer re-issue path |

##### C. Onboarding

| Row | Detail |
|---|---|
| Who initiates | `Joining.Manage Onboarding` (others see disabled ticks) |
| Information | Tick or untick per step |
| Validations | Record exists. Nothing else (a non-JOINED record can technically be ticked through the service) |
| Approval | None |
| Records updated | `joiningRecords.onboarding.{step}`; `hrActivities` entry with old/new value (`:4673-4687`) |
| Status changes | None (no "onboarding complete" state) |
| Notifications | None |
| Next stage | None. The dialog shows "N of M steps done" (`joining-panel.tsx:534-539`) |
| Exceptions | Generic error toast |

##### D. Employee creation (inside `confirmJoining`)

| Row | Detail |
|---|---|
| Who initiates | The same click as A |
| Information | Joining record + candidate (`email, mobile, dateOfBirth, gender, pan`) + dialog extras |
| Validations | Transaction re-reads **only** the requirement (`:4415-4417`), not the joining record |
| Approval | None |
| Records created | `employees/<auto-id>` (fields in 8C.6). `hrCounters/<org>__employeeCode` incremented when the code was not typed |
| Records updated | `joiningRecords` (`JOINED`, `actualJoiningDate`, `employeeId`, `employeeCode`, `employeeCreatedAt`, `onboarding.employeeMasterCreated=true`, `confirmedBy*`) and `hrRequirements.joinedCount` in the same transaction. Then outside it: application, candidate, activity, notification, counter refresh |
| Status changes | `employees.status = 'Active'`; no `employmentState` |
| Notifications | As in A |
| Next stage trigger | **None automatic.** No login, no greytHR, no payroll/attendance |
| Exceptions | If the live rules refuse the `employees` write, the whole transaction fails — Not verified at runtime |

```mermaid
stateDiagram-v2
    [*] --> DOCUMENTS_PENDING: offer accepted (acceptOffer / api/hr/offer)
    DOCUMENTS_PENDING --> CONFIRMATION_PENDING: mandatory docs settled (refreshJoiningDocumentState)
    CONFIRMATION_PENDING --> DOCUMENTS_PENDING: doc rejected / re-upload
    DOCUMENTS_PENDING --> POSTPONED: postponeJoining
    CONFIRMATION_PENDING --> POSTPONED: postponeJoining
    POSTPONED --> POSTPONED: postpone again
    DOCUMENTS_PENDING --> JOINED: confirmJoining (if block setting off)
    CONFIRMATION_PENDING --> JOINED: confirmJoining
    POSTPONED --> JOINED: confirmJoining
    DOCUMENTS_PENDING --> NOT_JOINED: markNotJoined
    CONFIRMATION_PENDING --> OFFER_CANCELLED: markNotJoined
    POSTPONED --> NOT_JOINED: markNotJoined
    NOT_JOINED --> POSTPONED: service allows (UI hides)
    JOINED --> [*]
    note right of CONFIRMATION_PENDING: CONFIRMED exists in the type but is never written
```

---

#### 8C.5 End-to-end flow: what exists vs gaps

```mermaid
flowchart TD
    A["Offer ACCEPTED<br/>acceptOffer / POST api/hr/offer"] --> B["joiningRecords DOCUMENTS_PENDING<br/>HR-JON number"]
    A --> C["preJoining checklist<br/>generatePreJoiningChecklist"]
    C -->|verify/waive| B2["documentsReady roll-up"]
    B2 --> B
    CR["Cron GET api/hr/sla 01:00<br/>staff reminders only"] -.-> B
    B -->|Postpone / Not joined / Cancel| X["POSTPONED / NOT_JOINED / OFFER_CANCELLED<br/>application + offer updated"]
    B -->|"Confirm Joining"| D["confirmJoining transaction"]
    D --> E["employees/auto-id<br/>employeeId = employeeNo = code"]
    D --> F["hrCounters employeeCode++"]
    D --> G["joiningRecords JOINED<br/>requirement joinedCount+1"]
    G --> H["application JOINED, candidate.employeeId"]
    G --> O["Onboarding checklist<br/>manual ticks only"]
    O -.->|"appLoginCreated tick"| L1["NOT IMPLEMENTED:<br/>automatic login creation"]
    O -.->|"payroll / attendance / email ticks"| L2["NOT IMPLEMENTED:<br/>payroll, attendance, official email"]
    E -.-> GH1["NOT IMPLEMENTED:<br/>create employee in greytHR"]
    MAN["HR keys joiner into greytHR by hand<br/>outside the app"] --> GHS["greytHR"]
    GHS -->|"GET roster, categories, work, separation<br/>hourly tick, schedule off by default"| SYNC["runGreytHRSync"]
    SYNC --> M["employees/greytHR-numeric-id<br/>(a second document for the same person)"]
    E -. "no stored link, no reconciliation" .- M
    M --> LINK["auto-link users by employeeId/email"]
    U["Access Mgmt Add User<br/>POST api/create-user"] --> LINK
    M --> U
    E -.->|"employmentState missing: not offered"| U
    classDef gap fill:#fde2e2,stroke:#c0392b,color:#7b1d1d;
    class L1,L2,GH1 gap;
```

---

#### 8C.6 What `confirmJoining` writes to `employees` and how it collides with other writers

`transaction.set(employeeRef, …)` at `hr-requirement-service.ts:4435-4466` — Confirmed (code):

| Field | Source |
|---|---|
| `employeeId`, `employeeNo` | Employee code (typed or `E10001`-style) |
| `name, department(name), departmentId, designation, grade, projectId, projectName, locationId, location, reportingToId (app user id), reportingToName, employmentType, ctc` | Joining record (copied from the offer) |
| `email, phone, dateOfBirth, gender, pan` | Candidate document |
| `status: 'Active'`, `dateOfJoin` | Constant / dialog |
| `organizationId, sourceCandidateId, sourceRequirementId, sourceRequirementNumber, sourceJoiningRecordId` | Provenance |
| `bankAccountNumber, bankIfsc, pan, uan, address` | Dialog `employeeExtras`, spread **after** all of the above (`:4464`) |
| `createdAt/By/ByName` | `withCreateAudit` |

The four writers to `employees` and their id schemes — Confirmed (code):

| Writer | Doc id | `employeeId` field | Reporting field | Sensitive data |
|---|---|---|---|---|
| HR `confirmJoining` | auto id (`:4427`) | employee code | `reportingToId` = user id | Top-level bank/PAN/UAN/address/CTC |
| greytHR sync | greytHR numeric id (`greythr-sync-service.ts:1042`) | same numeric id (`greythr.ts:1937`) | `reportingManagerEmployeeId` = greytHR id (`:953`) | `employeeSensitive/{id}` (bank, pf.uan…) |
| `/employee/manage` Add | `employeeNo` (`manage/page.tsx:326`) | `employeeNo` | none | none |
| `sync-salary-flow` | auto id (`sync-salary-flow.ts:194`) | employee number + `salaryMonth` | none | Salary lines (filtered out by `isEmployeeMasterRecord`, `greythr.ts:3747-3753`) |

Consequences (Inferred from the code above):
- **Manage Employee cannot edit or delete HR-created employees.** Edit and delete target `employees/{row.employeeId}` (`manage/page.tsx:351, 368, 379`), but the row id is the code (`roster/route.ts:147`), not the auto doc id. The page's own comment (`manage/page.tsx:319-325`) names exactly this mismatch as the cause of failed writes.
- **The same person exists twice once greytHR has them.** The sync never looks up by `employeeNo` (`greythr-sync-service.ts:595`). A full resync lists HR-created docs as "exist here but were not returned by greytHR", flagged and left alone (`:725-755`).
- `candidate.employeeId` holds the Firestore doc id (`hr-requirement-service.ts:4496`), while `users.employeeId` holds the greytHR numeric id (`greythr-linking.ts`, `create-user/route.ts:259`). So `employeeId` means three different things across the app.

---

#### 8C.7 greytHR integration in detail

##### Authentication — Confirmed (code)
- **OAuth2 client-credentials-style token:** `POST https://{GREYTHR_DOMAIN}/uas/v1/oauth2/client-token` with HTTP Basic `GREYTHR_USERNAME:GREYTHR_PASSWORD` (`greythr-client.ts:139-176`).
- Cached at module scope until `expires_in − 120 s`; concurrent callers share one in-flight request (`:120-183`). A 401 invalidates the cache and retries (`:262-266`).
- Every API call goes to base `https://api.greythr.com` (`:72`) with headers `ACCESS-TOKEN` and `x-greythr-domain` (`:239-243`).
- Env var names: `GREYTHR_USERNAME`, `GREYTHR_PASSWORD` (required — `greytHRConfig` throws without them, `:99-110`), `GREYTHR_DOMAIN` (optional; the code falls back to the tenant host constant at `:70`), `CRON_SECRET` (optional).
- The legacy flows repeat the token call with a hard-coded tenant host (`sync-salary-flow.ts:40-69` and the other three flows).
- `docs/greythr-integration.md` §2 says a former hard-coded credential remains in git history and should be rotated — Not verified.

##### Endpoints called (every one; none create or modify greytHR data) — Confirmed (code)

| Method + path | Purpose | Code |
|---|---|---|
| POST `/uas/v1/oauth2/client-token` (tenant host) | Token | `greythr-client.ts:148` |
| GET `/employee/v2/employees` (`state=ALL` and `state=CURRENT`, `modifiedSince`) | Roster | `:362-390`, `greythr-sync-service.ts:386-390`, `greythr-live-roster.ts:72` |
| GET `/employee/v2/employees/separation` | Exit / resignation | `:391-397` |
| GET `/employee/v2/employees/categories?descRequired=true` | Designation, department, location, grade, company, project name/division, cost centre, employee type | `:409-418` |
| GET `/employee/v2/employees/work` | Confirmation date, notice period | `:420-428` |
| POST `/hr/v2/lov` (body = LOV keys) | Read-only reference lists | `:442-450, 481-490` |
| GET `/employee/v2/employees/{profile, personal, org-tree, qualifications, assets, statutory/india, bank, pf, passport, visa}` | Detail groups | `:505-556` |
| GET `/employee/v2/employees/addresses/{type}`, `/identities/{code}` | Restricted detail | `:564-600` |
| GET `/employee/v2/emp-docs/{id}[/{categoryId}]` and the file download | Documents proxy | `:620-660` |
| GET `/leave/v2/employee/years/{year}/balance` (+ per-employee variant for type names) | Leave balances | `:698, 715` |
| GET `/attendance/v2/employee/insights`, `/attendance/v2/employee/muster`, `/attendance/v2/employee/{id}/muster` | Attendance summary and daily swipes | `:740, 772, 792` |
| GET `/employee/v2/employees/{id}` (+ `/separation`, `/work`, `/categories`, detail paths, `/bank`, `/pf`) | Single-employee live refresh (Add User, profile) | `:825-870, 921-1000, 1084-1110` |
| GET `/payroll/v2/employees/salary/statement/{month}` | Legacy salary sync | `sync-salary-flow.ts:77` |
| GET `/employee/v2/employees/categories` (legacy positions flow) | `employeePositions` | `get-all-employee-positions-flow.ts:113` |

**Create/update in greytHR: none.** `RequestOptions.method` is typed `'GET' | 'POST'` (`greythr-client.ts:203`), and the only POSTs are the token call and the LOV read. No PUT, PATCH or DELETE string exists in any greytHR file.

##### Topic-by-topic

| Topic | What the code does | Evidence |
|---|---|---|
| Triggers | (1) Manual: `POST /api/greythr/sync` `{action:'run'/'preview', fullResync, units}` from `/employee/sync`. (2) Scheduled: `GET /api/greythr/sync` tick → `dueSyncUnits(settings)`, which runs due units only. Callers: `.github/workflows/greythr-sync.yml` (`*/5`), `vercel.json` (`5 * * * *`, inert on App Hosting), `setup-cloud-scheduler.sh`. Automatic schedule off by default. (3) Legacy server actions on the category, positions and salary screens | `sync/route.ts:140-203, 221-303`; `greythr.ts:2244-2249` |
| Employee number allocation | None. The app reads greytHR's `employeeNo` (`greythr.ts:1938`). HR codes come from `hrCounters` with no coordination | 8C.3 Card 5 |
| Field mapping greytHR → `employees` | `employeeId, employeeNo, name, email(lowercased), phone, status (from employment state), department, designation, dateOfJoin, leavingDate (= derived exitDate), dateOfBirth, gender, employmentState, greytHRCurrent, employmentType, employmentTypeCode, employmentStateReason, exitDate, resignationDate, location, grade, company, projectName, projectDivision, costCenter, employeeType, categories{}, confirmDate, noticePeriodDays, greytHRLastModified, syncedAt`, plus the operational detail (`nickname … reportingManagerEmployeeId/Name, emergencyContact*, qualifications, assets`) merged on | `greythr.ts:1919-1977, 933-960`; written `greythr-sync-service.ts:1041-1045` (merge) |
| Category mapping | Category values resolved by **description** at today's effective date (`resolveAllCategoriesAt`). Masters upserted into `categories/{categoryDocId}` from the LOV (`source:'lov'`), plus values derived from employees for categories the LOV omits (`source:'employees'`). Stale values kept. Full effective-dated history in `employeePositions/{employeeNo}` | `greythr-sync-service.ts:987-1035, 630-647`; `sync-categories-flow.ts:80-179` |
| Reporting manager | From `org-tree` via `resolveReportingManager` → `reportingManagerEmployeeId/Name`. The run counts resolved managers. Never mapped to HR's `reportingToId` | `greythr.ts:940, 953`; `greythr-sync-service.ts:546, 601`; tests `greythr-domain.test.mjs:1524-1646` |
| Salary / statutory | Statutory, identities, bank/PF/ESI, addresses and passport/visa go to `employeeSensitive/{id}`. All **off by default** (`greythr.ts:281-402`, `defaultEnabled:false`); read gated by `Employee.Personal Data`. Salary only through the legacy `syncSalary` action, written into `employees` | `greythr-sync-service.ts:610-628`; `sync-salary-flow.ts:181-203` |
| Duplicate prevention | Mirror upsert keyed by greytHR id (idempotent). Users: duplicate emails and duplicate claimed employee ids are both dropped from matching and reported. Linking: one transaction per link checks for a competing claim. **No duplicate check between HR-created and greytHR records** | `greythr-sync-service.ts:503-517`; `greythr-link-service.ts:243-290` |
| Sync status tracking | `greythrSyncRuns/{ISO-trigger}` (counts, warnings, up to 300 outcomes, error); `settings/greythrSync` (`lastRunAt`, `lastSuccessfulRunAt` watermark, `baselineCompletedAt`, `mirrorVersion`, per-unit `unitRuns`); `greythrSyncReviews`; `GET ?report=1` exposes it all plus a mirror count and the roster snapshot meta | `greythr-sync-service.ts:1278-1330`; `sync/route.ts:73-131` |
| Error handling | Missing creds → fail fast. Detail groups, leave, attendance, linking and the roster snapshot fail as **warnings**, not run failures. A thrown error sets `run.ok=false, run.error`. The watermark advances only on success when the roster ran. The scheduled-tick wrapper returns a JSON 500 | `:372-373, 394-403, 794-798, 1217-1221, 1275-1277, 1292-1306`; `sync/route.ts:199-203` |
| Retry | HTTP: 4 attempts, exponential backoff, honours `Retry-After` for 429/5xx, network errors retried, 401 re-tokens once. 120 ms gap between pages; page cap 200 with a `complete` flag. Run level: no retry; the next tick re-evaluates | `greythr-client.ts:194-337` |
| Login safety | Exit policy `Flag for review` (default) / `On last working day` / `On resignation`. The last administrator is never deactivated. The sync only reverses its own deactivations (`deactivatedBy:'greythr-sync'`). Protected user fields are asserted absent before commit | `greythr-sync-service.ts:651-693, 1056-1092`; `greythr-linking.ts:52-136` |
| Integration logging | Run records (above), `greythrLinkAudit` (append-only), console errors. HR joining actions never log anything about greytHR | as cited |

##### greytHR routes and checks — Confirmed (code)

| Route | Method | Check |
|---|---|---|
| `/api/greythr/sync` | GET `?report=1` | `Settings.Employee Management.View` |
| `/api/greythr/sync` | GET (tick) | `CRON_SECRET` bearer **only if the secret is set** (`sync/route.ts:58-66`) |
| `/api/greythr/sync` | POST test-connection / review / save-settings / run, preview | View / Edit / Edit / `Sync from GreytHR` |
| `/api/greythr/link` | GET / POST | `Settings.User Management` View / (`Link greytHR` or `Edit`) |
| `/api/greythr/employees` | GET | `canUseEmployeePicker` (Employee Management View or User Management Add) |
| `/api/greythr/employees/[employeeId]` | GET | `canViewEmployeeProfile`; restricted groups only with `Employee.Personal Data.View` |
| `/api/greythr/employees/{roster,current,leave,attendance,reporting}` | GET | `Settings.Employee Management.View` |
| `/api/greythr/employees/swipes` | GET / POST | View / `Sync from GreytHR` |
| `/api/greythr/documents` | GET | `Employee.Documents.View`, plus `Download` for files |
| Server actions `syncSalary`, `syncGreytHRCategories`, `getAllEmployeePositions` | action POST | **None on the server** |

---

#### 8C.8 Tests (read, not run)

| Test file | Count | Relevant assertions |
|---|---|---|
| `tests/hr-domain.test.mjs` | 73 | `summarizeRequirementFill` balances (`:93-134`; `:107-117` assumes `offerAcceptedCount` excludes joined people); `JOINED` cannot be set by a stage move (`:507-510`); readiness counts mandatory documents only, and an empty checklist is not ready (`:654-677`); the T-7/T-3/T-1/T-0 ladder fires once each (`:679-685`); a confirmed joining blocks closure (`:730`) |
| `tests/hr-in-flight.test.mjs` | 5 | `guardInFlight` shares identical concurrent calls within one process only |
| `tests/hr-field-control.test.mjs` | 13 | Form-field control (locked/required/hidden) |
| `tests/greythr-domain.test.mjs` | 263 `test(` | Employment-state derivation, placeholder exit dates, category resolution, exit policies, last-admin guard, reverse-own-only, vanished employee flagged, `modifiedSince` format, duplicate email links to nobody, `buildCategoryIdMaps`/`buildCategoryWriteBody` (`:916-990`), salary row is not an employee (`:1479-1510`), org-tree manager resolution (`:1524-1646`) |
| `tests/greythr-linking.test.mjs` | 36 | Protected-field assertion, owned-field filter, normalisers, match ranking, conflicts, duplicate employee numbers, bulk plan, audit ids |
| **Missing** | — | No tests for `confirmJoining`, `nextEmployeeCode`, `postponeJoining`, `markNotJoined`, `updateOnboardingStep`, the SLA route, or any HR-to-greytHR reconciliation |

---

#### 8C.9 Issues

##### Bugs and inconsistencies

| # | Location | Issue → impact | Severity |
|---|---|---|---|
| B1 | `hr-requirement-service.ts:4396, 4413-4485`; `firestore.rules:1466` | The JOINED check runs outside the transaction, the joining record is not re-read inside it, and the rule allows JOINED→JOINED. Two users confirming at once create two employees and two codes | Med |
| B2 | `:398-412, 4419-4420` | Employee code (auto or typed) is never checked for uniqueness against `employees` or greytHR numbers. Duplicate employee codes are possible | Med |
| B3 | `:4427` vs `employee/manage/page.tsx:351,368,379` | HR-created employees have an auto doc id but `employeeId` = code. Edit and Delete on Manage Employee fail for them | Med |
| B4 | `greythr-sync-service.ts:562-608, 725-755` | The sync matches by greytHR id only. A joiner later keyed into greytHR becomes a second `employees` doc; the HR record is flagged as missing from greytHR on every full resync | Med |
| B5 | `:4487-4500` (offer untouched), `:1967`, `hr-policy.ts:736`, `:1997` | Joined candidates' offers stay `ACCEPTED`, so they count in both joined and offerAccepted. `uncoveredBalance` is under-stated and the recruiting status is inflated | Med |
| B6 | `joining-panel.tsx:324-338`; `permissions.ts:384` | Did-not-join and Cancel are gated on `Postpone`. `Mark Not Joined` and `Create Employee` are never enforced, so the permission matrix misleads | Low |
| B7 | `:4570, 4603` | Postpone and not-joined only refuse `JOINED`. A cancelled joining can be revived to POSTPONED and not-joined can repeat (the service does not enforce the UI's rules) | Low |
| B8 | `:4339-4344` vs `sla/route.ts:256-261,295-299` vs `joining-panel.tsx:621-629` | Readiness is computed three ways (level-based without deleted rows; `mandatory` flag with deleted rows; `mandatory` flag). The cron overwrites `documentsReady`, which the confirm gate reads (`:4402`) | Low/Med |
| B9 | `:4487-4527` | Application, candidate, activity and notification writes come after the transaction with no compensation. A failure leaves the employee created and the application not JOINED | Low |
| B10 | `joining-panel.tsx:169-174` | `remindersDue` is computed from hard-coded `[7,3,1,0]` and never rendered (dead code; ignores settings) | Low |
| B11 | `:1753` | Closure treats POSTPONED joinings as not upcoming, so a requirement can close with a joiner still expected | Low |
| B12 | `:4441-4454` vs `greythr.ts:953` | Reporting manager stored as `reportingToId` (user id) by HR and `reportingManagerEmployeeId` (greytHR id) by the sync. Consumers reading one shape miss the other | Low |
| B13 | `greythr.ts:1321, 4098-4126`; `api/greythr/employees/route.ts:281-284` | HR-created employees have no `employmentState` → `Unknown` → never offered in Add User. The "App login created" step needs manual user entry | Low |
| B14 | `sync-salary-flow.ts:190-203` | Monthly salary rows go into `employees` (documented). The master collection is polluted; other readers must filter it | Low |
| B15 | `hr-policy.ts:529-540` | `CONFIRMED` status is never written, yet dashboards and readiness logic branch on it | Low |

##### Security concerns (no secrets reproduced)

| # | Location | Concern → impact | Severity |
|---|---|---|---|
| S1 | `src/ai/actions.ts:51-53` → `sync-salary-flow.ts:110-226` | `'use server'` action `syncSalary` has no server-side auth, runs on the Admin SDK and **returns every employee's gross/net/salary lines**. The gate is client-side only (`employee/salary/page.tsx:137,215-225`). Anyone holding the action id could read payroll (exploitability Not verified at runtime) | High |
| S2 | `src/ai/actions.ts:31-37` | `syncGreytHRCategories` and `getAllEmployeePositions` are also unauthenticated Admin-SDK writers and readers (org structure exposed; writes can be triggered) | Med |
| S3 | `hr-requirement-service.ts:4456, 4464`; `greythr-sync-service.ts:149-154` | Confirm writes bank account, IFSC, PAN, UAN, address and CTC into `employees`, which the code describes as readable by every signed-in user. This bypasses `employeeSensitive` and HR control rule 63.12 (CTC masking) | Med |
| S4 | `sla/route.ts:55-58`; `greythr/sync/route.ts:58-66` | Cron endpoints are open when `CRON_SECRET` is unset; the design doc says it is set nowhere (Not verified). Anyone can trigger reminder/escalation sends or sync runs, and a sync can deactivate logins under a strict exit policy | Med |
| S5 | `:4464` | `employeeExtras` (`Record<string, unknown>`) is spread after the core and provenance fields, so a crafted browser call can overwrite `organizationId/status/source*`. Only the unseen live `employees` rule can stop it | Low |
| S6 | `hr-requirement-service.ts:4427-4466` (browser SDK) | Employee master creation depends on a live `employees` rule absent from the repo (memory: the repo rules file is partial) | Low (unknown) |

##### Missing / incomplete

- greytHR employee creation or write-back of any kind (Card 8).
- A stored link between a joining or HR employee and greytHR (`greytHREmployeeId`/`employeeNo` reconciliation job, or a matching step at sync time).
- Automatic login creation at joining. Onboarding steps are only tick boxes (email, attendance, payroll, hierarchy, induction).
- Candidate-facing joining reminders; a notification on postpone.
- Employee-code uniqueness validation; a "next code" preview from the real counter (the placeholder shows the configured start, not the counter, `joining-panel.tsx:791`).
- A server-side transition guard for every joining status; enforcement of `Mark Not Joined` and `Create Employee`.
- Service tests for the joining and employee-creation write paths.

---

#### 8C.10 Could not determine

| Item | Why |
|---|---|
| Whether `confirmJoining` succeeds in production | The live Firestore rule for `employees` is not in the repo (Not verified at runtime) |
| Whether `/api/hr/sla` is scheduled at all | `setup-cloud-scheduler.sh` defines `hr-sla`, but `docs/greythr-integration.md` §6 says only the greytHR sync is called (by GitHub Actions); live Cloud Scheduler state unknown |
| Whether `CRON_SECRET` is configured in App Hosting | `apphosting.yaml` mentions it only in comments (`:122`); secret store not inspected |
| Whether the greytHR automatic schedule and sensitive detail groups are enabled | Stored in `settings/greythrSync` (live data) |
| Whether HR manually re-uses the HR employee code as the greytHR employee number | Operational practice; this alone decides whether the roster's `employeeNo` overlay ever matches |
| How many duplicate employee docs exist (HR auto-id vs greytHR id) | Requires a production read (blocked by policy) |

---

## 9. HR settings analysis

Scope: every setting reachable from **HR Settings** (`/hr/settings`), the `HrSettings` type and its defaults, how settings are loaded, merged, sanitised and saved, every consumer (browser service, React screens, Admin-SDK API routes, cron), and the permission and Firestore-rule model around them. HEAD `e75c8842`, read-only static analysis on 2026-12-19.

**Evidence labels.** **Confirmed (code)**: read in source at the cited `path:line`. **Inferred**: follows from the code but was not traced end to end. **Not verified at runtime**: depends on the saved production document `hrSettings/{orgId}`, live Firestore rules, environment variables or role data, none of which were visible. Every "Default" below is the shipped default, not the production value.

Paths are repo-relative. `svc` = `src/lib/hr-requirement-service.ts`, `req` = `src/lib/hr-requirement.ts`, `pol` = `src/lib/hr-policy.ts`, `hub` = `src/components/hr/settings-hub.tsx`.

---

### 9.1 Architecture at a glance

| Aspect | What exists | Evidence |
|---|---|---|
| Storage | One Firestore document per organisation: `hrSettings/{organizationId}` (`HR_COLLECTIONS.settings = 'hrSettings'`). Every section (general, approvals, sla, compensation, offers, documents, interviews, notifications, referrals, masters, fields) lives in that one document. | `req:88-118` (116), `req:1163-1318` **Confirmed** |
| Type | `interface HrSettings` with 11 sections plus `organizationId`. | `req:1163-1318` **Confirmed** |
| Defaults | `DEFAULT_HR_SETTINGS` composed from per-area constants (`DEFAULT_GRADES`, `DEFAULT_HR_APPROVAL_RULES`, `DEFAULT_SLA_TARGETS`, `DEFAULT_OFFER_LETTER_TEMPLATE`, `DEFAULT_DOCUMENT_PORTAL_SETTINGS`, `DEFAULT_INTERVIEW_EMAIL_SETTINGS`, ...). | `req:1533-1631` **Confirmed** |
| Client load | `loadHrSettings(orgId)`: one `getDoc`, then each section is merged **one level deep** over defaults. Five sub-objects get dedicated sanitisers (offer letter, appointment letter, offer email, appointment email, document portal, interview email); the Office Hub interview block and masters get custom mergers; `fields` is copied **unsanitised**. | `svc:172-208`; `interviewOfficeHubOverDefaults` `svc:221-249`; `mastersOverDefaults` `svc:256-265`; `savedApprovalActions` `svc:271-276` **Confirmed** |
| Client cache | `useHrConfig()` loads settings once per mount (no live listener) together with departments, projects, users and employee facts; a refused read silently falls back to `DEFAULT_HR_SETTINGS`. Every service transition re-reads the document itself (`loadHrSettings` is called at ~30 sites in `svc`). | `src/components/hr/use-hr-config.ts:67-143` (103) **Confirmed** |
| Save | `saveHrSettings(orgId, patch, actor, paths)`: browser-SDK `setDoc(..., { mergeFields: [...paths, 'organizationId', 'updatedBy', 'updatedByName', 'updatedAt'] })`. Each named path is replaced **whole** (not deep-merged). Then `logHrActivity` writes the full patch as `newValue` into `hrActivities`. No API route; no server-side validation. | `svc:289-309` **Confirmed** |
| Save granularity | Per section. `save(section)` writes `draft[section]` whole (`paths=[section]`). Special cases: Approvals tab writes `approvals` + four nested paths (`HR_APPROVAL_SETTINGS_PATHS`); Form fields writes `fields` after `compactHrFieldOverrides`; offer email / offer letter / appointment letter / appointment email write `offers.email`, `offers.letter`, `offers.appointmentLetter`, `offers.appointmentEmail`. | `hub:92-112`, `hub:275-292`, `hub:303-305`, `hub:565`, `hub:577`, `hub:589-613`; `settings-approvals.tsx:63-69` **Confirmed** |
| Page | `src/app/(protected)/hr/settings/page.tsx` renders `HrSettingsHub` (client component). 14 tabs: general, masters, approvals, fields, compensation, sla, offers, letter, appointment, documents, interviews, referrals, notifications, deleted. URL hash selects tab. | `hub:60-70`, `hub:140-156` **Confirmed** |
| View gate | Layout: `View Module` on `HR & Recruitment` plus `View` on `HR & Recruitment.Settings` (sidebar-derived page gate). Component: `permissions.can('View','Settings')`, else `HrAccessDenied`. Client-side only. | `src/components/hr/module-layout-shell.tsx:88,120-129,151-190`; `hub:122` **Confirmed** |
| Edit gate | UI: `permissions.can('Edit','Settings')` controls every input and Save button. Rule: `hrHolds('Settings',['Edit']) && hrUser()`. | `hub:90`, `firestore.rules:1162` **Confirmed** |
| Granular permissions | `Settings` also declares `Manage Masters`, `Manage Approval Matrix`, `Manage CTC Rules`, `Manage SLA & Escalation`, `Manage Document Checklist`, `Manage Interview Forms`, `Manage Offer Templates`, `Manage Templates`, `Manage Notifications`, `Manage Permissions`. **None is checked anywhere in HR** (grep finds them only in the registry; `access-control.ts:1723` uses some names for display synonyms only). | `src/lib/permissions.ts:388-402` **Confirmed** |
| Firestore rule (repo) | `match /hrSettings/{organizationId} { allow get: if hrUser(); allow create, update: if hrHolds('Settings',['Edit']) && hrUser() && request.resource.data.get('organizationId','') == organizationId && (resource == null \|\| hrStamped()); }`. No `list`, no `delete`. `hrUser()` = holds `View Module`; `hrStamped()` = `updatedBy` unchanged or equals caller's `users` id. Listed in `ownRules` so the catch-all skips it. | `firestore.rules:1160-1165`, helpers `1075-1081`, `1123-1126`, list `131` **Confirmed**; live rules **Not verified at runtime** (repo rules are known to be partial) |
| Organisation scoping | Client: `hrOrganizationId(user) = user.organizationId \|\| 'default'`. Server readers use `record.organizationId \|\| 'default'`. The rule checks only that the document's `organizationId` field equals its id; it does **not** check the caller belongs to that organisation (comment: "Organisation is not checked: `userPermissions` does not carry it"). Practically single-tenant (`'default'`). | `use-hr-config.ts:53-55`; `src/app/api/hr/sla/route.ts:128,241`; `src/lib/hr-offer-server.ts:41,108`; `src/lib/hr-document-portal-server.ts:405`; `src/lib/hr-interview-email-server.ts:55`; `firestore.rules:~1070` **Confirmed** |
| Audit | Each save appends an `hrActivities` entry (`entityType:'settings'`, `action:'Settings updated'`, `newValue: patch`) and, via `hr-audit.ts`, a central `userLogs` event. | `svc:301-308`, `svc:429-460` **Confirmed** |

#### How settings reach server code (Admin SDK)

There is **no shared server-side loader**. Each server reader fetches `hrSettings/{orgId}` itself and applies its own merge rules.

| Server reader | Fields read | Own merge or fallback | Evidence |
|---|---|---|---|
| `GET /api/hr/sla` (daily cron) | `sla.targets`, `sla.pauseOnHold`, `sla.escalationLadder`, `sla.escalationEnabled`, `documents.reminderDays`, `notifications.*` | Targets spread over defaults; **an empty ladder falls back to `DEFAULT_ESCALATION_LADDER`**; **empty `reminderDays` falls back to `[7,3,1,0]`**; booleans `!== false` | `src/app/api/hr/sla/route.ts:65-80` **Confirmed** |
| `loadIssuedOfferLetter` / `loadIssuedAppointmentLetter` | `offers.letter`, `offers.appointmentLetter` (via `sanitizeOfferLetterTemplate`); returns raw settings to callers | Sanitiser | `src/lib/hr-offer-server.ts:36-52, 103-123` **Confirmed** |
| `POST /api/hr/offer/email` | `offers.email` (`sanitizeOfferEmailSettings`), `offers.enableCandidatePortal` | Sanitiser | `src/app/api/hr/offer/email/route.ts:77-78` **Confirmed** |
| `POST /api/hr/appointment/email` | `offers.appointmentEmail` (`sanitizeAppointmentEmailSettings`) | Sanitiser | `src/app/api/hr/appointment/email/route.ts:77` **Confirmed** |
| `POST /api/hr/offer` (candidate portal accept/decline) | `offers.requireSignedCopy`, `documents.checklist`, `documents.portal` | Raw doc; **empty checklist falls back to `DEFAULT_DOCUMENT_CHECKLIST`** | `src/app/api/hr/offer/route.ts:196-200, 274, 305-306` **Confirmed** |
| `loadPortalSettings` (all `/api/hr/documents/*` routes) | `documents.portal`, `documents.checklist` | Sanitiser; **empty checklist falls back to default** | `src/lib/hr-document-portal-server.ts:399-414` **Confirmed** |
| `interviewGuestRenderer` (called from `office-hub-server.ts:400`) | `interviews.email` | Sanitiser | `src/lib/hr-interview-email-server.ts:48-60` **Confirmed** |

The browser service (`svc`) handles every other setting through `loadHrSettings`. It runs under the signed-in user's Firestore rules, so all its "enforcement" is client code.

---

### 9.2 Tab 1: General (`hub:159-252`, section key `general`, saved whole)

| Setting | What it controls | Stored at | Default | Consumed by | Affects behaviour? | Status |
|---|---|---|---|---|---|---|
| `requireJustificationForNewPositions` | Headcount-adding types (New Position, Additional Manpower, Expansion, Management Requirement) must have a business justification | `general.requireJustificationForNewPositions` | `true` (`req:1536`) | `requirement-form.tsx:444` (UI requirement); `validateRequirementInput` `svc:653-658` (skipped if HR hid `businessJustification`) | Yes: save throws without it | FULLY IMPLEMENTED |
| `blockAboveSanctionedStrength` | Refuses submission when the requirement exceeds manpower-plan sanctioned strength (otherwise routes up) | `general.blockAboveSanctionedStrength` | `false` (`req:1537`) | `submitRequirement` path `svc:1051-1055` | Yes: submit throws | FULLY IMPLEMENTED |
| `warnOnDuplicateRequirement` | Advisory duplicate list on the requirement form | `general.warnOnDuplicateRequirement` | `true` (`req:1538`) | `requirement-form.tsx:517-529` | Yes, UI advisory only (by design) | FULLY IMPLEMENTED |
| `allowEmergencyRequirements` | Whether type "Emergency Requirement" may be saved | `general.allowEmergencyRequirements` | `true` (`req:1539`) | `svc:660-662` only | Partly: the form still offers the type (`pol:105`); refused only at save | PARTIALLY IMPLEMENTED |
| `defaultTargetClosureDays` | Label: "Default target closure (days)" | `general.defaultTargetClosureDays` | `30` (`req:1541`) | **None** outside `hub:191-203`. Target closure defaults to the priority's SLA days instead (`requirement-workspace.tsx:1165-1168`; field note `src/lib/hr-fields/requirement-actions.ts:20`) | No | CONFIGURATION ONLY |
| `autoExpireAfterDays` | Comment: requirement auto-expires N days past target closure | `general.autoExpireAfterDays` | `0` (`req:1173,1540`) | **None**; no UI field either | No | NOT IMPLEMENTED (type/default only) |
| `employeeCodePrefix` | Prefix of auto-allocated employee code at joining confirmation | `general.employeeCodePrefix` | `'E'` (`req:1542`) | `nextEmployeeCode` `svc:398-412` via `confirmJoiningUnguarded` `svc:4419-4425`; placeholder `joining-panel.tsx:791` | Yes | FULLY IMPLEMENTED |
| `employeeCodeStart` | First sequence number | `general.employeeCodeStart` | `10001` (`req:1543`) | `svc:405`: `counter.nextSequence \|\| format.start`, so it is used **only until counter `hrCounters/{org}__employeeCode` exists** | Partly: later edits ignored; the hub preview shows `prefix+padStart(start)` (`hub:244-247`), not the counter | PARTIALLY IMPLEMENTED |
| `employeeCodeWidth` | Zero-padding width | `general.employeeCodeWidth` | `5` (`req:1544`) | `svc:411` | Yes (the joining placeholder ignores padding, `joining-panel.tsx:791`) | FULLY IMPLEMENTED |

Employee code generation: allocated in the confirm-joining transaction from a per-organisation counter (`svc:403-410`). HR may type a code instead. **Inferred:** no check against codes already in the `employees` master (no lookup in `confirmJoiningUnguarded` `svc:4378-4425`).

---

### 9.3 Tab 2: Masters (`settings-masters.tsx`, section `masters`, saved whole)

Department, project and location are deliberately **not** HR masters. They come from the app-wide `departments`/`projects` collections (`req:1292-1302`; notice at `settings-masters.tsx:119-129`).

| Setting | What it controls | Stored at | Default | Consumed by | Affects behaviour? | Status |
|---|---|---|---|---|---|---|
| Grades | Grade picker; approval-rule grade condition options | `masters.grades` | 18 grades T1…M7 (`req:1349-1351`) | `requirement-form.tsx:1133-1137` (Select when non-empty); `manpower-planning.tsx:585`; `settings-approvals.tsx:407` | Yes | FULLY IMPLEMENTED |
| Senior-management grades | Puts a requirement into the `seniorManagement` approval condition | `masters.seniorManagementGrades` | `['M5','M6','M7']` (`req:1354`) | `isSeniorManagementGrade` `svc:317-318` → `approvalContextFor` `svc:822` → `scoreApprovalRule` `pol:~1296` | Yes: drives matrix routing | FULLY IMPLEMENTED |
| Designations | Suggestions (free text still allowed) | `masters.designations` | 58 EPC titles (`req:1356-1376`) | `requirement-form.tsx:1125`; `manpower-planning.tsx:579`; `candidate-database.tsx:897`; `agencies.tsx:536` (permitted roles) | Yes (suggestions) | FULLY IMPLEMENTED |
| Qualifications | Suggestions | `masters.qualifications` | 33 entries (`req:1378-1385`) | `requirement-form.tsx:1241`; `candidate-database.tsx:968` | Yes | FULLY IMPLEMENTED |
| Skills | Suggestions for 5 requirement skill fields + candidate skills | `masters.skills` | 45 entries (`req:1387-1397`) | `requirement-form.tsx:1320-1372`; `candidate-database.tsx:978` | Yes | FULLY IMPLEMENTED |
| Talent-pool categories | Category list for pool entries and candidate filters | `masters.talentPoolCategories` | 17 entries (`req:1321-1339`) | `talent-pool.tsx:69-71`; `candidate-database.tsx:173` | Yes | FULLY IMPLEMENTED |
| CTC bands `{grade,min,max}` | Annual CTC band per grade; drives `ctcAboveBand` at requirement creation, the selection compensation check and the offer-release gate | `masters.ctcBands` | `[]` (no shipped figures) (`req:1628`) | `ctcBandForGrade` `svc:312-315` → `svc:686-692` (requirement), `svc:2952-2960` (selection), `requirement-form.tsx:430` (band prefill), `selection-panel.tsx:412` | Yes. A grade with no band is not checked. A band typed on the requirement (`budget.bandMin/bandMax`) overrides the master (`svc:2953-2954`). | FULLY IMPLEMENTED |

Master behaviour notes (all **Confirmed**):
- A list saved empty, or never saved, reloads as the shipped list (`mastersOverDefaults` `svc:256-262`). HR cannot empty a master list. The card tip says so (`settings-masters.tsx:189`).
- "Add N suggested" re-adds missing shipped entries; "Sort A–Z" on all lists except grades (`settings-masters.tsx:263-281`).
- Band rows are not validated: min > max only shows "Below the minimum" (`settings-masters.tsx:388,424-425`) and saves as is. Duplicate grades are prevented in the picker (`:395`).
- CTC bands are shown to anyone with Settings › View. There is no `canViewSalary` check in `BandsCard` (`settings-masters.tsx:149,349-475`).

---

### 9.4 Tab 3: Approvals (`settings-approvals.tsx`, paths `approvals` + `compensation.approvalEnabled` + `compensation.approvalStages` + `offers.requireOfferApproval` + `offers.approvalStages`)

Save is blocked client-side when a switched-on approval has an empty or unresolvable chain (`settings-approvals.tsx:280-309`).

| Setting | What it controls | Stored at | Default | Consumed by | Affects behaviour? | Status |
|---|---|---|---|---|---|---|
| Requirement approval on/off | Off: a submitted requirement is approved on the spot | `approvals.enabled` | `true` (`req:1547`) | `svc:1057-1059` (`approveOnSubmission`); UI copy `requirement-form.tsx:296`, `requirement-workspace.tsx:909` | Yes | FULLY IMPLEMENTED |
| Approval matrix rules (conditions: requirement types, employment types, priorities, grades, departments, projects, senior mgmt, salary increase, CTC above band, within plan, above sanctioned, min positions, min annual cost; `active`; `order`; `fastTrack`; stages) | Which chain a requirement walks (most specific match wins) | `approvals.rules[]` | 8 rules `DEFAULT_HR_APPROVAL_RULES` (`req:1427-1518`) | `resolveRequirementApprovalChain` (`pol:~1330-1360`, skips `active===false` `pol:1344`) via `svc:1061-1065`; scoring `pol:1270-1325` | Yes | FULLY IMPLEMENTED |
| `fastTrack` flag on a rule | Marks a requirement "fast track" | `approvals.rules[].fastTrack` | `true` on "Critical hiring fast track" (`req:1444`) | Copied to requirement `svc:1103`; badge only (`approval-inbox.tsx:239`, `requirement-workspace.tsx:469`) | Partly: label only, no different processing | PARTIALLY IMPLEMENTED |
| Fallback chain | Used when no rule matches | `approvals.fallbackStages` | HOD → HR Head (`req:1521-1524`) | `svc:1064` | Yes | FULLY IMPLEMENTED |
| Stage approver definition (`assignmentType` User/Role/Department-map/Project-map/Reporting; `userIds`, `roles`, `assignmentMap`, `reportingSource`, `optional`) | Who approves each stage | in every chain | per defaults | `resolveStageApprovers` / `advanceApprovalStage` `svc:~930-1010` (optional skip `svc:938,999`) | Yes | FULLY IMPLEMENTED |
| Stage `tatHours` | Per-stage turnaround (business hours) | `…stages[].tatHours` | 8–72 h in defaults | **None in HR.** No deadline calculation in `svc`/`pol` (only the type comment `pol:1195-1196`) | No | CONFIGURATION ONLY |
| `defaultStageTatHours` | Turnaround for stages without one | `approvals.defaultStageTatHours` | `24` (`req:1550`) | **None** outside `settings-approvals.tsx:383-384` | No | CONFIGURATION ONLY |
| Stage `requireAll` | "Everyone must clear" stage | type only | — | **None**; no UI | No | NOT IMPLEMENTED (type only, `pol:1197-1198`) |
| Approver actions allowed | Buttons besides Approve (Approve With Condition, Send Back, Request Clarification, Delegate, Forward, Reject) | `approvals.actions` | all except Forward (`pol:1480-1482`; `req:1551`); legacy `allowDelegation/allowForward` honoured `svc:271-276` | `approval-inbox.tsx:149`; `svc:1251-1253` | Yes | FULLY IMPLEMENTED |
| Remarks required for | Actions needing a reason | `approvals.remarksRequiredFor` | Reject, Send Back, Request Clarification, Approve With Condition (`pol:1467-1469`) | `approval-inbox.tsx:406`; `svc:1254` | Yes | FULLY IMPLEMENTED |
| Skip self-approval | Drops the requesting manager from a stage's approvers | `approvals.skipSelfApproval` | `true` (`req:1553`) | `svc:993-995` | Yes | FULLY IMPLEMENTED |
| Compensation approval on/off | Off: an out-of-band selection is flagged but approved at the proposed CTC; HR may type the final CTC | `compensation.approvalEnabled` | `true` (`req:1562`) | `svc:2966`, `svc:3104-3108`, `svc:3491`; `selection-panel.tsx:102,430`; `pipeline-board.tsx:238`; `offer-panel.tsx:516` | Yes | FULLY IMPLEMENTED |
| Compensation chain | Stages for compensation approval | `compensation.approvalStages` | HR Head → Finance → Director (`req:1527-1531`) | `svc:2969-2983`, `svc:3214-3217` | Yes | FULLY IMPLEMENTED |
| Offer approval on/off | Off: offer approved at creation | `offers.requireOfferApproval` | `true` (`req:1569`) | `createOffer` `svc:3510-3521`; `offer-panel.tsx:619` | Yes | FULLY IMPLEMENTED |
| Offer chain | Stages for offer approval; an unresolved stage opens to holders of Offers › Approve | `offers.approvalStages` | HR Head (`req:1570`) | `svc:3510-3521` (`onGap:'open'`) | Yes | FULLY IMPLEMENTED |

Restore helpers: "Use the default chain" appears when a chain is empty (`settings-approvals.tsx:621-625`); "Load the default matrix" appears when there are no rules (`:976-980`). Default rules name roles `HR Head`, `Director HR`, `MD`/`ED`/`Managing Director`, `Finance Head`/`Finance`, `Director`, `Commercial Head`/`Project Head` (`req:1427-1518`). These match `users.role`; whether such roles exist is **Not verified at runtime**.

---

### 9.5 Tab 4: Form fields (field control)

**Mechanism (Confirmed).** Each form declares its fields once in `src/lib/hr-fields/*.ts` (`defineHrForm`). HR's choices are stored sparsely as `fields[formKey][fieldKey] = { visible?, required?, label?, help? }` (`src/lib/hr-field-control.ts:58-61`). `resolveHrField` applies three rules: a hidden field is never required; a `locked` field is always visible and required (label and help may change); a `noRequired` field can never be required (`hr-field-control.ts:64-74`). Forms read fields through `useHrFormFields` + `HrControlledField` (renders nothing when hidden; label, star and help (i)) and check `fields.missing(...)` before saving (`src/components/hr/hr-fields.tsx:25-79`). Save stores only real changes (`compactHrFieldOverrides` `hr-field-control.ts:140-160`, called at `hub:304`). Per-field reset and "Reset this form" exist (`settings-field-control.tsx:55-67,121-122`).

**Inventory.** 32 forms, 211 fields, **41 locked**, 36 `noRequired` (counted from `src/lib/hr-fields/*.ts`; registry `src/lib/hr-fields/index.ts:19-32`).

| Form key | Where used | Consumer (component) | Locked fields | Honoured? | Status |
|---|---|---|---|---|---|
| `manpowerPlan` | Manpower planning | `manpower-planning.tsx` | projectId, designation | Yes | FULLY IMPLEMENTED |
| `requirement` | New/edit requirement (≈55 fields) | `requirement-form.tsx`; **also re-checked in service** `validateRequirementInput` `svc:627-637` (`requirementFieldValues` `svc:582-621`) | departmentId, requirementType, replacementEmployeeId, designation, requestedQuantity, genderRequirementJustification | Yes, UI + service (service runs in browser) | FULLY IMPLEMENTED |
| `assignRecruiter`, `requirementHold`, `requirementClose`, `requirementCancel`, `recruitmentCost`, `jobDescription` | Requirement workspace dialogs | `requirement-workspace.tsx` (11 `missing()` calls) | primaryRecruiterId; hold reason; cancel reason; cost amount | Yes | FULLY IMPLEMENTED |
| `candidate`, `candidateDoNotHire` | Candidate database | `candidate-database.tsx`, `hr-fields.tsx` | name; DNH reason | Yes | FULLY IMPLEMENTED |
| `pipelineAddCandidate`, `screening`, `pipelineExit` | Pipeline board | `pipeline-board.tsx` (dynamic keys `:1136-1273`) | requirementId, candidateId; screening result | Yes | FULLY IMPLEMENTED |
| `interviewSchedule`, `interviewReschedule`, `interviewCancel` | Interviews | `interview-panel.tsx` | applicationId, scheduledAt, interviewerIds; reschedule scheduledAt+reason; cancel reason | Yes | FULLY IMPLEMENTED |
| `interviewFeedback` | My Interviews | `my-interviews.tsx:329-581` (ratings via dynamic keys) | recommendation, revisionReason | Yes | FULLY IMPLEMENTED |
| `selectionProposal`, `compensationDecision` | Selection | `selection-panel.tsx` | proposedCtc | Yes | FULLY IMPLEMENTED |
| `offer`, `offerAcceptance`, `offerDecline`, `offerWithdrawal` | Offers | `offer-panel.tsx` (signedOfferUrl forced visible+required when `requireSignedCopy`, `:717-719`) | offeredCtc, joiningDate; decline/withdraw reason | Yes | FULLY IMPLEMENTED |
| `joiningConfirm`, `joiningPostpone`, `joiningNotJoined`, `onboarding` | Joining | `joining-panel.tsx` (onboarding steps `:518-557`) | actualJoiningDate; revisedJoiningDate+reason; reason | Yes | FULLY IMPLEMENTED |
| `documentVerification` | Candidate documents page | `candidate-documents-page.tsx` | remarks | Yes | FULLY IMPLEMENTED |
| `documentAttach` | "Pre-Joining › Documents › Upload / Replace" (URL field) | **None.** `DOCUMENT_ATTACH_FORM` is only registered (`src/lib/hr-fields/joining.ts:63-68,110`). Uploads now go through `/api/hr/documents/upload`. | fileUrl | No | CONFIGURATION ONLY |
| `talentPoolAdd` | Talent pool | `talent-pool.tsx` | candidateId, category | Yes | FULLY IMPLEMENTED |
| `agency` | Agencies | `agencies.tsx` | name | Yes | FULLY IMPLEMENTED |
| `referral` | Employee referrals | `referrals.tsx` | candidateName, candidateMobile | Yes | FULLY IMPLEMENTED |

A static check confirmed that every declared field key of the 31 used forms is read (`field()`/`shows()`), including dynamically iterated keys. Enforcement caveats: required-field checks run in the browser (UI, plus the browser-side service for `requirement` only). Firestore rules do not check required fields. The `fields` map is not sanitised on load (`svc:206`), so a malformed override (for example a string `"false"`) is used as truthy. **Inferred.** Stored at `hrSettings/{org}.fields`, default `{}` (`req:1630`).

---

### 9.6 Tab 5: CTC rules (`hub:310-370`, section `compensation`, saved whole)

| Setting | What it controls | Stored at | Default | Consumed by | Affects behaviour? | Status |
|---|---|---|---|---|---|---|
| Tolerance above band (%) | CTC above `bandMax` by ≤ tolerance needs no approval | `compensation.tolerancePercent` | `0` (`req:1563`) | `evaluateCtcAgainstBand` `pol:1048-1100`; requirement `svc:691`; selection `svc:2960`; CTC entry `svc:3123`; offer gate `canReleaseOffer` `svc:3490`/`pol:2366-2405`; UI `requirement-form.tsx:510`, `selection-panel.tsx:422,502,718`, `offer-panel.tsx:514` | Yes | FULLY IMPLEMENTED |
| Also require approval below band | Under-band proposals also route an approval | `compensation.requireApprovalForBelowBand` | `false` (`req:1565`) | `svc:2961-2963` | Yes in service. The selection dialog preview ignores it (`selection-panel.tsx:416-431`). | FULLY IMPLEMENTED |
| (read-only echo) approval on/off and chain | Shown with a link to the Approvals tab | — | — | `hub:354-368` | n/a | — |

Note: the tab's Save writes the **whole** `compensation` object, including `approvalEnabled`/`approvalStages` from the shared draft (`hub:92-93,314`). Unsaved Approvals-tab chain edits are therefore persisted **without** the Approvals tab's chain validation (see issue B1).

---

### 9.7 Tab 6: SLA & escalation (`hub:373-498`, section `sla`, saved whole)

| Setting | What it controls | Stored at | Default | Consumed by | Affects behaviour? | Status |
|---|---|---|---|---|---|---|
| SLA targets per priority (Critical/High/Normal/Low, days) | SLA target, snapshotted onto each requirement as `slaTargetDays` at creation | `sla.targets` | 15/20/30/45 (`pol:1502-1507`) | Creation `svc:723`; cron `sla/route.ts:71,134`; display `dashboard.tsx:158`, `my-tasks.tsx:138,150`, `requirement-register.tsx:176`, `requirement-workspace.tsx:203,1165`, `reports-hub.tsx:580`, `approval-inbox.tsx:148`, `requirement-form.tsx:1197` | Yes (new requirements only: existing ones keep their snapshot) | FULLY IMPLEMENTED |
| Pause SLA clock on hold | Deducts held days | `sla.pauseOnHold` | `true` (`req:1557`) | `evaluateRequirementSla` `pol:~1535-1580`; cron `sla/route.ts:72,136`; UI pages above | Yes | FULLY IMPLEMENTED |
| Escalations enabled | Master switch for the ladder | `sla.escalationEnabled` | `true` (`req:1559`) | cron `sla/route.ts:74,145` | Yes | FULLY IMPLEMENTED |
| Escalation ladder `{atPercent, notify[], label?}` | % of SLA consumed and the audiences notified (Recruiter, Requesting manager, Department head, HR manager, HR head, Director); each level fires once per requirement | `sla.escalationLadder` | 50/75/100/120/150 % (`pol:1593-1599`) | cron `sla/route.ts:73,147-198` (`resolveDueEscalations` `pol:1609-1618`) | Partly: **a ladder saved empty is replaced by the 5-level default on the server** (`route.ts:73`), so deleting every level does not stop escalations. Audience → role mapping is hard-coded (`HR_MANAGER→'HR Manager'`, `HR_HEAD→'HR Head'`, `DIRECTOR→Director/Director HR/MD/ED`) (`route.ts:48-52`). Level `label` cannot be edited in the UI (new levels have none, `hub:437`). | PARTIALLY IMPLEMENTED |

Escalation execution: only the daily cron `/api/hr/sla` sends escalations (scheduled `0 1 * * *` in `scripts/setup-cloud-scheduler.sh:119`; also `vercel.json:20`). Client-side `evaluateRequirementEscalations` and `recordEscalationsSent` (`svc:2018-2120`) have **no callers** (dead code). Notifications from escalations are gated by `notifications.slaApproaching` / `requirementOverdue` (`route.ts:168`). Whether the scheduler job exists in production is **Not verified at runtime**.

---

### 9.8 Tab 7: Offers (`hub:501-568`)

Section `offers` is saved whole by this tab's main Save. The Offer email block saves `offers.email` only.

| Setting | What it controls | Stored at | Default | Consumed by | Affects behaviour? | Status |
|---|---|---|---|---|---|---|
| Default validity (days) | `validUntil` when HR leaves it blank | `offers.defaultValidityDays` | `7` (`req:1568`) | `svc:3495-3500`; tip `offer-panel.tsx:665`; expiry by cron `sla/route.ts:203-229` | Yes | FULLY IMPLEMENTED |
| Candidate portal link validity (days) | `portalTokenExpiresAt` at send | `offers.portalTokenValidityDays` | `15` (`req:1572`) | `sendOffer` `svc:3908-3918`; portal GET checks expiry `src/app/api/hr/offer/route.ts:~109-112` | Yes | FULLY IMPLEMENTED |
| Enable candidate portal | "Give candidates a secure link to accept online" | `offers.enableCandidatePortal` | `true` (`req:1571`) | Only `offer/email/route.ts:78,114` (link omitted from email) | Partly: the token is still issued (`svc:3908-3918`), "Copy link" is still offered (`offer-panel.tsx:348-356`) and `/api/hr/offer` still serves and accepts it | PARTIALLY IMPLEMENTED |
| Require signed copy | Acceptance must carry a signed-offer URL | `offers.requireSignedCopy` | `false` (`req:1573`) | HR path `svc:3965`, `offer-panel.tsx:717-722`; portal path `offer/route.ts:198-200` | Yes, but any non-empty string passes; no upload or URL validation | PARTIALLY IMPLEMENTED |
| Offer approval switch / chain | (edited on Approvals tab) | `offers.requireOfferApproval`, `offers.approvalStages` | see 9.4 | see 9.4 | — | — |

**Offer email** (`settings-offer-email.tsx`, path `offers.email`; type `src/lib/hr-offer-email.ts:20-40`; defaults `:42-57`; sanitiser `:87-109`):

| Setting | Controls | Default | Consumed by | Affects? | Status |
|---|---|---|---|---|---|
| `autoSend` | Email the candidate when HR clicks Send | `true` | `offer-panel.tsx:197` (client decides whether to call `/api/hr/offer/email`) | Yes | FULLY IMPLEMENTED |
| `subject`, `message`, `buttonLabel`, `eyebrow`, `headline` | Wording (letter tokens, **bold**) | see `:44-56` | `buildOfferEmail` via `offer/email/route.ts:~105-115` | Yes | FULLY IMPLEMENTED |
| `attachPdf` | Letter PDF attachment | `true` | `offer/email/route.ts:82-100` (falls back to letter-in-body on failure, `:110`) | Yes | FULLY IMPLEMENTED |
| `includeLetter` | Whole letter in email body | `false` | `offer/email/route.ts:110` | Yes | FULLY IMPLEMENTED |
| `cc[]` | Copies (≤10, validated) | `[]` | `offer/email/route.ts:123` | Yes | FULLY IMPLEMENTED |
| `replyTo` | Reply-to address (validated) | `''` | `offer/email/route.ts:124` | Yes | FULLY IMPLEMENTED |

"Shipped text" restores subject, message, button, eyebrow and headline only (`settings-offer-email.tsx:65-81`).

---

### 9.9 Tab 8: Offer letter (`settings-offer-letter.tsx`, path `offers.letter`)

Type `OfferLetterTemplate` (`src/lib/hr-offer-letter.ts:102-132`); default `DEFAULT_OFFER_LETTER_TEMPLATE` (`:182-227`); sanitiser `sanitizeOfferLetterTemplate` (`:255-299`); page `sanitizeLetterPage` (`:68-~95`).

| Setting group | Fields | Default | Consumed by | Affects? | Status |
|---|---|---|---|---|---|
| Numbering | `referenceFormat` (tokens `{companyShort} {fy} {year} {seq} {offerNumber}`), `referenceStartAt` | `'{companyShort}/{fy}/HR/{seq}'`, `1` | `saveOfferLetter` allocation `svc:3748-3749` (`max(counter, referenceStartAt)` per financial year); `formatLetterReference` `hr-offer-letter.ts:654` | Yes | FULLY IMPLEMENTED |
| Format | `referenceLabel`, `dateLabel`, `letterDateStyle`, `joiningDateStyle`, `toLabel`, `addressStyle`, `showMobile`, `mobileLabel`, `showEmail`, `emailLabel`, `ctcPeriod` | `:185-195,225` | `renderOfferLetter` (`hr-offer-letter.ts`, e.g. `:799`) | Yes | FULLY IMPLEMENTED |
| Text | `title`, `salutation`, `opening`, `clauses[]` (id/text/enabled, ≤80), `closing`, `signOff`, `signatoryName`, `signatoryTitle`, `acceptance` | `:196-224` | Template for each new edition: `defaultOfferLetterEdition(settings.offers.letter, …)` at `sendOffer` `svc:3902`, `offer-letter-page.tsx:76,145`, server `hr-offer-server.ts:49-50` | Yes. Each offer snapshots its own edition; template edits do not change issued letters. | FULLY IMPLEMENTED |
| Page setup | `paperSize`, 4 margins (≤60 mm), `fontSizePx` (11–16), `printLetterhead` | `DEFAULT_LETTER_PAGE` (`:58-66`) | Letter rendering and PDF (`offer/email/route.ts:84-90` uses `page.printLetterhead`) | Yes | FULLY IMPLEMENTED |

Restore: "Standard" resets page setup (`settings-offer-letter.tsx:118-123`). "Shipped text" resets wording and keeps numbering and format (`:139-160`). The live preview uses sample facts (`:50-92`). The letterhead comes from Settings › Company Profile, not HR settings.

---

### 9.10 Tab 9: Appointment letter + email (paths `offers.appointmentLetter`, `offers.appointmentEmail`)

| Setting | Controls | Default | Consumed by | Affects? | Status |
|---|---|---|---|---|---|
| Appointment letter template (same fields as 9.9) | Letter issued from Joining; its own number series (`{offerNumber}` = joining number) | `DEFAULT_APPOINTMENT_LETTER_TEMPLATE` (`hr-offer-letter.ts:234-252`): format `…/HR/APT/{seq}`, adds probation + employee-code clauses | `appointment-letter-page.tsx:101,212`; numbering `svc:3837-3838`; server `hr-offer-server.ts:116-123` | Yes | FULLY IMPLEMENTED |
| Appointment email (`subject`, `message`, `eyebrow`, `headline`, `attachPdf`, `includeLetter`, `cc`, `replyTo`) | Email sent from the letter/joining row | `DEFAULT_APPOINTMENT_EMAIL_SETTINGS` (`hr-offer-email.ts:65-80`) | `appointment/email/route.ts:77-121` | Yes | FULLY IMPLEMENTED |
| `appointmentEmail.autoSend`, `.buttonLabel` | n/a: the UI hides them (`settings-offer-email.tsx:91,148`); the email is never auto-sent and has no button | `false`, `''` | none (by design) | No | NOT IMPLEMENTED (intentional; type fields only) |

---

### 9.11 Tab 10: Documents (`settings-documents.tsx`, section `documents`, saved whole)

| Setting | What it controls | Stored at | Default | Consumed by | Affects behaviour? | Status |
|---|---|---|---|---|---|---|
| Checklist entries `{documentType, mandatory, level (priority/mandatory/optional…), note, minFiles, maxFiles, appliesTo[] employment types}` | Pre-joining documents seeded on offer acceptance and by "standard checklist" | `documents.checklist` | 16 entries (`req:1400-1417`) | HR-recorded acceptance `svc:4210-4240`; portal acceptance `offer/route.ts:274`; link creation `hr-document-portal-server.ts:163-215,563-605`; `candidate-documents-page.tsx:338,414` | Yes. **An empty checklist behaves differently by path:** the client keeps `[]` (`svc:192-196`) while server paths fall back to the 16 defaults (`offer/route.ts:274`, `hr-document-portal-server.ts:412`, whose comment at `:408` wrongly claims it mirrors `loadHrSettings`). | FULLY IMPLEMENTED (inconsistent edge case) |
| Block joining while mandatory docs outstanding | Confirm-joining refused | `documents.blockJoiningOnPendingDocuments` | `false` (`req:1583`) | `svc:4402-4404` (uses `joining.documentsReady`); `joining-panel.tsx:633` | Yes | FULLY IMPLEMENTED |
| Reminder days before joining | Daily cron reminders to recruiter, requesting manager and every `HR Manager` | `documents.reminderDays` | `[7,3,1,0]` (`req:1582`) | cron `sla/route.ts:75,245-299` | Partly: an empty list falls back to `[7,3,1,0]` on the server (`route.ts:75`); the joining list's "reminders due" uses a hard-coded `[7,3,1,0]` (`joining-panel.tsx:171`); recipients are hard-coded (`route.ts:268-271`) | PARTIALLY IMPLEMENTED |
| Portal: `enabled` | Whether upload links can be created/emailed | `documents.portal.enabled` | `true` (`hr-document-portal.ts:309`) | `documents/email/route.ts:61-62`, `link/route.ts:74-75`, `portal/route.ts:49,94`, `upload/route.ts:114`, `files/route.ts:55`; auto-send `svc:4063`, `offer/route.ts:306` | Yes. When off, **existing links stop working immediately** (state forced `'closed'`). The UI tip says links keep working until closed (`settings-documents.tsx:280`). | FULLY IMPLEMENTED |
| `autoSendOnOfferAccepted` | Email upload link on acceptance | `…portal.autoSendOnOfferAccepted` | `true` | HR path `svc:4062-4082` (calls `/api/hr/documents/email`, which needs Pre-Joining › Send Reminder); portal path `offer/route.ts:305-330` | Yes | FULLY IMPLEMENTED |
| `linkValidDays` (0 = until closed) | Link expiry | `…portal.linkValidDays` | `30` | `hr-document-portal-server.ts:146` | Yes | FULLY IMPLEMENTED |
| `allowCandidateAdditions`, `maxCandidateAdditions` | Candidate's own documents | `…portal.*` | `true`, `10` | `hr-document-portal-server.ts:147,290-291`; `upload/route.ts:145-152` | Yes | FULLY IMPLEMENTED |
| `maxFileMb` (1–25), `allowedKinds` (pdf/image/word) | Upload limits | `…portal.*` | `10`, all three | `upload/route.ts:121-124` (`documentFileProblem`, magic-byte check `documentBytesMatch`) | Yes, server-enforced | FULLY IMPLEMENTED |
| `welcomeFrom` (appointment/offer-accepted/never), `welcomeLine`, `companyHeadline`, `aboutHeadline`, `supportText`, `pageIntro`, `contactName/Email/Phone` | Candidate page wording and "welcome as new joiner" gate | `…portal.*` | `hr-document-portal.ts:316-325` | `hr-document-portal-server.ts:276-303` | Yes | FULLY IMPLEMENTED |
| Upload-link email `subject`, `message`, `buttonLabel`, `cc`, `replyTo`, `eyebrow`, `headline` | Email wording | `…portal.email.*` | `:326-334` | `hr-document-portal-server.ts:329-383,748-749` | Yes (`replyTo` not validated as an email, only trimmed `:378`) | FULLY IMPLEMENTED |

Restore: "Restore standard list" replaces the checklist with the defaults (`settings-documents.tsx:146`). The portal wording has no restore.

---

### 9.12 Tab 11: Interviews (section `interviews`, saved whole by any of three Save buttons)

**Office Hub meetings** (`settings-interview-office-hub.tsx`; type `req:1106-1145`; defaults `req:1147-1161`; merge `svc:221-249`):

| Setting | Controls | Default | Consumed by | Affects? | Status |
|---|---|---|---|---|---|
| `enabled` | Raise an Office Hub meeting per interview (form can opt out) | `true` | `interview-panel.tsx:501,565,925`; `svc:2604` | Yes | FULLY IMPLEMENTED |
| `createMeetLink` | Google Meet link when none typed | `true` | `hr-interview-meeting.ts:301`; `interview-panel.tsx:567` | Yes | FULLY IMPLEMENTED |
| `inviteCandidate` | Schedule form's default "email candidate" | `true` | `hr-interview-meeting.ts:103`; `interview-panel.tsx:575` | Yes | FULLY IMPLEMENTED |
| `candidateLinkDefault` (auto/ask/always/never) | Default answer to "send the meeting link to candidate?" | `'auto'` | `hr-interview-meeting.ts:104`; `interview-panel.tsx:576` | Yes | FULLY IMPLEMENTED |
| `defaultCandidateAttendance`, `defaultPanelAttendance` (office/remote) | Hybrid seating defaults | `'office'`, `'office'` | `hr-interview-meeting.ts:87,94`; `interview-panel.tsx:491-492`; `svc:2531` | Yes | FULLY IMPLEMENTED |
| `candidateEmailTitle` (tokens `{designation} {round} {candidate} {requirement}`) | Candidate-facing meeting title | `'Interview for {designation} — {round}'` | `hr-interview-meeting.ts:336` | Yes | FULLY IMPLEMENTED |
| `emailInvitations` | Email the panel | `true` | `hr-interview-meeting.ts:333` | Yes | FULLY IMPLEMENTED |
| `joinAccess` (invited/open) | Who may join the video call | `'invited'` | `hr-interview-meeting.ts:334` | Yes | FULLY IMPLEMENTED |
| `reminderOffsets` (min) | Panel reminders | `[1440, 60]` | `hr-interview-meeting.ts:331` | Yes | FULLY IMPLEMENTED |
| `meetingType` | Office Hub meeting type | `'Interview'` | `hr-interview-meeting.ts:315` | Yes (whether the type exists in Office Hub is **Not verified at runtime**) | FULLY IMPLEMENTED |
| `defaultVenue`, `venueMapUrl` | Prefilled venue + Maps link (sent in invitations) | Head-office address; `https://maps.app.goo.gl/SnmtBCmnHbS6m83M7` | `interview-panel.tsx:498-499` | Yes. **They cannot be blanked**: a blank value reloads as the shipped head office (`svc:238-244`). | PARTIALLY IMPLEMENTED |

**Candidate's interview email** (`settings-interview-email.tsx`; type and defaults `src/lib/hr-interview-email.ts:16-71`; sanitiser `:77-98`): `enabled` (off → Office Hub's plain email), `subject`, `headline`, `eyebrow`, `intro`, `remoteTips[]`, `officeTips[]`, `closing`, `signature`, `footerTagline`, `footerNote`, `showPanel`, `headerImageUrl` (https only; server fetches and inlines it), `replyTo` (validated). Consumer: `interviewGuestRenderer` `hr-interview-email-server.ts:48-114`, which reads `hrSettings/{interview.organizationId||'default'}` directly and is invoked from `office-hub-server.ts:400` for meetings carrying `hrInterviewId`. All fields are consumed. **FULLY IMPLEMENTED.** "Restore the shipped wording" keeps `enabled`, `replyTo` and `headerImageUrl` (`settings-interview-email.tsx:231`).

**Interview settings block** (`hub:642-702`):

| Setting | Controls | Stored at | Default | Consumed by | Affects? | Status |
|---|---|---|---|---|---|---|
| Interview rounds in use | Rounds offered when scheduling | `interviews.rounds` | HR, Technical, Project Head, Final (`req:1588`) | **None.** The schedule form lists hard-coded `INTERVIEW_ROUNDS` (6 rounds, `pol:197-199`) at `interview-panel.tsx:866` | No | CONFIGURATION ONLY |
| Feedback reminder after (hours) | Feedback chaser | `interviews.feedbackReminderHours` | `24` (`req:1591`) | **None**; no reminder job exists | No | CONFIGURATION ONLY |
| Allow interviewers to revise own feedback | Author revision (stored beside the original) | `interviews.allowAuthorFeedbackRevision` | `false` (`req:1589`) | `my-interviews.tsx:317`; `svc:2816,2830` | Yes | FULLY IMPLEMENTED |
| Require comments when not recommended | Mandatory comments | `interviews.requireCommentsOnRejection` | `true` (`req:1590`) | `my-interviews.tsx:334`; `svc:2794` | Yes | FULLY IMPLEMENTED |

Not settings (hard-coded): interview durations `15/30/45/60/90/120` min (`interview-panel.tsx:743`), default duration 45 (`:496`), modes `INTERVIEW_MODE_CHOICES` (`pol:219`).

---

### 9.13 Tab 12: Referrals (`hub:706-754`, section `referrals`)

| Setting | Controls | Stored at | Default | Consumed by | Affects? | Status |
|---|---|---|---|---|---|---|
| Referrals enabled | Referral page and submission | `referrals.enabled` | `true` (`req:1617`) | `referrals.tsx:137-150` (page shows "switched off"); `svc:4711` (submit refused) | Yes | FULLY IMPLEMENTED |
| Reward amount | Bonus amount | `referrals.rewardAmount` | `0` (`req:1618`) | Banner text only `referrals.tsx:179-185` | No logic. Statuses `REWARD_DUE`/`REWARD_PAID` exist in the type (`req:1010`) but nothing sets them; permission `Referrals › Approve Reward` (`permissions.ts:~386`) is unused | FRONTEND ONLY |
| Payable after (days on roll) | Reward eligibility | `referrals.rewardAfterDays` | `180` (`req:1619`) | Banner text only `referrals.tsx:183` | No | FRONTEND ONLY |

---

### 9.14 Tab 13: Notifications (`hub:757-783`, section `notifications`, 21 switches rendered from `Object.keys`)

Gate: `notifyHr` returns early when `settings.notifications[event]` is false (`svc:476-505`, check `:488`). Delivery goes through `dispatchNotification` (in-app + push). Default for every event: `true` (`req:1593-1615`). Recipients are hard-coded per call site; they are not configurable.

| Event key | Consumer(s) | Affects? | Status |
|---|---|---|---|
| `approvalRequested` | `svc:1135,1441,1455,3593,3664` | Yes | FULLY IMPLEMENTED |
| `requirementApproved` | `svc:1123,1190,1429` | Yes | FULLY IMPLEMENTED |
| `requirementRejected` | `svc:1403,1416` | Yes | FULLY IMPLEMENTED |
| `recruiterAssigned` | `svc:1515` | Yes | FULLY IMPLEMENTED |
| `requirementCancelled` | `svc:1709` | Yes | FULLY IMPLEMENTED |
| `candidateAssigned` | `svc:2357` | Yes | FULLY IMPLEMENTED |
| `interviewScheduled` | `svc:2659` | Yes | FULLY IMPLEMENTED |
| `candidateSelected` | `svc:3061` | Yes | FULLY IMPLEMENTED |
| `compensationApprovalRequired` | `svc:3272,3377,3418` | Yes | FULLY IMPLEMENTED |
| `offerApproved` | `svc:3699` | Yes | FULLY IMPLEMENTED |
| `offerAccepted` | `svc:4043` (HR-recorded only) | Partly: portal acceptance (`/api/hr/offer`) notifies nobody | PARTIALLY IMPLEMENTED |
| `offerRejected` | `svc:4124` (HR-recorded only) | Partly: portal decline notifies nobody | PARTIALLY IMPLEMENTED |
| `candidateJoined` | `svc:4513` | Yes | FULLY IMPLEMENTED |
| `requirementFulfilled` | `svc:4539` | Yes | FULLY IMPLEMENTED |
| `candidateNoShow` | `svc:4641` | Yes | FULLY IMPLEMENTED |
| `slaApproaching`, `requirementOverdue` | cron `sla/route.ts:168` | Yes | FULLY IMPLEMENTED |
| `documentsPending`, `joiningApproaching` | cron `sla/route.ts:275-276` | Yes | FULLY IMPLEMENTED |
| `requirementSubmitted` | **none** | No | CONFIGURATION ONLY |
| `interviewFeedbackPending` | **none** (no feedback-reminder job) | No | CONFIGURATION ONLY |

Not governed by any switch: offer-expiry notifications from the cron (`sla/route.ts:219-228`).

---

### 9.15 Tab 14: Deleted records (`settings-deleted-records.tsx`)

This is a utility, not a setting. It lists soft-deleted records (`isDeleted===true`) from 12 collections (`src/lib/hr-delete.ts:37-50`) via `useHrCollection(..., {includeDeleted:true})` (`settings-deleted-records.tsx:38-77`). Restore appears only for holders of that record page's Delete (talent pool: Remove/Delete) permission (`:89,101-103`) and calls `restoreHrRecord`. Listing is visible to anyone with Settings › View, subject to each collection's read rule. **FULLY IMPLEMENTED.**

---

### 9.16 Other HR configuration found outside the settings hub

| Item | What exists | Status |
|---|---|---|
| Requirement templates (`hrRequirementTemplates`) | `DEFAULT_REQUIREMENT_TEMPLATES` (`req:1637-1672`) is never seeded. The service reads templates at `svc:1891`, but no HR component calls it. The rule is read-only (`firestore.rules:1189-1191`). The `Settings › Manage Templates` permission is unused. | BACKEND ONLY |
| Approval-stage role names used for escalation audiences | Hard-coded maps `svc:508-512`, `sla/route.ts:48-52` | NOT IMPLEMENTED (not configurable) |
| Pre-joining reminder recipients | Hard-coded (recruiter, requesting manager, all `HR Manager`) `sla/route.ts:268-271` | NOT IMPLEMENTED (not configurable) |
| Interview rounds, durations, modes | Hard-coded lists (`pol:197-199,219`; `interview-panel.tsx:743,866`) | NOT IMPLEMENTED (rounds setting exists but is ignored, see 9.12) |

---

### 9.17 Type vs UI vs consumer cross-check

| Kind | Items | Evidence |
|---|---|---|
| In type/defaults, **no UI, no consumer** | `general.autoExpireAfterDays`; `HrApprovalStage.requireAll`; `HrApprovalRule.organizationId` | `req:1173,1540`; `pol:1197-1198,1225` |
| In type, UI hidden by design, no consumer | `offers.appointmentEmail.autoSend`, `.buttonLabel` | `settings-offer-email.tsx:91,148`; `hr-offer-email.ts:65-80` |
| UI present, **no consumer** (CONFIGURATION ONLY) | `general.defaultTargetClosureDays`; `approvals.defaultStageTatHours`; stage `tatHours`; `interviews.rounds`; `interviews.feedbackReminderHours`; `notifications.requirementSubmitted`; `notifications.interviewFeedbackPending`; field-control form `documentAttach` | see 9.2, 9.4, 9.5, 9.12, 9.14 |
| UI present, display-only | `referrals.rewardAmount`, `referrals.rewardAfterDays`; rule `fastTrack` (badge) | 9.13, 9.4 |
| UI with no type | None. Notification labels are generated from whatever keys the stored document holds (`hub:764-770`), so a stray legacy key would render as a dead switch. **Inferred.** | `hub:764` |
| Permissions defined, never checked | Settings: Manage Masters, Manage Approval Matrix, Manage CTC Rules, Manage SLA & Escalation, Manage Document Checklist, Manage Interview Forms, Manage Offer Templates, Manage Templates, Manage Notifications, Manage Permissions; Referrals: Approve Reward | `src/lib/permissions.ts:386-402` |

---

### 9.18 Restore-defaults behaviours (all only change the draft; Save is still required)

| Area | Behaviour | Evidence |
|---|---|---|
| Masters lists | "Add N suggested" re-adds missing shipped entries. A list saved empty reloads as the shipped list (cannot be emptied). | `settings-masters.tsx:263-269`; `svc:256-262` |
| CTC bands | No defaults; "A row for each grade without one" | `settings-masters.tsx:450-470` |
| Approval chains / matrix | "Use the default chain" (empty chain only); "Load the default matrix" (no rules only) | `settings-approvals.tsx:621-625,976-980` |
| Form fields | Reset field / Reset this form (removes overrides) | `settings-field-control.tsx:55-67,121` |
| Offer/appointment letter | "Shipped text" (wording only), "Standard" (page setup) | `settings-offer-letter.tsx:118-123,139-160` |
| Offer/appointment email | "Shipped text" (subject, message, button, eyebrow, headline) | `settings-offer-email.tsx:65-81` |
| Interview email | "Restore the shipped wording" (keeps enabled, replyTo, image) | `settings-interview-email.tsx:231` |
| Document checklist | "Restore standard list" | `settings-documents.tsx:146` |
| Office Hub venue/map | Implicit: blank → shipped values on load | `svc:238-244` |
| General, CTC, SLA, offers, referrals, notifications, document portal wording | No restore | — |

---

### 9.19 Issues: bugs and inconsistencies

| # | Issue | Evidence | Impact | Severity |
|---|---|---|---|---|
| B1 | Cross-tab draft leakage: the CTC rules and Offers tabs save their **whole** section from the shared draft, so unsaved Approvals-tab edits to `compensation.approvalStages/approvalEnabled` or `offers.approvalStages/requireOfferApproval` (and unsaved Offer-letter/email edits) get persisted, bypassing the Approvals tab's chain validation | `hub:92-93,314,505`; validation only in `settings-approvals.tsx:280-309` | An empty or unresolvable approval chain can be saved; selections or offers then fail or open to anyone with Offers › Approve | Med |
| B2 | Every save calls `refreshSettings`, which resets the whole draft, so unsaved edits in other tabs are silently discarded | `hub:81-83,101` | Lost edits, no warning | Low |
| B3 | Escalation ladder emptied in the UI stays empty on the client but the cron substitutes the 5-level default | `sla/route.ts:73` vs `svc:182` | Deleting all levels does not stop escalations; only the switch does | Med |
| B4 | Empty document checklist: HR-recorded acceptance seeds nothing, while portal acceptance and link creation seed 16 default documents; the code comment claims parity | `svc:192-196,4210`; `offer/route.ts:274`; `hr-document-portal-server.ts:408-412` | Candidates are asked for different documents depending on who records acceptance | Med |
| B5 | `interviews.rounds` ignored; the schedule form lists all 6 hard-coded rounds | `interview-panel.tsx:866`; `pol:197-199` | The setting has no effect | Med |
| B6 | Approval-stage `tatHours` and `defaultStageTatHours` are edited but no HR deadline/TAT computation exists | `settings-approvals.tsx:383,721-727`; no use in `svc`/`pol` | Approval turnaround is not tracked or escalated | Med |
| B7 | `feedbackReminderHours` and `interviewFeedbackPending` have no job or consumer | `hub:658-672`; `req:1261,1273` | No feedback reminders are ever sent | Med |
| B8 | `employeeCodeStart` applies only before the counter document exists; the preview shows the start value, not the real next code; the joining placeholder is unpadded; no collision check with the existing employee master (Inferred) | `svc:403-411`; `hub:244-247`; `joining-panel.tsx:791` | Wrong expectations; possible duplicate employee codes vs greytHR codes | Med |
| B9 | `enableCandidatePortal` off only removes the link from the email; the token is still issued, "Copy link" is still shown and `/api/hr/offer` still serves and accepts | `offer/email/route.ts:78,114`; `svc:3908-3918`; `offer-panel.tsx:348-356` | The setting does not disable online acceptance | Med |
| B10 | Portal acceptance/decline (`/api/hr/offer`) dispatches no notification | `src/app/api/hr/offer/route.ts` (no dispatch call) | `offerAccepted`/`offerRejected` recipients are not told of online responses | Med |
| B11 | `documents.reminderDays` emptied → cron uses `[7,3,1,0]`; the joining list hard-codes `[7,3,1,0]` | `sla/route.ts:75`; `joining-panel.tsx:171` | Reminders cannot be switched off via the list; display can disagree with the configuration | Low |
| B12 | `defaultTargetClosureDays` and `autoExpireAfterDays` unused | `hub:191-203`; `req:1173,1540` | Dead configuration | Low |
| B13 | `requireSignedCopy` accepts any non-empty string as the "signed copy URL" | `svc:3965`; `offer/route.ts:198` | The control is easy to satisfy without a real document | Low |
| B14 | `allowEmergencyRequirements` off: the type is still offered; refusal only at save | `svc:660`; `pol:105` | Poor UX | Low |
| B15 | Selection dialog preview ignores `requireApprovalForBelowBand` (the service honours it) | `selection-panel.tsx:416-431` vs `svc:2961-2963` | UI says "no approval" and the save then routes one | Low |
| B16 | Default venue/map URL cannot be blanked (blank reloads as the shipped head office) | `svc:238-244` | Cannot remove the default venue | Low |
| B17 | CTC band min > max saved without validation | `settings-masters.tsx:388,424` | Bad bands silently mis-evaluate | Low |
| B18 | Document portal "enabled" tip contradicts behaviour (links close immediately when off) | `settings-documents.tsx:280` vs `upload/route.ts:114`, `portal/route.ts:49` | Misleading help text | Low |
| B19 | Referral reward settings are banner-only; no reward lifecycle | `referrals.tsx:179-185`; `req:1010` | The reward promise is not tracked | Low |
| B20 | Dead client escalation functions duplicate cron logic | `svc:2018-2120` (no callers) | Maintenance drift | Low |
| B21 | Five independent server-side readers re-implement merge/fallback rules (cause of B3, B4, B11) | §9.1 table | Client and server can disagree on effective settings | Low |
| B22 | Escalation levels: labels not editable; audiences map to hard-coded role names | `hub:437`; `sla/route.ts:48-52`; `svc:508-512` | Escalations miss people whose role name differs | Low |
| B23 | `documentAttach` form configurable but never consumed | `src/lib/hr-fields/joining.ts:63-68` | Dead configuration | Low |

---

### 9.20 Security observations

| # | Concern | Evidence | Impact | Severity |
|---|---|---|---|---|
| S1 | The whole settings document, **including CTC bands**, is readable by any user holding HR `View Module` (rule `allow get: if hrUser()`) and is loaded into every HR screen's browser state. Settings › Masters shows bands to anyone with Settings › View, with no salary-visibility check. | `firestore.rules:1161`; `use-hr-config.ts:103`; `settings-masters.tsx:149` | Contradicts control rule 63.12 (CTC only for salary-visibility holders) | Med |
| S2 | Every settings save writes the full patch (bands with figures, approver user IDs) to `hrActivities.newValue`, readable by any HR user. The central audit redaction list has no `ctcBands`/`min`/`max` keys (Inferred). | `svc:301-308`; `firestore.rules:1180-1182`; `src/lib/audit/audit-redact.ts:48-61` | Salary bands leak through the activity trail | Med |
| S3 | Settings writes have no server-side validation. The rule checks only Settings › Edit, `organizationId == docId` and the `updatedBy` stamp, not organisation membership, shape or size. `fields` is not sanitised on load. Settings › Edit alone grants control of the approval matrix, CTC bands and templates (granular permissions unused). | `firestore.rules:1160-1165`; `svc:206,289-300`; `permissions.ts:388-402` | No segregation of duties; malformed or oversized configuration is possible | Med |
| S4 | `/api/hr/sla` is unauthenticated when `CRON_SECRET` is unset, and it mutates data (SLA state, offer expiry, reminder markers) and sends notifications | `src/app/api/hr/sla/route.ts:55-58` | Anyone can trigger the sweep (idempotent, so impact is limited). Production `CRON_SECRET` is **Not verified at runtime**. | Med |
| S5 | Candidate offer portal stays live when the portal setting is off (B9) | as B9 | A setting meant to stop online acceptance does not | Med |
| S6 | `interviews.email.headerImageUrl`: the server fetches an editor-supplied https URL when sending | `hr-interview-email-server.ts:69-76`; `src/lib/email-inline-images.ts:114-123` | Server-side request to an arbitrary host (trusted-editor SSRF) | Low |
| S7 | The page gate is client-side only (`ModuleShell` gate, `HrAccessDenied`); data protection rests on Firestore rules | `module-layout-shell.tsx:151-190`; `hub:122` | Normal for this app, but rules are the only barrier | Info |
| S8 | The repo `firestore.rules` is known to be partial versus live rules | — | Effective production access **Not verified at runtime** | Info |

---

### 9.21 Tab status summary

| Tab | Status | Reason |
|---|---|---|
| General | PARTIALLY IMPLEMENTED | 5 of 8 controls fully work; `defaultTargetClosureDays` unused; `autoExpireAfterDays` type-only; `employeeCodeStart` effective once only; emergency switch enforced at save only |
| Masters | FULLY IMPLEMENTED | All 7 lists consumed; caveats: lists cannot be emptied, bands unvalidated, band exposure (S1) |
| Approvals | PARTIALLY IMPLEMENTED | Switches, matrix, chains, actions, remarks, skip-self all enforced; stage TAT/default TAT unused; fast track is a badge |
| Form fields | FULLY IMPLEMENTED | 31/32 forms honour visible/required/label/help; 41 locked fields; `documentAttach` unused; enforcement browser-side |
| CTC rules | FULLY IMPLEMENTED | Tolerance and below-band enforced in service; preview gap (B15) |
| SLA & escalation | PARTIALLY IMPLEMENTED | Targets, pause and switch work; empty ladder overridden on server; audiences hard-coded |
| Offers | PARTIALLY IMPLEMENTED | Validity, token validity and offer email work; portal switch only hides the email link; signed copy is a free-text URL |
| Offer letter | FULLY IMPLEMENTED | Numbering, format, text and page setup all consumed |
| Appointment letter + email | FULLY IMPLEMENTED | Template, series and email consumed (autoSend/button intentionally unused) |
| Documents | FULLY IMPLEMENTED | Checklist, portal, limits, auto-send, welcome and email all consumed; edge inconsistencies B4/B11/B18 |
| Interviews | PARTIALLY IMPLEMENTED | Office Hub, candidate email and feedback flags work; rounds and feedback-reminder hours unused |
| Referrals | PARTIALLY IMPLEMENTED | On/off enforced; reward amount/days FRONTEND ONLY |
| Notifications | PARTIALLY IMPLEMENTED | 19/21 events consumed; 2 unused; portal accept/decline bypass |
| Deleted records | FULLY IMPLEMENTED | Restore gated by per-page Delete |

### 9.22 Could not be determined

- The saved production `hrSettings/default` document: whether any defaults above are overridden (all **Not verified at runtime**).
- The live Firestore rules for `hrSettings`, `hrActivities` and `hrCounters` (repo copy is partial).
- Whether `CRON_SECRET` is set in production and whether the `hr-sla` Cloud Scheduler job exists and runs.
- Whether the role names the defaults and escalation maps rely on (`HR Head`, `HR Manager`, `Director HR`, `Finance Head`, `MD`, `ED`, ...) exist in `users.role`.
- Whether an Office Hub meeting type named `Interview` exists.
- Whether existing employee codes collide with the HR counter range (no collision check found; Inferred).

---

### 9.23 Appendix: shipped defaults reference (for readers without the repo)

**Default approval matrix** (`DEFAULT_HR_APPROVAL_RULES`, `req:1427-1518`). The most specific matching rule wins (`scoreApprovalRule` counts satisfied conditions; ties go to `order`). Fallback when nothing matches: Department HOD (24 h) → HR Head (24 h) (`req:1521-1524`).

| Order | Rule | Condition (`when`) | Stages (assignment, TAT h) |
|---|---|---|---|
| 10 | Senior management hiring | `seniorManagement: true` (grade in M5/M6/M7) | Dept HOD (reporting, 24) → HR Head (role, 24) → Director HR (role, 48) → MD/ED/Managing Director (role, 72) |
| 20 | Critical hiring fast track (`fastTrack`) | priority Critical | Dept HOD (8) → HR Head (8) |
| 30 | Replacement with salary increase | type Replacement / Internal Transfer Replacement + `salaryIncrease` | Dept HOD → HR Head → Finance Head/Finance → Director (24/24/24/48) |
| 40 | Replacement within approved salary | type Replacement / Internal Transfer Replacement | Dept HOD → HR Head (24/24) |
| 50 | Contract manpower | employment Contract / Fixed Term / Casual / Deputation | Dept HOD → HR Head → Commercial Head/Project Head (24 each) |
| 60 | Above sanctioned manpower | `aboveSanctionedStrength` | Dept HOD → HR Head → Finance → Director (24/24/24/48) |
| 70 | Project manpower within plan | type Project Requirement + `withinManpowerPlan` | Project head (reporting `project-head`, 24) → HR Head (24) |
| 80 | New position | type New Position / Additional Manpower / Expansion / Management Requirement | Dept HOD → HR Head → Finance → Director (24/24/24/48) |

Other chains: compensation HR Head → Finance → Director (`req:1527-1531`); offer HR Head (`req:1570`). (TAT values are stored but unused, B6.)

**Escalation ladder** (`pol:1593-1599`) and **SLA targets** (`pol:1502-1507`):

| atPercent | Notify | Label |
|---|---|---|
| 50 | Recruiter | Half the SLA consumed |
| 75 | Recruiter, HR manager | Three quarters consumed |
| 100 | HR head | SLA breached |
| 120 | Department HOD | 20% overdue |
| 150 | Director | 50% overdue |

SLA days: Critical 15 · High 20 · Normal 30 · Low 45. The UI marks "Due soon" from 75% consumed (`pol:~1570`). The clock starts at approval (`slaStartedAt`), not at creation.

**Default document checklist** (`req:1400-1417`; level/min/max filled by `checklistEntryOf` when absent):

| Document | Mandatory | Level | Files min–max | Note |
|---|---|---|---|---|
| Aadhaar | Yes | priority | 1–2 | Front and back |
| PAN | Yes | priority | 1–1 | — |
| Photograph | Yes | priority | 1–1 | Passport size, plain background |
| Bank Details | Yes | mandatory | 1–2 | Cancelled cheque or passbook first page |
| Education Documents | Yes | mandatory | 1–10 | Highest qualification first |
| Experience Certificate | Yes | mandatory | 1–6 | — |
| Relieving Letter | Yes | mandatory | 1–3 | — |
| Previous Salary Slips | Yes | mandatory | 3–6 | Last three months |
| Address Proof | Yes | (derived) | (derived) | — |
| UAN, PF Information, ESIC Information, Medical Fitness, Background Verification, Passport / Visa, Safety Certification | No | (derived) | (derived) | — |

**Document portal defaults** (`hr-document-portal.ts:308-335`): enabled; link valid 30 days; candidate additions on, max 10; max file 10 MB; kinds pdf/image/word; auto-send on acceptance on; welcome from "appointment"; email subject "Documents required — {designation}, {company}"; button "Upload your documents".

**Offer email defaults** (`hr-offer-email.ts:42-57`): auto-send on; subject "Offer of employment — {designation} | {companyName}"; PDF attached; letter not in body; no CC; button "View and respond to your offer"; headline "Congratulations,\n{candidateName}!". **Appointment email** (`:65-80`): no auto-send, no button, subject "Appointment letter — {designation} | {companyName}", headline "Welcome aboard,\n{candidateName}!".

**Interview email defaults** (`hr-interview-email.ts:47-71`): enabled; subject "Interview invitation — {designation}, {company}"; 3 remote and 3 office tips; panel listed; no header image; reply-to blank (sending mailbox). Tokens: `{candidateName} {firstName} {designation} {company} {round} {date} {time}`.

**Office Hub interview defaults** (`req:1147-1161`): meetings on; Meet link on; email candidate on; link default "auto"; candidate and panel "office"; panel emailed; join access "invited"; reminders 1 day + 1 hour; meeting type "Interview"; venue = head-office address with Google Maps link.

**General / offers / interviews / referrals scalars** (`req:1535-1620`): justification required; no blocking above sanctioned strength; duplicate warning on; emergency allowed; target closure 30 d (unused); auto-expire 0 (unused); employee code `E` + 5 digits from 10001; offer validity 7 d; portal token 15 d; signed copy not required; candidate portal on; feedback revision off; comments on rejection required; feedback reminder 24 h (unused); referrals on, reward ₹0 after 180 days (display only); every notification on.

**Masters sizes** (`req:1321-1397`): 18 grades (T1, W3–W1, S1–S3, E1–E4, M1–M7), 3 senior grades (M5–M7), 58 designations, 33 qualifications, 45 skills, 17 talent-pool categories, 0 CTC bands.

---

## 10. Security and permission analysis

Scope: the HR Recruitment & Onboarding module of SEL Live at HEAD `e75c8842` (2026-12-19). Static reading only: nothing was run, called or deployed.

**Caveat that applies to every rules finding below.** `firestore.rules` in the repo is the file `firebase deploy` would publish, but it is known to differ from production. Publishing it whole on 2026-10-13 once locked every user out, and some HR rule changes have not been published (per the project notes). Every "Confirmed (code)" statement about rules means "confirmed in the repo file". Production behaviour is **Not verified at runtime**. Before 2026-10-13 the database ran `allow read, write: if true` (`firestore.rules:9`).

Labels used: **Confirmed (code)** = read in source at the cited line. **Inferred** = follows from the code but was not traced end to end. **Not verified at runtime** = depends on deployed configuration or data.

### 10.1 Architecture of the controls (one-paragraph model)

| Layer | Where | What it decides | Strength |
|---|---|---|---|
| Permission catalogue | `src/lib/permissions.ts:333-404` | The resource/action vocabulary under module `"HR & Recruitment"` | Catalogue only |
| Client gate (module, page) | `src/components/hr/module-layout-shell.tsx:117-196` → `ModuleShell` gate (`src/components/shared/module-shell.tsx:351-362`) | Whether a page renders | UI only; data is read straight from Firestore |
| Client action checks | `useHrPermissions().can(action, resource)` (`src/components/hr/use-hr-config.ts:168-183`) in each screen | Whether a button shows | UI only |
| Write service | `src/lib/hr-requirement-service.ts` (browser Firestore SDK, `'use client'` line 1) | Business rules (status gates, CTC gates, approver assignment) | **Runs in the browser**. It calls no permission check at all (grep: no `can(`/permission calls; the only permission-like input is `hasRevisePermission`, passed in by the caller, line 2781) |
| Firestore rules | `firestore.rules:1051-1500` (HR block) | The real server-side control for every browser write | Partial: checks permissions and some field pinning; does not check most status transitions or organisation |
| Admin-SDK API routes | `src/app/api/hr/**/route.ts` (14 routes) | Email, file storage, public portals, the cron job | Checked with `authenticateAccess` + `requireAccess`. The cron route and the 3 public portal routes use other checks |
| Storage rules | `storage.rules:133-135, 166-181` | HR files | Browsers have no access; Admin SDK only |

Consequence (**Inferred**, high confidence): any control that lives only in `hr-requirement-service.ts` can be bypassed by a user who holds the matching Firestore-rule permission and writes with the Firebase client SDK directly. The Firebase web config is public by design.

### 10.2 RBAC catalogue — every HR resource and action

Source: `src/lib/permissions.ts:333-404`. **Confirmed (code).** The resource key in grants and rules is `"HR & Recruitment.<Resource>"`. The module-level key is `"HR & Recruitment"` with action `View Module`.

| Resource | Actions (exact strings) | Checked anywhere in UI? (grep of `src/components/hr`) |
|---|---|---|
| View Module | *(module flag; action `View Module`)* | Yes: shell gate `module-layout-shell.tsx:151` |
| Dashboard | View, View Financial Values, View Organization Totals, Export | `View Financial Values` only feeds `canViewSalary` (`use-hr-config.ts:179`). `View Organization Totals` and `Export` are never checked |
| Manpower Planning | View, Add, Edit, Delete, Approve, Export | Add/Edit/Delete/Export yes. **Approve never checked** |
| Project Manpower | View, Export | yes |
| Requirements | View, View All, Add, Edit, Delete, Submit, Assign Recruiter, Hold, Resume, Cancel, Close, Reopen, Generate From Template, Manage Sourcing, Export | **View All, Reopen, Generate From Template, Manage Sourcing never checked** |
| Approvals | View, Approve, Reject, Send Back, Request Clarification, Forward, Delegate, Approve With Condition | Page gate only (View). **The decision actions are never checked.** Authority comes from `pendingApproverIds` (`hr-requirement-service.ts:1238-1246`) |
| Job Descriptions | View, Add, Edit, Approve, Publish, Archive | Only `Edit` (`requirement-workspace.tsx:1114`). The JD "save" writes only an activity entry (lines 1085-1107). **Add/Approve/Publish/Archive are not implemented** |
| Candidates | View, View All, Add, Edit, Delete, Upload Resume, Set Do Not Hire, Export | **View All never checked**. Edit is enforced by rules only |
| Pipeline | View, Add Candidate, Move Stage, Screen, Reject, Hold, Move To Talent Pool, Delete | Reject/Hold/Move To Talent Pool are used only by rules (`hrPipelineWriter`) |
| Interviews | View, Schedule, Reschedule, Cancel, Delete, View Feedback, Export | **View Feedback and Export never checked**. All feedback is readable by every module user |
| My Interviews | View, Submit Feedback, Revise Feedback | Revise Feedback yes. Submit Feedback: authority comes from `interviewerIds` |
| Selection | View, Add, Edit, Withdraw, Delete, View Sensitive Data | View Sensitive Data feeds `canViewSalary` |
| Compensation Approvals | View, Approve, Reject | **Never checked.** Authority comes from `pendingApproverIds` |
| Offers | View, Add, Edit, Approve, Send, Withdraw, Record Response, Delete, Export | Export never checked |
| Pre-Joining | View, Upload, Verify, Waive, Send Reminder | yes. API routes check Upload, Send Reminder and View |
| Joining | View, Confirm Joining, Postpone, Mark Not Joined, Create Employee, Manage Onboarding, Delete, Export | Create Employee is used only as an OR in rules and the appointment route. Export never checked |
| Talent Pool | View, Add, Remove, Export | yes |
| Referrals | View, Refer, Process, Approve Reward, Delete | **Refer/Process/Approve Reward never checked.** Referral processing is not implemented (rules allow only the delete step, `firestore.rules:1483`) |
| Agencies | View, Add, Edit, Deactivate, Delete, View Performance | Deactivate is used in rules only |
| Recruitment Cost | View, Add, Edit, Delete, Export | Edit/Export never checked. `cost` has no delete button (no `HrDeleteButton kind="cost"`) |
| Reports | View, Export, View Sensitive Data | View Sensitive Data feeds `canViewSalary` |
| Settings | View, Edit, Manage Masters, Manage Approval Matrix, Manage CTC Rules, Manage SLA & Escalation, Manage Document Checklist, Manage Interview Forms, Manage Offer Templates, Manage Templates, Manage Notifications, Manage Permissions | **Only View/Edit are checked** (UI and rule `firestore.rules:1162`). All ten `Manage *` actions are CONFIGURATION ONLY |

Status: **PARTIALLY IMPLEMENTED.** The catalogue is complete (21 resources, 133 actions, plus `View Module`). About 40 actions are never evaluated anywhere, including the 10 `Manage *` settings actions, the 7 approval-decision actions and the 3 compensation-approval actions.

### 10.3 How grants are evaluated

**Client** (**Confirmed (code)**):
- `useAuthorization().can(action, resource, scope?)` (`src/hooks/useAuthorization.ts:34-121`) walks the `permissions` map from `useAuth()`. It returns false while loading (line 35), applies alias candidates (`candidateResourcesFor`, line 70) and handles scoped keys `resource.scope` (lines 73-80). The Project Management project scope (`checkWithPmScope`) does not affect HR.
- `useHrPermissions()` (`use-hr-config.ts:168-183`) prefixes `HR & Recruitment.` and adds `canViewSalary`. That flag is the OR of `Reports › View Sensitive Data`, `Selection › View Sensitive Data` and `Dashboard › View Financial Values` (lines 175-179).
- Effective permissions are the union of the base role, additional roles, temporary roles and scope grants. They are resolved by `resolveEffectiveAccess` (`src/lib/access-control.ts`).

**Firestore rules** (**Confirmed (code)**): the rules read `userPermissions/{auth.uid}.p`, a server-written copy of the resolved permissions (`firestore.rules:152-169`).
- `hrUser()` = `p['HR & Recruitment']` contains `View Module` (line 1075).
- `hrHolds(page, actions)` = `p['HR & Recruitment.'+page]` has any of `actions` (line 1079).
- `hrMe()` = `userPermissions.userDocId` (line 1084).
- If `userPermissions` is stale or missing, every HR rule fails closed. **Inferred** consequence: a grant change applies only after the server rewrites that document.

**Server routes** (**Confirmed (code)**, `src/lib/access-control-server.ts`):
- `authenticateAccess` (129-169) verifies the Bearer Firebase ID token. It finds the `users` doc by uid, then by email (156-164), refuses Inactive users (217), and resolves effective access with roles cached for 30 s (`ACCESS_CONFIG_TTL_MS`, line 81). The user doc and the grant are read fresh on every request.
- `organizationId` defaults to `'default'` (line 249).
- `requireAccess(ctx, resource, action)` (259-270) and `requireAnyAccess` (272-280) throw `AccessDeniedError` (403).
- `accessErrorResponse` (346-371) maps errors: denials return their message, Admin-SDK credential faults return a 503 naming the env var, `auth/*` errors return 401, everything else returns a generic 500 and is logged.
- Every HR route calls `requireAccess(ctx,'HR & Recruitment','View Module')` plus one page action.

### 10.4 Page-level gates

Source: `src/components/hr/module-layout-shell.tsx`. **Confirmed (code).** All gates are client-side rendering decisions.

| Rule | Lines | Behaviour |
|---|---|---|
| Module gate | 151, 185-190 | `can('View Module','HR & Recruitment')`. Without it, `ModuleAccessDenied` renders |
| Sidebar visibility | 122-129 | An item shows if `can('View', 'HR & Recruitment.'+resource)`. `/hr` and the `ALWAYS_VISIBLE` items always show |
| `ALWAYS_VISIBLE` | 108 | `/hr/interviews/my`, `/hr/referrals`: open to every module user (interviewers, referrers) |
| Always-allowed pages | 155-156 | `/hr/tasks`, and the two pages above by prefix |
| Dashboard `/hr` | 125, 160 (`matchesPath` 111) | Visible to every module user regardless of `Dashboard › View` |
| `EXTRA_PAGES` | 56-58 | `/hr/documents/[candidateId]` needs `Pre-Joining › View` |
| Prefix match | 110-115 | `/hr/x/...` is allowed by `/hr/x` (so `/hr/requirements/new` needs only `Requirements › View`; the Add button is checked separately). `/hr/interviews` excludes `/hr/interviews/my` with the regex `^\/hr\/interviews\/(?!my)` |
| Print pages | — | `/hr/offers/[id]/print` and `/hr/joining/[id]/print` inherit Offers › View and Joining › View by prefix |

NAV (lines 64-89) has 19 entries: Dashboard, My HR Tasks, Manpower Planning, Requirement Register, Approval Inbox, Project Manpower, Candidate Database, Recruitment Pipeline, Interviews, My Interviews, Selection, Offers, Pre-Joining, Joining, Talent Pool, Employee Referrals, Recruitment Agencies, Reports, Settings. Each maps to the resource of the same name. My HR Tasks maps to Dashboard.

Status: **FULLY IMPLEMENTED (as UI gating).** It is not a data boundary. Every module user's browser subscribes to whole collections (§10.6).

### 10.5 Action-level checks

- **Components** (**Confirmed (code)**): about 60 distinct `can()` call sites (grep). Examples: `can('Add','Offers')` ×6, `can('Send','Offers')` ×4, `can('Schedule','Interviews')` ×3. Delete buttons are gated generically by `HrDeleteButton` (`hr-delete-button.tsx:55`) on `HR_DELETABLE[kind].page/actions`. Restore is gated by the same pair (`settings-deleted-records.tsx:89`).
- **Service** (`hr-requirement-service.ts`): no permission checks. It enforces business rules only:
  - actor present (`requireActor` 151-156);
  - approver assignment (1244);
  - panel membership for feedback (2789);
  - the offer CTC gate "checked here as well as in the UI" (3446-3452) — "here" is still the browser;
  - status preconditions (for example `sendOffer` requires APPROVED, 3891).
- **Rules**: per-collection, see §10.7.
- **Double-submit**: every mutating service function is wrapped in `guardInFlight` (5092-5133). See §10.11.

Status: **PARTIALLY IMPLEMENTED.** UI checks are thorough for the main actions. Server-side enforcement of business rules is missing for every browser-written step.

### 10.6 Department / project scoping and salary visibility

**Department/project scoping: NOT IMPLEMENTED.** **Confirmed (code):**
- `useHrCollection` subscribes to `where('organizationId','==',org)` for the whole organisation (`use-hr-config.ts:224-250`). Rows are filtered in memory.
- The dashboard's Department/Project selectors are user-chosen filters (`dashboard.tsx:119-128`). The register's "mine" scope is a UI filter (`requirement-register.tsx:209-213`).
- `Requirements › View All` and `Candidates › View All` are never evaluated. The scoped-grant path of `useAuthorization` (scope argument) is never used by HR.
- Rules header: "every record here — candidates, CTCs, offers, joining records — is readable by the module's users and by nobody else" (`firestore.rules:1053-1060`). "Organisation is not checked" (1071).
- Server routes compare `organizationId` only when both sides are non-empty (for example `api/hr/documents/link/route.ts:70`).

**Salary visibility: FRONTEND ONLY.** **Confirmed (code):**
- `canViewSalary` (`use-hr-config.ts:175-179`) is used in 11 components (49 references). For example `SensitiveMoney` masks expected CTC in the candidate list (`candidate-database.tsx:341, 534`).
- The candidate Excel export omits CTC columns (`candidate-database.tsx:190-210`).
- The underlying documents (`candidates.currentCtc/expectedCtc`, `selectionProposals.proposedCtc/approvedCtc`, `compensationApprovals`, `offers.offeredCtc/ctcBreakup`, `joiningRecords.ctc`, `hrRequirements.budget`) are readable by every `hrUser()` (rules lines 1262, 1287, 1300, 1385, 1401, 1430, 1462).
- Because `/hr/interviews/my` and `/hr/referrals` are deliberately open to every module user (`module-layout-shell.tsx:102-108`), interviewers and referrers must hold `View Module`. So they can read all CTC and PII through the SDK.
- `hrActivities` stores raw CTC values in `newValue/oldValue` (service 3057, 3190-3191). It is readable by every module user (1181).

### 10.7 Firestore rules per HR collection (repo file)

Helpers (`firestore.rules`):

| Helper | Line | Meaning |
|---|---|---|
| `hrUser` | 1075 | holds `View Module` |
| `hrHolds` | 1079 | holds a page action |
| `hrMe` / `hrIsMe` / `hrNamed` | 1084-1094 | the caller's `users` id, equality, list membership |
| `hrOnly` | 1100 | changed keys ⊆ list + `updatedAt/By/ByName` |
| `hrUnchanged` | 1104 | none of the listed keys changed |
| `hrDeleteStep` | 1112 | page Delete action + only the soft-delete fields |
| `hrCreatedByMe` | 1118 | `createdBy` = caller |
| `hrStamped` | 1123 | `updatedBy` unchanged or = caller |
| `hrKeeps` | 1141 | listed keys + `organizationId/createdAt/createdBy` unchanged |
| `hrPipelineWriter` | 1149 | any of the pipeline/interview/selection/offer/joining/cancel actions |

Every HR collection is in `ownRules` (`firestore.rules:128-133`), so the catch-all does not reopen it. **No HR collection has an `allow delete`**, so hard deletes are refused. This is tested: `stage2-hr.test.mjs:224`.

| Collection | Read | Create | Update | Status / identity enforced? | Gaps |
|---|---|---|---|---|---|
| `hrSettings/{org}` (1160-1165) | `get` if hrUser | Settings›Edit, `organizationId`==doc id | same + `hrStamped` | — | All 10 `Manage *` actions collapse into `Edit` |
| `hrCounters` (1171-1177) | `get` if hrUser | hrUser, `nextSequence` int >1 | hrUser, strictly increasing | forward-only | Any module user can advance any counter, including `__employeeCode` (L) |
| `hrActivities` (1180-1183) | hrUser | hrUser, `userId`==me | none (append-only) | author identity | Content is not validated: a member can add arbitrary entries under their own name (L) |
| `hrEscalations` (1186-1188) | hrUser | none | none | server-only writes | Browser helper `recordEscalationsSent` (service 2107-2123) would be refused (dead code) |
| `hrRequirementTemplates`, `jobDescriptions`, `recruitmentSources` (1189-1197) | hrUser | none | none | — | No browser writer exists. JD module and templates are effectively read-only/empty |
| `hrRequirements` (1261-1268) | hrUser or named in `pendingApproverIds` | hrUser + Requirements›Add + createdByMe + `status=='DRAFT'` | hrUser + stamped + keeps `requirementNumber` + one of: (a) `hrRequirementEdit` = any Requirements writer action, any field, unless the record is pending approval (then only cancel or non-approval fields); (b) `hrRequirementDecision` = named approver, status pending→pending/RECRUITER_ASSIGNMENT_PENDING/REJECTED/DRAFT, approval fields only; (c) `hrRequirementCounters` = **any hrUser**, counter fields + status within recruiting→recruiting/FILLED; (d) delete step | Partial: approvers' fields are pinned while pending | **(a) lets a writer move a DRAFT straight to any status (for example OPEN) and choose the `pendingApproverIds` on submit (test `stage2-hr.test.mjs:196` shows the editor setting approvers). (b) lets an approver skip remaining stages. (c) lets any module user set counts and push a recruiting requirement to FILLED (test line 229 asserts this succeeds)** |
| `hrRequirementApprovals` (1271-1275) | hrUser | hrUser + `approverId`==me + caller named on the requirement (`get` guarded by `exists`) | none | approver identity, append-only | — |
| `hrManpowerPlans` (1277-1282) | hrUser | Manpower Planning›Add + createdByMe | Edit (any field) or delete step | — | `Approve` not modelled |
| `candidates` (1286-1297) | hrUser | Candidates›Add + createdByMe | stamped + keeps `candidateNumber` + Edit (**any field**) or Set Do Not Hire (DNH fields) or pipeline/talent-pool writer (counter fields + `employeeId`) or delete step | — | `Edit` can write `documentPortal` (token, expiry, status, comment "Written only by the server", `hr-document-portal.ts:180`) and `isDeleted` (M) |
| `candidateApplications` (1299-1309) | hrUser | Pipeline›Add Candidate + createdByMe + `stage=='NEW'` | keeps ids + `hrPipelineWriter` (any field) or **any hrUser** for `latestInterviewScore/panelRecommendation` or delete step (Pipeline/Requirements/Candidates) | Stage transitions are not validated (`evaluateStageMove` is client-only) | Any module user can overwrite panel score fields (L) |
| `talentPools` (1311-1317) | hrUser | createdByMe + Talent Pool›Add or Pipeline›Move Stage/Move To Talent Pool | delete step only | — | — |
| `interviews` (1331-1343) | hrUser or named interviewer | Interviews›Schedule + createdByMe + `interviewerIds` list + `status=='SCHEDULED'` | keeps ids + Schedule/Reschedule/Cancel (any field) or (named interviewer or Revise Feedback) setting summary fields with status COMPLETED/FEEDBACK_PENDING, or delete step | Partial | — |
| `interviewFeedback` (1349-1355) | hrUser | hrUser + `interviewerId`==me + `submitted==true` + (Revise Feedback or named interviewer, via `get` of interview) | none (append-only) | author identity | `allowAuthorFeedbackRevision=false` is enforced only in the browser (service 2811-2832). `revisionAuthorisedBy` is self-stamped (2856) (L) |
| `selectionProposals` (1384-1394) | hrUser | Selection›Add + createdByMe | keeps ids + Selection Add/Edit/Withdraw (**any field**) or Offers›Add setting status OFFERED or `hrCompensationOutcome` (the caller just decided the linked approval and copies its outcome/figure) or delete step | Approval→proposal outcome copy is enforced | **Selection Add/Edit can write `approvedCtc` and `compensationApprovalStatus` directly, bypassing compensation approval (H)** |
| `compensationApprovals` (1400-1414) | hrUser or named | Selection›Add + createdByMe + `PENDING` | (1) named approver, was PENDING, keeps proposal/ids/`proposedCtc`/`stages`, status ∈ PENDING/APPROVED/REJECTED, `approvedCtc ≤ proposedCtc`; (2) Selection Add/Edit may only WITHDRAW (closing fields) | Yes: approver identity and ceiling | The approver may set APPROVED at an intermediate stage and choose the next `pendingApproverIds` (M) |
| `offers` (1429-1445) | hrUser or named | Offers›Add + createdByMe + status ∈ {PENDING_APPROVAL, **APPROVED**} + `portalToken==''` | stamped + `hrOfferStepOk` (a pending offer moves only by approval of the named approvers, or Offers›Approve when none are named, or by withdrawal) + keeps ids + Offers Add/Edit/Approve/Send/Withdraw/Record Response (**any field**) or named approver (approval fields) or Joining Postpone/Mark Not Joined → WITHDRAWN, or delete step | Partial | **An offer can be created already APPROVED. The offered CTC ≤ approved CTC gate is not in rules. After approval, Offers›Edit can change `offeredCtc`, `portalToken`, `portalTokenExpiresAt` (H)** |
| `preJoining` (1448-1458) | hrUser | Offers›Record Response + createdByMe + `PENDING` | keeps ids + Upload→UPLOADED, Verify→VERIFIED/UNDER_VERIFICATION/REUPLOAD_REQUIRED/REJECTED, Waive→WAIVED | **Yes: per-status permission** | Portal and HR item edits go through Admin routes |
| `joiningRecords` (1461-1474) | hrUser | Offers›Record Response + createdByMe + `DOCUMENTS_PENDING` | keeps ids; JOINED only by Confirm Joining; Joining actions (any field) or Pre-Joining actions (readiness fields) or delete step | JOINED gate enforced | — |
| `hrReferrals` (1479-1484) | hrUser | hrUser + `referredByUserId`==me + createdByMe + `SUBMITTED` | delete step only | identity | Process/Approve Reward impossible from the browser (not implemented) |
| `recruitmentAgencies` (1486-1494) | hrUser | Agencies›Add | Edit/Deactivate (any field) or View Performance (counter fields) or delete step | — | — |
| `hrRecruitmentCosts` (1496-1500) | hrUser | Recruitment Cost›Add | delete step only | — | `Edit` not possible |

**Other collections HR reads or writes from the browser that have NO rule of their own** (they fall to the catch-all `match /{collection}/{document=**}` at `firestore.rules:3835-3839`: any signed-in user may read **and write**). **Confirmed (code)** in the repo file:

| Collection | HR use | Risk |
|---|---|---|
| `employees` | `confirmJoining` creates the employee with `ctc`, `pan`, `dateOfBirth`, `phone` plus arbitrary `employeeExtras` (bank, UAN) (`hr-requirement-service.ts:4427-4466`). `useEmployees` reads it (`use-hr-config.ts:192-216`) | **High**: salary/PAN/DOB of every new joiner readable and editable by any signed-in user (in the repo ruleset). `employeeSensitive` is server-only (line 75), but HR does not use it |
| `users`, `departments`, `projects` | reference reads (`use-hr-config.ts:100-106`). Role recipients are resolved via `users` | General app exposure, not HR-specific |
| `userNotifications` | `dispatchNotification` writes from the browser (`src/lib/notifications.ts:249-257`) | Any signed-in user can write notifications to anyone (general) |

**Collections with their own non-HR rules that HR touches:**
- `userLogs` (3816-3821): read by **any signed-in user**. Create requires `timestamp==request.time` and `authUid==auth.uid`. Update/delete are false. See §10.12 for why the open read matters for HR.
- `officeHubMeetings` (2069-2081): the HR clause `ohHrInterviewMeeting` (2005-2008) lets any holder of Interviews Schedule/Reschedule/Cancel read, create and run any meeting carrying a non-empty `hrInterviewId`, without checking that the interview exists (L).

**HR browser writes that the repo rules would refuse** (deny-by-default):
- `hrEscalations` writes in `recordEscalationsSent` (dead code, no callers).
- Any write to `jobDescriptions`, `hrRequirementTemplates`, `recruitmentSources` (no browser writer exists).
- Referral status changes (no UI).

No live screen depends on a write the repo rules deny (**Inferred** from grep). Whether production has the same HR block is **Not verified at runtime**.

**Rules tests.** `tests/firestore-rules/stage2-hr.test.mjs` (emulator, 424 lines; read, not run) asserts:
- module-only reads (111-122);
- unfiltered service queries (124-145);
- named-approver dashboard queries (147-164);
- forward-only counters (166-179);
- draft-only creation, approver-only decisions, hard delete refused (181-225);
- counters by any member, including status FILLED (227-234);
- candidates, applications, interviews, compensation (never above proposal), offers (no live link on create; approval by named approver), acceptance → joining/checklist, confirm joining in one transaction, referrals/agencies/costs/settings/activity (236-416);
- Switch User browser-only (418).

No test asserts that a DRAFT cannot jump to OPEN, or that an offer cannot be created APPROVED above the approved CTC.

### 10.8 Storage rules

**Confirmed (code)** (`storage.rules`):
- `match /hr-resumes/{allPaths=**} { allow read, write: if false; }` (133-135).
- The catch-all signed-in rule excludes `hr-resumes/.*` (174).
- Candidate documents use `DOCUMENT_STORAGE_PREFIX = 'hr-resumes/documents'` (`src/lib/hr-document-portal.ts:409`). Full path `hr-resumes/documents/{org}/{candidateId}/{fileId}` (`hr-document-portal-server.ts:797-798`). They are therefore covered by both the explicit deny and the catch-all exclusion. **The prefix is excluded from the signed-in read rule.**
- Resumes: `hr-resumes/{org}/{resumeId}` (`src/lib/hr-resume.ts:16`, `api/hr/resumes/route.ts:58`).
- No HR component uses `firebase/storage` (grep: none). All bytes flow through Admin-SDK routes.
- Resume read path: `HR_RESUME_ID_PATTERN = /^[A-Za-z0-9]{16,40}$/` (`hr-resume.ts:32`), plus the caller's own `organizationId`. A resume id therefore cannot reach the `documents/` subtree.
- Document read path is pinned to `${DOCUMENT_STORAGE_PREFIX}/${org}/${candidateId}/` (`api/hr/documents/file/[documentId]/route.ts:40`).

Status: **FULLY IMPLEMENTED.** Residual issue: uploaded resumes are stored before the candidate exists, and abandoned uploads are never cleaned up (`api/hr/resumes/route.ts:24-31`) (L).

### 10.9 Server-side authorization per API route

All routes run on Node with the Admin SDK (which bypasses rules). "Org check" = record org vs caller org, skipped if either is empty.

| Route | Method | Auth | Resource / action | Org check | Input validation | Error disclosure | Logging |
|---|---|---|---|---|---|---|---|
| `api/hr/offer` (public) | GET | token only (query `?token=`) | — | n/a | trimmed. No pattern check (equality query) | Same 404 for unknown and cleared tokens (104-106). 410 when expired | No log for the VIEWED transition (117-119) |
| `api/hr/offer` (public) | POST | token in body | — | n/a | `decision` accept/reject. `declaration`, `reason`, `signedOfferUrl` free text, **no length limit or URL validation** | 404/409/410 messages | `recordHrActivity` as `candidate:<id>`, `pagePath:'/offer'` (156-171) |
| `api/hr/offer/email` | POST | Bearer | View Module + Offers›Send | yes (64) | `offerId` string. `to` validated by `isEmailAddress` | **SMTP error text returned** (150) | offer fields + `recordHrActivity` |
| `api/hr/appointment/email` | POST | Bearer | View Module + any of Joining Confirm/Postpone/Mark Not Joined/Manage Onboarding/Create Employee | yes (60) | `joiningId`, `to` | SMTP error text returned (147) | joining fields + activity |
| `api/hr/documents/portal` (public) | GET | token (`/^[a-f0-9]{48}$/`) | — | n/a | pattern (`hr-document-portal.ts:224`) | Distinct invalid/expired/closed states (404/410). `company` profile returned even for invalid tokens | Open count only (59-61) |
| `api/hr/documents/portal` (public) | POST | token | — | n/a | `action=='submit'` | generic | `logPortalActivity` |
| `api/hr/documents/upload` | POST multipart | token **or** Bearer (View Module + Pre-Joining›Upload) | — | yes (Bearer path, 100) | ≤10 files, per-file size ≤ `maxFileMb` (1-25), extension/MIME allow-list, magic bytes, note ≤400, document type ≤80, candidate additions ≤ `maxCandidateAdditions`. **Whole body parsed before checks** (69) | generic 500. 4xx messages | activity + `logServerActivity` with `requestProvenance` |
| `api/hr/documents/files` | POST | token or Bearer (Pre-Joining›Upload) | — | yes / own candidate | ids | generic | activity |
| `api/hr/documents/file/[documentId]` | GET | Bearer | View Module + Pre-Joining›View | yes (35) | path prefix pinned (40) | 404s | none (reads not audited) |
| `api/hr/documents/items` | POST | Bearer | View Module + Pre-Joining›Upload | yes | action add/update/remove. Lengths clamped | generic 500 | activity |
| `api/hr/documents/link` | POST | Bearer | View Module + Pre-Joining›Send Reminder | yes (70) | action enum, `validDays` 0-365, message ≤1000 | generic 500 | activity |
| `api/hr/documents/email` | POST | Bearer | View Module + Pre-Joining›Send Reminder | yes | `to` validated | `error` from mailer (≤300 chars) | activity |
| `api/hr/documents/adopt` | POST | Bearer | View Module + Offers›Record Response **or** Pre-Joining›Upload | yes (offer) | ids. `joining.offerId` must match | `accessErrorResponse` | none |
| `api/hr/resumes` | POST multipart | Bearer | View Module + Candidates›Upload Resume | own org folder | type, ≤5 MB, magic bytes | 422 messages | `logServerActivity` |
| `api/hr/resumes/[resumeId]` | GET | Bearer | View Module only (by design: "open to everyone in the HR module", 22-25) | own org folder | id pattern | 404 | none |
| `api/hr/sla` | GET | `Authorization: Bearer ${CRON_SECRET}` **only if `CRON_SECRET` is set** (55-58) | — | iterates all orgs | none | — | none (see §11) |

Response headers on file routes: `cache-control: private, no-store`, `x-content-type-options: nosniff`, sanitised `Content-Disposition` (`documents/file` 54-61, `resumes/[id]` 51-58). Word files are served as attachment; PDF and images inline. `next.config.ts` sets no security headers (no CSP/Referrer-Policy; grep found none). There is no `middleware.ts`/`proxy.ts`.

Status: **FULLY IMPLEMENTED** for authenticated routes. The cron route is fail-open (§10.17 #5).

### 10.10 Public candidate portals

`ClientSessionHandler` (`src/components/auth/ClientSessionHandler.tsx:25-30, 78-80`) treats `PUBLIC_PREFIXES = ['/offer/', '/documents/']` as no-session paths when a token segment follows. Pages: `src/app/(public)/offer/[token]/page.tsx` (client component; reads only `/api/hr/offer`) and `src/app/(public)/documents/[token]/page.tsx` (robots `noindex,nofollow`).

| Aspect | Offer portal (`/offer/<token>`) | Document portal (`/documents/<token>`) |
|---|---|---|
| Token generation | **In the browser**, at `sendOffer` (`hr-requirement-service.ts:3436-3444, 3908`): 24 bytes from `crypto.getRandomValues`, hex. **Falls back to `Math.random`** if WebCrypto is absent | **Server**: `randomBytes(24).toString('hex')` (`hr-document-portal-server.ts:122`) |
| Entropy | 192 bits (when WebCrypto is present) | 192 bits |
| Storage | `offers.portalToken` (plaintext). Readable by every HR module user. Writable by Offers Add/Edit/Send holders (rules 1436) | `candidates.documentPortal.token` (plaintext). Readable by every module user. **Writable by Candidates›Edit** (rules 1290) |
| Lookup | `where('portalToken','==',token).limit(1)` (`api/hr/offer/route.ts:87-97`) | `where('documentPortal.token','==',token)`. Soft-deleted candidates are refused (`hr-document-portal-server.ts:416-423`) |
| Expiry | `portalTokenExpiresAt` = now + `portalTokenValidityDays` (default 15) set at send (3909-3918). Checked on GET/POST (109-112, 144-147). Offer `validUntil` is also checked via `evaluateOfferValidity` | `expiresAt` = now + `linkValidDays` (default 30; 0 = never; clamp 0-365) (`hr-document-portal.ts:308-311, 354`). `documentPortalState` (211-216). Re-checked on every route. HR can set no expiry |
| Revocation | Token cleared on accept, reject, withdraw, expiry (route 180, 265; service 4015, 4098, 4155; SLA 212) | `close` / `regenerate` actions (`api/hr/documents/link/route.ts:94-106`). A closed or expired link is replaced, not revived, by `ensureOpenDocumentPortal` (691-704). Portal settings `enabled=false` closes all links |
| Rate limiting / brute force | **None** (no middleware, no limiter; grep). Brute force is infeasible at 192 bits. Each call costs Firestore reads, an unthrottled amplification vector (L-M) | **None**. Same |
| Data returned | `candidateView` (44-67): name, designation, grade, department, project, location, reporting manager, employment type, **offered CTC and CTC breakup**, joining bonus, probation, conditions, joining/valid dates, letter URL, status. Plus the rendered letter and company profile | `buildDocumentPortalView` (264-309): name, designation, joining date (only after the configured welcome stage), expiry, HR message, intro, limits, contact, items (type, level, note, due date, status, remarks, file names/sizes) (`documentPortalItemView` 197-214). Never paths or emails (test `hr-document-portal.test.mjs:283`) |
| Write paths | Accept: creates joining record (transaction with counter), checklist, application stage. Reject: offer + application | Upload, remove file, submit |
| Upload validation | `signedOfferUrl` is an unvalidated string (stored only; not rendered as a link in HR UI, `offer-panel.tsx:801`) | Extension or reported MIME must map to an allowed kind (`documentContentType` 427-434). Size (437-447). **Magic-byte check** (450-468: PDF, JPEG, PNG, WEBP, OLE `.doc`, ZIP `.docx`). Filename whitelist sanitiser (`hr-document-portal-server.ts:107-115`). Storage path built from server ids only, so no path traversal. **No malware scanning. OLE `.doc` (macro-capable) accepted. Any ZIP passes as `.docx`** |
| Token in logs/audit | HR trail/audit records `pagePath:'/offer'`, never the token (route 169-170). Email bodies carry the link. The token travels in the **query string** of `GET /api/hr/offer?token=`, so it will appear in platform request logs (**Inferred**) | Same: audit records `pagePath:'/documents'` (`hr-document-portal-server.ts:682-683`). GET `?token=` is in the query string (**Inferred**: request logs) |
| Concurrency | **Status check outside the transaction** (148-154, transaction 213-267). Two concurrent accepts, or HR's `acceptOffer` (service 3959 vs 3972) racing the portal, can each create a joining record and checklist (M) | Upload uses a transaction per document. Limits are re-checked inside it (194-238) |
| Side effects missing | Portal accept/decline **does not send HR notifications and does not refresh requirement counters** (compare service 4041-4057, 4122-4139) | — |
| Evidence quality | `acceptanceIp` = raw `x-forwarded-for` header (263), client-influenced (L) | — |

Status: **FULLY IMPLEMENTED** functionally, with the gaps above. Offer GET does not check `offer.isDeleted`. This is mitigated because a SENT/VIEWED offer cannot be soft-deleted (`hr-delete.ts:136-142`).

### 10.11 Data validation and integrity

| Control | Where | Assessment |
|---|---|---|
| Client-only validation | Field control (`hr-field-control.ts`), `validateRequirementInput` (service 627), CTC band/variance (`evaluateCtcAgainstBand`), stage moves (`evaluateStageMove`), offer CTC gate (3446-3452), feedback-revision policy (2811-2834), delete blockers (`hrDeleteBlocker`, service 5009) | **All run in the browser**. Rules re-check only the subset in §10.7 |
| Double-submit guard | `guardInFlight` (`src/lib/hr-in-flight.ts:12-33`): identical calls (name + JSON args) share one in-flight promise in a module-level Map | Per browser tab only. Does not stop two tabs, two users, retries after settle, or portal-vs-HR races. Tests: `tests/hr-in-flight.test.mjs` (shared run, distinct args, re-run after settle, shared failure, name isolation) |
| Undefined-safe writes | `src/lib/firestore-safe-writes.ts` wraps `addDoc/setDoc/updateDoc/runTransaction/writeBatch` with `stripUndefined`. Used by the HR service (import line 20). Admin routes use `withoutUndefined` (`hr-document-portal-server.ts:155-157`) | FULLY IMPLEMENTED. Tests: `hr-resume-and-safe-writes.test.mjs:52-99` |
| Numbering | Requirement/offer/joining numbers in transactions (`nextHrNumber` 374-378). Candidates/referrals/agencies/interviews via `allocateHrNumber` (own transaction, 385-388). Employee code from a perpetual counter in the confirm transaction (398-412). Portal accept duplicates the joining counter logic on the Admin SDK (`api/hr/offer/route.ts:207-224`) | Race-safe per counter. Counter docs are writable by any module user (forward-only) |
| Multi-document consistency | Most transitions are sequential `updateDoc` calls (for example `sendOffer` 3912-3938, `acceptOffer` 4007-4057). Only numbering and `confirmJoining` (4413-4485) are transactional | A browser closing mid-flow leaves partial state (offer SENT without application OFFERED, or acceptance without checklist) (**Inferred**, M-L) |
| Approver integrity | Approvers resolved in the browser (`resolveStageApprovers`) and written to `pendingApproverIds` | The rules trust whatever list the submitter writes (§10.7) |
| Text lengths | Admin routes clamp most strings. Public offer POST does not | L |

### 10.12 Audit logging

**Two trails** (**Confirmed (code)**):

1. **`hrActivities`** (HR's own, shown in the requirement Activity tab and the candidate documents page).
   - Browser: `logHrActivity` (`hr-requirement-service.ts:429-462`) writes organizationId, entityType, entityId, requirementId, action, summary, oldValue, newValue, userId, userName, remarks, serverTimestamp. It is awaited, so a failure fails the transition.
   - Server: `recordHrActivity` (`src/lib/hr-activity-server.ts:20-54`) does the same.
2. **`userLogs`** (central audit; Application Update Status and Settings › Audit Logs).
   - Every `logHrActivity` also calls `logUserActivity(... hrActivityAuditFields(input))` (fire-and-forget, 456-461).
   - Every `recordHrActivity` calls `logServerActivity` (46-53).
   - `hrActivityAuditFields` (`src/lib/hr-audit.ts:111-142`) maps to module "HR & Recruitment", actionType (`HR_ACTION_TYPES` 43-72), field diff when both old and new exist, `recordRef`, `collectionName`/`documentPath`, status `failed` when the action contains "failed".
   - Portal actors are recorded as `candidate:<id>` (`hrCandidateAuditUserId` 145).
   - Tests: `tests/hr-audit.test.mjs` (module/route, action types, event shape, failed sends, reference extraction, collection map, pay fields masked for viewers without View Sensitive).

**Sensitive-field handling.** `src/lib/audit/audit-redact.ts` applies two policies:
- **Secrets** (key names ending password/token/otp/secret/…) are replaced before storage (`sanitizeAuditDetails`, called from `buildAuditEventFields`, `audit-event.ts:111`). A field named `portalToken` would be redacted.
- **Personal data** in `DEFAULT_SENSITIVE_FIELDS` (35-73) is **stored raw and masked only on display** (`maskSensitiveValues` in `audit/server/audit-viewer.ts`). The list includes `ctc, currentCtc, expectedCtc, proposedCtc, approvedCtc, offeredCtc, budgetedCtc, maximumApprovedCtc, annualCtc, monthlyCtc, joiningBonus, bandMin, bandMax, salary, dateOfBirth, dob, pan, aadhaar, bankAccount, uan, pfNumber`, etc.
- HR writes such values into audit details: `updateRequirement` patch (792), `updateCandidate` patch (2179), selection (3057), CTC entry (3190-3191), settings patch (307).
- The `userLogs` rule allows **read by any signed-in user** (`firestore.rules:3816-3818`, comment "Reads stay open to every signed-in user for now").
- **Inferred, High:** raw HR salary and DOB values are readable organisation-wide through the SDK. Masking protects only the server-rendered audit viewer.

**Gaps (writes with no activity/audit entry)** (**Confirmed (code)**, from a scan of service functions plus routes):

| Operation | Location |
|---|---|
| Add to talent pool | `addToTalentPoolUnguarded` (2216-2262) |
| Legacy URL upload (dead) | `recordDocumentUploadUnguarded` (4265-4287) |
| Pre-joining checklist generation | `generatePreJoiningChecklist` (4185-4263). The acceptance is logged |
| Offer VIEWED by the candidate | `api/hr/offer/route.ts:117-119` |
| SLA sweep writes: SLA state, `escalationsSent`, **offer EXPIRED**, joining reminders/readiness | `api/hr/sla/route.ts:142, 196-198, 212, 295-299` |
| Checklist adoption | `api/hr/documents/adopt/route.ts` |
| HR reading a candidate file or resume | `documents/file`, `resumes/[id]` (no read audit) |
| System cascades | `refreshRequirementCounters`, `refreshJoiningDocumentState`, `refreshAgencyPerformance`, `recomputeInterviewSummary` (expected) |

`hrActivities` is append-only in rules (1180-1183). `userLogs` is append-only (3820). Members can add entries but cannot alter them.

Status: **PARTIALLY IMPLEMENTED** (broad coverage; the gaps above; PII stored raw in an org-readable collection).

### 10.13 Soft deletion and restoration

**Confirmed (code)**:
- `src/lib/hr-delete.ts`: `HR_DELETABLE` (37-50) lists 12 kinds with collection, label, permission page and actions: requirement, manpowerPlan, candidate, application, talentPool (Remove/Delete), interview, selection, offer, joining, referral, agency, cost.
- `hrDeleteBlocker` (101-149) refuses deletion while dependants are live:
  - requirement or candidate with moving applications;
  - application with a joining, an offer, a scheduled interview or an open selection;
  - a scheduled interview;
  - selection with an offer or a pending compensation approval;
  - offer that is SENT/VIEWED/ACCEPTED or has a joining;
  - joining that is JOINED.
- `hrRestoreBlocker` (152-164) requires parents to be restored first.
- Service `deleteHrRecordUnguarded` (5000-5038):
  - writes `isDeleted, deletedAt, deletedBy, deletedByName, deleteReason` plus update stamps;
  - cascades `deletedWith: '<kind>:<id>'` to finished applications and, for candidates, talent-pool entries (`deleteWith` 4932-4945);
  - syncs the talent-pool flag, logs "Deleted", refreshes requirement counters.
- `restoreHrRecordUnguarded` (5041-5086) reverses this, including `restoreWith` by marker (4948-4954).
- Rules allow only the soft-delete field set, through `hrDeleteStep` (1112-1115), per page Delete action. No `allow delete` anywhere, so hard delete is refused (test `stage2-hr.test.mjs:224`).
- UI:
  - `HrDeleteButton` (`hr-delete-button.tsx:55`; reason optional) is used for 11 kinds (not `cost`).
  - `settings-deleted-records.tsx` lists every kind via `useHrCollection(..., {includeDeleted:true})` (lines 30-50) and offers Restore to holders of the kind's Delete action (89).
- Readers: `useHrCollection` hides `isDeleted` rows (`use-hr-config.ts:241`). The SLA job skips deleted records (126, 210, 240). Portal lookups skip deleted candidates.
- Pre-joining document rows removed via `api/hr/documents/items` (`remove`, 132-158) are soft-deleted with a reason but are **not** in `HR_DELETABLE`, so they have **no restore UI**.
- Storage objects are never deleted on soft delete. A file removed by HR/candidate via `documents/files` **is hard-deleted from Storage** (102).
- Tests: `tests/hr-delete.test.mjs` (kind→collection/page/action map, deleted rows stop counting, each blocker case, restore order, naming, finished-stage list and marker).

Weaknesses:
- Blockers are client-side only: rules allow the soft-delete write regardless of dependants (L).
- Broad Edit permissions (Candidates›Edit, Offers›Edit, Selection›Edit, Agencies›Edit, Manpower Planning›Edit, Joining actions, Requirement writer actions) can set `isDeleted` without holding Delete, because their update clauses do not pin fields (M).

Status: **FULLY IMPLEMENTED** (soft delete/restore), with the above caveats.

### 10.13a Security-relevant tests (read, not run)

Runner: `npm run test:hr` (`package.json:36`) runs the node tests. The emulator rules tests live in `tests/firestore-rules` (their own package).

| Test file | What it asserts (security-relevant) | Gaps it leaves |
|---|---|---|
| `tests/firestore-rules/stage2-hr.test.mjs` | Module-only reads. Named-approver queue reads. Forward-only counters. Draft-only create. Approver-only decisions on pending requirements. Hard delete refused. Compensation never above proposal. Offers created without a live link. Per-status pre-joining actions. JOINED only by Confirm Joining. Switch User refused for stamps | No negative test for DRAFT → OPEN by a writer, offer created APPROVED above the approved CTC, Selection writer setting `approvedCtc`, Candidates›Edit writing `documentPortal`/`isDeleted`, stage skipping by approvers. Line 229 positively asserts any member can set FILLED |
| `tests/hr-delete.test.mjs` | Delete/restore blockers and the kind→page→action map | Pure functions only; does not exercise rules |
| `tests/hr-in-flight.test.mjs` | Same-argument calls share one run; different args and names isolated; failures not sticky | Single-process only |
| `tests/hr-document-portal.test.mjs` | 48-hex token, expiry/closed states, file-kind and size problems, magic-byte refusal of renamed programs, colon-free filenames, candidate view without paths/HR fields, escaped email, portal actions audited as `candidate:<id>` | Route handlers (auth branches, transactions) not tested |
| `tests/hr-resume-and-safe-writes.test.mjs` | `stripUndefined`, resume type/size/magic checks, safe filenames, resume id pattern cannot leave the folder | — |
| `tests/hr-audit.test.mjs` | HR events mapped to module/collection/record; failed sends flagged; pay fields masked on the audit screens for viewers without View Sensitive | Does not test that raw values are absent from storage (they are present by design) |
| `tests/hr-offer-email.test.mjs`, `tests/hr-interview-email.test.mjs` | HTML escaping of record text; settings sanitising (bad links/addresses dropped) | — |

No test covers `/api/hr/offer` (public accept/decline), `/api/hr/sla`, or any HR API route's permission checks (grep: no test imports these routes).

### 10.14 Data-exposure matrix (who can read what, per the repo rules)

"Module user" = holds `HR & Recruitment › View Module`. "Signed-in" = any authenticated app user. **Confirmed (code)** from the rules cited. Production is **Not verified at runtime**.

| Data | Stored in | Module user (no page rights) | Named approver / interviewer without the module | Any signed-in user | Candidate (token) |
|---|---|---|---|---|---|
| Candidate PII (name, mobile, email, DOB, PAN if captured, address, current/expected CTC, notice period) | `candidates` | **Read all** (1287) | No | No | Own name only (portal views) |
| Portal tokens | `candidates.documentPortal.token`, `offers.portalToken` | **Read all** | No | No | Own |
| Resume files | Storage `hr-resumes/{org}/…` | Via `GET /api/hr/resumes/[id]` with View Module only | No | No | No |
| Candidate documents (ID proofs, salary slips) | Storage `hr-resumes/documents/…` | Needs Pre-Joining › View (route) | No | No | File names only |
| Requirement budget (`budget.expectedCtc` etc.) | `hrRequirements` | **Read all** (1262) | Own pending ones | No | No |
| Interview feedback (scores, comments) | `interviewFeedback` | **Read all** (1350) | No (needs the module) | No | No |
| Proposed/approved CTC | `selectionProposals`, `compensationApprovals` | **Read all** (1385, 1401) | Own pending approvals | No | No |
| Offer terms (CTC breakup, bonus) | `offers` | **Read all** (1430) | Own pending approvals | No | Own offer (`candidateView`) |
| Joining record (CTC, dates) | `joiningRecords` | **Read all** (1462) | No | No | No |
| New-employee record (CTC, PAN, DOB, extras) | `employees` | yes | yes | **Read/write** (catch-all 3835-3839) | No |
| HR activity trail (incl. raw CTC in old/new values) | `hrActivities` | **Read all** (1181) | No | No | No |
| Central audit copy of HR activity (raw CTC/DOB in details) | `userLogs` | yes | yes | **Read** (3816-3818) | No |
| HR settings (approval matrix, CTC bands, email cc lists) | `hrSettings` | **Get** (1161) | No | No | No |
| SLA escalation records | `hrEscalations` | Read (1187) | No | No | No |

The UI-level masks (`canViewSalary`, the referrals "see all" switch `referrals.tsx:59`, the approval inbox "mine/all" tabs `approval-inbox.tsx:76-85`) do not change this matrix.

### 10.15 Enforcement matrix for the key controls

| Control (spec "control rule") | UI | Service (browser) | Firestore rule | Admin route | Net |
|---|---|---|---|---|---|
| Only approvers named on the current stage decide a requirement | Approval inbox shows own items | `pending.includes(acting.userId)` (1244) | `hrRequirementDecision` (1231-1237) + `hrRequirementApprovals` create (1271-1275) | — | Enforced for the *decision*. Stage order is not enforced |
| A requirement goes through approval before recruiting | Submit flow | `submitRequirement` resolves the chain | **Not enforced for DRAFT** (1222-1228) | — | Bypassable by writers |
| Offer CTC ≤ approved CTC | Button disabled | `createOffer` check (3446-3452) | **Not enforced** (1431-1436) | — | Browser-only |
| Compensation approved ≤ proposed | — | `actOnCompensationApproval` | `approvedCtc ≤ proposedCtc` (1407) | — | Enforced. But the proposal itself is editable by Selection writers (1389) |
| Offer needs approval when the matrix says so | — | `createOffer` sets PENDING_APPROVAL | Create allows APPROVED (1432) | — | Browser-only |
| Feedback is append-only | — | revision writes a new doc | No update rule (1349-1355) | — | Enforced |
| Only panel members submit feedback | My Interviews | 2789 | `hrInterviewerOf` or Revise Feedback (1353-1354) | — | Enforced |
| Only Confirm Joining marks JOINED / creates the employee | Joining panel | `confirmJoining` | JOINED gate (1467). But `employees` is open (catch-all) | — | Partly |
| Document status changes need the matching action | Pre-joining screens | `verifyDocument` | Per-status actions (1454-1457) | Upload/items/files routes check Pre-Joining actions | Enforced |
| Portal link issued only by Send Reminder holders | Candidate documents page | — | **Candidates › Edit can write `documentPortal`** (1290) | `documents/link`, `documents/email` check Send Reminder | Bypassable by Candidates › Edit |
| Soft delete only by the page's Delete holders | `HrDeleteButton` | blockers (5009) | `hrDeleteStep` (1112-1115). But Edit clauses also allow `isDeleted` | — | Partly |
| Salary visible only to sensitive-data holders | `canViewSalary` | — | **No field-level protection** | — | UI-only |
| Department/project scoping | Filters | — | none | org check only | Not implemented |
| Double submit | `busyRef` in dialogs | `guardInFlight` | — | Portal accept not atomic | Partly |

### 10.16 What must be verified against production

**Not verified at runtime**, listed for the reader's follow-up:
1. Whether the published Firestore ruleset contains the HR block at lines 1051-1500 and `ownRules` entries 128-133 (HR rule changes are partly unpublished).
2. Whether `employees` and `userLogs` are as open in production as in the repo file.
3. Whether `CRON_SECRET` is set in the App Hosting backend. It is not declared in `apphosting.yaml`; the `scripts/setup-cloud-scheduler.sh` header says it was unset.
4. Whether the Cloud Scheduler job `hr-sla` exists, and whether an Office Hub cron job exists (it is not in the script).
5. Whether `userPermissions/{uid}` documents are current for HR users (rules depend on them).
6. Platform request-log retention for query strings containing portal tokens.
7. Body-size limits enforced by the hosting front end for the multipart upload route (no app-level limit before parsing).

### 10.17 Potential weaknesses (severity-ranked)

| # | Sev | Weakness | Evidence | Impact (one line) |
|---|---|---|---|---|
| 1 | **High** | Hiring approval and CTC controls enforced only in browser code: requirement writers can move a DRAFT to any status and name their own approvers; offers may be created `APPROVED`; Selection writers can set `approvedCtc`/`compensationApprovalStatus`; offered CTC ≤ approved CTC is not in rules; Offers›Edit can change CTC after approval | `firestore.rules:1222-1228, 1263-1267, 1389, 1431-1436`; `hr-requirement-service.ts:3446-3452`; test `stage2-hr.test.mjs:196` | Spec control rules (approval matrix, compensation approval, CTC ceiling) can be bypassed by any user holding the corresponding write permission |
| 2 | **High** | Salary/PII visibility is UI-only; every `View Module` holder (including interviewers and referrers, who must hold it) can read all candidates, CTCs, offers, feedback, joining records | `use-hr-config.ts:175-179, 224-250`; `firestore.rules:1053-1060, 1262-1462`; `module-layout-shell.tsx:102-108` | `View Sensitive Data`/`View Financial Values`/`View Feedback` do not protect data |
| 3 | **High** | `userLogs` readable by any signed-in user while HR audit details carry raw CTC/DOB/phone (masked only in the viewer) | `firestore.rules:3816-3818`; `audit-redact.ts:1-17, 35-73`; service 792, 2179, 3057, 3190-3191 | Organisation-wide exposure of candidate/employee pay and personal data |
| 4 | **High** | `employees` has no rule (catch-all read/write for any signed-in user); `confirmJoining` writes CTC, PAN, DOB, phone, `employeeExtras` there | `firestore.rules:3835-3839`; service 4427-4466 | Any employee can read or alter new joiners' salary and identity data (repo ruleset; production not verified) |
| 5 | Med | `/api/hr/sla` is fail-open when `CRON_SECRET` is unset; the scheduler script states it is set "nowhere" | `api/hr/sla/route.ts:55-58`; `scripts/setup-cloud-scheduler.sh:24-30` | Anyone can trigger the sweep (writes + notifications). Idempotent markers limit repeat harm |
| 6 | Med | Offer acceptance not atomic: status check outside the transaction (portal and HR paths) | `api/hr/offer/route.ts:148-154 vs 213-267`; service 3959 vs 3972 | Duplicate joining records and checklists on double submit or a concurrent HR/candidate accept |
| 7 | Med | Field-unpinned Edit clauses: Candidates›Edit can rewrite `documentPortal` (token/expiry/status) and `isDeleted`; other Edit rights can soft-delete without Delete | `firestore.rules:1289-1296, 1436, 1389, 1468, 1490` | Bypasses `Pre-Joining › Send Reminder` and the per-page Delete permission |
| 8 | Med | Any module user can rewrite requirement counters and status (to FILLED), and application panel scores | `firestore.rules:1244-1249, 1306`; test lines 228-229 | Integrity of requirement status/figures depends on goodwill of every module user |
| 9 | Med | Named approvers can skip stages and choose arbitrary next approvers (requirements, compensation, offers) | `firestore.rules:1231-1237, 1403-1407, 1422-1427, 1438-1440` | Multi-stage approval chains collapse to the first approver |
| 10 | Med | Unauthenticated upload accepts macro-capable `.doc` and any ZIP as `.docx`; no malware scan; no rate limiting; whole multipart body parsed before size checks | `api/hr/documents/upload/route.ts:69-133`; `hr-document-portal.ts:411-418, 450-468` | Malicious documents can reach HR staff PCs; resource-exhaustion vector |
| 11 | Low | Offer token minted in the browser with a `Math.random` fallback; stored plaintext; readable by all module users; sent in query strings | service 3436-3444; `api/hr/offer/route.ts:100` | Weaker provenance; token visible in logs and to all HR users |
| 12 | Low | No organisation check in rules; routes skip the org check when a record lacks `organizationId` | `firestore.rules:1071`; e.g. `documents/link/route.ts:70` | Tenant isolation relies on single-tenant deployment (**Inferred**) |
| 13 | Low | `hrCounters` writable by any module user; `hrActivities` entries can be added at will (own name) | `firestore.rules:1171-1183` | Number gaps; noise in the activity trail |
| 14 | Low | Delete blockers and feedback-revision policy client-only | service 5009, 2811-2834; rules 1112-1115, 1349-1355 | Records can be soft-deleted while dependants are live; authors can revise when policy says no |
| 15 | Low | SMTP/mailer error text returned to the browser | `offer/email/route.ts:150`; `appointment/email/route.ts:147`; `hr-document-portal-server.ts:757-769` | Minor infrastructure detail disclosure |
| 16 | Low | `acceptanceIp` from `x-forwarded-for`; public POST text fields unbounded | `api/hr/offer/route.ts:156-266` | Weak acceptance evidence; oversized documents |
| 17 | Low | `ohHrInterviewMeeting` grants Office Hub meeting read/create/run to Interviews schedulers for any meeting with a non-empty `hrInterviewId` | `firestore.rules:2005-2008, 2072-2081` | Office Hub permission bypass for HR schedulers |
| 18 | Low | `skipSelfApproval` passes a stage whose only approver is the requester | service 968-976 | Self-raised requisitions skip that stage (configurable) |
| 19 | Low | `/hr` dashboard and `/hr/tasks` open to all module users regardless of `Dashboard › View` | `module-layout-shell.tsx:125, 155` | Organisation-wide hiring counts visible to every module user |
| 20 | Low | No security headers (CSP, Referrer-Policy) on public portals | `next.config.ts` (none) | Relies on browser defaults (`strict-origin-when-cross-origin`) for token-in-path pages |

---

## 11. Automation and notification inventory

Scope: every automated or notification process that touches HR Recruitment & Onboarding at HEAD `e75c8842`. Static reading only. No route, email or job was run.

Labels: **Confirmed (code)**, **Inferred**, **Not verified at runtime**.

### 11.1 Delivery channels (shared infrastructure)

| Channel | Mechanism | Evidence | Notes |
|---|---|---|---|
| In-app bell (browser-initiated) | `dispatchNotification(recipients, payload)` writes one `userNotifications` doc per recipient in 400-doc batches. Roles resolve via `users.role in [...]`, designations via the people index | `src/lib/notifications.ts:148-166, 219-269` | Never throws; returns 0 on failure. `userNotifications` has no rule of its own, so it falls to the catch-all (`firestore.rules:3835`) |
| In-app bell (server) | `dispatchNotificationServer` (Admin SDK) | `src/lib/notifications-server.ts:59-106` | Same shape. Role resolution via `users.role in` (31-49) |
| Mobile/web push (FCM) | Browser: after the commit, `requestPushDelivery(ids)` posts to `/api/notifications/push` with the caller's ID token (route verifies at line 45), 8 s deadline. Server: `sendPushToUsers` | `notifications.ts:259-300`; `src/lib/push-server.ts:111`; `notifications-server.ts:90-99` | Push failure never fails the save |
| Email (SMTP) | `sendEmail` in `src/lib/mail.ts` (nodemailer). Env: `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS` (secret `smtp-pass` in `apphosting.yaml:39-40`), `SMTP_FROM_NAME`, `SMTP_FROM_EMAIL` | `mail.ts:24-76` | Returns `{success:false,'SMTP credentials missing'}` when unset (47). Logos are attached inline (`email-inline-images.ts`) |
| Office Hub email | Office Hub's provider (wraps `sendEmail`), gated by Office Hub `emailNotificationsEnabled` | `office-hub-server.ts:116-122, 295, 464` | Used for interview invitations and updates |
| Scheduled HTTP jobs | Cloud Scheduler → GET route with `Authorization: Bearer $CRON_SECRET` | `scripts/setup-cloud-scheduler.sh:105-136, 161` | Script states `vercel.json` crons are inert on Firebase App Hosting (lines 6-16) |

HR's own wrapper `notifyHr` (`src/lib/hr-requirement-service.ts:476-506`):
1. Returns early if `settings.notifications[event]` is false (488).
2. De-duplicates user ids.
3. Calls `dispatchNotification` with `type:'record_assigned'`, `module: HR_RECRUITMENT`, severity default INFO.

The comment says it is "never awaited". In fact every call site awaits it, but it cannot throw because `dispatchNotification` swallows errors. It runs **in the signed-in user's browser**: if the tab closes mid-transition, later notifications are not sent (**Inferred**).

### 11.2 Inventory

| # | Process | Trigger | Channel | Recipients | Executor | Failure handling | Logging | Status |
|---|---|---|---|---|---|---|---|---|
| 1 | Offer email (auto) | HR presses Send on an APPROVED offer; runs unless `settings.offers.email.autoSend === false` (`offer-panel.tsx:187-212`) | SMTP + PDF letter attachment | Candidate (`sentToEmail` / `candidateEmail` / candidate record), HR-configured CC, reply-to | Browser → `POST /api/hr/offer/email` (Offers›Send) | 502 with reason. `emailError` stored on offer. Toast "Offer sent, but the email was not delivered" | `emailSentAt/Count` on offer. `hrActivities` + `userLogs` ("Offer emailed" / "Offer email failed") | FULLY IMPLEMENTED (Not verified at runtime) |
| 2 | Offer email (manual resend) | "Email" action on an offer (`offer-panel.tsx:842`) | SMTP | Candidate or typed address | same route | same | same | FULLY IMPLEMENTED |
| 3 | Appointment letter email | Dialog on joining (`appointment-email-dialog.tsx:40`) | SMTP + PDF | Candidate + CC | `POST /api/hr/appointment/email` (any Joining action) | 502. `appointmentEmailError` | joining fields + activity | FULLY IMPLEMENTED |
| 4 | Document upload-link email (manual) | "Send link" (`send-document-link-dialog.tsx:52`, `candidate-documents-dialogs.tsx:327`) | SMTP | Candidate + CC | `POST /api/hr/documents/email` (Pre-Joining›Send Reminder). Creates or keeps an open link | `ok:false` → 502. `documentPortal.emailError` | link fields + activity | FULLY IMPLEMENTED |
| 5 | Document link on portal acceptance | Candidate accepts on `/offer/<token>` with portal `enabled && autoSendOnOfferAccepted` (default true) | SMTP | Candidate | `next/server` `after()` inside `POST /api/hr/offer` (`api/hr/offer/route.ts:303-336`) | try/catch → `console.error` only. The acceptance is never affected | activity via `sendDocumentPortalEmail` | FULLY IMPLEMENTED |
| 6 | Document link on HR-recorded acceptance | HR records acceptance (`acceptOfferUnguarded`, service 4059-4082) | SMTP | Candidate | Browser → `/api/hr/documents/email` | Outcome returned to the caller | "Document upload link emailed/not emailed" activity | FULLY IMPLEMENTED |
| 7 | Interview invitation to candidate | `scheduleInterview` when `addToOfficeHub ?? settings.interviews.officeHub.enabled` (service 2604-2640) | Office Hub meeting → Google Calendar invite and/or Office Hub email using HR's designed template | Candidate as outside guest (`withLink` per seating choice) | Browser Office Hub `createMeeting` → `POST /api/office-hub/meetings/email-invitations` → `sendMeetingInvitationEmails` → `emailGuests` with `interviewGuestRenderer` (`office-hub-server.ts:376, 397-438`; `hr-interview-email-server.ts:48-115`) | Meeting failure becomes a warning; the interview stays scheduled (`hr-interview-meeting.ts:358-360`). A failed send goes into `notes` | Meeting `guestInvitationsSentTo`. HR activity "Interview scheduled" | FULLY IMPLEMENTED (depends on Office Hub email settings; Not verified at runtime) |
| 8 | Interview invitation to panel | Same | Office Hub in-app invitation, optional email, Google Calendar | `interviewerIds` (+ scheduler as organiser) | Office Hub service | Notes/warnings | Office Hub trail | FULLY IMPLEMENTED |
| 9 | Panel notice when no Office Hub meeting | No meeting raised (setting off or failed) (service 2644-2670) | In-app + push (`interviewScheduled`) | Panel split by office/remote, with venue or link | Browser `notifyHr` | swallowed | none beyond "Interview scheduled" | FULLY IMPLEMENTED |
| 10 | Reschedule / cancel notice to candidate | `rescheduleInterview` / `cancelInterview` with an Office Hub meeting (service 2706-2722, 2749-2756) | Office Hub update; guest email via `sendMeetingGuestUpdate` (only guests Office Hub itself emailed and Google does not update) | Candidate, panel | Browser → `/api/office-hub/meetings/email-invitations` (`kind: changed/cancelled`) | Warnings returned. `officeHubError` stored | Interview activity | FULLY IMPLEMENTED |
| 11 | Interview reminders | Office Hub `reminderOffsets` from HR settings (`hr-interview-meeting.ts:331`) → `officeHubReminders` rows | In-app/push/email by Office Hub | Panel (participants) | `GET /api/office-hub/cron` (CRON_SECRET **required**, else 503) | Office Hub sweep result | Office Hub | **PARTIALLY IMPLEMENTED**: the cron route is **not** in `setup-cloud-scheduler.sh` JOBS (lines 112-136) or `vercel.json`. Whether it is scheduled is Not verified at runtime |
| 12 | Workflow notifications (19 events) | State transitions in the service (table 11.3) | In-app + push | Named users and/or roles | Browser `notifyHr` | swallowed | Transition activity entry | FULLY IMPLEMENTED |
| 13 | `requirementSubmitted`, `interviewFeedbackPending` | — | — | — | No sender (grep: only in the settings type and defaults, `hr-requirement.ts:1264, 1273, 1594, 1603`) | — | — | CONFIGURATION ONLY |
| 14 | SLA state refresh + escalation | Daily `GET /api/hr/sla` (`hr-sla`, "0 1 * * *", Asia/Kolkata; script line 119, TZ line 50) | In-app + push (`tat_escalation`) + `hrEscalations` doc | Recruiter(s), department HOD, requesting manager, role holders (HR Manager / HR Head / Director, Director HR, MD, ED / literal role) | Admin SDK route (`api/hr/sla/route.ts:120-199`) | No try/catch: one error aborts the run (500); idempotent markers make reruns safe | `hrEscalations` only. No `hrActivities`/`userLogs` | FULLY IMPLEMENTED in code. Scheduling and `CRON_SECRET` Not verified at runtime |
| 15 | Offer expiry | Same daily job (201-229) | Offer → `EXPIRED`, token cleared. In-app to primary recruiter | Primary recruiter | Admin SDK | as above | **None** (no activity; requirement counters not refreshed) | PARTIALLY IMPLEMENTED (works; audit and counter gaps; date skew, §11.7) |
| 16 | Pre-joining / joining reminders (internal) | Same daily job (231-300), offsets `documents.reminderDays` (default `[7,3,1,0]`) | In-app + push | Primary recruiter, requesting manager, all "HR Manager" role holders | Admin SDK | as above | `remindersSent` on joining only | FULLY IMPLEMENTED (wording bug, §11.7) |
| 17 | Candidate-facing document reminders | — | — | — | Only the manual #4. No scheduled email to candidates | — | — | NOT IMPLEMENTED |
| 18 | Offer pre-expiry reminder (candidate or recruiter) | — | — | — | Only the post-expiry notice (#15) | — | — | NOT IMPLEMENTED |
| 19 | Approval-pending reminders / escalation for approvers | — | — | — | SLA clock starts at approval (`slaStartedAt` set by the decision; route skips `Not started`, line 145) | — | — | NOT IMPLEMENTED |
| 20 | HR alert on candidate portal actions (accept, decline, uploads, "Submit documents") | — | — | — | Portal routes write activity only. `POST /api/hr/offer` does **not** call `notifyHr`-equivalent (compare service 4041-4055, 4122-4137) | — | activity | NOT IMPLEMENTED (BROKEN parity with the HR-recorded path) |
| 21 | Browser escalation helpers `evaluateRequirementEscalations`, `recordEscalationsSent`, `expireStaleOffers` | none (no callers; grep) | — | — | Browser SDK (service 2018-2124, 4808-4847) | `recordEscalationsSent` would be refused writing `hrEscalations` (rules 1186-1188) | — | BROKEN (dead code) |
| 22 | Requirement counter cascade | After every pipeline/interview/selection/offer/joining/delete step (`refreshRequirementCounters`, service 1952) | Firestore | — | Browser | swallowed in places (`.catch(() => null)`) | none | FULLY IMPLEMENTED (not run by portal accept/decline or SLA expiry) |
| 23 | Joining document readiness | After document upload/verify/remove/add (`refreshJoiningDocumentState` service 4329; `refreshJoiningDocumentStateAdmin`, `hr-document-portal-server.ts:627`) | Firestore | — | Browser / Admin | logged to console | none | FULLY IMPLEMENTED |
| 24 | Audit fan-out | Every `logHrActivity` / `recordHrActivity` | `hrActivities` + `userLogs` | — | Browser / Admin | `userLogs` write never throws | itself | FULLY IMPLEMENTED |

### 11.3 Workflow notification events (`notifyHr`, browser)

All are gated by `HrSettings.notifications.<event>` (default true for all 21 keys, `hr-requirement.ts:1593-1615`). They are written by the acting user's browser.

| Event key | Call site (`hr-requirement-service.ts`) | Trigger | Recipients |
|---|---|---|---|
| `requirementApproved` | 1122-1131, 1189-1197, 1428-1437 | Auto-approved on submit / approve-on-submission / final approval | Requesting manager, department HOD + roles HR Manager, HR Head |
| `approvalRequested` | 1134-1142, 1440-1448 | Requirement reaches a stage | `pendingApproverIds` of the stage |
| `approvalRequested` | 1454-1462 | Sent back / clarification | Requesting manager |
| `approvalRequested` | 3592-3600, 3663-3671 | Offer approval stage 1 / next stage | Stage approvers |
| `requirementRejected` | 1402-1424 | Reject / send back | Requesting manager (+ HOD) |
| `recruiterAssigned` | 1514-1522 | Assign recruiter | Primary and secondary recruiter |
| `requirementCancelled` | 1708-1724 | Full or partial cancel | Recruiter, requesting manager, HOD + HR Manager, HR Head |
| `candidateAssigned` | 2356-2364 | Application created | Recruiter |
| `interviewScheduled` | 2658-2668 | Only when no Office Hub meeting | Panel (office / remote wording) |
| `candidateSelected` | 3060-3068 | Selection proposal | Recruiter, requesting manager, HOD |
| `compensationApprovalRequired` | 3271-3279, 3376-3384 | CTC approval raised / next stage | Stage approvers |
| `compensationApprovalRequired` (**used for "Compensation approved"**) | 3417-3426 | Final CTC approval | Recruiter + HR Manager |
| `offerApproved` | 3698-3706 | Offer approved | Recruiter + HR Manager |
| `offerAccepted` | 4042-4055 | **HR-recorded** acceptance only | Recruiter, requesting manager + HR Manager |
| `offerRejected` | 4123-4137 | **HR-recorded** decline only | Recruiter, requesting manager + HR Manager, HR Head |
| `candidateJoined` | 4512-4527 | Confirm joining | Recruiter, requesting manager, reporting manager + HR Manager, HR Head |
| `requirementFulfilled` | 4538-4551 | Last seat joined | Recruiter, requesting manager, HOD + HR Head |
| `candidateNoShow` | 4640-4649 | Mark not joined | Recruiter, requesting manager, HOD + HR Manager, HR Head |
| `slaApproaching` / `requirementOverdue` | 2088-2104 (dead browser helper); live in `/api/hr/sla` 168 | SLA ladder | See #14 |
| `documentsPending` / `joiningApproaching` | `/api/hr/sla` 275-276 | Joining offsets | See #16 |
| `requirementSubmitted`, `interviewFeedbackPending` | — | — | **No sender** |

Role names are **hard-coded** (`'HR Manager'`, `'HR Head'`, and in the SLA job `'Director','Director HR','MD','ED'`, service 509-513, route 48-52). They resolve only against the legacy single `users.role` field (`notifications.ts:155-157`; route 89). Additional or temporary roles from the access layer are ignored (**Confirmed (code)**). This conflicts with the project's preference for configurable recipients.

### 11.4 `/api/hr/sla` in detail

**File:** `src/app/api/hr/sla/route.ts` (310 lines). **Confirmed (code)** unless noted.

**Auth (55-58):** compares `Authorization` to `Bearer ${CRON_SECRET}` only when `CRON_SECRET` is set. With it unset, the endpoint is **open to anyone**. The scheduler script says the secret was "set nowhere" when written (`setup-cloud-scheduler.sh:24-30`) and its step 1 creates one. Whether production has it is **Not verified at runtime**. Locally `CRON_SECRET` is unset and the local environment points at production, so a local call would really run.

Contrast: `/api/office-hub/cron` refuses to run without the secret (fail-closed, 503).

**Runtime:** no `runtime`/`maxDuration`/`dynamic` exports, so platform defaults apply. Each pass is a full scan without pagination: all `hrRequirements`, offers `status in [SENT,VIEWED]`, and joinings in 4 statuses. **Inferred:** run time grows linearly with data and may hit the request timeout as the collections grow.

**Settings per org (65-80):** `sla.targets` (merged over `DEFAULT_SLA_TARGETS`), `pauseOnHold` (default true), `escalationLadder` (default `DEFAULT_ESCALATION_LADDER`), `escalationEnabled` (default true), `documents.reminderDays` (default `[7,3,1,0]`), `notifications` toggles.

**Pass 1, requirements (122-199):**
1. Skip records that are deleted or not open. Open = recruiting statuses + APPROVED, RECRUITER_ASSIGNMENT_PENDING, ON_HOLD (`hr-policy.ts:432-434`).
2. `evaluateRequirementSla` (shared pure policy). Write `slaConsumedPercent`/`slaState` if changed.
3. If escalation is enabled and the clock has started, compute `resolveDueEscalations` against `escalationsSent`.
4. For each due level, resolve audiences and notify. The `slaApproaching` / `requirementOverdue` toggle applies by `consumedPercent >= 100`. Severity is CRITICAL at ≥120%.
5. **Always** write an `hrEscalations` doc (`notifiedUserIds`, `atPercent`, `consumedPercent`), even when the notification toggle is off.
6. Append the levels to `escalationsSent` (idempotency marker). If the run fails after notifying but before this update, the next run sends the escalation again (**Inferred**).

**Pass 2, offers (201-229):**
1. If `validUntil < today`, set `status:'EXPIRED'`, `expiredAt`, `portalToken:''`.
2. Notify the requirement's `primaryRecruiterId` ("Offer expired").
3. No activity entry. No `refreshRequirementCounters`. The browser equivalent `expireStaleOffers` did both (service 4834-4844).

**Pass 3, joinings (231-300):**
1. Statuses DOCUMENTS_PENDING, CONFIRMATION_PENDING, CONFIRMED, POSTPONED. Joining date = `revisedJoiningDate || plannedJoiningDate`.
2. `dueJoiningReminders` returns every not-yet-sent offset ≥ days-to-joining (`hr-policy.ts:2126-2140`).
3. Summarise the checklist.
4. Notify recruiter, requesting manager and all HR Manager role holders. Title "Documents pending" when mandatory items are outstanding, else "Joining in N days". Link `/hr/pre-joining` or `/hr/joining`.
5. Update `remindersSent`, `documentsReady`, `documentCompletionPercent`. Postponing resets `remindersSent` (service `postponeJoiningUnguarded`, `remindersSent: []`).

**Output:** JSON counts `{requirementsChecked, escalationsSent, offersExpired, remindersSent, tookMs}`. No run record is written to Firestore, and nothing goes to Application Update Status.

### 11.5 Per-process detail: email senders and portal-triggered work

**Offer email — `POST /api/hr/offer/email`** (`src/app/api/hr/offer/email/route.ts`, 177 lines). **Confirmed (code).**
1. Auth: `authenticateAccess`, then `View Module` and `Offers › Send` (44-51).
2. Loads the offer. Refuses deleted offers (63), offers from another org (64-66), and statuses outside SENT/VIEWED/ACCEPTED or without `portalToken` (67-69). The email exists to carry the link that sending mints.
3. Recipient: body `to` → `offer.sentToEmail` → `offer.candidateEmail` → candidate record (73). Validated with `isEmailAddress`.
4. Content: `buildOfferEmail` with HR settings `offers.email` (subject/message tokens, button, eyebrow, headline, cc, replyTo, `attachPdf`, `includeLetter`). Portal link `${publicBaseUrl}/offer/${portalToken}`, only if `offers.enableCandidatePortal !== false` (78, 114). Base URL is `NEXT_PUBLIC_APP_URL` or `APP_BASE_URL`, else the request origin (27-31).
5. The PDF letter (`renderLetterPdf`) is attached when `attachPdf`. On a PDF failure the letter goes in the body and the note is returned (82-102). The logo is attached inline.
6. Outcome:
   - Failure: `emailError`/`emailFailedAt` on the offer, activity "Offer email failed", HTTP 502 with the mailer reason.
   - Success: `sentToEmail`, `emailSentAt`, `emailSentByName`, `emailCount++`, activity "Offer emailed" (153-166).
7. Not idempotent by design: each call sends again. `emailCount` records repeats.

**Appointment letter email — `POST /api/hr/appointment/email`** (173 lines). Same pattern:
- Rights: any of Joining Confirm/Postpone/Mark Not Joined/Manage Onboarding/Create Employee (25, 40-43).
- Refuses deleted, other-org, and closed statuses (`APPOINTMENT_LETTER_CLOSED_STATUSES`), and letters not yet saved (63-70).
- Settings `offers.appointmentEmail`. No portal link (`offerLink: null`, 111).
- Results written to `appointmentEmail*` fields on the joining record plus the activity trail.

**Document upload-link email — `POST /api/hr/documents/email`** (102 lines) → `sendDocumentPortalEmail` (`hr-document-portal-server.ts:710-794`).
1. Needs Pre-Joining › Send Reminder. Refuses when portal settings `enabled` is false (62).
2. `ensureOpenDocumentPortal` reuses an open link or mints a new 192-bit token (closed and expired links are replaced, never revived).
3. Email: subject, message and headline tokens (`{candidateName} {firstName} {designation} {company} {joiningDate} {expiresOn} {documentCount} {requiredCount} {link}`), a button, and the still-wanted documents grouped by level. Escaped HTML (`buildDocumentRequestEmail` 319-389).
4. Outcome written on `candidates.documentPortal` (`sentToEmail`, `emailSentAt`, `emailCount`, or `emailError`) plus the activity trail.
5. Auto-variants:
   - (a) In the portal acceptance route, run after the response via `after()` (`api/hr/offer/route.ts:306-336`). Errors are only logged to the console. No HR-visible failure except the missing `emailSentAt`.
   - (b) After an HR-recorded acceptance, from the browser (service 4059-4082). The outcome is logged as an activity entry.

**Interview emails via Office Hub.**
1. `scheduleInterview` → `createInterviewMeeting` (`hr-interview-meeting.ts:265-361`) builds an Office Hub meeting: title, type (`interviews.officeHub.meetingType`), mode, optional Google Meet (`createMeetLink`), venue and map, panel participants, candidate as an external guest (`interviewCandidateGuests` per `candidateInvite` link/details/none), `reminderOffsets`, `emailInvitations`, `joinAccess`, `hrInterviewId`/`hrInterviewRef`.
2. Office Hub's service then calls `POST /api/office-hub/meetings/email-invitations`. Auth: `canEditMeeting` or `managesHrInterviewMeeting` (route 50-53).
3. `sendMeetingInvitationEmails` emails participants and guests, gated by Office Hub `emailNotificationsEnabled` (`office-hub-server.ts:295`).
4. For guests on a meeting with `hrInterviewId`, `interviewEmailRenderer` (397-406) asks `interviewGuestRenderer` (`hr-interview-email-server.ts:48-115`) for HR's designed email. That needs `interviews.email.enabled`. Settings fields: subject, headline, eyebrow, intro, remoteTips, officeTips, closing, signature, footerTagline, footerNote, showPanel, headerImageUrl, replyTo. If the renderer returns null, Office Hub's plain guest email goes instead.
5. Reschedule and cancel use `requestMeetingGuestUpdate` → `sendMeetingGuestUpdate` (445-472). Only guests Office Hub itself emailed are told, and only when Google does not update them.
6. Warnings (no candidate email, no link created, send failures) return to the scheduler. They are stored on the interview only as `officeHubError` when the meeting itself failed.

**Portal-triggered writes.**
- `POST /api/hr/offer` accept performs, in order:
  1. a joining-record transaction (counter + record + offer ACCEPTED);
  2. checklist seeding/adoption;
  3. application stage `OFFER_ACCEPTED`;
  4. an activity entry;
  5. the optional link email.
- Decline: offer REJECTED, application `OFFER_REJECTED`, activity.
- Neither sends HR notifications or refreshes counters (§11.7 #1).
- `GET /api/hr/offer` flips SENT→VIEWED (117-119) with no activity entry. Email security scanners that prefetch links may cause false "viewed" states (**Inferred**).
- `POST /api/hr/documents/portal` (`submit`) records `documentPortal.submittedAt/Count` and an activity entry. HR gets no notification.
- Upload and remove-file update the document row, refresh joining readiness, and write the activity trail and `userLogs` (`logServerActivity` with request provenance).

### 11.6 Settings that govern automation (HR Settings, `hrSettings/{org}`)

| Setting path | Default | Governs | Evidence |
|---|---|---|---|
| `notifications.<21 keys>` | all true | Each `notifyHr` event and the SLA job's `slaApproaching`/`requirementOverdue`/`documentsPending`/`joiningApproaching` | `hr-requirement.ts:1263-1285, 1593-1615`; service 488; route 168, 275-276 |
| `sla.targets`, `sla.pauseOnHold`, `sla.escalationEnabled`, `sla.escalationLadder` | `DEFAULT_SLA_TARGETS`, true, true, `DEFAULT_ESCALATION_LADDER` | SLA clock and escalation audiences/percentages | route 70-77 |
| `documents.reminderDays` | `[7,3,1,0]` | Joining reminder offsets | route 75 |
| `documents.portal.enabled` / `autoSendOnOfferAccepted` / `linkValidDays` / `allowCandidateAdditions` / `maxCandidateAdditions` / `maxFileMb` / `allowedKinds` / `email.*` | true / true / 30 / true / 10 / 10 / pdf, image, word | Upload link lifetime, auto email, upload limits, email text | `hr-document-portal.ts:308-336`, clamps 345-382 |
| `offers.email.autoSend`, `attachPdf`, `includeLetter`, `cc`, `replyTo`, texts | autoSend on unless explicitly false | Offer email on Send | `hr-offer-email.ts:22-39`; `offer-panel.tsx:197` |
| `offers.appointmentEmail.*` | `DEFAULT_APPOINTMENT_EMAIL_SETTINGS` | Appointment letter email | `hr-requirement.ts:1241, 1577` |
| `offers.enableCandidatePortal`, `offers.portalTokenValidityDays` | on, 15 | Portal link in the offer email; offer token lifetime | `offer/email/route.ts:78`; service 3910 |
| `interviews.officeHub.enabled`, `createMeetLink`, `inviteCandidate`, `candidateLinkDefault`, `defaultCandidateAttendance`, `defaultPanelAttendance`, `candidateEmailTitle`, `emailInvitations`, `joinAccess`, `reminderOffsets` | see `hr-requirement.ts:1108-1160` | Whether an interview raises a meeting, what the candidate receives, reminder offsets | `hr-requirement.ts:1108-1135` |
| `interviews.email.*` (designed interview email) | `enabled` per defaults | HR-branded guest email vs Office Hub plain email | `hr-interview-email-server.ts:58-60` |

All of these are edited by holders of `Settings › Edit` (rule `firestore.rules:1162`). The `Manage Notifications` / `Manage SLA & Escalation` actions are not enforced (see §10.2).

### 11.7 Defects and inconsistencies in automation

| # | Sev | Finding | Evidence |
|---|---|---|---|
| 1 | Med | Portal accept/decline skip HR notifications (`offerAccepted`/`offerRejected`) and requirement counter refresh. HR is not alerted and `offerAcceptedCount` stays stale until another step runs | `api/hr/offer/route.ts:174-192, 196-338` vs service 4041-4057, 4122-4139 |
| 2 | Med | `/api/hr/sla` fail-open without `CRON_SECRET` | route 55-58 |
| 3 | Med | Interview reminders depend on `/api/office-hub/cron`, which is not registered by the repo's scheduler script or `vercel.json` | `setup-cloud-scheduler.sh:112-136`; `vercel.json`; `docs/office-hub.md:313-332` |
| 4 | Low | Offer expiry uses the UTC date (`new Date().toISOString().slice(0,10)`, line 62). At 01:00 IST that is still the previous day, so offers expire about a day late. The portal itself still refuses responses past `validUntil` via `evaluateOfferValidity` | route 62, 211; `api/hr/offer/route.ts:151-154` |
| 5 | Low | When several reminder offsets become due at once, one notification is sent using the **largest** offset ("in 7 days") even if joining is sooner | route 245-249, 273-274; `hr-policy.ts:2137-2139` (descending sort) |
| 6 | Low | No per-record error isolation in the sweep: one bad document aborts later passes | route 122-300 |
| 7 | Low | The "Compensation approved" notification is gated by the `compensationApprovalRequired` toggle | service 3417-3418 |
| 8 | Low | Two notification toggles have no sender (`requirementSubmitted`, `interviewFeedbackPending`) | `hr-requirement.ts:1264, 1273` |
| 9 | Low | Dead or broken browser automation (`recordEscalationsSent` refused by rules; `expireStaleOffers`, `evaluateRequirementEscalations` uncalled) | service 2018-2124, 4808-4847; `firestore.rules:1186-1188` |
| 10 | Low | Browser-run notification fan-out: a closed tab or a lost network mid-transition drops later notifications. Offer auto-email (#1) is also orchestrated from the browser after `sendOffer`, so an interrupted session leaves an offer SENT but not emailed | service 476-506; `offer-panel.tsx:187-212` |
| 11 | Low | Role recipients are hard-coded and resolved from legacy `users.role` only | service 509-513; `notifications.ts:148-166`; route 48-52, 84-96 |
| 12 | Info | Stale documentation: `docs/hr-requirement-management.md:780-783` says the sweep is "registered in `vercel.json`" (inert on App Hosting). Lines 823-828 say rules are not in the repo and uploads "record a URL"; both are superseded | doc lines cited |

### 11.8 Tests covering automation (read, not run)

| Test | Asserts |
|---|---|
| `tests/hr-offer-email.test.mjs` | Subject/message token fill, portal link and letter inclusion, HTML escaping, settings sanitising, PDF attached by default, PDF paging/letterhead, file names, full-width frame, appointment-letter facts and design (no button) |
| `tests/hr-interview-email.test.mjs` | Date/time formatting, remote (Meet button) vs office (venue/map, never a link) variants, rescheduled/cancelled variants, escaping, settings sanitising (bad links dropped), inline logo, no banner unless set |
| `tests/hr-interview-meeting.test.mjs` | Pure seating/guest/join-mode decisions for the Office Hub meeting |
| `tests/hr-document-portal.test.mjs` | Link state (open/expired/closed, 48-hex token, expiry), upload-link email content and frame, portal action landing in HR trail + central audit as `candidate:<id>`, checklist seeding/adoption |
| `tests/hr-audit.test.mjs` | Audit mapping for emailed/failed sends (status `failed`) |
| `tests/firestore-rules/stage2-hr.test.mjs` | `hrEscalations` not writable from the browser (lines 140-144) |

None of these tests covers `/api/hr/sla` or the dispatch of `notifyHr` events (grep: no test imports the route or `notifyHr`).

---

## 12. Missing or incomplete features

Only things whose absence is confirmed in code are listed, with no proposals. Each entry gives the evidence location or the detail section. "Unused permission" means the action exists in `src/lib/permissions.ts:333-404` but no code checks it.

### 12.1 Not implemented

| Area | Missing capability | Evidence / section |
|---|---|---|
| greytHR | Creating or updating employees in greytHR; storing a greytHR id on HR joiners; reconciling greytHR records with HR-created employees | `src/lib/greythr-client.ts:148,203,442-450`; §8C Card 8 |
| Joining | Joining approval | §7.6 |
| Joining | Automatic app-login creation at joining (the Add User picker does not list HR-created employees) | §8C Card 9 |
| Onboarding | Any automation behind the 7 onboarding ticks (official email request, attendance enrolment, payroll activation, login) | §8C Card 3 |
| Compensation | Salary negotiation / counter-offer tracking | §5B F13 |
| Compensation | Reject → revise, or withdraw, of a compensation approval while approval is on; per-stage decision records | §7.4 |
| Offers | Approver rejection, remarks and send-back for offers; offers in the approval inbox | §7.5 |
| Offers | Offer revision / re-issue; letter version history; stored PDF archive | §4B F1–F3 |
| Letters | Salary annexure / CTC breakup and special conditions in the letter (no tokens) | `src/lib/hr-offer-letter.ts:135-164` |
| Letters | Signature image or electronic signature; signed-copy upload (only a URL text field exists) | §4B F13 |
| Approvals | Stage turnaround time (TAT), reminders and escalation for **pending** approvals; "all approvers must sign" stages (`requireAll`); a reply path for "Request clarification"; approval on behalf of another person | §7.3, §7.8 |
| Planning | Manpower plan approval; job description approval and publishing; internal transfer / IJP route | §7.7 |
| Requirements | Reopen; auto-expiry; attachments upload; UI for templates and replacement requirements; recruitment cost edit | §4A F12–F17 |
| Candidates | Editing a candidate profile (`updateCandidate` has no caller); resume replace/remove; candidate history tab | §5B F2, F4 |
| Candidates | Server-side duplicate enforcement; uniqueness of mobile, email or PAN | §5B F3; §6.12 |
| Pipeline | UI to resume ON_HOLD / TALENT_POOL / NO_RESPONSE applications; moving an application to another requirement | §5B.2 §6 |
| Referrals | Processing, conversion to a candidate, reward approval and payment | §5B F7 |
| Agencies | Linking applications to agencies (`agencyId`), fees, blacklist enforcement, deactivation | §5B F8 |
| Interviews | No-show / attendance recording; availability and clash checks; editing the panel, duration, mode or venue after scheduling; retrying a failed Office Hub meeting; sync back from Office Hub; HR screen for written feedback | §8A |
| Notifications | Feedback-pending reminders; candidate interview reminders; offer pre-expiry reminders; candidate document reminders; HR alerts on portal accept/decline/upload/submit; candidate notice when a re-upload is requested; welcome or confirmation email at joining | §11.2 rows 13, 17–20 |
| Data scope | Department- or project-scoped visibility of HR data | §10 |
| Security | Server-side enforcement of workflow transitions, approval order and CTC caps; rate limiting and malware scanning on public routes; `noindex` on the offer page | §10 |
| Reporting | Screen showing `hrEscalations` records | §6.5.21 |
| Audit | Backfill of pre-2026-12-19 `hrActivities` into `userLogs` | §10 |

### 12.2 Present but incomplete

| Area | Gap | Section |
|---|---|---|
| Job description tab | "Save" writes only an activity entry | §4A F12 |
| Requirement SLA | Holds are not paused until resume; job scheduling unverified | §4A F8 |
| Interview rounds | Setting exists; form uses a hard-coded list | §8A L |
| Panel reminders | Reminder rows written; delivery needs `/api/office-hub/cron`, which is in neither `scripts/setup-cloud-scheduler.sh` nor `vercel.json` | §8A G, §11 |
| Candidate portal switch | "Off" only hides the link in the email; tokens still minted and accepted | §9, §13 M35 |
| Employment-type documents | `appliesTo` honoured when seeding, ignored by "Add standard checklist" | §4B F8 |
| Employee code | Start number used only for the first code; no uniqueness check | §8C Card 5 |
| Do-not-hire | Blocks only new applications | §5B F5 |
| Talent pool | Stage set without a pool entry on two paths; joiners never removed | §5B F6 |
| Permission catalogue | About 40–50 actions never checked, including all `Approvals.*`, `Compensation Approvals.*`, `Settings › Manage …` (10), `View All` (2), `Dashboard › View`, `Candidates › Edit`, `Joining › Mark Not Joined`/`Create Employee`, `Interviews › View Feedback`/`Export` | §3(a) notes, §10 |

### 12.3 Test coverage gaps

- **No automated tests for:**
  - the browser service flows (requirement transitions, screening, selection, offers, joining, `confirmJoining`, `nextEmployeeCode`, `postponeJoining`, `markNotJoined`);
  - the 14 HR API route handlers, including the public offer route and `/api/hr/sla`;
  - the React screens;
  - any end-to-end flow.
- **The Firestore rules suite needs the emulator.** `tests/firestore-rules/stage2-hr.test.mjs` exists but is not part of `npm run test:hr`. One of its assertions expects a plain module member to be able to rewrite requirement counters (`stage2-hr.test.mjs:227-233`).
- **`typecheck:hr`** leaves out `src/app/api/hr` and the server-only libraries (§14).

---

## 13. Bugs and inconsistencies

This consolidates the defects found by the area reviews, with duplicates merged.

- **Severity:** High = wrong business outcome or a broken control in a normal path; Med = wrong outcome in a realistic edge or a data-integrity risk; Low = cosmetic, minor or dead code.
- **Evidence:** C = Confirmed (code); I = Inferred; ✓ = re-checked by the audit lead against the source during this audit.
- **Security weaknesses** (rules, data exposure, authentication) are ranked separately in §10, "Potential weaknesses", and summarised in §1.4. They are not repeated here except where they are also functional bugs.

### 13.1 High

| ID | Area | Defect | Location | Ev. |
|---|---|---|---|---|
| H1 | Requirements | A full cancellation moves **every** application in `PIPELINE_STAGES` to TALENT_POOL or REJECTED. That set includes OFFERED, OFFER_ACCEPTED, PRE_JOINING and JOINED, so joined and accepted candidates are reclassified. Live offers and joining records are untouched, and `confirmJoining` still works on the cancelled requirement. | `service:1662-1680`; `policy:451-454`; `service:4378-4404` | C ✓ |
| H2 | Requirements / approvals | `projectHeadId` is copied from `project.siteInCharge`, a display-name string in the `Project` type (other modules keep a separate `siteInChargeId`). The Project Head stage then waits on an id no user has, which can stall requirements routed through it, including the default "within sanctioned plan" rule. | `src/components/hr/requirement-form.tsx:587`; `src/lib/types.ts:140` | C ✓ (impact depends on data, I) |
| H3 | Compensation | Band source uses `requirement.budget?.bandMax ?? band.max`. A stored 0 wins over the grade master, and `evaluateCtcAgainstBand` treats `bandMax <= 0` as "no band, no approval". Requirements saved before bands existed never trigger compensation approval. With the shipped empty band table, no proposal ever does. | `service:689-690, 2954-2956`; `policy:1062-1080` | C ✓ |

### 13.2 Medium

| ID | Area | Defect | Location | Ev. |
|---|---|---|---|---|
| M1 | Requirements | REJECTED is terminal, so editing a rejected requirement always fails; it can only be resubmitted unchanged | `policy:421-423`; `service:759, 1039` | C |
| M2 | Requirements | Editing drops `budget.ctcAboveBand` and keeps a stale `slaTargetDays`, so routing and SLA targets go wrong | `requirement-form.tsx:564-572`; `service:780` | C |
| M3 | SLA | Held days are added only on resume, so the nightly job keeps escalating held requirements while the UI says the clock is paused | `service:1580-1605`; `sla/route.ts` | C |
| M4 | Requirements | Counters set FILLED automatically, so closure details are never captured; the "fulfilled" notice invites a closure the service then refuses | `service:1995-2005` | C |
| M5 | Requirements | The sanctioned-plan check ignores financial year and plan status (draft plans count) and takes the first match | `service:840-858` | C |
| M6 | Pipeline | Nothing guards moves **out of** JOINED, OFFER_ACCEPTED or PRE_JOINING; joined candidates can be dragged back or rejected while employee and offer records stay. Resumable exits can resume to any stage, including JOINED, at service level | `policy:1689-1736` | C |
| M7 | Pipeline | The duplicate-application check counts soft-deleted applications, so a candidate whose application was deleted can't be re-added | `service:2298-2307` | C |
| M8 | Talent pool | Screening "Talent Pool" and requirement cancellation set stage TALENT_POOL without creating a pool entry | `service:2457-2471, 1662-1680` | C |
| M9 | Analytics | Offer, joining, portal and cancel paths don't update `stagesReached`/`previousStage`, so funnel, offer-acceptance, no-show and agency metrics are wrong | `service:3922, 4019, 4102, 4487, 4611`; `api/hr/offer/route.ts:183, 291` | C |
| M10 | Compensation | A later stage that leaves the CTC blank resets `approvedCtc` to the proposed figure, undoing an earlier reduction | `service:3338` | C |
| M11 | Compensation | Approve/reject never moves the application out of COMPENSATION_APPROVAL; rejection sends no notification | `service:3290-3428` | C |
| M12 | Offers | With compensation approval off, the offer is not capped to the CTC HR entered | `policy:2388-2400` | C |
| M13 | Approvals | `skipSelfApproval` removes the requesting manager (whom the submitter picks) instead of the submitter, and skips stages without a trail entry | `service:993-1008` | C |
| M14 | Approvals | The replacement "salary increase" test compares annual CTC with what is probably a monthly payslip gross, so most replacements take the longer route | `requirement-form.tsx:596` | I |
| M15 | Approvals / interviews | HR write rules require HR `View Module` (`hrUser()`). Named approvers and panel members outside HR can't act: chains stall and feedback can't be submitted. The work dashboard also links panel members to `/hr/interviews` instead of `/hr/interviews/my` | `firestore.rules:1075, 1351`; `interview-panel.tsx:957`; `work-dashboard-sources.ts:773-790` | C ✓ (rule) |
| M16 | Interviews | A candidate invited "with link" gets Google's invite with the internal meeting title and an "Open in Office Hub" link, contradicting the dialog's own note | `office-hub-google.ts:569, 625-626`; `interview-panel.tsx:1103-1104` | C ✓ |
| M17 | Interviews | A Meet link created after scheduling is never written back to `interview.meetingLink`, so Join buttons stay missing | `service:2634-2639` | C |
| M18 | Interviews | Rescheduling or cancelling an interview with no Office Hub meeting notifies nobody | `service:2676-2758` | C |
| M19 | Interviews | No way to retry a failed meeting creation | `interview-panel.tsx:300-304` | C |
| M20 | Interviews | Feedback is accepted at any time and in any status; the first submission flips the status and hides Join, Reschedule and Cancel | `service:2768-2904` | C |
| M21 | Offers | Offer validity uses `Math.floor` on a local-midnight `validUntil`, so the portal refuses acceptance from 00:00 of the last valid day (05:30 IST on a UTC server), a day earlier than the letter and email promise | `policy:26-27, 33-42, 2335-2357`; `api/hr/offer/route.ts:114, 151` | C ✓ |
| M22 | Offers | The nightly job compares against the UTC date at 01:00 IST, so offers become EXPIRED about a day late; it writes no activity entry and refreshes no counters | `sla/route.ts:62, 203-229` | C ✓ |
| M23 | Offers | Portal accept/decline sends no HR notification and doesn't refresh requirement counters; the HR-recorded path does both | `api/hr/offer/route.ts:174-338` vs `service:4041-4057, 4122-4137` | C |
| M24 | Offers / joining | Acceptance checks status outside the transaction on both paths, so concurrent accepts can create two joining records and checklists | `api/hr/offer/route.ts:148-154` vs `213-267`; `service:3955-3972` | C |
| M25 | Joining | `confirmJoining` checks status before its transaction and never checks that the employee code is unique, so duplicate employees and codes are possible | `service:4389-4425, 398-412` | C |
| M26 | Documents | The nightly job recomputes `documentsReady` from the legacy `mandatory` flag and counts soft-deleted rows, overwriting the level-based value the confirm step checks | `sla/route.ts:252-261, 295-299` | C |
| M27 | Offers | Letter wording, CTC clause and joining date stay editable after approval, with no re-approval | `service:3714`; `firestore.rules:1436` | C |
| M28 | Offers | `withdrawOffer` leaves the selection proposal OFFERED and the application at OFFERED, so the UI offers no re-offer path | `service:4142-4177` | C |
| M29 | Letters | Employment/special conditions and `ctcBreakup` have no letter token, so they never reach the letter or PDF | `hr-offer-letter.ts:135-164` | C |
| M30 | Employee master | HR-created employees have an auto doc id but `employeeId` = the code, so Manage Employee Edit/Delete miss them | `service:4427`; `employee/manage/page.tsx:351, 368` | C |
| M31 | greytHR | Sync matches only on greytHR's numeric id; a joiner later keyed into greytHR becomes a second `employees` doc, and the HR copy is flagged missing on every full resync | `greythr-sync-service.ts:595, 725-755` | C |
| M32 | Requirements | The offer stays ACCEPTED after joining, so joined people are counted twice and the uncovered balance is understated | `service:1967`; `policy:736` | C |
| M33 | Settings / SLA | An empty escalation ladder is replaced by the five-level default on the server, so deleting all levels does not stop escalations | `sla/route.ts:73` | C |
| M34 | Documents | An empty checklist seeds nothing when HR records acceptance, but 16 default documents on portal acceptance or link creation | `service:4210`; `api/hr/offer/route.ts:274`; `hr-document-portal-server.ts:412` | C |
| M35 | Offers | "Candidate portal off" isn't enforced server-side: the token is still minted, "Copy link" still shows and `/api/hr/offer` still accepts | `offer/email/route.ts:78`; `offer-panel.tsx:348` | C |
| M36 | Employee code | The start number is ignored once the counter exists; the settings preview shows the start number, not the real next code | `service:405` | C |
| M37 | Settings | CTC rules, Offers and Approvals tabs share one draft; saving one tab may persist unsaved approval-chain edits without that tab's validation | `settings-hub.tsx:92-93, 314, 505` | I |
| M38 | Agencies | No screen sets `agencyId` on applications, so agency performance stays 0 | §5B F8 | C |
| M39 | Joining | Did-not-join and cancel are gated on `Joining › Postpone`; `Mark Not Joined` and `Create Employee` are never checked | `joining-panel.tsx:324-338` | C |

### 13.3 Low

| ID | Area | Defect | Location |
|---|---|---|---|
| L1 | Requirements | Close is offered on draft and pending requirements; a draft can be closed | §4A.4 |
| L2 | Requirements | Closure ignores cancelled positions and counts soft-deleted joining records | §4A.8 |
| L3 | Requirements | The wizard promises an attachment upload that doesn't exist | §4A F16 |
| L4 | My HR Tasks | The "sent back" tile counts rejected requirements | §4A F10 |
| L5 | Compensation | Variance % is rounded before comparison, so overshoots under 0.05 % skip approval at 0 % tolerance | `policy:1084-1085` |
| L6 | Pipeline | `lastRejectionReason` is displayed but never written; exit reason optional by default despite the code comment; screening exits record no reason | §5B.4 |
| L7 | Interviews | Cancelling doesn't roll back round count or stage; a failed cancel isn't stored on the interview | `service:2534, 2563-2569, 2726, 2751-2756` |
| L8 | Interviews | Clearing reminder times still yields a 15-minute reminder; the organisation's Office Hub settings are ignored (`settings: null`) | `office-hub-service.ts:1018`; `hr-interview-meeting.ts:346` |
| L9 | Interviews | A missing Google account isn't marked as a failed sync, so the nightly retry skips it; the 23:59 end-time clamp contradicts "(next day)"; "Interview" is missing from Office Hub's default meeting types; no `.ics` attachment | §8A.8 |
| L10 | Offers | Emailing an ACCEPTED offer always fails (acceptance clears the token the route requires) | `offer/email/route.ts:24, 67` |
| L11 | Documents | "Add standard checklist" ignores `appliesTo`; `{joiningDate}` appears in the portal intro and email before the welcome gate | `candidate-documents-page.tsx:413-416` |
| L12 | Documents / resumes | Removed document requests and abandoned resume uploads leave files in Storage | §4B.9, §5B F4 |
| L13 | Audit | Each document upload writes two central audit entries | §4B F10a |
| L14 | Offers | Auto document-link email after HR-recorded acceptance needs `Pre-Joining › Send Reminder`, not `Offers › Record Response` | §4B.9 |
| L15 | Joining | Postpone and not-joined refuse only JOINED, so a cancelled joining can be revived to POSTPONED | `service:4570, 4603` |
| L16 | Joining | Writes after the confirm transaction aren't compensated on failure; status `CONFIRMED` is never written | `service:4487-4527` |
| L17 | Employee master | Reporting manager stored under different fields by HR and greytHR; HR-created employees absent from the Add User picker; salary rows stored in `employees` | §8C.9 |
| L18 | Nightly job | When several joining reminders fall due, the message names the largest offset; one bad record aborts the rest of the sweep | `sla/route.ts:273` |
| L19 | Notifications | "Compensation approved" is switched by the `compensationApprovalRequired` setting | `service:3417` |
| L20 | Dead code | `recordEscalationsSent` would be refused by the rules; `expireStaleOffers` and `evaluateRequirementEscalations` have no callers | `service:2018-2124, 4808-4847` |
| L21 | Settings | Default venue/map link can't be blanked; emptied reminder days fall back to `[7,3,1,0]`; the joining list hard-codes the same days; band min > max saves; signed copy accepts any text | §9 |
| L22 | Settings | Five server readers each re-implement settings merge and fallback rules, the source of the empty-list mismatches | §9 |
| L23 | Permissions | The edit page lacks a `Requirements › Edit` check; `Dashboard › View` is not enforced | `requirement-form.tsx:892`; `module-layout-shell.tsx:125` |
| L24 | UI | A listener error shows as an empty list; document activity reads only the first 30 ids | `use-hr-config.ts:244`; `candidate-documents-parts.tsx:27` |
| L25 | Data | Numbers are allocated before the document exists (gaps on failure); `applicationCount` only increases; agency figures count deleted applications; mixed date formats | §6.12 |
| L26 | Approvals | Decisions not transactional; the trail shows the first decision per stage across resubmission rounds | §7.12 |
| L27 | Documentation | `docs/hr-requirement-management.md` §§ near lines 780–828 describe behaviour that has changed | §10 |

---

## 14. Dependencies and technical limitations

Scope: what the HR Recruitment & Onboarding module (pages under `src/app/(protected)/hr`, public `/offer/[token]` and `/documents/[token]`, `src/app/api/hr/**`, `src/components/hr/*`, `src/lib/hr-*.ts`, `src/lib/hr-fields/*`) relies on, and the limitations visible in its code. HEAD `e75c8842`, 2026-12-19. Labels: **Confirmed (code)**, **Inferred**, **Not verified at runtime** (nothing was executed for this section; environment values were not read, only names).

### 14.1 npm packages the module relies on

Versions are the ranges declared in `package.json` (installed versions not checked). "Used in HR" counts files under the HR paths importing the package (grep).

| Package | Declared | Used in HR | What HR uses it for | Evidence |
|---|---|---|---|---|
| `next` | `^16.4.6` | 14 route files (`next/server`) + every page | App Router pages, route handlers, `NextResponse`, `after()` for post-response work | `src/app/api/hr/offer/route.ts:1,308` |
| `react`, `react-dom` | `^19.2.4` | all components | client components, hooks (`useState`/`useEffect`/`useMemo`) | `src/components/hr/use-hr-config.ts:3` |
| `firebase` (client SDK) | `^12.5.0` | 9 files import `firebase/firestore` directly; all writes via `src/lib/firestore-safe-writes` | browser reads (`onSnapshot`, `getDocs`) and writes under security rules; `auth.currentUser.getIdToken()` for API calls | `use-hr-config.ts:4`; `hr-requirement-service.ts:3-20`; `hr-document-portal-client.ts:18-21` |
| `firebase-admin` | `^13.10.0` | 11 files | Firestore Admin (routes), Storage bucket (resumes, documents), `FieldValue`, ID-token verification | `src/lib/firebase-admin.ts`; `api/hr/documents/upload/route.ts` |
| `pdf-lib` | `^1.17.1` | 1 (`src/lib/hr-offer-letter-pdf.ts:12`) | **The PDF generator**: offer and appointment letters attached to emails, drawn server-side with the 14 standard fonts (Helvetica family) | `hr-offer-letter-pdf.ts:1-12,96-101` |
| `nodemailer` | `^10.6.2` (types `@types/nodemailer ^7.0.11`, dev) | via `src/lib/mail.ts:2` | SMTP transport for offer, appointment and document-link emails (and Office Hub interview invitations) | `mail.ts:24-51` |
| `exceljs` | `^3.4.0` | via `src/lib/report-excel.ts:89` (dynamic import) | "Export" on reports hub, requirement register, candidates, manpower, etc. | `reports-hub.tsx:37`; `requirement-register.tsx:38` |
| `lucide-react` | `^0.417.0` (old line) | 47 HR files | all icons | `module-layout-shell.tsx:5-26` |
| `server-only` | `^0.0.1` | 2 (`hr-activity-server.ts:1`, `hr-interview-email-server.ts:1`) | build-time guard for server libs | — |
| `tailwindcss` | `^3.4.18` (dev) | all components | styling; module CSS hooks `hr-theme hr-module-root` | `module-layout-shell.tsx:178` |
| Radix UI (via `src/components/ui/*`, e.g. `@radix-ui/react-dialog ^1.1.1`) | various | ~180 imports of `ui/button`, `input`, `select`, `textarea`, `label`, `switch`, `badge`, `dialog`, `tabs`, … | primitives behind the HR kit | grep of `@/components/ui/` in `src/components/hr` |
| Node built-ins | — | `node:crypto` in 2 files | `randomBytes` (document tokens, file ids), `randomUUID` (resume ids) | `hr-document-portal-server.ts:1,122,800`; `api/hr/resumes/route.ts:1,56` |

Not used by HR (**Confirmed (code)**, zero imports under HR paths): `date-fns` (^3.6.0), `zod` (^3.23.8), `react-hook-form`, `recharts`, `sanitize-html`, `dompurify`. HR charts are hand-built (`HrBarList`, `HrFunnel`, `HrMeter` in `hr-ui.tsx`); dates are handled with native `Date` and string comparison (`hr-policy.ts:19-30`); request bodies are validated with hand-written `typeof` checks rather than a schema library (e.g. `api/hr/documents/items/route.ts:37-39`).

Route runtime settings: every bearer/portal route except `/api/hr/offer` and `/api/hr/sla` declares `export const runtime = 'nodejs'` and `dynamic = 'force-dynamic'` (e.g. `api/hr/offer/email/route.ts:20-21`); the two exceptions rely on Next defaults (**Confirmed (code)**; both use `firebase-admin`, so they need the Node runtime — **Inferred**).

### 14.1b Internal (non-npm) modules HR depends on

Import counts from grep over `src/components/hr`, `src/app/api/hr` and the two public pages (HR's own `src/lib/hr-*` excluded).

| Internal module | Imports | Used for |
|---|---|---|
| `@/lib/firebase` / `@/lib/firebase-admin` | 7 / 14 | browser SDK instance + `auth`; Admin Firestore/Auth/Storage |
| `@/lib/access-control-server` | 11 | `authenticateAccess`, `requireAccess`, `requireAnyAccess`, `AccessDeniedError` in every bearer route |
| `@/hooks/useAuthorization`, `@/components/auth/AuthProvider` | 4 / 2 | client `can()`, signed-in user and `organizationId` |
| `@/components/shared/module-shell` | 1 | sidebar, phone bar, access gate (`module-layout-shell.tsx:28`) |
| `@/components/shared/*` (`info-tip` 22, `status-badge` 16, `table-card` 11, `filter-bar` 6, `data-list` 3, `kpi-card` 2, `confirm-dialog` 1, `company-letterhead` 1) | 62 | app-wide design system (InfoTip help, tables, filters, letterhead) |
| `@/hooks/use-company-profile`, `@/lib/company-profile(-server)` | 8 / 9 | company name, UI wording (`useUiText`), letterhead, email signature |
| `@/lib/report-excel` | 7 | Excel export (wraps `exceljs`) |
| `@/lib/people-directory(-client)` | 7 | greytHR designations for person labels, `onePerPerson` de-duplication |
| `@/lib/notifications`, `@/lib/notifications-server` | 1 / 1 | in-app + push notifications (service / cron) |
| `@/lib/activity-logger(-server)`, `@/lib/activity-modules`, `@/lib/audit-fields`, `@/lib/audit/*` | 2 / 3 / 1 / via `hr-audit.ts` | `userLogs` audit trail, module name, `createdBy/updatedBy` stamps |
| `@/lib/mail`, `@/lib/email-inline-images` | 2 / 2 | SMTP send, inline logo |
| `@/lib/office-hub-service`, `office-hub-email-client`, `office-hub-model`, `office-hub-permissions`, `office-hub-server` | dynamic imports | interview meetings (see §2.9 of the architecture section) |
| `@/hooks/use-back-navigation`, `@/hooks/use-toast`, `@/lib/utils` | 3 / 24 / 34 | navigation, toasts, `cn()` |
| `@/lib/firestore-safe-writes` | service | `undefined`-stripping wrappers for all browser writes (`hr-requirement-service.ts:14-20`) |

### 14.2 Environment variables read by HR code and its direct dependencies (names only)

| Variable | Read by | Effect | Declared in repo `apphosting.yaml`? |
|---|---|---|---|
| `NEXT_PUBLIC_APP_URL` | `api/hr/offer/email/route.ts:28`, `hr-document-portal-server.ts:393`, `email-inline-images.ts:43`, `hr-interview-email-server.ts:35` | First choice for links in emails (offer portal, document portal, interview email) | No (present in dev `.env` with a localhost-style value) |
| `APP_BASE_URL` | same four places | Fallback when the above is empty | Yes (`apphosting.yaml:13`) |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM_NAME`, `SMTP_FROM_EMAIL` | `src/lib/mail.ts:38-43` | SMTP transport and sender | Yes (`apphosting.yaml:19-39`); also present in dev `.env` |
| `EMAIL_SERVER_HOST`, `GMAIL_USER` | `src/lib/office-hub-server.ts:109` | Office Hub's "is mail configured" probe (affects interview invitations) | No |
| `CRON_SECRET` | `api/hr/sla/route.ts:55` | If set, required as `Authorization: Bearer`; **if unset the route is open** | No (only a comment, `apphosting.yaml:122`); `scripts/setup-cloud-scheduler.sh:85-102` creates a Secret Manager secret and prints manual steps (`:169-190`); absent from dev `.env` |
| `GOOGLE_OAUTH_CLIENT_ID`, `GOOGLE_OAUTH_CLIENT_SECRET`, `GOOGLE_OAUTH_REDIRECT_URI`, `OFFICE_HUB_GOOGLE_TOKEN_KEY`, `VERCEL_PROJECT_PRODUCTION_URL` | `src/lib/office-hub-google-server.ts:108-179` | Google Calendar/Meet for interview meetings | Office Hub vars deliberately not declared (`apphosting.yaml` comments near `:110-113`); first three present in dev `.env` |
| `FIREBASE_PROJECT_ID`, `FIREBASE_CLIENT_EMAIL`, `FIREBASE_PRIVATE_KEY`, `FIREBASE_STORAGE_BUCKET` / `NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET`, `FIREBASE_DATABASE_URL` / `NEXT_PUBLIC_FIREBASE_DATABASE_URL`, `GOOGLE_APPLICATION_CREDENTIALS`, `FIREBASE_USE_APPLICATION_DEFAULT_CREDENTIALS`, `FIRESTORE_EMULATOR_HOST`, `NODE_ENV` | `src/lib/firebase-admin.ts:13-79` | Admin SDK credentials, bucket | First three yes (`apphosting.yaml:68-76`) |

The browser Firebase config is embedded in `src/lib/firebase.ts` (no env vars, comment at `:26`). Production values and any variables set outside `apphosting.yaml` (backend console) are **Not verified at runtime**.

### 14.3 External services

| Service | Used for | Integration point | Failure behaviour |
|---|---|---|---|
| SMTP mailbox | Offer email (+PDF), appointment email (+PDF), document upload link, Office Hub interview invitations | `src/lib/mail.ts` `sendEmail` | Result written on the record (`offers.emailError`, `joiningRecords.appointmentEmailError`, `candidates.documentPortal` email status) and the activity trail; HTTP 502 to the caller (`api/hr/offer/email/route.ts:141-151`) |
| Google Calendar / Meet (through Office Hub) | Meet link + calendar event for interview meetings | `office-hub-service.ts:1708-1723` → `/api/office-hub/google/event`; guests via `/api/office-hub/meetings/email-invitations` | Warning only; interview stays scheduled (`hr-interview-meeting.ts:31-36,358-360`) |
| Firebase Firestore `(default)` | All HR data | browser SDK + Admin SDK | Browser listener errors degrade to empty lists (`use-hr-config.ts:210,244`) |
| Firebase Storage | Resumes `hr-resumes/{org}/{id}`; candidate documents `hr-resumes/documents/{org}/{candidate}/{file}` | Admin bucket only | Upload stores then records; on failure the stored objects are deleted (`api/hr/documents/upload/route.ts:284`) |
| Firebase Cloud Messaging | Phone/browser push for HR notifications | `/api/notifications/push` (`notifications.ts:281-302`) | Best effort, 8 s timeout |
| Google Cloud Scheduler | Job `hr-sla` → `GET {BASE_URL}/api/hr/sla`, `0 1 * * *`, `Asia/Kolkata`, 600 s deadline, 3 retries, `Authorization: Bearer ${CRON_SECRET}` | `scripts/setup-cloud-scheduler.sh:41-50,112-131,141-165` | Whether the job exists in production is **Not verified at runtime**; the script states App Hosting ignores `vercel.json` (`:5-16`), where the same path is also declared (`vercel.json`) |
| Company logo host | Logo fetched for PDF letterhead (https, ≤2 MB, 5 s) and inline email images | `hr-offer-server.ts:56-68`; `email-inline-images.ts:95-150` | Missing logo is non-fatal |

### 14.4 Test infrastructure

- **Script**: `npm run test:hr` (`package.json`) = `node --experimental-strip-types --test` over 9 files, then a second run with `--import ./tests/helpers/server-module-hooks.mjs` over 5 files. `npm run typecheck:hr` = `tsc -p tsconfig.hr.json`, whose `include` lists only HR pages, HR components and three libs (`hr-policy`, `hr-requirement`, `hr-requirement-service`) (`tsconfig.hr.json`); server-only libs and `src/app/api/hr/**` are outside it (other libs are checked only transitively through imports — **Inferred** from TypeScript behaviour).
- **Helpers**: `tests/helpers/server-module-hooks.mjs` resolves `@/…`, stubs `server-only`, `next/server` (`after` queued on `globalThis.__after`), Firebase Admin (`globalThis.__db` = FakeFirestore, `__bucket`), notifications, email and activity log (`:1-11`); `tests/helpers/fake-firestore.mjs` is an in-memory Admin Firestore (equality/`in`/`array-contains` queries, transactions buffered, no contention/retries, rejects `undefined`) (`:1-12`).
- **Separate rules suite**: `tests/firestore-rules/stage2-hr.test.mjs` (424 lines, 15 tests: module-only reads, counters, requirement edit/decision/counters, candidates, applications, interviews/feedback, compensation, offers, acceptance/checklist, confirm joining, referrals/agencies/costs/settings, switch-user refusal). Runs only via `firebase emulators:exec` from `tests/firestore-rules/package.json`; not part of `test:hr`.

| Test file (lines) | Covers |
|---|---|
| `tests/hr-domain.test.mjs` (797) | `hr-policy.ts`: FY, numbering, status sets, fill/closure, manpower position, duplicate requirement/candidate detection, CTC band, approval-chain resolution and stage approvers, SLA & escalation ladder, ageing, stage moves, panel feedback, funnel/source/cost analytics, time-to-hire, document readiness, T-7/3/1 reminders, offer validity/release, talent-pool matching |
| `tests/hr-field-control.test.mjs` (145) | field overrides (hide/require/rename/locked), `missing()`, compaction, unique form/field keys across all 32 forms, approver actions, delete-kind collections |
| `tests/hr-document-portal.test.mjs` (395) | document levels/limits, settings sanitising, file type and byte-signature checks, file names, link state/token shape, status after files, checklist seeding/adoption (FakeFirestore), candidate view hides paths, link email escaping/design, portal activity → HR trail + audit |
| `tests/hr-offer-email.test.mjs` (208) | offer/appointment email content and escaping, settings sanitising, **PDF generation with pdf-lib** (page setup, numbering, letterhead, characters outside the font), file names, appointment-letter facts |
| `tests/hr-offer-letter.test.mjs` (203) | Indian amounts in words/grouping, date styles, reference format, tokens, shipped template, page-setup ranges, appointment letter |
| `tests/hr-interview-meeting.test.mjs` (181) | interview mode → Office Hub mode, slots, `managesHrInterviewMeeting`, guest on Google event, seating rules, candidate invite choices, join modes, guest title, description |
| `tests/hr-interview-email.test.mjs` (105) | designed interview email: remote/office/rescheduled/cancelled, escaping, settings, inline logo |
| `tests/hr-interview-attendance.test.mjs` (65) | attendance/mode/invite helpers in `hr-policy.ts` |
| `tests/hr-resume-and-safe-writes.test.mjs` (182) | `stripUndefined`/safe Firestore writes, resume type/size/signature/name/id checks, `onePerPerson` employee de-duplication |
| `tests/hr-delete.test.mjs` (95) | soft-delete catalogue, blockers, restore order |
| `tests/hr-compensation-entry.test.mjs` (42) | board stages and offer gate with compensation approval on/off |
| `tests/hr-in-flight.test.mjs` (82) | `guardInFlight` sharing, keys, failure propagation |
| `tests/hr-audit.test.mjs` (79) | HR activity → `userLogs` event mapping, action types, references, pay-field masking |
| `tests/email-inline-images.test.mjs` (104) | never linking images to localhost, fallbacks, data: logos, failures |

**Not covered by any test** (**Confirmed (code)** — no test imports them): the 14 route handlers themselves (`/api/hr/offer` accept/decline path, `/documents/upload|files|items|link|email|adopt|portal|file`, `/offer/email`, `/appointment/email`, `/resumes*`, `/sla`); `hr-requirement-service.ts` (the browser write service — ~70 functions); all React components and both public pages; no end-to-end or browser tests exist for the module. Test results were not produced for this section (the lead runs tests).

### 14.5 Technical limitations evidenced in code

**L1. Browser-side business logic and writes** — **Confirmed (code)**
- All state transitions except candidate-portal actions, files, emails and the cron run in the browser (`hr-requirement-service.ts:1,130-133`).
- Every service check (status gates, named-approver identity `:1245`, CTC band, required fields `:627-636`) can be skipped by writing Firestore directly; only what `firestore.rules:1051-1500` re-expresses is enforced.
- The repo rules do not check organisation (`firestore.rules:1070-1071`), field-control "required" settings, CTC bands or salary-field visibility (every module user can read CTC-bearing collections).

**L2. Non-atomic multi-document transitions** — **Confirmed (code)**
- 61 sequential `await updateDoc` calls versus 7 transactions and 4 batches in the service.
- Example: `sendOfferUnguarded` updates the offer, then the application, then writes the activity, then refreshes counters (`hr-requirement-service.ts:3916-3938`); a failure midway leaves the offer SENT with the application not OFFERED.
- The HR activity entry is awaited after the state change (`:429-447`), so a failed log reports an error to the user for a change that already happened.

**L3. Read-then-write races** — **Confirmed (code)**; collisions **Not verified at runtime**
- Offer status is checked outside the accepting transaction in both acceptance paths (`hr-requirement-service.ts:3955-3972`; `api/hr/offer/route.ts:148-213`): HR recording an acceptance while the candidate accepts online can create two joining records.
- `confirmJoining` checks `status !== 'JOINED'` before its transaction and never re-reads the joining inside it (`:4389-4413`): two confirmations can create two `employees` documents and consume two employee codes.
- `actOnRequirement` reads, appends an approval entry, then updates (`:1215-1267`).
- `guardInFlight` only de-duplicates identical calls within one browser tab (`hr-in-flight.ts:12-33`).

**L4. Whole-collection listeners, no pagination** — **Confirmed (code)**
- `useHrCollection` subscribes to an entire org collection and filters in memory (`use-hr-config.ts:224-250`).
- `useHrConfig` re-reads all `users`, `departments`, `projects` per component instance — no shared cache or context (`:96-106`).
- The requirement workspace listens to the whole org `hrActivities` trail to show one requirement's activity (`requirement-workspace.tsx:143`).
- Read cost and browser memory grow with history; listener errors surface as empty lists (`use-hr-config.ts:244`).

**L5. Firestore query limits** — **Confirmed (code)**
- `useDocumentActivity` caps its `in` list at 30 ids and silently drops the rest (`candidate-documents-parts.tsx:21-27`).
- Role resolution chunks `in` by 30 (`notifications.ts:134,153`); notifications batch 400 writes per commit (`:248-256`).
- Queries are shaped to avoid composite indexes because "indexes are not deployed with the app" (`candidate-documents-parts.tsx:21-23`), although `firestore.indexes.json` lists HR composites (deployment state **Not verified at runtime**).

**L6. Daily cron design (`/api/hr/sla`)** — **Confirmed (code)** unless marked
- Reads every `hrRequirements` document of every organisation and status on each run (`route.ts:122`), then N+1 reads per offer and joining (`:215-217,252-266`), all sequential.
- Uses the UTC date (`:62`) while the scheduler fires at 01:00 IST: an offer whose `validUntil` is the previous IST day is not expired until the next run (**Inferred**).
- Role audiences resolve only the base `users.role` field (`:84-96`) with hard-coded role names duplicated from the service (`:48-52`); additional/temporary roles are ignored.
- Pre-joining summaries count soft-deleted rows and use the stored `mandatory` flag instead of the document level (`:252-261`), then overwrite `documentsReady`/`documentCompletionPercent` (`:295-299`) — diverging from `refreshJoiningDocumentStateAdmin` (`hr-document-portal-server.ts:635-636`).
- Cron expiry writes no HR activity and does not refresh requirement counters (`:203-229`), unlike the never-called client `expireStaleOffers` (`hr-requirement-service.ts:4808-4846`).
- Escalation and expiry notifications go only to the in-app bell/push (`dispatchNotificationServer`), never email.

**L7. Single-organisation assumptions** — **Confirmed (code)**
- One company profile document `settings/companyProfile` for every letter and email (`company-profile-server.ts:16`).
- Organisation fallback `'default'` on both sides (`use-hr-config.ts:53-55`; `access-control-server.ts` `accessContextForUserSnapshot`).
- API org checks pass when the record's `organizationId` is empty (pattern at `api/hr/offer/email/route.ts:64`).
- `employees`, `users`, `departments`, `projects` are global collections.

**L8. PDF limits** — **Confirmed (code)**
- pdf-lib with standard Helvetica only (`hr-offer-letter-pdf.ts:96-101`): `₹` becomes `Rs.`; any glyph outside the font's WinAnsi set (e.g. Devanagari/Odia names or addresses) becomes `?` (`:53-68,102-110`).
- A custom (HTML) letterhead cannot be drawn and falls back to the standard layout (`hr-offer-server.ts:70-74`); logos only PNG/JPEG over https, ≤2 MB, 5 s timeout (`:56-68`).
- On-screen letters print through the browser (`window.print()`, `src/app/(public)/offer/[token]/page.tsx:216`) using CSS page rules from `letterPageCss`; the server PDF and the printed page are two separate renderers of the same letter runs.

**L9. Localhost links in dev emails** — **Confirmed (code)**; sending **Not verified at runtime**
- `publicBaseUrl` = `NEXT_PUBLIC_APP_URL || APP_BASE_URL || request origin`, with no private-host filter (`api/hr/offer/email/route.ts:27-31`; `hr-document-portal-server.ts:392-395`).
- The dev `.env` sets `NEXT_PUBLIC_APP_URL` to a localhost-style value, so offer-portal and upload links in emails sent from a developer PC point at localhost.
- Images use `publicEmailBase`, which skips private hosts and falls back to `https://seltech.store` (`email-inline-images.ts:26-55`); the interview email defaults to `https://seltech.store` (`hr-interview-email-server.ts:35`).
- The dev `.env` also carries the SMTP variable names, so local sends would go through a real mailbox (**Inferred**).

**L10. Token portals** — **Confirmed (code)**
- Offer tokens are minted in the browser with a `Math.random` fallback (`hr-requirement-service.ts:3435-3443`) and stored on `offers`, which every module user may read (`firestore.rules:1429-1430`); document tokens sit on `candidates.documentPortal` (`hr-document-portal-server.ts:416-423`), also module-readable.
- No rate limiting on token routes.
- `GET /api/hr/offer` changes state (SENT → VIEWED, `route.ts:117-119`), so mail scanners or link prefetchers can mark offers viewed.
- `/api/hr/documents/upload` buffers the whole multipart body (`request.formData()`, `route.ts:69`) before validating the token (`:84`).

**L11. Employee master coupling** — **Confirmed (code)** unless marked
- `confirmJoining` writes `employees/{autoId}` with CTC, PAN and optional bank account/IFSC/UAN/address (`hr-requirement-service.ts:4427-4466`; `joining-panel.tsx:658-664`).
- The greytHR sync describes `employees` as readable by every signed-in user and keeps sensitive data in `employeeSensitive` instead (`greythr-sync-service.ts:149-155`); the repo rules leave `employees` on the catch-all (`firestore.rules:3835-3838`).
- greytHR keys the same collection by its own employee id and only warns about unknown documents (`greythr-sync-service.ts:721-737`); there is no HR → greytHR push. **Inferred**: a duplicate employee record once the hire is created in greytHR.

**L12. Storage retention** — **Confirmed (code)** (no cleanup code found by grep)
- No route deletes resumes; a resume uploaded in the Add-candidate dialog before the candidate is saved stays orphaned (`api/hr/resumes/route.ts:24-31`).
- Soft-removing a requested document keeps its files (`api/hr/documents/items/route.ts:132-146`); candidate soft delete does not touch Storage.

**L13. Client-only route protection** — **Confirmed (code)**
- Signed-out redirects and HR page gates run in the browser (`ClientSessionHandler.tsx:79-118`; `module-layout-shell.tsx:151-190`); there is no `middleware.ts`/`proxy.ts`.
- Public access is a prefix list (`ClientSessionHandler.tsx:30`), so any future page under `/offer/` or `/documents/` is public by default.

**L14. Post-response work** — **Not verified at runtime**
- The candidate-acceptance email runs in `after()` (`api/hr/offer/route.ts:308`); delivery depends on the host keeping the instance alive after the response.

**L15. Permission catalogue drift** — **Confirmed (code)** (scripted search over HR files)
- About 50 catalogue actions under `HR & Recruitment` are never checked (all `Approvals` actions, all `Compensation Approvals`, the ten `Settings › Manage …`, several Export / View All actions); granting or revoking them changes nothing.

**L16. Type-check and lint coverage**
- `typecheck:hr` excludes `src/app/api/hr/**` and the server-only libs (`tsconfig.hr.json`), so HR's server code is type-checked only by the repo-wide `tsc` (**Confirmed (code)** for the config).
- `lucide-react ^0.417.0` is imported by 47 HR files; newer icon names do not exist in that line (**Inferred** from the version).

### 14.6 Status of the dependency areas

| Area | Status | Reason |
|---|---|---|
| PDF generation (pdf-lib, server) | PARTIALLY IMPLEMENTED | Works for Latin text and PNG/JPEG logos and is unit-tested (`tests/hr-offer-email.test.mjs`); non-Latin text degrades to `?`, HTML letterheads not drawn |
| SMTP email (offer, appointment, document link) | PARTIALLY IMPLEMENTED | Routes, result recording and templates exist and templates are tested; route handlers untested; dev links point at localhost |
| Office Hub / Google Meet for interviews | PARTIALLY IMPLEMENTED | Wired end to end in code with warnings on failure; depends on Office Hub rules/grants and Google OAuth configuration (**Not verified at runtime**) |
| Firebase Storage (resumes, documents) | PARTIALLY IMPLEMENTED | Upload/download/remove with byte checks and closed Storage rules; no retention/cleanup |
| Cloud Scheduler `hr-sla` | NOT VERIFIED | Job defined in a script; production job and `CRON_SECRET` wiring unknown; route open if the secret is unset |
| Test infrastructure | PARTIALLY IMPLEMENTED | 14 unit-test files for pure/server helpers + emulator rules suite; no route, service, component or e2e tests |

---

## 15. Implementation status summary

### 15.1 Counts by status (117 rows of §4.2)

| Status | Count | Share | Rows |
|---|---|---|---|
| FULLY IMPLEMENTED | 26 | 22 % | A1, A4, A15, C6, C8, D1, D3, D5, D9, E3, E4, E7, E8, E13, E16, E18, E19, E20, E22, F8, G3, G5, G7, G8, G23, G25 |
| PARTIALLY IMPLEMENTED | 51 | 44 % | A2, A3, A5, A8, A10–A14, A16, A21, B4–B8, B11, C1–C5, C7, D2, D7, D10, D11, E1, E2, E10, E12, E15, E17, F1, F3–F5, G1, G4, G6, G9–G13, G17, G19–G22, G24 |
| NOT VERIFIED (code complete, no tests) | 11 | 9 % | A7, A9, B1, B2, B9, D6, E11, F2, G2, G14, G18 |
| NOT VERIFIED (external dependency) | 5 | 4 % | D8, E9, E14, E21, G26 |
| NOT IMPLEMENTED | 13 | 11 % | A22, A23, A24, C9, D12, D14, E5, E6, F6, F7, F9, F10, G15 |
| BROKEN | 3 | 3 % | A6, B10, F11 |
| FRONTEND ONLY | 3 | 3 % | A17, A20, G16 |
| BACKEND ONLY | 3 | 3 % | A18, A19, B3 |
| CONFIGURATION ONLY | 2 | 2 % | D4, D13 |

### 15.2 By area

| Area | Rows | Fully | Partially | Not verified | Not impl. | Broken | Frontend / backend / config only | Assessment |
|---|---|---|---|---|---|---|---|---|
| A. Planning, requirements, approvals | 24 | 3 | 11 | 2 | 3 | 1 | 4 | Main flow works; approval control gaps; several declared features absent |
| B. Candidates and sourcing | 11 | 0 | 6 | 3 | 0 | 1 | 1 | Usable register; no profile editing; referrals and agencies shallow |
| C. Pipeline, selection, compensation | 9 | 2 | 6 | 0 | 1 | 0 | 0 | Arithmetic solid and tested; transitions and approvals enforced only in the browser |
| D. Interviews and Office Hub | 14 | 4 | 4 | 2 | 2 | 0 | 2 | Scheduling and emails strong; feedback, no-show and reminder gaps |
| E. Offers, letters, documents | 22 | 10 | 6 | 4 | 2 | 0 | 0 | Strongest area; offer revision, annexure and portal parity gaps |
| F. Joining, employee master, greytHR | 11 | 1 | 4 | 1 | 4 | 1 | 0 | Ends at a Firestore employee record; no greytHR or login hand-off |
| G. Settings, security, audit, automation | 26 | 6 | 14 | 4 | 1 | 0 | 1 | Highly configurable; enforcement and data protection weak |

### 15.3 Overall assessment

- **Functional breadth: high.** Every stage named in the audit brief has code, and most have a working UI path.
- **Configurability: high.** Field control, approval matrices, letters, emails, documents and Office Hub options are all settings-driven, with a few unused settings (§9).
- **Correctness: moderate.** There are 3 High and 39 Medium functional defects (§13). The most consequential:
  - requirement cancellation reclassifies joined candidates (H1);
  - Project Head routing (H2);
  - compensation-approval skipping (H3);
  - non-atomic acceptance and joining (M24, M25);
  - portal parity (M23).
- **Security and data protection: weak** (if production rules match the repo). The workflow and salary controls live in browser code. HR personal and pay data is readable by every module user. `employees` and `userLogs` are readable by every signed-in user. One greytHR server action is unauthenticated, and cron routes fail open without `CRON_SECRET` (§10, §1.4).
- **Integration: partial.**
  - Office Hub and Google Meet are integrated one way (runtime unverified).
  - Email is fully built (delivery unverified).
  - greytHR employee creation is absent.
- **Verification: limited to unit level.** 197 HR tests pass, but the stateful browser flows, API routes, screens and Firestore rules have no automated coverage in the default test run.

---

## Appendix A. Verification performed

### A.1 Automated tests run on 2026-12-19 (commit `e75c8842`)

All suites run offline: pure functions, plus a fake Firestore through `tests/helpers/server-module-hooks.mjs`. None touches production.

| Command | Result | What it covers for HR |
|---|---|---|
| `npm run test:hr` | **197 passed, 0 failed** (135 + 62 in two groups) | Policy rules (numbering, statuses, fill and balance maths, project shortage, duplicates, CTC bands and tolerance, approval-rule matching and approver resolution, SLA and holds, escalation ladder, stage-move rules, feedback scoring, funnel, cost-per-hire, readiness, reminder ladder, offer validity, closure guards, talent-pool matching); field control; compensation entry; delete/restore; double-submit guard; interview seating and Office Hub mapping; interview, offer, appointment and document-link email renderers; offer/appointment letters and PDF; resume validation and safe writes; document portal server flows; HR audit mapping; inline email images; document numbering |
| `npm run test:office-hub` | **239 passed, 0 failed** | Office Hub meetings, permissions (including the HR interview exception), Google event building, emails |
| `npm run test:greythr` | **364 passed, 0 failed** | greytHR domain mapping, linking, reporting structure (plus unrelated trip tests in the same script) |
| `npm run test:audit-logs` | **9 passed, 0 failed** | Central audit log paging/shape |
| `npm run test:access-control` | **84 passed, 0 failed** | Role/grant resolution used by `requireAccess` |

**Not run:**

- `tests/firestore-rules/stage2-hr.test.mjs`: needs the Firestore emulator.
- Type checking and lint: no code was changed by this audit.

### A.2 Audit-lead spot-checks of reviewer claims (read in source)

| Claim | Result |
|---|---|
| `syncSalary` server action has no server-side auth (`src/ai/actions.ts:51-53`) | Confirmed. `'use server'` export calling the flow directly; the flow writes `employees` and returns salary lines |
| `employees` has no own rule; the catch-all allows signed-in read/write | Confirmed. Not in the `serverOnly`/`browserReadOnly`/`ownRules` lists; catch-all at `firestore.rules:3835-3839`; `employeeSensitive` is server-only |
| `userLogs` readable by any signed-in user | Confirmed (`firestore.rules:3816-3818`) |
| `/api/hr/sla` open when `CRON_SECRET` unset | Confirmed (`route.ts:55-58`); scheduler script says the secret is "currently set nowhere" |
| Full requirement cancel moves JOINED etc. | Confirmed (`PIPELINE_STAGES` includes OFFERED…JOINED, `policy:451-454`; `service:1662-1680`) |
| `projectHeadId` from `siteInCharge` | Confirmed (`requirement-form.tsx:587`; `Project.siteInCharge: string`) |
| Compensation band `??` fallback and `bandMax <= 0` → no approval | Confirmed |
| `candidateApplications` updatable by any of ~18 HR actions, any field but three ids | Confirmed (`firestore.rules:1150-1155, 1306`) |
| Selection editors can write proposal status / `approvedCtc` | Confirmed (`firestore.rules:1386-1391`) |
| Offer creatable as `APPROVED` by `Offers › Add` | Confirmed (`firestore.rules:1431-1433`) |
| Feedback create needs `hrUser()` | Confirmed (`firestore.rules:1351`) |
| Candidate Google invite carries internal title and Office Hub link | Confirmed (`office-hub-google.ts:569` summary = meeting title; `:625` source link) |
| Offer validity floors to the start of `validUntil` day | Confirmed (`policy:26-27` `Math.floor`; `parseHrDate` local midnight) |
| Nightly expiry uses the UTC date | Confirmed (`sla/route.ts:62, 211`) |
| Offer token `Math.random` fallback | Confirmed, but reachable only where `crypto.getRandomValues` is missing (Low) |

### A.3 Safety

- No file in the repository was modified.
- No Firestore, Storage, greytHR, Google or SMTP call was made.
- No dev-server or production URL was requested (cron routes in particular were never called).
- No credential values appear in this report.

## Appendix B. What could not be verified

| Item | Why it matters | Where it appears |
|---|---|---|
| Production Firestore and Storage rules (the repo copy is partial; some HR edits unpublished) | Decides whether the bypasses in §10 are real, and whether `employees` / `userLogs` are actually open | §1.4, §6.10, §7.10, §10 |
| Deployed Firestore indexes | Most HR screens load whole collections, so they don't need indexes; production may differ from `firestore.indexes.json` | §6.11 |
| `CRON_SECRET` and Cloud Scheduler jobs (`hr-sla`; Office Hub cron is not in the script) | SLA escalation, offer expiry, joining reminders and interview reminders depend on them; open routes if the secret is unset | §11 |
| SMTP delivery and rendering in Gmail/Outlook | All candidate emails | §8B |
| Google OAuth (organiser, scheduler or shared office account) | Meet links and Calendar invites | §8A |
| Next.js `after()` completion on App Hosting | Auto document-link email after portal acceptance | §4B, §11 |
| Production data: `siteInCharge` values; role names (`HR Head`, `HR Manager`, `Director HR`, `Finance Head`, `MD`, `ED`) present in `users.role`; saved `hrSettings/default`; existing duplicates in `employees` | Approval routing, notification recipients, effective settings, data integrity | §7, §9, §8C |
| Unit of `employees.grossSalary` (monthly vs annual) | Replacement-increase routing (§13 M14) | §7 |
| Whether commits up to `e75c8842` are deployed to `seltech.store` | Recent features (audit integration, redesigned emails, appointment email) may not be live | Header |
| Host request-body limits and log retention for token query strings | Upload abuse and token exposure | §10 |
| Data volumes | Performance of whole-collection screens | §14 |
