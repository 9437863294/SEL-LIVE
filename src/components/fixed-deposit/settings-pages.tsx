"use client";

/** The pages of FD Settings. Their pieces are Bank Guarantee's. */

import { useState, type ReactNode } from "react";
import { Loader2, Wrench } from "lucide-react";
import { BGNotice, FormField } from "@/components/bank-guarantee/bg-kit";
import {
  Amount,
  Choice,
  FieldControlEditor,
  Line,
} from "@/components/bank-guarantee/settings-control";
import { StageEditor } from "@/components/bank-guarantee/settings-pages";
import {
  Block,
  ListEditor,
  PeopleField,
  SettingsFrame,
  SwitchRow,
  useSettingsDraft,
} from "@/components/bank-guarantee/settings-parts";
import { useFD, useFDAction } from "@/components/fixed-deposit/fd-kit";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { stagesProblem } from "@/lib/bank-guarantee-config";
import { trimFieldsOf } from "@/lib/bank-guarantee-fields";
import { fdStatusLabel, formatFdCurrency } from "@/lib/fixed-deposit";
import {
  FD_CHECKS,
  FD_DOCUMENT_STEPS,
  FD_NOTICES,
  FD_STEPS,
  type FDDataControl,
  type FDReminderSettings,
  type FDSettings,
} from "@/lib/fixed-deposit-config";
import { FD_FORMS, FD_LISTS } from "@/lib/fixed-deposit-fields";
import {
  recalculateFdUtilization,
  saveFDSettings,
} from "@/lib/fixed-deposit-service";

const useDraft = <K extends keyof FDSettings>(keys: readonly K[]) =>
  useSettingsDraft(useFD().settings, keys);
function Page({
  draft,
  ...page
}: {
  title: string;
  draft: Partial<FDSettings>;
  dirty: boolean;
  problem?: string | null;
  children: ReactNode;
}) {
  const { actor, may } = useFD();
  return (
    <SettingsFrame
      {...page}
      backHref="/fixed-deposit/settings"
      backLabel="Back to FD settings"
      mayEdit={may("Edit", "Settings")}
      onSave={() => saveFDSettings(draft, actor)}
    />
  );
}

/* ── approval ───────────────────────────────────────────────────────────────────────────────── */

const APPROVAL = [
  "approvalRequired",
  "approvalFor",
  "allowSelfApproval",
  "approvalStages",
] as const;
export function ApprovalSettings() {
  const { draft, dirty, change } = useDraft(APPROVAL);
  const on = draft.approvalRequired;
  return (
    <Page
      title="Approval"
      draft={draft}
      dirty={dirty}
      problem={on ? stagesProblem(draft.approvalStages) : null}
    >
      <Block title="Is approval needed?">
        <SwitchRow
          id="fd-approval"
          label="Require approval"
          tip="Off: every action below goes ahead as soon as it is entered."
          checked={on}
          onChange={(approvalRequired) => change({ approvalRequired })}
        />
        {on ? (
          <SwitchRow
            id="fd-self"
            label="People may approve their own requests"
            checked={draft.allowSelfApproval}
            onChange={(allowSelfApproval) => change({ allowSelfApproval })}
          />
        ) : (
          <BGNotice>
            With approval off, a new FD is active as soon as it is submitted, and
            assignments and releases are made at once. Renewals, closures and
            replacements go straight to the bank step. What already waits stays
            on Pending Approvals. The settings below are kept for when approval
            is turned on again.
          </BGNotice>
        )}
      </Block>
      <Block title="What needs approval">
        <div className="grid grid-cols-1 gap-2 lg:grid-cols-2">
          {FD_STEPS.map(([step, label, tip]) => (
            <SwitchRow
              key={step}
              id={`fd-approve-${step}`}
              label={label}
              tip={tip}
              checked={draft.approvalFor[step]}
              onChange={(value) =>
                change({
                  approvalFor: { ...draft.approvalFor, [step]: value },
                })
              }
            />
          ))}
        </div>
      </Block>
      <Block
        title="Stages"
        tip="A request goes through every stage its amount falls in, in this order. One already sent keeps the stages it was sent with."
      >
        <StageEditor
          stages={draft.approvalStages}
          exceptions="Also for exceptions, closing before maturity, and a release without the bank's reference"
          onChange={(approvalStages) => change({ approvalStages })}
        />
      </Block>
    </Page>
  );
}

/* ── field control ──────────────────────────────────────────────────────────────────────────── */

const FIELDS = ["fields", "columns"] as const;
export function FieldControlSettings() {
  const { draft, stored, change } = useDraft(FIELDS);
  const tidy = trimFieldsOf(FD_FORMS, draft.fields);
  return (
    <Page
      title="Field Control"
      draft={{ fields: tidy, columns: draft.columns }}
      dirty={
        JSON.stringify(tidy) !==
          JSON.stringify(trimFieldsOf(FD_FORMS, stored.fields)) ||
        JSON.stringify(draft.columns) !== JSON.stringify(stored.columns)
      }
    >
      <FieldControlEditor
        forms={FD_FORMS}
        lists={FD_LISTS}
        fields={draft.fields}
        columns={draft.columns}
        onChange={change}
      />
    </Page>
  );
}

/* ── data control ───────────────────────────────────────────────────────────────────────────── */

const NUMBERS = [
  ["defaultEligibleMarginPercentage", "Usable as margin %", "What a new FD starts with. The rest of the FD cannot be assigned.", 100],
  ["defaultMarginPercentage", "Margin % of a BG or LC", "What an assignment starts with when the BG or LC does not say.", 100],
  ["tdsPercentage", "TDS % on interest", "For the TDS expected on an FD's interest.", 100],
  ["reservationExpiryDays", "Reserve an amount for (days)", "A reserved amount that is not approved or used by then is given back by the daily check.", 3650],
] as const;
const DATA = [
  "data",
  "checks",
  "minimumMaturityBufferDays",
  "allowExceptions",
  "requireReleaseReference",
  "allowReleaseOverride",
  "referencePrefix",
  "defaultCurrency",
  ...NUMBERS.map(([key]) => key),
] as const;
const LEVELS = [
  ["off", "Off"],
  ["warn", "Warn"],
  ["stop", "Stop"],
] as const;

export function DataControlSettings() {
  const { draft, dirty, change } = useDraft(DATA);
  const { data } = draft;
  const { dateWindow } = data;
  const set = (changes: Partial<FDDataControl>) =>
    change({ data: { ...data, ...changes } });
  const setWindow = (changes: Partial<typeof dateWindow>) =>
    set({ dateWindow: { ...dateWindow, ...changes } });
  return (
    <Page
      title="Data Control"
      draft={draft}
      dirty={dirty}
      problem={
        !draft.referencePrefix.trim()
          ? "Enter a reference prefix."
          : !/^[A-Z]{3}$/.test(draft.defaultCurrency)
            ? "The main currency is three letters, such as INR."
            : null
      }
    >
      <Block
        title="Checks on an assignment"
        tip="Warn says so and lets it through. Stop refuses it, unless an exception is allowed."
      >
        {FD_CHECKS.map(([key, label, tip]) => (
          <Line key={key} label={label} tip={tip}>
            <Choice
              label={label}
              value={draft.checks[key]}
              options={LEVELS}
              onChange={(level) =>
                change({ checks: { ...draft.checks, [key]: level } })
              }
            />
          </Line>
        ))}
        <Line
          label="An FD must run past the BG or LC by"
          tip="Empty: it may mature on the day the BG or LC ends."
        >
          <Amount
            label="An FD must run past the BG or LC by (days)"
            value={draft.minimumMaturityBufferDays}
            placeholder="No days"
            unit="days"
            onChange={(value) =>
              change({ minimumMaturityBufferDays: Math.round(value) })
            }
          />
        </Line>
        <SwitchRow
          id="fd-exceptions"
          label="A check that stops may be passed as an exception"
          tip="Whoever makes the assignment gives a reason, and it is recorded."
          checked={draft.allowExceptions}
          onChange={(allowExceptions) => change({ allowExceptions })}
        />
      </Block>
      <Block title="Releases">
        <SwitchRow
          id="fd-release-reference"
          label="The bank's reference is needed to release"
          checked={draft.requireReleaseReference}
          onChange={(requireReleaseReference) =>
            change({ requireReleaseReference })
          }
        />
        {draft.requireReleaseReference && (
          <SwitchRow
            id="fd-release-override"
            label="It may be released without one, as an exception"
            checked={draft.allowReleaseOverride}
            onChange={(allowReleaseOverride) =>
              change({ allowReleaseOverride })
            }
          />
        )}
      </Block>
      <Block
        title="Entry dates"
        tip="Held to these: assignment, release, closing and interest dates."
      >
        <SwitchRow
          id="fd-window"
          label="Limit how old or how far ahead a date may be"
          checked={dateWindow.enabled}
          onChange={(enabled) => setWindow({ enabled })}
        />
        {dateWindow.enabled && (
          <>
            <Line label="Days back">
              <Amount
                label="Days back"
                value={dateWindow.backDays}
                unit={dateWindow.backDays ? "days" : "today only"}
                onChange={(backDays) => setWindow({ backDays })}
              />
            </Line>
            <Line label="Days ahead">
              <Amount
                label="Days ahead"
                value={dateWindow.aheadDays}
                unit={dateWindow.aheadDays ? "days" : "not after today"}
                onChange={(aheadDays) => setWindow({ aheadDays })}
              />
            </Line>
            <SwitchRow
              id="fd-window-new"
              label="Also for the deposit date of a new FD"
              tip="Leave it off while older FDs are being entered."
              checked={dateWindow.applyToNew}
              onChange={(applyToNew) => setWindow({ applyToNew })}
            />
          </>
        )}
      </Block>
      <Block
        title="Editing and deleting"
        tip="These say what is possible. Who may do it is the FD Register › Edit and Delete rights. A draft can always be corrected and deleted."
      >
        <SwitchRow
          id="fd-edit"
          label="An active FD can be corrected in its particulars"
          tip="Project, purpose, nominee, lien, auto renewal, remarks and the like. Not its amount, dates or bank."
          checked={data.allowEditActive}
          onChange={(allowEditActive) => set({ allowEditActive })}
        />
        <SwitchRow
          id="fd-edit-amounts"
          label="An approved FD can be corrected in everything while unused"
          tip="Off: its amount, dates and bank stay as approved. An FD that needed no approval can be corrected either way, until something is recorded on it."
          checked={data.allowEditAmounts}
          onChange={(allowEditAmounts) => set({ allowEditAmounts })}
        />
        <SwitchRow
          id="fd-delete"
          label="An active FD can be deleted while unused"
          tip="Only while nothing has been recorded on it. The history keeps who deleted it and why."
          checked={data.allowDeleteActive}
          onChange={(allowDeleteActive) => set({ allowDeleteActive })}
        />
        <Line
          label="Only within"
          tip="Counted from the day the FD was added. Empty: at any time."
        >
          <Amount
            label="Only within (days)"
            value={data.changeWithinDays}
            placeholder="Any time"
            unit="days"
            onChange={(changeWithinDays) => set({ changeWithinDays })}
          />
        </Line>
      </Block>
      <Block title="FD Register">
        <Line label="It opens on">
          <Choice
            label="The register opens on"
            value={data.registerShows}
            options={[
              ["all", "All FDs"],
              ["live", "Active FDs"],
            ]}
            onChange={(registerShows) => set({ registerShows })}
          />
        </Line>
        <Line label="First in it">
          <Choice
            label="First in the register"
            value={data.registerOrder}
            options={[
              ["maturity", "Maturing first"],
              ["newest", "Newest"],
              ["amount", "Largest"],
            ]}
            onChange={(registerOrder) => set({ registerOrder })}
          />
        </Line>
        <Line
          label="Mark large FDs"
          tip="FDs of this amount and more stand out in the register. Empty: none."
        >
          <Amount
            label="Mark large FDs"
            value={data.highValueAmount}
            placeholder="None"
            unit={
              data.highValueAmount
                ? formatFdCurrency(data.highValueAmount)
                : undefined
            }
            onChange={(highValueAmount) => set({ highValueAmount })}
          />
        </Line>
      </Block>
      <Block title="Numbering and starting values">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <FormField
            id="fd-prefix"
            label="Reference prefix"
            tip="The start of every reference: FD/SEL/2026-27/0001. Those already given stay as they are."
          >
            <Input
              id="fd-prefix"
              value={draft.referencePrefix}
              onChange={(event) =>
                change({ referencePrefix: event.target.value.toUpperCase() })
              }
            />
          </FormField>
          <FormField id="fd-currency" label="Main currency">
            <Input
              id="fd-currency"
              maxLength={3}
              value={draft.defaultCurrency}
              onChange={(event) =>
                change({ defaultCurrency: event.target.value.toUpperCase() })
              }
            />
          </FormField>
          {NUMBERS.map(([key, label, tip, most]) => (
            <FormField key={key} id={`fd-${key}`} label={label} tip={tip}>
              <Input
                id={`fd-${key}`}
                type="number"
                min="0"
                max={most}
                value={draft[key]}
                onChange={(event) =>
                  change({
                    [key]: Math.min(
                      most,
                      Math.max(0, Number(event.target.value)),
                    ),
                  })
                }
              />
            </FormField>
          ))}
        </div>
      </Block>
      <Block
        title="Notices"
        tip="Sent to the bell as something happens. The person who did it is not told. The daily maturity reminders are under Reminders."
      >
        {FD_NOTICES.map(([key, label, to]) => (
          <SwitchRow
            key={key}
            id={`fd-notice-${key}`}
            label={label}
            tip={`Told: ${to.charAt(0).toLowerCase()}${to.slice(1)}.`}
            checked={data.notices[key]}
            onChange={(on) => set({ notices: { ...data.notices, [key]: on } })}
          />
        ))}
      </Block>
      <BalanceCheck />
    </Page>
  );
}
function BalanceCheck() {
  const { actor, organizationId } = useFD();
  const { run, working } = useFDAction();
  const [found, setFound] = useState<number | null>(null);
  return (
    <Block
      title="Check the balances"
      tip="Works out again, from the assignments, what every FD has in use, reserved and available, and corrects those that differ."
    >
      <div className="flex flex-wrap items-center gap-3">
        <Button
          type="button"
          variant="outline"
          disabled={working}
          onClick={() =>
            void run(
              async () => {
                const wrong = await recalculateFdUtilization(
                  organizationId,
                  actor,
                );
                setFound(wrong);
                return wrong;
              },
              (wrong) =>
                wrong
                  ? `${wrong} FD${wrong === 1 ? "" : "s"} corrected`
                  : "Every balance is right",
            )
          }
        >
          {working ? (
            <Loader2 className="mr-2 h-4 w-4 animate-spin" />
          ) : (
            <Wrench className="mr-2 h-4 w-4" />
          )}
          Check Now
        </Button>
        {found !== null && (
          <span className="text-sm text-muted-foreground">
            {found
              ? `${found} differed and ${found === 1 ? "was" : "were"} corrected.`
              : "Nothing differed."}
          </span>
        )}
      </div>
    </Block>
  );
}

/* ── documents and lists ────────────────────────────────────────────────────────────────────── */

const written = (text: string) => text;
const asCode = (text: string) => text.toUpperCase().replace(/\s+/g, "_");
const DOCUMENTS = ["documents", "documentTypes"] as const;
export function DocumentSettings() {
  const { draft, dirty, change } = useDraft(DOCUMENTS);
  return (
    <Page
      title="Documents"
      draft={draft}
      dirty={dirty}
      problem={
        draft.documentTypes.length ? null : "Keep at least one document type."
      }
    >
      {FD_DOCUMENT_STEPS.map(([step, label]) => (
        <Block
          key={step}
          title={label}
          tip="The step waits until each of these is on the FD. Leave it empty to ask for none."
        >
          <ListEditor
            name={label}
            value={draft.documents[step]}
            read={asCode}
            show={fdStatusLabel}
            placeholder="Name of the document"
            onChange={(value) =>
              change({ documents: { ...draft.documents, [step]: value } })
            }
          />
        </Block>
      ))}
      <Block
        title="Document types"
        tip="Offered when a document is added, besides the ones above."
      >
        <ListEditor
          name="Document types"
          value={draft.documentTypes}
          read={asCode}
          show={fdStatusLabel}
          placeholder="Name of the document"
          onChange={(documentTypes) => change({ documentTypes })}
        />
      </Block>
    </Page>
  );
}

const LISTS = [
  ["fdTypes", "FD types", true],
  ["purposes", "Purposes", true],
  ["sourcesOfFunds", "Sources of funds", false],
  ["holderTypes", "Holder types", false],
  ["currencies", "Currencies", false],
] as const;
export function ListSettings() {
  const { draft, dirty, change } = useDraft(LISTS.map(([key]) => key));
  return (
    <Page
      title="Lists"
      draft={draft}
      dirty={dirty}
      problem={
        LISTS.some(([key]) => !draft[key].length)
          ? "Each list needs at least one entry."
          : null
      }
    >
      {LISTS.map(([key, label, coded]) => (
        <Block
          key={key}
          title={label}
          tip="One taken out stays on the FDs that already have it."
        >
          <ListEditor
            name={label}
            value={draft[key]}
            show={coded ? fdStatusLabel : String}
            read={
              key === "currencies"
                ? (text) =>
                    /^[a-z]{3}$/i.test(text) ? text.toUpperCase() : null
                : coded
                  ? asCode
                  : written
            }
            placeholder={
              key === "currencies" ? "Three letters, such as USD" : "Name"
            }
            onChange={(value) => change({ [key]: value })}
          />
        </Block>
      ))}
    </Page>
  );
}

/* ── reminders ──────────────────────────────────────────────────────────────────────────────── */

const REMINDERS = ["reminders"] as const;
const inWords = (value: number) =>
  value === 0 ? "On the day" : value === 1 ? "1 day" : `${value} days`;
export function ReminderSettings() {
  const { draft, dirty, change } = useDraft(REMINDERS);
  const { reminders } = draft;
  const set = (changes: Partial<FDReminderSettings>) =>
    change({ reminders: { ...reminders, ...changes } });
  return (
    <Page title="Reminders" draft={draft} dirty={dirty}>
      <Block
        title="Before an FD matures"
        tip="Sent once a day to the bell and to phones that allow it. Each step is told once."
      >
        <SwitchRow
          id="fd-reminders"
          label="Send reminders"
          checked={reminders.enabled}
          onChange={(enabled) => set({ enabled })}
        />
        <ListEditor
          name="Days before an FD matures"
          value={reminders.days}
          read={(text) => (/^\d{1,4}$/.test(text) ? Number(text) : null)}
          show={inWords}
          placeholder="Days"
          onChange={(days) => set({ days: [...days].sort((a, b) => b - a) })}
        />
        <PeopleField
          lead="Tell"
          title="Who is told"
          value={reminders.tell}
          nobodyText="Nobody, so none is sent"
          onChange={(tell) => set({ tell })}
        />
      </Block>
      <Block title="When it is close, or past">
        <Line label="Close means this many days or fewer">
          <Amount
            label="Close means (days)"
            value={reminders.urgentDays}
            unit="days"
            onChange={(urgentDays) => set({ urgentDays })}
          />
        </Line>
        <PeopleField
          lead="Tell instead"
          title="Who is told when it is close"
          value={reminders.tellUrgent}
          nobodyText="Nobody, so none is sent"
          onChange={(tellUrgent) => set({ tellUrgent })}
        />
        <SwitchRow
          id="fd-overdue"
          label="Every day while a matured FD is neither renewed nor closed"
          tip="Off: told once."
          checked={reminders.overdueDaily}
          onChange={(overdueDaily) => set({ overdueDaily })}
        />
      </Block>
      <Block
        title="When something waits too long"
        tip="A request waiting for approval, or a renewal or closure at the bank. The approvers are told, along with whoever is named here."
      >
        <Line label="After" tip="Empty: never.">
          <Amount
            label="After (days)"
            value={reminders.waitingDays}
            placeholder="Never"
            unit="days"
            onChange={(waitingDays) => set({ waitingDays })}
          />
        </Line>
        <PeopleField
          lead="Tell"
          title="Who else is told"
          value={reminders.tellWaiting}
          nobodyText="Only the approvers"
          onChange={(tellWaiting) => set({ tellWaiting })}
        />
      </Block>
    </Page>
  );
}
